import heifWasmAssetUrl from 'libheif-js/libheif-wasm/libheif.wasm?url';
import type { ExifMetadata } from './exifParser';
import type { HeicWorkerResponse } from '../workers/heicWorker';

export interface DecodedHeicFrame {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  pageIndex: number;
  pageCount: number;
  exif: ExifMetadata | null;
  note: string | null;
}

interface PendingReq {
  resolve: (frame: DecodedHeicFrame | null) => void;
  reject: (err: Error) => void;
}

let sharedWorker: Worker | null = null;
let nextReqId = 1;
const pendingReqs = new Map<number, PendingReq>();

function resolveAbsoluteWasmUrl(): string {
  const base =
    typeof document !== 'undefined' && document.baseURI
      ? document.baseURI
      : self.location.href;
  return new URL(heifWasmAssetUrl, base).href;
}

function getSharedHeicWorker(): Worker {
  if (!sharedWorker) {
    const worker = new Worker(new URL('../workers/heicWorker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (ev: MessageEvent<HeicWorkerResponse>) => {
      const msg = ev.data;
      const pending = pendingReqs.get(msg.reqId);
      if (!pending) {
        if (msg.type === 'frame') {
          msg.bitmap.close();
        }
        return;
      }
      pendingReqs.delete(msg.reqId);

      if (msg.type === 'frame') {
        pending.resolve({
          bitmap: msg.bitmap,
          width: msg.width,
          height: msg.height,
          pageIndex: msg.pageIndex,
          pageCount: msg.pageCount,
          exif: msg.exif,
          note: msg.note,
        });
      } else if (msg.type === 'cancelled') {
        pending.resolve(null);
      } else {
        pending.reject(new Error(msg.message));
      }
    };

    worker.onerror = () => {
      for (const [, p] of pendingReqs) {
        p.reject(new Error('HEIC background decoder worker crashed'));
      }
      pendingReqs.clear();
      worker.terminate();
      sharedWorker = null;
    };

    sharedWorker = worker;
  }
  return sharedWorker;
}

export function decodeHeicOpen(
  fileKey: string,
  blob: Blob,
  name: string
): Promise<DecodedHeicFrame | null> {
  const worker = getSharedHeicWorker();
  const reqId = nextReqId++;
  const wasmUrl = resolveAbsoluteWasmUrl();

  return new Promise<DecodedHeicFrame | null>((resolve, reject) => {
    pendingReqs.set(reqId, { resolve, reject });
    worker.postMessage({
      type: 'open',
      reqId,
      fileKey,
      blob,
      name,
      wasmUrl,
    });
  });
}

export function decodeHeicPage(
  fileKey: string,
  pageIndex: number
): Promise<DecodedHeicFrame | null> {
  const worker = getSharedHeicWorker();
  const reqId = nextReqId++;

  return new Promise<DecodedHeicFrame | null>((resolve, reject) => {
    pendingReqs.set(reqId, { resolve, reject });
    worker.postMessage({
      type: 'page',
      reqId,
      fileKey,
      pageIndex,
    });
  });
}

export async function decodeHeicToPreviewBlobUrl(
  buffer: ArrayBuffer,
  name: string
): Promise<string> {
  const blob = new Blob([buffer], { type: 'image/heic' });
  const frame = await decodeHeicOpen(`zip-${Date.now()}-${name}`, blob, name);
  if (!frame) {
    throw new Error('HEIC preview cancelled');
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = frame.bitmap.width;
    canvas.height = frame.bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to create preview canvas');
    }
    ctx.drawImage(frame.bitmap, 0, 0);
    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (!pngBlob) {
      throw new Error('Failed to encode HEIC preview');
    }
    return URL.createObjectURL(pngBlob);
  } finally {
    frame.bitmap.close();
  }
}
