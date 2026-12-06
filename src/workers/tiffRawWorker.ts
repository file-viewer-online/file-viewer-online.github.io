(globalThis as unknown as { window?: unknown }).window = globalThis;

import { extractLargestEmbeddedJpeg } from '../utils/rawImageDecoder';

type UtifIfd = Record<string, unknown> & {
  width: number;
  height: number;
  t254?: number[];
  t256?: number[];
  t257?: number[];
};

interface UtifApi {
  decode: (buf: ArrayBuffer) => UtifIfd[];
  decodeImage: (buf: ArrayBuffer, ifd: UtifIfd) => void;
  toRGBA8: (ifd: UtifIfd) => Uint8Array;
}

const postWorkerMessage = (msg: unknown, transfer?: Transferable[]) => {
  (
    self as unknown as {
      postMessage: (message: unknown, transfer?: Transferable[]) => void;
    }
  ).postMessage(msg, transfer);
};

type WorkerRequest =
  | { type: 'open'; blob: Blob; name: string }
  | { type: 'page'; pageIndex: number };

let cachedBuffer: ArrayBuffer | null = null;
let cachedPages: UtifIfd[] = [];
let cachedExt = '';

function readIfdDim(ifd: UtifIfd): { w: number; h: number } {
  const w = Number(ifd.width || ifd.t256?.[0] || 0);
  const h = Number(ifd.height || ifd.t257?.[0] || 0);
  return { w, h };
}

async function decodeIfdToBitmapMessage(
  UTIF: UtifApi,
  buffer: ArrayBuffer,
  ifd: UtifIfd,
  reportedW: number,
  reportedH: number,
  pageIndex: number,
  pageCount: number,
  isPreview: boolean,
  note: string
): Promise<{
  msg: {
    type: 'frame';
    bitmap: ImageBitmap;
    width: number;
    height: number;
    pageIndex: number;
    pageCount: number;
    isPreview: boolean;
    note: string;
  };
  transfer: Transferable[];
}> {
  UTIF.decodeImage(buffer, ifd);
  const w = Number(ifd.width || reportedW || 0);
  const h = Number(ifd.height || reportedH || 0);
  if (!w || !h) {
    throw new Error('Unable to decode image dimensions');
  }

  const rgba = UTIF.toRGBA8(ifd);
  const copy = new Uint8ClampedArray(rgba.byteLength);
  copy.set(rgba);
  const imgData = new ImageData(copy, w, h);

  const maxEdge = Math.max(w, h);
  let bitmap: ImageBitmap;
  if (maxEdge > 4096) {
    const ratio = 4096 / maxEdge;
    bitmap = await createImageBitmap(imgData, {
      resizeWidth: Math.max(1, Math.round(w * ratio)),
      resizeHeight: Math.max(1, Math.round(h * ratio)),
      resizeQuality: 'high',
    });
  } else {
    bitmap = await createImageBitmap(imgData);
  }

  return {
    msg: {
      type: 'frame',
      bitmap,
      width: reportedW || w,
      height: reportedH || h,
      pageIndex,
      pageCount,
      isPreview,
      note,
    },
    transfer: [bitmap],
  };
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  try {
    const utifMod = (await import('utif2')) as unknown as { default?: UtifApi } & Partial<UtifApi>;
    const UTIF = (utifMod.default ?? utifMod) as UtifApi;

    if (req.type === 'open') {
      cachedBuffer = await req.blob.arrayBuffer();
      cachedExt = (req.name.split('/').pop() ?? '').toLowerCase().split('.').pop() ?? '';
      cachedPages = [];

      // Camera RAW fast path: extract embedded full JPEG preview inside worker
      if (cachedExt !== 'tif' && cachedExt !== 'tiff') {
        const jpegSlice = extractLargestEmbeddedJpeg(new Uint8Array(cachedBuffer));
        if (jpegSlice) {
          const copy = new Uint8Array(jpegSlice.byteLength);
          copy.set(jpegSlice);
          const jpegBuffer = copy.buffer;
          postWorkerMessage(
            {
              type: 'jpeg',
              jpegBuffer,
              note: `Embedded JPEG preview extracted from .${cachedExt.toUpperCase()} camera RAW container`,
            },
            [jpegBuffer]
          );
          return;
        }
      }

      const rawIfds = (UTIF.decode(cachedBuffer) ?? []) as UtifIfd[];
      if (rawIfds.length === 0) {
        throw new Error('No image frames found in TIFF/RAW container');
      }

      const sizedIfds = rawIfds.filter((i) => {
        const { w, h } = readIfdDim(i);
        return w > 0 && h > 0;
      });
      const fullRes = sizedIfds.filter((i) => ((i.t254?.[0] ?? 0) & 1) === 0);
      const overviews = sizedIfds.filter((i) => ((i.t254?.[0] ?? 0) & 1) === 1);

      cachedPages = fullRes.length > 0 ? fullRes : sizedIfds.length > 0 ? sizedIfds : [rawIfds[0]];
      const pageCount = cachedPages.length;
      const targetIfd = cachedPages[0];
      const { w: fullW, h: fullH } = readIfdDim(targetIfd);

      // Progressive overview frame for massive pyramidal TIFFs (>16 MP)
      if (fullW * fullH > 16_000_000 && overviews.length > 0) {
        const ov = overviews[overviews.length - 1];
        try {
          const fastFrame = await decodeIfdToBitmapMessage(
            UTIF,
            cachedBuffer,
            ov,
            fullW,
            fullH,
            0,
            pageCount,
            true,
            `Decoding full-resolution TIFF (${fullW} × ${fullH})…`
          );
          postWorkerMessage(fastFrame.msg, fastFrame.transfer);
        } catch {
          // Proceed directly to full-res decode
        }
      }

      const notePrefix =
        cachedExt === 'tif' || cachedExt === 'tiff'
          ? 'TIFF'
          : `TIFF-based .${cachedExt.toUpperCase()}`;

      const res = await decodeIfdToBitmapMessage(
        UTIF,
        cachedBuffer,
        targetIfd,
        fullW,
        fullH,
        0,
        pageCount,
        false,
        `${notePrefix} decoded locally (${fullW || '?'} × ${fullH || '?'})`
      );
      postWorkerMessage(res.msg, res.transfer);
      return;
    }

    if (req.type === 'page') {
      if (!cachedBuffer || cachedPages.length === 0) {
        throw new Error('TIFF buffer not initialized');
      }
      const idx = Math.max(0, Math.min(cachedPages.length - 1, req.pageIndex));
      const targetIfd = cachedPages[idx];
      const { w: fullW, h: fullH } = readIfdDim(targetIfd);
      const res = await decodeIfdToBitmapMessage(
        UTIF,
        cachedBuffer,
        targetIfd,
        fullW,
        fullH,
        idx,
        cachedPages.length,
        false,
        `TIFF page ${idx + 1} / ${cachedPages.length} (${fullW} × ${fullH})`
      );
      postWorkerMessage(res.msg, res.transfer);
    }
  } catch (err) {
    postWorkerMessage({
      type: 'error',
      message: err instanceof Error ? err.message : 'Unable to decode TIFF / RAW image',
    });
  }
};
