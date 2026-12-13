import { Maximize2, Minimize2, Pause, Play, RotateCw, Volume2, VolumeX, X } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent, SyntheticEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface VideoOverlayControlsProps {
  videoEl: HTMLVideoElement | null;
  title: string;
  speed: number;
  onCycleSpeed: () => void;
  rotationAngle: 0 | 90 | -90;
  isOrientationActive: boolean;
  isFullscreen: boolean;
  isPortraitViewport: boolean;
  isAppleMobile: boolean;
  onToggleOrientation: () => void;
  onFlipAngle: () => void;
  onToggleFullscreen: () => void;
  onPlay?: () => void;
  onPause?: () => void;
  onSeek?: (timeSec: number) => void;
  durationOverride?: number | null;
  externalPlayerActive?: boolean;
}

function formatTime(sec: number): string {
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

export default function VideoOverlayControls({
  videoEl,
  title,
  speed,
  onCycleSpeed,
  rotationAngle,
  isOrientationActive,
  isFullscreen,
  isPortraitViewport,
  isAppleMobile,
  onToggleOrientation,
  onFlipAngle,
  onToggleFullscreen,
  onPlay,
  onPause,
  onSeek,
  durationOverride = null,
  externalPlayerActive = false,
}: VideoOverlayControlsProps) {
  const [isPlaying, setIsPlaying] = useState(() => (videoEl ? !videoEl.paused && !videoEl.ended : false));
  const [currentTime, setCurrentTime] = useState(() =>
    videoEl && Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0
  );
  const [duration, setDuration] = useState(() =>
    typeof durationOverride === 'number' && Number.isFinite(durationOverride) && durationOverride > 0
      ? durationOverride
      : videoEl && Number.isFinite(videoEl.duration)
      ? videoEl.duration
      : 0
  );
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [isMuted, setIsMuted] = useState(() => (videoEl ? videoEl.muted : false));
  const [volume, setVolume] = useState(() => (videoEl ? videoEl.volume : 1));
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isDragging, setIsDragging] = useState(false);

  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const isDraggingRef = useRef(false);
  const dragTargetTimeRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const durationOverrideRef = useRef(durationOverride);
  durationOverrideRef.current = durationOverride;
  const externalPlayerActiveRef = useRef(externalPlayerActive);
  externalPlayerActiveRef.current = externalPlayerActive;
  const onPlayRef = useRef(onPlay);
  onPlayRef.current = onPlay;
  const onPauseRef = useRef(onPause);
  onPauseRef.current = onPause;
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(
    (forcePlaying?: boolean) => {
      clearHideTimer();
      const playing = forcePlaying ?? isPlayingRef.current;
      if (!playing || isDraggingRef.current) return;
      hideTimerRef.current = window.setTimeout(() => {
        if (!isDraggingRef.current) {
          setControlsVisible(false);
        }
      }, 3000);
    },
    [clearHideTimer]
  );

  const revealControls = useCallback(
    (forcePlaying?: boolean) => {
      setControlsVisible(true);
      scheduleHide(forcePlaying);
    },
    [scheduleHide]
  );

  useEffect(() => {
    videoElRef.current = videoEl;
  }, [videoEl]);

  useEffect(() => {
    if (
      typeof durationOverride === 'number' &&
      Number.isFinite(durationOverride) &&
      durationOverride > 0
    ) {
      setDuration(durationOverride);
    }
  }, [durationOverride]);

  useEffect(() => {
    return () => {
      clearHideTimer();
    };
  }, [clearHideTimer]);

  useEffect(() => {
    if (!videoEl) return;

    const readBuffered = (): number => {
      if (!videoEl.buffered || videoEl.buffered.length === 0) return 0;
      try {
        return videoEl.buffered.end(videoEl.buffered.length - 1);
      } catch {
        return 0;
      }
    };

    const readEffectiveDuration = (): number | null => {
      const overrideD = durationOverrideRef.current;
      if (typeof overrideD === 'number' && Number.isFinite(overrideD) && overrideD > 0) {
        return overrideD;
      }
      if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
        return videoEl.duration;
      }
      return null;
    };

    const onPlayState = () => {
      const playing = !videoEl.paused && !videoEl.ended;
      setIsPlaying(playing);
      if (playing) {
        scheduleHide(true);
      } else {
        clearHideTimer();
        setControlsVisible(true);
      }
    };

    const onTime = () => {
      if (!isDraggingRef.current && Number.isFinite(videoEl.currentTime)) {
        setCurrentTime(videoEl.currentTime);
      }
      const d = readEffectiveDuration();
      if (d !== null) {
        setDuration(d);
      }
      setBufferedEnd(readBuffered());
    };

    const onVolume = () => {
      setIsMuted(videoEl.muted || videoEl.volume === 0);
      setVolume(videoEl.volume);
    };

    const onLoaded = () => {
      const d = readEffectiveDuration();
      if (d !== null) {
        setDuration(d);
      }
      if (Number.isFinite(videoEl.currentTime)) {
        setCurrentTime(videoEl.currentTime);
      }
      setBufferedEnd(readBuffered());
    };

    const onEmptied = () => {
      isDraggingRef.current = false;
      dragTargetTimeRef.current = null;
      setIsDragging(false);
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      setBufferedEnd(0);
      clearHideTimer();
      setControlsVisible(true);
    };

    if (!externalPlayerActive && !videoEl.getAttribute('src')) {
      onEmptied();
    } else {
      onLoaded();
      onVolume();
      onPlayState();
    }

    videoEl.addEventListener('play', onPlayState);
    videoEl.addEventListener('playing', onPlayState);
    videoEl.addEventListener('pause', onPlayState);
    videoEl.addEventListener('ended', onPlayState);
    videoEl.addEventListener('timeupdate', onTime);
    videoEl.addEventListener('seeked', onTime);
    videoEl.addEventListener('loadedmetadata', onLoaded);
    videoEl.addEventListener('durationchange', onLoaded);
    videoEl.addEventListener('progress', onTime);
    videoEl.addEventListener('volumechange', onVolume);
    videoEl.addEventListener('waiting', onTime);
    videoEl.addEventListener('canplay', onLoaded);
    videoEl.addEventListener('emptied', onEmptied);

    return () => {
      videoEl.removeEventListener('play', onPlayState);
      videoEl.removeEventListener('playing', onPlayState);
      videoEl.removeEventListener('pause', onPlayState);
      videoEl.removeEventListener('ended', onPlayState);
      videoEl.removeEventListener('timeupdate', onTime);
      videoEl.removeEventListener('seeked', onTime);
      videoEl.removeEventListener('loadedmetadata', onLoaded);
      videoEl.removeEventListener('durationchange', onLoaded);
      videoEl.removeEventListener('progress', onTime);
      videoEl.removeEventListener('volumechange', onVolume);
      videoEl.removeEventListener('waiting', onTime);
      videoEl.removeEventListener('canplay', onLoaded);
      videoEl.removeEventListener('emptied', onEmptied);
    };
  }, [videoEl, externalPlayerActive, clearHideTimer, scheduleHide]);

  const togglePlay = useCallback(() => {
    const el = videoElRef.current;
    if (!el) return;
    if (el.paused || el.ended) {
      if (onPlayRef.current) {
        onPlayRef.current();
      } else {
        void el.play().catch(() => {});
      }
      revealControls(true);
    } else {
      if (onPauseRef.current) {
        onPauseRef.current();
      } else {
        el.pause();
      }
      clearHideTimer();
      setControlsVisible(true);
    }
  }, [revealControls, clearHideTimer]);

  const toggleMute = useCallback(() => {
    const el = videoElRef.current;
    if (!el) return;
    if (el.muted || el.volume === 0) {
      el.muted = false;
      if (el.volume === 0) {
        el.volume = 1;
      }
    } else {
      el.muted = true;
    }
    revealControls();
  }, [revealControls]);

  const getRatioFromPointer = (clientX: number, clientY: number, el: HTMLDivElement): number => {
    const rect = el.getBoundingClientRect();
    let raw = 0;
    if (rotationAngle === 90) {
      raw = rect.height > 0 ? (clientY - rect.top) / rect.height : 0;
    } else if (rotationAngle === -90) {
      raw = rect.height > 0 ? (rect.bottom - clientY) / rect.height : 0;
    } else {
      raw = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
    }
    return Math.max(0, Math.min(1, raw));
  };

  const getEffectiveDuration = (): number => {
    const overrideD = durationOverrideRef.current;
    if (typeof overrideD === 'number' && Number.isFinite(overrideD) && overrideD > 0) {
      return overrideD;
    }
    const el = videoElRef.current;
    if (el && Number.isFinite(el.duration) && el.duration > 0) {
      return el.duration;
    }
    return duration;
  };

  const seekByRatio = (ratio: number, commitExternal = false) => {
    const el = videoElRef.current;
    const d = getEffectiveDuration();
    if (!el || !Number.isFinite(d) || d <= 0) return;
    const next = ratio * d;
    setCurrentTime(next);
    if (externalPlayerActiveRef.current) {
      dragTargetTimeRef.current = next;
      if (commitExternal) {
        dragTargetTimeRef.current = null;
        onSeekRef.current?.(next);
      }
      return;
    }
    el.currentTime = next;
  };

  const handleTrackPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic events
    }
    isDraggingRef.current = true;
    setIsDragging(true);
    clearHideTimer();
    setControlsVisible(true);
    seekByRatio(getRatioFromPointer(e.clientX, e.clientY, e.currentTarget), false);
  };

  const handleTrackPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    e.stopPropagation();
    seekByRatio(getRatioFromPointer(e.clientX, e.clientY, e.currentTarget), false);
  };

  const finishTrackDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
    isDraggingRef.current = false;
    setIsDragging(false);
    if (externalPlayerActiveRef.current && dragTargetTimeRef.current !== null) {
      const target = dragTargetTimeRef.current;
      dragTargetTimeRef.current = null;
      onSeekRef.current?.(target);
    }
    scheduleHide();
  };

  const stopBubble = (e: SyntheticEvent) => {
    e.stopPropagation();
  };

  const handleHitPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') {
      revealControls();
    }
  };

  const handleHitPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.pointerType === 'touch' || e.pointerType === 'pen') {
      if (controlsVisible && isPlaying) {
        clearHideTimer();
        setControlsVisible(false);
      } else {
        revealControls();
      }
      return;
    }
    togglePlay();
  };

  const progressPct = duration > 0 ? Math.max(0, Math.min(100, (currentTime / duration) * 100)) : 0;
  const bufferedPct = duration > 0 ? Math.max(0, Math.min(100, (bufferedEnd / duration) * 100)) : 0;
  const hideOverlay = !controlsVisible && isPlaying && !isDragging;
  const orientationText = isOrientationActive ? 'Portrait' : isPortraitViewport ? 'Landscape' : 'Rotate';

  return (
    <div className={`dv-vctrl-overlay ${hideOverlay ? 'is-hidden' : ''}`}>
      <div
        className="dv-vctrl-hitlayer"
        onPointerMove={handleHitPointerMove}
        onPointerUp={handleHitPointerUp}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onToggleFullscreen();
        }}
      />

      {(isFullscreen || rotationAngle !== 0) && (
        <div
          className="dv-vctrl-top"
          onPointerDown={stopBubble}
          onPointerUp={stopBubble}
          onClick={stopBubble}
        >
          <span className="dv-vctrl-title" title={title}>
            {title}
          </span>
          {isFullscreen && (
            <button
              type="button"
              className="dv-vctrl-btn"
              onClick={() => {
                onToggleFullscreen();
              }}
              aria-label="Exit fullscreen"
              title="Exit fullscreen (Esc / F)"
            >
              <X size={16} />
            </button>
          )}
        </div>
      )}

      <button
        type="button"
        className="dv-vctrl-center-btn"
        onPointerDown={stopBubble}
        onPointerUp={stopBubble}
        onClick={(e) => {
          e.stopPropagation();
          togglePlay();
        }}
        aria-label={isPlaying ? 'Pause' : 'Play'}
        title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
      >
        {isPlaying ? <Pause size={22} /> : <Play size={22} style={{ marginLeft: 2 }} />}
      </button>

      <div
        className="dv-vctrl-bottom"
        onPointerDown={stopBubble}
        onPointerUp={stopBubble}
        onClick={stopBubble}
      >
        <div
          className="dv-vctrl-track"
          role="slider"
          tabIndex={0}
          aria-label="Seek video"
          aria-valuemin={0}
          aria-valuemax={Math.max(0, Math.floor(duration))}
          aria-valuenow={Math.max(0, Math.floor(currentTime))}
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={finishTrackDrag}
          onPointerCancel={finishTrackDrag}
          onKeyDown={(e) => {
            const el = videoElRef.current;
            const effD = getEffectiveDuration();
            if (!el || !Number.isFinite(effD) || effD <= 0) return;
            const applySeek = (targetTime: number) => {
              const clamped = Math.max(0, Math.min(effD, targetTime));
              setCurrentTime(clamped);
              if (externalPlayerActiveRef.current) {
                onSeekRef.current?.(clamped);
              } else {
                el.currentTime = clamped;
              }
            };
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              applySeek(el.currentTime - 5);
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              applySeek(el.currentTime + 5);
            } else if (e.key === 'Home') {
              e.preventDefault();
              applySeek(0);
            } else if (e.key === 'End') {
              e.preventDefault();
              applySeek(effD);
            }
          }}
        >
          <div className="dv-vctrl-rail">
            <div className="dv-vctrl-buffered" style={{ width: `${bufferedPct}%` }} />
            <div className="dv-vctrl-progress" style={{ width: `${progressPct}%` }} />
          </div>
          <div className="dv-vctrl-thumb" style={{ left: `${progressPct}%` }} />
        </div>

        <div className="dv-vctrl-row">
          <div className="dv-vctrl-group">
            <button
              type="button"
              className="dv-vctrl-btn"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            >
              {isPlaying ? <Pause size={15} /> : <Play size={15} />}
            </button>
            <span className="dv-vctrl-time">
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
            <button
              type="button"
              className="dv-vctrl-btn"
              onClick={toggleMute}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              title={isMuted ? 'Unmute (M)' : 'Mute (M)'}
            >
              {isMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            {!isAppleMobile && rotationAngle === 0 && (
              <input
                type="range"
                className="dv-vctrl-vol"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                aria-label="Volume"
                onChange={(e) => {
                  const el = videoElRef.current;
                  if (!el) return;
                  const val = Number(e.currentTarget.value);
                  el.volume = val;
                  el.muted = val === 0;
                  revealControls();
                }}
              />
            )}
          </div>

          <div className="dv-vctrl-group">
            <button
              type="button"
              className="dv-vctrl-btn dv-vctrl-btn--pill"
              onClick={() => {
                onCycleSpeed();
                revealControls();
              }}
              aria-label="Playback speed"
              title="Cycle playback speed"
            >
              <span>{speed}x</span>
            </button>
            {rotationAngle !== 0 && (
              <button
                type="button"
                className="dv-vctrl-btn dv-vctrl-btn--pill"
                onClick={() => {
                  onFlipAngle();
                  revealControls();
                }}
                aria-label="Flip orientation"
                title="Flip 180°"
              >
                <RotateCw size={13} />
                <span>180°</span>
              </button>
            )}
            <button
              type="button"
              className={`dv-vctrl-btn dv-vctrl-btn--pill ${isOrientationActive ? 'is-active' : ''}`}
              onClick={() => {
                onToggleOrientation();
                revealControls();
              }}
              aria-label="Switch landscape and portrait"
              aria-pressed={isOrientationActive}
              title="Switch landscape / portrait (R)"
            >
              <RotateCw size={13} />
              <span>{orientationText}</span>
            </button>
            <button
              type="button"
              className="dv-vctrl-btn"
              onClick={() => {
                onToggleFullscreen();
              }}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              aria-pressed={isFullscreen}
              title={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'}
            >
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
