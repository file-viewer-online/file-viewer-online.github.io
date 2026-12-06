import type * as ThreeTypes from 'three';

export interface Parsed3mfResult {
  group: ThreeTypes.Group;
  unit: string;
  title?: string;
  application?: string;
  partCount: number;
}

interface ColorEntry {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface RawTri {
  v1: number;
  v2: number;
  v3: number;
  pid?: string;
  p1?: number;
  p2?: number;
  p3?: number;
}

interface RawComponent {
  objectId: string;
  path?: string;
  transform?: ThreeTypes.Matrix4;
}

interface RawBuildItem {
  objectId: string;
  path?: string;
  transform?: ThreeTypes.Matrix4;
}

interface RawModelObject {
  id: string;
  name?: string;
  pid?: string;
  pindex?: number;
  vertices?: Float32Array;
  indices?: Uint32Array;
  tris?: RawTri[];
  components?: RawComponent[];
}

interface ParsedModelFile {
  path: string;
  unit: string;
  title?: string;
  application?: string;
  colorGroups: Map<string, ColorEntry[]>;
  objects: Map<string, RawModelObject>;
  buildItems: RawBuildItem[];
}

function normalizeArchivePath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '');
}

function dirnameArchive(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

function joinArchivePath(baseModelPath: string, target: string): string {
  const cleaned = target.replace(/\\/g, '/').trim();
  if (!cleaned) return baseModelPath;
  if (cleaned.startsWith('/')) {
    return normalizeArchivePath(cleaned);
  }
  const baseDir = dirnameArchive(baseModelPath);
  const parts = (baseDir ? `${baseDir}/${cleaned}` : cleaned).split('/');
  const out: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

function getAttrLocal(el: Element, names: string[]): string | undefined {
  for (const name of names) {
    const val = el.getAttribute(name);
    if (val !== null) return val;
  }
  const targetLocals = new Set(names.map((n) => (n.includes(':') ? n.split(':').pop()! : n)));
  const attrs = el.attributes;
  if (attrs) {
    for (let i = 0; i < attrs.length; i += 1) {
      const a = attrs[i];
      const local = a.localName || (a.name.includes(':') ? a.name.split(':').pop()! : a.name);
      if (targetLocals.has(local)) {
        return a.value;
      }
    }
  }
  return undefined;
}

function parseHexColor(THREE: typeof ThreeTypes, raw: string | undefined): ColorEntry | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s.startsWith('#') || (s.length !== 7 && s.length !== 9)) return null;
  const hex6 = s.slice(0, 7);
  const alpha = s.length === 9 ? parseInt(s.slice(7, 9), 16) / 255 : 1;
  const c = new THREE.Color();
  c.setStyle(hex6, THREE.SRGBColorSpace);
  return {
    r: c.r,
    g: c.g,
    b: c.b,
    a: Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1,
  };
}

export function parse3mfTransform(
  THREE: typeof ThreeTypes,
  raw: string | undefined
): ThreeTypes.Matrix4 | undefined {
  if (!raw) return undefined;
  const nums = raw.trim().split(/\s+/).map(Number);
  if (nums.length !== 12 || nums.some((n) => !Number.isFinite(n))) return undefined;
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22, m30, m31, m32] = nums;
  const mat = new THREE.Matrix4();
  mat.set(
    m00, m10, m20, m30,
    m01, m11, m21, m31,
    m02, m12, m22, m32,
    0, 0, 0, 1
  );
  return mat;
}

function findDirectChild(el: Element, localName: string): Element | undefined {
  return Array.from(el.children).find((c) => c.localName === localName);
}

function filterDirectChildren(el: Element, localName: string): Element[] {
  return Array.from(el.children).filter((c) => c.localName === localName);
}

function parseModelXml(
  THREE: typeof ThreeTypes,
  modelPath: string,
  xmlText: string
): ParsedModelFile | null {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const root = doc.documentElement;
  if (!root || root.localName.toLowerCase() !== 'model') {
    return null;
  }

  const unit = (root.getAttribute('unit') || 'millimeter').toLowerCase();
  let title: string | undefined;
  let application: string | undefined;

  for (const metaEl of filterDirectChildren(root, 'metadata')) {
    const key = (metaEl.getAttribute('name') || '').trim().toLowerCase();
    const val = (metaEl.textContent || '').trim();
    if (!val) continue;
    if (key === 'title' && !title) title = val;
    else if (key === 'application' && !application) application = val;
  }

  const colorGroups = new Map<string, ColorEntry[]>();
  const objects = new Map<string, RawModelObject>();

  const resourcesEl = findDirectChild(root, 'resources');
  if (resourcesEl) {
    for (const resChild of Array.from(resourcesEl.children)) {
      const tag = resChild.localName;
      if (tag === 'basematerials') {
        const gid = resChild.getAttribute('id');
        if (!gid) continue;
        const list: ColorEntry[] = [];
        for (const baseEl of filterDirectChildren(resChild, 'base')) {
          const parsed = parseHexColor(THREE, baseEl.getAttribute('displaycolor') ?? undefined);
          list.push(parsed ?? { r: 0.55, g: 0.65, b: 0.8, a: 1 });
        }
        colorGroups.set(gid, list);
      } else if (tag === 'colorgroup') {
        const gid = resChild.getAttribute('id');
        if (!gid) continue;
        const list: ColorEntry[] = [];
        for (const colorEl of filterDirectChildren(resChild, 'color')) {
          const parsed = parseHexColor(THREE, colorEl.getAttribute('color') ?? undefined);
          list.push(parsed ?? { r: 0.55, g: 0.65, b: 0.8, a: 1 });
        }
        colorGroups.set(gid, list);
      } else if (tag === 'object') {
        const id = resChild.getAttribute('id');
        if (!id) continue;
        const name = resChild.getAttribute('name') ?? undefined;
        const pid = resChild.getAttribute('pid') ?? undefined;
        const pindexAttr = resChild.getAttribute('pindex');
        const pindex = pindexAttr !== null ? Number(pindexAttr) : undefined;

        const rawObj: RawModelObject = {
          id,
          name,
          pid,
          pindex: Number.isFinite(pindex) ? pindex : undefined,
        };

        const meshEl = findDirectChild(resChild, 'mesh');
        if (meshEl) {
          const vertsEl = findDirectChild(meshEl, 'vertices');
          const trisEl = findDirectChild(meshEl, 'triangles');

          const vertexEls = vertsEl ? filterDirectChildren(vertsEl, 'vertex') : [];
          const triEls = trisEl ? filterDirectChildren(trisEl, 'triangle') : [];

          const vertices = new Float32Array(vertexEls.length * 3);
          for (let i = 0; i < vertexEls.length; i += 1) {
            const v = vertexEls[i];
            vertices[i * 3] = Number(v.getAttribute('x')) || 0;
            vertices[i * 3 + 1] = Number(v.getAttribute('y')) || 0;
            vertices[i * 3 + 2] = Number(v.getAttribute('z')) || 0;
          }

          const tris: RawTri[] = [];
          const indices = new Uint32Array(triEls.length * 3);
          const maxVertIdx = Math.max(0, vertexEls.length - 1);

          for (let i = 0; i < triEls.length; i += 1) {
            const t = triEls[i];
            const v1 = Math.min(maxVertIdx, Math.max(0, Number(t.getAttribute('v1')) || 0));
            const v2 = Math.min(maxVertIdx, Math.max(0, Number(t.getAttribute('v2')) || 0));
            const v3 = Math.min(maxVertIdx, Math.max(0, Number(t.getAttribute('v3')) || 0));
            indices[i * 3] = v1;
            indices[i * 3 + 1] = v2;
            indices[i * 3 + 2] = v3;

            const tPid = t.getAttribute('pid') ?? undefined;
            const p1Attr = t.getAttribute('p1');
            const p2Attr = t.getAttribute('p2');
            const p3Attr = t.getAttribute('p3');
            tris.push({
              v1,
              v2,
              v3,
              pid: tPid,
              p1: p1Attr !== null ? Number(p1Attr) : undefined,
              p2: p2Attr !== null ? Number(p2Attr) : undefined,
              p3: p3Attr !== null ? Number(p3Attr) : undefined,
            });
          }

          rawObj.vertices = vertices;
          rawObj.indices = indices;
          rawObj.tris = tris;
        }

        const compsEl = findDirectChild(resChild, 'components');
        if (compsEl) {
          const components: RawComponent[] = [];
          for (const cEl of filterDirectChildren(compsEl, 'component')) {
            const objectId = cEl.getAttribute('objectid');
            if (!objectId) continue;
            const pathAttr = getAttrLocal(cEl, ['p:path', 'path']);
            components.push({
              objectId,
              path: pathAttr ? joinArchivePath(modelPath, pathAttr) : undefined,
              transform: parse3mfTransform(THREE, cEl.getAttribute('transform') ?? undefined),
            });
          }
          rawObj.components = components;
        }

        objects.set(id, rawObj);
      }
    }
  }

  const buildItems: RawBuildItem[] = [];
  const buildEl = findDirectChild(root, 'build');
  if (buildEl) {
    for (const itemEl of filterDirectChildren(buildEl, 'item')) {
      const objectId = itemEl.getAttribute('objectid');
      if (!objectId) continue;
      const pathAttr = getAttrLocal(itemEl, ['p:path', 'path']);
      buildItems.push({
        objectId,
        path: pathAttr ? joinArchivePath(modelPath, pathAttr) : undefined,
        transform: parse3mfTransform(THREE, itemEl.getAttribute('transform') ?? undefined),
      });
    }
  }

  return {
    path: modelPath,
    unit,
    title,
    application,
    colorGroups,
    objects,
    buildItems,
  };
}

function buildMeshThreeObject(
  THREE: typeof ThreeTypes,
  rawObj: RawModelObject,
  modelFile: ParsedModelFile,
  fallbackLabel: string
): ThreeTypes.Mesh | null {
  const { vertices, indices, tris } = rawObj;
  if (!vertices || !tris || !indices || vertices.length === 0 || tris.length === 0) {
    return null;
  }

  const resolveColor = (pid: string | undefined, pIdx: number | undefined): ColorEntry | null => {
    if (!pid || pIdx === undefined || !Number.isFinite(pIdx)) return null;
    const grp = modelFile.colorGroups.get(pid);
    if (!grp) return null;
    return grp[pIdx] ?? null;
  };

  const defaultObjColor = resolveColor(rawObj.pid, rawObj.pindex);
  let hasAnyPerTriColor = false;
  let uniformColor: ColorEntry | null = defaultObjColor;
  let colorsDiffer = false;

  for (let i = 0; i < tris.length; i += 1) {
    const t = tris[i];
    const pid = t.pid ?? rawObj.pid;
    const p1 = t.p1 ?? rawObj.pindex;
    const p2 = t.p2 ?? p1;
    const p3 = t.p3 ?? p1;
    const c1 = resolveColor(pid, p1);
    const c2 = resolveColor(pid, p2);
    const c3 = resolveColor(pid, p3);
    if (c1 || c2 || c3) {
      hasAnyPerTriColor = true;
      const ref = uniformColor ?? c1;
      if (
        !ref ||
        (c1 && (c1.r !== ref.r || c1.g !== ref.g || c1.b !== ref.b || c1.a !== ref.a)) ||
        (c2 && (c2.r !== ref.r || c2.g !== ref.g || c2.b !== ref.b || c2.a !== ref.a)) ||
        (c3 && (c3.r !== ref.r || c3.g !== ref.g || c3.b !== ref.b || c3.a !== ref.a))
      ) {
        colorsDiffer = true;
        break;
      }
      uniformColor = ref;
    } else if (uniformColor) {
      colorsDiffer = true;
      break;
    }
  }

  let geometry: ThreeTypes.BufferGeometry;
  let material: ThreeTypes.MeshStandardMaterial;

  if (hasAnyPerTriColor && colorsDiffer) {
    geometry = new THREE.BufferGeometry();
    const posArr = new Float32Array(tris.length * 9);
    const colArr = new Float32Array(tris.length * 9);
    const fallbackC: ColorEntry = defaultObjColor ?? { r: 0.45, g: 0.58, b: 0.78, a: 1 };

    for (let i = 0; i < tris.length; i += 1) {
      const t = tris[i];
      const basePos = i * 9;
      posArr[basePos] = vertices[t.v1 * 3];
      posArr[basePos + 1] = vertices[t.v1 * 3 + 1];
      posArr[basePos + 2] = vertices[t.v1 * 3 + 2];
      posArr[basePos + 3] = vertices[t.v2 * 3];
      posArr[basePos + 4] = vertices[t.v2 * 3 + 1];
      posArr[basePos + 5] = vertices[t.v2 * 3 + 2];
      posArr[basePos + 6] = vertices[t.v3 * 3];
      posArr[basePos + 7] = vertices[t.v3 * 3 + 1];
      posArr[basePos + 8] = vertices[t.v3 * 3 + 2];

      const pid = t.pid ?? rawObj.pid;
      const p1 = t.p1 ?? rawObj.pindex;
      const c1 = resolveColor(pid, p1) ?? fallbackC;
      const c2 = resolveColor(pid, t.p2 ?? p1) ?? c1;
      const c3 = resolveColor(pid, t.p3 ?? p1) ?? c1;

      colArr[basePos] = c1.r;
      colArr[basePos + 1] = c1.g;
      colArr[basePos + 2] = c1.b;
      colArr[basePos + 3] = c2.r;
      colArr[basePos + 4] = c2.g;
      colArr[basePos + 5] = c2.b;
      colArr[basePos + 6] = c3.r;
      colArr[basePos + 7] = c3.g;
      colArr[basePos + 8] = c3.b;
    }

    geometry.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.48,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
  } else {
    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    const singleColor = uniformColor ?? defaultObjColor;
    const threeColor = singleColor
      ? new THREE.Color(singleColor.r, singleColor.g, singleColor.b)
      : new THREE.Color(0x7ea6d8);
    const hasOpacity = singleColor && singleColor.a < 0.99;
    material = new THREE.MeshStandardMaterial({
      color: threeColor,
      opacity: singleColor?.a ?? 1,
      transparent: Boolean(hasOpacity),
      roughness: 0.48,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
  }

  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = rawObj.name?.trim() || fallbackLabel;
  return mesh;
}

export async function parse3mfToThreeGroup(
  THREE: typeof ThreeTypes,
  buffer: ArrayBuffer
): Promise<Parsed3mfResult> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);

  const lowerToKey = new Map<string, string>();
  const modelKeys: string[] = [];
  let relsKey: string | undefined;

  zip.forEach((relPath, file) => {
    if (file.dir || relPath.startsWith('__MACOSX/')) return;
    const norm = normalizeArchivePath(relPath);
    const lower = norm.toLowerCase();
    lowerToKey.set(lower, relPath);
    if (lower === '_rels/.rels') {
      relsKey = relPath;
    } else if (lower.endsWith('.model')) {
      modelKeys.push(relPath);
    }
  });

  // Resolve root .model path from _rels/.rels if present
  let rootModelLower = '';
  if (relsKey) {
    const relsXml = await zip.file(relsKey)!.async('string');
    const relsDoc = new DOMParser().parseFromString(relsXml, 'application/xml');
    const relEls = Array.from(relsDoc.getElementsByTagName('Relationship'));
    for (const rel of relEls) {
      const target = rel.getAttribute('Target');
      const type = rel.getAttribute('Type') || '';
      if (target && (target.toLowerCase().endsWith('.model') || type.toLowerCase().includes('3dmodel'))) {
        rootModelLower = normalizeArchivePath(target).toLowerCase();
        break;
      }
    }
  }

  if (!rootModelLower || !lowerToKey.has(rootModelLower)) {
    const sorted = [...modelKeys].sort((a, b) => {
      const al = a.toLowerCase();
      const bl = b.toLowerCase();
      if (al.endsWith('3dmodel.model') && !bl.endsWith('3dmodel.model')) return -1;
      if (!al.endsWith('3dmodel.model') && bl.endsWith('3dmodel.model')) return 1;
      return a.split('/').length - b.split('/').length;
    });
    if (sorted[0]) {
      rootModelLower = normalizeArchivePath(sorted[0]).toLowerCase();
    }
  }

  // Parse all .model documents in parallel
  const parsedModels = new Map<string, ParsedModelFile>();
  await Promise.all(
    modelKeys.map(async (key) => {
      const normLower = normalizeArchivePath(key).toLowerCase();
      const xmlText = await zip.file(key)!.async('string');
      const parsed = parseModelXml(THREE, normalizeArchivePath(key), xmlText);
      if (parsed) {
        parsedModels.set(normLower, parsed);
      }
    })
  );

  const rootModel = parsedModels.get(rootModelLower) ?? Array.from(parsedModels.values())[0];
  if (!rootModel) {
    throw new Error('Could not locate a valid 3D .model document inside this .3mf archive.');
  }

  const prototypeCache = new Map<string, ThreeTypes.Object3D>();
  let fallbackCounter = 1;

  const resolvePrototype = (
    modelLower: string,
    objectId: string,
    stack: Set<string>
  ): ThreeTypes.Object3D | null => {
    const cacheKey = `${modelLower}#${objectId}`;
    if (prototypeCache.has(cacheKey)) {
      return prototypeCache.get(cacheKey)!;
    }
    if (stack.has(cacheKey)) {
      return null;
    }

    const model = parsedModels.get(modelLower);
    const rawObj = model?.objects.get(objectId);
    if (!model || !rawObj) {
      return null;
    }

    stack.add(cacheKey);
    let node: ThreeTypes.Object3D | null = null;

    if (rawObj.vertices && rawObj.tris && rawObj.tris.length > 0) {
      const baseLabel =
        model.path.split('/').pop()?.replace(/\.model$/i, '') || `Part ${fallbackCounter}`;
      node = buildMeshThreeObject(THREE, rawObj, model, `${baseLabel} #${rawObj.id}`);
      fallbackCounter += 1;
    } else if (rawObj.components && rawObj.components.length > 0) {
      const grp = new THREE.Group();
      grp.name = rawObj.name?.trim() || `Assembly ${rawObj.id}`;
      for (const comp of rawObj.components) {
        const targetLower = comp.path ? comp.path.toLowerCase() : modelLower;
        const childProto = resolvePrototype(targetLower, comp.objectId, stack);
        if (!childProto) continue;
        const instance = childProto.clone();
        if (comp.transform) {
          instance.applyMatrix4(comp.transform);
        }
        grp.add(instance);
      }
      if (grp.children.length > 0) {
        node = grp;
      }
    }

    stack.delete(cacheKey);
    if (node) {
      prototypeCache.set(cacheKey, node);
    }
    return node;
  };

  const rootGroup = new THREE.Group();
  rootGroup.name = rootModel.title || '3MF Scene';

  const appendBuildItemsFrom = (model: ParsedModelFile) => {
    const modelLower = model.path.toLowerCase();
    for (const item of model.buildItems) {
      const targetLower = item.path ? item.path.toLowerCase() : modelLower;
      const proto = resolvePrototype(targetLower, item.objectId, new Set());
      if (!proto) continue;
      const instance = proto.clone();
      if (item.transform) {
        instance.applyMatrix4(item.transform);
      }
      rootGroup.add(instance);
    }
  };

  appendBuildItemsFrom(rootModel);

  const countMeshes = (obj: ThreeTypes.Object3D): number => {
    let count = 0;
    obj.traverse((c) => {
      if ((c as ThreeTypes.Mesh).isMesh) count += 1;
    });
    return count;
  };

  // Fallback 1: check build items in other .model files
  if (countMeshes(rootGroup) === 0) {
    for (const m of parsedModels.values()) {
      if (m === rootModel) continue;
      appendBuildItemsFrom(m);
    }
  }

  // Fallback 2: instantiate every unreferenced mesh object directly
  if (countMeshes(rootGroup) === 0) {
    for (const [mLower, m] of parsedModels.entries()) {
      for (const [objId, rawObj] of m.objects.entries()) {
        if (!rawObj.vertices || !rawObj.tris || rawObj.tris.length === 0) continue;
        const proto = resolvePrototype(mLower, objId, new Set());
        if (proto) rootGroup.add(proto.clone());
      }
    }
  }

  let partCount = countMeshes(rootGroup);

  // Fallback 3: delegate to Three.js ThreeMFLoader (covers beam-lattice / UV textures)
  if (partCount === 0) {
    try {
      const { ThreeMFLoader } = await import('three/examples/jsm/loaders/3MFLoader.js');
      const fallbackGroup = new ThreeMFLoader().parse(buffer);
      if (fallbackGroup && countMeshes(fallbackGroup) > 0) {
        partCount = countMeshes(fallbackGroup);
        return {
          group: fallbackGroup,
          unit: rootModel.unit,
          title: rootModel.title,
          application: rootModel.application,
          partCount,
        };
      }
    } catch {
      // Throw clean domain error below
    }
  }

  if (partCount === 0) {
    throw new Error('This 3MF archive contains no renderable triangle meshes.');
  }

  return {
    group: rootGroup,
    unit: rootModel.unit,
    title: rootModel.title,
    application: rootModel.application,
    partCount,
  };
}
