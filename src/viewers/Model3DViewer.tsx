import '../styles/viewer-chrome.css';
import '../styles/media.css';
import {
  Axis3d,
  Box,
  Camera,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Grid,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Scissors,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type * as ThreeTypes from 'three';
import { useWorkspaceSidebarSlot } from '../components/WorkspaceSidebarContext';
import type { ViewerProps } from '../types';
import { getTabArrayBuffer, getTabBlob } from '../types';
import type { BlendSceneInfo } from '../utils/blendParser';
import { downloadBlob, stripExtension } from '../utils/clipboard';
import { getMimeType } from '../utils/fileDetect';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { parse3mfToThreeGroup } from '../utils/threemfParser';

type StageBg = 'studio' | 'light' | 'dark';
type ShadingMode = 'lit' | 'clay' | 'normals';
type ViewPreset = 'iso' | 'front' | 'top' | 'right' | 'left' | 'back';

interface ModelStats {
  vertices: number;
  triangles: number;
  segments: number;
  dims: [number, number, number];
  unitSuffix: string;
}

interface PartItem {
  id: string;
  name: string;
  count: number;
  unit: 't' | 's' | 'p';
}

interface BlendBannerState {
  info: BlendSceneInfo;
  thumbUrl: string | null;
}

function rgbaThumbnailToDataUrl(
  thumb: { width: number; height: number; rgba: Uint8ClampedArray } | null
): string | null {
  if (!thumb) return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = thumb.width;
    canvas.height = thumb.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const imgData = ctx.createImageData(thumb.width, thumb.height);
    imgData.data.set(thumb.rgba);
    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

// 1x1 opaque white PNG used when standalone .dae/.3ds files reference missing sibling textures
const FALLBACK_TEXTURE_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

function createOfflineLoadingManager(THREE: typeof ThreeTypes): ThreeTypes.LoadingManager {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (/^(?:blob:|data:|https?:)/i.test(url)) return url;
    return FALLBACK_TEXTURE_URI;
  });
  return manager;
}

function unitShortLabel(unit: string): string {
  switch (unit.toLowerCase()) {
    case 'millimeter':
      return 'mm';
    case 'centimeter':
      return 'cm';
    case 'meter':
      return 'm';
    case 'inch':
      return 'in';
    case 'foot':
      return 'ft';
    case 'micron':
      return 'um';
    default:
      return '';
  }
}

export default function Model3DViewer({ tab, onNotify }: ViewerProps) {
  const ext = (tab.name.split('/').pop() ?? '').toLowerCase().split('.').pop() ?? '';
  const defaultUpAxis: 'z' | 'y' =
    ext === '3mf' ||
    ext === 'stl' ||
    ext === '3ds' ||
    ext === 'gcode' ||
    ext === 'gco' ||
    ext === 'blend' ||
    ext === 'blend1' ||
    ext === 'blend2'
      ? 'z'
      : 'y';

  const canvasHostRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<ModelStats | null>(null);
  const [blendBanner, setBlendBanner] = useState<BlendBannerState | null>(null);
  const [parts, setParts] = useState<PartItem[]>([]);
  const [hiddenPartIds, setHiddenPartIds] = useState<Set<string>>(() => new Set());
  const [soloPartId, setSoloPartId] = useState<string | null>(null);
  const [showParts, setShowParts] = useState(false);

  const slot = useWorkspaceSidebarSlot({
    label: 'Parts',
    count: parts.length,
    available: parts.length > 0,
    localOpen: showParts,
    setLocalOpen: setShowParts,
  });

  const [upAxis, setUpAxis] = useState<'z' | 'y'>(defaultUpAxis);
  const [shading, setShading] = useState<ShadingMode>('lit');
  const [wireframe, setWireframe] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [showBounds, setShowBounds] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [stageBg, setStageBg] = useState<StageBg>('studio');

  const [sliceEnabled, setSliceEnabled] = useState(false);
  const [slicePct, setSlicePct] = useState(65);

  const [animClips, setAnimClips] = useState<string[]>([]);
  const [activeAnimIdx, setActiveAnimIdx] = useState(0);
  const [animPlaying, setAnimPlaying] = useState(true);

  const controlsRef = useRef<{
    setView: (preset: ViewPreset) => void;
    focusVisible: (animate?: boolean) => void;
    setUpAxis: (axis: 'z' | 'y') => void;
    setShading: (mode: ShadingMode) => void;
    setWireframe: (v: boolean) => void;
    setGrid: (v: boolean) => void;
    setBounds: (v: boolean) => void;
    setAutoRotate: (v: boolean) => void;
    setBg: (b: StageBg) => void;
    setClip: (enabled: boolean, pct: number) => void;
    setPartVisibility: (hidden: Set<string>, solo: string | null) => void;
    setAnimation: (idx: number, playing: boolean) => void;
    snapshotPng: () => Promise<Blob | null>;
  } | null>(null);

  useEffect(() => {
    setUpAxis(defaultUpAxis);
    setHiddenPartIds(new Set());
    setSoloPartId(null);
    setSliceEnabled(false);
    setSlicePct(65);
    setShading('lit');
    setWireframe(false);
    setShowBounds(false);
    setAutoRotate(false);
  }, [tab.id, defaultUpAxis]);

  useEffect(() => {
    controlsRef.current?.setUpAxis(upAxis);
  }, [upAxis]);

  useEffect(() => {
    controlsRef.current?.setShading(shading);
  }, [shading]);

  useEffect(() => {
    controlsRef.current?.setWireframe(wireframe);
  }, [wireframe]);

  useEffect(() => {
    controlsRef.current?.setGrid(showGrid);
  }, [showGrid]);

  useEffect(() => {
    controlsRef.current?.setBounds(showBounds);
  }, [showBounds]);

  useEffect(() => {
    controlsRef.current?.setAutoRotate(autoRotate);
  }, [autoRotate]);

  useEffect(() => {
    controlsRef.current?.setBg(stageBg);
  }, [stageBg]);

  useEffect(() => {
    controlsRef.current?.setClip(sliceEnabled, slicePct);
  }, [sliceEnabled, slicePct]);

  useEffect(() => {
    controlsRef.current?.setPartVisibility(hiddenPartIds, soloPartId);
  }, [hiddenPartIds, soloPartId]);

  useEffect(() => {
    controlsRef.current?.setAnimation(activeAnimIdx, animPlaying);
  }, [activeAnimIdx, animPlaying]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '1') controlsRef.current?.setView('iso');
      else if (e.key === '2') controlsRef.current?.setView('front');
      else if (e.key === '3') controlsRef.current?.setView('top');
      else if (e.key === '4') controlsRef.current?.setView('right');
      else if (e.key === '5') controlsRef.current?.setView('left');
      else if (e.key === '6') controlsRef.current?.setView('back');
      else if ((e.key === 'f' || e.key === 'F') && !e.shiftKey) {
        e.preventDefault();
        controlsRef.current?.focusVisible(true);
      } else if (e.key === 'r' || e.key === 'R') controlsRef.current?.setView('iso');
      else if (e.key === ' ') {
        e.preventDefault();
        setAutoRotate((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    let cancelled = false;
    let rafId = 0;
    let resizeObs: ResizeObserver | null = null;
    let cleanupScene: (() => void) | null = null;
    const abortCtrl = new AbortController();

    setLoading(true);
    setError(null);
    setStats(null);
    setBlendBanner(null);
    setParts([]);
    setAnimClips([]);
    setShowParts(false);

    (async () => {
      // Yield one paint frame so switching tabs updates the active tab & spinner immediately
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });
      if (cancelled) return;

      const [THREE, { OrbitControls }, buffer] = await Promise.all([
        import('three'),
        import('three/examples/jsm/controls/OrbitControls.js'),
        getTabArrayBuffer(tab),
      ]);

      if (cancelled) return;

      let rootObj: ThreeTypes.Object3D;
      let unitSuffix = '';
      let loadedAnimations: ThreeTypes.AnimationClip[] = [];

      if (ext === '3mf') {
        const res3mf = await parse3mfToThreeGroup(THREE, buffer);
        rootObj = res3mf.group;
        unitSuffix = unitShortLabel(res3mf.unit);
      } else if (ext === 'stl') {
        const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
        const geom = new STLLoader().parse(buffer);
        if (!geom.attributes.normal) geom.computeVertexNormals();
        const hasColors = Boolean(geom.attributes.color);
        const mat = new THREE.MeshStandardMaterial({
          color: hasColors ? 0xffffff : 0x7ea6d8,
          vertexColors: hasColors,
          roughness: 0.45,
          metalness: 0.12,
          side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geom, mat);
        mesh.name = stripExtension(tab.name) || 'STL Mesh';
        rootObj = mesh;
      } else if (ext === 'ply') {
        const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js');
        const geom = new PLYLoader().parse(buffer);
        const hasColors = Boolean(geom.attributes.color);
        if (geom.index || (geom.attributes.position && !geom.index && geom.attributes.position.count % 3 === 0)) {
          if (!geom.attributes.normal) geom.computeVertexNormals();
          const mat = new THREE.MeshStandardMaterial({
            color: hasColors ? 0xffffff : 0x7ea6d8,
            vertexColors: hasColors,
            roughness: 0.45,
            metalness: 0.1,
            side: THREE.DoubleSide,
          });
          const mesh = new THREE.Mesh(geom, mat);
          mesh.name = stripExtension(tab.name) || 'PLY Mesh';
          rootObj = mesh;
        } else {
          const mat = new THREE.PointsMaterial({
            size: 0.04,
            vertexColors: hasColors,
            color: hasColors ? 0xffffff : 0x7ea6d8,
          });
          const pts = new THREE.Points(geom, mat);
          pts.name = stripExtension(tab.name) || 'Point Cloud';
          rootObj = pts;
        }
      } else if (ext === 'obj') {
        const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
        const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
        rootObj = new OBJLoader().parse(text);
      } else if (ext === 'glb' || ext === 'gltf') {
        const [{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }] = await Promise.all([
          import('three/examples/jsm/loaders/GLTFLoader.js'),
          import('three/examples/jsm/loaders/DRACOLoader.js'),
          import('three/examples/jsm/libs/meshopt_decoder.module.js'),
        ]);
        await MeshoptDecoder.ready;
        const dracoLoader = new DRACOLoader();
        dracoLoader.setDecoderPath('./draco/');
        const loader = new GLTFLoader();
        loader.setDRACOLoader(dracoLoader);
        loader.setMeshoptDecoder(MeshoptDecoder);
        try {
          const payload =
            ext === 'gltf' ? new TextDecoder('utf-8', { fatal: false }).decode(buffer) : buffer;
          const gltf = await loader.parseAsync(payload, '');
          rootObj = gltf.scene;
          loadedAnimations = gltf.animations ?? [];
        } finally {
          dracoLoader.dispose();
        }
      } else if (ext === 'fbx') {
        const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
        const group = new FBXLoader().parse(buffer, '');
        rootObj = group;
        loadedAnimations = (group as unknown as { animations?: ThreeTypes.AnimationClip[] }).animations ?? [];
      } else if (ext === 'usdz' || ext === 'usda' || ext === 'usdc' || ext === 'usd') {
        const { USDLoader } = await import('three/examples/jsm/loaders/USDLoader.js');
        const usdLoader = new USDLoader();
        const parsedUsd = await new Promise<ThreeTypes.Group>((resolve, reject) => {
          try {
            usdLoader.parse(
              buffer,
              '',
              (group) => resolve(group),
              (err) => reject(err)
            );
          } catch (err) {
            reject(err);
          }
        });
        // Preserve USDLoader's internal upAxis rotation on parsedUsd by wrapping it
        const wrapper = new THREE.Group();
        wrapper.name = stripExtension(tab.name) || 'USD Scene';
        wrapper.add(parsedUsd);
        rootObj = wrapper;
        loadedAnimations = parsedUsd.animations ?? [];
      } else if (ext === 'dae') {
        const { ColladaLoader } = await import('three/examples/jsm/loaders/ColladaLoader.js');
        const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
        const collada = new ColladaLoader(createOfflineLoadingManager(THREE)).parse(text, '');
        if (!collada?.scene) {
          throw new Error('Could not parse Collada (.dae) scene.');
        }
        // Preserve ColladaLoader's Z_UP rotation and unit scale inside a wrapper group
        const wrapper = new THREE.Group();
        wrapper.name = stripExtension(tab.name) || 'Collada Scene';
        wrapper.add(collada.scene);
        rootObj = wrapper;
        loadedAnimations = collada.scene.animations ?? [];
      } else if (ext === '3ds') {
        const { TDSLoader } = await import('three/examples/jsm/loaders/TDSLoader.js');
        const group = new TDSLoader(createOfflineLoadingManager(THREE)).parse(buffer, '');
        group.traverse((child) => {
          const m = child as ThreeTypes.Mesh;
          if (m.isMesh && m.geometry && !m.geometry.attributes.normal) {
            m.geometry.computeVertexNormals();
          }
          if (m.isMesh && m.material) {
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            mats.forEach((mat) => {
              mat.side = THREE.DoubleSide;
            });
          }
        });
        rootObj = group;
      } else if (ext === 'gcode' || ext === 'gco') {
        const { GCodeLoader } = await import('three/examples/jsm/loaders/GCodeLoader.js');
        const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
        unitSuffix = /\bG20\b/.test(text) ? 'in' : 'mm';
        const gcodeGroup = new GCodeLoader().parse(text);
        // Let orientAndFit manage Z-Up vs Y-Up consistently
        gcodeGroup.rotation.set(0, 0, 0);
        const toRemove: ThreeTypes.Object3D[] = [];
        gcodeGroup.traverse((child) => {
          const line = child as ThreeTypes.LineSegments;
          if (!line.isLine || !line.geometry) return;
          const pos = line.geometry.attributes.position;
          if (!pos || pos.count === 0) {
            toRemove.push(line);
            return;
          }
          const mat = line.material as ThreeTypes.LineBasicMaterial | undefined;
          if (mat?.name === 'extruded') {
            line.name = 'Extrusion Path';
            mat.color.setHex(0x38bdf8);
          } else if (mat?.name === 'path') {
            line.name = 'Travel Moves';
            mat.color.setHex(0xf97316);
            mat.transparent = true;
            mat.opacity = 0.32;
          }
        });
        toRemove.forEach((o) => o.parent?.remove(o));
        rootObj = gcodeGroup;
      } else if (ext === 'blend' || ext === 'blend1' || ext === 'blend2') {
        const { parseBlendToThreeGroup } = await import('../utils/blendParser');
        const parsedBlend = await parseBlendToThreeGroup(THREE, buffer, {
          signal: abortCtrl.signal,
        });
        if (cancelled) return;
        rootObj = parsedBlend.group;
        setBlendBanner({
          info: parsedBlend.info,
          thumbUrl: rgbaThumbnailToDataUrl(parsedBlend.info.thumbnail),
        });
      } else {
        throw new Error(`Unsupported 3D format: .${ext}`);
      }

      if (cancelled) return;

      const extrusionLineMaterials: ThreeTypes.LineBasicMaterial[] = [];
      if (ext === 'gcode' || ext === 'gco') {
        rootObj.traverse((child) => {
          const line = child as ThreeTypes.LineSegments;
          if (line.isLine && line.material) {
            const mat = line.material as ThreeTypes.LineBasicMaterial;
            if (mat.name === 'extruded') extrusionLineMaterials.push(mat);
          }
        });
      }

      const scene = new THREE.Scene();
      const applySceneBg = (bg: StageBg) => {
        scene.background = new THREE.Color(
          bg === 'light' ? 0xf6f8fb : bg === 'dark' ? 0x111318 : 0x1a202c
        );
        const gcodeHex = bg === 'light' ? 0x0284c7 : 0x38bdf8;
        extrusionLineMaterials.forEach((mat) => {
          mat.color.setHex(gcodeHex);
        });
      };
      applySceneBg(stageBg);

      const width = Math.max(host.clientWidth, 300);
      const height = Math.max(host.clientHeight, 240);
      const camera = new THREE.PerspectiveCamera(45, width / height, 0.01, 10000);

      const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.localClippingEnabled = true;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.0;

      let pmrem: ThreeTypes.PMREMGenerator | null = null;
      let envRT: ThreeTypes.WebGLRenderTarget | null = null;
      const envTimerId = window.setTimeout(() => {
        if (cancelled) return;
        void import('three/examples/jsm/environments/RoomEnvironment.js')
          .then(({ RoomEnvironment }) => {
            if (cancelled) return;
            const roomEnv = new RoomEnvironment();
            pmrem = new THREE.PMREMGenerator(renderer);
            envRT = pmrem.fromScene(roomEnv, 0.04);
            roomEnv.dispose();
            if (cancelled) {
              envRT.dispose();
              pmrem.dispose();
              envRT = null;
              pmrem = null;
              return;
            }
            scene.environment = envRT.texture;
          })
          .catch(() => {
            // Optional IBL environment — studio light rig remains active
          });
      }, 60);

      // Mount solely inside the dedicated childless canvas host
      while (host.firstChild) {
        host.removeChild(host.firstChild);
      }
      host.appendChild(renderer.domElement);

      // Studio lighting rig
      const hemi = new THREE.HemisphereLight(0xffffff, 0x3b4252, 1.1);
      scene.add(hemi);
      const dir1 = new THREE.DirectionalLight(0xffffff, 1.35);
      dir1.position.set(1.2, 2.2, 1.5);
      scene.add(dir1);
      const dir2 = new THREE.DirectionalLight(0x9bb8ff, 0.55);
      dir2.position.set(-1.3, -0.5, -1.1);
      scene.add(dir2);

      // Collect parts and original materials
      const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6);
      const clayMaterial = new THREE.MeshStandardMaterial({
        color: 0xd8dee9,
        roughness: 0.78,
        metalness: 0.04,
        side: THREE.DoubleSide,
      });
      const normalsMaterial = new THREE.MeshNormalMaterial({
        side: THREE.DoubleSide,
      });

      const meshRecords: Array<{
        id: string;
        obj: ThreeTypes.Object3D;
        isMesh: boolean;
        origMat: ThreeTypes.Material | ThreeTypes.Material[];
      }> = [];
      const allMaterials = new Set<ThreeTypes.Material>([clayMaterial, normalsMaterial]);
      const collectedParts: PartItem[] = [];

      let totalVerts = 0;
      let totalTris = 0;
      let totalSegments = 0;
      let partCounter = 1;

      rootObj.traverse((child) => {
        const mesh = child as ThreeTypes.Mesh;
        const pts = child as ThreeTypes.Points;
        const line = child as ThreeTypes.Line;
        const isLine = Boolean(line.isLine);
        if ((mesh.isMesh || pts.isPoints || isLine) && mesh.geometry) {
          const pos = mesh.geometry.attributes.position;
          const vertCount = pos ? pos.count : 0;
          totalVerts += vertCount;
          const triCount = mesh.isMesh
            ? mesh.geometry.index
              ? Math.floor(mesh.geometry.index.count / 3)
              : Math.floor(vertCount / 3)
            : 0;
          const segCount = isLine
            ? (child as ThreeTypes.LineSegments).isLineSegments
              ? Math.floor(vertCount / 2)
              : Math.max(0, vertCount - 1)
            : 0;
          totalTris += triCount;
          totalSegments += segCount;

          if (mesh.isMesh && !mesh.material) {
            mesh.material = new THREE.MeshStandardMaterial({
              color: 0x7ea6d8,
              roughness: 0.45,
              metalness: 0.12,
              side: THREE.DoubleSide,
            });
          }

          const origMat = mesh.material;
          if (origMat) {
            const arr = Array.isArray(origMat) ? origMat : [origMat];
            arr.forEach((m) => allMaterials.add(m));
          }

          const partId = `part-${partCounter}`;
          const partName = child.name?.trim() || `Part ${partCounter}`;
          partCounter += 1;

          meshRecords.push({
            id: partId,
            obj: child,
            isMesh: Boolean(mesh.isMesh),
            origMat,
          });
          collectedParts.push({
            id: partId,
            name: partName,
            count: mesh.isMesh ? triCount : isLine ? segCount : vertCount,
            unit: mesh.isMesh ? 't' : isLine ? 's' : 'p',
          });
        }
      });

      setParts(collectedParts);
      if (collectedParts.length > 1) {
        setShowParts(true);
      }

      scene.add(rootObj);

      const grid = new THREE.GridHelper(100, 20, 0x4b5563, 0x2d3340);
      grid.visible = showGrid;
      scene.add(grid);

      const boundsBox = new THREE.Box3();
      const boxHelper = new THREE.Box3Helper(boundsBox, 0x4c9aff);
      boxHelper.visible = showBounds;
      scene.add(boxHelper);

      const axesHelper = new THREE.AxesHelper(10);
      axesHelper.visible = showBounds;
      scene.add(axesHelper);

      renderer.domElement.style.touchAction = 'none';
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.autoRotate = autoRotate;
      controls.autoRotateSpeed = 1.6;
      controls.touches = {
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      };

      let currentSphere = new THREE.Sphere();
      const fullSceneBox = new THREE.Box3();
      const fullSceneSphere = new THREE.Sphere();
      let currentHeight = 1;
      let currentClipEnabled = sliceEnabled;
      let currentClipPct = slicePct;

      let cameraAnim: {
        startPos: ThreeTypes.Vector3;
        endPos: ThreeTypes.Vector3;
        startTarget: ThreeTypes.Vector3;
        endTarget: ThreeTypes.Vector3;
        startTime: number;
        duration: number;
      } | null = null;

      const cancelCameraAnim = () => {
        cameraAnim = null;
      };
      controls.addEventListener('start', cancelCameraAnim);

      const moveCameraTo = (
        endPos: ThreeTypes.Vector3,
        endTarget: ThreeTypes.Vector3,
        smooth: boolean
      ) => {
        if (!smooth) {
          cameraAnim = null;
          camera.position.copy(endPos);
          controls.target.copy(endTarget);
          controls.update();
          return;
        }
        cameraAnim = {
          startPos: camera.position.clone(),
          endPos,
          startTarget: controls.target.clone(),
          endTarget,
          startTime: performance.now(),
          duration: 260,
        };
      };

      const updateClipConstant = () => {
        if (!currentClipEnabled) {
          clipPlane.constant = 1e9;
        } else {
          clipPlane.constant = Math.max(0.001, currentHeight * (currentClipPct / 100) + currentHeight * 0.004);
        }
      };

      const updateCameraPlanes = (radius: number) => {
        const dist = radius * 2.4;
        camera.near = Math.max(0.001, dist / 2000);
        camera.far = Math.max(1000, dist * 50);
        camera.updateProjectionMatrix();
        return dist;
      };

      const applyPreset = (preset: ViewPreset) => {
        cameraAnim = null;
        const radius = Math.max(currentSphere.radius, 0.05);
        const dist = updateCameraPlanes(radius);

        const c = currentSphere.center;
        if (preset === 'front') {
          camera.position.set(c.x, c.y, c.z + dist);
        } else if (preset === 'back') {
          camera.position.set(c.x, c.y, c.z - dist);
        } else if (preset === 'top') {
          camera.position.set(c.x, c.y + dist, c.z + 0.001 * dist);
        } else if (preset === 'right') {
          camera.position.set(c.x + dist, c.y, c.z);
        } else if (preset === 'left') {
          camera.position.set(c.x - dist, c.y, c.z);
        } else {
          camera.position.set(c.x + dist * 0.72, c.y + dist * 0.55, c.z + dist * 0.72);
        }
        controls.target.copy(c);
        controls.update();
      };

      const focusVisible = (smooth = true) => {
        rootObj.updateMatrixWorld(true);
        const visibleBox = new THREE.Box3();
        for (const rec of meshRecords) {
          if (!rec.obj.visible) continue;
          visibleBox.expandByObject(rec.obj);
        }

        const targetBox = visibleBox.isEmpty() ? fullSceneBox : visibleBox;
        if (targetBox.isEmpty()) {
          currentSphere.copy(fullSceneSphere);
          return;
        }

        targetBox.getBoundingSphere(currentSphere);
        boundsBox.copy(targetBox);

        const radius = Math.max(currentSphere.radius, 0.05);
        const dist = updateCameraPlanes(radius);

        // Preserve current orbit viewing direction while gliding smoothly to the centered target
        const viewDir = camera.position.clone().sub(controls.target);
        if (viewDir.lengthSq() < 1e-6) {
          viewDir.set(0.72, 0.55, 0.72);
        }
        viewDir.normalize();

        const endTarget = currentSphere.center.clone();
        const endPos = endTarget.clone().addScaledVector(viewDir, dist);
        moveCameraTo(endPos, endTarget, smooth);
      };

      let gridHelperRef = grid;

      const orientAndFit = (axis: 'z' | 'y') => {
        cameraAnim = null;
        rootObj.rotation.set(axis === 'z' ? -Math.PI / 2 : 0, 0, 0);
        rootObj.position.set(0, 0, 0);
        rootObj.updateMatrixWorld(true);

        const box = new THREE.Box3().setFromObject(rootObj);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        if (box.isEmpty()) {
          fullSceneBox.makeEmpty();
          fullSceneSphere.set(new THREE.Vector3(0, 0, 0), 2);
          currentSphere.copy(fullSceneSphere);
          currentHeight = 1;
          boundsBox.makeEmpty();
          axesHelper.scale.setScalar(0.2);
          updateClipConstant();
          applyPreset('iso');
          setStats({
            vertices: 0,
            triangles: 0,
            segments: 0,
            dims: [0, 0, 0],
            unitSuffix,
          });
          return;
        }
        box.getSize(size);
        box.getCenter(center);

        rootObj.position.set(-center.x, -box.min.y, -center.z);
        rootObj.updateMatrixWorld(true);

        const fitted = new THREE.Box3().setFromObject(rootObj);
        fullSceneBox.copy(fitted);
        fitted.getBoundingSphere(fullSceneSphere);
        currentSphere.copy(fullSceneSphere);
        const radius = Math.max(currentSphere.radius, 0.5);
        currentHeight = Math.max(size.y, 0.01);

        // Rebuild Grid & Axes scaled cleanly to object bounds
        const newGridSize = Math.pow(10, Math.ceil(Math.log10(radius * 4)));
        scene.remove(gridHelperRef);
        gridHelperRef.geometry.dispose();
        (gridHelperRef.material as ThreeTypes.Material).dispose();
        gridHelperRef = new THREE.GridHelper(newGridSize, 20, 0x4b5563, 0x2d3340);
        gridHelperRef.visible = showGrid;
        scene.add(gridHelperRef);

        boundsBox.copy(fitted);
        axesHelper.scale.setScalar(radius * 0.08);
        updateClipConstant();
        applyPreset('iso');

        setStats({
          vertices: totalVerts,
          triangles: totalTris,
          segments: totalSegments,
          dims: [
            Number(size.x.toFixed(2)),
            Number(size.y.toFixed(2)),
            Number(size.z.toFixed(2)),
          ],
          unitSuffix,
        });
      };

      orientAndFit(upAxis);

      let currentShading: ShadingMode = shading;
      let currentWireframe = wireframe;

      const applyMaterialSettings = (mode: ShadingMode, wf: boolean, clip: boolean, pct: number) => {
        currentShading = mode;
        currentWireframe = wf;
        currentClipEnabled = clip;
        currentClipPct = pct;
        updateClipConstant();

        for (const rec of meshRecords) {
          if (!rec.isMesh) continue;
          const m = rec.obj as ThreeTypes.Mesh;
          m.material = mode === 'clay' ? clayMaterial : mode === 'normals' ? normalsMaterial : rec.origMat;
        }
        allMaterials.forEach((mat) => {
          if ('wireframe' in mat) {
            (mat as ThreeTypes.MeshStandardMaterial).wireframe = wf;
          }
          mat.clippingPlanes = clip ? [clipPlane] : [];
          mat.needsUpdate = true;
        });
      };

      applyMaterialSettings(shading, wireframe, sliceEnabled, slicePct);

      // Animation mixer for GLB / FBX / USD / Collada DAE
      let mixer: ThreeTypes.AnimationMixer | null = null;
      let activeAction: ThreeTypes.AnimationAction | null = null;
      let isPlayingAnim = true;
      if (loadedAnimations.length > 0) {
        mixer = new THREE.AnimationMixer(rootObj);
        setAnimClips(loadedAnimations.map((c, i) => c.name || `Clip ${i + 1}`));
        activeAction = mixer.clipAction(loadedAnimations[0]);
        activeAction.play();
      }

      let prevSoloId: string | null = null;
      let prevVisibleCount = meshRecords.length;

      controlsRef.current = {
        setView: applyPreset,
        focusVisible,
        setUpAxis: orientAndFit,
        setShading: (mode) => applyMaterialSettings(mode, currentWireframe, currentClipEnabled, currentClipPct),
        setWireframe: (wf) => applyMaterialSettings(currentShading, wf, currentClipEnabled, currentClipPct),
        setGrid: (v) => {
          gridHelperRef.visible = v;
        },
        setBounds: (v) => {
          boxHelper.visible = v;
          axesHelper.visible = v;
        },
        setAutoRotate: (v) => {
          controls.autoRotate = v;
        },
        setBg: applySceneBg,
        setClip: (enabled, pct) => applyMaterialSettings(currentShading, currentWireframe, enabled, pct),
        setPartVisibility: (hidden, solo) => {
          let visibleCount = 0;
          for (const rec of meshRecords) {
            const vis = solo !== null ? rec.id === solo : !hidden.has(rec.id);
            rec.obj.visible = vis;
            if (vis) visibleCount += 1;
          }

          const soloChanged = solo !== prevSoloId;
          const narrowedToSingle = visibleCount === 1 && prevVisibleCount !== 1;
          const restoredAll =
            solo === null &&
            hidden.size === 0 &&
            prevVisibleCount < meshRecords.length &&
            visibleCount === meshRecords.length;

          prevSoloId = solo;
          prevVisibleCount = visibleCount;

          if (meshRecords.length > 1 && (soloChanged || narrowedToSingle || restoredAll)) {
            focusVisible(true);
          }
        },
        setAnimation: (idx, playing) => {
          isPlayingAnim = playing;
          if (!mixer || !loadedAnimations[idx]) return;
          const clip = loadedAnimations[idx];
          if (activeAction?.getClip() !== clip) {
            activeAction?.stop();
            activeAction = mixer.clipAction(clip);
            activeAction.play();
          }
        },
        snapshotPng: () => {
          renderer.render(scene, camera);
          return new Promise((resolve) => {
            renderer.domElement.toBlob((blob) => resolve(blob), 'image/png');
          });
        },
      };

      setLoading(false);

      resizeObs = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        camera.aspect = rect.width / rect.height;
        camera.updateProjectionMatrix();
        renderer.setSize(rect.width, rect.height);
      });
      resizeObs.observe(host);

      let prevTime = performance.now();
      const animate = (now: number) => {
        if (cancelled) return;
        rafId = window.requestAnimationFrame(animate);
        const dt = Math.min(0.1, (now - prevTime) / 1000);
        prevTime = now;
        if (mixer && isPlayingAnim) {
          mixer.update(dt);
        }
        if (cameraAnim) {
          const rawT = Math.min(1, (now - cameraAnim.startTime) / cameraAnim.duration);
          const eased = 1 - Math.pow(1 - rawT, 3);
          camera.position.lerpVectors(cameraAnim.startPos, cameraAnim.endPos, eased);
          controls.target.lerpVectors(cameraAnim.startTarget, cameraAnim.endTarget, eased);
          if (rawT >= 1) {
            cameraAnim = null;
          }
        }
        controls.update();
        renderer.render(scene, camera);
      };
      rafId = window.requestAnimationFrame(animate);

      cleanupScene = () => {
        controlsRef.current = null;
        controls.removeEventListener('start', cancelCameraAnim);
        controls.dispose();
        const disposedTextures = new Set<ThreeTypes.Texture>();
        const disposeMaterial = (mat: ThreeTypes.Material) => {
          const rec = mat as unknown as Record<string, unknown>;
          for (const key of [
            'map',
            'normalMap',
            'roughnessMap',
            'metalnessMap',
            'emissiveMap',
            'aoMap',
            'alphaMap',
            'bumpMap',
            'specularMap',
          ]) {
            const tex = rec[key] as ThreeTypes.Texture | undefined;
            if (tex && tex.isTexture && !disposedTextures.has(tex)) {
              disposedTextures.add(tex);
              tex.dispose();
            }
          }
          mat.dispose();
        };
        rootObj.traverse((child) => {
          const m = child as ThreeTypes.Mesh;
          m.geometry?.dispose();
          if (m.material) {
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            mats.forEach(disposeMaterial);
          }
        });
        clayMaterial.dispose();
        normalsMaterial.dispose();
        gridHelperRef.geometry.dispose();
        (gridHelperRef.material as ThreeTypes.Material).dispose();
        boxHelper.dispose();
        axesHelper.dispose();
        window.clearTimeout(envTimerId);
        scene.environment = null;
        envRT?.dispose();
        pmrem?.dispose();
        renderer.dispose();
        try {
          renderer.getContext()?.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
          // Ignore if context is already lost
        }
        if (renderer.domElement.parentNode === host) {
          host.removeChild(renderer.domElement);
        }
      };
    })().catch((err) => {
      if (cancelled) return;
      setError(err instanceof Error ? err.message : 'Failed to parse 3D model');
      setLoading(false);
    });

    return () => {
      cancelled = true;
      abortCtrl.abort();
      if (rafId) window.cancelAnimationFrame(rafId);
      resizeObs?.disconnect();
      cleanupScene?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, tab.name, tab.buffer, tab.blob]);

  const togglePartVisible = (id: string) => {
    setSoloPartId(null);
    setHiddenPartIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSnapshot = async () => {
    const blob = await controlsRef.current?.snapshotPng();
    if (!blob) return;
    const outName = `${stripExtension(tab.name)}-3d.png`;
    downloadBlob(blob, outName, 'image/png');
    onNotify(`Saved snapshot ${outName}`);
  };

  const handleDownload = () => {
    const mime = getMimeType(tab.name, 'model3d');
    downloadBlob(getTabBlob(tab, mime), tab.name, mime);
    onNotify(`Downloaded ${tab.name}`);
  };

  return (
    <div className="dv-3d-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          {parts.length > 0 && (
            <button
              type="button"
              className={`dv-btn ${slot.effectiveOpen ? 'is-active' : ''}`}
              onClick={slot.toggleSidebar}
            >
              <Layers size={13} />
              <span>Parts ({parts.length})</span>
            </button>
          )}

          <div className="dv-segmented" role="group" aria-label="Shading mode">
            {(['lit', 'clay', 'normals'] as ShadingMode[]).map((m) => (
              <button
                key={m}
                type="button"
                className={`dv-segmented-btn ${shading === m ? 'is-active' : ''}`}
                onClick={() => setShading(m)}
              >
                {m === 'lit' ? 'Lit' : m === 'clay' ? 'Clay' : 'Normals'}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`dv-btn ${wireframe ? 'is-active' : ''}`}
            onClick={() => setWireframe((v) => !v)}
          >
            <Box size={13} />
            <span>Wire</span>
          </button>

          <button
            type="button"
            className={`dv-btn ${sliceEnabled ? 'is-active' : ''}`}
            onClick={() => setSliceEnabled((v) => !v)}
            title="Horizontal cross-section plane"
          >
            <Scissors size={13} />
            <span>Slice</span>
          </button>

          <button
            type="button"
            className={`dv-btn ${upAxis === 'z' ? 'is-active' : ''}`}
            onClick={() => setUpAxis((a) => (a === 'z' ? 'y' : 'z'))}
            title="Toggle Z-Up (CAD/3MF/STL) vs Y-Up orientation"
          >
            <Axis3d size={13} />
            <span>{upAxis === 'z' ? 'Z-Up' : 'Y-Up'}</span>
          </button>

          <button
            type="button"
            className={`dv-btn ${showGrid ? 'is-active' : ''}`}
            onClick={() => setShowGrid((v) => !v)}
          >
            <Grid size={13} />
            <span>Grid</span>
          </button>

          <button
            type="button"
            className={`dv-btn ${showBounds ? 'is-active' : ''}`}
            onClick={() => setShowBounds((v) => !v)}
            title="Show bounding box & axes"
          >
            <span>Box</span>
          </button>

          <button
            type="button"
            className={`dv-btn ${autoRotate ? 'is-active' : ''}`}
            onClick={() => setAutoRotate((v) => !v)}
            title="Auto spin (Space)"
          >
            <RotateCw size={13} />
            <span>Spin</span>
          </button>

          <div className="dv-segmented" role="group" aria-label="Viewport backdrop">
            {(['studio', 'light', 'dark'] as StageBg[]).map((bg) => (
              <button
                key={bg}
                type="button"
                className={`dv-segmented-btn ${stageBg === bg ? 'is-active' : ''}`}
                onClick={() => setStageBg(bg)}
              >
                {bg === 'studio' ? 'Studio' : bg === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {stats
              ? `${
                  stats.triangles > 0
                    ? `${formatNumber(stats.triangles)} tris`
                    : stats.segments > 0
                    ? `${formatNumber(stats.segments)} segs`
                    : `${formatNumber(stats.vertices)} pts`
                } · ${stats.dims.join('×')}${
                  stats.unitSuffix ? ` ${stats.unitSuffix}` : ''
                } · `
              : ''}
            {formatBytes(tab.size)}
          </span>
          <button
            type="button"
            className="dv-btn"
            onClick={() => void handleSnapshot()}
            title="Save viewport screenshot as PNG"
          >
            <Camera size={13} />
            <span>PNG</span>
          </button>
          <button type="button" className="dv-btn" onClick={handleDownload}>
            <Download size={13} />
          </button>
        </div>
      </div>

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      {blendBanner && !error && (
        <div className="dv-blend-bar" role="status">
          {blendBanner.thumbUrl && (
            <img
              className="dv-blend-thumb"
              src={blendBanner.thumbUrl}
              alt="Blender file thumbnail"
              title="Embedded Blender preview thumbnail"
            />
          )}
          <span className="dv-blend-badge">
            Blender {blendBanner.info.version}
            {blendBanner.info.compression !== 'None' ? ` · ${blendBanner.info.compression}` : ''}
          </span>
          <span className="dv-blend-summary">
            {[
              `${blendBanner.info.meshObjects} ${blendBanner.info.meshObjects === 1 ? 'mesh' : 'meshes'}`,
              blendBanner.info.cameras > 0
                ? `${blendBanner.info.cameras} ${blendBanner.info.cameras === 1 ? 'camera' : 'cameras'}`
                : '',
              blendBanner.info.lights > 0
                ? `${blendBanner.info.lights} ${blendBanner.info.lights === 1 ? 'light' : 'lights'}`
                : '',
              blendBanner.info.materials > 0
                ? `${blendBanner.info.materials} ${blendBanner.info.materials === 1 ? 'material' : 'materials'}`
                : '',
              blendBanner.info.packedImages > 0
                ? `${blendBanner.info.packedImages} packed ${blendBanner.info.packedImages === 1 ? 'image' : 'images'}`
                : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {(() => {
            const notes: string[] = [];
            if (blendBanner.info.meshObjects === 0) {
              notes.push('No static meshes — export .glb or .usdz in Blender for full scene');
            } else if (blendBanner.info.hasGeometryNodes) {
              notes.push(
                `Base mesh · Geometry Nodes / ${blendBanner.info.modifierCount} modifier${
                  blendBanner.info.modifierCount === 1 ? '' : 's'
                } not evaluated`
              );
            } else if (blendBanner.info.modifierCount > 0) {
              notes.push(
                `Base mesh · ${blendBanner.info.modifierCount} unapplied modifier${
                  blendBanner.info.modifierCount === 1 ? '' : 's'
                } not evaluated`
              );
            }
            if (blendBanner.info.materialFallbacks > 0) {
              if (blendBanner.info.externalImages > 0) {
                notes.push(
                  `${blendBanner.info.externalImages} external ${
                    blendBanner.info.externalImages === 1 ? 'texture' : 'textures'
                  } not packed (clay fallback)`
                );
              } else {
                notes.push(
                  `${blendBanner.info.materialFallbacks} unsupported ${
                    blendBanner.info.materialFallbacks === 1 ? 'material' : 'materials'
                  } (clay fallback)`
                );
              }
            }
            return notes.length > 0 ? (
              <span className="dv-blend-note">{notes.join(' · ')}</span>
            ) : null;
          })()}
        </div>
      )}

      <div className="dv-3d-main">
        {!slot.isPortaled && !showParts && parts.length > 0 && (
          <button
            type="button"
            className="dv-sidebar-edge-btn is-left"
            onClick={() => setShowParts(true)}
            aria-label="Show model parts"
            title="Show parts"
          >
            <PanelLeftOpen size={15} />
          </button>
        )}
        {(slot.isPortaled || showParts) && parts.length > 0 &&
          slot.renderSidebar(
            <aside className="dv-3d-sidebar" aria-label="Model parts">
              <div className="dv-3d-sidebar-head">
                <span className="dv-toc-title" style={{ margin: 0 }}>
                  Parts ({parts.length})
                </span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {(soloPartId !== null || hiddenPartIds.size > 0) && (
                    <button
                      type="button"
                      className="dv-json-mini-btn"
                      onClick={() => {
                        setSoloPartId(null);
                        setHiddenPartIds(new Set());
                      }}
                    >
                      Show all
                    </button>
                  )}
                  <button
                    type="button"
                    className="dv-btn dv-btn--icon dv-btn--ghost"
                    data-ws-hide-in-portal="true"
                    onClick={() => setShowParts(false)}
                    aria-label="Hide model parts"
                    title="Hide parts"
                  >
                    <PanelLeftClose size={14} />
                  </button>
                </div>
              </div>
              <div className="dv-psd-layers-list">
                {parts.map((p) => {
                  const isVisible = soloPartId !== null ? soloPartId === p.id : !hiddenPartIds.has(p.id);
                  const isSolo = soloPartId === p.id;
                  return (
                    <div
                      key={p.id}
                      className={`dv-psd-layer-row ${isVisible ? '' : 'is-hidden'} ${isSolo ? 'is-solo' : ''}`}
                    >
                      <button
                        type="button"
                        className="dv-3d-eye-btn"
                        onClick={() => togglePartVisible(p.id)}
                        title={isVisible ? 'Hide part' : 'Show part'}
                        aria-label={isVisible ? `Hide ${p.name}` : `Show ${p.name}`}
                      >
                        {isVisible ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <button
                        type="button"
                        className="dv-3d-part-name"
                        onClick={() => setSoloPartId((cur) => (cur === p.id ? null : p.id))}
                        title={`Click to ${isSolo ? 'exit solo' : 'solo & center'} ${p.name}`}
                      >
                        {p.name}
                      </button>
                      <span className="dv-psd-layer-op">
                        {formatNumber(p.count)}
                        {p.unit}
                      </span>
                    </div>
                  );
                })}
              </div>
            </aside>
          )}

        <div className="dv-3d-stage">
          <div className="dv-3d-canvas-host" ref={canvasHostRef} />

          {loading && (
            <div className="dv-3d-overlay">
              <div className="dv-state-box">
                <div className="dv-spinner" />
                <span>Loading 3D viewport…</span>
              </div>
            </div>
          )}

          {!loading && !error && blendBanner && blendBanner.info.meshObjects === 0 && (
            <div className="dv-3d-overlay">
              <div className="dv-blend-empty-card">
                {blendBanner.thumbUrl && (
                  <img src={blendBanner.thumbUrl} alt="Embedded Blender scene thumbnail" />
                )}
                <strong>Blender {blendBanner.info.version} Scene</strong>
                <p>
                  This .blend file contains no static mesh objects (it may use curves, grease pencil,
                  linked assets, or Geometry Nodes). Export as .glb or .usdz in Blender for a full 3D
                  preview.
                </p>
              </div>
            </div>
          )}

          {!loading && !error && (
            <div className="dv-3d-hud-top">
              <div className="dv-segmented" role="group" aria-label="Camera views">
                {(['iso', 'front', 'top', 'right', 'left', 'back'] as ViewPreset[]).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="dv-segmented-btn"
                    onClick={() => controlsRef.current?.setView(preset)}
                  >
                    {preset.charAt(0).toUpperCase() + preset.slice(1)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => controlsRef.current?.focusVisible(true)}
                aria-label="Center visible object"
                title="Center visible object (F)"
              >
                <Crosshair size={13} />
              </button>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => controlsRef.current?.setView('iso')}
                aria-label="Reset camera"
                title="Reset camera (R)"
              >
                <RotateCcw size={13} />
              </button>
            </div>
          )}

          {sliceEnabled && !loading && (
            <div className="dv-3d-hud-slice">
              <span>Cross-section: {slicePct}%</span>
              <input
                type="range"
                min={2}
                max={100}
                value={slicePct}
                onChange={(e) => setSlicePct(Number(e.target.value))}
                aria-label="Cross-section height"
              />
            </div>
          )}

          {animClips.length > 0 && !loading && (
            <div className="dv-3d-hud-anim">
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => setAnimPlaying((p) => !p)}
                title={animPlaying ? 'Pause animation' : 'Play animation'}
              >
                {animPlaying ? <Pause size={13} /> : <Play size={13} />}
              </button>
              <select
                className="dv-ctrl-select"
                value={activeAnimIdx}
                onChange={(e) => setActiveAnimIdx(Number(e.target.value))}
                aria-label="Animation clip"
              >
                {animClips.map((name, idx) => (
                  <option key={idx} value={idx}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
