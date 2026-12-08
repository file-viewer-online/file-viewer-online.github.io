import type * as ThreeTypes from 'three';
import {
  parseBlendSceneData,
  type BlendMaterialPayload,
  type BlendMeshPayload,
  type BlendObjectTransform,
  type BlendPackedImageData,
  type BlendSceneData,
  type BlendSceneInfo,
} from './blendCore';

export type { BlendSceneInfo } from './blendCore';

export interface ParsedBlendResult {
  group: ThreeTypes.Group;
  info: BlendSceneInfo;
}

const blendSceneDataCache = new WeakMap<ArrayBuffer, Promise<BlendSceneData>>();
let workerReqCounter = 1;

function parseBlendInWorker(
  buffer: ArrayBuffer,
  signal?: AbortSignal
): Promise<BlendSceneData> {
  if (typeof Worker === 'undefined') {
    return parseBlendSceneData(buffer);
  }

  return new Promise<BlendSceneData>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    let worker: Worker;
    try {
      worker = new Worker(new URL('./blendWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      // Fallback to in-thread parsing if worker construction is restricted
      void parseBlendSceneData(buffer).then(resolve, reject);
      return;
    }

    const reqId = workerReqCounter;
    workerReqCounter += 1;
    let settled = false;

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      worker.terminate();
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    worker.onmessage = (event: MessageEvent<{ id: number; data?: BlendSceneData; error?: string }>) => {
      if (settled || event.data.id !== reqId) return;
      settled = true;
      cleanup();
      if (event.data.error || !event.data.data) {
        reject(new Error(event.data.error || 'Failed to parse .blend file'));
      } else {
        resolve(event.data.data);
      }
    };

    worker.onerror = (ev) => {
      if (settled) return;
      settled = true;
      cleanup();
      // Fallback in-thread once if module worker fails to initialize
      if (ev.message && /failed to fetch|import/i.test(ev.message)) {
        void parseBlendSceneData(buffer).then(resolve, reject);
      } else {
        reject(new Error(ev.message || 'Blender parser worker failed'));
      }
    };

    // Clone slice so tab.buffer remains intact for downloads and tab switching
    const copy = buffer.slice(0);
    worker.postMessage({ id: reqId, buffer: copy }, [copy]);
  });
}

function getCachedBlendSceneData(
  buffer: ArrayBuffer,
  signal?: AbortSignal
): Promise<BlendSceneData> {
  const existing = blendSceneDataCache.get(buffer);
  if (existing) return existing;

  const promise = parseBlendInWorker(buffer, signal).catch((err) => {
    // Never retain failed or aborted parses in cache
    if (blendSceneDataCache.get(buffer) === promise) {
      blendSceneDataCache.delete(buffer);
    }
    throw err;
  });

  blendSceneDataCache.set(buffer, promise);
  return promise;
}

async function decodePackedTexture(
  THREE: typeof ThreeTypes,
  packed: BlendPackedImageData,
  isColor: boolean
): Promise<ThreeTypes.Texture | null> {
  if (typeof Blob === 'undefined') return null;
  try {
    const ab = packed.bytes.buffer.slice(
      packed.bytes.byteOffset,
      packed.bytes.byteOffset + packed.bytes.byteLength
    ) as ArrayBuffer;
    const blob = new Blob([ab], { type: packed.mime });

    let source: ImageBitmap | HTMLImageElement | null = null;
    if (typeof createImageBitmap === 'function') {
      source = await createImageBitmap(blob, { imageOrientation: 'flipY' });
    } else if (typeof Image !== 'undefined' && typeof URL !== 'undefined') {
      const url = URL.createObjectURL(blob);
      try {
        source = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = (e) => reject(e);
          img.src = url;
        });
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (!source) return null;

    const tex = new THREE.Texture(source);
    // ImageBitmap already flipped vertically via createImageBitmap({ imageOrientation: 'flipY' })
    tex.flipY = !(typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

function buildLocalMatrixFromTransform(
  THREE: typeof ThreeTypes,
  tr: BlendObjectTransform
): ThreeTypes.Matrix4 {
  const pos = new THREE.Vector3(tr.loc[0], tr.loc[1], tr.loc[2]);
  const scl = new THREE.Vector3(tr.scale[0], tr.scale[1], tr.scale[2]);
  const quat = new THREE.Quaternion();

  if (tr.rotmode === 0 && tr.quat) {
    // ROT_MODE_QUAT: Blender stores [w, x, y, z]
    quat.set(tr.quat[1], tr.quat[2], tr.quat[3], tr.quat[0]).normalize();
  } else if (tr.rotmode === -1 && tr.rotAxis) {
    const v = new THREE.Vector3(tr.rotAxis[0], tr.rotAxis[1], tr.rotAxis[2]);
    if (v.lengthSq() > 1e-8) quat.setFromAxisAngle(v.normalize(), tr.rotAngle);
  } else {
    const orderMap: Record<number, ThreeTypes.EulerOrder> = {
      1: 'ZYX',
      2: 'YZX',
      3: 'ZXY',
      4: 'XZY',
      5: 'YXZ',
      6: 'XYZ',
    };
    const order = orderMap[tr.rotmode] ?? 'ZYX';
    quat.setFromEuler(new THREE.Euler(tr.rot[0], tr.rot[1], tr.rot[2], order));
  }

  return new THREE.Matrix4().compose(pos, quat, scl);
}

export async function parseBlendToThreeGroup(
  THREE: typeof ThreeTypes,
  buffer: ArrayBuffer,
  options?: { signal?: AbortSignal }
): Promise<ParsedBlendResult> {
  const signal = options?.signal;
  const sceneData = await getCachedBlendSceneData(buffer, signal);
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  // Decoded Three.js texture cache keyed by "<imgIdx>:<srgb|lin>"
  const textureCache = new Map<string, ThreeTypes.Texture | null>();
  const getPackedTexture = async (
    imgIdx: number,
    isColor: boolean
  ): Promise<ThreeTypes.Texture | null> => {
    if (imgIdx < 0 || imgIdx >= sceneData.packedImages.length) return null;
    const key = `${imgIdx}:${isColor ? 'srgb' : 'lin'}`;
    if (textureCache.has(key)) return textureCache.get(key) ?? null;

    const tex = await decodePackedTexture(THREE, sceneData.packedImages[imgIdx], isColor);
    textureCache.set(key, tex);
    return tex;
  };

  // Shared neutral clay / white-model materials
  const createClayMaterial = (name: string): ThreeTypes.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({
      name,
      color: 0xd8dee9,
      roughness: 0.62,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });

  const defaultMaterial = createClayMaterial('Clay Default');
  const vertexColorDefaultMaterial = new THREE.MeshStandardMaterial({
    name: 'Vertex Color',
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.52,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });

  // Build Three.js materials with guaranteed clay fallback
  let materialFallbacks = 0;
  const builtMaterials: ThreeTypes.MeshStandardMaterial[] = [];

  const buildMaterial = async (p: BlendMaterialPayload): Promise<ThreeTypes.MeshStandardMaterial> => {
    try {
      const [baseColorTex, roughnessTex, normalTex, emissiveTex] = await Promise.all([
        p.baseColorImageIndex >= 0
          ? getPackedTexture(p.baseColorImageIndex, true)
          : Promise.resolve(null),
        p.roughnessImageIndex >= 0
          ? getPackedTexture(p.roughnessImageIndex, false)
          : Promise.resolve(null),
        p.normalImageIndex >= 0
          ? getPackedTexture(p.normalImageIndex, false)
          : Promise.resolve(null),
        p.emissiveImageIndex >= 0
          ? getPackedTexture(p.emissiveImageIndex, true)
          : Promise.resolve(null),
      ]);

      const expectedBaseTex = p.baseColorImageIndex !== -1;
      const missingBaseTex = expectedBaseTex && !baseColorTex;
      const fallbackToClay =
        missingBaseTex || (p.needsClayFallback && !baseColorTex && !p.usesVertexColor);

      if (fallbackToClay) {
        materialFallbacks += 1;
        const clay = createClayMaterial(p.name);
        if (p.alpha < 0.99) {
          clay.transparent = true;
          clay.opacity = p.alpha;
          clay.depthWrite = p.alpha > 0.5;
        }
        return clay;
      }

      const color =
        baseColorTex || p.usesVertexColor
          ? new THREE.Color(0xffffff)
          : new THREE.Color().setRGB(p.r, p.g, p.b, THREE.LinearSRGBColorSpace);

      const mat = new THREE.MeshStandardMaterial({
        name: p.name,
        color,
        roughness: roughnessTex ? 1.0 : p.roughness,
        metalness: p.metallic,
        side: THREE.DoubleSide,
      });

      if (baseColorTex) {
        mat.map = baseColorTex;
        if (p.useBaseColorAlpha) {
          mat.transparent = true;
          mat.alphaTest = 0.02;
        }
      }
      if (p.usesVertexColor && !baseColorTex) {
        mat.vertexColors = true;
        mat.userData.usesVertexColor = true;
      }
      if (roughnessTex) mat.roughnessMap = roughnessTex;
      if (normalTex) mat.normalMap = normalTex;
      if (emissiveTex) {
        mat.emissiveMap = emissiveTex;
        mat.emissive = new THREE.Color(0xffffff);
        mat.emissiveIntensity = Math.max(p.emissiveIntensity, 1.0);
      } else if (
        p.emissiveIntensity > 0 &&
        (p.emissiveR > 0.001 || p.emissiveG > 0.001 || p.emissiveB > 0.001)
      ) {
        mat.emissive = new THREE.Color().setRGB(
          p.emissiveR,
          p.emissiveG,
          p.emissiveB,
          THREE.LinearSRGBColorSpace
        );
        mat.emissiveIntensity = p.emissiveIntensity;
      }
      if (p.alpha < 0.99) {
        mat.transparent = true;
        mat.opacity = p.alpha;
        mat.depthWrite = p.alpha > 0.5;
      }
      return mat;
    } catch {
      materialFallbacks += 1;
      return createClayMaterial(p.name || 'Clay Fallback');
    }
  };

  for (const matPayload of sceneData.materials) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    builtMaterials.push(await buildMaterial(matPayload));
  }

  // Resolve object world matrices
  const worldMatCache = new Map<number, ThreeTypes.Matrix4>();
  const resolvingSet = new Set<number>();
  const getWorldMatrix = (idx: number): ThreeTypes.Matrix4 => {
    if (idx < 0 || idx >= sceneData.transforms.length) return new THREE.Matrix4();
    const cached = worldMatCache.get(idx);
    if (cached) return cached;
    if (resolvingSet.has(idx)) return new THREE.Matrix4();
    resolvingSet.add(idx);

    const tr = sceneData.transforms[idx];
    let world = new THREE.Matrix4();
    if (tr.obmat) {
      world.fromArray(tr.obmat);
    } else {
      const local = buildLocalMatrixFromTransform(THREE, tr);
      if (tr.parentIndex >= 0) {
        const parentWorld = getWorldMatrix(tr.parentIndex);
        const parentInv = new THREE.Matrix4();
        if (tr.parentinv) parentInv.fromArray(tr.parentinv);
        world = parentWorld.clone().multiply(parentInv).multiply(local);
      } else {
        world = local;
      }
    }

    resolvingSet.delete(idx);
    worldMatCache.set(idx, world);
    return world;
  };

  const buildGeometryFromMesh = (meshData: BlendMeshPayload): ThreeTypes.BufferGeometry => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
    if (meshData.uvs) {
      geom.setAttribute('uv', new THREE.BufferAttribute(meshData.uvs, 2));
    }
    if (meshData.colors) {
      geom.setAttribute('color', new THREE.BufferAttribute(meshData.colors, 3));
    }
    geom.computeVertexNormals();
    return geom;
  };

  const adaptMatForMesh = (
    mat: ThreeTypes.MeshStandardMaterial,
    hasColors: boolean
  ): ThreeTypes.MeshStandardMaterial =>
    mat.userData?.usesVertexColor && !hasColors ? defaultMaterial : mat;

  const rootGroup = new THREE.Group();
  rootGroup.name = 'Blender Scene';

  for (const obj of sceneData.objects) {
    const meshData = sceneData.meshes[obj.meshIndex];
    if (!meshData) continue;

    const hasVertexColors = meshData.colors !== null;
    const fallbackMat = hasVertexColors ? vertexColorDefaultMaterial : defaultMaterial;
    const resolvedMats = obj.materialIndices.map((mIdx) =>
      adaptMatForMesh(mIdx >= 0 ? (builtMaterials[mIdx] ?? fallbackMat) : fallbackMat, hasVertexColors)
    );

    const geom = buildGeometryFromMesh(meshData);

    let meshMat: ThreeTypes.Material | ThreeTypes.Material[];
    if (meshData.matGroups.length <= 1) {
      const idx = meshData.matGroups[0]?.matIndex ?? 0;
      meshMat = resolvedMats[idx] ?? resolvedMats[0] ?? fallbackMat;
    } else {
      const usedMats: ThreeTypes.MeshStandardMaterial[] = [];
      const matSlotRemap = new Map<number, number>();
      for (const grp of meshData.matGroups) {
        let localIdx = matSlotRemap.get(grp.matIndex);
        if (localIdx === undefined) {
          localIdx = usedMats.length;
          matSlotRemap.set(grp.matIndex, localIdx);
          usedMats.push(resolvedMats[grp.matIndex] ?? fallbackMat);
        }
        geom.addGroup(grp.start, grp.count, localIdx);
      }
      meshMat = usedMats;
    }

    const mesh = new THREE.Mesh(geom, meshMat);
    mesh.name = obj.name;
    if (obj.transformIndex >= 0) {
      mesh.applyMatrix4(getWorldMatrix(obj.transformIndex));
    }
    rootGroup.add(mesh);
  }

  return {
    group: rootGroup,
    info: {
      ...sceneData.info,
      materialFallbacks,
    },
  };
}
