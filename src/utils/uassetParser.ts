export interface UAssetThumbnail {
  label: string;
  className: string;
  objectPath: string;
  width: number;
  height: number;
  kind: 'encoded' | 'rgba';
  mime?: string;
  bytes?: Uint8Array;
  rgba?: Uint8ClampedArray;
}

export interface UAssetImportEntry {
  index: number; // 1-based negative FPackageIndex magnitude
  classPackage: string;
  className: string;
  outerIndex: number;
  outerPath: string;
  objectName: string;
  packageName: string;
  optional: boolean;
}

export interface UAssetExportEntry {
  index: number; // 1-based FPackageIndex
  objectName: string;
  className: string;
  superName: string;
  outerIndex: number;
  outerPath: string;
  serialSize: number;
  serialOffset: number;
  objectFlags: number;
  flagLabels: string[];
  isAsset: boolean;
  notForClient: boolean;
  notForServer: boolean;
}

export interface UAssetRegistryRecord {
  path: string;
  className: string;
  tags: Array<{ key: string; value: string }>;
}

export interface UAssetSummary {
  endianness: 'little' | 'big';
  legacyFileVersion: number;
  fileVersionUE4: number;
  fileVersionUE5: number;
  inferredProfile: string | null;
  engineVersion: string;
  compatibleEngineVersion: string;
  folderName: string;
  packageFlags: number;
  packageFlagLabels: string[];
  isCooked: boolean;
  isUnversioned: boolean;
  hasUnversionedProperties: boolean;
  isMap: boolean;
  compressionFlags: number;
  packageGuid: string;
  savedHash: string;
  customVersionsCount: number;
  nameCount: number;
  exportCount: number;
  importCount: number;
  softPackageRefCount: number;
  bulkDataStartOffset: number;
  totalHeaderSize: number;
  fileSize: number;
}

export interface ParsedUAsset {
  summary: UAssetSummary;
  names: string[];
  imports: UAssetImportEntry[];
  exports: UAssetExportEntry[];
  softPackageRefs: string[];
  assetRegistry: UAssetRegistryRecord[];
  thumbnails: UAssetThumbnail[];
  warnings: string[];
}

const UASSET_MAGIC_LE = 0x9e2a83c1;
const UASSET_MAGIC_BE = 0xc1832a9e;

// Key ObjectVersion (UE4) thresholds
const VER_UE4_WORLD_LEVEL_INFO = 224;
const VER_UE4_ADDED_CHUNKID_TO_ASSETDATA_AND_UPACKAGE = 278;
const VER_UE4_CHANGED_CHUNKID_TO_BE_AN_ARRAY_OF_CHUNKIDS = 325;
const VER_UE4_ENGINE_VERSION_OBJECT = 335;
const VER_UE4_LOAD_FOR_EDITOR_GAME = 364;
const VER_UE4_ADD_STRING_ASSET_REFERENCES_MAP = 383;
const VER_UE4_PACKAGE_SUMMARY_HAS_COMPATIBLE_ENGINE_VERSION = 443;
const VER_UE4_SERIALIZE_TEXT_IN_PACKAGES = 458;
const VER_UE4_COOKED_ASSETS_IN_EDITOR_SUPPORT = 484;
const VER_UE4_NAME_HASHES_SERIALIZED = 503;
const VER_UE4_PRELOAD_DEPENDENCIES_IN_COOKED_EXPORTS = 506;
const VER_UE4_TEMPLATE_INDEX_IN_COOKED_EXPORTS = 507;
const VER_UE4_ADDED_SEARCHABLE_NAMES = 509;
const VER_UE4_64BIT_EXPORTMAP_SERIALSIZES = 510;
const VER_UE4_ADDED_SOFT_OBJECT_PATH = 513;
const VER_UE4_ADDED_PACKAGE_SUMMARY_LOCALIZATION_ID = 515;
const VER_UE4_ADDED_PACKAGE_OWNER = 517;
const VER_UE4_NON_OUTER_PACKAGE_IMPORT = 519;
const VER_UE4_ASSETREGISTRY_DEPENDENCYFLAGS = 520;

// Key ObjectVersionUE5 thresholds
const UE5_NAMES_REFERENCED_FROM_EXPORT_DATA = 1001;
const UE5_PAYLOAD_TOC = 1002;
const UE5_OPTIONAL_RESOURCES = 1003;
const UE5_REMOVE_OBJECT_EXPORT_PACKAGE_GUID = 1005;
const UE5_TRACK_OBJECT_EXPORT_IS_INHERITED = 1006;
const UE5_ADD_SOFTOBJECTPATH_LIST = 1008;
const UE5_DATA_RESOURCES = 1009;
const UE5_SCRIPT_SERIALIZATION_OFFSET = 1010;
const UE5_METADATA_SERIALIZATION_OFFSET = 1014;
const UE5_VERSE_CELLS = 1015;
const UE5_PACKAGE_SAVED_HASH = 1016;
const UE5_IMPORT_TYPE_HIERARCHIES = 1018;

// EPackageFlags
const PKG_EDITOR_ONLY = 0x00000040;
const PKG_UNVERSIONED_PROPERTIES = 0x00002000;
const PKG_CONTAINS_MAP = 0x00020000;
const PKG_CONTAINS_MAP_DATA = 0x40000000;
const PKG_FILTER_EDITOR_ONLY = 0x80000000;

// EObjectFlags
const RF_PUBLIC = 0x00000001;
const RF_STANDALONE = 0x00000002;
const RF_TRANSACTIONAL = 0x00000008;
const RF_CLASS_DEFAULT_OBJECT = 0x00000010;
const RF_ARCHETYPE_OBJECT = 0x00000020;

class BinaryCursor {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  readonly le: boolean;
  offset = 0;

  constructor(buffer: ArrayBuffer, le: boolean) {
    this.bytes = new Uint8Array(buffer);
    this.view = new DataView(buffer);
    this.le = le;
  }

  get length(): number {
    return this.bytes.byteLength;
  }

  ensure(n: number): void {
    if (n < 0 || this.offset + n > this.bytes.byteLength) {
      throw new Error('Unexpected end of .uasset file');
    }
  }

  seek(pos: number): void {
    if (pos < 0 || pos > this.bytes.byteLength) {
      throw new Error(`Invalid .uasset seek offset: ${pos}`);
    }
    this.offset = pos;
  }

  skip(n: number): void {
    this.ensure(n);
    this.offset += n;
  }

  readUInt16(): number {
    this.ensure(2);
    const v = this.view.getUint16(this.offset, this.le);
    this.offset += 2;
    return v;
  }

  readInt32(): number {
    this.ensure(4);
    const v = this.view.getInt32(this.offset, this.le);
    this.offset += 4;
    return v;
  }

  readUInt32(): number {
    this.ensure(4);
    const v = this.view.getUint32(this.offset, this.le);
    this.offset += 4;
    return v;
  }

  readInt64Number(): number {
    this.ensure(8);
    const v = this.view.getBigInt64(this.offset, this.le);
    this.offset += 8;
    return Number(v);
  }

  readBytes(len: number): Uint8Array {
    this.ensure(len);
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return slice;
  }

  readGuidHex(): string {
    const raw = this.readBytes(16);
    const parts: string[] = [];
    for (let i = 0; i < 16; i += 4) {
      const u = this.view.getUint32(this.offset - 16 + i, this.le);
      parts.push(u.toString(16).padStart(8, '0').toUpperCase());
    }
    return raw.every((b) => b === 0) ? '' : parts.join('-');
  }

  readHex(len: number): string {
    const raw = this.readBytes(len);
    if (raw.every((b) => b === 0)) return '';
    let out = '';
    for (let i = 0; i < raw.length; i += 1) {
      out += raw[i].toString(16).padStart(2, '0');
    }
    return out;
  }

  readFString(): string {
    const len = this.readInt32();
    if (len === 0) return '';
    if (Math.abs(len) > 2_000_000) {
      throw new Error(`Invalid FString length: ${len}`);
    }
    if (len > 0) {
      const raw = this.readBytes(len);
      const end = raw[len - 1] === 0 ? len - 1 : len;
      return new TextDecoder('utf-8', { fatal: false }).decode(raw.subarray(0, end));
    }
    const charCount = -len;
    const byteLen = charCount * 2;
    const raw = this.readBytes(byteLen);
    const end =
      byteLen >= 2 && raw[byteLen - 2] === 0 && raw[byteLen - 1] === 0 ? byteLen - 2 : byteLen;
    return new TextDecoder(this.le ? 'utf-16le' : 'utf-16be', { fatal: false }).decode(
      raw.subarray(0, end)
    );
  }

  readEngineVersion(): string {
    const major = this.readUInt16();
    const minor = this.readUInt16();
    const patch = this.readUInt16();
    const changelist = this.readUInt32();
    const branch = this.readFString();
    if (major === 0 && minor === 0 && patch === 0 && changelist === 0 && !branch) {
      return '';
    }
    const base = `${major}.${minor}.${patch}`;
    const cl = changelist > 0 ? `-${changelist}` : '';
    const br = branch ? ` (${branch})` : '';
    return `${base}${cl}${br}`;
  }
}

interface RawHeader {
  legacyFileVersion: number;
  fileVersionUE4: number;
  fileVersionUE5: number;
  isUnversioned: boolean;
  inferredProfile: string | null;
  totalHeaderSize: number;
  folderName: string;
  packageFlags: number;
  isFilterEditorOnly: boolean;
  hasUnversionedProperties: boolean;
  nameCount: number;
  nameOffset: number;
  exportCount: number;
  exportOffset: number;
  importCount: number;
  importOffset: number;
  dependsOffset: number;
  softPackageReferencesCount: number;
  softPackageReferencesOffset: number;
  thumbnailTableOffset: number;
  assetRegistryDataOffset: number;
  bulkDataStartOffset: number;
  packageGuid: string;
  savedHash: string;
  customVersionsCount: number;
  engineVersion: string;
  compatibleEngineVersion: string;
  compressionFlags: number;
}

function decodePackageFlags(flags: number): string[] {
  const labels: string[] = [];
  if ((flags & PKG_FILTER_EDITOR_ONLY) !== 0) labels.push('FilterEditorOnly (Cooked)');
  if ((flags & PKG_UNVERSIONED_PROPERTIES) !== 0) labels.push('UnversionedProperties');
  if ((flags & PKG_CONTAINS_MAP) !== 0) labels.push('ContainsMap');
  if ((flags & PKG_CONTAINS_MAP_DATA) !== 0) labels.push('ContainsMapData');
  if ((flags & PKG_EDITOR_ONLY) !== 0) labels.push('EditorOnly');
  return labels;
}

function decodeObjectFlags(flags: number): string[] {
  const labels: string[] = [];
  if ((flags & RF_PUBLIC) !== 0) labels.push('Public');
  if ((flags & RF_STANDALONE) !== 0) labels.push('Standalone');
  if ((flags & RF_CLASS_DEFAULT_OBJECT) !== 0) labels.push('CDO');
  if ((flags & RF_ARCHETYPE_OBJECT) !== 0) labels.push('Archetype');
  if ((flags & RF_TRANSACTIONAL) !== 0) labels.push('Transactional');
  return labels;
}

function readHeaderWithVersions(
  buffer: ArrayBuffer,
  le: boolean,
  overrideVer4: number,
  overrideVer5: number,
  profileLabel: string | null
): RawHeader {
  const r = new BinaryCursor(buffer, le);
  r.skip(4); // magic already verified

  const legacyFileVersion = r.readInt32();
  if (legacyFileVersion > 0 || legacyFileVersion < -12) {
    throw new Error(`Unsupported legacy Unreal package version (${legacyFileVersion}).`);
  }
  if (legacyFileVersion !== -4) {
    r.readInt32(); // legacyUE3Version
  }

  const rawVer4 = r.readInt32();
  let fileVersionUE4 = rawVer4;
  let isUnversioned = false;
  if (fileVersionUE4 <= 0) {
    isUnversioned = true;
    fileVersionUE4 = overrideVer4;
  }

  let fileVersionUE5 = 0;
  if (legacyFileVersion <= -8) {
    const rawVer5 = r.readInt32();
    fileVersionUE5 = rawVer5 > 0 ? rawVer5 : overrideVer5;
  } else if (isUnversioned) {
    fileVersionUE5 = overrideVer5;
  }

  r.readInt32(); // fileVersionLicenseeUE

  let savedHash = '';
  let totalHeaderSize = 0;
  if (fileVersionUE5 >= UE5_PACKAGE_SAVED_HASH) {
    savedHash = r.readHex(20);
    totalHeaderSize = r.readInt32();
  }

  let customVersionsCount = 0;
  if (legacyFileVersion <= -2) {
    customVersionsCount = r.readInt32();
    if (customVersionsCount < 0 || customVersionsCount > 4096) {
      throw new Error(`Invalid CustomVersion count: ${customVersionsCount}`);
    }
    for (let i = 0; i < customVersionsCount; i += 1) {
      if (legacyFileVersion > -3) {
        // Enums format: tag(4) + version(4)
        r.skip(8);
      } else if (legacyFileVersion > -6) {
        // Guids format: guid(16) + version(4) + friendlyName(FString)
        r.skip(20);
        r.readFString();
      } else {
        // Optimized format: guid(16) + version(4)
        r.skip(20);
      }
    }
  }

  if (fileVersionUE5 < UE5_PACKAGE_SAVED_HASH) {
    totalHeaderSize = r.readInt32();
  }

  const folderName = r.readFString();
  const packageFlags = r.readUInt32();
  const isFilterEditorOnly = (packageFlags & PKG_FILTER_EDITOR_ONLY) !== 0;
  const hasUnversionedProperties = (packageFlags & PKG_UNVERSIONED_PROPERTIES) !== 0;

  const nameCount = r.readInt32();
  const nameOffset = r.readInt32();

  if (fileVersionUE5 >= UE5_ADD_SOFTOBJECTPATH_LIST) {
    r.readInt32(); // softObjectPathsCount
    r.readInt32(); // softObjectPathsOffset
  }

  if (!isFilterEditorOnly && fileVersionUE4 >= VER_UE4_ADDED_PACKAGE_SUMMARY_LOCALIZATION_ID) {
    r.readFString(); // localizationId
  }

  if (fileVersionUE4 >= VER_UE4_SERIALIZE_TEXT_IN_PACKAGES) {
    r.readInt32(); // gatherableTextDataCount
    r.readInt32(); // gatherableTextDataOffset
  }

  const exportCount = r.readInt32();
  const exportOffset = r.readInt32();
  const importCount = r.readInt32();
  const importOffset = r.readInt32();

  if (fileVersionUE5 >= UE5_VERSE_CELLS) {
    r.skip(16); // cellExportCount, cellExportOffset, cellImportCount, cellImportOffset
  }

  if (fileVersionUE5 >= UE5_METADATA_SERIALIZATION_OFFSET) {
    r.readInt32(); // metaDataOffset
  }

  const dependsOffset = r.readInt32();
  let softPackageReferencesCount = 0;
  let softPackageReferencesOffset = 0;
  if (fileVersionUE4 >= VER_UE4_ADD_STRING_ASSET_REFERENCES_MAP) {
    softPackageReferencesCount = r.readInt32();
    softPackageReferencesOffset = r.readInt32();
  }

  if (fileVersionUE4 >= VER_UE4_ADDED_SEARCHABLE_NAMES) {
    r.readInt32(); // searchableNamesOffset
  }

  const thumbnailTableOffset = r.readInt32();

  if (fileVersionUE5 >= UE5_IMPORT_TYPE_HIERARCHIES) {
    r.readInt32(); // importTypeHierarchiesCount
    r.readInt32(); // importTypeHierarchiesOffset
  }

  let packageGuid = '';
  if (fileVersionUE5 < UE5_PACKAGE_SAVED_HASH) {
    packageGuid = r.readGuidHex();
  }

  if (!isFilterEditorOnly) {
    if (fileVersionUE4 >= VER_UE4_ADDED_PACKAGE_OWNER) {
      r.skip(16); // persistentGuid
    }
    if (
      fileVersionUE4 >= VER_UE4_ADDED_PACKAGE_OWNER &&
      fileVersionUE4 < VER_UE4_NON_OUTER_PACKAGE_IMPORT
    ) {
      r.skip(16); // ownerPersistentGuid
    }
  }

  const generationCount = r.readInt32();
  if (generationCount < 0 || generationCount > 256) {
    throw new Error(`Invalid Generations count: ${generationCount}`);
  }
  r.skip(generationCount * 8);

  let engineVersion = '';
  if (fileVersionUE4 >= VER_UE4_ENGINE_VERSION_OBJECT) {
    engineVersion = r.readEngineVersion();
  } else {
    const cl = r.readUInt32();
    engineVersion = cl > 0 ? `4.0.0-${cl}` : '4.0.0';
  }

  let compatibleEngineVersion = engineVersion;
  if (fileVersionUE4 >= VER_UE4_PACKAGE_SUMMARY_HAS_COMPATIBLE_ENGINE_VERSION) {
    compatibleEngineVersion = r.readEngineVersion() || engineVersion;
  }

  const compressionFlags = r.readUInt32();
  const numCompressedChunks = r.readInt32();
  if (numCompressedChunks > 0) {
    throw new Error('Package-level compressed Unreal archives are not supported.');
  }

  r.readUInt32(); // packageSource

  const numAdditionalPackagesToCook = r.readInt32();
  if (numAdditionalPackagesToCook < 0 || numAdditionalPackagesToCook > 2048) {
    throw new Error(`Invalid AdditionalPackagesToCook count: ${numAdditionalPackagesToCook}`);
  }
  for (let i = 0; i < numAdditionalPackagesToCook; i += 1) {
    r.readFString();
  }

  if (legacyFileVersion > -7) {
    const numTextureAllocations = r.readInt32();
    if (numTextureAllocations > 0) {
      throw new Error('Legacy texture allocation header is not supported.');
    }
  }

  const assetRegistryDataOffset = r.readInt32();
  const bulkDataStartOffset = r.readInt64Number();

  if (fileVersionUE4 >= VER_UE4_WORLD_LEVEL_INFO) {
    r.readInt32(); // worldTileInfoDataOffset
  }

  if (fileVersionUE4 >= VER_UE4_CHANGED_CHUNKID_TO_BE_AN_ARRAY_OF_CHUNKIDS) {
    const numChunkIds = r.readInt32();
    if (numChunkIds < 0 || numChunkIds > 4096) {
      throw new Error(`Invalid ChunkIDs count: ${numChunkIds}`);
    }
    r.skip(numChunkIds * 4);
  } else if (fileVersionUE4 >= VER_UE4_ADDED_CHUNKID_TO_ASSETDATA_AND_UPACKAGE) {
    r.readInt32();
  }

  if (fileVersionUE4 >= VER_UE4_PRELOAD_DEPENDENCIES_IN_COOKED_EXPORTS) {
    r.skip(8); // preloadDependencyCount, preloadDependencyOffset
  }

  if (fileVersionUE5 >= UE5_NAMES_REFERENCED_FROM_EXPORT_DATA) {
    r.readInt32();
  }
  if (fileVersionUE5 >= UE5_PAYLOAD_TOC) {
    r.readInt64Number();
  }
  if (fileVersionUE5 >= UE5_DATA_RESOURCES) {
    r.readInt32();
  }

  // Sanity-check key offsets against buffer size
  if (
    nameCount < 0 ||
    nameCount > 500_000 ||
    exportCount < 0 ||
    exportCount > 500_000 ||
    importCount < 0 ||
    importCount > 500_000 ||
    nameOffset < 0 ||
    nameOffset > buffer.byteLength ||
    exportOffset < 0 ||
    exportOffset > buffer.byteLength ||
    importOffset < 0 ||
    importOffset > buffer.byteLength
  ) {
    throw new Error('Header offsets out of bounds');
  }

  return {
    legacyFileVersion,
    fileVersionUE4,
    fileVersionUE5,
    isUnversioned,
    inferredProfile: isUnversioned ? profileLabel : null,
    totalHeaderSize,
    folderName,
    packageFlags,
    isFilterEditorOnly,
    hasUnversionedProperties,
    nameCount,
    nameOffset,
    exportCount,
    exportOffset,
    importCount,
    importOffset,
    dependsOffset,
    softPackageReferencesCount,
    softPackageReferencesOffset,
    thumbnailTableOffset,
    assetRegistryDataOffset,
    bulkDataStartOffset,
    packageGuid,
    savedHash,
    customVersionsCount,
    engineVersion,
    compatibleEngineVersion,
    compressionFlags,
  };
}

function readNameMap(buffer: ArrayBuffer, le: boolean, hdr: RawHeader): string[] {
  const names: string[] = [];
  if (hdr.nameCount === 0 || hdr.nameOffset <= 0) return names;

  const r = new BinaryCursor(buffer, le);
  r.seek(hdr.nameOffset);

  let willSerializeHashes: boolean | null = null;
  for (let i = 0; i < hdr.nameCount; i += 1) {
    const str = r.readFString();
    if (willSerializeHashes !== false && str.length > 0) {
      if (r.offset + 4 <= r.length) {
        const hashes = r.readUInt32();
        if (hashes < 1024 && hdr.fileVersionUE4 < VER_UE4_NAME_HASHES_SERIALIZED) {
          willSerializeHashes = false;
          r.seek(r.offset - 4);
        } else {
          willSerializeHashes = true;
        }
      }
    }
    names.push(str);
  }
  return names;
}

function readFName(r: BinaryCursor, names: string[]): string {
  const idx = r.readInt32();
  const num = r.readInt32();
  const base = idx >= 0 && idx < names.length ? names[idx] : `<Name#${idx}>`;
  return num > 0 ? `${base}_${num - 1}` : base;
}

function sniffThumbnailFormat(
  bytes: Uint8Array,
  width: number,
  height: number
): { kind: 'encoded'; mime: string } | { kind: 'rgba' } | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { kind: 'encoded', mime: 'image/png' };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { kind: 'encoded', mime: 'image/jpeg' };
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
    return { kind: 'encoded', mime: 'image/webp' };
  }
  if (
    width > 0 &&
    height > 0 &&
    width <= 4096 &&
    height <= 4096 &&
    bytes.length === width * height * 4
  ) {
    return { kind: 'rgba' };
  }
  return null;
}

export function parseUAssetBuffer(buffer: ArrayBuffer): ParsedUAsset {
  if (buffer.byteLength < 32) {
    throw new Error('File is too small to be an Unreal Engine .uasset / .umap package.');
  }

  const headView = new DataView(buffer);
  const magicLe = headView.getUint32(0, true);
  let le = true;
  if (magicLe === UASSET_MAGIC_LE) {
    le = true;
  } else if (magicLe === UASSET_MAGIC_BE) {
    le = false;
  } else {
    throw new Error('Not a valid Unreal Engine package (expected signature 0x9E2A83C1).');
  }

  // Peek legacy + UE4/UE5 version to detect unversioned cooked assets
  const peekLegacy = headView.getInt32(4, le);
  const ver4Off = peekLegacy === -4 ? 8 : 12;
  const peekVer4 = headView.getInt32(ver4Off, le);

  let hdr: RawHeader;
  let names: string[];
  const warnings: string[] = [];

  if (peekVer4 > 0) {
    hdr = readHeaderWithVersions(buffer, le, peekVer4, 0, null);
    names = readNameMap(buffer, le, hdr);
  } else {
    // Unversioned cooked package: probe standard UE4/UE5 layouts
    const profiles: Array<{ v4: number; v5: number; label: string }> =
      peekLegacy <= -8
        ? [
            { v4: 522, v5: 1004, label: 'UE 5.0–5.1 (inferred)' },
            { v4: 522, v5: 1009, label: 'UE 5.2–5.3 (inferred)' },
            { v4: 522, v5: 1012, label: 'UE 5.4 (inferred)' },
            { v4: 522, v5: 1014, label: 'UE 5.5 (inferred)' },
            { v4: 522, v5: 1016, label: 'UE 5.6 (inferred)' },
            { v4: 522, v5: 1018, label: 'UE 5.7+ (inferred)' },
            { v4: 522, v5: 1000, label: 'UE 5.0 EA (inferred)' },
          ]
        : [
            { v4: 522, v5: 0, label: 'UE 4.26–4.27 (inferred)' },
            { v4: 518, v5: 0, label: 'UE 4.24–4.25 (inferred)' },
            { v4: 516, v5: 0, label: 'UE 4.21–4.23 (inferred)' },
            { v4: 514, v5: 0, label: 'UE 4.18–4.20 (inferred)' },
          ];

    let matchedHdr: RawHeader | null = null;
    let matchedNames: string[] | null = null;
    for (const prof of profiles) {
      try {
        const candidate = readHeaderWithVersions(buffer, le, prof.v4, prof.v5, prof.label);
        const candidateNames = readNameMap(buffer, le, candidate);
        if (
          candidateNames.length === candidate.nameCount &&
          (candidateNames.length === 0 || /^[\x20-\x7e]+$/.test(candidateNames[0].slice(0, 32)))
        ) {
          matchedHdr = candidate;
          matchedNames = candidateNames;
          break;
        }
      } catch {
        // Try next profile
      }
    }

    if (!matchedHdr || !matchedNames) {
      throw new Error(
        'Unversioned cooked Unreal package could not be matched to a known UE4/UE5 header layout.'
      );
    }
    hdr = matchedHdr;
    names = matchedNames;
    warnings.push(
      `Unversioned cooked package — header layout inferred as ${hdr.inferredProfile ?? 'UE4/UE5'}. Full object property decoding requires matching .uexp/.ubulk and .usmap mapping files.`
    );
  }

  if (hdr.isFilterEditorOnly && !hdr.isUnversioned) {
    warnings.push(
      'Cooked package (FilterEditorOnly) — editor-only thumbnails are stripped and bulk object payloads may live in companion .uexp / .ubulk files.'
    );
  }

  // Imports
  interface RawImport {
    classPackage: string;
    className: string;
    outerIndex: number;
    objectName: string;
    packageName: string;
    optional: boolean;
  }
  const rawImports: RawImport[] = [];
  if (hdr.importCount > 0 && hdr.importOffset > 0 && hdr.importOffset < buffer.byteLength) {
    try {
      const r = new BinaryCursor(buffer, le);
      r.seek(hdr.importOffset);
      for (let i = 0; i < hdr.importCount; i += 1) {
        const classPackage = readFName(r, names);
        const className = readFName(r, names);
        const outerIndex = r.readInt32();
        const objectName = readFName(r, names);
        let packageName = '';
        if (hdr.fileVersionUE4 >= VER_UE4_NON_OUTER_PACKAGE_IMPORT && !hdr.isFilterEditorOnly) {
          packageName = readFName(r, names);
        }
        let optional = false;
        if (hdr.fileVersionUE5 >= UE5_OPTIONAL_RESOURCES) {
          optional = r.readInt32() !== 0;
        }
        rawImports.push({ classPackage, className, outerIndex, objectName, packageName, optional });
      }
    } catch {
      warnings.push('ImportMap could only be partially parsed for this engine revision.');
    }
  }

  // Exports
  interface RawExport {
    classIndex: number;
    superIndex: number;
    outerIndex: number;
    objectName: string;
    objectFlags: number;
    serialSize: number;
    serialOffset: number;
    notForClient: boolean;
    notForServer: boolean;
    isAsset: boolean;
  }
  const rawExports: RawExport[] = [];
  if (hdr.exportCount > 0 && hdr.exportOffset > 0 && hdr.exportOffset < buffer.byteLength) {
    try {
      const r = new BinaryCursor(buffer, le);
      r.seek(hdr.exportOffset);
      for (let i = 0; i < hdr.exportCount; i += 1) {
        const classIndex = r.readInt32();
        const superIndex = r.readInt32();
        if (hdr.fileVersionUE4 >= VER_UE4_TEMPLATE_INDEX_IN_COOKED_EXPORTS) {
          r.readInt32(); // templateIndex
        }
        const outerIndex = r.readInt32();
        const objectName = readFName(r, names);
        const objectFlags = r.readUInt32();
        let serialSize = 0;
        let serialOffset = 0;
        if (hdr.fileVersionUE4 < VER_UE4_64BIT_EXPORTMAP_SERIALSIZES) {
          serialSize = r.readInt32();
          serialOffset = r.readInt32();
        } else {
          serialSize = r.readInt64Number();
          serialOffset = r.readInt64Number();
        }
        r.readInt32(); // bForcedExport
        const notForClient = r.readInt32() !== 0;
        const notForServer = r.readInt32() !== 0;
        if (hdr.fileVersionUE5 < UE5_REMOVE_OBJECT_EXPORT_PACKAGE_GUID) {
          r.skip(16); // packageGuid
        }
        if (hdr.fileVersionUE5 >= UE5_TRACK_OBJECT_EXPORT_IS_INHERITED) {
          r.readInt32(); // isInheritedInstance
        }
        r.readUInt32(); // packageFlags
        if (hdr.fileVersionUE4 >= VER_UE4_LOAD_FOR_EDITOR_GAME) {
          r.readInt32(); // bNotAlwaysLoadedForEditorGame
        }
        let isAsset = false;
        if (hdr.fileVersionUE4 >= VER_UE4_COOKED_ASSETS_IN_EDITOR_SUPPORT) {
          isAsset = r.readInt32() !== 0;
        }
        if (hdr.fileVersionUE5 >= UE5_OPTIONAL_RESOURCES) {
          r.readInt32(); // generatePublicHash
        }
        if (hdr.fileVersionUE4 >= VER_UE4_PRELOAD_DEPENDENCIES_IN_COOKED_EXPORTS) {
          r.skip(20); // 5 x int32 preload dependency offsets/counts
        }
        if (!hdr.hasUnversionedProperties && hdr.fileVersionUE5 >= UE5_SCRIPT_SERIALIZATION_OFFSET) {
          r.skip(16); // scriptSerializationStartOffset + EndOffset
        }

        rawExports.push({
          classIndex,
          superIndex,
          outerIndex,
          objectName,
          objectFlags,
          serialSize,
          serialOffset,
          notForClient,
          notForServer,
          isAsset,
        });
      }
    } catch {
      warnings.push('ExportMap could only be partially parsed for this engine revision.');
    }
  }

  // Helper to resolve FPackageIndex chains
  const resolveIndexName = (pkgIdx: number): string => {
    if (pkgIdx < 0) {
      const imp = rawImports[-pkgIdx - 1];
      return imp ? imp.objectName : `Import#${-pkgIdx}`;
    }
    if (pkgIdx > 0) {
      const exp = rawExports[pkgIdx - 1];
      return exp ? exp.objectName : `Export#${pkgIdx}`;
    }
    return '';
  };

  const resolveOuterPath = (startIdx: number): string => {
    const chain: string[] = [];
    let cur = startIdx;
    let guard = 0;
    while (cur !== 0 && guard < 16) {
      guard += 1;
      if (cur < 0) {
        const imp = rawImports[-cur - 1];
        if (!imp) break;
        chain.unshift(imp.objectName);
        cur = imp.outerIndex;
      } else {
        const exp = rawExports[cur - 1];
        if (!exp) break;
        chain.unshift(exp.objectName);
        cur = exp.outerIndex;
      }
    }
    return chain.join(' / ');
  };

  const imports: UAssetImportEntry[] = rawImports.map((imp, i) => ({
    index: i + 1,
    classPackage: imp.classPackage,
    className: imp.className,
    outerIndex: imp.outerIndex,
    outerPath: resolveOuterPath(imp.outerIndex),
    objectName: imp.objectName,
    packageName: imp.packageName,
    optional: imp.optional,
  }));

  const exports: UAssetExportEntry[] = rawExports.map((exp, i) => ({
    index: i + 1,
    objectName: exp.objectName,
    className: exp.classIndex === 0 ? 'Class' : resolveIndexName(exp.classIndex),
    superName: resolveIndexName(exp.superIndex),
    outerIndex: exp.outerIndex,
    outerPath: resolveOuterPath(exp.outerIndex),
    serialSize: Math.max(0, exp.serialSize),
    serialOffset: Math.max(0, exp.serialOffset),
    objectFlags: exp.objectFlags,
    flagLabels: decodeObjectFlags(exp.objectFlags),
    isAsset: exp.isAsset,
    notForClient: exp.notForClient,
    notForServer: exp.notForServer,
  }));

  // Soft package references
  const softPackageRefs: string[] = [];
  if (
    hdr.softPackageReferencesCount > 0 &&
    hdr.softPackageReferencesOffset > 0 &&
    hdr.softPackageReferencesOffset < buffer.byteLength
  ) {
    try {
      const r = new BinaryCursor(buffer, le);
      r.seek(hdr.softPackageReferencesOffset);
      for (let i = 0; i < hdr.softPackageReferencesCount; i += 1) {
        const ref =
          hdr.fileVersionUE4 >= VER_UE4_ADDED_SOFT_OBJECT_PATH
            ? readFName(r, names)
            : r.readFString();
        if (ref) softPackageRefs.push(ref);
      }
    } catch {
      // Optional section
    }
  }

  // AssetRegistry metadata tags (often includes Triangles, Dimensions, ParentClass, BlueprintType, etc.)
  const assetRegistry: UAssetRegistryRecord[] = [];
  if (hdr.assetRegistryDataOffset > 0 && hdr.assetRegistryDataOffset < buffer.byteLength) {
    try {
      const r = new BinaryCursor(buffer, le);
      r.seek(hdr.assetRegistryDataOffset);
      const isPreDep =
        hdr.isFilterEditorOnly || hdr.fileVersionUE4 < VER_UE4_ASSETREGISTRY_DEPENDENCYFLAGS;
      if (!isPreDep) {
        r.readInt64Number(); // dependencyDataOffset
      }
      const numAssets = r.readInt32();
      if (numAssets > 0 && numAssets <= 2048) {
        for (let i = 0; i < numAssets; i += 1) {
          const objPath = r.readFString();
          const clsName = r.readFString();
          const tagNum = r.readInt32();
          const tags: Array<{ key: string; value: string }> = [];
          if (tagNum >= 0 && tagNum <= 4096) {
            for (let t = 0; t < tagNum; t += 1) {
              const key = r.readFString();
              const value = r.readFString();
              tags.push({ key, value });
            }
          }
          assetRegistry.push({ path: objPath, className: clsName, tags });
        }
      }
    } catch {
      // Optional section
    }
  }

  // Embedded Thumbnails (FObjectThumbnail)
  const thumbnails: UAssetThumbnail[] = [];
  if (hdr.thumbnailTableOffset > 0 && hdr.thumbnailTableOffset < buffer.byteLength) {
    try {
      const r = new BinaryCursor(buffer, le);
      r.seek(hdr.thumbnailTableOffset);
      const count = r.readInt32();
      if (count > 0 && count <= 64) {
        const entries: Array<{ className: string; objectPath: string; offset: number }> = [];
        for (let i = 0; i < count; i += 1) {
          const className = r.readFString();
          const objectPath = r.readFString();
          const offset = r.readInt32();
          entries.push({ className, objectPath, offset });
        }

        for (const entry of entries) {
          if (entry.offset <= 0 || entry.offset + 12 > buffer.byteLength) continue;
          r.seek(entry.offset);
          const width = r.readInt32();
          const height = r.readInt32();
          const imgSize = r.readInt32();
          if (imgSize <= 0 || r.offset + imgSize > buffer.byteLength) continue;

          const imgBytes = r.readBytes(imgSize);
          const absW = Math.abs(width);
          const absH = Math.abs(height);
          const fmt = sniffThumbnailFormat(imgBytes, absW, absH);
          if (!fmt) continue;

          const label = `${entry.className} ${entry.objectPath}`.trim() || 'Thumbnail';
          if (fmt.kind === 'encoded') {
            thumbnails.push({
              label,
              className: entry.className,
              objectPath: entry.objectPath,
              width: absW,
              height: absH,
              kind: 'encoded',
              mime: fmt.mime,
              bytes: imgBytes.slice(),
            });
          } else {
            // Uncompressed BGRA8 -> RGBA8
            const rgba = new Uint8ClampedArray(absW * absH * 4);
            for (let p = 0; p < imgBytes.length; p += 4) {
              rgba[p] = imgBytes[p + 2]; // R
              rgba[p + 1] = imgBytes[p + 1]; // G
              rgba[p + 2] = imgBytes[p]; // B
              rgba[p + 3] = imgBytes[p + 3]; // A
            }
            thumbnails.push({
              label,
              className: entry.className,
              objectPath: entry.objectPath,
              width: absW,
              height: absH,
              kind: 'rgba',
              rgba,
            });
          }
        }
      }
    } catch {
      // Optional section
    }
  }

  return {
    summary: {
      endianness: le ? 'little' : 'big',
      legacyFileVersion: hdr.legacyFileVersion,
      fileVersionUE4: hdr.fileVersionUE4,
      fileVersionUE5: hdr.fileVersionUE5,
      inferredProfile: hdr.inferredProfile,
      engineVersion: hdr.engineVersion,
      compatibleEngineVersion: hdr.compatibleEngineVersion,
      folderName: hdr.folderName,
      packageFlags: hdr.packageFlags,
      packageFlagLabels: decodePackageFlags(hdr.packageFlags),
      isCooked: hdr.isFilterEditorOnly,
      isUnversioned: hdr.isUnversioned,
      hasUnversionedProperties: hdr.hasUnversionedProperties,
      isMap:
        (hdr.packageFlags & PKG_CONTAINS_MAP) !== 0 ||
        (hdr.packageFlags & PKG_CONTAINS_MAP_DATA) !== 0,
      compressionFlags: hdr.compressionFlags,
      packageGuid: hdr.packageGuid,
      savedHash: hdr.savedHash,
      customVersionsCount: hdr.customVersionsCount,
      nameCount: names.length,
      exportCount: exports.length,
      importCount: imports.length,
      softPackageRefCount: softPackageRefs.length,
      bulkDataStartOffset: hdr.bulkDataStartOffset,
      totalHeaderSize: hdr.totalHeaderSize,
      fileSize: buffer.byteLength,
    },
    names,
    imports,
    exports,
    softPackageRefs,
    assetRegistry,
    thumbnails,
    warnings,
  };
}
