import type { FileKind } from '../types';

export interface BinarySignature {
  formatName: string;
  category: string;
  mime: string;
  description: string;
  matchedOffset: number;
  matchedHex: string;
  suggestedKind?: FileKind;
  isExecutable?: boolean;
}

export interface ByteStats {
  sampleSize: number;
  entropy: number;
  nullCount: number;
  printableCount: number;
  isValidUtf8: boolean;
  histogram: Uint32Array;
}

export interface ExtractedString {
  offset: number;
  text: string;
}

function matchBytesAt(bytes: Uint8Array, offset: number, sig: number[]): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
}

function asciiAt(bytes: Uint8Array, offset: number, len: number): string {
  if (bytes.length < offset + len) return '';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function formatHexSlice(bytes: Uint8Array, offset: number, len: number): string {
  const end = Math.min(bytes.length, offset + len);
  const parts: string[] = [];
  for (let i = offset; i < end; i += 1) {
    parts.push(bytes[i].toString(16).toUpperCase().padStart(2, '0'));
  }
  return parts.join(' ');
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  if (offset + 2 > bytes.length) return 0;
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

export function detectBinarySignature(
  head: Uint8Array,
  fileName: string
): BinarySignature | null {
  if (head.length === 0) return null;
  const lower = fileName.split('/').pop()?.toLowerCase() ?? '';
  const ext = lower.includes('.') ? lower.split('.').pop() ?? '' : '';

  // 1. Linux ELF executable / shared object
  if (matchBytesAt(head, 0, [0x7f, 0x45, 0x4c, 0x46])) {
    const bits = head[4] === 2 ? '64-bit' : head[4] === 1 ? '32-bit' : 'Unknown-bit';
    const endian = head[5] === 1 ? 'LSB' : head[5] === 2 ? 'MSB' : '';
    const machine =
      head[5] === 1
        ? readU16LE(head, 18)
        : head.length >= 20
        ? (head[18] << 8) | head[19]
        : 0;
    const archMap: Record<number, string> = {
      0x03: 'x86',
      0x28: 'ARM',
      0x3e: 'x86-64',
      0xb7: 'AArch64',
      0xf3: 'RISC-V',
    };
    const arch = archMap[machine] ?? `machine 0x${machine.toString(16)}`;
    return {
      formatName: `ELF ${bits} Binary (${arch})`,
      category: 'Executable / Object',
      mime: 'application/x-executable',
      description: `Executable and Linkable Format (${bits}${endian ? `, ${endian}` : ''}, ${arch})`,
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 8),
      isExecutable: true,
    };
  }

  // 2. macOS Mach-O / Universal Binary / Java .class (disambiguate CAFEBABE)
  if (matchBytesAt(head, 0, [0xca, 0xfe, 0xba, 0xbe])) {
    const countOrMinor =
      head.length >= 8
        ? ((head[4] << 24) | (head[5] << 16) | (head[6] << 8) | head[7]) >>> 0
        : 0;
    if (ext === 'class' || countOrMinor > 20) {
      return {
        formatName: 'Java Class Bytecode',
        category: 'Executable / Bytecode',
        mime: 'application/java-vm',
        description: 'Compiled JVM class bytecode (0xCAFEBABE)',
        matchedOffset: 0,
        matchedHex: formatHexSlice(head, 0, 8),
        isExecutable: true,
      };
    }
    return {
      formatName: 'macOS Universal Binary (Fat Mach-O)',
      category: 'Executable / Object',
      mime: 'application/x-mach-binary',
      description: `Multi-architecture Mach-O container (${countOrMinor} architectures)`,
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 8),
      isExecutable: true,
    };
  }

  if (
    matchBytesAt(head, 0, [0xfe, 0xed, 0xfa, 0xce]) ||
    matchBytesAt(head, 0, [0xfe, 0xed, 0xfa, 0xcf]) ||
    matchBytesAt(head, 0, [0xce, 0xfa, 0xed, 0xfe]) ||
    matchBytesAt(head, 0, [0xcf, 0xfa, 0xed, 0xfe])
  ) {
    const is64 = head[0] === 0xcf || head[3] === 0xcf;
    return {
      formatName: `macOS Mach-O ${is64 ? '64-bit' : '32-bit'}`,
      category: 'Executable / Object',
      mime: 'application/x-mach-binary',
      description: 'Apple Mach-O executable, dylib, or object binary',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 8),
      isExecutable: true,
    };
  }

  // 3. WebAssembly
  if (matchBytesAt(head, 0, [0x00, 0x61, 0x73, 0x6d])) {
    const version = readU32LE(head, 4);
    return {
      formatName: `WebAssembly Module (v${version || 1})`,
      category: 'Executable / Bytecode',
      mime: 'application/wasm',
      description: 'Compiled WebAssembly binary module (\\0asm)',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 8),
      isExecutable: true,
    };
  }

  // 4. Windows PE / DOS MZ executable or DLL
  if (matchBytesAt(head, 0, [0x4d, 0x5a])) {
    const pdbType = asciiAt(head, 60, 8);
    if (pdbType === 'BOOKMOBI' || pdbType === 'TEXtREAd') {
      return {
        formatName: 'Mobipocket / Kindle E-Book (PalmDB)',
        category: 'E-Book',
        mime: 'application/x-mobipocket-ebook',
        description: `PalmDB book container (${pdbType})`,
        matchedOffset: 60,
        matchedHex: formatHexSlice(head, 60, 8),
        suggestedKind: 'epub',
      };
    }
    const eLfanew = readU32LE(head, 0x3c);
    if (eLfanew > 0 && eLfanew + 6 < head.length && asciiAt(head, eLfanew, 4) === 'PE\0\0') {
      const machine = readU16LE(head, eLfanew + 4);
      const peArch =
        machine === 0x8664
          ? 'x64'
          : machine === 0x014c
          ? 'x86'
          : machine === 0xaa64
          ? 'ARM64'
          : `0x${machine.toString(16)}`;
      return {
        formatName: `Windows PE Executable (${peArch})`,
        category: 'Executable / Library',
        mime: 'application/vnd.microsoft.portable-executable',
        description: `Portable Executable / DLL / SYS binary (${peArch}, PE header @ 0x${eLfanew.toString(16)})`,
        matchedOffset: 0,
        matchedHex: formatHexSlice(head, 0, 4),
        isExecutable: true,
      };
    }
    if (isLikelyBinaryBytes(head)) {
      return {
        formatName: 'DOS / Windows MZ Binary',
        category: 'Executable / Library',
        mime: 'application/x-msdownload',
        description: 'MZ executable or legacy binary payload',
        matchedOffset: 0,
        matchedHex: formatHexSlice(head, 0, 4),
        isExecutable: true,
      };
    }
  }

  // 5. Dalvik DEX / LLVM Bitcode / Python bytecode / PE COFF object
  if (asciiAt(head, 0, 4) === 'dex\n') {
    const ver = asciiAt(head, 4, 3);
    return {
      formatName: `Android Dalvik Executable (DEX ${ver})`,
      category: 'Executable / Bytecode',
      mime: 'application/octet-stream',
      description: 'Compiled Android Dalvik bytecode',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 8),
      isExecutable: true,
    };
  }
  if (asciiAt(head, 0, 2) === 'BC' && matchBytesAt(head, 2, [0xc0, 0xde])) {
    return {
      formatName: 'LLVM IR Bitcode',
      category: 'Executable / Bytecode',
      mime: 'application/octet-stream',
      description: 'LLVM compiler bitcode stream',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
      isExecutable: true,
    };
  }

  // 6. Archives & Compressed Containers
  if (matchBytesAt(head, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return {
      formatName: '7-Zip Archive (.7z)',
      category: 'Archive',
      mime: 'application/x-7z-compressed',
      description: '7-Zip compressed archive container',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 6),
      suggestedKind: 'zip',
    };
  }
  if (matchBytesAt(head, 0, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) {
    const ver = head.length > 6 && head[6] === 0x01 ? 'RAR5' : 'RAR4';
    return {
      formatName: `${ver} Archive (.rar)`,
      category: 'Archive',
      mime: 'application/vnd.rar',
      description: `Roshal ${ver} compressed archive`,
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 8),
      suggestedKind: 'zip',
    };
  }
  if (
    matchBytesAt(head, 0, [0x50, 0x4b, 0x03, 0x04]) ||
    matchBytesAt(head, 0, [0x50, 0x4b, 0x05, 0x06]) ||
    matchBytesAt(head, 0, [0x50, 0x4b, 0x07, 0x08])
  ) {
    const ascii = new TextDecoder('latin1').decode(head.subarray(0, Math.min(head.length, 65536)));
    if (/ofd\.xml/i.test(ascii) || ext === 'ofd') {
      return {
        formatName: 'OFD Fixed-Layout Document',
        category: 'Document',
        mime: 'application/ofd',
        description: 'Open Fixed-layout Document (GB/T 33190 ZIP container)',
        matchedOffset: 0,
        matchedHex: formatHexSlice(head, 0, 4),
        suggestedKind: 'ofd',
      };
    }
    const zipLabel =
      ext === 'apk'
        ? 'Android Package (.apk)'
        : ext === 'ipa'
        ? 'iOS App Package (.ipa)'
        : ext === 'jar' || ext === 'war' || ext === 'ear'
        ? `Java Archive (.${ext})`
        : 'ZIP Container';
    return {
      formatName: zipLabel,
      category: 'Archive',
      mime: 'application/zip',
      description: 'PKZIP archive container',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
      suggestedKind: 'zip',
    };
  }
  if (matchBytesAt(head, 0, [0x1f, 0x8b])) {
    const isBlend = ext === 'blend' || ext === 'blend1' || ext === 'blend2';
    return {
      formatName: isBlend ? 'Blender Scene (GZIP)' : 'GZIP Compressed Stream',
      category: isBlend ? '3D Model' : 'Archive',
      mime: 'application/gzip',
      description: 'RFC 1952 GZIP compressed data',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
      suggestedKind: isBlend ? 'model3d' : 'zip',
    };
  }
  if (matchBytesAt(head, 0, [0x42, 0x5a, 0x68])) {
    return {
      formatName: 'BZIP2 Compressed Archive',
      category: 'Archive',
      mime: 'application/x-bzip2',
      description: 'BZIP2 compressed stream (BZh)',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
      suggestedKind: 'zip',
    };
  }
  if (matchBytesAt(head, 0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) {
    return {
      formatName: 'XZ Compressed Stream',
      category: 'Archive',
      mime: 'application/x-xz',
      description: 'LZMA2 / XZ Utils container',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 6),
      suggestedKind: 'zip',
    };
  }
  if (matchBytesAt(head, 0, [0x28, 0xb5, 0x2f, 0xfd])) {
    const isBlend = ext === 'blend' || ext === 'blend1' || ext === 'blend2';
    return {
      formatName: isBlend ? 'Blender Scene (Zstandard)' : 'Zstandard Compressed Data',
      category: isBlend ? '3D Model' : 'Archive',
      mime: 'application/zstd',
      description: 'Facebook Zstandard compressed frame',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
      suggestedKind: isBlend ? 'model3d' : 'zip',
    };
  }
  if (asciiAt(head, 0, 4) === 'MSCF' && readU32LE(head, 4) === 0) {
    return {
      formatName: 'Microsoft Cabinet Archive (.cab)',
      category: 'Archive',
      mime: 'application/vnd.ms-cab-compressed',
      description: 'Microsoft Cabinet compressed archive',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 8),
      suggestedKind: 'zip',
    };
  }
  if (asciiAt(head, 257, 5) === 'ustar') {
    return {
      formatName: 'POSIX TAR Archive',
      category: 'Archive',
      mime: 'application/x-tar',
      description: 'Tape Archive (POSIX ustar header @ 0x101)',
      matchedOffset: 257,
      matchedHex: formatHexSlice(head, 257, 6),
      suggestedKind: 'zip',
    };
  }
  if (matchBytesAt(head, 0, [0x04, 0x22, 0x4d, 0x18])) {
    return {
      formatName: 'LZ4 Frame Stream',
      category: 'Archive',
      mime: 'application/x-lz4',
      description: 'LZ4 compressed frame',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
    };
  }
  if (asciiAt(head, 0, 8) === '!<arch>\n') {
    return {
      formatName: 'Unix AR / Debian Package',
      category: 'Archive',
      mime: 'application/x-archive',
      description: 'Unix ar static library (.a) or Debian .deb archive',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 8),
    };
  }
  if (matchBytesAt(head, 0, [0xed, 0xab, 0xee, 0xdb])) {
    return {
      formatName: 'RPM Linux Package',
      category: 'Archive',
      mime: 'application/x-rpm',
      description: 'Red Hat Package Manager binary archive',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
    };
  }
  if (asciiAt(head, 0x8001, 5) === 'CD001' || asciiAt(head, 0x8801, 5) === 'CD001') {
    const off = asciiAt(head, 0x8001, 5) === 'CD001' ? 0x8001 : 0x8801;
    return {
      formatName: 'ISO 9660 Disc Image',
      category: 'Disk Image',
      mime: 'application/x-iso9660-image',
      description: 'Optical disc filesystem image (CD001 volume descriptor)',
      matchedOffset: off,
      matchedHex: formatHexSlice(head, off, 6),
    };
  }

  // 7. Documents, Databases & Structured Formats
  const pdfHead = new TextDecoder('latin1').decode(head.subarray(0, Math.min(head.length, 1024)));
  const pdfOffset = pdfHead.indexOf('%PDF-');
  if (pdfOffset !== -1) {
    return {
      formatName: 'PDF Document',
      category: 'Document',
      mime: 'application/pdf',
      description: 'Portable Document Format header',
      matchedOffset: pdfOffset,
      matchedHex: formatHexSlice(head, pdfOffset, 8),
      suggestedKind: 'pdf',
    };
  }
  if (matchBytesAt(head, 0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    const oleKind = ext === 'xls' ? 'xlsx' : ext === 'doc' ? 'doc' : undefined;
    return {
      formatName:
        ext === 'ppt'
          ? 'PowerPoint 97–2003 (.ppt)'
          : ext === 'msi'
          ? 'Windows Installer (.msi)'
          : 'OLE2 Compound Binary',
      category: 'Container',
      mime: 'application/x-ole-storage',
      description: 'Microsoft Structured Storage / Compound Document Binary (DOC/XLS/PPT/MSI)',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 8),
      suggestedKind: oleKind,
    };
  }
  if (asciiAt(head, 0, 15) === 'SQLite format 3') {
    return {
      formatName: 'SQLite 3 Database',
      category: 'Database',
      mime: 'application/vnd.sqlite3',
      description: 'SQLite version 3 relational database file',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 8),
      suggestedKind: 'sqlite',
    };
  }
  if (asciiAt(head, 0, 4) === 'PAR1') {
    return {
      formatName: 'Apache Parquet',
      category: 'Data',
      mime: 'application/vnd.apache.parquet',
      description: 'Columnar Apache Parquet data table',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
      suggestedKind: 'xlsx',
    };
  }

  // 8. Raster / Design Images
  if (matchBytesAt(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return {
      formatName: 'PNG Image',
      category: 'Image',
      mime: 'image/png',
      description: 'Portable Network Graphics lossless bitmap',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 8),
      suggestedKind: 'image',
    };
  }
  if (matchBytesAt(head, 0, [0xff, 0xd8, 0xff])) {
    return {
      formatName: 'JPEG Image',
      category: 'Image',
      mime: 'image/jpeg',
      description: 'JPEG / JFIF / Exif compressed image',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
      suggestedKind: 'image',
    };
  }
  if (matchBytesAt(head, 0, [0x47, 0x49, 0x46, 0x38])) {
    return {
      formatName: 'GIF Image',
      category: 'Image',
      mime: 'image/gif',
      description: `Graphics Interchange Format (${asciiAt(head, 0, 6)})`,
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 6),
      suggestedKind: 'image',
    };
  }
  if (asciiAt(head, 0, 4) === '8BPS') {
    return {
      formatName: 'Adobe Photoshop (.psd)',
      category: 'Design',
      mime: 'image/vnd.adobe.photoshop',
      description: 'Adobe Photoshop Document with layered bitmap data',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 6),
      suggestedKind: 'psd',
    };
  }
  if (
    matchBytesAt(head, 0, [0x49, 0x49, 0x2a, 0x00]) ||
    matchBytesAt(head, 0, [0x4d, 0x4d, 0x00, 0x2a])
  ) {
    return {
      formatName: 'TIFF / Camera RAW',
      category: 'Image',
      mime: 'image/tiff',
      description: 'Tagged Image File Format or TIFF-based RAW container',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
      suggestedKind: 'image',
    };
  }
  if (asciiAt(head, 0, 4) === 'RIFF') {
    const fourcc = asciiAt(head, 8, 4);
    if (fourcc === 'WEBP') {
      return {
        formatName: 'WebP Image',
        category: 'Image',
        mime: 'image/webp',
        description: 'RIFF WebP image container',
        matchedOffset: 0,
        matchedHex: formatHexSlice(head, 0, 12),
        suggestedKind: 'image',
      };
    }
    if (fourcc === 'WAVE') {
      return {
        formatName: 'WAVE Audio',
        category: 'Audio',
        mime: 'audio/wav',
        description: 'RIFF Waveform PCM audio',
        matchedOffset: 0,
        matchedHex: formatHexSlice(head, 0, 12),
        suggestedKind: 'audio',
      };
    }
    if (fourcc === 'AVI ') {
      return {
        formatName: 'AVI Video Container',
        category: 'Video Container',
        mime: 'video/x-msvideo',
        description: 'RIFF Audio Video Interleave container',
        matchedOffset: 0,
        matchedHex: formatHexSlice(head, 0, 12),
      };
    }
  }
  if (asciiAt(head, 4, 4) === 'ftyp') {
    const brand = asciiAt(head, 8, 4).toLowerCase();
    if (brand === 'avif' || brand === 'avis') {
      return {
        formatName: 'AVIF Image',
        category: 'Image',
        mime: 'image/avif',
        description: 'AV1 Image File Format',
        matchedOffset: 4,
        matchedHex: formatHexSlice(head, 4, 8),
        suggestedKind: 'image',
      };
    }
    if (
      brand === 'heic' ||
      brand === 'heix' ||
      brand === 'heim' ||
      brand === 'heis' ||
      brand === 'hevc' ||
      brand === 'hevx' ||
      brand === 'mif1' ||
      brand === 'msf1'
    ) {
      return {
        formatName: 'HEIC / HEIF Image',
        category: 'Image',
        mime: 'image/heic',
        description: `High Efficiency Image Container (brand: ${brand})`,
        matchedOffset: 4,
        matchedHex: formatHexSlice(head, 4, 8),
        suggestedKind: 'image',
      };
    }
    if (brand === 'm4a ' || brand === 'm4b ') {
      return {
        formatName: 'M4A Audio (ISO BMFF)',
        category: 'Audio',
        mime: 'audio/mp4',
        description: `ISO Base Media audio (${brand.trim()})`,
        matchedOffset: 4,
        matchedHex: formatHexSlice(head, 4, 8),
        suggestedKind: 'audio',
      };
    }
    return {
      formatName: 'MP4 / MOV Video (ISO BMFF)',
      category: 'Video',
      mime: 'video/mp4',
      description: `ISO Base Media File Format (brand: ${brand.trim()})`,
      matchedOffset: 4,
      matchedHex: formatHexSlice(head, 4, 8),
      suggestedKind: 'video',
    };
  }
  if (matchBytesAt(head, 0, [0x1a, 0x45, 0xdf, 0xa3])) {
    return {
      formatName: 'Matroska / WebM Video',
      category: 'Video',
      mime: 'video/x-matroska',
      description: 'EBML Matroska or WebM media container',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
      suggestedKind: 'video',
    };
  }
  if (asciiAt(head, 0, 3) === 'ID3' || asciiAt(head, 0, 4) === 'fLaC' || asciiAt(head, 0, 4) === 'OggS') {
    return {
      formatName:
        asciiAt(head, 0, 4) === 'fLaC'
          ? 'FLAC Audio'
          : asciiAt(head, 0, 4) === 'OggS'
          ? 'Ogg Container'
          : 'MP3 Audio (ID3)',
      category: 'Audio',
      mime: 'audio/mpeg',
      description: 'Compressed audio stream',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
      suggestedKind: 'audio',
    };
  }

  // 9. Fonts, 3D, Unreal, Telemetry, Diagnostics
  if (asciiAt(head, 0, 4) === 'wOFF' || asciiAt(head, 0, 4) === 'wOF2' || asciiAt(head, 0, 4) === 'OTTO') {
    return {
      formatName: 'OpenType / WOFF Font',
      category: 'Font',
      mime: 'font/woff2',
      description: 'Vector font file',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
      suggestedKind: 'font',
    };
  }
  if (asciiAt(head, 0, 4) === 'glTF') {
    return {
      formatName: 'glTF 2.0 Binary (.glb)',
      category: '3D Model',
      mime: 'model/gltf-binary',
      description: 'Binary glTF 3D scene',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
      suggestedKind: 'model3d',
    };
  }
  if (asciiAt(head, 0, 7) === 'BLENDER') {
    return {
      formatName: 'Blender Scene (.blend)',
      category: '3D Model',
      mime: 'application/x-blender',
      description: 'Blender DNA binary scene',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 7),
      suggestedKind: 'model3d',
    };
  }
  if (
    matchBytesAt(head, 0, [0xc1, 0x83, 0x2a, 0x9e]) ||
    matchBytesAt(head, 0, [0x9e, 0x2a, 0x83, 0xc1])
  ) {
    return {
      formatName: 'Unreal Engine Package',
      category: 'Game Asset',
      mime: 'application/octet-stream',
      description: 'Unreal Engine .uasset / .umap package tag',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
      suggestedKind: 'uasset',
    };
  }
  if (asciiAt(head, 0, 8) === 'bplist00') {
    return {
      formatName: 'Apple Binary Property List',
      category: 'Data',
      mime: 'application/x-plist',
      description: 'macOS / iOS binary plist serialization',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 8),
    };
  }
  if (
    matchBytesAt(head, 0, [0xa1, 0xb2, 0xc3, 0xd4]) ||
    matchBytesAt(head, 0, [0xd4, 0xc3, 0xb2, 0xa1]) ||
    matchBytesAt(head, 0, [0x0a, 0x0d, 0x0d, 0x0a])
  ) {
    return {
      formatName: matchBytesAt(head, 0, [0x0a, 0x0d, 0x0d, 0x0a]) ? 'PCAPNG Capture' : 'PCAP Network Capture',
      category: 'Diagnostics',
      mime: 'application/vnd.tcpdump.pcap',
      description: 'Packet capture trace binary',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 4),
    };
  }
  if (asciiAt(head, 0, 4) === 'PACK') {
    return {
      formatName: 'Git Packfile Binary',
      category: 'Data',
      mime: 'application/octet-stream',
      description: 'Git object pack archive',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 8),
    };
  }
  if (asciiAt(head, 0, 6) === 'AC1015' || asciiAt(head, 0, 6) === 'AC1018' || asciiAt(head, 0, 6) === 'AC1021' || asciiAt(head, 0, 6) === 'AC1024' || asciiAt(head, 0, 6) === 'AC1027' || asciiAt(head, 0, 6) === 'AC1032') {
    return {
      formatName: `AutoCAD Drawing (${asciiAt(head, 0, 6)})`,
      category: 'CAD',
      mime: 'application/acad',
      description: 'Proprietary AutoCAD .dwg binary drawing',
      matchedOffset: 0,
      matchedHex: formatHexSlice(head, 0, 6),
    };
  }

  return null;
}

export function isLikelyBinaryBytes(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  // UTF-16 BOM text files legitimately contain NUL bytes
  if (
    matchBytesAt(bytes, 0, [0xff, 0xfe]) ||
    matchBytesAt(bytes, 0, [0xfe, 0xff])
  ) {
    return false;
  }
  const scanLimit = Math.min(bytes.length, 8192);
  let controlCount = 0;
  for (let i = 0; i < scanLimit; i += 1) {
    const b = bytes[i];
    if (b === 0x00) return true;
    if ((b >= 1 && b <= 8) || (b >= 14 && b <= 31) || b === 127) {
      controlCount += 1;
    }
  }
  return scanLimit >= 16 && controlCount / scanLimit > 0.12;
}

export function computeByteStats(bytes: Uint8Array): ByteStats {
  const histogram = new Uint32Array(256);
  const sampleSize = bytes.length;
  let nullCount = 0;
  let printableCount = 0;

  for (let i = 0; i < sampleSize; i += 1) {
    const b = bytes[i];
    histogram[b] += 1;
    if (b === 0) nullCount += 1;
    if ((b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d) {
      printableCount += 1;
    }
  }

  let entropy = 0;
  if (sampleSize > 0) {
    for (let i = 0; i < 256; i += 1) {
      const count = histogram[i];
      if (count > 0) {
        const p = count / sampleSize;
        entropy -= p * Math.log2(p);
      }
    }
  }

  let isValidUtf8 = false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    isValidUtf8 = true;
  } catch {
    isValidUtf8 = false;
  }

  return {
    sampleSize,
    entropy,
    nullCount,
    printableCount,
    isValidUtf8,
    histogram,
  };
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): string {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}

export async function computeSha256(bytes: Uint8Array): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return 'Unavailable (insecure context)';
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  const arr = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < arr.length; i += 1) {
    hex += arr[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function extractPrintableStrings(
  bytes: Uint8Array,
  minLen = 4,
  maxStrings = 5000
): ExtractedString[] {
  const out: ExtractedString[] = [];
  let start = -1;
  let current = '';

  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if ((b >= 0x20 && b <= 0x7e) || b === 0x09) {
      if (start === -1) start = i;
      if (current.length < 512) {
        current += b === 0x09 ? ' ' : String.fromCharCode(b);
      }
    } else {
      if (start !== -1 && current.length >= minLen) {
        out.push({ offset: start, text: current });
        if (out.length >= maxStrings) return out;
      }
      start = -1;
      current = '';
    }
  }
  if (start !== -1 && current.length >= minLen && out.length < maxStrings) {
    out.push({ offset: start, text: current });
  }
  return out;
}

export function parseHexPattern(query: string): Uint8Array | null {
  const cleaned = query.replace(/0x/gi, '').replace(/[\s,:-]+/g, '');
  if (!cleaned || cleaned.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(cleaned)) {
    return null;
  }
  const out = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function searchBinaryPattern(
  bytes: Uint8Array,
  query: string,
  mode: 'hex' | 'ascii',
  maxMatches = 1000
): number[] {
  const trimmed = query.trim();
  if (!trimmed || bytes.length === 0) return [];

  if (mode === 'hex') {
    const needle = parseHexPattern(trimmed);
    if (!needle || needle.length === 0 || needle.length > bytes.length) return [];
    const matches: number[] = [];
    const limit = bytes.length - needle.length;
    const first = needle[0];
    for (let i = 0; i <= limit; i += 1) {
      if (bytes[i] !== first) continue;
      let ok = true;
      for (let j = 1; j < needle.length; j += 1) {
        if (bytes[i + j] !== needle[j]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        matches.push(i);
        if (matches.length >= maxMatches) break;
      }
    }
    return matches;
  }

  const lowerNeedle = trimmed.toLowerCase();
  const nLen = lowerNeedle.length;
  if (nLen > bytes.length) return [];
  const matches: number[] = [];
  const limit = bytes.length - nLen;
  for (let i = 0; i <= limit; i += 1) {
    let ok = true;
    for (let j = 0; j < nLen; j += 1) {
      let b = bytes[i + j];
      if (b >= 65 && b <= 90) b += 32; // ASCII lowercase
      if (b !== lowerNeedle.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (ok) {
      matches.push(i);
      if (matches.length >= maxMatches) break;
    }
  }
  return matches;
}
