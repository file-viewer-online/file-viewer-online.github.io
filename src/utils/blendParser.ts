import type * as ThreeTypes from 'three';

export interface BlendSceneInfo {
  version: string;
  compression: 'None' | 'Zstd' | 'Gzip';
  meshObjects: number;
  cameras: number;
  lights: number;
  materials: number;
  packedImages: number;
  externalImages: number;
  materialFallbacks: number;
  otherObjects: number;
  modifierCount: number;
  hasGeometryNodes: boolean;
  thumbnail: { width: number; height: number; rgba: Uint8ClampedArray } | null;
}

export interface ParsedBlendResult {
  group: ThreeTypes.Group;
  info: BlendSceneInfo;
}

interface BlendHeader {
  pointerSize: 4 | 8;
  littleEndian: boolean;
  version: string;
  bheadType: 'BHead4' | 'SmallBHead8' | 'LargeBHead8';
  headerLength: number;
}

interface BlendBlock {
  code: string;
  sdnaIndex: number;
  oldAddr: bigint;
  len: number;
  count: number;
  dataOffset: number;
  localData: Map<bigint, BlendBlock>;
}

interface SDNAField {
  name: string;
  rawName: string;
  typeName: string;
  typeIndex: number;
  offset: number;
  size: number;
  pointerDepth: number;
  isFunctionPtr: boolean;
  arrayLength: number;
}

interface SDNAStruct {
  name: string;
  typeIndex: number;
  size: number;
  fields: Map<string, SDNAField>;
}

interface SDNA {
  structs: SDNAStruct[];
  structByName: Map<string, SDNAStruct>;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  const end = Math.min(bytes.length, offset + length);
  for (let i = offset; i < end; i += 1) {
    const c = bytes[i];
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

function readCString(bytes: Uint8Array, offset: number, maxLen: number): string {
  const end = Math.min(bytes.length, offset + maxLen);
  let len = 0;
  while (offset + len < end && bytes[offset + len] !== 0) {
    len += 1;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(offset, offset + len));
}

function stripBlendIdPrefix(raw: string): string {
  if (raw.length > 2 && /^[A-Z]{2}/.test(raw)) {
    return raw.slice(2).trim();
  }
  return raw.trim();
}

function formatBlenderVersion(digits: string): string {
  const n = Number.parseInt(digits, 10);
  if (!Number.isFinite(n) || n <= 0) return digits;
  const major = Math.floor(n / 100);
  const minor = n % 100;
  return `${major}.${minor}`;
}

function parseHeader(bytes: Uint8Array): BlendHeader {
  if (bytes.length < 12 || readAscii(bytes, 0, 7) !== 'BLENDER') {
    throw new Error('Not a valid Blender (.blend) file.');
  }

  // Blender 5.0+ format version 1: 17-byte header
  // 0-6: 'BLENDER', 7-8: '17', 9: '-', 10-11: '01', 12: 'v', 13-16: '0500'
  const b7 = bytes[7];
  if (b7 >= 0x30 && b7 <= 0x39 && bytes.length >= 17) {
    const headerLen = Number.parseInt(readAscii(bytes, 7, 2), 10);
    const ptrChar = String.fromCharCode(bytes[9]);
    const endianChar = String.fromCharCode(bytes[12]);
    const verDigits = readAscii(bytes, 13, 4);
    if (headerLen >= 17 && ptrChar === '-' && (endianChar === 'v' || endianChar === 'V')) {
      return {
        pointerSize: 8,
        littleEndian: endianChar === 'v',
        version: formatBlenderVersion(verDigits),
        bheadType: 'LargeBHead8',
        headerLength: headerLen,
      };
    }
  }

  // Classic format version 0: 12-byte header
  const ptrChar = String.fromCharCode(bytes[7]);
  const endianChar = String.fromCharCode(bytes[8]);
  const verDigits = readAscii(bytes, 9, 3);
  if ((ptrChar !== '-' && ptrChar !== '_') || (endianChar !== 'v' && endianChar !== 'V')) {
    throw new Error('Unrecognized Blender (.blend) header format.');
  }

  const pointerSize: 4 | 8 = ptrChar === '-' ? 8 : 4;
  return {
    pointerSize,
    littleEndian: endianChar === 'v',
    version: formatBlenderVersion(verDigits),
    bheadType: pointerSize === 8 ? 'SmallBHead8' : 'BHead4',
    headerLength: 12,
  };
}

function readBigUint64(view: DataView, offset: number, le: boolean): bigint {
  const lo = BigInt(view.getUint32(le ? offset : offset + 4, le));
  const hi = BigInt(view.getUint32(le ? offset + 4 : offset, le));
  return (hi << 32n) | lo;
}

function readInt64AsNumber(view: DataView, offset: number, le: boolean): number {
  const val = readBigUint64(view, offset, le);
  return Number(val);
}

function parseBlocks(bytes: Uint8Array, view: DataView, header: BlendHeader): {
  blocks: BlendBlock[];
  idBlocksByCode: Map<string, BlendBlock[]>;
  globalByAddr: Map<bigint, BlendBlock>;
  globalDataByAddr: Map<bigint, BlendBlock>;
  dnaBlock: BlendBlock | null;
  testBlock: BlendBlock | null;
} {
  const blocks: BlendBlock[] = [];
  const idBlocksByCode = new Map<string, BlendBlock[]>();
  const globalByAddr = new Map<bigint, BlendBlock>();
  const globalDataByAddr = new Map<bigint, BlendBlock>();

  let dnaBlock: BlendBlock | null = null;
  let testBlock: BlendBlock | null = null;
  let currentIdBlock: BlendBlock | null = null;

  const le = header.littleEndian;
  const headerSize =
    header.bheadType === 'LargeBHead8' ? 32 : header.bheadType === 'SmallBHead8' ? 24 : 20;

  let pos = header.headerLength;
  while (pos + headerSize <= bytes.length) {
    const code = readAscii(bytes, pos, 4);
    let len = 0;
    let oldAddr = 0n;
    let sdnaIndex = 0;
    let count = 0;

    if (header.bheadType === 'LargeBHead8') {
      sdnaIndex = view.getInt32(pos + 4, le);
      oldAddr = readBigUint64(view, pos + 8, le);
      len = readInt64AsNumber(view, pos + 16, le);
      count = readInt64AsNumber(view, pos + 24, le);
    } else if (header.bheadType === 'SmallBHead8') {
      len = view.getInt32(pos + 4, le);
      oldAddr = readBigUint64(view, pos + 8, le);
      sdnaIndex = view.getInt32(pos + 16, le);
      count = view.getInt32(pos + 20, le);
    } else {
      len = view.getInt32(pos + 4, le);
      oldAddr = BigInt(view.getUint32(pos + 8, le));
      sdnaIndex = view.getInt32(pos + 12, le);
      count = view.getInt32(pos + 16, le);
    }

    const dataOffset = pos + headerSize;
    if (code === 'ENDB') break;
    if (len < 0 || dataOffset + len > bytes.length) break;

    const block: BlendBlock = {
      code,
      sdnaIndex,
      oldAddr,
      len,
      count,
      dataOffset,
      localData: new Map(),
    };
    blocks.push(block);

    if (code === 'DNA1') {
      dnaBlock = block;
      currentIdBlock = null;
    } else if (code === 'TEST') {
      testBlock = block;
    } else if (code === 'DATA') {
      if (currentIdBlock && oldAddr !== 0n) {
        currentIdBlock.localData.set(oldAddr, block);
      }
      if (oldAddr !== 0n && !globalDataByAddr.has(oldAddr)) {
        globalDataByAddr.set(oldAddr, block);
      }
    } else if (code === 'GLOB' || code === 'REND' || code === 'USER') {
      currentIdBlock = null;
    } else {
      currentIdBlock = block;
      let list = idBlocksByCode.get(code);
      if (!list) {
        list = [];
        idBlocksByCode.set(code, list);
      }
      list.push(block);
      if (oldAddr !== 0n) {
        globalByAddr.set(oldAddr, block);
      }
    }

    pos = dataOffset + len;
  }

  return { blocks, idBlocksByCode, globalByAddr, globalDataByAddr, dnaBlock, testBlock };
}

function align4(n: number): number {
  return (n + 3) & ~3;
}

function parseFieldSpec(rawName: string): {
  name: string;
  pointerDepth: number;
  isFunctionPtr: boolean;
  arrayLength: number;
} {
  let s = rawName;
  let pointerDepth = 0;
  let isFunctionPtr = false;

  if (s.startsWith('(*')) {
    isFunctionPtr = true;
    const close = s.indexOf(')');
    s = close > 2 ? s.slice(2, close) : s.slice(2);
  } else {
    while (s.startsWith('*')) {
      pointerDepth += 1;
      s = s.slice(1);
    }
  }

  let arrayLength = 1;
  const bracketIdx = s.indexOf('[');
  if (bracketIdx !== -1) {
    const dimsStr = s.slice(bracketIdx);
    s = s.slice(0, bracketIdx);
    const matches = dimsStr.matchAll(/\[(\d+)\]/g);
    for (const m of matches) {
      const dim = Number.parseInt(m[1], 10);
      if (Number.isFinite(dim) && dim > 0) arrayLength *= dim;
    }
  }

  return { name: s, pointerDepth, isFunctionPtr, arrayLength };
}

function parseSDNA(bytes: Uint8Array, view: DataView, dnaBlock: BlendBlock, header: BlendHeader): SDNA {
  const le = header.littleEndian;
  const start = dnaBlock.dataOffset;
  const end = start + dnaBlock.len;
  let pos = start;

  if (readAscii(bytes, pos, 4) !== 'SDNA') {
    throw new Error('Corrupt DNA1 block in .blend file.');
  }
  pos += 4;

  // NAME
  if (readAscii(bytes, pos, 4) !== 'NAME') throw new Error('Missing SDNA NAME section.');
  pos += 4;
  const numNames = view.getInt32(pos, le);
  pos += 4;
  const names: string[] = [];
  for (let i = 0; i < numNames && pos < end; i += 1) {
    let nul = pos;
    while (nul < end && bytes[nul] !== 0) nul += 1;
    names.push(readAscii(bytes, pos, nul - pos));
    pos = nul + 1;
  }
  pos = start + align4(pos - start);

  // TYPE
  if (readAscii(bytes, pos, 4) !== 'TYPE') throw new Error('Missing SDNA TYPE section.');
  pos += 4;
  const numTypes = view.getInt32(pos, le);
  pos += 4;
  const types: string[] = [];
  for (let i = 0; i < numTypes && pos < end; i += 1) {
    let nul = pos;
    while (nul < end && bytes[nul] !== 0) nul += 1;
    types.push(readAscii(bytes, pos, nul - pos));
    pos = nul + 1;
  }
  pos = start + align4(pos - start);

  // TLEN
  if (readAscii(bytes, pos, 4) !== 'TLEN') throw new Error('Missing SDNA TLEN section.');
  pos += 4;
  const typeLens: number[] = [];
  for (let i = 0; i < numTypes && pos + 2 <= end; i += 1) {
    typeLens.push(view.getUint16(pos, le));
    pos += 2;
  }
  pos = start + align4(pos - start);

  // STRC
  if (readAscii(bytes, pos, 4) !== 'STRC') throw new Error('Missing SDNA STRC section.');
  pos += 4;
  const numStructs = view.getInt32(pos, le);
  pos += 4;

  const structs: SDNAStruct[] = [];
  const structByName = new Map<string, SDNAStruct>();

  for (let i = 0; i < numStructs && pos + 4 <= end; i += 1) {
    const typeIndex = view.getUint16(pos, le);
    const fieldCount = view.getUint16(pos + 2, le);
    pos += 4;

    const structName = types[typeIndex] ?? `Struct_${i}`;
    const fields = new Map<string, SDNAField>();
    let fieldOffset = 0;

    for (let f = 0; f < fieldCount && pos + 4 <= end; f += 1) {
      const fTypeIdx = view.getUint16(pos, le);
      const fNameIdx = view.getUint16(pos + 2, le);
      pos += 4;

      const rawName = names[fNameIdx] ?? `field_${f}`;
      const typeName = types[fTypeIdx] ?? 'void';
      const spec = parseFieldSpec(rawName);
      const elemSize =
        spec.pointerDepth > 0 || spec.isFunctionPtr
          ? header.pointerSize
          : (typeLens[fTypeIdx] ?? 0);
      const size = elemSize * spec.arrayLength;

      fields.set(spec.name, {
        name: spec.name,
        rawName,
        typeName,
        typeIndex: fTypeIdx,
        offset: fieldOffset,
        size,
        pointerDepth: spec.pointerDepth,
        isFunctionPtr: spec.isFunctionPtr,
        arrayLength: spec.arrayLength,
      });

      fieldOffset += size;
    }

    const st: SDNAStruct = {
      name: structName,
      typeIndex,
      size: typeLens[typeIndex] ?? fieldOffset,
      fields,
    };
    structs.push(st);
    structByName.set(structName, st);
  }

  return { structs, structByName };
}

class StructReader {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  readonly header: BlendHeader;
  readonly sdna: SDNA;
  readonly globalByAddr: Map<bigint, BlendBlock>;
  readonly globalDataByAddr: Map<bigint, BlendBlock>;

  constructor(
    bytes: Uint8Array,
    view: DataView,
    header: BlendHeader,
    sdna: SDNA,
    globalByAddr: Map<bigint, BlendBlock>,
    globalDataByAddr: Map<bigint, BlendBlock>
  ) {
    this.bytes = bytes;
    this.view = view;
    this.header = header;
    this.sdna = sdna;
    this.globalByAddr = globalByAddr;
    this.globalDataByAddr = globalDataByAddr;
  }

  resolvePtr(ptr: bigint, ownerId?: BlendBlock): BlendBlock | null {
    if (ptr === 0n) return null;
    if (ownerId) {
      const local = ownerId.localData.get(ptr);
      if (local) return local;
    }
    return this.globalByAddr.get(ptr) ?? this.globalDataByAddr.get(ptr) ?? null;
  }

  readPointerAt(offset: number): bigint {
    if (offset < 0 || offset + this.header.pointerSize > this.bytes.length) return 0n;
    if (this.header.pointerSize === 8) {
      return readBigUint64(this.view, offset, this.header.littleEndian);
    }
    return BigInt(this.view.getUint32(offset, this.header.littleEndian));
  }

  getStruct(name: string): SDNAStruct | undefined {
    return this.sdna.structByName.get(name);
  }

  field(st: SDNAStruct, name: string): SDNAField | undefined {
    return st.fields.get(name);
  }

  readPtrField(st: SDNAStruct, base: number, name: string): bigint {
    const f = st.fields.get(name);
    if (!f || f.pointerDepth === 0) return 0n;
    return this.readPointerAt(base + f.offset);
  }

  readIntField(st: SDNAStruct, base: number, name: string, fallback = 0): number {
    const f = st.fields.get(name);
    if (!f) return fallback;
    const off = base + f.offset;
    const le = this.header.littleEndian;
    if (off < 0 || off + f.size > this.bytes.length) return fallback;
    switch (f.typeName) {
      case 'char':
      case 'int8_t':
        return this.view.getInt8(off);
      case 'uchar':
      case 'uint8_t':
        return this.view.getUint8(off);
      case 'short':
      case 'int16_t':
        return this.view.getInt16(off, le);
      case 'ushort':
      case 'uint16_t':
        return this.view.getUint16(off, le);
      case 'int':
      case 'int32_t':
        return this.view.getInt32(off, le);
      case 'uint':
      case 'uint32_t':
        return this.view.getUint32(off, le);
      case 'int64_t':
      case 'uint64_t':
        return readInt64AsNumber(this.view, off, le);
      default:
        if (f.size === 4) return this.view.getInt32(off, le);
        if (f.size === 2) return this.view.getInt16(off, le);
        if (f.size === 1) return this.view.getInt8(off);
        return fallback;
    }
  }

  readFloatField(st: SDNAStruct, base: number, name: string, fallback = 0): number {
    const f = st.fields.get(name);
    if (!f) return fallback;
    const off = base + f.offset;
    const le = this.header.littleEndian;
    if (off < 0 || off + f.size > this.bytes.length) return fallback;
    if (f.typeName === 'double' || f.size === 8) return this.view.getFloat64(off, le);
    if (f.size >= 4) return this.view.getFloat32(off, le);
    return fallback;
  }

  readFloatArrayField(st: SDNAStruct, base: number, name: string, expectedLen: number): number[] | null {
    const f = st.fields.get(name);
    if (!f || f.arrayLength < expectedLen) return null;
    const off = base + f.offset;
    const le = this.header.littleEndian;
    if (off < 0 || off + expectedLen * 4 > this.bytes.length) return null;
    const out: number[] = new Array(expectedLen);
    for (let i = 0; i < expectedLen; i += 1) {
      out[i] = this.view.getFloat32(off + i * 4, le);
    }
    return out;
  }

  readStringField(st: SDNAStruct, base: number, name: string): string {
    const f = st.fields.get(name);
    if (!f) return '';
    if (f.pointerDepth > 0) {
      const ptr = this.readPointerAt(base + f.offset);
      const blk = this.resolvePtr(ptr);
      if (!blk) return '';
      return readCString(this.bytes, blk.dataOffset, blk.len);
    }
    return readCString(this.bytes, base + f.offset, f.size);
  }

  readIdName(st: SDNAStruct, base: number): string {
    const idField = st.fields.get('id');
    const idStruct = this.getStruct('ID');
    if (!idField || !idStruct) return '';
    return this.readStringField(idStruct, base + idField.offset, 'name');
  }

  readListBaseFirst(st: SDNAStruct, base: number, name: string): bigint {
    const f = st.fields.get(name);
    if (!f) return 0n;
    const lbStruct = this.getStruct(f.typeName) ?? this.getStruct('ListBase');
    if (lbStruct) {
      return this.readPtrField(lbStruct, base + f.offset, 'first');
    }
    // ListBase layout is always { void *first; void *last; }
    return this.readPointerAt(base + f.offset);
  }
}

function srgbByteToLinear(u8: number): number {
  const c = u8 / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

interface CustomDataLayerMatch {
  block: BlendBlock;
  name: string;
  type: number;
}

function readCustomDataLayerMatch(
  reader: StructReader,
  meshBlock: BlendBlock,
  meshStruct: SDNAStruct,
  cdFieldNames: string[],
  matchLayer: (name: string, type: number) => boolean
): CustomDataLayerMatch | null {
  const cdStruct = reader.getStruct('CustomData');
  const layerStruct = reader.getStruct('CustomDataLayer');
  if (!cdStruct || !layerStruct) return null;

  for (const fieldName of cdFieldNames) {
    const cdField = reader.field(meshStruct, fieldName);
    if (!cdField) continue;
    const cdBase = meshBlock.dataOffset + cdField.offset;
    const totLayer = reader.readIntField(cdStruct, cdBase, 'totlayer', 0);
    const layersPtr = reader.readPtrField(cdStruct, cdBase, 'layers');
    const layersBlock = reader.resolvePtr(layersPtr, meshBlock);
    if (!layersBlock || totLayer <= 0) continue;

    const count = Math.min(totLayer, Math.floor(layersBlock.len / Math.max(1, layerStruct.size)));
    for (let i = 0; i < count; i += 1) {
      const layerBase = layersBlock.dataOffset + i * layerStruct.size;
      const layerType = reader.readIntField(layerStruct, layerBase, 'type', -1);
      const layerName = reader.readStringField(layerStruct, layerBase, 'name');
      if (matchLayer(layerName, layerType)) {
        const dataPtr = reader.readPtrField(layerStruct, layerBase, 'data');
        const dataBlock = reader.resolvePtr(dataPtr, meshBlock);
        if (dataBlock) return { block: dataBlock, name: layerName, type: layerType };
      }
    }
  }
  return null;
}

function readCustomDataLayerData(
  reader: StructReader,
  meshBlock: BlendBlock,
  meshStruct: SDNAStruct,
  cdFieldNames: string[],
  matchLayer: (name: string, type: number) => boolean
): BlendBlock | null {
  return readCustomDataLayerMatch(reader, meshBlock, meshStruct, cdFieldNames, matchLayer)?.block ?? null;
}

interface AttributeStorageMatch {
  block: BlendBlock;
  name: string;
  dataType: number;
  domain: number;
}

function readAttributeStorageMatch(
  reader: StructReader,
  meshBlock: BlendBlock,
  meshStruct: SDNAStruct,
  matchAttr: (name: string, dataType: number, domain: number) => boolean
): AttributeStorageMatch | null {
  const storageField = reader.field(meshStruct, 'attribute_storage');
  const storageStruct = reader.getStruct('AttributeStorage');
  const attrStruct = reader.getStruct('Attribute');
  const attrArrayStruct = reader.getStruct('AttributeArray');
  if (!storageField || !storageStruct || !attrStruct) return null;

  const storageBase = meshBlock.dataOffset + storageField.offset;
  const count = reader.readIntField(storageStruct, storageBase, 'dna_attributes_num', 0);
  const attrsPtr = reader.readPtrField(storageStruct, storageBase, 'dna_attributes');
  const attrsBlock = reader.resolvePtr(attrsPtr, meshBlock);
  if (!attrsBlock || count <= 0) return null;

  const maxCount = Math.min(count, Math.floor(attrsBlock.len / Math.max(1, attrStruct.size)));
  for (let i = 0; i < maxCount; i += 1) {
    const attrBase = attrsBlock.dataOffset + i * attrStruct.size;
    const namePtr = reader.readPtrField(attrStruct, attrBase, 'name');
    const nameBlock = reader.resolvePtr(namePtr, meshBlock);
    const name = nameBlock ? readCString(reader.bytes, nameBlock.dataOffset, nameBlock.len) : '';
    const dataType = reader.readIntField(attrStruct, attrBase, 'data_type', -1);
    const domain = reader.readIntField(attrStruct, attrBase, 'domain', -1);
    if (!matchAttr(name, dataType, domain)) continue;

    const storageType = reader.readIntField(attrStruct, attrBase, 'storage_type', 0);
    const dataPtr = reader.readPtrField(attrStruct, attrBase, 'data');
    const storageDataBlock = reader.resolvePtr(dataPtr, meshBlock);
    if (!storageDataBlock) continue;

    // storage_type === 0 -> AttributeArray
    const resolved =
      storageType === 0 && attrArrayStruct
        ? reader.resolvePtr(
            reader.readPtrField(attrArrayStruct, storageDataBlock.dataOffset, 'data'),
            meshBlock
          )
        : storageDataBlock;
    if (resolved) {
      return { block: resolved, name, dataType, domain };
    }
  }
  return null;
}

function readAttributeStorageData(
  reader: StructReader,
  meshBlock: BlendBlock,
  meshStruct: SDNAStruct,
  attrName: string
): BlendBlock | null {
  return (
    readAttributeStorageMatch(reader, meshBlock, meshStruct, (name) => name === attrName)?.block ?? null
  );
}

interface ExtractedMeshData {
  positions: Float32Array;
  uvs: Float32Array | null;
  colors: Float32Array | null;
  matGroups: Array<{ start: number; count: number; matIndex: number }>;
  materialPtrs: bigint[];
}

function decodeColorBuffer(
  bytes: Uint8Array,
  view: DataView,
  block: BlendBlock,
  count: number,
  isFloat: boolean,
  le: boolean
): Float32Array | null {
  if (isFloat) {
    const avail = Math.min(count, Math.floor(block.len / 16));
    if (avail <= 0) return null;
    const out = new Float32Array(avail * 3);
    for (let i = 0; i < avail; i += 1) {
      const off = block.dataOffset + i * 16;
      out[i * 3] = Math.min(1, Math.max(0, view.getFloat32(off, le)));
      out[i * 3 + 1] = Math.min(1, Math.max(0, view.getFloat32(off + 4, le)));
      out[i * 3 + 2] = Math.min(1, Math.max(0, view.getFloat32(off + 8, le)));
    }
    return out;
  }
  const avail = Math.min(count, Math.floor(block.len / 4));
  if (avail <= 0) return null;
  const out = new Float32Array(avail * 3);
  for (let i = 0; i < avail; i += 1) {
    const off = block.dataOffset + i * 4;
    out[i * 3] = srgbByteToLinear(bytes[off]);
    out[i * 3 + 1] = srgbByteToLinear(bytes[off + 1]);
    out[i * 3 + 2] = srgbByteToLinear(bytes[off + 2]);
  }
  return out;
}

function extractMeshData(reader: StructReader, meshBlock: BlendBlock): ExtractedMeshData | null {
  const meshStruct =
    reader.sdna.structs[meshBlock.sdnaIndex] ?? reader.getStruct('Mesh');
  if (!meshStruct) return null;

  const base = meshBlock.dataOffset;
  const le = reader.header.littleEndian;

  // 1. Vertices
  const vertsNum =
    reader.readIntField(meshStruct, base, 'verts_num', -1) >= 0
      ? reader.readIntField(meshStruct, base, 'verts_num', 0)
      : reader.readIntField(meshStruct, base, 'totvert', 0);
  if (vertsNum <= 0) return null;

  let vertCoords: Float32Array | null = null;

  // 1a. Blender 5.0+ AttributeStorage "position"
  const posAttrBlock = readAttributeStorageData(reader, meshBlock, meshStruct, 'position');
  if (posAttrBlock && posAttrBlock.len >= vertsNum * 12) {
    vertCoords = new Float32Array(vertsNum * 3);
    for (let i = 0; i < vertsNum * 3; i += 1) {
      vertCoords[i] = reader.view.getFloat32(posAttrBlock.dataOffset + i * 4, le);
    }
  }

  // 1b. Blender 3.5-4.x CustomData "position" (CD_PROP_FLOAT3)
  if (!vertCoords) {
    const posCdBlock = readCustomDataLayerData(
      reader,
      meshBlock,
      meshStruct,
      ['vert_data', 'vdata'],
      (name) => name === 'position'
    );
    if (posCdBlock && posCdBlock.len >= vertsNum * 12) {
      vertCoords = new Float32Array(vertsNum * 3);
      for (let i = 0; i < vertsNum * 3; i += 1) {
        vertCoords[i] = reader.view.getFloat32(posCdBlock.dataOffset + i * 4, le);
      }
    }
  }

  // 1c. Legacy MVert array (Mesh.mvert or CustomData CD_MVERT = 0)
  if (!vertCoords) {
    const mvertStruct = reader.getStruct('MVert');
    const coField = mvertStruct ? reader.field(mvertStruct, 'co') : undefined;
    let mvertBlock = reader.resolvePtr(reader.readPtrField(meshStruct, base, 'mvert'), meshBlock);
    if (!mvertBlock) {
      mvertBlock = readCustomDataLayerData(
        reader,
        meshBlock,
        meshStruct,
        ['vert_data', 'vdata'],
        (_name, type) => type === 0
      );
    }
    if (mvertBlock && mvertStruct && coField) {
      const avail = Math.min(vertsNum, Math.floor(mvertBlock.len / Math.max(1, mvertStruct.size)));
      vertCoords = new Float32Array(avail * 3);
      for (let i = 0; i < avail; i += 1) {
        const off = mvertBlock.dataOffset + i * mvertStruct.size + coField.offset;
        vertCoords[i * 3] = reader.view.getFloat32(off, le);
        vertCoords[i * 3 + 1] = reader.view.getFloat32(off + 4, le);
        vertCoords[i * 3 + 2] = reader.view.getFloat32(off + 8, le);
      }
    }
  }

  if (!vertCoords || vertCoords.length < 9) return null;
  const maxVertIdx = Math.floor(vertCoords.length / 3);

  // 2. Material pointer array on Mesh
  const totcol = reader.readIntField(meshStruct, base, 'totcol', 0);
  const matArrPtr = reader.readPtrField(meshStruct, base, 'mat');
  const matArrBlock = reader.resolvePtr(matArrPtr, meshBlock);
  const materialPtrs: bigint[] = [];
  if (matArrBlock && totcol > 0) {
    const count = Math.min(totcol, Math.floor(matArrBlock.len / reader.header.pointerSize));
    for (let i = 0; i < count; i += 1) {
      materialPtrs.push(reader.readPointerAt(matArrBlock.dataOffset + i * reader.header.pointerSize));
    }
  }

  // 3. Faces & Corners
  const facesNum =
    reader.readIntField(meshStruct, base, 'faces_num', -1) >= 0
      ? reader.readIntField(meshStruct, base, 'faces_num', 0)
      : reader.readIntField(meshStruct, base, 'totpoly', 0);
  const cornersNum =
    reader.readIntField(meshStruct, base, 'corners_num', -1) >= 0
      ? reader.readIntField(meshStruct, base, 'corners_num', 0)
      : reader.readIntField(meshStruct, base, 'totloop', 0);

  // Per-face material_index (Blender 3.4-5.x)
  let faceMatIndices: Int32Array | null = null;
  if (facesNum > 0) {
    const matAttrBlock =
      readAttributeStorageData(reader, meshBlock, meshStruct, 'material_index') ??
      readCustomDataLayerData(
        reader,
        meshBlock,
        meshStruct,
        ['face_data', 'pdata'],
        (name) => name === 'material_index'
      );
    if (matAttrBlock && matAttrBlock.len >= facesNum * 4) {
      faceMatIndices = new Int32Array(facesNum);
      for (let i = 0; i < facesNum; i += 1) {
        faceMatIndices[i] = reader.view.getInt32(matAttrBlock.dataOffset + i * 4, le);
      }
    }
  }

  // Corner vertex indices (.corner_vert or MLoop.v)
  let cornerVerts: Int32Array | null = null;
  if (cornersNum > 0) {
    const cornerAttrBlock =
      readAttributeStorageData(reader, meshBlock, meshStruct, '.corner_vert') ??
      readCustomDataLayerData(
        reader,
        meshBlock,
        meshStruct,
        ['corner_data', 'ldata'],
        (name) => name === '.corner_vert'
      );
    if (cornerAttrBlock && cornerAttrBlock.len >= cornersNum * 4) {
      cornerVerts = new Int32Array(cornersNum);
      for (let i = 0; i < cornersNum; i += 1) {
        cornerVerts[i] = reader.view.getInt32(cornerAttrBlock.dataOffset + i * 4, le);
      }
    } else {
      const mloopStruct = reader.getStruct('MLoop');
      const vField = mloopStruct ? reader.field(mloopStruct, 'v') : undefined;
      let mloopBlock = reader.resolvePtr(reader.readPtrField(meshStruct, base, 'mloop'), meshBlock);
      if (!mloopBlock) {
        mloopBlock = readCustomDataLayerData(
          reader,
          meshBlock,
          meshStruct,
          ['corner_data', 'ldata'],
          (_name, type) => type === 26
        );
      }
      if (mloopBlock && mloopStruct && vField) {
        const avail = Math.min(cornersNum, Math.floor(mloopBlock.len / Math.max(1, mloopStruct.size)));
        cornerVerts = new Int32Array(avail);
        for (let i = 0; i < avail; i += 1) {
          cornerVerts[i] = reader.view.getInt32(
            mloopBlock.dataOffset + i * mloopStruct.size + vField.offset,
            le
          );
        }
      }
    }
  }

  // 4. Corner UVs (Blender 5.0+ AttributeStorage Float2, 3.5-4.x CD_PROP_FLOAT2=49, legacy CD_MLOOPUV=16)
  let cornerUvs: Float32Array | null = null;
  if (cornersNum > 0) {
    const uvAttr =
      readAttributeStorageMatch(
        reader,
        meshBlock,
        meshStruct,
        (name, dataType, domain) => domain === 3 && dataType === 6 && /^uv/i.test(name)
      ) ??
      readAttributeStorageMatch(
        reader,
        meshBlock,
        meshStruct,
        (_name, dataType, domain) => domain === 3 && dataType === 6
      );
    if (uvAttr && uvAttr.block.len >= cornersNum * 8) {
      cornerUvs = new Float32Array(cornersNum * 2);
      for (let i = 0; i < cornersNum * 2; i += 1) {
        cornerUvs[i] = reader.view.getFloat32(uvAttr.block.dataOffset + i * 4, le);
      }
    } else {
      const uvCd = readCustomDataLayerMatch(
        reader,
        meshBlock,
        meshStruct,
        ['corner_data', 'ldata'],
        (_name, type) => type === 49 || type === 16
      );
      if (uvCd) {
        if (uvCd.type === 49 && uvCd.block.len >= cornersNum * 8) {
          cornerUvs = new Float32Array(cornersNum * 2);
          for (let i = 0; i < cornersNum * 2; i += 1) {
            cornerUvs[i] = reader.view.getFloat32(uvCd.block.dataOffset + i * 4, le);
          }
        } else if (uvCd.type === 16) {
          const mloopUvStruct = reader.getStruct('MLoopUV');
          const uvField = mloopUvStruct ? reader.field(mloopUvStruct, 'uv') : undefined;
          const stride = mloopUvStruct?.size ?? 12;
          const uvOff = uvField?.offset ?? 0;
          const avail = Math.min(cornersNum, Math.floor(uvCd.block.len / Math.max(8, stride)));
          if (avail > 0) {
            cornerUvs = new Float32Array(avail * 2);
            for (let i = 0; i < avail; i += 1) {
              const off = uvCd.block.dataOffset + i * stride + uvOff;
              cornerUvs[i * 2] = reader.view.getFloat32(off, le);
              cornerUvs[i * 2 + 1] = reader.view.getFloat32(off + 4, le);
            }
          }
        }
      }
    }
  }

  // 5. Vertex / Corner Color Attributes (ColorByte=9 / ColorFloat=10 in 5.0+, CD_PROP_BYTE_COLOR=17 / CD_PROP_COLOR=47)
  let cornerColors: Float32Array | null = null;
  let pointColors: Float32Array | null = null;
  const preferredColorName =
    reader.readStringField(meshStruct, base, 'active_color_attribute') ||
    reader.readStringField(meshStruct, base, 'default_color_attribute');

  // 5a. Blender 5.0+ AttributeStorage
  const colorAttr =
    (preferredColorName
      ? readAttributeStorageMatch(
          reader,
          meshBlock,
          meshStruct,
          (name, dt, dom) =>
            name === preferredColorName && (dt === 9 || dt === 10) && (dom === 0 || dom === 3)
        )
      : null) ??
    readAttributeStorageMatch(
      reader,
      meshBlock,
      meshStruct,
      (_name, dt, dom) => (dt === 9 || dt === 10) && (dom === 0 || dom === 3)
    );
  if (colorAttr) {
    const isFloat = colorAttr.dataType === 10;
    if (colorAttr.domain === 3 && cornersNum > 0) {
      cornerColors = decodeColorBuffer(
        reader.bytes,
        reader.view,
        colorAttr.block,
        cornersNum,
        isFloat,
        le
      );
    } else if (colorAttr.domain === 0) {
      pointColors = decodeColorBuffer(
        reader.bytes,
        reader.view,
        colorAttr.block,
        maxVertIdx,
        isFloat,
        le
      );
    }
  }

  // 5b. Blender 2.7-4.x CustomData (Corner or Point domain)
  if (!cornerColors && !pointColors) {
    const cornerCd =
      (preferredColorName
        ? readCustomDataLayerMatch(
            reader,
            meshBlock,
            meshStruct,
            ['corner_data', 'ldata'],
            (name, type) => name === preferredColorName && (type === 17 || type === 47)
          )
        : null) ??
      readCustomDataLayerMatch(
        reader,
        meshBlock,
        meshStruct,
        ['corner_data', 'ldata'],
        (_name, type) => type === 17 || type === 47
      );
    if (cornerCd && cornersNum > 0) {
      cornerColors = decodeColorBuffer(
        reader.bytes,
        reader.view,
        cornerCd.block,
        cornersNum,
        cornerCd.type === 47,
        le
      );
    } else {
      const pointCd =
        (preferredColorName
          ? readCustomDataLayerMatch(
              reader,
              meshBlock,
              meshStruct,
              ['vert_data', 'vdata'],
              (name, type) => name === preferredColorName && (type === 17 || type === 47)
            )
          : null) ??
        readCustomDataLayerMatch(
          reader,
          meshBlock,
          meshStruct,
          ['vert_data', 'vdata'],
          (_name, type) => type === 17 || type === 47
        );
      if (pointCd) {
        pointColors = decodeColorBuffer(
          reader.bytes,
          reader.view,
          pointCd.block,
          maxVertIdx,
          pointCd.type === 47,
          le
        );
      }
    }
  }

  // Group triangles by material slot so BufferGeometry.addGroup renders multi-material meshes cleanly
  const trisByMat = new Map<number, number[]>();
  const uvsByMat = new Map<number, number[]>();
  const colorsByMat = new Map<number, number[]>();
  const hasUvs = Boolean(cornerUvs);
  const hasColors = Boolean(cornerColors || pointColors);

  const pushTri = (
    matIdx: number,
    a: number,
    b: number,
    c: number,
    ca = -1,
    cb = -1,
    cc = -1
  ) => {
    if (
      a < 0 ||
      b < 0 ||
      c < 0 ||
      a >= maxVertIdx ||
      b >= maxVertIdx ||
      c >= maxVertIdx
    ) {
      return;
    }
    const safeMat = matIdx >= 0 ? matIdx : 0;
    let bucket = trisByMat.get(safeMat);
    if (!bucket) {
      bucket = [];
      trisByMat.set(safeMat, bucket);
    }
    bucket.push(
      vertCoords[a * 3],
      vertCoords[a * 3 + 1],
      vertCoords[a * 3 + 2],
      vertCoords[b * 3],
      vertCoords[b * 3 + 1],
      vertCoords[b * 3 + 2],
      vertCoords[c * 3],
      vertCoords[c * 3 + 1],
      vertCoords[c * 3 + 2]
    );

    if (hasUvs && cornerUvs) {
      let uBucket = uvsByMat.get(safeMat);
      if (!uBucket) {
        uBucket = [];
        uvsByMat.set(safeMat, uBucket);
      }
      const maxUv = cornerUvs.length / 2;
      const pushUv = (ci: number) => {
        if (ci >= 0 && ci < maxUv) {
          uBucket.push(cornerUvs[ci * 2], cornerUvs[ci * 2 + 1]);
        } else {
          uBucket.push(0, 0);
        }
      };
      pushUv(ca);
      pushUv(cb);
      pushUv(cc);
    }

    if (hasColors) {
      let cBucket = colorsByMat.get(safeMat);
      if (!cBucket) {
        cBucket = [];
        colorsByMat.set(safeMat, cBucket);
      }
      const pushColor = (vi: number, ci: number) => {
        if (cornerColors && ci >= 0 && ci * 3 + 2 < cornerColors.length) {
          cBucket.push(cornerColors[ci * 3], cornerColors[ci * 3 + 1], cornerColors[ci * 3 + 2]);
        } else if (pointColors && vi >= 0 && vi * 3 + 2 < pointColors.length) {
          cBucket.push(pointColors[vi * 3], pointColors[vi * 3 + 1], pointColors[vi * 3 + 2]);
        } else {
          cBucket.push(1, 1, 1);
        }
      };
      pushColor(a, ca);
      pushColor(b, cb);
      pushColor(c, cc);
    }
  };

  let extractedFaces = false;

  // 3a. Modern face_offset_indices / poly_offset_indices (Blender 3.6-5.x)
  if (facesNum > 0 && cornerVerts) {
    const offsetsPtr =
      reader.readPtrField(meshStruct, base, 'face_offset_indices') ||
      reader.readPtrField(meshStruct, base, 'poly_offset_indices');
    const offsetsBlock = reader.resolvePtr(offsetsPtr, meshBlock);
    if (offsetsBlock && offsetsBlock.len >= (facesNum + 1) * 4) {
      extractedFaces = true;
      for (let f = 0; f < facesNum; f += 1) {
        const startCorner = reader.view.getInt32(offsetsBlock.dataOffset + f * 4, le);
        const endCorner = reader.view.getInt32(offsetsBlock.dataOffset + (f + 1) * 4, le);
        const n = endCorner - startCorner;
        if (n < 3 || startCorner < 0 || endCorner > cornerVerts.length) continue;
        const matIdx = faceMatIndices ? faceMatIndices[f] : 0;
        const v0 = cornerVerts[startCorner];
        for (let k = 1; k < n - 1; k += 1) {
          const c1 = startCorner + k;
          const c2 = startCorner + k + 1;
          pushTri(matIdx, v0, cornerVerts[c1], cornerVerts[c2], startCorner, c1, c2);
        }
      }
    }
  }

  // 3b. Legacy MPoly array (Blender 2.63-3.5)
  if (!extractedFaces && facesNum > 0 && cornerVerts) {
    const mpolyStruct = reader.getStruct('MPoly');
    let mpolyBlock = reader.resolvePtr(reader.readPtrField(meshStruct, base, 'mpoly'), meshBlock);
    if (!mpolyBlock) {
      mpolyBlock = readCustomDataLayerData(
        reader,
        meshBlock,
        meshStruct,
        ['face_data', 'pdata'],
        (_name, type) => type === 25
      );
    }
    if (mpolyBlock && mpolyStruct) {
      extractedFaces = true;
      const avail = Math.min(facesNum, Math.floor(mpolyBlock.len / Math.max(1, mpolyStruct.size)));
      for (let f = 0; f < avail; f += 1) {
        const fBase = mpolyBlock.dataOffset + f * mpolyStruct.size;
        const loopstart = reader.readIntField(mpolyStruct, fBase, 'loopstart', 0);
        const totloop = reader.readIntField(mpolyStruct, fBase, 'totloop', 0);
        const matIdx = faceMatIndices
          ? faceMatIndices[f]
          : reader.readIntField(mpolyStruct, fBase, 'mat_nr', 0);
        if (totloop < 3 || loopstart < 0 || loopstart + totloop > cornerVerts.length) continue;
        const v0 = cornerVerts[loopstart];
        for (let k = 1; k < totloop - 1; k += 1) {
          const c1 = loopstart + k;
          const c2 = loopstart + k + 1;
          pushTri(matIdx, v0, cornerVerts[c1], cornerVerts[c2], loopstart, c1, c2);
        }
      }
    }
  }

  // 3c. Very old MFace fallback (pre-2.63)
  if (!extractedFaces) {
    const totface = reader.readIntField(meshStruct, base, 'totface', 0);
    const mfaceStruct = reader.getStruct('MFace');
    const mfaceBlock = reader.resolvePtr(reader.readPtrField(meshStruct, base, 'mface'), meshBlock);
    if (totface > 0 && mfaceStruct && mfaceBlock) {
      const avail = Math.min(totface, Math.floor(mfaceBlock.len / Math.max(1, mfaceStruct.size)));
      for (let f = 0; f < avail; f += 1) {
        const fBase = mfaceBlock.dataOffset + f * mfaceStruct.size;
        const v1 = reader.readIntField(mfaceStruct, fBase, 'v1', 0);
        const v2 = reader.readIntField(mfaceStruct, fBase, 'v2', 0);
        const v3 = reader.readIntField(mfaceStruct, fBase, 'v3', 0);
        const v4 = reader.readIntField(mfaceStruct, fBase, 'v4', 0);
        const matIdx = reader.readIntField(mfaceStruct, fBase, 'mat_nr', 0);
        pushTri(matIdx, v1, v2, v3);
        if (v4 !== 0) pushTri(matIdx, v1, v3, v4);
      }
    }
  }

  let totalFloats = 0;
  trisByMat.forEach((arr) => {
    totalFloats += arr.length;
  });
  if (totalFloats === 0) return null;

  const positions = new Float32Array(totalFloats);
  const uvs = hasUvs ? new Float32Array((totalFloats / 3) * 2) : null;
  const colors = hasColors ? new Float32Array(totalFloats) : null;
  const matGroups: Array<{ start: number; count: number; matIndex: number }> = [];
  let floatOffset = 0;
  let uvOffset = 0;
  const sortedMatKeys = [...trisByMat.keys()].sort((a, b) => a - b);
  for (const matIdx of sortedMatKeys) {
    const arr = trisByMat.get(matIdx)!;
    positions.set(arr, floatOffset);
    if (uvs) {
      const uArr = uvsByMat.get(matIdx);
      if (uArr) uvs.set(uArr, uvOffset);
    }
    if (colors) {
      const cArr = colorsByMat.get(matIdx);
      if (cArr) colors.set(cArr, floatOffset);
    }
    matGroups.push({
      start: floatOffset / 3,
      count: arr.length / 3,
      matIndex: matIdx,
    });
    floatOffset += arr.length;
    uvOffset += (arr.length / 3) * 2;
  }

  return { positions, uvs, colors, matGroups, materialPtrs };
}

function sniffImageMime(bytes: Uint8Array): string | null {
  if (bytes.length < 8) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  return null;
}

function extractPackedImageBytes(
  reader: StructReader,
  imBlock: BlendBlock
): { bytes: Uint8Array; mime: string } | null {
  const imageStruct = reader.sdna.structs[imBlock.sdnaIndex] ?? reader.getStruct('Image');
  const packedFileStruct = reader.getStruct('PackedFile');
  if (!imageStruct || !packedFileStruct) return null;

  let pfPtr = reader.readPtrField(imageStruct, imBlock.dataOffset, 'packedfile');
  if (pfPtr === 0n) {
    const firstIpPtr = reader.readListBaseFirst(imageStruct, imBlock.dataOffset, 'packedfiles');
    const ipStruct = reader.getStruct('ImagePackedFile');
    if (firstIpPtr !== 0n && ipStruct) {
      const ipBlock = reader.resolvePtr(firstIpPtr, imBlock);
      if (ipBlock) {
        pfPtr = reader.readPtrField(ipStruct, ipBlock.dataOffset, 'packedfile');
      }
    }
  }
  if (pfPtr === 0n) return null;

  const pfBlock = reader.resolvePtr(pfPtr, imBlock);
  if (!pfBlock) return null;

  const size = reader.readIntField(packedFileStruct, pfBlock.dataOffset, 'size', 0);
  const dataPtr = reader.readPtrField(packedFileStruct, pfBlock.dataOffset, 'data');
  const dataBlock = reader.resolvePtr(dataPtr, imBlock);
  if (!dataBlock || size <= 0) return null;

  const byteLen = Math.min(size, dataBlock.len);
  const slice = reader.bytes.subarray(dataBlock.dataOffset, dataBlock.dataOffset + byteLen);
  const mime = sniffImageMime(slice);
  if (!mime) return null;

  return { bytes: slice.slice(), mime };
}

async function decodePackedTexture(
  THREE: typeof ThreeTypes,
  packed: { bytes: Uint8Array; mime: string },
  isColor: boolean
): Promise<ThreeTypes.Texture | null> {
  if (typeof Blob === 'undefined') return null;
  try {
    const ab = packed.bytes.buffer.slice(
      packed.bytes.byteOffset,
      packed.bytes.byteOffset + packed.bytes.byteLength
    ) as ArrayBuffer;
    const blob = new Blob([ab], { type: packed.mime });

    let source: ImageBitmap | HTMLImageElement | null = null;
    if (typeof createImageBitmap === 'function') {
      source = await createImageBitmap(blob, { imageOrientation: 'flipY' });
    } else if (typeof Image !== 'undefined' && typeof URL !== 'undefined') {
      const url = URL.createObjectURL(blob);
      try {
        source = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = (e) => reject(e);
          img.src = url;
        });
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (!source) return null;

    const tex = new THREE.Texture(source);
    // ImageBitmap already flipped vertically via createImageBitmap({ imageOrientation: 'flipY' })
    tex.flipY = !(typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

interface ExtractedMaterialParams {
  name: string;
  r: number;
  g: number;
  b: number;
  roughness: number;
  metallic: number;
  alpha: number;
  useBaseColorAlpha: boolean;
  emissiveR: number;
  emissiveG: number;
  emissiveB: number;
  emissiveIntensity: number;
  baseColorImagePtr: bigint;
  roughnessImagePtr: bigint;
  normalImagePtr: bigint;
  emissiveImagePtr: bigint;
  usesVertexColor: boolean;
  needsClayFallback: boolean;
}

interface TracedSocketResult {
  color?: [number, number, number];
  value?: number;
  imagePtr?: bigint;
  usesVertexColor?: boolean;
  unsupported?: boolean;
}

function extractMaterialParams(
  reader: StructReader,
  matBlock: BlendBlock
): ExtractedMaterialParams {
  const matStruct = reader.sdna.structs[matBlock.sdnaIndex] ?? reader.getStruct('Material');
  if (!matStruct) {
    return {
      name: 'Material',
      r: 0.85,
      g: 0.87,
      b: 0.91,
      roughness: 0.62,
      metallic: 0.04,
      alpha: 1,
      useBaseColorAlpha: false,
      emissiveR: 0,
      emissiveG: 0,
      emissiveB: 0,
      emissiveIntensity: 0,
      baseColorImagePtr: 0n,
      roughnessImagePtr: 0n,
      normalImagePtr: 0n,
      emissiveImagePtr: 0n,
      usesVertexColor: false,
      needsClayFallback: true,
    };
  }

  const base = matBlock.dataOffset;
  const name = stripBlendIdPrefix(reader.readIdName(matStruct, base)) || 'Material';
  let r = reader.readFloatField(matStruct, base, 'r', 0.8);
  let g = reader.readFloatField(matStruct, base, 'g', 0.8);
  let b = reader.readFloatField(matStruct, base, 'b', 0.8);
  let roughness = reader.readFloatField(matStruct, base, 'roughness', 0.45);
  let metallic = reader.readFloatField(matStruct, base, 'metallic', 0.0);
  let alpha = reader.readFloatField(
    matStruct,
    base,
    'a',
    reader.readFloatField(matStruct, base, 'alpha', 1.0)
  );
  if (!Number.isFinite(alpha) || alpha <= 0) alpha = 1.0;

  let useBaseColorAlpha = false;
  let emissiveR = 0;
  let emissiveG = 0;
  let emissiveB = 0;
  let emissiveIntensity = 0;
  let baseColorImagePtr = 0n;
  let roughnessImagePtr = 0n;
  let normalImagePtr = 0n;
  let emissiveImagePtr = 0n;
  let usesVertexColor = false;
  let needsClayFallback = false;

  const nodeTreePtr = reader.readPtrField(matStruct, base, 'nodetree');
  const nodeTreeBlock = reader.resolvePtr(nodeTreePtr, matBlock);
  const nodeTreeStruct = reader.getStruct('bNodeTree');
  const nodeStruct = reader.getStruct('bNode');
  const socketStruct = reader.getStruct('bNodeSocket');
  const linkStruct = reader.getStruct('bNodeLink');
  const rgbaValStruct = reader.getStruct('bNodeSocketValueRGBA');
  const floatValStruct = reader.getStruct('bNodeSocketValueFloat');

  if (nodeTreeBlock && nodeTreeStruct && nodeStruct && socketStruct) {
    const resolveLocal = (ptr: bigint): BlendBlock | null =>
      reader.resolvePtr(ptr, matBlock) ?? reader.resolvePtr(ptr, nodeTreeBlock);

    // 1. Collect all nodes
    const nodesByAddr = new Map<bigint, BlendBlock>();
    const allNodes: BlendBlock[] = [];
    let nodePtr = reader.readListBaseFirst(nodeTreeStruct, nodeTreeBlock.dataOffset, 'nodes');
    let guard = 0;
    while (nodePtr !== 0n && guard < 256) {
      guard += 1;
      const nb = resolveLocal(nodePtr);
      if (!nb) break;
      nodesByAddr.set(nb.oldAddr, nb);
      allNodes.push(nb);
      nodePtr = reader.readPtrField(nodeStruct, nb.dataOffset, 'next');
    }

    // 2. Collect all incoming links keyed by target socket address
    const incomingLinkByToSock = new Map<bigint, { fromNodePtr: bigint; fromSockPtr: bigint }>();
    if (linkStruct) {
      let linkPtr = reader.readListBaseFirst(nodeTreeStruct, nodeTreeBlock.dataOffset, 'links');
      let lGuard = 0;
      while (linkPtr !== 0n && lGuard < 512) {
        lGuard += 1;
        const lb = resolveLocal(linkPtr);
        if (!lb) break;
        const toSock = reader.readPtrField(linkStruct, lb.dataOffset, 'tosock');
        const fromNode = reader.readPtrField(linkStruct, lb.dataOffset, 'fromnode');
        const fromSock = reader.readPtrField(linkStruct, lb.dataOffset, 'fromsock');
        if (toSock !== 0n && fromNode !== 0n && !incomingLinkByToSock.has(toSock)) {
          incomingLinkByToSock.set(toSock, { fromNodePtr: fromNode, fromSockPtr: fromSock });
        }
        linkPtr = reader.readPtrField(linkStruct, lb.dataOffset, 'next');
      }
    }

    const getNodeSockets = (nb: BlendBlock, listField: 'inputs' | 'outputs'): BlendBlock[] => {
      const out: BlendBlock[] = [];
      let sp = reader.readListBaseFirst(nodeStruct, nb.dataOffset, listField);
      let sGuard = 0;
      while (sp !== 0n && sGuard < 64) {
        sGuard += 1;
        const sb = resolveLocal(sp);
        if (!sb) break;
        out.push(sb);
        sp = reader.readPtrField(socketStruct, sb.dataOffset, 'next');
      }
      return out;
    };

    const readSocketRgba = (sb: BlendBlock): [number, number, number] | null => {
      if (!rgbaValStruct) return null;
      const defBlock = resolveLocal(reader.readPtrField(socketStruct, sb.dataOffset, 'default_value'));
      if (!defBlock) return null;
      const arr = reader.readFloatArrayField(rgbaValStruct, defBlock.dataOffset, 'value', 4);
      return arr ? [arr[0], arr[1], arr[2]] : null;
    };

    const readSocketFloat = (sb: BlendBlock): number | null => {
      if (!floatValStruct) return null;
      const defBlock = resolveLocal(reader.readPtrField(socketStruct, sb.dataOffset, 'default_value'));
      if (!defBlock) return null;
      const v = reader.readFloatField(floatValStruct, defBlock.dataOffset, 'value', Number.NaN);
      return Number.isFinite(v) ? v : null;
    };

    const traceSocket = (sb: BlendBlock, depth: number): TracedSocketResult => {
      const link = incomingLinkByToSock.get(sb.oldAddr);
      if (!link || depth > 8) {
        const col = readSocketRgba(sb);
        const val = readSocketFloat(sb);
        return {
          ...(col ? { color: col } : {}),
          ...(val !== null ? { value: val } : {}),
        };
      }

      const fromNode = nodesByAddr.get(link.fromNodePtr) ?? resolveLocal(link.fromNodePtr);
      if (!fromNode) return { unsupported: true };

      const idname = reader.readStringField(nodeStruct, fromNode.dataOffset, 'idname');

      if (idname === 'ShaderNodeTexImage') {
        const imgPtr = reader.readPtrField(nodeStruct, fromNode.dataOffset, 'id');
        return imgPtr !== 0n ? { imagePtr: imgPtr } : { unsupported: true };
      }
      if (idname === 'ShaderNodeRGB') {
        const outs = getNodeSockets(fromNode, 'outputs');
        const col = outs[0] ? readSocketRgba(outs[0]) : null;
        return col ? { color: col } : { unsupported: true };
      }
      if (idname === 'ShaderNodeValue') {
        const outs = getNodeSockets(fromNode, 'outputs');
        const val = outs[0] ? readSocketFloat(outs[0]) : null;
        return val !== null ? { value: val } : { unsupported: true };
      }
      if (idname === 'ShaderNodeVertexColor' || idname === 'ShaderNodeAttribute') {
        return { usesVertexColor: true };
      }

      // Pass-through / color-adjust / normal-map / mix / separate / AO nodes: inspect primary linked inputs
      if (
        idname === 'ShaderNodeMix' ||
        idname === 'ShaderNodeMixRGB' ||
        idname === 'ShaderNodeHueSaturation' ||
        idname === 'ShaderNodeBrightContrast' ||
        idname === 'ShaderNodeGamma' ||
        idname === 'ShaderNodeInvert' ||
        idname === 'ShaderNodeNormalMap' ||
        idname === 'ShaderNodeBump' ||
        idname === 'ShaderNodeMapRange' ||
        idname === 'ShaderNodeSeparateColor' ||
        idname === 'ShaderNodeSeparateRGB' ||
        idname === 'ShaderNodeAmbientOcclusion'
      ) {
        const ins = getNodeSockets(fromNode, 'inputs');
        const preferred = ins.filter((inp) => {
          const sName = reader.readStringField(socketStruct, inp.dataOffset, 'name');
          return (
            sName === 'Color' ||
            sName === 'Color1' ||
            sName === 'Color2' ||
            sName === 'A' ||
            sName === 'B' ||
            sName === 'Image' ||
            sName === 'Height' ||
            sName === 'Value'
          );
        });
        // Check linked inputs first (so Mix(ImageTexture, Factor) finds the ImageTexture!)
        for (const inp of preferred) {
          if (!incomingLinkByToSock.has(inp.oldAddr)) continue;
          const res = traceSocket(inp, depth + 1);
          if (res.imagePtr || res.color || res.usesVertexColor || res.value !== undefined) {
            return res;
          }
        }
        // Fallback to first unlinked color/value input
        for (const inp of preferred) {
          const col = readSocketRgba(inp);
          if (col) return { color: col };
          const val = readSocketFloat(inp);
          if (val !== null) return { value: val };
        }
      }

      return { unsupported: true };
    };

    // 3. Find the active surface shader starting from ShaderNodeOutputMaterial
    const resolveSurfaceShader = (nb: BlendBlock, depth: number): BlendBlock | null => {
      if (depth > 6) return null;
      const idname = reader.readStringField(nodeStruct, nb.dataOffset, 'idname');
      const nodeType = reader.readIntField(nodeStruct, nb.dataOffset, 'type', 0);

      if (
        idname === 'ShaderNodeBsdfPrincipled' ||
        nodeType === 193 ||
        idname === 'ShaderNodeBsdfDiffuse' ||
        idname === 'ShaderNodeBsdfGlossy' ||
        idname === 'ShaderNodeEmission' ||
        idname === 'ShaderNodeBsdfGlass' ||
        idname === 'ShaderNodeGroup'
      ) {
        return nb;
      }

      if (idname === 'ShaderNodeOutputMaterial') {
        const ins = getNodeSockets(nb, 'inputs');
        const surf = ins.find(
          (s) => reader.readStringField(socketStruct, s.dataOffset, 'name') === 'Surface'
        );
        const link = surf ? incomingLinkByToSock.get(surf.oldAddr) : undefined;
        if (link) {
          const upstream = nodesByAddr.get(link.fromNodePtr) ?? resolveLocal(link.fromNodePtr);
          if (upstream) return resolveSurfaceShader(upstream, depth + 1);
        }
        return null;
      }

      if (idname === 'ShaderNodeMixShader' || idname === 'ShaderNodeAddShader') {
        const ins = getNodeSockets(nb, 'inputs');
        // Check if mixing with ShaderNodeBsdfTransparent (common Blender 2.7x/Cycles alpha pattern)
        if (idname === 'ShaderNodeMixShader' && ins.length >= 3) {
          const facTraced = traceSocket(ins[0], depth + 1);
          const l1 = incomingLinkByToSock.get(ins[1].oldAddr);
          const l2 = incomingLinkByToSock.get(ins[2].oldAddr);
          const n1 = l1 ? nodesByAddr.get(l1.fromNodePtr) ?? resolveLocal(l1.fromNodePtr) : null;
          const n2 = l2 ? nodesByAddr.get(l2.fromNodePtr) ?? resolveLocal(l2.fromNodePtr) : null;
          const id1 = n1 ? reader.readStringField(nodeStruct, n1.dataOffset, 'idname') : '';
          const id2 = n2 ? reader.readStringField(nodeStruct, n2.dataOffset, 'idname') : '';
          if (id1 === 'ShaderNodeBsdfTransparent' && n2) {
            if (facTraced.imagePtr) useBaseColorAlpha = true;
            else if (facTraced.value !== undefined) alpha = Math.min(alpha, facTraced.value);
            return resolveSurfaceShader(n2, depth + 1);
          }
          if (id2 === 'ShaderNodeBsdfTransparent' && n1) {
            if (facTraced.imagePtr) useBaseColorAlpha = true;
            else if (facTraced.value !== undefined) alpha = Math.min(alpha, 1 - facTraced.value);
            return resolveSurfaceShader(n1, depth + 1);
          }
        }
        for (const inp of ins) {
          const link = incomingLinkByToSock.get(inp.oldAddr);
          if (!link) continue;
          const upstream = nodesByAddr.get(link.fromNodePtr) ?? resolveLocal(link.fromNodePtr);
          if (!upstream) continue;
          const found = resolveSurfaceShader(upstream, depth + 1);
          if (found) return found;
        }
      }

      return null;
    };

    const outputNode = allNodes.find(
      (n) => reader.readStringField(nodeStruct, n.dataOffset, 'idname') === 'ShaderNodeOutputMaterial'
    );
    let shaderNode = outputNode ? resolveSurfaceShader(outputNode, 0) : null;
    if (!shaderNode) {
      shaderNode =
        allNodes.find((n) => {
          const id = reader.readStringField(nodeStruct, n.dataOffset, 'idname');
          const t = reader.readIntField(nodeStruct, n.dataOffset, 'type', 0);
          return id === 'ShaderNodeBsdfPrincipled' || t === 193;
        }) ??
        allNodes.find((n) => {
          const id = reader.readStringField(nodeStruct, n.dataOffset, 'idname');
          return (
            id === 'ShaderNodeBsdfDiffuse' ||
            id === 'ShaderNodeBsdfGlossy' ||
            id === 'ShaderNodeEmission' ||
            id === 'ShaderNodeBsdfGlass'
          );
        }) ??
        null;
    }

    if (shaderNode) {
      const shaderId = reader.readStringField(nodeStruct, shaderNode.dataOffset, 'idname');
      const isEmissionNode = shaderId === 'ShaderNodeEmission';
      const isGlassNode = shaderId === 'ShaderNodeBsdfGlass';
      const isGroupNode = shaderId === 'ShaderNodeGroup';
      if (isGlassNode) {
        alpha = 0.45;
        roughness = 0.08;
      }

      const inputs = getNodeSockets(shaderNode, 'inputs');
      let matchedGroupInput = false;
      for (const sb of inputs) {
        const sockName = reader.readStringField(socketStruct, sb.dataOffset, 'name');
        const sockKey = sockName.toLowerCase().replace(/[\s_-]+/g, '');

        if (
          sockName === 'Base Color' ||
          sockKey === 'basecolor' ||
          sockKey === 'basecolorfactor' ||
          (!isEmissionNode && (sockName === 'Color' || sockKey === 'albedo' || sockKey === 'diffusecolor'))
        ) {
          matchedGroupInput = true;
          const traced = traceSocket(sb, 0);
          if (traced.imagePtr) {
            baseColorImagePtr = traced.imagePtr;
          } else if (traced.usesVertexColor) {
            usesVertexColor = true;
          } else if (traced.color) {
            [r, g, b] = traced.color;
          } else if (traced.unsupported) {
            needsClayFallback = true;
          }
        } else if (isEmissionNode && sockName === 'Color') {
          const traced = traceSocket(sb, 0);
          if (traced.imagePtr) {
            emissiveImagePtr = traced.imagePtr;
            baseColorImagePtr = traced.imagePtr;
          } else if (traced.color) {
            [r, g, b] = traced.color;
            [emissiveR, emissiveG, emissiveB] = traced.color;
          }
          emissiveIntensity = Math.max(emissiveIntensity, 1.0);
        } else if (isEmissionNode && sockName === 'Strength') {
          const traced = traceSocket(sb, 0);
          if (traced.value !== undefined) {
            emissiveIntensity = Math.min(2.5, Math.max(0, traced.value));
          }
        } else if (sockName === 'Roughness' || sockKey === 'roughnessfactor') {
          matchedGroupInput = true;
          const traced = traceSocket(sb, 0);
          if (traced.imagePtr) roughnessImagePtr = traced.imagePtr;
          else if (traced.value !== undefined) roughness = traced.value;
        } else if (sockName === 'Metallic' || sockKey === 'metallicfactor') {
          matchedGroupInput = true;
          const traced = traceSocket(sb, 0);
          if (traced.value !== undefined) metallic = traced.value;
        } else if (sockName === 'Alpha' || sockKey === 'alpha' || sockKey === 'opacity') {
          matchedGroupInput = true;
          const traced = traceSocket(sb, 0);
          if (traced.imagePtr) useBaseColorAlpha = true;
          else if (traced.value !== undefined) alpha = traced.value;
        } else if (
          sockName === 'Emission Color' ||
          sockName === 'Emission' ||
          sockKey === 'emissive' ||
          sockKey === 'emissivefactor'
        ) {
          matchedGroupInput = true;
          const traced = traceSocket(sb, 0);
          if (traced.imagePtr) {
            emissiveImagePtr = traced.imagePtr;
          } else if (traced.color) {
            [emissiveR, emissiveG, emissiveB] = traced.color;
          }
        } else if (sockName === 'Emission Strength' || sockKey === 'emissivestrength') {
          const traced = traceSocket(sb, 0);
          if (traced.value !== undefined) {
            emissiveIntensity = Math.min(2.5, Math.max(0, traced.value));
          }
        } else if (sockName === 'Normal' || sockKey === 'normal') {
          if (incomingLinkByToSock.has(sb.oldAddr)) {
            const traced = traceSocket(sb, 0);
            if (traced.imagePtr) normalImagePtr = traced.imagePtr;
          }
        }
      }
      if (isGroupNode && !matchedGroupInput) {
        needsClayFallback = true;
      }
    } else if (allNodes.length > 0) {
      // Unrecognized custom/procedural node tree -> graceful clay fallback
      needsClayFallback = true;
    }
  }

  return {
    name,
    r: Math.min(1, Math.max(0, Number.isFinite(r) ? r : 0.8)),
    g: Math.min(1, Math.max(0, Number.isFinite(g) ? g : 0.8)),
    b: Math.min(1, Math.max(0, Number.isFinite(b) ? b : 0.8)),
    roughness: Math.min(1, Math.max(0.05, Number.isFinite(roughness) ? roughness : 0.45)),
    metallic: Math.min(1, Math.max(0, Number.isFinite(metallic) ? metallic : 0.0)),
    alpha: Math.min(1, Math.max(0.05, Number.isFinite(alpha) ? alpha : 1.0)),
    useBaseColorAlpha,
    emissiveR: Math.min(1, Math.max(0, Number.isFinite(emissiveR) ? emissiveR : 0)),
    emissiveG: Math.min(1, Math.max(0, Number.isFinite(emissiveG) ? emissiveG : 0)),
    emissiveB: Math.min(1, Math.max(0, Number.isFinite(emissiveB) ? emissiveB : 0)),
    emissiveIntensity: Math.min(2.5, Math.max(0, Number.isFinite(emissiveIntensity) ? emissiveIntensity : 0)),
    baseColorImagePtr,
    roughnessImagePtr,
    normalImagePtr,
    emissiveImagePtr,
    usesVertexColor,
    needsClayFallback,
  };
}

function buildObjectLocalMatrix(
  THREE: typeof ThreeTypes,
  reader: StructReader,
  obBlock: BlendBlock,
  obStruct: SDNAStruct
): ThreeTypes.Matrix4 {
  const base = obBlock.dataOffset;
  const loc = reader.readFloatArrayField(obStruct, base, 'loc', 3) ?? [0, 0, 0];
  const scale =
    reader.readFloatArrayField(obStruct, base, 'scale', 3) ??
    reader.readFloatArrayField(obStruct, base, 'size', 3) ?? [1, 1, 1];
  const rotmode = reader.readIntField(obStruct, base, 'rotmode', 1);

  const pos = new THREE.Vector3(loc[0], loc[1], loc[2]);
  const scl = new THREE.Vector3(scale[0], scale[1], scale[2]);
  const quat = new THREE.Quaternion();

  if (rotmode === 0) {
    // ROT_MODE_QUAT: Blender stores [w, x, y, z]
    const q = reader.readFloatArrayField(obStruct, base, 'quat', 4);
    if (q) quat.set(q[1], q[2], q[3], q[0]).normalize();
  } else if (rotmode === -1) {
    // ROT_MODE_AXISANGLE
    const axis = reader.readFloatArrayField(obStruct, base, 'rotAxis', 3);
    const angle = reader.readFloatField(obStruct, base, 'rotAngle', 0);
    if (axis) {
      const v = new THREE.Vector3(axis[0], axis[1], axis[2]);
      if (v.lengthSq() > 1e-8) quat.setFromAxisAngle(v.normalize(), angle);
    }
  } else {
    const rot = reader.readFloatArrayField(obStruct, base, 'rot', 3) ?? [0, 0, 0];
    // Blender rotmode: 1=XYZ, 2=XZY, 3=YXZ, 4=YZX, 5=ZXY, 6=ZYX
    // Note: Blender applies extrinsic XYZ = intrinsic ZYX in Three.js
    const orderMap: Record<number, ThreeTypes.EulerOrder> = {
      1: 'ZYX',
      2: 'YZX',
      3: 'ZXY',
      4: 'XZY',
      5: 'YXZ',
      6: 'XYZ',
    };
    const order = orderMap[rotmode] ?? 'ZYX';
    quat.setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], order));
  }

  return new THREE.Matrix4().compose(pos, quat, scl);
}

function extractThumbnail(
  bytes: Uint8Array,
  view: DataView,
  testBlock: BlendBlock | null,
  le: boolean
): { width: number; height: number; rgba: Uint8ClampedArray } | null {
  if (!testBlock || testBlock.len < 8) return null;
  const w = view.getUint32(testBlock.dataOffset, le);
  const h = view.getUint32(testBlock.dataOffset + 4, le);
  if (w < 16 || h < 16 || w > 512 || h > 512) return null;
  const pixelBytes = w * h * 4;
  if (testBlock.len < 8 + pixelBytes) return null;

  // Flip vertically (Blender stores TEST thumbnails bottom-up)
  const rgba = new Uint8ClampedArray(pixelBytes);
  const srcStart = testBlock.dataOffset + 8;
  const rowBytes = w * 4;
  for (let y = 0; y < h; y += 1) {
    const srcRow = srcStart + (h - 1 - y) * rowBytes;
    rgba.set(bytes.subarray(srcRow, srcRow + rowBytes), y * rowBytes);
  }
  return { width: w, height: h, rgba };
}

export async function parseBlendToThreeGroup(
  THREE: typeof ThreeTypes,
  buffer: ArrayBuffer
): Promise<ParsedBlendResult> {
  let bytes: Uint8Array = new Uint8Array(buffer);
  let compression: 'None' | 'Zstd' | 'Gzip' = 'None';

  // Detect Zstd (Blender 3.0+) or Gzip (Blender 2.x)
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x28 &&
    bytes[1] === 0xb5 &&
    bytes[2] === 0x2f &&
    bytes[3] === 0xfd
  ) {
    compression = 'Zstd';
    const { decompress } = await import('fzstd');
    bytes = decompress(bytes);
  } else if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    compression = 'Gzip';
    const { gunzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
    bytes = gunzipSync(bytes);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = parseHeader(bytes);
  const { idBlocksByCode, globalByAddr, globalDataByAddr, dnaBlock, testBlock } = parseBlocks(
    bytes,
    view,
    header
  );

  if (!dnaBlock) {
    throw new Error('Could not find SDNA schema (DNA1) inside this .blend file.');
  }

  const sdna = parseSDNA(bytes, view, dnaBlock, header);
  const reader = new StructReader(bytes, view, header, sdna, globalByAddr, globalDataByAddr);
  const thumbnail = extractThumbnail(bytes, view, testBlock, header.littleEndian);

  // Inspect IM blocks: extract packed images and count unpacked external references
  const imageBlocks = idBlocksByCode.get('IM') ?? [];
  const imageStruct = reader.getStruct('Image');
  const packedImageMap = new Map<bigint, { bytes: Uint8Array; mime: string }>();
  let packedImages = 0;
  let externalImages = 0;

  if (imageStruct) {
    for (const imBlk of imageBlocks) {
      const packed = extractPackedImageBytes(reader, imBlk);
      if (packed) {
        packedImages += 1;
        if (imBlk.oldAddr !== 0n) packedImageMap.set(imBlk.oldAddr, packed);
      } else {
        // Count genuine external image references (skip built-in Render Result / Viewer Node)
        const imgName = stripBlendIdPrefix(reader.readIdName(imageStruct, imBlk.dataOffset));
        const filepath =
          reader.readStringField(imageStruct, imBlk.dataOffset, 'filepath') ||
          reader.readStringField(imageStruct, imBlk.dataOffset, 'name');
        const source = reader.readIntField(imageStruct, imBlk.dataOffset, 'source', 1);
        const isBuiltin =
          imgName === 'Render Result' || imgName === 'Viewer Node' || source === 4 || source === 5;
        if (!isBuiltin && (filepath.length > 0 || source === 1)) {
          externalImages += 1;
        }
      }
    }
  }

  // Decoded Three.js texture cache keyed by "<imgPtr>:<srgb|lin>"
  const textureCache = new Map<string, ThreeTypes.Texture | null>();
  const getPackedTexture = async (
    imgPtr: bigint,
    isColor: boolean
  ): Promise<ThreeTypes.Texture | null> => {
    if (imgPtr === 0n) return null;
    const key = `${imgPtr.toString()}:${isColor ? 'srgb' : 'lin'}`;
    if (textureCache.has(key)) return textureCache.get(key) ?? null;

    let packed = packedImageMap.get(imgPtr) ?? null;
    if (!packed) {
      const imBlk = reader.resolvePtr(imgPtr);
      if (imBlk) {
        packed = extractPackedImageBytes(reader, imBlk);
        if (packed) packedImageMap.set(imgPtr, packed);
      }
    }
    if (!packed) {
      textureCache.set(key, null);
      return null;
    }

    const tex = await decodePackedTexture(THREE, packed, isColor);
    textureCache.set(key, tex);
    return tex;
  };

  // Shared neutral clay / white-model materials
  const createClayMaterial = (name: string): ThreeTypes.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({
      name,
      color: 0xd8dee9,
      roughness: 0.62,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });

  const defaultMaterial = createClayMaterial('Clay Default');
  const vertexColorDefaultMaterial = new THREE.MeshStandardMaterial({
    name: 'Vertex Color',
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.52,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });

  // Material cache with guaranteed clay fallback for unsupported shaders / missing textures
  const materialBlocks = idBlocksByCode.get('MA') ?? [];
  const materialCache = new Map<bigint, ThreeTypes.MeshStandardMaterial>();
  let materialFallbacks = 0;

  const getThreeMaterial = async (matPtr: bigint): Promise<ThreeTypes.MeshStandardMaterial> => {
    const existing = materialCache.get(matPtr);
    if (existing) return existing;

    const matBlock = reader.resolvePtr(matPtr);
    if (!matBlock) {
      materialFallbacks += 1;
      const fallback = createClayMaterial('Clay Fallback');
      materialCache.set(matPtr, fallback);
      return fallback;
    }

    try {
      const p = extractMaterialParams(reader, matBlock);

      const [baseColorTex, roughnessTex, normalTex, emissiveTex] = await Promise.all([
        p.baseColorImagePtr !== 0n ? getPackedTexture(p.baseColorImagePtr, true) : Promise.resolve(null),
        p.roughnessImagePtr !== 0n ? getPackedTexture(p.roughnessImagePtr, false) : Promise.resolve(null),
        p.normalImagePtr !== 0n ? getPackedTexture(p.normalImagePtr, false) : Promise.resolve(null),
        p.emissiveImagePtr !== 0n ? getPackedTexture(p.emissiveImagePtr, true) : Promise.resolve(null),
      ]);

      const missingBaseTex = p.baseColorImagePtr !== 0n && !baseColorTex;
      const fallbackToClay = missingBaseTex || (p.needsClayFallback && !baseColorTex && !p.usesVertexColor);

      if (fallbackToClay) {
        materialFallbacks += 1;
        const clay = createClayMaterial(p.name);
        if (p.alpha < 0.99) {
          clay.transparent = true;
          clay.opacity = p.alpha;
          clay.depthWrite = p.alpha > 0.5;
        }
        materialCache.set(matPtr, clay);
        return clay;
      }

      const color =
        baseColorTex || p.usesVertexColor
          ? new THREE.Color(0xffffff)
          : new THREE.Color().setRGB(p.r, p.g, p.b, THREE.LinearSRGBColorSpace);

      const mat = new THREE.MeshStandardMaterial({
        name: p.name,
        color,
        roughness: roughnessTex ? 1.0 : p.roughness,
        metalness: p.metallic,
        side: THREE.DoubleSide,
      });

      if (baseColorTex) {
        mat.map = baseColorTex;
        if (p.useBaseColorAlpha) {
          mat.transparent = true;
          mat.alphaTest = 0.02;
        }
      }
      if (p.usesVertexColor && !baseColorTex) {
        mat.vertexColors = true;
        mat.userData.usesVertexColor = true;
      }
      if (roughnessTex) {
        mat.roughnessMap = roughnessTex;
      }
      if (normalTex) {
        mat.normalMap = normalTex;
      }
      if (emissiveTex) {
        mat.emissiveMap = emissiveTex;
        mat.emissive = new THREE.Color(0xffffff);
        mat.emissiveIntensity = Math.max(p.emissiveIntensity, 1.0);
      } else if (
        p.emissiveIntensity > 0 &&
        (p.emissiveR > 0.001 || p.emissiveG > 0.001 || p.emissiveB > 0.001)
      ) {
        mat.emissive = new THREE.Color().setRGB(
          p.emissiveR,
          p.emissiveG,
          p.emissiveB,
          THREE.LinearSRGBColorSpace
        );
        mat.emissiveIntensity = p.emissiveIntensity;
      }
      if (p.alpha < 0.99) {
        mat.transparent = true;
        mat.opacity = p.alpha;
        mat.depthWrite = p.alpha > 0.5;
      }

      materialCache.set(matPtr, mat);
      return mat;
    } catch {
      materialFallbacks += 1;
      const fallback = createClayMaterial('Clay Fallback');
      materialCache.set(matPtr, fallback);
      return fallback;
    }
  };

  // Helper to attach position, UV, and vertex-color attributes cleanly
  const buildGeometryFromMeshData = (meshData: ExtractedMeshData): ThreeTypes.BufferGeometry => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(meshData.positions.slice(), 3));
    if (meshData.uvs) {
      geom.setAttribute('uv', new THREE.BufferAttribute(meshData.uvs.slice(), 2));
    }
    if (meshData.colors) {
      geom.setAttribute('color', new THREE.BufferAttribute(meshData.colors.slice(), 3));
    }
    geom.computeVertexNormals();
    return geom;
  };

  // Guard: if a shader requested vertex colors but the mesh has none, fall back to clay so it never renders black
  const adaptMatForMesh = (
    mat: ThreeTypes.MeshStandardMaterial,
    hasColors: boolean
  ): ThreeTypes.MeshStandardMaterial => {
    if (mat.userData?.usesVertexColor && !hasColors) {
      return defaultMaterial;
    }
    return mat;
  };

  // Mesh extraction cache (multiple Objects can instance the same Mesh datablock)
  const meshCache = new Map<bigint, ExtractedMeshData | null>();
  const getMeshData = (meshPtr: bigint): ExtractedMeshData | null => {
    if (meshCache.has(meshPtr)) return meshCache.get(meshPtr) ?? null;
    const meshBlock = reader.resolvePtr(meshPtr);
    const extracted = meshBlock ? extractMeshData(reader, meshBlock) : null;
    meshCache.set(meshPtr, extracted);
    return extracted;
  };

  // Object world matrix resolver (supports both obmat <=4.1 and loc/rot/scale + parent hierarchy 4.2-5.x)
  const obBlocks = idBlocksByCode.get('OB') ?? [];
  const obByAddr = new Map<bigint, BlendBlock>();
  for (const ob of obBlocks) {
    if (ob.oldAddr !== 0n) obByAddr.set(ob.oldAddr, ob);
  }

  const worldMatCache = new Map<bigint, ThreeTypes.Matrix4>();
  const resolvingSet = new Set<bigint>();

  const getObjectWorldMatrix = (obBlock: BlendBlock): ThreeTypes.Matrix4 => {
    const cached = worldMatCache.get(obBlock.oldAddr);
    if (cached) return cached;
    if (resolvingSet.has(obBlock.oldAddr)) return new THREE.Matrix4();
    resolvingSet.add(obBlock.oldAddr);

    const obStruct = reader.sdna.structs[obBlock.sdnaIndex] ?? reader.getStruct('Object');
    let world = new THREE.Matrix4();

    if (obStruct) {
      const obmatArr = reader.readFloatArrayField(obStruct, obBlock.dataOffset, 'obmat', 16);
      const hasValidObmat =
        obmatArr !== null && obmatArr.some((v) => Math.abs(v) > 1e-6);

      if (hasValidObmat && obmatArr) {
        world.fromArray(obmatArr);
      } else {
        const local = buildObjectLocalMatrix(THREE, reader, obBlock, obStruct);
        const parentPtr = reader.readPtrField(obStruct, obBlock.dataOffset, 'parent');
        const parentBlock = parentPtr !== 0n ? obByAddr.get(parentPtr) : undefined;
        if (parentBlock) {
          const parentWorld = getObjectWorldMatrix(parentBlock);
          const parentInvArr = reader.readFloatArrayField(obStruct, obBlock.dataOffset, 'parentinv', 16);
          const parentInv = new THREE.Matrix4();
          if (parentInvArr && parentInvArr.some((v) => Math.abs(v) > 1e-6)) {
            parentInv.fromArray(parentInvArr);
          }
          world = parentWorld.clone().multiply(parentInv).multiply(local);
        } else {
          world = local;
        }
      }
    }

    resolvingSet.delete(obBlock.oldAddr);
    worldMatCache.set(obBlock.oldAddr, world);
    return world;
  };

  // Traverse all OB blocks
  const rootGroup = new THREE.Group();
  rootGroup.name = 'Blender Scene';

  const modStruct = reader.getStruct('ModifierData');
  let meshObjects = 0;
  let cameras = 0;
  let lights = 0;
  let otherObjects = 0;
  let modifierCount = 0;
  let hasGeometryNodes = false;

  for (const obBlock of obBlocks) {
    const obStruct = reader.sdna.structs[obBlock.sdnaIndex] ?? reader.getStruct('Object');
    if (!obStruct) continue;

    const obType = reader.readIntField(obStruct, obBlock.dataOffset, 'type', 0);
    if (obType === 11) {
      cameras += 1;
      continue;
    }
    if (obType === 10) {
      lights += 1;
      continue;
    }
    if (obType !== 1) {
      otherObjects += 1;
      continue;
    }

    // Count modifiers and check for Geometry Nodes (eModifierType_Nodes = 56)
    if (modStruct) {
      let modPtr = reader.readListBaseFirst(obStruct, obBlock.dataOffset, 'modifiers');
      let mGuard = 0;
      while (modPtr !== 0n && mGuard < 64) {
        mGuard += 1;
        const modBlock = reader.resolvePtr(modPtr, obBlock);
        if (!modBlock) break;
        modifierCount += 1;
        const mType = reader.readIntField(modStruct, modBlock.dataOffset, 'type', 0);
        const mName = reader.readStringField(modStruct, modBlock.dataOffset, 'name');
        if (mType === 56 || /geometry\s*nodes/i.test(mName)) {
          hasGeometryNodes = true;
        }
        modPtr = reader.readPtrField(modStruct, modBlock.dataOffset, 'next');
      }
    }

    const dataPtr = reader.readPtrField(obStruct, obBlock.dataOffset, 'data');
    const meshData = getMeshData(dataPtr);
    if (!meshData) {
      otherObjects += 1;
      continue;
    }

    // Resolve material slots (Object.mat overrides Mesh.mat when matbits[i] is set)
    const obTotcol = reader.readIntField(obStruct, obBlock.dataOffset, 'totcol', 0);
    const obMatArrBlock = reader.resolvePtr(
      reader.readPtrField(obStruct, obBlock.dataOffset, 'mat'),
      obBlock
    );
    const matbitsBlock = reader.resolvePtr(
      reader.readPtrField(obStruct, obBlock.dataOffset, 'matbits'),
      obBlock
    );

    const hasVertexColors = meshData.colors !== null;
    const fallbackMat = hasVertexColors ? vertexColorDefaultMaterial : defaultMaterial;
    const slotCount = Math.max(meshData.materialPtrs.length, obTotcol);
    const resolvedMats: ThreeTypes.MeshStandardMaterial[] = [];
    for (let i = 0; i < slotCount; i += 1) {
      const useObjSlot =
        matbitsBlock && i < matbitsBlock.len && reader.bytes[matbitsBlock.dataOffset + i] !== 0;
      let matPtr = meshData.materialPtrs[i] ?? 0n;
      if ((useObjSlot || matPtr === 0n) && obMatArrBlock) {
        const off = i * reader.header.pointerSize;
        if (off + reader.header.pointerSize <= obMatArrBlock.len) {
          const obPtr = reader.readPointerAt(obMatArrBlock.dataOffset + off);
          if (obPtr !== 0n) matPtr = obPtr;
        }
      }
      const mat = matPtr !== 0n ? await getThreeMaterial(matPtr) : fallbackMat;
      resolvedMats.push(adaptMatForMesh(mat, hasVertexColors));
    }

    const geom = buildGeometryFromMeshData(meshData);

    let meshMat: ThreeTypes.Material | ThreeTypes.Material[];
    if (meshData.matGroups.length <= 1) {
      const idx = meshData.matGroups[0]?.matIndex ?? 0;
      meshMat = resolvedMats[idx] ?? resolvedMats[0] ?? fallbackMat;
    } else {
      const usedMats: ThreeTypes.MeshStandardMaterial[] = [];
      const matSlotRemap = new Map<number, number>();
      for (const grp of meshData.matGroups) {
        let localIdx = matSlotRemap.get(grp.matIndex);
        if (localIdx === undefined) {
          localIdx = usedMats.length;
          matSlotRemap.set(grp.matIndex, localIdx);
          usedMats.push(resolvedMats[grp.matIndex] ?? fallbackMat);
        }
        geom.addGroup(grp.start, grp.count, localIdx);
      }
      meshMat = usedMats;
    }

    const mesh = new THREE.Mesh(geom, meshMat);
    const obName = stripBlendIdPrefix(reader.readIdName(obStruct, obBlock.dataOffset));
    mesh.name = obName || `Object ${meshObjects + 1}`;

    const worldMatrix = getObjectWorldMatrix(obBlock);
    mesh.applyMatrix4(worldMatrix);
    rootGroup.add(mesh);
    meshObjects += 1;
  }

  // Fallback: if a library .blend has Mesh datablocks (ME) with no OB wrappers, display them directly
  if (meshObjects === 0) {
    const meBlocks = idBlocksByCode.get('ME') ?? [];
    for (const meBlock of meBlocks) {
      const meshData = extractMeshData(reader, meBlock);
      if (!meshData) continue;
      const meStruct = reader.sdna.structs[meBlock.sdnaIndex] ?? reader.getStruct('Mesh');
      const meName = meStruct
        ? stripBlendIdPrefix(reader.readIdName(meStruct, meBlock.dataOffset))
        : '';
      const hasVertexColors = meshData.colors !== null;
      const fallbackMat = hasVertexColors ? vertexColorDefaultMaterial : defaultMaterial;
      const geom = buildGeometryFromMeshData(meshData);
      const firstMatPtr = meshData.materialPtrs[0] ?? 0n;
      const rawMat = firstMatPtr !== 0n ? await getThreeMaterial(firstMatPtr) : fallbackMat;
      const mat = adaptMatForMesh(rawMat, hasVertexColors);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = meName || `Mesh ${meshObjects + 1}`;
      rootGroup.add(mesh);
      meshObjects += 1;
    }
  }

  return {
    group: rootGroup,
    info: {
      version: header.version,
      compression,
      meshObjects,
      cameras,
      lights,
      materials: materialBlocks.length,
      packedImages,
      externalImages,
      materialFallbacks,
      otherObjects,
      modifierCount,
      hasGeometryNodes,
      thumbnail,
    },
  };
}
