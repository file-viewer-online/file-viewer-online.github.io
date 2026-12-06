import { Download, Film, Music, Repeat } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ViewerProps } from '../types';
import { getTabBlob } from '../types';
import { downloadBlob } from '../utils/clipboard';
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
    };
  }, [tab.id, tab.buffer, tab.blob, mime]);

  useEffect(() => {
    const el = mediaRef.current;
    if (el) {
      el.playbackRate = speed;
      el.loop = loop;
    }
  }, [speed, loop, blobUrl]);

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
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {isVideo ? <Film size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} /> : null}
            {dims ? `${dims.w} × ${dims.h} · ` : ''}
            {duration !== null ? `${formatDuration(duration)} · ` : ''}
            {formatBytes(tab.size)}
          </span>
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
            {blobUrl && (
              <audio
                ref={mediaRef as React.RefObject<HTMLAudioElement>}
                className="dv-audio-el"
                src={blobUrl}
                controls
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
