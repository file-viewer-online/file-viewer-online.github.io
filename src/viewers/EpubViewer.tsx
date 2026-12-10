import '../styles/viewer-chrome.css';
import '../styles/document.css';
import '../styles/media.css';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  List,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  Search,
  Type,
  X,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspaceSidebarSlot } from '../components/WorkspaceSidebarContext';
import type { ViewerProps } from '../types';
import { getTabArrayBuffer } from '../types';
import { applyDomHighlights, clearDomHighlights, focusDomMatch } from '../utils/domSearch';
import {
  parseEbookBuffer,
  type EbookTocItem,
  type LoadedEbookChapter,
  type ParsedEbook,
} from '../utils/ebookParser';
import { formatNumber } from '../utils/formatBytes';

type EpubTheme = 'paper' | 'sepia' | 'night';
type ReadMode = 'scroll' | 'chapter';
type ReadingWidth = 'narrow' | 'standard' | 'wide';

interface ReaderPrefs {
  theme: EpubTheme;
  fontFamily: 'serif' | 'sans';
  fontSize: number;
  lineHeight: number;
  readingWidth: ReadingWidth;
  readMode: ReadMode;
}

const PREFS_KEY = 'fvo-ebook-prefs-v1';
const POS_KEY_PREFIX = 'fvo-ebook-pos-v1:';

const DEFAULT_PREFS: ReaderPrefs = {
  theme: 'paper',
  fontFamily: 'serif',
  fontSize: 17,
  lineHeight: 1.8,
  readingWidth: 'standard',
  readMode: 'scroll',
};

const WIDTH_PX: Record<ReadingWidth, number> = {
  narrow: 640,
  standard: 760,
  wide: 920,
};

const SERIF_STACK =
  "'Iowan Old Style', 'Palatino Linotype', Georgia, 'Songti SC', 'Noto Serif CJK SC', 'Source Han Serif SC', 'STSong', SimSun, serif";
const SANS_STACK =
  "var(--font-sans), 'PingFang SC', 'Noto Sans CJK SC', 'Microsoft YaHei', sans-serif";

function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ReaderPrefs>;
    return {
      theme:
        parsed.theme === 'paper' || parsed.theme === 'sepia' || parsed.theme === 'night'
          ? parsed.theme
          : DEFAULT_PREFS.theme,
      fontFamily:
        parsed.fontFamily === 'serif' || parsed.fontFamily === 'sans'
          ? parsed.fontFamily
          : DEFAULT_PREFS.fontFamily,
      fontSize:
        typeof parsed.fontSize === 'number'
          ? Math.min(26, Math.max(13, parsed.fontSize))
          : DEFAULT_PREFS.fontSize,
      lineHeight:
        parsed.lineHeight === 1.5 || parsed.lineHeight === 1.8 || parsed.lineHeight === 2.0
          ? parsed.lineHeight
          : DEFAULT_PREFS.lineHeight,
      readingWidth:
        parsed.readingWidth === 'narrow' ||
        parsed.readingWidth === 'standard' ||
        parsed.readingWidth === 'wide'
          ? parsed.readingWidth
          : DEFAULT_PREFS.readingWidth,
      readMode:
        parsed.readMode === 'scroll' || parsed.readMode === 'chapter'
          ? parsed.readMode
          : DEFAULT_PREFS.readMode,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function saveReaderPrefs(prefs: ReaderPrefs) {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function loadSavedChapter(bookKey: string, maxIdx: number): number {
  try {
    const raw = window.localStorage.getItem(POS_KEY_PREFIX + bookKey);
    if (!raw) return 0;
    const idx = Number.parseInt(raw, 10);
    if (Number.isInteger(idx) && idx >= 0 && idx <= maxIdx) return idx;
  } catch {
    // Ignore storage errors
  }
  return 0;
}

function saveCurrentChapter(bookKey: string, chapterIdx: number) {
  try {
    window.localStorage.setItem(POS_KEY_PREFIX + bookKey, String(chapterIdx));
  } catch {
    // Ignore storage errors
  }
}

interface ScrollChapterSlotProps {
  index: number;
  title: string;
  total: number;
  estimatedChars?: number;
  html: string | undefined;
  scrollRoot: HTMLDivElement | null;
  onRequestLoad: (index: number) => void;
  onRegisterEl: (index: number, el: HTMLElement | null) => void;
}

const ScrollChapterSlot = memo(function ScrollChapterSlot({
  index,
  title,
  total,
  estimatedChars,
  html,
  scrollRoot,
  onRequestLoad,
  onRegisterEl,
}: ScrollChapterSlotProps) {
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = sectionRef.current;
    onRegisterEl(index, el);
    return () => onRegisterEl(index, null);
  }, [index, onRegisterEl]);

  useEffect(() => {
    if (html !== undefined) return;
    const el = sectionRef.current;
    if (!el || !scrollRoot) return;

    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onRequestLoad(index);
          io.disconnect();
        }
      },
      { root: scrollRoot, rootMargin: '1400px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [html, index, scrollRoot, onRequestLoad]);

  const placeholderHeight = useMemo(() => {
    if (!estimatedChars || estimatedChars <= 0) return 320;
    return Math.min(820, Math.max(220, Math.round(estimatedChars / 14)));
  }, [estimatedChars]);

  return (
    <section
      ref={sectionRef}
      id={`ch-${index}`}
      data-chapter-idx={index}
      className="dv-ebook-chapter"
    >
      {index > 0 && (
        <div className="dv-ebook-chapter-sep" aria-hidden="true">
          <span className="dv-ebook-chapter-sep-label">
            {title || `Section ${index + 1}`}
            {total > 1 ? ` · ${index + 1}/${total}` : ''}
          </span>
        </div>
      )}

      {html !== undefined ? (
        <div
          className="dv-ebook-chapter-body"
          dangerouslySetInnerHTML={{ __html: html || '<p></p>' }}
        />
      ) : (
        <div
          className="dv-ebook-chapter-placeholder"
          style={{ minHeight: placeholderHeight }}
          aria-busy="true"
        >
          <span className="dv-ebook-placeholder-dot" />
          <span>Loading {title || `Section ${index + 1}`}…</span>
        </div>
      )}
    </section>
  );
});

export default function EpubViewer({ tab, searchInputRef }: ViewerProps) {
  const [book, setBook] = useState<ParsedEbook | null>(null);
  const [prefs, setPrefs] = useState<ReaderPrefs>(() => loadReaderPrefs());
  const [chapterIdx, setChapterIdx] = useState(0);
  const [scrollPercent, setScrollPercent] = useState(0);
  const [loadedHtml, setLoadedHtml] = useState<Record<number, string>>({});
  const [chapterTitles, setChapterTitles] = useState<Record<number, string>>({});
  const [showToc, setShowToc] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 1080 : true
  );
  const [showAppearance, setShowAppearance] = useState(false);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const slot = useWorkspaceSidebarSlot({
    label: 'Chapters',
    count: book?.toc.length,
    available: Boolean(book && book.toc.length > 0),
    localOpen: showToc,
    setLocalOpen: setShowToc,
  });
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);

  const proseRef = useRef<HTMLElement>(null);
  const marksRef = useRef<HTMLElement[]>([]);
  const chapterElsRef = useRef<Map<number, HTMLElement>>(new Map());
  const inFlightRef = useRef<Set<number>>(new Set());
  const loadedRef = useRef<Record<number, string>>({});
  const chapterObjectUrlsRef = useRef<string[]>([]);
  const appearanceRef = useRef<HTMLDivElement>(null);
  const bookKeyRef = useRef('');
  const bookGenRef = useRef(0);

  const updatePref = useCallback(<K extends keyof ReaderPrefs>(key: K, val: ReaderPrefs[K]) => {
    setPrefs((prev) => {
      const next = { ...prev, [key]: val };
      saveReaderPrefs(next);
      return next;
    });
  }, []);

  // Close appearance popover on click outside or Escape
  useEffect(() => {
    if (!showAppearance) return;
    const onDown = (e: MouseEvent) => {
      if (appearanceRef.current && !appearanceRef.current.contains(e.target as Node)) {
        setShowAppearance(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAppearance(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [showAppearance]);

  // Close lightbox on Escape
  useEffect(() => {
    if (!lightboxSrc) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxSrc(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxSrc]);

  // Parse book buffer on tab change
  useEffect(() => {
    let cancelled = false;
    let parsedInstance: ParsedEbook | null = null;
    bookGenRef.current += 1;
    bookKeyRef.current = `${tab.name}:${tab.size}`;

    // Revoke previous chapter object URLs
    chapterObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    chapterObjectUrlsRef.current = [];
    inFlightRef.current.clear();
    loadedRef.current = {};

    setLoading(true);
    setError(null);
    setBook(null);
    setLoadedHtml({});
    setChapterTitles({});
    setChapterIdx(0);
    setScrollPercent(0);
    setQuery('');
    setMatchCount(0);

    getTabArrayBuffer(tab)
      .then((buf) => parseEbookBuffer(buf, tab.name))
      .then((parsed) => {
        if (cancelled) {
          parsed.destroy?.();
          return;
        }
        parsedInstance = parsed;
        const savedIdx = loadSavedChapter(bookKeyRef.current, parsed.chapters.length - 1);
        setBook(parsed);
        setChapterIdx(savedIdx);
        setLoading(false);
        // Auto-open TOC quietly only on wide desktop screens when TOC has multiple entries
        if (typeof window !== 'undefined') {
          setShowToc(window.innerWidth > 1080 && parsed.toc.length > 1);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to open e-book file');
        setLoading(false);
      });

    return () => {
      cancelled = true;
      bookGenRef.current += 1;
      parsedInstance?.destroy?.();
      chapterObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      chapterObjectUrlsRef.current = [];
    };
  }, [tab]);

  const requestLoadChapter = useCallback(
    async (idx: number): Promise<void> => {
      if (!book) return;
      if (idx < 0 || idx >= book.chapters.length) return;
      if (loadedRef.current[idx] !== undefined || inFlightRef.current.has(idx)) return;

      const gen = bookGenRef.current;
      inFlightRef.current.add(idx);
      try {
        const res: LoadedEbookChapter = await book.loadChapterHtml(idx);
        if (bookGenRef.current !== gen) {
          res.objectUrls.forEach((u) => URL.revokeObjectURL(u));
          return;
        }
        if (res.objectUrls.length > 0) {
          chapterObjectUrlsRef.current.push(...res.objectUrls);
        }
        loadedRef.current = { ...loadedRef.current, [idx]: res.html };
        setLoadedHtml((prev) => (prev[idx] !== undefined ? prev : { ...prev, [idx]: res.html }));
        if (res.discoveredTitle) {
          const discovered = res.discoveredTitle;
          setChapterTitles((prev) => (prev[idx] ? prev : { ...prev, [idx]: discovered }));
        }
      } catch {
        if (bookGenRef.current !== gen) return;
        const fallback = '<p>Unable to load this section.</p>';
        loadedRef.current = { ...loadedRef.current, [idx]: fallback };
        setLoadedHtml((prev) => ({ ...prev, [idx]: fallback }));
      } finally {
        if (bookGenRef.current === gen) {
          inFlightRef.current.delete(idx);
        }
      }
    },
    [book]
  );

  // Immediately hydrate active chapter + next two neighbors so reading & scrolling feel instant
  useEffect(() => {
    if (!book) return;
    void requestLoadChapter(chapterIdx);
    if (prefs.readMode === 'scroll') {
      if (chapterIdx + 1 < book.chapters.length) void requestLoadChapter(chapterIdx + 1);
      if (chapterIdx + 2 < book.chapters.length) void requestLoadChapter(chapterIdx + 2);
      if (chapterIdx > 0) void requestLoadChapter(chapterIdx - 1);
    }
  }, [book, chapterIdx, prefs.readMode, requestLoadChapter]);

  // Persist reading chapter position
  useEffect(() => {
    if (!book || loading) return;
    saveCurrentChapter(bookKeyRef.current, chapterIdx);
  }, [book, chapterIdx, loading]);

  const registerChapterEl = useCallback((idx: number, el: HTMLElement | null) => {
    if (el) chapterElsRef.current.set(idx, el);
    else chapterElsRef.current.delete(idx);
  }, []);

  const scrollToFragmentInChapter = useCallback(
    (targetIdx: number, fragment?: string) => {
      const container = scrollEl;
      if (!container) return;

      const tryScroll = () => {
        const chapterEl =
          prefs.readMode === 'scroll'
            ? chapterElsRef.current.get(targetIdx)
            : proseRef.current;
        if (!chapterEl) return;

        if (fragment) {
          const escaped =
            typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
              ? CSS.escape(fragment)
              : fragment.replace(/["\\]/g, '\\$&');
          const anchorEl =
            chapterEl.querySelector(`#${escaped}`) ??
            chapterEl.querySelector(`[name="${escaped}"]`);
          if (anchorEl instanceof HTMLElement) {
            anchorEl.scrollIntoView({ behavior: 'auto', block: 'start' });
            return;
          }
        }

        if (prefs.readMode === 'scroll') {
          const top =
            chapterEl.getBoundingClientRect().top -
            container.getBoundingClientRect().top +
            container.scrollTop -
            16;
          container.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
        } else {
          container.scrollTo({ top: 0, behavior: 'auto' });
        }
      };

      window.requestAnimationFrame(() => {
        tryScroll();
        // Second pass after HTML hydration if chapter was just loaded
        window.setTimeout(tryScroll, 80);
      });
    },
    [scrollEl, prefs.readMode]
  );

  const jumpToChapter = useCallback(
    async (targetIdx: number, fragment?: string) => {
      if (!book) return;
      const clamped = Math.min(book.chapters.length - 1, Math.max(0, targetIdx));
      setChapterIdx(clamped);
      await requestLoadChapter(clamped);
      if (prefs.readMode === 'scroll') {
        if (clamped + 1 < book.chapters.length) void requestLoadChapter(clamped + 1);
      }
      scrollToFragmentInChapter(clamped, fragment);
      if (typeof window !== 'undefined' && window.innerWidth <= 900) {
        setShowToc(false);
      }
    },
    [book, prefs.readMode, requestLoadChapter, scrollToFragmentInChapter]
  );

  // When switching between Scroll and Chapter mode, keep reader aligned at current chapter
  const handleChangeReadMode = useCallback(
    (nextMode: ReadMode) => {
      if (nextMode === prefs.readMode) return;
      updatePref('readMode', nextMode);
      window.requestAnimationFrame(() => {
        const container = scrollEl;
        if (!container) return;
        if (nextMode === 'scroll') {
          const el = chapterElsRef.current.get(chapterIdx);
          if (el) {
            const top =
              el.getBoundingClientRect().top -
              container.getBoundingClientRect().top +
              container.scrollTop -
              16;
            container.scrollTo({ top: Math.max(0, top) });
          }
        } else {
          container.scrollTo({ top: 0 });
        }
      });
    },
    [prefs.readMode, updatePref, scrollEl, chapterIdx]
  );

  // Track active chapter & continuous reading progress while scrolling
  useEffect(() => {
    if (!scrollEl || !book) return;
    let raf = 0;

    const updateProgress = () => {
      raf = 0;
      const maxScroll = Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight);
      const pct = Math.min(100, Math.max(0, Math.round((scrollEl.scrollTop / maxScroll) * 100)));

      if (prefs.readMode === 'scroll') {
        setScrollPercent(pct);
        const containerTop = scrollEl.getBoundingClientRect().top + 110;
        let current = 0;
        for (let i = 0; i < book.chapters.length; i += 1) {
          const el = chapterElsRef.current.get(i);
          if (!el) continue;
          if (el.getBoundingClientRect().top <= containerTop) {
            current = i;
          } else {
            break;
          }
        }
        setChapterIdx((prev) => (prev === current ? prev : current));
      } else {
        const chapterBase =
          book.chapters.length > 0
            ? Math.round(((chapterIdx + scrollEl.scrollTop / maxScroll) / book.chapters.length) * 100)
            : 0;
        setScrollPercent(Math.min(100, Math.max(0, chapterBase)));
      }
    };

    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(updateProgress);
    };

    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    updateProgress();
    return () => {
      scrollEl.removeEventListener('scroll', onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [scrollEl, book, prefs.readMode, chapterIdx]);

  // ArrowLeft / ArrowRight chapter turning
  useEffect(() => {
    if (!book) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        void jumpToChapter(chapterIdx - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        void jumpToChapter(chapterIdx + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [book, chapterIdx, jumpToChapter]);

  // In-reader DOM search highlighting
  useEffect(() => {
    const target = proseRef.current;
    if (!target || loading) {
      marksRef.current = [];
      setMatchCount(0);
      return;
    }
    const q = query.trim();
    if (!q) {
      clearDomHighlights(target);
      marksRef.current = [];
      setMatchCount(0);
      return;
    }
    const marks = applyDomHighlights(target, q);
    marksRef.current = marks;
    setMatchCount(marks.length);
    if (marks.length > 0) focusDomMatch(marks, 0);
  }, [query, loadedHtml, chapterIdx, prefs.readMode, loading]);

  useEffect(() => {
    if (marksRef.current.length > 0) {
      const idx = Math.min(activeMatchIdx, marksRef.current.length - 1);
      focusDomMatch(marksRef.current, idx);
    }
  }, [activeMatchIdx]);

  const stepMatch = (delta: 1 | -1) => {
    if (matchCount === 0) return;
    const nextIdx = (activeMatchIdx + delta + matchCount) % matchCount;
    setActiveMatchIdx(nextIdx);
    focusDomMatch(marksRef.current, nextIdx);
  };

  // Handle internal links & illustration image lightbox clicks inside rendered prose
  const handleProseClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      // 1. Internal book link navigation
      const anchor = target.closest('a[data-ebook-href]') as HTMLAnchorElement | null;
      if (anchor && book?.resolveInternalLink) {
        e.preventDefault();
        const rawHref = anchor.getAttribute('data-ebook-href') ?? '';
        const sectionEl = anchor.closest('[data-chapter-idx]') as HTMLElement | null;
        const fromIdx = sectionEl
          ? Number.parseInt(sectionEl.dataset.chapterIdx ?? String(chapterIdx), 10)
          : chapterIdx;
        const resolved = book.resolveInternalLink(rawHref, fromIdx);
        if (resolved) {
          void jumpToChapter(resolved.chapterIdx, resolved.fragment);
        }
        return;
      }

      // 2. Click-to-zoom lightbox on illustrations / diagrams
      if (target.tagName === 'IMG') {
        const img = target as HTMLImageElement;
        if (img.src && (img.naturalWidth >= 140 || img.clientWidth >= 140)) {
          setLightboxSrc(img.src);
        }
      }
    },
    [book, chapterIdx, jumpToChapter]
  );

  // Active TOC item (deepest/last TOC entry pointing at or before current chapterIdx)
  const activeTocId = useMemo(() => {
    if (!book || book.toc.length === 0) return '';
    let matched: EbookTocItem | null = null;
    for (const item of book.toc) {
      if (item.chapterIdx === chapterIdx) {
        return item.id;
      }
      if (item.chapterIdx < chapterIdx) {
        matched = item;
      }
    }
    return matched?.id ?? book.toc[0].id;
  }, [book, chapterIdx]);

  const progressPct = useMemo(() => {
    if (!book || book.chapters.length === 0) return 0;
    if (prefs.readMode === 'scroll') return scrollPercent;
    return Math.round(((chapterIdx + 1) / book.chapters.length) * 100);
  }, [book, prefs.readMode, scrollPercent, chapterIdx]);

  const showCoverBanner = useMemo(() => {
    if (!book?.coverUrl) return false;
    const ch0 = loadedHtml[0];
    // Avoid duplicating cover if chapter 0 already embeds an image
    if (ch0 && /<img\b/i.test(ch0)) return false;
    return true;
  }, [book, loadedHtml]);

  const paperStyle = useMemo(
    () => ({
      maxWidth: WIDTH_PX[prefs.readingWidth],
      fontSize: prefs.fontSize,
      lineHeight: prefs.lineHeight,
      fontFamily: prefs.fontFamily === 'serif' ? SERIF_STACK : SANS_STACK,
    }),
    [prefs.readingWidth, prefs.fontSize, prefs.lineHeight, prefs.fontFamily]
  );

  return (
    <div className="dv-doc-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group">
          {book && book.toc.length > 0 && (
            <>
              <button
                type="button"
                className={`dv-btn ${slot.effectiveOpen ? 'is-active' : ''}`}
                onClick={slot.toggleSidebar}
                title="Table of contents"
                aria-label="Toggle table of contents"
                aria-expanded={slot.effectiveOpen}
              >
                <List size={14} />
                <span className="dv-btn-label-hide-sm">Contents</span>
              </button>
              <span className="dv-divider-v" aria-hidden="true" />
            </>
          )}

          <div className="dv-segmented" role="tablist" aria-label="Reading mode">
            <button
              type="button"
              role="tab"
              aria-selected={prefs.readMode === 'scroll'}
              className={`dv-segmented-btn ${prefs.readMode === 'scroll' ? 'is-active' : ''}`}
              onClick={() => handleChangeReadMode('scroll')}
            >
              Scroll
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={prefs.readMode === 'chapter'}
              className={`dv-segmented-btn ${prefs.readMode === 'chapter' ? 'is-active' : ''}`}
              onClick={() => handleChangeReadMode('chapter')}
            >
              Chapter
            </button>
          </div>

          {book && book.chapters.length > 1 && (
            <>
              <span className="dv-divider-v" aria-hidden="true" />
              <div className="dv-toolbar-group" style={{ gap: 4 }}>
                <button
                  type="button"
                  className="dv-btn dv-btn--icon"
                  disabled={chapterIdx <= 0}
                  onClick={() => void jumpToChapter(chapterIdx - 1)}
                  title="Previous chapter (←)"
                  aria-label="Previous chapter"
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="dv-stat-pill">
                  {chapterIdx + 1}/{book.chapters.length}
                </span>
                <button
                  type="button"
                  className="dv-btn dv-btn--icon"
                  disabled={chapterIdx >= book.chapters.length - 1}
                  onClick={() => void jumpToChapter(chapterIdx + 1)}
                  title="Next chapter (→)"
                  aria-label="Next chapter"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </>
          )}
        </div>

        <div className="dv-toolbar-group">
          <div className="dv-ebook-popover-wrap" ref={appearanceRef}>
            <button
              type="button"
              className={`dv-btn ${showAppearance ? 'is-active' : ''}`}
              onClick={() => setShowAppearance((v) => !v)}
              title="Appearance & typography"
              aria-label="Reading appearance settings"
              aria-expanded={showAppearance}
            >
              <Type size={14} />
              <span>Aa</span>
            </button>

            {showAppearance && (
              <div
                className="dv-ebook-popover"
                role="dialog"
                aria-label="Reading appearance settings"
              >
                <div className="dv-ebook-pop-row">
                  <span className="dv-ebook-pop-label">Theme</span>
                  <div className="dv-ebook-theme-swatches">
                    {(['paper', 'sepia', 'night'] as EpubTheme[]).map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`dv-ebook-swatch is-${t} ${prefs.theme === t ? 'is-active' : ''}`}
                        onClick={() => updatePref('theme', t)}
                      >
                        {t.charAt(0).toUpperCase() + t.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="dv-ebook-pop-row">
                  <span className="dv-ebook-pop-label">Typeface</span>
                  <div className="dv-segmented">
                    <button
                      type="button"
                      className={`dv-segmented-btn ${prefs.fontFamily === 'serif' ? 'is-active' : ''}`}
                      onClick={() => updatePref('fontFamily', 'serif')}
                    >
                      Serif
                    </button>
                    <button
                      type="button"
                      className={`dv-segmented-btn ${prefs.fontFamily === 'sans' ? 'is-active' : ''}`}
                      onClick={() => updatePref('fontFamily', 'sans')}
                    >
                      Sans
                    </button>
                  </div>
                </div>

                <div className="dv-ebook-pop-row">
                  <span className="dv-ebook-pop-label">Size</span>
                  <div className="dv-ebook-stepper">
                    <button
                      type="button"
                      className="dv-btn"
                      onClick={() => updatePref('fontSize', Math.max(13, prefs.fontSize - 1))}
                      aria-label="Decrease font size"
                    >
                      A-
                    </button>
                    <span className="dv-ebook-step-val">{prefs.fontSize}px</span>
                    <button
                      type="button"
                      className="dv-btn"
                      onClick={() => updatePref('fontSize', Math.min(26, prefs.fontSize + 1))}
                      aria-label="Increase font size"
                    >
                      A+
                    </button>
                  </div>
                </div>

                <div className="dv-ebook-pop-row">
                  <span className="dv-ebook-pop-label">Spacing</span>
                  <div className="dv-segmented">
                    {[1.5, 1.8, 2.0].map((lh) => (
                      <button
                        key={lh}
                        type="button"
                        className={`dv-segmented-btn ${prefs.lineHeight === lh ? 'is-active' : ''}`}
                        onClick={() => updatePref('lineHeight', lh)}
                      >
                        {lh}×
                      </button>
                    ))}
                  </div>
                </div>

                <div className="dv-ebook-pop-row">
                  <span className="dv-ebook-pop-label">Width</span>
                  <div className="dv-segmented">
                    {(['narrow', 'standard', 'wide'] as ReadingWidth[]).map((w) => (
                      <button
                        key={w}
                        type="button"
                        className={`dv-segmented-btn ${prefs.readingWidth === w ? 'is-active' : ''}`}
                        onClick={() => updatePref('readingWidth', w)}
                      >
                        {w === 'narrow' ? 'S' : w === 'standard' ? 'M' : 'L'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="dv-search-box dv-ebook-search">
            <span className="dv-search-icon" aria-hidden="true">
              <Search size={13} />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              className="dv-search-input"
              placeholder={prefs.readMode === 'scroll' ? 'Find in book…' : 'Find in chapter…'}
              aria-label="Find in book"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveMatchIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  stepMatch(e.shiftKey ? -1 : 1);
                } else if (e.key === 'Escape' && query) {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
            />
            {!query && <kbd className="dv-search-kbd">/</kbd>}
            <span className="dv-search-meta">
              {query && (
                <>
                  <span>
                    {matchCount > 0
                      ? `${Math.min(activeMatchIdx, matchCount - 1) + 1}/${formatNumber(matchCount)}`
                      : '0'}
                  </span>
                  <button
                    type="button"
                    className="dv-search-clear"
                    aria-label="Clear search"
                    onClick={() => setQuery('')}
                  >
                    <X size={12} />
                  </button>
                </>
              )}
            </span>
          </div>

          {query && matchCount > 0 && (
            <div className="dv-toolbar-group" style={{ gap: 2 }}>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => stepMatch(-1)}
                aria-label="Previous match"
              >
                <ArrowUp size={13} />
              </button>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                onClick={() => stepMatch(1)}
                aria-label="Next match"
              >
                <ArrowDown size={13} />
              </button>
            </div>
          )}

          {book && (
            <span className="dv-stat-pill dv-btn-label-hide-sm">
              {book.format} · {progressPct}%
            </span>
          )}

          <button
            type="button"
            className="dv-btn dv-btn--icon dv-btn-label-hide-sm"
            onClick={() => window.print()}
            title="Print"
            aria-label="Print"
          >
            <Printer size={13} />
          </button>
        </div>
      </div>

      {book && book.chapters.length > 0 && (
        <div className="dv-progress-strip">
          <div className="dv-progress-fill" style={{ width: `${progressPct}%` }} />
        </div>
      )}

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      <div className="dv-doc-layout dv-ebook-layout">
        {!slot.isPortaled && !showToc && book && book.toc.length > 0 && (
          <button
            type="button"
            className="dv-sidebar-edge-btn is-left"
            onClick={() => setShowToc(true)}
            aria-label="Show book contents"
            title="Show contents"
          >
            <PanelLeftOpen size={15} />
          </button>
        )}
        {(slot.isPortaled || showToc) && book && book.toc.length > 0 && (
          <>
            {!slot.isPortaled && (
              <div
                className="dv-ebook-toc-backdrop"
                onClick={() => setShowToc(false)}
                aria-hidden="true"
              />
            )}
            {slot.renderSidebar(
              <aside className="dv-ebook-toc" aria-label="Book contents">
                <div className="dv-ebook-toc-head">
                  <div className="dv-ebook-toc-meta">
                    <span className="dv-ebook-toc-book" title={book.title}>
                      {book.title}
                    </span>
                    {book.creator && (
                      <span className="dv-ebook-toc-author" title={book.creator}>
                        {book.creator}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="dv-btn dv-btn--icon dv-btn--ghost"
                    data-ws-hide-in-portal="true"
                    aria-label="Hide contents"
                    title="Hide contents"
                    onClick={() => setShowToc(false)}
                  >
                    <PanelLeftClose size={14} />
                  </button>
                </div>
                <nav className="dv-ebook-toc-scroll">
                  <ul className="dv-toc-list">
                    {book.toc.map((item) => {
                      const displayLabel =
                        /^Section \d+$/.test(item.label) && chapterTitles[item.chapterIdx]
                          ? chapterTitles[item.chapterIdx]
                          : item.label;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            className={`dv-toc-link ${item.depth >= 2 ? `dv-toc-link--d${Math.min(4, item.depth)}` : ''} ${
                              activeTocId === item.id ? 'is-active' : ''
                            }`}
                            title={displayLabel}
                            onClick={() => void jumpToChapter(item.chapterIdx, item.fragment)}
                          >
                            {displayLabel}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </nav>
              </aside>
            )}
          </>
        )}

        <div className={`dv-doc-scroll dv-epub-desk is-${prefs.theme}`} ref={setScrollEl}>
          {loading ? (
            <div className="dv-state-box" style={{ minHeight: 240 }}>
              <div className="dv-spinner" />
              <span>Opening e-book…</span>
            </div>
          ) : book ? (
            <article
              ref={proseRef}
              className={`dv-paper dv-prose dv-epub-paper is-${prefs.theme}`}
              style={paperStyle}
              onClick={handleProseClick}
            >
              {prefs.readMode === 'scroll' ? (
                <div className="dv-ebook-flow">
                  {(showCoverBanner || book.title) && (
                    <header className="dv-ebook-header">
                      {showCoverBanner && book.coverUrl && (
                        <img
                          src={book.coverUrl}
                          alt={book.title}
                          className="dv-ebook-cover-thumb"
                        />
                      )}
                      <div className="dv-ebook-header-info">
                        <span className="dv-ebook-format-tag">
                          <BookOpen size={12} />
                          {book.format} · {formatNumber(book.chapters.length)}{' '}
                          {book.chapters.length === 1 ? 'section' : 'sections'}
                        </span>
                        <h1 className="dv-ebook-book-title">{book.title}</h1>
                        {book.creator && <p className="dv-ebook-book-author">{book.creator}</p>}
                      </div>
                    </header>
                  )}

                  {book.chapters.map((ch, idx) => (
                    <ScrollChapterSlot
                      key={ch.id}
                      index={idx}
                      title={chapterTitles[idx] || ch.title}
                      total={book.chapters.length}
                      estimatedChars={ch.estimatedChars}
                      html={loadedHtml[idx]}
                      scrollRoot={scrollEl}
                      onRequestLoad={requestLoadChapter}
                      onRegisterEl={registerChapterEl}
                    />
                  ))}
                </div>
              ) : (
                <>
                  <div
                    className="dv-ebook-chapter-body"
                    dangerouslySetInnerHTML={{
                      __html: loadedHtml[chapterIdx] ?? '<p>Loading chapter…</p>',
                    }}
                  />
                  {book.chapters.length > 1 && (
                    <nav className="dv-ebook-chapter-footer" aria-label="Chapter navigation">
                      <button
                        type="button"
                        className="dv-btn"
                        disabled={chapterIdx <= 0}
                        onClick={() => void jumpToChapter(chapterIdx - 1)}
                      >
                        <ChevronLeft size={14} />
                        <span>Previous</span>
                      </button>
                      <span className="dv-ebook-footer-pos">
                        {chapterIdx + 1} / {book.chapters.length}
                      </span>
                      <button
                        type="button"
                        className="dv-btn"
                        disabled={chapterIdx >= book.chapters.length - 1}
                        onClick={() => void jumpToChapter(chapterIdx + 1)}
                      >
                        <span>Next</span>
                        <ChevronRight size={14} />
                      </button>
                    </nav>
                  )}
                </>
              )}
            </article>
          ) : null}
        </div>
      </div>

      {lightboxSrc && (
        <div
          className="dv-jlab-lightbox"
          role="dialog"
          aria-label="Illustration preview"
          onClick={() => setLightboxSrc(null)}
        >
          <button
            type="button"
            className="dv-btn dv-btn--icon dv-jlab-lightbox-close"
            aria-label="Close image preview"
            onClick={() => setLightboxSrc(null)}
          >
            <X size={16} />
          </button>
          <img src={lightboxSrc} alt="Book illustration" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </div>
  );
}
