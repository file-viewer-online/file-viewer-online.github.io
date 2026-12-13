import '../styles/viewer-chrome.css';
import '../styles/media.css';
import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  Loader2,
  Maximize2,
  Minimize2,
  Music,
  PictureInPicture2,
  Repeat,
  RotateCw,
  SkipBack,
  SkipForward,
  Smartphone,
  X,
} from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import VideoOverlayControls from '../components/VideoOverlayControls';
import type { ViewerProps } from '../types';
import { getTabBlob } from '../types';
import { downloadBlob, stripExtension } from '../utils/clipboard';
import { getMimeType } from '../utils/fileDetect';
import { formatBytes } from '../utils/formatBytes';
import {
  registerActiveMediaReleaser,
  registerActiveMediaRestorer,
  resetMediaElement,
  revokeObjectUrlNow,
  scheduleRevokeObjectUrl,
} from '../utils/mediaTeardown';
import {
  isIsoBmffVideoFile,
  sniffMp4VideoCodec,
  type Mp4CodecInfo,
} from '../utils/mp4CodecSniff';
import {
  createCompatVideoPlayer,
  formatCompatCodecLabel,
  formatStrategyBadge,
  needsCompatVideoPlayer,
  type CompatStrategy,
  type CompatVideoSession,
} from '../utils/videoCompatPlayer';

const SPEEDS = [0.5, 1, 1.25, 1.5, 2] as const;

const OVERRIDDEN_MEDIA_PROPS = [
  'currentTime',
  'duration',
  'paused',
  'volume',
  'muted',
  'readyState',
  'seekable',
  'buffered',
  'playbackRate',
] as const;

function cleanupCompatVideoSurface(el: HTMLMediaElement | null): void {
  if (!el) return;
  for (const prop of OVERRIDDEN_MEDIA_PROPS) {
    if (Object.getOwnPropertyDescriptor(el, prop)) {
      try {
        delete (el as unknown as Record<string, unknown>)[prop];
      } catch {
        // Ignore descriptor cleanup errors
      }
    }
  }
  const parent = el.parentElement;
  if (parent) {
    const strayCanvases = parent.querySelectorAll(':scope > canvas');
    for (const c of strayCanvases) {
      c.remove();
    }
  }
  el.style.visibility = '';
}

type LockableScreenOrientation = ScreenOrientation & {
  lock?: (orientation: 'landscape' | 'portrait' | 'any') => Promise<void>;
  unlock?: () => void;
};

function isAppleMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
}

const playbackPositionCache = new Map<string, number>();

function rememberPlaybackPosition(posKey: string, timeSec: number, durationSec: number): void {
  if (
    !Number.isFinite(timeSec) ||
    !Number.isFinite(durationSec) ||
    timeSec <= 0.5 ||
    timeSec >= durationSec - 0.5
  ) {
    return;
  }
  if (playbackPositionCache.has(posKey)) {
    playbackPositionCache.delete(posKey);
  } else if (playbackPositionCache.size >= 40) {
    const oldest = playbackPositionCache.keys().next().value;
    if (oldest !== undefined) playbackPositionCache.delete(oldest);
  }
  playbackPositionCache.set(posKey, timeSec);
}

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

const MediaViewer = memo(function MediaViewer({
  tab,
  onNotify,
  onMediaBusyChange,
}: ViewerProps) {
  const isVideo = tab.kind === 'video';
  const mime = useMemo(() => getMimeType(tab.name, tab.kind), [tab.name, tab.kind]);
  const isAppleMobile = useMemo(() => isAppleMobileDevice(), []);
  const posKey = tab.workspacePath ? `ws:${tab.workspacePath}` : tab.id;

  const [speed, setSpeed] = useState<number>(1);
  const [loop, setLoop] = useState(false);
  const [duration, setDuration] = useState<number | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [codecInfo, setCodecInfo] = useState<Mp4CodecInfo | null>(null);
  const [compatStrategy, setCompatStrategy] = useState<CompatStrategy | null>(null);
  const [compatCodecLabel, setCompatCodecLabel] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [isMediaLoading, setIsMediaLoading] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [highFrameDrop, setHighFrameDrop] = useState(false);
  const [dropRatePct, setDropRatePct] = useState<number | null>(null);
  const [stalledCount, setStalledCount] = useState(0);
  const [perfHintDismissed, setPerfHintDismissed] = useState(false);
  const [webFullscreen, setWebFullscreen] = useState(false);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [rotationAngle, setRotationAngle] = useState<0 | 90 | -90>(0);
  const [nativeOrientationLocked, setNativeOrientationLocked] = useState(false);
  const [stageBox, setStageBox] = useState<{ w: number; h: number } | null>(null);
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const [isPortraitViewport, setIsPortraitViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );

  const mediaRef = useRef<(HTMLVideoElement & HTMLAudioElement) | null>(null);
  const activeMediaNodeRef = useRef<(HTMLVideoElement & HTMLAudioElement) | null>(null);
  const videoStageRef = useRef<HTMLDivElement | null>(null);
  const nativeOrientationLockedRef = useRef(false);
  const enteredFullscreenViaRotateRef = useRef(false);
  const nativeFsActiveRef = useRef(false);
  const nativeFsEnteredAtRef = useRef(0);
  const vizCanvasRef = useRef<HTMLCanvasElement>(null);
  const dropTimerRef = useRef<number | null>(null);
  const prevQualityRef = useRef<{ total: number; dropped: number } | null>(null);
  const audioGraphRef = useRef<{
    ctx: AudioContext;
    analyser: AnalyserNode;
    sourceEl: HTMLMediaElement;
    rafId: number;
  } | null>(null);

  const switchSeqRef = useRef(0);
  const switchTimerRef = useRef<number | null>(null);
  const switchRafRef = useRef<number | null>(null);
  const lastSwitchAtRef = useRef(0);
  const createdUrlRef = useRef<string | null>(null);
  const activeSrcRef = useRef<string | null>(null);
  const activePosKeyRef = useRef<string>(posKey);
  const codecAbortRef = useRef<AbortController | null>(null);
  const codecTimerRef = useRef<number | null>(null);
  const bridgePlayerRef = useRef<CompatVideoSession | null>(null);
  const bridgeStrategyRef = useRef<CompatStrategy | null>(null);
  const bridgeUnsubscribesRef = useRef<Array<() => void>>([]);
  const bridgeDestroyPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const hasPendingBridgeDestroyRef = useRef(false);
  const nativeFallbackAttemptedRef = useRef(false);
  const activeDurationRef = useRef<number | null>(null);
  const loopRef = useRef(loop);
  loopRef.current = loop;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const onMediaBusyChangeRef = useRef(onMediaBusyChange);
  onMediaBusyChangeRef.current = onMediaBusyChange;
  const mediaBusyRef = useRef(false);

  const isFullscreen = webFullscreen || nativeFullscreen;
  const isOrientationActive = rotationAngle !== 0 || nativeOrientationLocked;

  const setMediaBusy = useCallback((busy: boolean) => {
    if (mediaBusyRef.current === busy) return;
    mediaBusyRef.current = busy;
    onMediaBusyChangeRef.current?.(busy);
  }, []);

  const handleMediaRef = useCallback(
    (node: (HTMLVideoElement & HTMLAudioElement) | null) => {
      mediaRef.current = node;
      if (isVideo) {
        setVideoElement((prev) => (prev === node ? prev : node));
      }
      if (node) {
        activeMediaNodeRef.current = node;
      }
    },
    [isVideo]
  );

  const stopDropMonitor = useCallback(() => {
    if (dropTimerRef.current !== null) {
      window.clearInterval(dropTimerRef.current);
      dropTimerRef.current = null;
    }
  }, []);

  const unlockNativeOrientation = useCallback(() => {
    if (!nativeOrientationLockedRef.current) return;
    try {
      const orient = window.screen?.orientation as LockableScreenOrientation | undefined;
      orient?.unlock?.();
    } catch {
      // Ignore unlock failures on unsupported browsers
    }
    nativeOrientationLockedRef.current = false;
    setNativeOrientationLocked(false);
  }, []);

  const cancelPendingLoads = useCallback(() => {
    if (switchTimerRef.current !== null) {
      window.clearTimeout(switchTimerRef.current);
      switchTimerRef.current = null;
    }
    if (switchRafRef.current !== null) {
      window.cancelAnimationFrame(switchRafRef.current);
      switchRafRef.current = null;
    }
    if (codecTimerRef.current !== null) {
      window.clearTimeout(codecTimerRef.current);
      codecTimerRef.current = null;
    }
    if (codecAbortRef.current) {
      codecAbortRef.current.abort();
      codecAbortRef.current = null;
    }
  }, []);

  const teardownCurrentMedia = useCallback(
    (revokeImmediately = false) => {
      cancelPendingLoads();
      stopDropMonitor();

      const el = mediaRef.current ?? activeMediaNodeRef.current;
      const bridge = bridgePlayerRef.current;
      if (el && (activeSrcRef.current || bridge)) {
        const curTime = bridge ? bridge.getCurrentTime() : el.currentTime;
        const curDur = bridge ? bridge.getDuration() : el.duration;
        rememberPlaybackPosition(activePosKeyRef.current, curTime, curDur);
      }

      if (bridgeUnsubscribesRef.current.length > 0) {
        for (const unsub of bridgeUnsubscribesRef.current) {
          try {
            unsub();
          } catch {
            // Ignore unsubscribe errors
          }
        }
        bridgeUnsubscribesRef.current = [];
      }

      if (bridge) {
        bridgePlayerRef.current = null;
        bridgeStrategyRef.current = null;
        try {
          bridge.pause();
        } catch {
          // Best-effort mute before async destroy
        }
        hasPendingBridgeDestroyRef.current = true;
        const destroyPromise = bridgeDestroyPromiseRef.current
          .then(() => bridge.destroy().catch(() => {}))
          .finally(() => {
            if (bridgeDestroyPromiseRef.current === destroyPromise) {
              cleanupCompatVideoSurface(el);
              resetMediaElement(el);
              hasPendingBridgeDestroyRef.current = false;
            }
          });
        bridgeDestroyPromiseRef.current = destroyPromise;
      }

      activeSrcRef.current = null;
      if (!bridge) {
        cleanupCompatVideoSurface(el);
        resetMediaElement(el);
      }

      if (audioGraphRef.current) {
        if (audioGraphRef.current.rafId) {
          window.cancelAnimationFrame(audioGraphRef.current.rafId);
          audioGraphRef.current.rafId = 0;
        }
        const canvas = vizCanvasRef.current;
        const ctx2d = canvas?.getContext('2d');
        if (canvas && ctx2d) {
          ctx2d.clearRect(0, 0, canvas.width, canvas.height);
        }
      }

      if (createdUrlRef.current) {
        const urlToRevoke = createdUrlRef.current;
        createdUrlRef.current = null;
        if (revokeImmediately) {
          revokeObjectUrlNow(urlToRevoke);
        } else {
          scheduleRevokeObjectUrl(urlToRevoke, 120);
        }
      }

      setMediaBusy(false);
    },
    [cancelPendingLoads, stopDropMonitor, setMediaBusy]
  );

  const scheduleCodecSniff = useCallback(
    (seq: number, blob: Blob, name: string) => {
      if (!isVideo || !isIsoBmffVideoFile(name)) return;
      if (codecTimerRef.current !== null) {
        window.clearTimeout(codecTimerRef.current);
        codecTimerRef.current = null;
      }
      if (codecAbortRef.current) {
        codecAbortRef.current.abort();
        codecAbortRef.current = null;
      }

      codecTimerRef.current = window.setTimeout(() => {
        codecTimerRef.current = null;
        if (seq !== switchSeqRef.current) return;
        const ctrl = new AbortController();
        codecAbortRef.current = ctrl;
        void sniffMp4VideoCodec(blob, ctrl.signal).then((info) => {
          if (!ctrl.signal.aborted && seq === switchSeqRef.current) {
            setCodecInfo(info);
          }
        });
      }, 180);
    },
    [isVideo]
  );

  const startCompatPlayback = useCallback(
    async (
      seq: number,
      el: HTMLVideoElement,
      source: File | Blob | string,
      fileName: string,
      escalatedFromNative = false
    ) => {
      while (hasPendingBridgeDestroyRef.current) {
        await bridgeDestroyPromiseRef.current;
        if (seq !== switchSeqRef.current) return;
      }

      cleanupCompatVideoSurface(el);
      resetMediaElement(el);

      let resolveCreate!: () => void;
      const createGate = new Promise<void>((res) => {
        resolveCreate = res;
      });
      hasPendingBridgeDestroyRef.current = true;
      bridgeDestroyPromiseRef.current = createGate;

      let player: CompatVideoSession | null = null;
      try {
        try {
          player = await createCompatVideoPlayer(source, el);
        } catch (err) {
          if (seq !== switchSeqRef.current) {
            const partial = (err as { player?: CompatVideoSession }).player;
            if (partial) {
              await partial.destroy().catch(() => {});
            }
            cleanupCompatVideoSurface(el);
            resetMediaElement(el);
            return;
          }
          setIsMediaLoading(false);
          setMediaBusy(false);
          const msg = err instanceof Error && err.message ? ` (${err.message})` : '';
          setMediaError(
            `Your browser could not decode ${fileName}${msg}. Download the file to play it locally.`
          );
          return;
        }

        if (seq !== switchSeqRef.current) {
          try {
            await player.destroy();
          } catch {
            // Ignore stale player destroy errors
          }
          cleanupCompatVideoSurface(el);
          resetMediaElement(el);
          return;
        }

        bridgePlayerRef.current = player;
        activePosKeyRef.current = posKey;
      } finally {
        if (bridgeDestroyPromiseRef.current === createGate) {
          hasPendingBridgeDestroyRef.current = false;
        }
        resolveCreate();
      }

      if (escalatedFromNative && player.getDiagnostics().strategy === 'native') {
        try {
          await player.setStrategy('fallback', 'native <video> decode failed');
        } catch (err) {
          if (seq !== switchSeqRef.current) return;
          teardownCurrentMedia(false);
          setIsMediaLoading(false);
          setMediaBusy(false);
          const msg = err instanceof Error && err.message ? ` (${err.message})` : '';
          setMediaError(
            `Your browser could not decode ${fileName}${msg}. Download the file to play it locally.`
          );
          return;
        }
        if (seq !== switchSeqRef.current) return;
      }

      const syncSnapshot = () => {
        if (seq !== switchSeqRef.current || bridgePlayerRef.current !== player || !player) {
          return;
        }
        const diag = player.getDiagnostics();
        const strat = diag.strategy === 'pending' ? null : diag.strategy;
        bridgeStrategyRef.current = strat;
        setCompatStrategy(strat);
        if (diag.width && diag.height) {
          setDims({ w: diag.width, h: diag.height });
        }
        const label = formatCompatCodecLabel(diag.videoCodec, diag.audioCodec);
        if (label) {
          setCompatCodecLabel(label);
        }
        const d = player.getDuration();
        if (Number.isFinite(d) && d > 0) {
          activeDurationRef.current = d;
          setDuration(d);
        }
      };

      syncSnapshot();

      const unsubs: Array<() => void> = [];
      unsubs.push(
        player.on('strategy', ({ strategy }) => {
          if (seq !== switchSeqRef.current) return;
          bridgeStrategyRef.current = strategy;
          setCompatStrategy(strategy);
        }),
        player.on('strategychange', ({ to }) => {
          if (seq !== switchSeqRef.current) return;
          bridgeStrategyRef.current = to;
          setCompatStrategy(to);
        }),
        player.on('tracks', ({ video, audio }) => {
          if (seq !== switchSeqRef.current) return;
          const vt = video[0];
          const at = audio[0];
          if (vt && vt.width > 0 && vt.height > 0) {
            setDims({ w: vt.width, h: vt.height });
          }
          const label = formatCompatCodecLabel(vt?.codec, at?.codec);
          if (label) {
            setCompatCodecLabel(label);
          }
        }),
        player.on('timeupdate', () => {
          if (seq !== switchSeqRef.current) return;
          const s = bridgeStrategyRef.current;
          if (s === 'hybrid' || s === 'fallback') {
            el.dispatchEvent(new Event('timeupdate'));
          }
        }),
        player.on('ended', () => {
          if (seq !== switchSeqRef.current) return;
          stopDropMonitor();
          setMediaBusy(false);
          if (loopRef.current && player) {
            void player
              .seek(0)
              .then(() => player?.play())
              .catch(() => {});
          } else {
            const s = bridgeStrategyRef.current;
            if (s === 'hybrid' || s === 'fallback') {
              el.dispatchEvent(new Event('ended'));
            }
          }
        }),
        player.on('error', (err) => {
          if (seq !== switchSeqRef.current) return;
          setIsMediaLoading(false);
          setMediaBusy(false);
          const msg = err?.message ? ` (${err.message})` : '';
          setMediaError(
            `Your browser could not decode ${fileName}${msg}. Download the file to play it locally.`
          );
        })
      );
      bridgeUnsubscribesRef.current = unsubs;

      try {
        el.playbackRate = speedRef.current;
        el.loop = loopRef.current;
      } catch {
        // Ignore rate/loop setter failures on synthetic strategy descriptors
      }

      const d = player.getDuration();
      const savedPos = playbackPositionCache.get(posKey);
      const validSaved =
        savedPos !== undefined &&
        Number.isFinite(d) &&
        d > 0 &&
        savedPos > 0.5 &&
        savedPos < d - 0.5
          ? savedPos
          : null;

      if (bridgeStrategyRef.current === 'remux') {
        await player.seek(validSaved ?? 0).catch(() => {});
      } else if (validSaved !== null) {
        await player.seek(validSaved).catch(() => {});
      }

      if (seq !== switchSeqRef.current) return;
      syncSnapshot();
      setIsMediaLoading(false);
      setMediaBusy(!el.paused && !el.ended);
      try {
        el.dispatchEvent(new Event('durationchange'));
      } catch {
        // Ignore dispatch failures if element is detached
      }
    },
    [posKey, setMediaBusy, stopDropMonitor, teardownCurrentMedia]
  );

  useEffect(() => {
    const unregisterRelease = registerActiveMediaReleaser(() => {
      switchSeqRef.current += 1;
      teardownCurrentMedia(false);
      setIsMediaLoading(true);
    });
    const unregisterRestore = registerActiveMediaRestorer(() => {
      if (
        !activeSrcRef.current &&
        !bridgePlayerRef.current &&
        !hasPendingBridgeDestroyRef.current &&
        switchTimerRef.current === null &&
        switchRafRef.current === null
      ) {
        setReloadNonce((n) => n + 1);
      }
    });
    return () => {
      unregisterRelease();
      unregisterRestore();
    };
  }, [teardownCurrentMedia]);

  useLayoutEffect(() => {
    return () => {
      switchSeqRef.current += 1;
      teardownCurrentMedia(false);
      unlockNativeOrientation();
      if (audioGraphRef.current) {
        if (audioGraphRef.current.rafId) {
          window.cancelAnimationFrame(audioGraphRef.current.rafId);
          audioGraphRef.current.rafId = 0;
        }
        void audioGraphRef.current.ctx.close().catch(() => {});
        audioGraphRef.current = null;
      }
      activeMediaNodeRef.current = null;
    };
  }, [teardownCurrentMedia, unlockNativeOrientation]);

  useLayoutEffect(() => {
    const seq = ++switchSeqRef.current;
    teardownCurrentMedia(false);

    nativeFallbackAttemptedRef.current = false;
    activeDurationRef.current = null;
    setDuration(null);
    setDims(null);
    setCodecInfo(null);
    setCompatStrategy(null);
    setCompatCodecLabel(null);
    setMediaError(null);
    setIsMediaLoading(true);
    setSpeed(1);
    speedRef.current = 1;
    setHighFrameDrop(false);
    setDropRatePct(null);
    setStalledCount(0);
    setPerfHintDismissed(false);
    prevQualityRef.current = null;

    const inNativeFs = Boolean(
      videoStageRef.current && document.fullscreenElement === videoStageRef.current
    );
    setNativeFullscreen(inNativeFs);
    if (!inNativeFs) {
      setWebFullscreen(false);
      setRotationAngle(0);
      setStageBox(null);
      enteredFullscreenViaRotateRef.current = false;
      nativeFsActiveRef.current = false;
      nativeFsEnteredAtRef.current = 0;
      unlockNativeOrientation();
    }

    const compatRequired = isVideo && needsCompatVideoPlayer(tab.name, tab.detectedEncoding);
    const compatSource: File | Blob | string | null = compatRequired
      ? tab.streamUrl ??
        tab.blob ??
        (tab.buffer.byteLength > 0 ? new File([tab.buffer], tab.name, { type: mime }) : null)
      : null;

    let src = '';
    if (!compatRequired) {
      if (tab.streamUrl) {
        src = tab.streamUrl;
      } else if (tab.blob) {
        // Preserve zero-copy File backing while ensuring explicit media MIME type for WebKit
        const srcBlob =
          tab.blob.type && tab.blob.type !== 'application/octet-stream'
            ? tab.blob
            : tab.blob.slice(0, tab.blob.size, mime);
        const createdUrl = URL.createObjectURL(srcBlob);
        createdUrlRef.current = createdUrl;
        src = createdUrl;
      } else {
        const createdUrl = URL.createObjectURL(new Blob([tab.buffer], { type: mime }));
        createdUrlRef.current = createdUrl;
        src = createdUrl;
      }
    }

    const assignSource = () => {
      if (seq !== switchSeqRef.current) return;
      const el = mediaRef.current ?? activeMediaNodeRef.current;
      if (!el) return;

      if (compatRequired && compatSource) {
        activePosKeyRef.current = posKey;
        setMediaBusy(true);
        void startCompatPlayback(seq, el as HTMLVideoElement, compatSource, tab.name);
        return;
      }

      const startNative = () => {
        if (seq !== switchSeqRef.current) return;
        if (hasPendingBridgeDestroyRef.current) {
          void bridgeDestroyPromiseRef.current.then(startNative);
          return;
        }
        cleanupCompatVideoSurface(el);
        activeSrcRef.current = src;
        activePosKeyRef.current = posKey;
        el.preload = 'metadata';
        el.playbackRate = speedRef.current;
        el.loop = loopRef.current;
        setMediaBusy(true);
        el.src = src;
        try {
          el.load();
        } catch {
          // Ignore load errors during source switch
        }
      };

      startNative();
    };

    const now = performance.now();
    const rapid = now - lastSwitchAtRef.current < 320;
    lastSwitchAtRef.current = now;

    if (rapid) {
      switchTimerRef.current = window.setTimeout(() => {
        switchTimerRef.current = null;
        assignSource();
      }, 80);
    } else {
      switchRafRef.current = window.requestAnimationFrame(() => {
        switchRafRef.current = null;
        assignSource();
      });
    }

    return () => {
      cancelPendingLoads();
    };
  }, [
    tab.id,
    tab.name,
    tab.detectedEncoding,
    tab.buffer,
    tab.blob,
    tab.streamUrl,
    isVideo,
    mime,
    posKey,
    reloadNonce,
    teardownCurrentMedia,
    startCompatPlayback,
    cancelPendingLoads,
    unlockNativeOrientation,
    setMediaBusy,
  ]);

  useEffect(() => {
    const el = mediaRef.current ?? activeMediaNodeRef.current;
    if (el) {
      el.playbackRate = speed;
      el.loop = loop;
    }
  }, [speed, loop]);

  useEffect(() => {
    const onResize = () => {
      const portrait = window.innerHeight > window.innerWidth;
      setIsPortraitViewport(portrait);
      if (webFullscreen && rotationAngle !== 0 && !portrait) {
        setRotationAngle(0);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [webFullscreen, rotationAngle]);

  useEffect(() => {
    const onFullscreenChange = () => {
      const stageEl = videoStageRef.current;
      const active = Boolean(stageEl && document.fullscreenElement === stageEl);
      setNativeFullscreen(active);
      if (active) {
        nativeFsActiveRef.current = true;
        nativeFsEnteredAtRef.current = Date.now();
        return;
      }
      const wasActive = nativeFsActiveRef.current;
      const elapsed = Date.now() - nativeFsEnteredAtRef.current;
      nativeFsActiveRef.current = false;
      nativeFsEnteredAtRef.current = 0;
      if (nativeOrientationLockedRef.current) {
        unlockNativeOrientation();
      }
      // Only mirror OS fullscreen exit back to webFullscreen when the user actually held OS fullscreen (e.g. Esc in real Chrome), NOT on immediate (< 250ms) headless/sandbox host revocations
      if (wasActive && elapsed >= 250) {
        setWebFullscreen(false);
        if (enteredFullscreenViaRotateRef.current || window.innerHeight > window.innerWidth) {
          setRotationAngle(0);
        }
        enteredFullscreenViaRotateRef.current = false;
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, [unlockNativeOrientation]);

  useEffect(() => {
    if (rotationAngle === 0 || webFullscreen) return;
    const stageEl = videoStageRef.current;
    if (!stageEl || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width <= 0 || height <= 0) return;
      setStageBox((prev) =>
        prev && Math.abs(prev.w - width) <= 0.5 && Math.abs(prev.h - height) <= 0.5
          ? prev
          : { w: width, h: height }
      );
    });
    observer.observe(stageEl);
    return () => observer.disconnect();
  }, [rotationAngle, webFullscreen]);

  const handleCycleSpeed = useCallback(() => {
    setSpeed((curr) => {
      const idx = SPEEDS.indexOf(curr as (typeof SPEEDS)[number]);
      return SPEEDS[(idx + 1) % SPEEDS.length];
    });
  }, []);

  const handleNativeIosFullscreen = useCallback(() => {
    const el = (mediaRef.current ?? activeMediaNodeRef.current) as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;
    if (!el) return;
    setWebFullscreen(false);
    setRotationAngle(0);
    enteredFullscreenViaRotateRef.current = false;
    nativeFsActiveRef.current = false;
    nativeFsEnteredAtRef.current = 0;
    el.webkitEnterFullscreen?.();
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    if (isFullscreen) {
      unlockNativeOrientation();
      nativeFsActiveRef.current = false;
      nativeFsEnteredAtRef.current = 0;
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
      setWebFullscreen(false);
      setNativeFullscreen(false);
      if (enteredFullscreenViaRotateRef.current || window.innerHeight > window.innerWidth) {
        setRotationAngle(0);
      }
      enteredFullscreenViaRotateRef.current = false;
      return;
    }

    enteredFullscreenViaRotateRef.current = false;
    setWebFullscreen(true);

    if (!isAppleMobile) {
      const stageEl = videoStageRef.current;
      if (
        stageEl &&
        document.fullscreenEnabled &&
        typeof stageEl.requestFullscreen === 'function'
      ) {
        void stageEl.requestFullscreen().catch(() => {});
      }
    }
  }, [isAppleMobile, isFullscreen, unlockNativeOrientation]);

  const handleToggleOrientation = useCallback(async () => {
    if (nativeOrientationLockedRef.current) {
      unlockNativeOrientation();
      if (enteredFullscreenViaRotateRef.current) {
        setWebFullscreen(false);
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        }
        enteredFullscreenViaRotateRef.current = false;
      }
      return;
    }

    if (rotationAngle !== 0) {
      setRotationAngle(0);
      if (enteredFullscreenViaRotateRef.current && isFullscreen) {
        setWebFullscreen(false);
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        }
        enteredFullscreenViaRotateRef.current = false;
      }
      return;
    }

    const isPortrait = window.innerHeight > window.innerWidth;
    if (isPortrait) {
      if (!isFullscreen) {
        enteredFullscreenViaRotateRef.current = true;
        setWebFullscreen(true);
      }

      const stageEl = videoStageRef.current;
      const hasCoarsePointer = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
      if (
        !isAppleMobile &&
        hasCoarsePointer &&
        stageEl &&
        document.fullscreenEnabled &&
        typeof stageEl.requestFullscreen === 'function'
      ) {
        const orient = window.screen?.orientation as LockableScreenOrientation | undefined;
        if (typeof orient?.lock === 'function') {
          try {
            if (document.fullscreenElement !== stageEl) {
              await stageEl.requestFullscreen();
            }
            if (document.fullscreenElement === stageEl) {
              await orient.lock('landscape');
              nativeOrientationLockedRef.current = true;
              setNativeOrientationLocked(true);
              return;
            }
          } catch {
            // Keep webFullscreen active and fall through seamlessly to CSS rotation
          }
        }
      }

      setRotationAngle(90);
      return;
    }

    if (!webFullscreen) {
      const rect = videoStageRef.current?.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        setStageBox({ w: rect.width, h: rect.height });
      }
    }
    setRotationAngle(90);
  }, [
    isAppleMobile,
    isFullscreen,
    rotationAngle,
    unlockNativeOrientation,
    webFullscreen,
  ]);

  const handleFlipAngle = useCallback(() => {
    setRotationAngle((prev) => (prev === 90 ? -90 : prev === -90 ? 90 : 0));
  }, []);

  const handlePlayControl = useCallback(() => {
    const bridge = bridgePlayerRef.current;
    if (bridge) {
      void bridge.play().catch(() => {});
      return;
    }
    const el = mediaRef.current ?? activeMediaNodeRef.current;
    if (el) {
      void el.play().catch(() => {});
    }
  }, []);

  const handlePauseControl = useCallback(() => {
    const bridge = bridgePlayerRef.current;
    if (bridge) {
      bridge.pause();
      return;
    }
    mediaRef.current?.pause();
    activeMediaNodeRef.current?.pause();
  }, []);

  const handleSeekControl = useCallback((timeSec: number) => {
    const bridge = bridgePlayerRef.current;
    if (bridge) {
      void bridge.seek(timeSec).catch(() => {});
      return;
    }
    const el = mediaRef.current ?? activeMediaNodeRef.current;
    if (el) {
      el.currentTime = timeSec;
    }
  }, []);

  const seekBy = (deltaSec: number, pauseFirst = false) => {
    const el = mediaRef.current ?? activeMediaNodeRef.current;
    const bridge = bridgePlayerRef.current;
    if (!el || (!activeSrcRef.current && !bridge)) return;
    if (bridge) {
      if (pauseFirst) {
        bridge.pause();
      }
      const d = bridge.getDuration();
      const maxD =
        Number.isFinite(d) && d > 0 ? d : activeDurationRef.current ?? Infinity;
      const cur = bridge.getCurrentTime();
      const target = Math.max(0, Math.min(maxD, cur + deltaSec));
      void bridge.seek(target).catch(() => {});
      return;
    }
    if (pauseFirst && !el.paused) el.pause();
    const maxD = Number.isFinite(el.duration) ? el.duration : Infinity;
    const target = Math.max(0, Math.min(maxD, el.currentTime + deltaSec));
    if (!pauseFirst && typeof el.fastSeek === 'function') {
      try {
        el.fastSeek(target);
        return;
      } catch {
        // Fallback to exact seek
      }
    }
    el.currentTime = target;
  };

  // Keyboard shortcuts for active video/audio playback
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = mediaRef.current ?? activeMediaNodeRef.current;
      if (!el) return;

      if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        if (el.paused) handlePlayControl();
        else handlePauseControl();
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
        e.preventDefault();
        void handleToggleFullscreen();
      } else if (isVideo && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault();
        void handleToggleOrientation();
      } else if (isVideo && e.key === 'Escape') {
        if (webFullscreen) {
          e.preventDefault();
          setWebFullscreen(false);
          if (enteredFullscreenViaRotateRef.current || window.innerHeight > window.innerWidth) {
            setRotationAngle(0);
          }
          enteredFullscreenViaRotateRef.current = false;
        } else if (rotationAngle !== 0) {
          e.preventDefault();
          setRotationAngle(0);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    isVideo,
    webFullscreen,
    rotationAngle,
    handlePlayControl,
    handlePauseControl,
    handleToggleFullscreen,
    handleToggleOrientation,
  ]);

  const startDropMonitor = () => {
    if (!isVideo || highFrameDrop || perfHintDismissed) return;
    stopDropMonitor();
    dropTimerRef.current = window.setInterval(() => {
      const v = (mediaRef.current ?? activeMediaNodeRef.current) as HTMLVideoElement | null;
      if (!v || v.paused || v.ended) return;
      const q = v.getVideoPlaybackQuality?.();
      if (!q) return;
      const prev = prevQualityRef.current;
      prevQualityRef.current = { total: q.totalVideoFrames, dropped: q.droppedVideoFrames };
      if (!prev || q.totalVideoFrames < 90) return;
      const dTotal = q.totalVideoFrames - prev.total;
      const dDrop = q.droppedVideoFrames - prev.dropped;
      if (dTotal >= 30 && dDrop / dTotal > 0.15) {
        setDropRatePct(Math.min(100, Math.round((dDrop / dTotal) * 100)));
        setHighFrameDrop(true);
        stopDropMonitor();
      }
    }, 2000);
  };

  const handleAudioPlay = () => {
    if (isVideo) return;
    const el = mediaRef.current ?? activeMediaNodeRef.current;
    const canvas = vizCanvasRef.current;
    if (!el || !canvas) return;

    if (!audioGraphRef.current || audioGraphRef.current.sourceEl !== el) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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

      if (!el.paused && !el.ended && activeSrcRef.current) {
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
    const v = (mediaRef.current ?? activeMediaNodeRef.current) as HTMLVideoElement | null;
    if (!v) return;
    const isCanvasCompatMode =
      bridgeStrategyRef.current === 'hybrid' || bridgeStrategyRef.current === 'fallback';
    const srcCanvas = isCanvasCompatMode
      ? (v.parentElement?.querySelector(':scope > canvas') as HTMLCanvasElement | null)
      : null;
    const width = srcCanvas && srcCanvas.width > 0 ? srcCanvas.width : v.videoWidth;
    const height = srcCanvas && srcCanvas.height > 0 ? srcCanvas.height : v.videoHeight;
    if (!width || !height) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(srcCanvas && srcCanvas.width > 0 ? srcCanvas : v, 0, 0);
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
    const v = (mediaRef.current ?? activeMediaNodeRef.current) as HTMLVideoElement | null;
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
    if (tab.streamUrl && tab.buffer.byteLength === 0 && !tab.blob) {
      const a = document.createElement('a');
      a.href = tab.streamUrl;
      a.download = tab.name;
      a.rel = 'noopener noreferrer';
      a.click();
      onNotify(`Started download for ${tab.name}`);
      return;
    }
    downloadBlob(getTabBlob(tab, mime), tab.name, mime);
    onNotify(`Downloaded ${tab.name}`);
  };

  const isCurrentActiveSource = (el: HTMLMediaElement): boolean =>
    Boolean(activeSrcRef.current && el.getAttribute('src') === activeSrcRef.current);

  const isCurrentPlaybackActive = (el: HTMLMediaElement): boolean =>
    Boolean(bridgePlayerRef.current || isCurrentActiveSource(el));

  const isCanvasCompat = compatStrategy === 'hybrid' || compatStrategy === 'fallback';

  const stageClass = [
    'dv-video-stage',
    webFullscreen ? 'is-web-fullscreen' : '',
    rotationAngle !== 0 && !webFullscreen ? 'is-stage-rotated' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const frameClass = [
    'dv-video-rotate-frame',
    rotationAngle === 90 ? 'is-rot-90' : rotationAngle === -90 ? 'is-rot-neg90' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const frameStyle =
    rotationAngle !== 0 && !webFullscreen && stageBox
      ? { width: `${stageBox.h}px`, height: `${stageBox.w}px` }
      : undefined;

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
            {[
              dims ? `${dims.w} × ${dims.h}` : '',
              codecInfo?.codecLabel ?? compatCodecLabel ?? '',
              formatStrategyBadge(compatStrategy),
              duration !== null ? formatDuration(duration) : '',
              tab.size > 0 ? formatBytes(tab.size) : '',
            ]
              .filter(Boolean)
              .join(' · ') || 'Streaming'}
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
              {typeof document !== 'undefined' && document.pictureInPictureEnabled && !isCanvasCompat && (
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
          {isVideo && (
            <>
              <button
                type="button"
                className={`dv-btn dv-btn--icon ${isOrientationActive ? 'is-active' : ''}`}
                onClick={() => void handleToggleOrientation()}
                aria-label="Switch landscape and portrait"
                aria-pressed={isOrientationActive}
                title="Switch landscape / portrait (R)"
              >
                <RotateCw size={13} />
              </button>
              <button
                type="button"
                className={`dv-btn dv-btn--icon ${isFullscreen ? 'is-active' : ''}`}
                onClick={() => void handleToggleFullscreen()}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                aria-pressed={isFullscreen}
                title={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'}
              >
                {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </button>
              {isAppleMobile && (
                <button
                  type="button"
                  className="dv-btn dv-btn--icon"
                  onClick={handleNativeIosFullscreen}
                  aria-label="iOS native player"
                  title="Open iOS native player (AirPlay / hardware fallback)"
                >
                  <Smartphone size={13} />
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

      {isVideo &&
        !perfHintDismissed &&
        !mediaError &&
        (highFrameDrop ||
          (isAppleMobile && Boolean(codecInfo?.softwareRiskOnIos)) ||
          stalledCount >= 3) && (
          <div className="dv-media-perf-hint" role="status">
            <AlertTriangle size={14} />
            <span>
              {isAppleMobile && codecInfo?.softwareRiskOnIos && codecInfo.softwareRiskReason
                ? codecInfo.softwareRiskReason
                : highFrameDrop && isAppleMobile
                ? `High frame drop (${dropRatePct ?? 0}%) — inline playback on iPhone can throttle large high-bitrate videos. Try Native Fullscreen or check Low Power Mode.`
                : highFrameDrop
                ? `High frame drop (${dropRatePct ?? 0}%${codecInfo ? ` · ${codecInfo.codecLabel}` : ''}) — browser hardware decoding may be inactive. Check browser hardware acceleration or play natively.`
                : 'Frequent buffering stalls detected — try Native Fullscreen or open in a native player.'}
            </span>
            <button
              type="button"
              className="dv-btn"
              onClick={
                isAppleMobile ? handleNativeIosFullscreen : () => void handleToggleFullscreen()
              }
              title="Open native fullscreen player"
            >
              Native Fullscreen
            </button>
            <button
              type="button"
              className="dv-btn dv-btn--icon dv-btn--ghost"
              aria-label="Dismiss playback notice"
              onClick={() => setPerfHintDismissed(true)}
            >
              <X size={13} />
            </button>
          </div>
        )}

      {isVideo ? (
        <div ref={videoStageRef} className={stageClass}>
          <div className={frameClass} style={frameStyle}>
            <video
              ref={handleMediaRef}
              className="dv-video-el"
              playsInline
              preload="metadata"
              onPlay={(e) => {
                if (!isCurrentPlaybackActive(e.currentTarget)) return;
                setMediaBusy(true);
                startDropMonitor();
              }}
              onPlaying={(e) => {
                if (!isCurrentPlaybackActive(e.currentTarget)) return;
                setIsMediaLoading(false);
                setMediaBusy(true);
              }}
              onPause={() => {
                stopDropMonitor();
                setMediaBusy(false);
              }}
              onEnded={() => {
                stopDropMonitor();
                setMediaBusy(false);
              }}
              onWaiting={(e) => {
                const v = e.currentTarget;
                if (isCurrentPlaybackActive(v) && !v.paused && !v.seeking) {
                  setStalledCount((c) => c + 1);
                }
              }}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (!isCurrentPlaybackActive(v)) return;
                setIsMediaLoading(false);
                if (Number.isFinite(v.duration)) {
                  activeDurationRef.current = v.duration;
                  setDuration(v.duration);
                  if (!bridgePlayerRef.current) {
                    const savedPos = playbackPositionCache.get(activePosKeyRef.current);
                    if (savedPos !== undefined && savedPos > 0.5 && savedPos < v.duration - 0.5) {
                      v.currentTime = savedPos;
                    }
                  }
                }
                if (v.videoWidth && v.videoHeight) {
                  setDims({ w: v.videoWidth, h: v.videoHeight });
                }
                setMediaBusy(!v.paused && !v.ended);
                if (tab.blob && !bridgePlayerRef.current) {
                  scheduleCodecSniff(switchSeqRef.current, tab.blob, tab.name);
                }
              }}
              onLoadedData={(e) => {
                if (!isCurrentPlaybackActive(e.currentTarget)) return;
                setIsMediaLoading(false);
              }}
              onCanPlay={(e) => {
                if (!isCurrentPlaybackActive(e.currentTarget)) return;
                setIsMediaLoading(false);
              }}
              onError={(e) => {
                if (bridgePlayerRef.current) return;
                const v = e.currentTarget;
                if (!isCurrentActiveSource(v)) return;
                if (!nativeFallbackAttemptedRef.current) {
                  nativeFallbackAttemptedRef.current = true;
                  const fallbackSource: File | Blob | string | null =
                    tab.streamUrl ??
                    tab.blob ??
                    (tab.buffer.byteLength > 0
                      ? new File([tab.buffer], tab.name, { type: mime })
                      : null);
                  if (fallbackSource) {
                    activeSrcRef.current = null;
                    if (createdUrlRef.current) {
                      scheduleRevokeObjectUrl(createdUrlRef.current, 120);
                      createdUrlRef.current = null;
                    }
                    resetMediaElement(v);
                    setIsMediaLoading(true);
                    setMediaBusy(true);
                    void startCompatPlayback(
                      switchSeqRef.current,
                      v,
                      fallbackSource,
                      tab.name,
                      true
                    );
                    return;
                  }
                }
                setIsMediaLoading(false);
                setMediaBusy(false);
                setMediaError(
                  `Your browser could not decode ${tab.name}. Download the file to play it locally.`
                );
              }}
            />
            {isMediaLoading && !mediaError && (
              <div className="dv-video-loading-overlay" aria-live="polite" aria-label="Loading video">
                <Loader2 size={24} className="dv-ws-spin" />
              </div>
            )}
            {!mediaError && (
              <VideoOverlayControls
                key={tab.id}
                videoEl={videoElement}
                title={tab.name}
                speed={speed}
                onCycleSpeed={handleCycleSpeed}
                onPlay={handlePlayControl}
                onPause={handlePauseControl}
                onSeek={handleSeekControl}
                durationOverride={duration}
                externalPlayerActive={compatStrategy !== null}
                rotationAngle={rotationAngle}
                isOrientationActive={isOrientationActive}
                isFullscreen={isFullscreen}
                isPortraitViewport={isPortraitViewport}
                isAppleMobile={isAppleMobile}
                onToggleOrientation={() => void handleToggleOrientation()}
                onFlipAngle={handleFlipAngle}
                onToggleFullscreen={() => void handleToggleFullscreen()}
              />
            )}
          </div>
        </div>
      ) : (
        <div className="dv-audio-stage">
          <div className="dv-audio-card">
            <div className="dv-audio-art" aria-hidden="true">
              <Music size={28} strokeWidth={1.6} />
            </div>
            <div className="dv-audio-title">{tab.name}</div>
            <div className="dv-audio-meta">
              {[duration !== null ? formatDuration(duration) : '', tab.size > 0 ? formatBytes(tab.size) : '']
                .filter(Boolean)
                .join(' · ') || 'Streaming'}
            </div>
            <canvas ref={vizCanvasRef} width={340} height={54} className="dv-audio-viz" />
            <audio
              ref={handleMediaRef}
              className="dv-audio-el"
              controls
              preload="metadata"
              onPlay={(e) => {
                if (!isCurrentActiveSource(e.currentTarget)) return;
                setMediaBusy(true);
                handleAudioPlay();
              }}
              onPlaying={(e) => {
                if (!isCurrentActiveSource(e.currentTarget)) return;
                setIsMediaLoading(false);
                setMediaBusy(true);
              }}
              onPause={() => {
                setMediaBusy(false);
              }}
              onEnded={() => {
                setMediaBusy(false);
              }}
              onLoadedMetadata={(e) => {
                const a = e.currentTarget;
                if (!isCurrentActiveSource(a)) return;
                setIsMediaLoading(false);
                if (Number.isFinite(a.duration)) {
                  setDuration(a.duration);
                  const savedPos = playbackPositionCache.get(activePosKeyRef.current);
                  if (savedPos !== undefined && savedPos > 0.5 && savedPos < a.duration - 0.5) {
                    a.currentTime = savedPos;
                  }
                }
                setMediaBusy(!a.paused && !a.ended);
              }}
              onLoadedData={(e) => {
                if (!isCurrentActiveSource(e.currentTarget)) return;
                setIsMediaLoading(false);
              }}
              onCanPlay={(e) => {
                if (!isCurrentActiveSource(e.currentTarget)) return;
                setIsMediaLoading(false);
              }}
              onError={(e) => {
                if (!isCurrentActiveSource(e.currentTarget)) return;
                setIsMediaLoading(false);
                setMediaBusy(false);
                setMediaError(
                  `Your browser could not decode ${tab.name}. Download the file to play it locally.`
                );
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
});

export default MediaViewer;
