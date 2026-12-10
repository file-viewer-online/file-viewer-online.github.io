import '../styles/viewer-chrome.css';
import '../styles/gpx.css';
import {
  ChevronDown,
  Download,
  List,
  MapPin,
  Maximize2,
  Mountain,
  Route,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import { useWorkspaceSidebarSlot } from '../components/WorkspaceSidebarContext';
import { getTabBlob, type ViewerProps } from '../types';
import { downloadBlob, stripExtension } from '../utils/clipboard';
import { decodeBuffer } from '../utils/encoding';
import { formatNumber } from '../utils/formatBytes';
import {
  gpxToCsv,
  gpxToGeoJson,
  parseGpxXml,
  type GpxPoint,
  type GpxWaypoint,
} from '../utils/gpxParser';

type MapBackdrop = 'map' | 'grid';
type ColorMode = 'solid' | 'elevation' | 'speed';

function lon2x(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * 256 * Math.pow(2, zoom);
}

function lat2y(lat: number, zoom: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  return (
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
    256 *
    Math.pow(2, zoom)
  );
}

function formatDuration(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec) || sec <= 0) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function lerpColor(t: number, mode: 'elevation' | 'speed'): string {
  const k = Math.max(0, Math.min(1, t));
  if (mode === 'elevation') {
    // Emerald (#0b7a3e) -> Amber (#d97706) -> Rust (#b91c1c)
    const r = k < 0.5 ? Math.round(11 + (217 - 11) * (k * 2)) : Math.round(217 + (185 - 217) * ((k - 0.5) * 2));
    const g = k < 0.5 ? Math.round(122 + (119 - 122) * (k * 2)) : Math.round(119 + (28 - 119) * ((k - 0.5) * 2));
    const b = k < 0.5 ? Math.round(62 + (6 - 62) * (k * 2)) : Math.round(6 + (28 - 6) * ((k - 0.5) * 2));
    return `rgb(${r},${g},${b})`;
  }
  // Blue (#126bcf) -> Teal (#0f766e) -> Orange (#c2410c)
  const r = k < 0.5 ? Math.round(18 + (15 - 18) * (k * 2)) : Math.round(15 + (194 - 15) * ((k - 0.5) * 2));
  const g = k < 0.5 ? Math.round(107 + (118 - 107) * (k * 2)) : Math.round(118 + (65 - 118) * ((k - 0.5) * 2));
  const b = k < 0.5 ? Math.round(207 + (110 - 207) * (k * 2)) : Math.round(110 + (12 - 110) * ((k - 0.5) * 2));
  return `rgb(${r},${g},${b})`;
}

export default function GpxViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
}: ViewerProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [backdrop, setBackdrop] = useState<MapBackdrop>('map');
  const [colorMode, setColorMode] = useState<ColorMode>('solid');
  const [hiddenSeries, setHiddenSeries] = useState<Set<string>>(() => new Set());
  const [hoverPoint, setHoverPoint] = useState<GpxPoint | null>(null);
  const [downloadOpen, setDownloadOpen] = useState(false);

  // Camera state: zoom + center lat/lon
  const [camera, setCamera] = useState<{ zoom: number; lat: number; lon: number }>({
    zoom: 12,
    lat: 37.7749,
    lon: -122.4194,
  });
  const [tileTick, setTileTick] = useState(0);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const tileCacheRef = useRef<Map<string, HTMLImageElement | 'loading' | 'error'>>(new Map());
  const dragRef = useRef<{ startX: number; startY: number; startLat: number; startLon: number } | null>(null);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const parsedResult = useMemo(() => {
    try {
      return { parsed: parseGpxXml(decoded.text), error: null as string | null };
    } catch (err) {
      return {
        parsed: null,
        error: err instanceof Error ? err.message : 'Failed to parse GPX file',
      };
    }
  }, [decoded.text]);

  const parsed = parsedResult.parsed;

  const slot = useWorkspaceSidebarSlot({
    label: 'Tracks',
    count: parsed ? parsed.tracks.length + parsed.routes.length + parsed.waypoints.length : undefined,
    available: Boolean(parsed),
    localOpen: sidebarOpen,
    setLocalOpen: setSidebarOpen,
  });

  const fitBounds = useCallback(() => {
    if (!parsed?.bounds) return;
    const { minLat, maxLat, minLon, maxLon } = parsed.bounds;
    const centerLat = (minLat + maxLat) / 2;
    const centerLon = (minLon + maxLon) / 2;

    const stage = stageRef.current;
    const w = Math.max(280, stage?.clientWidth ?? 800);
    const h = Math.max(220, stage?.clientHeight ?? 500);

    let zoom = 16;
    while (zoom > 2) {
      const dx = Math.abs(lon2x(maxLon, zoom) - lon2x(minLon, zoom));
      const dy = Math.abs(lat2y(minLat, zoom) - lat2y(maxLat, zoom));
      if (dx <= w * 0.78 && dy <= h * 0.76) break;
      zoom -= 0.25;
    }
    setCamera({ zoom: Math.max(2, Math.min(16, zoom)), lat: centerLat, lon: centerLon });
  }, [parsed]);

  useEffect(() => {
    setHiddenSeries(new Set());
    setHoverPoint(null);
    fitBounds();
  }, [tab.id, fitBounds]);

  useEffect(() => {
    if (!downloadOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setDownloadOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointer);
    return () => window.removeEventListener('pointerdown', onPointer);
  }, [downloadOpen]);

  // All visible elevation points concatenated for profile chart
  const profilePoints = useMemo(() => {
    if (!parsed) return [];
    const pts: GpxPoint[] = [];
    for (const trk of parsed.tracks) {
      if (hiddenSeries.has(trk.id)) continue;
      for (const pt of trk.points) pts.push(pt);
    }
    for (const rte of parsed.routes) {
      if (hiddenSeries.has(rte.id)) continue;
      for (const pt of rte.points) pts.push(pt);
    }
    return pts;
  }, [parsed, hiddenSeries]);

  const elevationExtent = useMemo(() => {
    let minE = Infinity;
    let maxE = -Infinity;
    let minD = Infinity;
    let maxD = -Infinity;
    for (const p of profilePoints) {
      if (p.distKm < minD) minD = p.distKm;
      if (p.distKm > maxD) maxD = p.distKm;
      if (p.ele !== null) {
        if (p.ele < minE) minE = p.ele;
        if (p.ele > maxE) maxE = p.ele;
      }
    }
    if (!Number.isFinite(minE) || !Number.isFinite(maxE)) return null;
    if (maxE - minE < 5) {
      minE -= 5;
      maxE += 5;
    }
    return {
      minE,
      maxE,
      minD: Number.isFinite(minD) ? minD : 0,
      maxD: Number.isFinite(maxD) && maxD > minD ? maxD : 1,
    };
  }, [profilePoints]);

  // Canvas render effect
  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    const renderMap = () => {
      const rect = stage.getBoundingClientRect();
      const w = Math.max(100, Math.floor(rect.width));
      const h = Math.max(100, Math.floor(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);

      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      ctx.fillStyle = isDark ? '#14171d' : '#f4f6fa';
      ctx.fillRect(0, 0, w, h);

      const tileZ = Math.max(1, Math.min(18, Math.round(camera.zoom)));
      const scaleFactor = Math.pow(2, camera.zoom - tileZ);
      const centerWorldX = lon2x(camera.lon, camera.zoom);
      const centerWorldY = lat2y(camera.lat, camera.zoom);
      const halfW = w / 2;
      const halfH = h / 2;

      const worldToScreen = (lat: number, lon: number) => ({
        x: lon2x(lon, camera.zoom) - centerWorldX + halfW,
        y: lat2y(lat, camera.zoom) - centerWorldY + halfH,
      });

      // Draw grid lines (always drawn cleanly beneath / when tiles unavailable)
      const gridStep = 64;
      ctx.strokeStyle = isDark ? 'rgba(236,238,242,0.06)' : 'rgba(22,24,29,0.06)';
      ctx.lineWidth = 1;
      const offX = ((-centerWorldX + halfW) % gridStep + gridStep) % gridStep;
      const offY = ((-centerWorldY + halfH) % gridStep + gridStep) % gridStep;
      ctx.beginPath();
      for (let x = offX; x < w; x += gridStep) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let y = offY; y < h; y += gridStep) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();

      // Optional OpenStreetMap raster tiles (fails silently if offline or blocked)
      if (backdrop === 'map') {
        const tilePixel = 256 * scaleFactor;
        const maxTile = Math.pow(2, tileZ);
        const minTx = Math.floor((centerWorldX - halfW) / tilePixel);
        const maxTx = Math.floor((centerWorldX + halfW) / tilePixel);
        const minTy = Math.max(0, Math.floor((centerWorldY - halfH) / tilePixel));
        const maxTy = Math.min(maxTile - 1, Math.floor((centerWorldY + halfH) / tilePixel));

        if ((maxTx - minTx + 1) * (maxTy - minTy + 1) <= 48) {
          for (let tx = minTx; tx <= maxTx; tx += 1) {
            const wrappedTx = ((tx % maxTile) + maxTile) % maxTile;
            for (let ty = minTy; ty <= maxTy; ty += 1) {
              const key = `${tileZ}/${wrappedTx}/${ty}`;
              const cached = tileCacheRef.current.get(key);
              if (cached && cached !== 'loading' && cached !== 'error') {
                const dx = tx * tilePixel - centerWorldX + halfW;
                const dy = ty * tilePixel - centerWorldY + halfH;
                ctx.save();
                if (isDark) ctx.filter = 'brightness(0.76) contrast(1.06) invert(0.92) hue-rotate(180deg)';
                ctx.drawImage(cached, dx, dy, tilePixel + 0.5, tilePixel + 0.5);
                ctx.restore();
              } else if (!cached) {
                tileCacheRef.current.set(key, 'loading');
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => {
                  tileCacheRef.current.set(key, img);
                  setTileTick((t) => t + 1);
                };
                img.onerror = () => {
                  tileCacheRef.current.set(key, 'error');
                };
                img.src = `https://tile.openstreetmap.org/${tileZ}/${wrappedTx}/${ty}.png`;
              }
            }
          }
        }
      }

      if (!parsed) {
        ctx.restore();
        return;
      }

      const drawPolyline = (pts: GpxPoint[], baseColor: string, isRoute: boolean) => {
        if (pts.length === 0) return;

        // Subtle casing for contrast against map tiles
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (isRoute) ctx.setLineDash([7, 5]);
        ctx.strokeStyle = isDark ? 'rgba(17,19,24,0.85)' : 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 5.5;
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const s = worldToScreen(p.lat, p.lon);
          if (idx === 0) ctx.moveTo(s.x, s.y);
          else ctx.lineTo(s.x, s.y);
        });
        ctx.stroke();

        if (colorMode === 'solid') {
          ctx.strokeStyle = baseColor;
          ctx.lineWidth = 3.2;
          ctx.stroke();
        } else {
          const minE = elevationExtent?.minE ?? 0;
          const spanE = Math.max(1, (elevationExtent?.maxE ?? 100) - minE);
          const maxSpd = Math.max(5, parsed.totalStats.maxSpeedKmh ?? 20);
          ctx.lineWidth = 3.4;
          for (let i = 1; i < pts.length; i += 1) {
            const p0 = worldToScreen(pts[i - 1].lat, pts[i - 1].lon);
            const p1 = worldToScreen(pts[i].lat, pts[i].lon);
            let t = 0.35;
            if (colorMode === 'elevation' && pts[i].ele !== null) {
              t = ((pts[i].ele as number) - minE) / spanE;
            } else if (colorMode === 'speed' && pts[i].speedKmh !== null) {
              t = (pts[i].speedKmh as number) / maxSpd;
            }
            ctx.strokeStyle = lerpColor(t, colorMode);
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.stroke();
          }
        }
        ctx.restore();
      };

      for (const trk of parsed.tracks) {
        if (hiddenSeries.has(trk.id)) continue;
        for (const seg of trk.segments) {
          drawPolyline(seg, trk.color, false);
        }
      }

      for (const rte of parsed.routes) {
        if (hiddenSeries.has(rte.id)) continue;
        drawPolyline(rte.points, rte.color, true);
      }

      // Start & End markers for first visible track/route
      if (profilePoints.length >= 1) {
        const startPt = worldToScreen(profilePoints[0].lat, profilePoints[0].lon);
        ctx.fillStyle = '#0b7a3e';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(startPt.x, startPt.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        if (profilePoints.length > 1) {
          const endPt = worldToScreen(
            profilePoints[profilePoints.length - 1].lat,
            profilePoints[profilePoints.length - 1].lon
          );
          ctx.fillStyle = '#d97706';
          ctx.beginPath();
          ctx.arc(endPt.x, endPt.y, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }

      // Waypoint pins
      ctx.font = '600 11px system-ui, -apple-system, sans-serif';
      for (const wpt of parsed.waypoints) {
        const sp = worldToScreen(wpt.lat, wpt.lon);
        if (sp.x < -40 || sp.x > w + 40 || sp.y < -40 || sp.y > h + 40) continue;
        ctx.fillStyle = '#126bcf';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        const label = wpt.name;
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = isDark ? 'rgba(23,26,33,0.88)' : 'rgba(255,255,255,0.92)';
        ctx.fillRect(sp.x + 8, sp.y - 10, tw + 10, 18);
        ctx.strokeStyle = isDark ? '#373e4d' : '#dfe3ea';
        ctx.lineWidth = 1;
        ctx.strokeRect(sp.x + 8, sp.y - 10, tw + 10, 18);
        ctx.fillStyle = isDark ? '#eceef2' : '#16181d';
        ctx.fillText(label, sp.x + 13, sp.y + 3);
      }

      // Synced hover pin from elevation profile
      if (hoverPoint) {
        const hp = worldToScreen(hoverPoint.lat, hoverPoint.lon);
        ctx.fillStyle = '#b91c1c';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      ctx.restore();
    };

    renderMap();
    const obs = new ResizeObserver(renderMap);
    obs.observe(stage);
    return () => obs.disconnect();
  }, [parsed, camera, backdrop, colorMode, hiddenSeries, hoverPoint, elevationExtent, profilePoints, tileTick]);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.55 : -0.55;
    setCamera((prev) => ({
      ...prev,
      zoom: Math.max(2, Math.min(18, prev.zoom + delta)),
    }));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startLat: camera.lat,
      startLon: camera.lon,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    const scale = 256 * Math.pow(2, camera.zoom);
    const dLon = (-dx / scale) * 360;
    const startY = lat2y(dragRef.current.startLat, camera.zoom) - dy;
    const n = Math.PI - (2 * Math.PI * startY) / scale;
    const nextLat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    setCamera((prev) => ({
      ...prev,
      lat: Math.max(-85, Math.min(85, nextLat)),
      lon: dragRef.current!.startLon + dLon,
    }));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const toggleSeries = (id: string) => {
    setHiddenSeries((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const focusWaypoint = (wpt: GpxWaypoint) => {
    setCamera((prev) => ({
      zoom: Math.max(13, prev.zoom),
      lat: wpt.lat,
      lon: wpt.lon,
    }));
  };

  const profileSvgData = useMemo(() => {
    if (!elevationExtent || profilePoints.length < 2) return null;
    const { minE, maxE, minD, maxD } = elevationExtent;
    const spanD = Math.max(0.001, maxD - minD);
    const spanE = Math.max(1, maxE - minE);

    const step = Math.max(1, Math.floor(profilePoints.length / 260));
    const sampled: GpxPoint[] = [];
    for (let i = 0; i < profilePoints.length; i += step) {
      if (profilePoints[i].ele !== null) sampled.push(profilePoints[i]);
    }
    const last = profilePoints[profilePoints.length - 1];
    if (last.ele !== null && sampled[sampled.length - 1] !== last) {
      sampled.push(last);
    }
    if (sampled.length < 2) return null;

    const coords = sampled.map((p) => {
      const x = ((p.distKm - minD) / spanD) * 1000;
      const y = 92 - (((p.ele as number) - minE) / spanE) * 82;
      return { x, y, pt: p };
    });

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');
    const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},96 L${coords[0].x.toFixed(1)},96 Z`;

    return { linePath, areaPath, coords, minE, maxE, minD, maxD };
  }, [elevationExtent, profilePoints]);

  const handleProfileMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!profileSvgData) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const targetDist =
      profileSvgData.minD + frac * (profileSvgData.maxD - profileSvgData.minD);

    // Binary search nearest point in profilePoints
    let lo = 0;
    let hi = profilePoints.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (profilePoints[mid].distKm < targetDist) lo = mid + 1;
      else hi = mid;
    }
    setHoverPoint(profilePoints[lo] ?? null);
  };

  const exportFile = (fmt: 'geojson' | 'csv' | 'gpx') => {
    setDownloadOpen(false);
    if (!parsed) return;
    const base = stripExtension(tab.name);
    if (fmt === 'geojson') {
      downloadBlob(gpxToGeoJson(parsed), `${base}.geojson`, 'application/geo+json;charset=utf-8');
      onNotify('Downloaded GeoJSON');
    } else if (fmt === 'csv') {
      downloadBlob(gpxToCsv(parsed), `${base}.csv`, 'text/csv;charset=utf-8');
      onNotify('Downloaded track points as CSV');
    } else {
      downloadBlob(getTabBlob(tab, 'application/gpx+xml'), tab.name, 'application/gpx+xml');
      onNotify(`Downloaded ${tab.name}`);
    }
  };

  const hoverSvgX =
    hoverPoint && profileSvgData
      ? ((hoverPoint.distKm - profileSvgData.minD) /
          Math.max(0.001, profileSvgData.maxD - profileSvgData.minD)) *
        1000
      : null;

  return (
    <div className="dv-gpx-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          {parsed && (
            <button
              type="button"
              className={`dv-btn ${slot.effectiveOpen ? 'is-active' : ''}`}
              onClick={slot.toggleSidebar}
            >
              <List size={13} />
              <span>Tracks &amp; Waypoints</span>
            </button>
          )}

          <div className="dv-segmented" role="group" aria-label="Map backdrop">
            <button
              type="button"
              className={`dv-segmented-btn ${backdrop === 'map' ? 'is-active' : ''}`}
              onClick={() => setBackdrop('map')}
            >
              Map
            </button>
            <button
              type="button"
              className={`dv-segmented-btn ${backdrop === 'grid' ? 'is-active' : ''}`}
              onClick={() => setBackdrop('grid')}
            >
              Grid
            </button>
          </div>

          <select
            className="dv-select"
            aria-label="Route color mode"
            value={colorMode}
            onChange={(e) => setColorMode(e.target.value as ColorMode)}
          >
            <option value="solid">Color: Solid</option>
            <option value="elevation">Color: Elevation</option>
            <option value="speed">Color: Speed</option>
          </select>

          <button type="button" className="dv-btn" onClick={fitBounds}>
            <Maximize2 size={13} />
            <span>Fit route</span>
          </button>
        </div>

        <div className="dv-toolbar-group">
          {parsed && (
            <span className="dv-stat-pill">
              {parsed.totalStats.distanceKm.toFixed(2)} km
              {parsed.totalStats.hasElevation
                ? ` · +${Math.round(parsed.totalStats.elevationGainM)} m / -${Math.round(
                    parsed.totalStats.elevationLossM
                  )} m`
                : ''}
              {parsed.totalStats.elapsedSec !== null
                ? ` · ${formatDuration(parsed.totalStats.elapsedSec)}`
                : ''}
            </span>
          )}

          <div className="dv-menu" ref={menuRef}>
            <button
              type="button"
              className="dv-btn"
              aria-haspopup="menu"
              aria-expanded={downloadOpen}
              disabled={!parsed}
              onClick={() => setDownloadOpen((v) => !v)}
            >
              <Download size={13} />
              <span>Export</span>
              <ChevronDown size={12} />
            </button>
            {downloadOpen && (
              <div className="dv-menu-pop" role="menu">
                <button type="button" role="menuitem" onClick={() => exportFile('geojson')}>
                  Download GeoJSON
                </button>
                <button type="button" role="menuitem" onClick={() => exportFile('csv')}>
                  Download points CSV
                </button>
                <button type="button" role="menuitem" onClick={() => exportFile('gpx')}>
                  Download original GPX
                </button>
              </div>
            )}
          </div>

          <span className="dv-divider-v" aria-hidden="true" />
          <FormatEncodingControls
            kind={tab.kind}
            encoding={tab.encoding}
            detectedEncoding={decoded.encoding}
            onChangeKind={(k) => onChangeKind(tab.id, k)}
            onChangeEncoding={(enc) => onChangeEncoding(tab.id, enc)}
          />
        </div>
      </div>

      {parsedResult.error && (
        <div className="dv-banner-error">
          <span>GPX parse error: {parsedResult.error}</span>
        </div>
      )}

      {!parsed ? (
        <div className="dv-state-box">
          <Route size={24} />
          <p>{parsedResult.error || 'Could not load GPX data.'}</p>
        </div>
      ) : (
        <div className="dv-gpx-body">
          {(slot.isPortaled || sidebarOpen) &&
            slot.renderSidebar(
              <aside className="dv-gpx-sidebar" aria-label="GPX tracks and waypoints">
                <div className="dv-gpx-sidebar-scroll">
                  {(parsed.metadata.name || parsed.metadata.author) && (
                    <div>
                      <h4 className="dv-gpx-sec-title">Route Info</h4>
                      {parsed.metadata.name && (
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{parsed.metadata.name}</div>
                      )}
                      {parsed.metadata.desc && (
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                          {parsed.metadata.desc}
                        </div>
                      )}
                      {parsed.metadata.author && (
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                          Author: {parsed.metadata.author}
                        </div>
                      )}
                    </div>
                  )}

                  {parsed.tracks.length > 0 && (
                    <div>
                      <h4 className="dv-gpx-sec-title">Tracks ({parsed.tracks.length})</h4>
                      <div className="dv-gpx-list">
                        {parsed.tracks.map((trk) => (
                          <label key={trk.id} className="dv-gpx-series-item">
                            <input
                              type="checkbox"
                              checked={!hiddenSeries.has(trk.id)}
                              onChange={() => toggleSeries(trk.id)}
                            />
                            <span className="dv-gpx-dot" style={{ background: trk.color }} />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {trk.name}
                            </span>
                            <span className="dv-gpx-series-meta">
                              {trk.stats.distanceKm.toFixed(1)} km
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {parsed.routes.length > 0 && (
                    <div>
                      <h4 className="dv-gpx-sec-title">Routes ({parsed.routes.length})</h4>
                      <div className="dv-gpx-list">
                        {parsed.routes.map((rte) => (
                          <label key={rte.id} className="dv-gpx-series-item">
                            <input
                              type="checkbox"
                              checked={!hiddenSeries.has(rte.id)}
                              onChange={() => toggleSeries(rte.id)}
                            />
                            <span className="dv-gpx-dot" style={{ background: rte.color }} />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {rte.name}
                            </span>
                            <span className="dv-gpx-series-meta">
                              {rte.stats.distanceKm.toFixed(1)} km
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {parsed.waypoints.length > 0 && (
                    <div>
                      <h4 className="dv-gpx-sec-title">Waypoints ({parsed.waypoints.length})</h4>
                      <div className="dv-gpx-list">
                        {parsed.waypoints.map((wpt, idx) => (
                          <button
                            key={idx}
                            type="button"
                            className="dv-gpx-wpt-btn"
                            onClick={() => focusWaypoint(wpt)}
                          >
                            <MapPin size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {wpt.name}
                            </span>
                            {wpt.ele !== null && (
                              <span className="dv-gpx-series-meta">{Math.round(wpt.ele)} m</span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </aside>
            )}

          <div className="dv-gpx-viewport">
            <div className="dv-gpx-map-stage" ref={stageRef}>
              <canvas
                ref={canvasRef}
                className="dv-gpx-canvas"
                aria-label="GPX route map"
                onWheel={handleWheel}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onDoubleClick={fitBounds}
              />
              <div className="dv-gpx-metrics-pill">
                {formatNumber(parsed.totalStats.pointCount)} pts
                {parsed.totalStats.avgSpeedKmh !== null
                  ? ` · Avg ${parsed.totalStats.avgSpeedKmh.toFixed(1)} km/h`
                  : ''}
                {parsed.totalStats.maxEleM !== null
                  ? ` · Peak ${Math.round(parsed.totalStats.maxEleM)} m`
                  : ''}
              </div>
            </div>

            {profileSvgData && (
              <section className="dv-gpx-elev-panel" aria-label="Elevation profile">
                <div className="dv-gpx-elev-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Mountain size={13} />
                    <strong>Elevation Profile</strong>
                  </span>
                  <span>
                    {hoverPoint ? (
                      <>
                        Dist <strong>{hoverPoint.distKm.toFixed(2)} km</strong> · Elev{' '}
                        <strong>
                          {hoverPoint.ele !== null ? `${Math.round(hoverPoint.ele)} m` : '—'}
                        </strong>
                        {hoverPoint.gradePct !== null
                          ? ` · Grade ${hoverPoint.gradePct.toFixed(1)}%`
                          : ''}
                        {hoverPoint.speedKmh !== null
                          ? ` · ${hoverPoint.speedKmh.toFixed(1)} km/h`
                          : ''}
                      </>
                    ) : (
                      `Min ${Math.round(profileSvgData.minE)} m · Max ${Math.round(
                        profileSvgData.maxE
                      )} m · Hover chart to scrub route`
                    )}
                  </span>
                </div>
                <svg
                  className="dv-gpx-elev-svg"
                  viewBox="0 0 1000 100"
                  preserveAspectRatio="none"
                  onMouseMove={handleProfileMove}
                  onMouseLeave={() => setHoverPoint(null)}
                >
                  <line x1="0" y1="20" x2="1000" y2="20" stroke="var(--border-hairline)" strokeDasharray="3 4" />
                  <line x1="0" y1="55" x2="1000" y2="55" stroke="var(--border-hairline)" strokeDasharray="3 4" />
                  <path d={profileSvgData.areaPath} fill="var(--accent)" opacity="0.18" />
                  <path d={profileSvgData.linePath} fill="none" stroke="var(--accent)" strokeWidth="2.2" />
                  {hoverSvgX !== null && (
                    <line
                      x1={hoverSvgX}
                      y1="0"
                      x2={hoverSvgX}
                      y2="100"
                      stroke="#b91c1c"
                      strokeWidth="1.5"
                    />
                  )}
                </svg>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
