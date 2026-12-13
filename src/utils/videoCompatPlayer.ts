import type { StrategyName, UnifiedPlayer } from 'avbridge';

export type CompatStrategy = StrategyName;
export type CompatVideoSession = UnifiedPlayer;

const COMPAT_VIDEO_EXTS = new Set([
  'mkv',
  'avi',
  'divx',
  'ts',
  'm2ts',
  'mts',
  'flv',
  'f4v',
  'wmv',
  'asf',
  'mpg',
  'mpeg',
  'vob',
  'rm',
  'rmvb',
]);

const COMPAT_ENCODINGS = new Set([
  'MPEG-TS Video',
  'AVI Video',
  'FLV Video',
  'ASF / WMV Video',
  'MPEG-PS Video',
  'RealMedia Video',
]);

const VIDEO_CODEC_LABELS: Record<string, string> = {
  h264: 'H.264',
  h265: 'HEVC',
  vp8: 'VP8',
  vp9: 'VP9',
  av1: 'AV1',
  mpeg4: 'MPEG-4',
  mpeg2: 'MPEG-2',
  mpeg1: 'MPEG-1',
  wmv3: 'WMV3',
  vc1: 'VC-1',
  rv40: 'RealVideo',
  rv30: 'RealVideo',
  rv20: 'RealVideo',
  rv10: 'RealVideo',
  theora: 'Theora',
  dv: 'DV',
  mjpeg: 'MJPEG',
  flv1: 'Sorenson',
  vp6f: 'VP6',
};

const AUDIO_CODEC_LABELS: Record<string, string> = {
  aac: 'AAC',
  ac3: 'AC-3',
  eac3: 'E-AC-3',
  dts: 'DTS',
  truehd: 'TrueHD',
  mp3: 'MP3',
  mp2: 'MP2',
  opus: 'Opus',
  vorbis: 'Vorbis',
  flac: 'FLAC',
  pcm: 'PCM',
  wmav2: 'WMA',
  wmapro: 'WMA Pro',
  cook: 'Cook',
};

export function needsCompatVideoPlayer(name: string, detectedEncoding?: string): boolean {
  if (detectedEncoding && COMPAT_ENCODINGS.has(detectedEncoding)) {
    return true;
  }
  const base = (name.split('/').pop() ?? name).toLowerCase().trim();
  const ext = base.includes('.') ? base.split('.').pop() ?? '' : '';
  return COMPAT_VIDEO_EXTS.has(ext);
}

export function formatCompatCodecLabel(videoCodec?: string, audioCodec?: string): string {
  const parts: string[] = [];
  if (videoCodec && videoCodec !== 'unknown') {
    const key = videoCodec.toLowerCase();
    parts.push(VIDEO_CODEC_LABELS[key] ?? videoCodec.toUpperCase());
  }
  if (audioCodec && audioCodec !== 'unknown') {
    const key = audioCodec.toLowerCase();
    parts.push(AUDIO_CODEC_LABELS[key] ?? audioCodec.toUpperCase());
  }
  return parts.join('/');
}

export function formatStrategyBadge(strategy: CompatStrategy | null): string {
  if (strategy === 'remux') return 'Remux';
  if (strategy === 'hybrid') return 'WebCodecs';
  if (strategy === 'fallback') return 'WASM';
  return '';
}

export async function createCompatVideoPlayer(
  source: File | Blob | string,
  target: HTMLVideoElement
): Promise<CompatVideoSession> {
  const base = typeof document !== 'undefined' ? document.baseURI : self.location.href;
  (globalThis as { AVBRIDGE_LIBAV_BASE?: string }).AVBRIDGE_LIBAV_BASE = new URL(
    './libav',
    base
  ).href.replace(/\/$/, '');

  const { createPlayer } = await import('avbridge');
  return await createPlayer({
    source,
    target,
    backgroundBehavior: 'pause',
  });
}
