import { parseBlendSceneData, type BlendSceneData } from './blendCore';

interface BlendWorkerRequest {
  id: number;
  buffer: ArrayBuffer;
}

interface BlendWorkerResponse {
  id: number;
  data?: BlendSceneData;
  error?: string;
}

function collectTransferables(data: BlendSceneData): Transferable[] {
  const seen = new Set<ArrayBuffer>();
  const add = (buf: ArrayBufferLike | undefined | null) => {
    if (buf instanceof ArrayBuffer && !seen.has(buf)) {
      seen.add(buf);
    }
  };
  for (const m of data.meshes) {
    add(m.positions.buffer);
    add(m.uvs?.buffer);
    add(m.colors?.buffer);
  }
  for (const img of data.packedImages) {
    add(img.bytes.buffer);
  }
  add(data.info.thumbnail?.rgba.buffer);
  return Array.from(seen);
}

self.onmessage = async (event: MessageEvent<BlendWorkerRequest>) => {
  const { id, buffer } = event.data;
  try {
    const data = await parseBlendSceneData(buffer);
    const transfers = collectTransferables(data);
    const msg: BlendWorkerResponse = { id, data };
    self.postMessage(msg, { transfer: transfers });
  } catch (err) {
    const msg: BlendWorkerResponse = {
      id,
      error: err instanceof Error ? err.message : 'Failed to parse .blend file',
    };
    self.postMessage(msg);
  }
};
