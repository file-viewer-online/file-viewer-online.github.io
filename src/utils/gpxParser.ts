import { serializeDelimited } from './csvParser';

export interface GpxPoint {
  lat: number;
  lon: number;
  ele: number | null;
  timeMs: number | null;
  timeIso: string | null;
  distKm: number;
  speedKmh: number | null;
  gradePct: number | null;
}

export interface GpxTrackStats {
  distanceKm: number;
  elevationGainM: number;
  elevationLossM: number;
  minEleM: number | null;
  maxEleM: number | null;
  elapsedSec: number | null;
  movingSec: number | null;
  avgSpeedKmh: number | null;
  maxSpeedKmh: number | null;
  avgPaceMinPerKm: number | null;
  pointCount: number;
  hasElevation: boolean;
}

export interface GpxTrack {
  id: string;
  name: string;
  type?: string;
  color: string;
  segments: GpxPoint[][];
  points: GpxPoint[];
  stats: GpxTrackStats;
}

export interface GpxRoute {
  id: string;
  name: string;
  desc?: string;
  color: string;
  points: GpxPoint[];
  stats: GpxTrackStats;
}

export interface GpxWaypoint {
  lat: number;
  lon: number;
  ele: number | null;
  name: string;
  desc?: string;
  sym?: string;
  timeIso?: string;
}

export interface GpxBounds {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

export interface ParsedGpx {
  metadata: {
    name?: string;
    desc?: string;
    author?: string;
    time?: string;
  };
  tracks: GpxTrack[];
  routes: GpxRoute[];
  waypoints: GpxWaypoint[];
  bounds: GpxBounds | null;
  totalStats: GpxTrackStats;
}

const TRACK_COLORS = ['#126bcf', '#0b7a3e', '#d97706', '#0369a1', '#c2410c', '#0f766e'];
const ELEVATION_DEADBAND_M = 2.0;

function childrenByLocalName(parent: Element, local: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < parent.children.length; i += 1) {
    const ch = parent.children[i];
    if (ch.localName === local) out.push(ch);
  }
  return out;
}

function firstChildByLocalName(parent: Element, local: string): Element | null {
  for (let i = 0; i < parent.children.length; i += 1) {
    const ch = parent.children[i];
    if (ch.localName === local) return ch;
  }
  return null;
}

function childText(parent: Element, local: string): string | undefined {
  const el = firstChildByLocalName(parent, local);
  const txt = el?.textContent?.trim();
  return txt ? txt : undefined;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371.0088;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) *
      Math.cos(lat2 * toRad) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseRawPoints(ptElements: Element[]): Array<{
  lat: number;
  lon: number;
  ele: number | null;
  timeMs: number | null;
  timeIso: string | null;
}> {
  const pts: Array<{
    lat: number;
    lon: number;
    ele: number | null;
    timeMs: number | null;
    timeIso: string | null;
  }> = [];

  for (const el of ptElements) {
    const lat = Number.parseFloat(el.getAttribute('lat') ?? '');
    const lon = Number.parseFloat(el.getAttribute('lon') ?? '');
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const eleStr = childText(el, 'ele');
    const eleParsed = eleStr !== undefined ? Number.parseFloat(eleStr) : NaN;
    const ele = Number.isFinite(eleParsed) ? eleParsed : null;
    const timeIso = childText(el, 'time') ?? null;
    const timeMsRaw = timeIso ? Date.parse(timeIso) : NaN;
    const timeMs = Number.isFinite(timeMsRaw) ? timeMsRaw : null;
    pts.push({ lat, lon, ele, timeMs, timeIso });
  }
  return pts;
}

function enrichSegments(
  rawSegments: ReturnType<typeof parseRawPoints>[],
  cumulativeOffsetKm = 0
): { segments: GpxPoint[][]; points: GpxPoint[]; stats: GpxTrackStats } {
  const segments: GpxPoint[][] = [];
  const allPoints: GpxPoint[] = [];

  let totalDistKm = 0;
  let runningDistKm = cumulativeOffsetKm;
  let elevationGainM = 0;
  let elevationLossM = 0;
  let minEleM: number | null = null;
  let maxEleM: number | null = null;
  let movingSec = 0;
  let hasTimedMoving = false;
  let maxSpeedKmh = 0;
  let hasSpeed = false;
  let minTimeMs: number | null = null;
  let maxTimeMs: number | null = null;

  for (const rawSeg of rawSegments) {
    if (rawSeg.length === 0) continue;
    const segOut: GpxPoint[] = [];
    let anchorEle: number | null = null;

    for (let i = 0; i < rawSeg.length; i += 1) {
      const curr = rawSeg[i];
      if (curr.ele !== null) {
        if (minEleM === null || curr.ele < minEleM) minEleM = curr.ele;
        if (maxEleM === null || curr.ele > maxEleM) maxEleM = curr.ele;
        if (anchorEle === null) {
          anchorEle = curr.ele;
        } else {
          const deltaEle = curr.ele - anchorEle;
          if (deltaEle >= ELEVATION_DEADBAND_M) {
            elevationGainM += deltaEle;
            anchorEle = curr.ele;
          } else if (deltaEle <= -ELEVATION_DEADBAND_M) {
            elevationLossM += -deltaEle;
            anchorEle = curr.ele;
          }
        }
      }

      if (curr.timeMs !== null) {
        if (minTimeMs === null || curr.timeMs < minTimeMs) minTimeMs = curr.timeMs;
        if (maxTimeMs === null || curr.timeMs > maxTimeMs) maxTimeMs = curr.timeMs;
      }

      let speedKmh: number | null = null;
      let gradePct: number | null = null;

      if (i > 0) {
        const prev = rawSeg[i - 1];
        const stepKm = haversineKm(prev.lat, prev.lon, curr.lat, curr.lon);
        totalDistKm += stepKm;
        runningDistKm += stepKm;

        const stepM = stepKm * 1000;
        if (stepM >= 2 && curr.ele !== null && prev.ele !== null) {
          const rawGrade = ((curr.ele - prev.ele) / stepM) * 100;
          if (Number.isFinite(rawGrade)) {
            gradePct = Math.max(-45, Math.min(45, rawGrade));
          }
        }

        if (curr.timeMs !== null && prev.timeMs !== null && curr.timeMs > prev.timeMs) {
          const dtSec = (curr.timeMs - prev.timeMs) / 1000;
          if (dtSec > 0 && dtSec < 3600) {
            const spd = (stepKm / dtSec) * 3600;
            if (Number.isFinite(spd) && spd <= 350) {
              speedKmh = spd;
              hasSpeed = true;
              if (spd > maxSpeedKmh) maxSpeedKmh = spd;
              if (spd >= 0.5) {
                movingSec += dtSec;
                hasTimedMoving = true;
              }
            }
          }
        }
      }

      const pt: GpxPoint = {
        lat: curr.lat,
        lon: curr.lon,
        ele: curr.ele,
        timeMs: curr.timeMs,
        timeIso: curr.timeIso,
        distKm: runningDistKm,
        speedKmh,
        gradePct,
      };
      segOut.push(pt);
      allPoints.push(pt);
    }

    segments.push(segOut);
  }

  const elapsedSec =
    minTimeMs !== null && maxTimeMs !== null && maxTimeMs >= minTimeMs
      ? (maxTimeMs - minTimeMs) / 1000
      : null;

  const effectiveTimeSec =
    hasTimedMoving && movingSec > 0
      ? movingSec
      : elapsedSec !== null && elapsedSec > 0
      ? elapsedSec
      : null;

  const avgSpeedKmh =
    effectiveTimeSec !== null && totalDistKm > 0
      ? (totalDistKm / effectiveTimeSec) * 3600
      : null;

  const avgPaceMinPerKm =
    avgSpeedKmh !== null && avgSpeedKmh > 0.2 ? 60 / avgSpeedKmh : null;

  return {
    segments,
    points: allPoints,
    stats: {
      distanceKm: totalDistKm,
      elevationGainM,
      elevationLossM,
      minEleM,
      maxEleM,
      elapsedSec,
      movingSec: hasTimedMoving ? movingSec : null,
      avgSpeedKmh,
      maxSpeedKmh: hasSpeed ? maxSpeedKmh : null,
      avgPaceMinPerKm,
      pointCount: allPoints.length,
      hasElevation: minEleM !== null && maxEleM !== null,
    },
  };
}

export function parseGpxXml(xmlText: string): ParsedGpx {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const parseErr = doc.querySelector('parsererror');
  if (parseErr) {
    throw new Error('Invalid GPX XML syntax');
  }

  const root = doc.documentElement;
  if (!root || root.localName !== 'gpx') {
    throw new Error('Root element is not <gpx>');
  }

  const metaEl = firstChildByLocalName(root, 'metadata');
  const authorEl = metaEl ? firstChildByLocalName(metaEl, 'author') : null;
  const metadata = {
    name:
      (metaEl && childText(metaEl, 'name')) ??
      childText(root, 'name'),
    desc:
      (metaEl && childText(metaEl, 'desc')) ??
      childText(root, 'desc'),
    author: authorEl ? childText(authorEl, 'name') : undefined,
    time: metaEl ? childText(metaEl, 'time') : childText(root, 'time'),
  };

  let runningDistKm = 0;
  let colorIdx = 0;

  const tracks: GpxTrack[] = [];
  for (const [idx, trkEl] of childrenByLocalName(root, 'trk').entries()) {
    const rawSegs = childrenByLocalName(trkEl, 'trkseg').map((seg) =>
      parseRawPoints(childrenByLocalName(seg, 'trkpt'))
    );
    const enriched = enrichSegments(rawSegs, runningDistKm);
    if (enriched.points.length === 0) continue;
    runningDistKm += enriched.stats.distanceKm;
    tracks.push({
      id: `trk-${idx}`,
      name: childText(trkEl, 'name') || `Track ${idx + 1}`,
      type: childText(trkEl, 'type'),
      color: TRACK_COLORS[colorIdx++ % TRACK_COLORS.length],
      segments: enriched.segments,
      points: enriched.points,
      stats: enriched.stats,
    });
  }

  const routes: GpxRoute[] = [];
  for (const [idx, rteEl] of childrenByLocalName(root, 'rte').entries()) {
    const rawPts = parseRawPoints(childrenByLocalName(rteEl, 'rtept'));
    const enriched = enrichSegments([rawPts], runningDistKm);
    if (enriched.points.length === 0) continue;
    runningDistKm += enriched.stats.distanceKm;
    routes.push({
      id: `rte-${idx}`,
      name: childText(rteEl, 'name') || `Route ${idx + 1}`,
      desc: childText(rteEl, 'desc'),
      color: TRACK_COLORS[colorIdx++ % TRACK_COLORS.length],
      points: enriched.points,
      stats: enriched.stats,
    });
  }

  const waypoints: GpxWaypoint[] = [];
  for (const [idx, wptEl] of childrenByLocalName(root, 'wpt').entries()) {
    const lat = Number.parseFloat(wptEl.getAttribute('lat') ?? '');
    const lon = Number.parseFloat(wptEl.getAttribute('lon') ?? '');
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const eleStr = childText(wptEl, 'ele');
    const eleParsed = eleStr !== undefined ? Number.parseFloat(eleStr) : NaN;
    waypoints.push({
      lat,
      lon,
      ele: Number.isFinite(eleParsed) ? eleParsed : null,
      name: childText(wptEl, 'name') || `Waypoint ${idx + 1}`,
      desc: childText(wptEl, 'desc'),
      sym: childText(wptEl, 'sym'),
      timeIso: childText(wptEl, 'time'),
    });
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  const includeCoord = (lat: number, lon: number) => {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  };
  for (const trk of tracks) for (const pt of trk.points) includeCoord(pt.lat, pt.lon);
  for (const rte of routes) for (const pt of rte.points) includeCoord(pt.lat, pt.lon);
  for (const wpt of waypoints) includeCoord(wpt.lat, wpt.lon);

  const bounds =
    minLat <= maxLat && minLon <= maxLon
      ? { minLat, maxLat, minLon, maxLon }
      : null;

  // Aggregate stats across tracks & routes
  const allSeries = [...tracks, ...routes];
  let totalDist = 0;
  let totalGain = 0;
  let totalLoss = 0;
  let minEle: number | null = null;
  let maxEle: number | null = null;
  let movingSec = 0;
  let hasMoving = false;
  let maxSpd: number | null = null;
  let pointCount = 0;
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  for (const s of allSeries) {
    totalDist += s.stats.distanceKm;
    totalGain += s.stats.elevationGainM;
    totalLoss += s.stats.elevationLossM;
    pointCount += s.stats.pointCount;
    if (s.stats.minEleM !== null && (minEle === null || s.stats.minEleM < minEle)) {
      minEle = s.stats.minEleM;
    }
    if (s.stats.maxEleM !== null && (maxEle === null || s.stats.maxEleM > maxEle)) {
      maxEle = s.stats.maxEleM;
    }
    if (s.stats.movingSec !== null) {
      movingSec += s.stats.movingSec;
      hasMoving = true;
    }
    if (s.stats.maxSpeedKmh !== null && (maxSpd === null || s.stats.maxSpeedKmh > maxSpd)) {
      maxSpd = s.stats.maxSpeedKmh;
    }
    for (const pt of s.points) {
      if (pt.timeMs !== null) {
        if (firstTime === null || pt.timeMs < firstTime) firstTime = pt.timeMs;
        if (lastTime === null || pt.timeMs > lastTime) lastTime = pt.timeMs;
      }
    }
  }

  const elapsedSec =
    firstTime !== null && lastTime !== null && lastTime >= firstTime
      ? (lastTime - firstTime) / 1000
      : null;
  const effSec = hasMoving && movingSec > 0 ? movingSec : elapsedSec;
  const avgSpeedKmh =
    effSec !== null && effSec > 0 && totalDist > 0 ? (totalDist / effSec) * 3600 : null;
  const avgPaceMinPerKm =
    avgSpeedKmh !== null && avgSpeedKmh > 0.2 ? 60 / avgSpeedKmh : null;

  return {
    metadata,
    tracks,
    routes,
    waypoints,
    bounds,
    totalStats: {
      distanceKm: totalDist,
      elevationGainM: totalGain,
      elevationLossM: totalLoss,
      minEleM: minEle,
      maxEleM: maxEle,
      elapsedSec,
      movingSec: hasMoving ? movingSec : null,
      avgSpeedKmh,
      maxSpeedKmh: maxSpd,
      avgPaceMinPerKm,
      pointCount,
      hasElevation: minEle !== null && maxEle !== null,
    },
  };
}

export function gpxToGeoJson(parsed: ParsedGpx): string {
  const features: unknown[] = [];

  for (const trk of parsed.tracks) {
    const nonEmptySegs = trk.segments.filter((s) => s.length > 0);
    if (nonEmptySegs.length === 0) continue;
    features.push({
      type: 'Feature',
      properties: {
        name: trk.name,
        kind: 'track',
        type: trk.type,
        distanceKm: Number(trk.stats.distanceKm.toFixed(3)),
        elevationGainM: Math.round(trk.stats.elevationGainM),
      },
      geometry:
        nonEmptySegs.length === 1
          ? {
              type: 'LineString',
              coordinates: nonEmptySegs[0].map((p) =>
                p.ele !== null ? [p.lon, p.lat, p.ele] : [p.lon, p.lat]
              ),
            }
          : {
              type: 'MultiLineString',
              coordinates: nonEmptySegs.map((seg) =>
                seg.map((p) => (p.ele !== null ? [p.lon, p.lat, p.ele] : [p.lon, p.lat]))
              ),
            },
    });
  }

  for (const rte of parsed.routes) {
    if (rte.points.length === 0) continue;
    features.push({
      type: 'Feature',
      properties: {
        name: rte.name,
        kind: 'route',
        desc: rte.desc,
        distanceKm: Number(rte.stats.distanceKm.toFixed(3)),
      },
      geometry: {
        type: 'LineString',
        coordinates: rte.points.map((p) =>
          p.ele !== null ? [p.lon, p.lat, p.ele] : [p.lon, p.lat]
        ),
      },
    });
  }

  for (const wpt of parsed.waypoints) {
    features.push({
      type: 'Feature',
      properties: {
        name: wpt.name,
        kind: 'waypoint',
        desc: wpt.desc,
        sym: wpt.sym,
        time: wpt.timeIso,
      },
      geometry: {
        type: 'Point',
        coordinates: wpt.ele !== null ? [wpt.lon, wpt.lat, wpt.ele] : [wpt.lon, wpt.lat],
      },
    });
  }

  return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
}

export function gpxToCsv(parsed: ParsedGpx): string {
  const rows: string[][] = [
    ['series', 'segment', 'lat', 'lon', 'elevation_m', 'distance_km', 'speed_kmh', 'grade_pct', 'time_iso'],
  ];

  for (const trk of parsed.tracks) {
    trk.segments.forEach((seg, sIdx) => {
      for (const p of seg) {
        rows.push([
          trk.name,
          String(sIdx + 1),
          p.lat.toFixed(6),
          p.lon.toFixed(6),
          p.ele !== null ? p.ele.toFixed(1) : '',
          p.distKm.toFixed(4),
          p.speedKmh !== null ? p.speedKmh.toFixed(2) : '',
          p.gradePct !== null ? p.gradePct.toFixed(1) : '',
          p.timeIso ?? '',
        ]);
      }
    });
  }

  for (const rte of parsed.routes) {
    for (const p of rte.points) {
      rows.push([
        rte.name,
        '1',
        p.lat.toFixed(6),
        p.lon.toFixed(6),
        p.ele !== null ? p.ele.toFixed(1) : '',
        p.distKm.toFixed(4),
        p.speedKmh !== null ? p.speedKmh.toFixed(2) : '',
        p.gradePct !== null ? p.gradePct.toFixed(1) : '',
        p.timeIso ?? '',
      ]);
    }
  }

  return serializeDelimited(rows, ',');
}
