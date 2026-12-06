import { Box, Download, Grid, RotateCcw, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type * as ThreeTypes from 'three';
import type { ViewerProps } from '../types';
import { getTabArrayBuffer, getTabBlob } from '../types';
import { downloadBlob } from '../utils/clipboard';
import { getMimeType } from '../utils/fileDetect';
import { formatBytes, formatNumber } from '../utils/formatBytes';

type StageBg = 'studio' | 'light' | 'dark';

interface ModelStats {
  vertices: number;
  triangles: number;
  dims: [number, number, number];
}

export default function Model3DViewer({ tab, onNotify }: ViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<ModelStats | null>(null);
  const [wireframe, setWireframe] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [autoRotate, setAutoRotate] = useState(false);
  const [stageBg, setStageBg] = useState<StageBg>('studio');

  const controlsRef = useRef<{
    reset: () => void;
    setWireframe: (v: boolean) => void;
    setGrid: (v: boolean) => void;
    setAutoRotate: (v: boolean) => void;
    setBg: (b: StageBg) => void;
  } | null>(null);

  useEffect(() => {
    controlsRef.current?.setWireframe(wireframe);
  }, [wireframe]);

  useEffect(() => {
    controlsRef.current?.setGrid(showGrid);
  }, [showGrid]);

  useEffect(() => {
    controlsRef.current?.setAutoRotate(autoRotate);
  }, [autoRotate]);

  useEffect(() => {
    controlsRef.current?.setBg(stageBg);
  }, [stageBg]);

  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;

    let cancelled = false;
    let rafId = 0;
    let resizeObs: ResizeObserver | null = null;
    let cleanupScene: (() => void) | null = null;

    setLoading(true);
    setError(null);
    setStats(null);

    (async () => {
      const [THREE, { OrbitControls }, buffer] = await Promise.all([
        import('three'),
        import('three/examples/jsm/controls/OrbitControls.js'),
        getTabArrayBuffer(tab),
      ]);

      if (cancelled) return;

      const ext = (tab.name.split('/').pop() ?? '').toLowerCase().split('.').pop() ?? '';
      let rootObj: ThreeTypes.Object3D;

      if (ext === '3mf') {
        const { ThreeMFLoader } = await import('three/examples/jsm/loaders/3MFLoader.js');
        rootObj = new ThreeMFLoader().parse(buffer);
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
        });
        rootObj = new THREE.Mesh(geom, mat);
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
          });
          rootObj = new THREE.Mesh(geom, mat);
        } else {
          const mat = new THREE.PointsMaterial({
            size: 0.04,
            vertexColors: hasColors,
            color: hasColors ? 0xffffff : 0x7ea6d8,
          });
          rootObj = new THREE.Points(geom, mat);
        }
      } else if (ext === 'obj') {
        const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
        const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
        rootObj = new OBJLoader().parse(text);
      } else if (ext === 'glb' || ext === 'gltf') {
        const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
        const loader = new GLTFLoader();
        const gltf = await new Promise<{ scene: ThreeTypes.Group }>((resolve, reject) => {
          loader.parse(buffer, '', resolve, reject);
        });
        rootObj = gltf.scene;
      } else if (ext === 'fbx') {
        const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
        rootObj = new FBXLoader().parse(buffer, '');
      } else {
        throw new Error(`Unsupported 3D format: .${ext}`);
      }

      if (cancelled) return;

      const scene = new THREE.Scene();
      const applySceneBg = (bg: StageBg) => {
        scene.background = new THREE.Color(
          bg === 'light' ? 0xf6f8fb : bg === 'dark' ? 0x111318 : 0x1a202c
        );
      };
      applySceneBg(stageBg);

      const width = Math.max(host.clientWidth, 300);
      const height = Math.max(host.clientHeight, 240);
      const camera = new THREE.PerspectiveCamera(45, width / height, 0.01, 10000);

      const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      host.innerHTML = '';
      host.appendChild(renderer.domElement);

      // Lighting rig
      const hemi = new THREE.HemisphereLight(0xffffff, 0x3b4252, 1.35);
      scene.add(hemi);
      const dir1 = new THREE.DirectionalLight(0xffffff, 1.6);
      dir1.position.set(1, 2, 1.4);
      scene.add(dir1);
      const dir2 = new THREE.DirectionalLight(0x9bb8ff, 0.65);
      dir2.position.set(-1.2, -0.5, -1);
      scene.add(dir2);

      // Normalize materials & compute stats
      const trackedMaterials: ThreeTypes.Material[] = [];
      let totalVerts = 0;
      let totalTris = 0;

      rootObj.traverse((child) => {
        const mesh = child as ThreeTypes.Mesh;
        if ((mesh.isMesh || (child as ThreeTypes.Points).isPoints) && mesh.geometry) {
          const pos = mesh.geometry.attributes.position;
          if (pos) totalVerts += pos.count;
          if (mesh.isMesh) {
            const idx = mesh.geometry.index;
            totalTris += idx ? Math.floor(idx.count / 3) : pos ? Math.floor(pos.count / 3) : 0;

            if (!mesh.material) {
              mesh.material = new THREE.MeshStandardMaterial({
                color: 0x7ea6d8,
                roughness: 0.45,
                metalness: 0.12,
              });
            }
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const m of mats) {
              trackedMaterials.push(m);
              if ('wireframe' in m) {
                (m as ThreeTypes.MeshStandardMaterial).wireframe = wireframe;
              }
            }
          }
        }
      });

      const rawBox = new THREE.Box3().setFromObject(rootObj);
      const rawSize = new THREE.Vector3();
      const rawCenter = new THREE.Vector3();
      rawBox.getSize(rawSize);
      rawBox.getCenter(rawCenter);

      // Center X/Z at 0 and sit Y base cleanly on y=0 grid plane
      rootObj.position.set(-rawCenter.x, -rawBox.min.y, -rawCenter.z);
      scene.add(rootObj);

      const fittedBox = new THREE.Box3().setFromObject(rootObj);
      const sphere = new THREE.Sphere();
      fittedBox.getBoundingSphere(sphere);
      const radius = Math.max(sphere.radius, 0.5);

      const gridSize = Math.pow(10, Math.ceil(Math.log10(radius * 4)));
      const grid = new THREE.GridHelper(gridSize, 20, 0x4b5563, 0x2d3340);
      grid.visible = showGrid;
      scene.add(grid);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.autoRotate = autoRotate;
      controls.autoRotateSpeed = 1.6;

      const resetCamera = () => {
        const dist = radius * 2.4;
        camera.near = Math.max(0.001, dist / 2000);
        camera.far = Math.max(1000, dist * 50);
        camera.updateProjectionMatrix();
        camera.position.set(dist * 0.72, sphere.center.y + dist * 0.55, dist * 0.72);
        controls.target.copy(sphere.center);
        controls.update();
      };
      resetCamera();

      controlsRef.current = {
        reset: resetCamera,
        setWireframe: (v) => {
          for (const m of trackedMaterials) {
            if ('wireframe' in m) {
              (m as ThreeTypes.MeshStandardMaterial).wireframe = v;
            }
          }
        },
        setGrid: (v) => {
          grid.visible = v;
        },
        setAutoRotate: (v) => {
          controls.autoRotate = v;
        },
        setBg: applySceneBg,
      };

      setStats({
        vertices: totalVerts,
        triangles: totalTris,
        dims: [
          Number(rawSize.x.toFixed(2)),
          Number(rawSize.y.toFixed(2)),
          Number(rawSize.z.toFixed(2)),
        ],
      });
      setLoading(false);

      resizeObs = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        camera.aspect = rect.width / rect.height;
        camera.updateProjectionMatrix();
        renderer.setSize(rect.width, rect.height);
      });
      resizeObs.observe(host);

      const animate = () => {
        if (cancelled) return;
        rafId = window.requestAnimationFrame(animate);
        controls.update();
        renderer.render(scene, camera);
      };
      animate();

      cleanupScene = () => {
        controlsRef.current = null;
        controls.dispose();
        rootObj.traverse((child) => {
          const m = child as ThreeTypes.Mesh;
          m.geometry?.dispose();
          if (m.material) {
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            mats.forEach((mat) => mat.dispose());
          }
        });
        grid.geometry.dispose();
        (grid.material as ThreeTypes.Material).dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    })().catch((err) => {
      if (cancelled) return;
      setError(err instanceof Error ? err.message : 'Failed to parse 3D model');
      setLoading(false);
    });

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      resizeObs?.disconnect();
      cleanupScene?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, tab.name, tab.buffer, tab.blob]);

  const handleDownload = () => {
    const mime = getMimeType(tab.name, 'model3d');
    downloadBlob(getTabBlob(tab, mime), tab.name, mime);
    onNotify(`Downloaded ${tab.name}`);
  };

  return (
    <div className="dv-3d-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group">
          <button
            type="button"
            className={`dv-btn ${wireframe ? 'is-active' : ''}`}
            onClick={() => setWireframe((v) => !v)}
          >
            <Box size={13} />
            <span>Wireframe</span>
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
            className={`dv-btn ${autoRotate ? 'is-active' : ''}`}
            onClick={() => setAutoRotate((v) => !v)}
          >
            <RotateCw size={13} />
            <span>Spin</span>
          </button>
          <button
            type="button"
            className="dv-btn"
            onClick={() => controlsRef.current?.reset()}
            title="Reset camera"
          >
            <RotateCcw size={13} />
            <span>Reset</span>
          </button>

          <span className="dv-divider-v" aria-hidden="true" />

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
              ? `${formatNumber(stats.triangles)} tris · ${formatNumber(stats.vertices)} verts · ${stats.dims.join('×')} · `
              : ''}
            {formatBytes(tab.size)}
          </span>
          <button type="button" className="dv-btn" onClick={handleDownload}>
            <Download size={13} />
            <span>Download</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      <div className="dv-3d-stage" ref={containerRef}>
        {loading && (
          <div className="dv-state-box">
            <div className="dv-spinner" />
            <span>Loading 3D viewport…</span>
          </div>
        )}
      </div>
    </div>
  );
}
