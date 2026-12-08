import type * as ThreeTypes from 'three';

export interface BlendSceneInfo {
  version: string;
  compression: 'None' | 'Zstd' | 'Gzip';
  meshObjects: number;
  cameras: number;
  lights: number;
  materials: number;
  packedImages: number;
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

function readCustomDataLayerData(
  reader: StructReader,
  meshBlock: BlendBlock,
  meshStruct: SDNAStruct,
  cdFieldNames: string[],
  matchLayer: (name: string, type: number) => boolean
): BlendBlock | null {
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
        if (dataBlock) return dataBlock;
      }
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
    if (name !== attrName) continue;

    const storageType = reader.readIntField(attrStruct, attrBase, 'storage_type', 0);
    const dataPtr = reader.readPtrField(attrStruct, attrBase, 'data');
    const storageDataBlock = reader.resolvePtr(dataPtr, meshBlock);
    if (!storageDataBlock) return null;

    // storage_type === 0 -> AttributeArray
    if (storageType === 0 && attrArrayStruct) {
      const rawPtr = reader.readPtrField(attrArrayStruct, storageDataBlock.dataOffset, 'data');
      return reader.resolvePtr(rawPtr, meshBlock);
    }
    return storageDataBlock;
  }
  return null;
}

interface ExtractedMeshData {
  positions: Float32Array;
  matGroups: Array<{ start: number; count: number; matIndex: number }>;
  materialPtrs: bigint[];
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

  // Group triangles by material slot so BufferGeometry.addGroup renders multi-material meshes cleanly
  const trisByMat = new Map<number, number[]>();
  const pushTri = (matIdx: number, a: number, b: number, c: number) => {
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
          pushTri(matIdx, v0, cornerVerts[startCorner + k], cornerVerts[startCorner + k + 1]);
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
          pushTri(matIdx, v0, cornerVerts[loopstart + k], cornerVerts[loopstart + k + 1]);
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
  const matGroups: Array<{ start: number; count: number; matIndex: number }> = [];
  let floatOffset = 0;
  const sortedMatKeys = [...trisByMat.keys()].sort((a, b) => a - b);
  for (const matIdx of sortedMatKeys) {
    const arr = trisByMat.get(matIdx)!;
    positions.set(arr, floatOffset);
    matGroups.push({
      start: floatOffset / 3,
      count: arr.length / 3,
      matIndex: matIdx,
    });
    floatOffset += arr.length;
  }

  return { positions, matGroups, materialPtrs };
}

function extractMaterialParams(
  reader: StructReader,
  matBlock: BlendBlock
): { name: string; r: number; g: number; b: number; roughness: number; metallic: number } {
  const matStruct = reader.sdna.structs[matBlock.sdnaIndex] ?? reader.getStruct('Material');
  if (!matStruct) {
    return { name: 'Material', r: 0.72, g: 0.76, b: 0.82, roughness: 0.45, metallic: 0.08 };
  }

  const base = matBlock.dataOffset;
  const name = stripBlendIdPrefix(reader.readIdName(matStruct, base)) || 'Material';
  let r = reader.readFloatField(matStruct, base, 'r', 0.8);
  let g = reader.readFloatField(matStruct, base, 'g', 0.8);
  let b = reader.readFloatField(matStruct, base, 'b', 0.8);
  let roughness = reader.readFloatField(matStruct, base, 'roughness', 0.45);
  let metallic = reader.readFloatField(matStruct, base, 'metallic', 0.0);

  // Upgrade with Principled BSDF shader socket defaults when present
  const nodeTreePtr = reader.readPtrField(matStruct, base, 'nodetree');
  const nodeTreeBlock = reader.resolvePtr(nodeTreePtr, matBlock);
  const nodeTreeStruct = reader.getStruct('bNodeTree');
  const nodeStruct = reader.getStruct('bNode');
  const socketStruct = reader.getStruct('bNodeSocket');
  const rgbaValStruct = reader.getStruct('bNodeSocketValueRGBA');
  const floatValStruct = reader.getStruct('bNodeSocketValueFloat');

  if (nodeTreeBlock && nodeTreeStruct && nodeStruct && socketStruct) {
    let nodePtr = reader.readListBaseFirst(nodeTreeStruct, nodeTreeBlock.dataOffset, 'nodes');
    let guard = 0;
    while (nodePtr !== 0n && guard < 256) {
      guard += 1;
      const nodeBlock = reader.resolvePtr(nodePtr, matBlock) ?? reader.resolvePtr(nodePtr, nodeTreeBlock);
      if (!nodeBlock) break;
      const idname = reader.readStringField(nodeStruct, nodeBlock.dataOffset, 'idname');
      const nodeType = reader.readIntField(nodeStruct, nodeBlock.dataOffset, 'type', 0);

      const isPrincipled = idname === 'ShaderNodeBsdfPrincipled' || nodeType === 193;
      const isSimpleShader =
        idname === 'ShaderNodeBsdfDiffuse' ||
        idname === 'ShaderNodeBsdfGlossy' ||
        idname === 'ShaderNodeEmission';

      if (isPrincipled || isSimpleShader) {
        let sockPtr = reader.readListBaseFirst(nodeStruct, nodeBlock.dataOffset, 'inputs');
        let sGuard = 0;
        while (sockPtr !== 0n && sGuard < 64) {
          sGuard += 1;
          const sockBlock =
            reader.resolvePtr(sockPtr, matBlock) ?? reader.resolvePtr(sockPtr, nodeTreeBlock);
          if (!sockBlock) break;
          const sockName = reader.readStringField(socketStruct, sockBlock.dataOffset, 'name');
          const defPtr = reader.readPtrField(socketStruct, sockBlock.dataOffset, 'default_value');
          const defBlock =
            reader.resolvePtr(defPtr, matBlock) ?? reader.resolvePtr(defPtr, nodeTreeBlock);

          if (defBlock) {
            if (
              (sockName === 'Base Color' || (isSimpleShader && sockName === 'Color')) &&
              rgbaValStruct
            ) {
              const rgba = reader.readFloatArrayField(rgbaValStruct, defBlock.dataOffset, 'value', 4);
              if (rgba) {
                r = rgba[0];
                g = rgba[1];
                b = rgba[2];
              }
            } else if (sockName === 'Roughness' && floatValStruct) {
              roughness = reader.readFloatField(floatValStruct, defBlock.dataOffset, 'value', roughness);
            } else if (sockName === 'Metallic' && floatValStruct) {
              metallic = reader.readFloatField(floatValStruct, defBlock.dataOffset, 'value', metallic);
            }
          }
          sockPtr = reader.readPtrField(socketStruct, sockBlock.dataOffset, 'next');
        }
        if (isPrincipled) break;
      }
      nodePtr = reader.readPtrField(nodeStruct, nodeBlock.dataOffset, 'next');
    }
  }

  return {
    name,
    r: Math.min(1, Math.max(0, Number.isFinite(r) ? r : 0.8)),
    g: Math.min(1, Math.max(0, Number.isFinite(g) ? g : 0.8)),
    b: Math.min(1, Math.max(0, Number.isFinite(b) ? b : 0.8)),
    roughness: Math.min(1, Math.max(0.05, Number.isFinite(roughness) ? roughness : 0.45)),
    metallic: Math.min(1, Math.max(0, Number.isFinite(metallic) ? metallic : 0.0)),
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

  // Count packed images (IM blocks with PackedFile)
  const imageBlocks = idBlocksByCode.get('IM') ?? [];
  const imageStruct = reader.getStruct('Image');
  let packedImages = 0;
  if (imageStruct) {
    for (const imBlk of imageBlocks) {
      const directPacked = reader.readPtrField(imageStruct, imBlk.dataOffset, 'packedfile');
      const listPacked = reader.readListBaseFirst(imageStruct, imBlk.dataOffset, 'packedfiles');
      if (directPacked !== 0n || listPacked !== 0n) {
        packedImages += 1;
      }
    }
  }

  // Material cache
  const materialBlocks = idBlocksByCode.get('MA') ?? [];
  const materialCache = new Map<bigint, ThreeTypes.MeshStandardMaterial>();
  const getThreeMaterial = (matPtr: bigint): ThreeTypes.MeshStandardMaterial => {
    const existing = materialCache.get(matPtr);
    if (existing) return existing;

    const matBlock = reader.resolvePtr(matPtr);
    if (!matBlock) {
      const fallback = new THREE.MeshStandardMaterial({
        color: 0x8ea9c9,
        roughness: 0.48,
        metalness: 0.08,
        side: THREE.DoubleSide,
      });
      materialCache.set(matPtr, fallback);
      return fallback;
    }

    const p = extractMaterialParams(reader, matBlock);
    const color = new THREE.Color().setRGB(p.r, p.g, p.b, THREE.LinearSRGBColorSpace);
    const mat = new THREE.MeshStandardMaterial({
      name: p.name,
      color,
      roughness: p.roughness,
      metalness: p.metallic,
      side: THREE.DoubleSide,
    });
    materialCache.set(matPtr, mat);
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

  const defaultMaterial = new THREE.MeshStandardMaterial({
    color: 0x8ea9c9,
    roughness: 0.48,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });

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
      resolvedMats.push(matPtr !== 0n ? getThreeMaterial(matPtr) : defaultMaterial);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(meshData.positions.slice(), 3));
    geom.computeVertexNormals();

    let meshMat: ThreeTypes.Material | ThreeTypes.Material[];
    if (meshData.matGroups.length <= 1) {
      const idx = meshData.matGroups[0]?.matIndex ?? 0;
      meshMat = resolvedMats[idx] ?? resolvedMats[0] ?? defaultMaterial;
    } else {
      const usedMats: ThreeTypes.MeshStandardMaterial[] = [];
      const matSlotRemap = new Map<number, number>();
      for (const grp of meshData.matGroups) {
        let localIdx = matSlotRemap.get(grp.matIndex);
        if (localIdx === undefined) {
          localIdx = usedMats.length;
          matSlotRemap.set(grp.matIndex, localIdx);
          usedMats.push(resolvedMats[grp.matIndex] ?? defaultMaterial);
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
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(meshData.positions.slice(), 3));
      geom.computeVertexNormals();
      const firstMatPtr = meshData.materialPtrs[0] ?? 0n;
      const mat = firstMatPtr !== 0n ? getThreeMaterial(firstMatPtr) : defaultMaterial;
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
      otherObjects,
      modifierCount,
      hasGeometryNodes,
      thumbnail,
    },
  };
}
