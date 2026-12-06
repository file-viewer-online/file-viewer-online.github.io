import '../styles/viewer-chrome.css';
import '../styles/media.css';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  Music,
  PictureInPicture2,
  Repeat,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ViewerProps } from '../types';
import { getTabBlob } from '../types';
import { downloadBlob, stripExtension } from '../utils/clipboard';
import { getMimeType } from '../utils/fileDetect';
import { formatBytes } from '../utils/formatBytes';

const SPEEDS = [0.5, 1, 1.25, 1.5, 2] as const;

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function MediaViewer({ tab, onNotify }: ViewerProps) {
  const isVideo = tab.kind === 'video';
  const mime = useMemo(() => getMimeType(tab.name, tab.kind), [tab.name, tab.kind]);

  const [blobUrl, setBlobUrl] = useState('');
  const [speed, setSpeed] = useState<number>(1);
  const [loop, setLoop] = useState(false);
  const [duration, setDuration] = useState<number | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const mediaRef = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const vizCanvasRef = useRef<HTMLCanvasElement>(null);
  const audioGraphRef = useRef<{
    ctx: AudioContext;
    analyser: AnalyserNode;
    sourceEl: HTMLMediaElement;
    rafId: number;
  } | null>(null);

  useEffect(() => {
    const blob = getTabBlob(tab, mime);
    const url = URL.createObjectURL(blob);
    setBlobUrl(url);
    setDuration(null);
    setDims(null);
    setMediaError(null);
    setSpeed(1);
    return () => {
      URL.revokeObjectURL(url);
      if (audioGraphRef.current) {
        if (audioGraphRef.current.rafId) {
          window.cancelAnimationFrame(audioGraphRef.current.rafId);
        }
        void audioGraphRef.current.ctx.close().catch(() => {});
        audioGraphRef.current = null;
      }
    };
  }, [tab.id, tab.buffer, tab.blob, mime]);

  useEffect(() => {
    const el = mediaRef.current;
    if (el) {
      el.playbackRate = speed;
      el.loop = loop;
    }
  }, [speed, loop, blobUrl]);

  const seekBy = (deltaSec: number, pauseFirst = false) => {
    const el = mediaRef.current;
    if (!el) return;
    if (pauseFirst && !el.paused) el.pause();
    const maxD = Number.isFinite(el.duration) ? el.duration : Infinity;
    el.currentTime = Math.max(0, Math.min(maxD, el.currentTime + deltaSec));
  };

  // Keyboard shortcuts for active video/audio playback
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = mediaRef.current;
      if (!el) return;

      if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        if (el.paused) void el.play();
        else el.pause();
      } else if (e.key === 'ArrowLeft' || e.key === 'j') {
        e.preventDefault();
        seekBy(-5);
      } else if (e.key === 'ArrowRight' || e.key === 'l') {
        e.preventDefault();
        seekBy(5);
      } else if (isVideo && e.key === ',') {
        e.preventDefault();
        seekBy(-1 / 30, true);
      } else if (isVideo && e.key === '.') {
        e.preventDefault();
        seekBy(1 / 30, true);
      } else if (e.key === 'm' || e.key === 'M') {
        el.muted = !el.muted;
      } else if (isVideo && (e.key === 'f' || e.key === 'F')) {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void el.requestFullscreen?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isVideo]);

  const handleAudioPlay = () => {
    if (isVideo) return;
    const el = mediaRef.current;
    const canvas = vizCanvasRef.current;
    if (!el || !canvas) return;

    if (!audioGraphRef.current || audioGraphRef.current.sourceEl !== el) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      try {
        const ctx = new Ctx();
        const src = ctx.createMediaElementSource(el);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        src.connect(analyser);
        analyser.connect(ctx.destination);
        audioGraphRef.current = { ctx, analyser, sourceEl: el, rafId: 0 };
      } catch {
        return;
      }
    }

    const graph = audioGraphRef.current;
    if (!graph) return;
    if (graph.ctx.state === 'suspended') {
      void graph.ctx.resume();
    }

    const bins = new Uint8Array(graph.analyser.frequencyBinCount);
    const draw = () => {
      const g = audioGraphRef.current;
      const c = vizCanvasRef.current;
      if (!g || !c) return;
      const ctx2d = c.getContext('2d');
      if (!ctx2d) return;

      g.analyser.getByteFrequencyData(bins);
      const w = c.width;
      const h = c.height;
      ctx2d.clearRect(0, 0, w, h);

      const barCount = Math.min(28, bins.length);
      const gap = 4;
      const barW = Math.max(4, (w - (barCount - 1) * gap) / barCount);
      ctx2d.fillStyle = getComputedStyle(c).getPropertyValue('--accent').trim() || '#126bcf';

      for (let i = 0; i < barCount; i += 1) {
        const val = bins[i] / 255;
        const bh = Math.max(3, Math.round(val * (h - 6)));
        const x = i * (barW + gap);
        const y = h - bh;
        ctx2d.beginPath();
        ctx2d.roundRect(x, y, barW, bh, 3);
        ctx2d.fill();
      }

      if (!el.paused && !el.ended) {
        g.rafId = window.requestAnimationFrame(draw);
      } else {
        g.rafId = 0;
      }
    };

    if (!graph.rafId) {
      graph.rafId = window.requestAnimationFrame(draw);
    }
  };

  const handleCaptureFrame = () => {
    const v = mediaRef.current as HTMLVideoElement | null;
    if (!v || !v.videoWidth || !v.videoHeight) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(v, 0, 0);
      canvas.toBlob((blob) => {
        if (!blob) return;
        const outName = `${stripExtension(tab.name)}-frame.png`;
        downloadBlob(blob, outName, 'image/png');
        onNotify(`Saved frame ${outName}`);
      }, 'image/png');
    } catch {
      onNotify('Could not capture frame from this video codec', 'warn');
    }
  };

  const handlePiP = async () => {
    const v = mediaRef.current as HTMLVideoElement | null;
    if (!v || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {
      onNotify('Picture-in-Picture unavailable', 'warn');
    }
  };

  const handleDownload = () => {
    downloadBlob(getTabBlob(tab, mime), tab.name, mime);
    onNotify(`Downloaded ${tab.name}`);
  };

  return (
    <div className="dv-media-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group">
          <div className="dv-segmented" role="group" aria-label="Playback speed">
            {SPEEDS.map((r) => (
              <button
                key={r}
                type="button"
                className={`dv-segmented-btn ${speed === r ? 'is-active' : ''}`}
                onClick={() => setSpeed(r)}
              >
                {r}x
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`dv-btn ${loop ? 'is-active' : ''}`}
            onClick={() => setLoop((v) => !v)}
            title="Toggle loop"
          >
            <Repeat size={13} />
            <span>Loop</span>
          </button>

          <span className="dv-divider-v" aria-hidden="true" />

          <button type="button" className="dv-btn" onClick={() => seekBy(-5)} title="Back 5s (←)">
            <SkipBack size={13} />
            <span>5s</span>
          </button>
          <button type="button" className="dv-btn" onClick={() => seekBy(5)} title="Forward 5s (→)">
            <span>5s</span>
            <SkipForward size={13} />
          </button>

          {isVideo && (
            <>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => seekBy(-1 / 30, true)}
                title="Previous frame (,)"
              >
                <ChevronLeft size={13} />
              </button>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => seekBy(1 / 30, true)}
                title="Next frame (.)"
              >
                <ChevronRight size={13} />
              </button>
            </>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {isVideo ? <Film size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} /> : null}
            {dims ? `${dims.w} × ${dims.h} · ` : ''}
            {duration !== null ? `${formatDuration(duration)} · ` : ''}
            {formatBytes(tab.size)}
          </span>
          {isVideo && dims && (
            <>
              <button
                type="button"
                className="dv-btn"
                onClick={handleCaptureFrame}
                title="Capture current frame as PNG"
              >
                <Camera size={13} />
                <span>Frame</span>
              </button>
              {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                <button
                  type="button"
                  className="dv-btn dv-btn--icon"
                  onClick={() => void handlePiP()}
                  title="Picture-in-Picture"
                >
                  <PictureInPicture2 size={13} />
                </button>
              )}
            </>
          )}
          <button type="button" className="dv-btn" onClick={handleDownload}>
            <Download size={13} />
            <span>Download</span>
          </button>
        </div>
      </div>

      {mediaError && (
        <div className="dv-banner-error">
          <span>{mediaError}</span>
        </div>
      )}

      {isVideo ? (
        <div className="dv-video-stage">
          {blobUrl && (
            <video
              ref={mediaRef as React.RefObject<HTMLVideoElement>}
              className="dv-video-el"
              src={blobUrl}
              controls
              playsInline
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (Number.isFinite(v.duration)) setDuration(v.duration);
                if (v.videoWidth && v.videoHeight) {
                  setDims({ w: v.videoWidth, h: v.videoHeight });
                }
              }}
              onError={() =>
                setMediaError(
                  `Your browser could not decode ${tab.name}. Download the file to play it locally.`
                )
              }
            />
          )}
        </div>
      ) : (
        <div className="dv-audio-stage">
          <div className="dv-audio-card">
            <div className="dv-audio-art" aria-hidden="true">
              <Music size={28} strokeWidth={1.6} />
            </div>
            <div className="dv-audio-title">{tab.name}</div>
            <div className="dv-audio-meta">
              {duration !== null ? `${formatDuration(duration)} · ` : ''}
              {formatBytes(tab.size)}
            </div>
            <canvas ref={vizCanvasRef} width={340} height={54} className="dv-audio-viz" />
            {blobUrl && (
              <audio
                ref={mediaRef as React.RefObject<HTMLAudioElement>}
                className="dv-audio-el"
                src={blobUrl}
                controls
                onPlay={handleAudioPlay}
                onLoadedMetadata={(e) => {
                  const a = e.currentTarget;
                  if (Number.isFinite(a.duration)) setDuration(a.duration);
                }}
                onError={() =>
                  setMediaError(
                    `Your browser could not decode ${tab.name}. Download the file to play it locally.`
                  )
                }
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
