import type { EncodingChoice } from '../types';
import { detectEncodingFromBytes } from '../utils/encoding';
import {
  createCsvStreamParser,
  detectCsvDelimiter,
} from '../utils/fastCsvScanner';

type CsvWorkerRequest = {
  type: 'parse';
  jobId: number;
  blob?: Blob;
  buffer?: ArrayBuffer;
  encoding: EncodingChoice;
};

const PREVIEW_SLICE_BYTES = 256 * 1024;
const STREAM_CHUNK_BYTES = 2 * 1024 * 1024;

const postWorkerMsg = (msg: unknown) => {
  (self as unknown as { postMessage: (message: unknown) => void }).postMessage(msg);
};

function resolveDecoderEncoding(
  headBytes: Uint8Array,
  choice: EncodingChoice
): { encoding: string; label: string } {
  if (choice === 'auto') {
    const det = detectEncodingFromBytes(headBytes);
    return { encoding: det.decoderLabel, label: det.encoding };
  }
  return { encoding: choice, label: choice.toUpperCase() };
}

function makeDecoder(encoding: string): TextDecoder {
  try {
    return new TextDecoder(encoding, { fatal: false });
  } catch {
    return new TextDecoder('utf-8', { fatal: false });
  }
}

self.onmessage = async (ev: MessageEvent<CsvWorkerRequest>) => {
  const req = ev.data;
  if (req.type !== 'parse') return;

  const { jobId, blob, buffer, encoding } = req;

  try {
    const totalBytes = blob ? blob.size : buffer ? buffer.byteLength : 0;
    if (totalBytes === 0) {
      postWorkerMsg({
        type: 'complete',
        jobId,
        rawRows: [],
        delimiter: ',',
        delimiterLabel: 'Comma (,)',
        encodingLabel: 'UTF-8',
      });
      return;
    }

    const headLen = Math.min(totalBytes, 65536);
    const headBytes = blob
      ? new Uint8Array(await blob.slice(0, headLen).arrayBuffer())
      : new Uint8Array(buffer!, 0, headLen);

    const { encoding: decoderEnc, label: encodingLabel } = resolveDecoderEncoding(
      headBytes,
      encoding
    );

    // Phase 1: Instant preview for files > 384 KB (first 256 KB parsed in ~10-20ms)
    const previewLen = Math.min(totalBytes, PREVIEW_SLICE_BYTES);
    const previewBytes = blob
      ? new Uint8Array(await blob.slice(0, previewLen).arrayBuffer())
      : new Uint8Array(buffer!, 0, previewLen);
    const previewText = makeDecoder(decoderEnc).decode(previewBytes);
    const det = detectCsvDelimiter(previewText);

    if (totalBytes <= PREVIEW_SLICE_BYTES) {
      const parser = createCsvStreamParser(det.delimiter);
      const rawRows = parser.push(previewText, true);
      postWorkerMsg({
        type: 'complete',
        jobId,
        rawRows,
        delimiter: det.delimiter,
        delimiterLabel: det.label,
        encodingLabel,
      });
      return;
    }

    // Send instant first-screen preview (drop potentially truncated final row)
    const previewParser = createCsvStreamParser(det.delimiter);
    const previewRows = previewParser.push(previewText, false);
    if (previewRows.length > 1) {
      postWorkerMsg({
        type: 'preview',
        jobId,
        rawRows: previewRows,
        delimiter: det.delimiter,
        delimiterLabel: det.label,
        encodingLabel,
        totalBytes,
      });
    }

    // Phase 2: Stream-parse full file in 2 MB chunks off main thread
    const fullDecoder = makeDecoder(decoderEnc);
    const fullParser = createCsvStreamParser(det.delimiter);
    const allRows: string[][] = [];
    let offset = 0;
    let lastProgressAt = performance.now();

    while (offset < totalBytes) {
      const end = Math.min(totalBytes, offset + STREAM_CHUNK_BYTES);
      const isFinal = end >= totalBytes;
      const sliceBytes = blob
        ? new Uint8Array(await blob.slice(offset, end).arrayBuffer())
        : new Uint8Array(buffer!, offset, end - offset);
      const chunkText = fullDecoder.decode(sliceBytes, { stream: !isFinal });
      const batch = fullParser.push(chunkText, isFinal);
      for (let i = 0; i < batch.length; i += 1) {
        allRows.push(batch[i]);
      }

      offset = end;
      const now = performance.now();
      if (!isFinal && now - lastProgressAt >= 110) {
        lastProgressAt = now;
        postWorkerMsg({
          type: 'progress',
          jobId,
          pct: Math.min(99, Math.round((offset / totalBytes) * 100)),
          rowCount: allRows.length,
        });
      }
    }

    postWorkerMsg({
      type: 'complete',
      jobId,
      rawRows: allRows,
      delimiter: det.delimiter,
      delimiterLabel: det.label,
      encodingLabel,
    });
  } catch (err) {
    postWorkerMsg({
      type: 'error',
      jobId,
      message: err instanceof Error ? err.message : 'Failed to parse CSV file',
    });
  }
};
