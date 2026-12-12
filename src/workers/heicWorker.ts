(globalThis as unknown as { window?: unknown }).window ??= globalThis;

import type {
  HeifDecoderInstance,
  HeifImage,
  LibHeifInitOptions,
  LibHeifModule,
} from 'libheif-js/libheif-wasm/libheif.js';
import { parseExifFromBuffer, type ExifMetadata } from '../utils/exifParser';

type HeicWorkerRequest =
  | {
      type: 'open';
      reqId: number;
      fileKey: string;
      blob: Blob;
      name: string;
      wasmUrl: string;
    }
  | {
      type: 'page';
      reqId: number;
      fileKey: string;
      pageIndex: number;
    };

export type HeicWorkerResponse =
  | {
      type: 'frame';
      reqId: number;
      bitmap: ImageBitmap;
      width: number;
      height: number;
      pageIndex: number;
      pageCount: number;
      exif: ExifMetadata | null;
      note: string | null;
    }
  | {
      type: 'cancelled';
      reqId: number;
    }
  | {
      type: 'error';
      reqId: number;
      message: string;
    };

const postWorkerMessage = (msg: HeicWorkerResponse, transfer?: Transferable[]) => {
  (
    self as unknown as {
      postMessage: (message: HeicWorkerResponse, transfer?: Transferable[]) => void;
    }
  ).postMessage(msg, transfer);
};

let heifModulePromise: Promise<LibHeifModule> | null = null;

async function getHeifModule(wasmUrl: string): Promise<LibHeifModule> {
  if (!heifModulePromise) {
    heifModulePromise = (async () => {
      const [rawMod, wasmRes] = await Promise.all([
        import('libheif-js/libheif-wasm/libheif.js'),
        fetch(wasmUrl),
      ]);
      if (!wasmRes.ok) {
        throw new Error(`Failed to fetch HEIC WASM binary (HTTP ${wasmRes.status})`);
      }
      const wasmBinary = await wasmRes.arrayBuffer();
      const factory = (
        typeof rawMod === 'function'
          ? rawMod
          : (rawMod as { default?: (opts?: LibHeifInitOptions) => LibHeifModule }).default
      ) as (opts?: LibHeifInitOptions) => LibHeifModule;

      return await new Promise<LibHeifModule>((resolve, reject) => {
        let settled = false;
        const moduleConfig: LibHeifInitOptions & Partial<LibHeifModule> = {
          wasmBinary,
          onRuntimeInitialized() {
            if (!settled) {
              settled = true;
              resolve(moduleConfig as LibHeifModule);
            }
          },
          onAbort(err) {
            if (!settled) {
              settled = true;
              reject(new Error(`HEIC WASM runtime aborted: ${String(err)}`));
            }
          },
        };
        const mod = factory(moduleConfig);
        if (mod && mod.calledRun && !settled) {
          settled = true;
          resolve(mod);
        }
      });
    })().catch((err) => {
      heifModulePromise = null;
      throw err;
    });
  }
  return heifModulePromise;
}

let activeModule: LibHeifModule | null = null;
let activeFileKey = '';
let activeDecoder: HeifDecoderInstance | null = null;
let activeFrames: HeifImage[] = [];
let activeExif: ExifMetadata | null = null;
let activeIsMisnamed = false;

function releaseActiveSession(): void {
  for (const frame of activeFrames) {
    try {
      frame.free();
    } catch {
      // Ignore already-freed handles
    }
  }
  activeFrames = [];

  if (activeDecoder && activeDecoder.decoder && activeModule?.heif_context_free) {
    try {
      activeModule.heif_context_free(activeDecoder.decoder);
    } catch {
      // Ignore context release error
    }
    activeDecoder.decoder = null;
  }
  activeDecoder = null;
  activeFileKey = '';
  activeExif = null;
  activeIsMisnamed = false;
}

async function decodeFrameToBitmap(
  image: HeifImage
): Promise<{ bitmap: ImageBitmap; width: number; height: number }> {
  const width = image.get_width();
  const height = image.get_height();
  if (!width || !height || width <= 0 || height <= 0) {
    throw new Error('Invalid HEIC image dimensions');
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  const rendered = await new Promise<boolean>((resolve) => {
    image.display({ data: rgba, width, height }, (result) => {
      resolve(Boolean(result));
    });
  });

  if (!rendered) {
    throw new Error('Failed to decode HEIC frame pixels (unsupported profile or corrupted stream)');
  }

  const imgData = new ImageData(rgba, width, height);
  const maxEdge = Math.max(width, height);
  let bitmap: ImageBitmap;
  if (maxEdge > 4096) {
    const ratio = 4096 / maxEdge;
    bitmap = await createImageBitmap(imgData, {
      resizeWidth: Math.max(1, Math.round(width * ratio)),
      resizeHeight: Math.max(1, Math.round(height * ratio)),
      resizeQuality: 'high',
    });
  } else {
    bitmap = await createImageBitmap(imgData);
  }

  return { bitmap, width, height };
}

function buildFrameNote(pageCount: number, isMisnamed: boolean): string | null {
  if (isMisnamed) {
    return pageCount > 1
      ? `HEIC / HEIF container detected (${pageCount} frames) inside misnamed file`
      : 'HEIC / HEIF container detected inside misnamed file';
  }
  if (pageCount > 1) {
    return `Multi-frame HEIC / HEIF container (${pageCount} images — use < / > or [ / ] to switch frames)`;
  }
  return null;
}

let latestOpenReqId = 0;
let latestAnyReqId = 0;
let queueChain: Promise<void> = Promise.resolve();

self.onmessage = (ev: MessageEvent<HeicWorkerRequest>) => {
  const req = ev.data;
  latestAnyReqId = req.reqId;
  if (req.type === 'open') {
    latestOpenReqId = req.reqId;
  }

  queueChain = queueChain
    .then(async () => {
      // Skip stale queued requests when the user rapidly flips through an album
      if (req.type === 'open' && req.reqId !== latestOpenReqId) {
        postWorkerMessage({ type: 'cancelled', reqId: req.reqId });
        return;
      }
      if (req.type === 'page' && req.reqId !== latestAnyReqId) {
        postWorkerMessage({ type: 'cancelled', reqId: req.reqId });
        return;
      }

      if (req.type === 'open') {
        const mod = await getHeifModule(req.wasmUrl);
        if (req.reqId !== latestOpenReqId) {
          postWorkerMessage({ type: 'cancelled', reqId: req.reqId });
          return;
        }

        const buffer = await req.blob.arrayBuffer();
        if (req.reqId !== latestOpenReqId) {
          postWorkerMessage({ type: 'cancelled', reqId: req.reqId });
          return;
        }

        releaseActiveSession();
        activeModule = mod;

        const decoder = new mod.HeifDecoder();
        const rawFrames = decoder.decode(new Uint8Array(buffer));
        if (!rawFrames || rawFrames.length === 0) {
          if (decoder.decoder && mod.heif_context_free) {
            mod.heif_context_free(decoder.decoder);
            decoder.decoder = null;
          }
          throw new Error(`No decodable HEIC / HEIF image frames found in ${req.name}`);
        }

        // Order primary image first while preserving sequence order for bursts / multi-frame HEIF
        const primaryIdx = rawFrames.findIndex((f) => {
          try {
            return f.is_primary();
          } catch {
            return false;
          }
        });
        const orderedFrames =
          primaryIdx > 0
            ? [
                rawFrames[primaryIdx],
                ...rawFrames.slice(0, primaryIdx),
                ...rawFrames.slice(primaryIdx + 1),
              ]
            : rawFrames;

        const ext = (req.name.split('/').pop() ?? '').toLowerCase().split('.').pop() ?? '';
        const isMisnamed = ext !== 'heic' && ext !== 'heif' && ext !== 'hif';

        activeFileKey = req.fileKey;
        activeDecoder = decoder;
        activeFrames = orderedFrames;
        activeExif = parseExifFromBuffer(buffer);
        activeIsMisnamed = isMisnamed;

        const { bitmap, width, height } = await decodeFrameToBitmap(activeFrames[0]);
        if (req.reqId !== latestOpenReqId) {
          bitmap.close();
          postWorkerMessage({ type: 'cancelled', reqId: req.reqId });
          return;
        }

        // If single-frame, free C++ context immediately after producing the ImageBitmap
        const pageCount = activeFrames.length;
        const exif = activeExif;
        const note = buildFrameNote(pageCount, isMisnamed);
        if (pageCount <= 1) {
          releaseActiveSession();
        }

        postWorkerMessage(
          {
            type: 'frame',
            reqId: req.reqId,
            bitmap,
            width,
            height,
            pageIndex: 0,
            pageCount,
            exif,
            note,
          },
          [bitmap]
        );
        return;
      }

      if (req.type === 'page') {
        if (req.fileKey !== activeFileKey || activeFrames.length === 0) {
          throw new Error('HEIC multi-frame session expired — reopen file to switch frames');
        }
        const target = activeFrames[req.pageIndex];
        if (!target) {
          throw new Error(`HEIC frame ${req.pageIndex + 1} is out of range`);
        }
        const { bitmap, width, height } = await decodeFrameToBitmap(target);
        if (req.reqId !== latestAnyReqId) {
          bitmap.close();
          postWorkerMessage({ type: 'cancelled', reqId: req.reqId });
          return;
        }
        postWorkerMessage(
          {
            type: 'frame',
            reqId: req.reqId,
            bitmap,
            width,
            height,
            pageIndex: req.pageIndex,
            pageCount: activeFrames.length,
            exif: activeExif,
            note: buildFrameNote(activeFrames.length, activeIsMisnamed),
          },
          [bitmap]
        );
      }
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : 'Unable to decode HEIC / HEIF image';
      postWorkerMessage({ type: 'error', reqId: req.reqId, message });
    });
};
