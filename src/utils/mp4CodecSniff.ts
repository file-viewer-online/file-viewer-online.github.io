export interface Mp4CodecInfo {
  codecFourcc: string;
  codecLabel: string;
  softwareRiskOnIos: boolean;
  softwareRiskReason?: string;
  fastStart: boolean | null;
}

const VALID_TOP_BOXES = new Set([
  'ftyp',
  'moov',
  'mdat',
  'wide',
  'free',
  'skip',
  'pnot',
  'uuid',
  'meta',
]);

const CONTAINER_BOXES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);

function readFourcc(bytes: Uint8Array, offset: number): string {
  if (offset + 4 > bytes.length) return '';
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3]
  );
}

function readUint32BE(view: DataView, offset: number): number {
  return view.getUint32(offset, false);
}

function readUint64BE(view: DataView, offset: number): number {
  const hi = view.getUint32(offset, false);
  const lo = view.getUint32(offset + 4, false);
  return hi * 4294967296 + lo;
}

function findChildBox(
  bytes: Uint8Array,
  view: DataView,
  start: number,
  end: number,
  targetType: string
): { start: number; dataStart: number; end: number } | null {
  let cursor = start;
  while (cursor + 8 <= end) {
    const rawSize = readUint32BE(view, cursor);
    const type = readFourcc(bytes, cursor + 4);
    let boxSize = rawSize;
    let headerSize = 8;

    if (rawSize === 1) {
      if (cursor + 16 > end) return null;
      boxSize = readUint64BE(view, cursor + 8);
      headerSize = 16;
    } else if (rawSize === 0) {
      boxSize = end - cursor;
    }

    if (!Number.isFinite(boxSize) || boxSize < headerSize) return null;
    const boxEnd = Math.min(end, cursor + boxSize);
    if (type === targetType) {
      return { start: cursor, dataStart: cursor + headerSize, end: boxEnd };
    }
    if (boxEnd <= cursor) return null;
    cursor = boxEnd;
  }
  return null;
}

function iterChildBoxes(
  bytes: Uint8Array,
  view: DataView,
  start: number,
  end: number,
  targetType: string
): Array<{ start: number; dataStart: number; end: number }> {
  const out: Array<{ start: number; dataStart: number; end: number }> = [];
  let cursor = start;
  while (cursor + 8 <= end) {
    const rawSize = readUint32BE(view, cursor);
    const type = readFourcc(bytes, cursor + 4);
    let boxSize = rawSize;
    let headerSize = 8;

    if (rawSize === 1) {
      if (cursor + 16 > end) break;
      boxSize = readUint64BE(view, cursor + 8);
      headerSize = 16;
    } else if (rawSize === 0) {
      boxSize = end - cursor;
    }

    if (!Number.isFinite(boxSize) || boxSize < headerSize) break;
    const boxEnd = Math.min(end, cursor + boxSize);
    if (type === targetType) {
      out.push({ start: cursor, dataStart: cursor + headerSize, end: boxEnd });
    }
    if (boxEnd <= cursor) break;
    cursor = boxEnd;
  }
  return out;
}

function classifyCodec(
  fourcc: string,
  bytes: Uint8Array,
  view: DataView,
  entryDataStart: number,
  entryEnd: number,
  fastStart: boolean | null
): Mp4CodecInfo {
  if (fourcc === 'avc1' || fourcc === 'avc3') {
    // VisualSampleEntry fixed fields occupy 78 bytes before child boxes (avcC, btrt, etc.)
    const childStart = entryDataStart + 78;
    if (childStart + 8 <= entryEnd) {
      const avcC = findChildBox(bytes, view, childStart, entryEnd, 'avcC');
      if (avcC && avcC.dataStart + 2 <= avcC.end) {
        const profileIdc = view.getUint8(avcC.dataStart + 1);
        if (profileIdc === 110 || profileIdc === 122 || profileIdc === 244) {
          return {
            codecFourcc: fourcc,
            codecLabel: 'H.264 10-bit',
            softwareRiskOnIos: true,
            softwareRiskReason:
              '10-bit H.264 is not hardware-decoded on iPhone and falls back to CPU decoding.',
            fastStart,
          };
        }
      }
    }
    return {
      codecFourcc: fourcc,
      codecLabel: 'H.264',
      softwareRiskOnIos: false,
      fastStart,
    };
  }

  if (fourcc === 'hvc1' || fourcc === 'hev1') {
    return {
      codecFourcc: fourcc,
      codecLabel: 'HEVC',
      softwareRiskOnIos: false,
      fastStart,
    };
  }

  if (fourcc === 'av01') {
    return {
      codecFourcc: fourcc,
      codecLabel: 'AV1',
      softwareRiskOnIos: true,
      softwareRiskReason:
        'AV1 requires iPhone 15 Pro or newer for hardware decoding; older iPhones decode on CPU.',
      fastStart,
    };
  }

  if (fourcc === 'vp09' || fourcc === 'vp08') {
    return {
      codecFourcc: fourcc,
      codecLabel: fourcc === 'vp09' ? 'VP9' : 'VP8',
      softwareRiskOnIos: true,
      softwareRiskReason:
        'VP9/VP8 is software-decoded on iPhone CPU and often drops frames at high bitrates.',
      fastStart,
    };
  }

  if (fourcc === 'mp4v') {
    return {
      codecFourcc: fourcc,
      codecLabel: 'MPEG-4',
      softwareRiskOnIos: true,
      softwareRiskReason: 'Legacy MPEG-4 Part 2 often uses software decoding.',
      fastStart,
    };
  }

  const printable = /^[\x20-\x7e]{4}$/.test(fourcc) ? fourcc.trim().toUpperCase() : 'VIDEO';
  return {
    codecFourcc: fourcc,
    codecLabel: printable || 'VIDEO',
    softwareRiskOnIos: false,
    fastStart,
  };
}

export function isIsoBmffVideoFile(name: string): boolean {
  const base = (name.split('/').pop() ?? name).toLowerCase().trim();
  const dot = base.lastIndexOf('.');
  if (dot === -1 || dot === base.length - 1) return true;
  const ext = base.slice(dot + 1);
  return ext === 'mp4' || ext === 'mov' || ext === 'm4v' || ext === '3gp' || ext === '3g2';
}

export async function sniffMp4VideoCodec(
  blob: Blob,
  signal?: AbortSignal
): Promise<Mp4CodecInfo | null> {
  try {
    if (signal?.aborted) return null;
    const totalSize = blob.size;
    if (!Number.isFinite(totalSize) || totalSize < 16) return null;

    let offset = 0;
    let seenMdat = false;
    let moovOffset = -1;
    let moovSize = 0;

    for (let i = 0; i < 64 && offset + 8 <= totalSize; i += 1) {
      if (signal?.aborted) return null;
      const headEnd = Math.min(totalSize, offset + 16);
      const headBuf = await blob.slice(offset, headEnd).arrayBuffer();
      if (signal?.aborted) return null;
      if (headBuf.byteLength < 8) return null;

      const headBytes = new Uint8Array(headBuf);
      const headView = new DataView(headBuf);
      const rawSize = readUint32BE(headView, 0);
      const boxType = readFourcc(headBytes, 4);

      if (i === 0 && !VALID_TOP_BOXES.has(boxType)) {
        return null;
      }

      let boxSize = rawSize;
      let headerSize = 8;
      if (rawSize === 1) {
        if (headBuf.byteLength < 16) return null;
        boxSize = readUint64BE(headView, 8);
        headerSize = 16;
      } else if (rawSize === 0) {
        boxSize = totalSize - offset;
      }

      if (!Number.isFinite(boxSize) || boxSize < headerSize) {
        return null;
      }

      if (boxType === 'mdat') {
        seenMdat = true;
      } else if (boxType === 'moov') {
        moovOffset = offset;
        moovSize = Math.min(boxSize, totalSize - offset);
        break;
      }

      offset += boxSize;
    }

    if (signal?.aborted || moovOffset < 0 || moovSize < 16 || moovSize > 4 * 1024 * 1024) {
      return null;
    }

    const fastStart = !seenMdat;
    const moovBuf = await blob.slice(moovOffset, moovOffset + moovSize).arrayBuffer();
    if (signal?.aborted) return null;
    const bytes = new Uint8Array(moovBuf);
    const view = new DataView(moovBuf);

    const moovRaw = readUint32BE(view, 0);
    const moovDataStart = moovRaw === 1 ? 16 : 8;
    const traks = iterChildBoxes(bytes, view, moovDataStart, bytes.length, 'trak');

    for (const trak of traks) {
      const mdia = findChildBox(bytes, view, trak.dataStart, trak.end, 'mdia');
      if (!mdia || !CONTAINER_BOXES.has('mdia')) continue;

      const hdlr = findChildBox(bytes, view, mdia.dataStart, mdia.end, 'hdlr');
      if (!hdlr || hdlr.dataStart + 12 > hdlr.end) continue;
      // hdlr layout: 4B version/flags + 4B pre_defined + 4B handler_type
      const handlerType = readFourcc(bytes, hdlr.dataStart + 8);
      if (handlerType !== 'vide') continue;

      const minf = findChildBox(bytes, view, mdia.dataStart, mdia.end, 'minf');
      if (!minf) continue;

      const stbl = findChildBox(bytes, view, minf.dataStart, minf.end, 'stbl');
      if (!stbl) continue;

      const stsd = findChildBox(bytes, view, stbl.dataStart, stbl.end, 'stsd');
      if (!stsd || stsd.dataStart + 16 > stsd.end) continue;

      const entryCount = readUint32BE(view, stsd.dataStart + 4);
      if (entryCount < 1) continue;

      const firstEntryStart = stsd.dataStart + 8;
      if (firstEntryStart + 8 > stsd.end) continue;
      const entrySize = readUint32BE(view, firstEntryStart);
      const fourcc = readFourcc(bytes, firstEntryStart + 4);
      const entryEnd =
        entrySize >= 8 ? Math.min(stsd.end, firstEntryStart + entrySize) : stsd.end;

      return classifyCodec(fourcc, bytes, view, firstEntryStart + 8, entryEnd, fastStart);
    }

    return null;
  } catch {
    return null;
  }
}
