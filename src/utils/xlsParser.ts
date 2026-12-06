import * as CFB from 'cfb';
import type { XlsxSheetRaw } from './xlsxParser';

function decodeRkValue(rk: number): number {
  const div100 = (rk & 0x01) !== 0;
  const isInt = (rk & 0x02) !== 0;
  let val: number;
  if (isInt) {
    // 30-bit signed integer stored in bits 31..2
    val = rk >> 2;
  } else {
    const buf = new ArrayBuffer(8);
    const dv = new DataView(buf);
    dv.setUint32(0, 0, true);
    dv.setUint32(4, rk & ~0x03, true);
    val = dv.getFloat64(0, true);
  }
  return div100 ? val / 100 : val;
}

function readBiffStringFromSlice(
  data: Uint8Array,
  startOffset: number,
  twoByteLen: boolean
): { text: string; nextOffset: number } {
  if (startOffset >= data.length) return { text: '', nextOffset: startOffset };
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let pos = startOffset;
  const cch = twoByteLen ? dv.getUint16(pos, true) : data[pos];
  pos += twoByteLen ? 2 : 1;
  if (pos >= data.length) return { text: '', nextOffset: pos };
  const flags = data[pos];
  pos += 1;
  const isUtf16 = (flags & 0x01) !== 0;
  const hasExt = (flags & 0x04) !== 0;
  const hasRich = (flags & 0x08) !== 0;

  let richRuns = 0;
  let extLen = 0;
  if (hasRich && pos + 2 <= data.length) {
    richRuns = dv.getUint16(pos, true);
    pos += 2;
  }
  if (hasExt && pos + 4 <= data.length) {
    extLen = dv.getUint32(pos, true);
    pos += 4;
  }

  const byteCount = cch * (isUtf16 ? 2 : 1);
  const avail = Math.min(byteCount, Math.max(0, data.length - pos));
  const slice = data.subarray(pos, pos + avail);
  const text = new TextDecoder(isUtf16 ? 'utf-16le' : 'latin1').decode(slice);
  pos += avail + richRuns * 4 + extLen;
  return { text, nextOffset: pos };
}

class SstChunkReader {
  private chunks: Uint8Array[];
  private cIdx = 0;
  private offset = 8; // skip cstTotal(4) + cstUnique(4) in initial SST record

  constructor(chunks: Uint8Array[]) {
    this.chunks = chunks;
  }

  private currentChunk(): Uint8Array | undefined {
    return this.chunks[this.cIdx];
  }

  private ensureBytes(n: number): boolean {
    let chunk = this.currentChunk();
    while (chunk && this.offset + n > chunk.length) {
      this.cIdx += 1;
      this.offset = 0;
      chunk = this.currentChunk();
    }
    return chunk !== undefined && this.offset + n <= chunk.length;
  }

  private readU8(): number {
    if (!this.ensureBytes(1)) return 0;
    return this.chunks[this.cIdx][this.offset++];
  }

  private readU16(): number {
    if (!this.ensureBytes(2)) return 0;
    const c = this.chunks[this.cIdx];
    const v = c[this.offset] | (c[this.offset + 1] << 8);
    this.offset += 2;
    return v;
  }

  private readU32(): number {
    if (!this.ensureBytes(4)) return 0;
    const c = this.chunks[this.cIdx];
    const dv = new DataView(c.buffer, c.byteOffset + this.offset, 4);
    this.offset += 4;
    return dv.getUint32(0, true);
  }

  private skipBytes(count: number): void {
    let left = count;
    while (left > 0 && this.cIdx < this.chunks.length) {
      const chunk = this.chunks[this.cIdx];
      const avail = chunk.length - this.offset;
      if (avail >= left) {
        this.offset += left;
        return;
      }
      left -= avail;
      this.cIdx += 1;
      this.offset = 0;
    }
  }

  readNextString(): string {
    if (!this.ensureBytes(3)) return '';
    let remainingChars = this.readU16();
    const flags = this.readU8();
    let isUtf16 = (flags & 0x01) !== 0;
    const richRuns = (flags & 0x08) !== 0 ? this.readU16() : 0;
    const extLen = (flags & 0x04) !== 0 ? this.readU32() : 0;

    let out = '';
    while (remainingChars > 0 && this.cIdx < this.chunks.length) {
      const chunk = this.chunks[this.cIdx];
      if (this.offset >= chunk.length) {
        this.cIdx += 1;
        this.offset = 0;
        const nextChunk = this.chunks[this.cIdx];
        if (!nextChunk || nextChunk.length === 0) break;
        isUtf16 = (nextChunk[0] & 0x01) !== 0;
        this.offset = 1;
        continue;
      }

      const bytesPerChar = isUtf16 ? 2 : 1;
      const maxCharsInChunk = Math.floor((chunk.length - this.offset) / bytesPerChar);
      if (maxCharsInChunk <= 0) {
        this.cIdx += 1;
        this.offset = 0;
        const nextChunk = this.chunks[this.cIdx];
        if (!nextChunk || nextChunk.length === 0) break;
        isUtf16 = (nextChunk[0] & 0x01) !== 0;
        this.offset = 1;
        continue;
      }

      const charsToRead = Math.min(remainingChars, maxCharsInChunk);
      const byteLen = charsToRead * bytesPerChar;
      const slice = chunk.subarray(this.offset, this.offset + byteLen);
      out += new TextDecoder(isUtf16 ? 'utf-16le' : 'latin1').decode(slice);
      this.offset += byteLen;
      remainingChars -= charsToRead;
    }

    if (richRuns > 0 || extLen > 0) {
      this.skipBytes(richRuns * 4 + extLen);
    }
    return out;
  }
}

const DATE_FMT_IDS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47,
]);

function formatXlsNumber(
  num: number,
  numFmtId: number,
  customFormats: Map<number, string>,
  is1904: boolean
): string {
  if (!Number.isFinite(num)) return String(num);
  const code = customFormats.get(numFmtId) ?? '';
  const strippedDate = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '');
  const isDate =
    DATE_FMT_IDS.has(numFmtId) ||
    (code !== '' && /[ymdhis]/i.test(strippedDate) && !/[#0]/.test(strippedDate));

  if (isDate && num >= 1) {
    const baseOffsetDays = is1904 ? 24107 : 25569;
    const d = new Date(Math.round((num - baseOffsetDays) * 86400 * 1000));
    if (!Number.isNaN(d.getTime())) {
      const yyyy = d.getUTCFullYear();
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(d.getUTCDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    }
  }

  if (numFmtId === 9) return `${Math.round(num * 100)}%`;
  if (numFmtId === 10 || code.includes('%')) {
    const dot = code.indexOf('.');
    const decimals = dot >= 0 ? (code.slice(dot + 1).match(/^[0#]+/)?.[0].length ?? 1) : 1;
    return `${(num * 100).toFixed(decimals)}%`;
  }

  return Object.is(num, -0) ? '0' : String(Number(num.toPrecision(14)));
}

export async function parseXlsWorkbook(buffer: ArrayBuffer): Promise<XlsxSheetRaw[]> {
  const cfb = CFB.read(new Uint8Array(buffer), { type: 'array' });
  const wbEntry =
    CFB.find(cfb, '/Workbook') ??
    CFB.find(cfb, '/Book') ??
    cfb.FileIndex.find(
      (e) => e.type === 2 && /^(workbook|book)$/i.test(e.name.replace(/^\//, ''))
    );

  if (!wbEntry || !wbEntry.content) {
    throw new Error('Could not locate Workbook stream inside .xls file');
  }

  const stream =
    wbEntry.content instanceof Uint8Array
      ? wbEntry.content
      : new Uint8Array(wbEntry.content);
  const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);

  // Scan BIFF records into flat array
  const records: Array<{ opcode: number; offset: number; payload: Uint8Array }> = [];
  let pos = 0;
  while (pos + 4 <= stream.length) {
    const opcode = dv.getUint16(pos, true);
    const len = dv.getUint16(pos + 2, true);
    const payloadStart = pos + 4;
    const payloadEnd = Math.min(stream.length, payloadStart + len);
    records.push({
      opcode,
      offset: pos,
      payload: stream.subarray(payloadStart, payloadEnd),
    });
    pos = payloadEnd;
  }

  let is1904 = false;
  const customFormats = new Map<number, string>();
  const xfNumFmtIds: number[] = [];
  const boundSheets: Array<{ name: string; offset: number }> = [];
  const sst: string[] = [];

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (rec.opcode === 0x000a /* EOF */ && boundSheets.length > 0) break;

    const rdv = new DataView(
      rec.payload.buffer,
      rec.payload.byteOffset,
      rec.payload.byteLength
    );

    if (rec.opcode === 0x0022 /* DATEMODE */ && rec.payload.length >= 2) {
      is1904 = rdv.getUint16(0, true) === 1;
    } else if (rec.opcode === 0x041e /* FORMAT */ && rec.payload.length >= 5) {
      const id = rdv.getUint16(0, true);
      const { text } = readBiffStringFromSlice(rec.payload, 2, true);
      customFormats.set(id, text);
    } else if (rec.opcode === 0x00e0 /* XF */ && rec.payload.length >= 4) {
      xfNumFmtIds.push(rdv.getUint16(2, true));
    } else if (rec.opcode === 0x0085 /* BOUNDSHEET */ && rec.payload.length >= 8) {
      const sheetOffset = rdv.getUint32(0, true);
      const { text } = readBiffStringFromSlice(rec.payload, 6, false);
      boundSheets.push({ name: text || `Sheet ${boundSheets.length + 1}`, offset: sheetOffset });
    } else if (rec.opcode === 0x00fc /* SST */ && rec.payload.length >= 8) {
      const totalUnique = rdv.getUint32(4, true);
      const chunks = [rec.payload];
      let j = i + 1;
      while (j < records.length && records[j].opcode === 0x003c /* CONTINUE */) {
        chunks.push(records[j].payload);
        j += 1;
      }
      const reader = new SstChunkReader(chunks);
      for (let s = 0; s < totalUnique; s += 1) {
        sst.push(reader.readNextString());
      }
      i = j - 1;
    }
  }

  const indexByOffset = new Map<number, number>();
  records.forEach((r, idx) => indexByOffset.set(r.offset, idx));

  const sheets: XlsxSheetRaw[] = [];
  for (const bs of boundSheets) {
    const startIdx = indexByOffset.get(bs.offset);
    if (startIdx === undefined) continue;

    const cells = new Map<string, string>();
    let maxRow = -1;
    let maxCol = -1;
    let pendingFormulaCell: { r: number; c: number } | null = null;

    const setCell = (r: number, c: number, val: string) => {
      cells.set(`${r}:${c}`, val);
      if (r > maxRow) maxRow = r;
      if (c > maxCol) maxCol = c;
    };

    for (let i = startIdx + 1; i < records.length; i += 1) {
      const rec = records[i];
      if (rec.opcode === 0x000a /* EOF */) break;
      const p = rec.payload;
      const rdv = new DataView(p.buffer, p.byteOffset, p.byteLength);

      if (rec.opcode === 0x00fd /* LABELSST */ && p.length >= 10) {
        const r = rdv.getUint16(0, true);
        const c = rdv.getUint16(2, true);
        const isst = rdv.getUint32(6, true);
        setCell(r, c, sst[isst] ?? '');
        pendingFormulaCell = null;
      } else if ((rec.opcode === 0x0204 /* LABEL */ || rec.opcode === 0x00d6 /* RSTRING */) && p.length >= 9) {
        const r = rdv.getUint16(0, true);
        const c = rdv.getUint16(2, true);
        const { text } = readBiffStringFromSlice(p, 6, true);
        setCell(r, c, text);
        pendingFormulaCell = null;
      } else if (rec.opcode === 0x0203 /* NUMBER */ && p.length >= 14) {
        const r = rdv.getUint16(0, true);
        const c = rdv.getUint16(2, true);
        const xf = rdv.getUint16(4, true);
        const num = rdv.getFloat64(6, true);
        setCell(r, c, formatXlsNumber(num, xfNumFmtIds[xf] ?? 0, customFormats, is1904));
        pendingFormulaCell = null;
      } else if (rec.opcode === 0x027e /* RK */ && p.length >= 10) {
        const r = rdv.getUint16(0, true);
        const c = rdv.getUint16(2, true);
        const xf = rdv.getUint16(4, true);
        const rk = rdv.getUint32(6, true);
        setCell(
          r,
          c,
          formatXlsNumber(decodeRkValue(rk), xfNumFmtIds[xf] ?? 0, customFormats, is1904)
        );
        pendingFormulaCell = null;
      } else if (rec.opcode === 0x00bd /* MULRK */ && p.length >= 12) {
        const r = rdv.getUint16(0, true);
        const colFirst = rdv.getUint16(2, true);
        const entryCount = Math.floor((p.length - 6) / 6);
        for (let k = 0; k < entryCount; k += 1) {
          const base = 4 + k * 6;
          const xf = rdv.getUint16(base, true);
          const rk = rdv.getUint32(base + 2, true);
          setCell(
            r,
            colFirst + k,
            formatXlsNumber(decodeRkValue(rk), xfNumFmtIds[xf] ?? 0, customFormats, is1904)
          );
        }
        pendingFormulaCell = null;
      } else if (rec.opcode === 0x0205 /* BOOLERR */ && p.length >= 8) {
        const r = rdv.getUint16(0, true);
        const c = rdv.getUint16(2, true);
        const val = p[6];
        const isErr = p[7] !== 0;
        setCell(r, c, isErr ? '#ERR' : val ? 'TRUE' : 'FALSE');
        pendingFormulaCell = null;
      } else if (rec.opcode === 0x0006 /* FORMULA */ && p.length >= 20) {
        const r = rdv.getUint16(0, true);
        const c = rdv.getUint16(2, true);
        const xf = rdv.getUint16(4, true);
        const marker = rdv.getUint16(12, true);
        if (marker === 0xffff) {
          const specialType = p[6];
          if (specialType === 0) {
            pendingFormulaCell = { r, c };
          } else if (specialType === 1) {
            setCell(r, c, p[8] ? 'TRUE' : 'FALSE');
          } else if (specialType === 2) {
            setCell(r, c, '#ERR');
          }
        } else {
          const num = rdv.getFloat64(6, true);
          setCell(r, c, formatXlsNumber(num, xfNumFmtIds[xf] ?? 0, customFormats, is1904));
        }
      } else if (rec.opcode === 0x0207 /* STRING */ && pendingFormulaCell) {
        const { text } = readBiffStringFromSlice(p, 0, true);
        setCell(pendingFormulaCell.r, pendingFormulaCell.c, text);
        pendingFormulaCell = null;
      } else {
        pendingFormulaCell = null;
      }
    }

    const rawRows: string[][] = [];
    if (maxRow >= 0 && maxCol >= 0) {
      for (let r = 0; r <= Math.min(maxRow, 65536); r += 1) {
        const row: string[] = [];
        for (let c = 0; c <= Math.min(maxCol, 256); c += 1) {
          row.push(cells.get(`${r}:${c}`) ?? '');
        }
        rawRows.push(row);
      }
      while (rawRows.length > 0 && rawRows[rawRows.length - 1].every((v) => v === '')) {
        rawRows.pop();
      }
    }

    sheets.push({ name: bs.name, rawRows });
  }

  if (sheets.length === 0) {
    throw new Error('No worksheets found in this legacy .xls workbook');
  }

  return sheets;
}
