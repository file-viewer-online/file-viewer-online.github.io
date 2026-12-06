import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  List,
  Printer,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { TocSidebar } from '../components/TocSidebar';
import type { TocHeading, ViewerProps } from '../types';
import { applyDomHighlights, clearDomHighlights, focusDomMatch } from '../utils/domSearch';
import { parseEpubBuffer, type ParsedEpubBook } from '../utils/epubParser';
import { formatBytes, formatNumber } from '../utils/formatBytes';

export default function EpubViewer({ tab, searchInputRef }: ViewerProps) {
  const [book, setBook] = useState<ParsedEpubBook | null>(null);
  const [chapterIdx, setChapterIdx] = useState(0);
  const [chapterHtml, setChapterHtml] = useState('');
  const [fontSize, setFontSize] = useState(16);
  const [showToc, setShowToc] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const proseRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef<HTMLElement[]>([]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const onChange = (e: MediaQueryListEvent) => setShowToc(!e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setBook(null);
    setChapterIdx(0);

    parseEpubBuffer(tab.buffer)
      .then((parsed) => {
        if (cancelled) return;
        setBook(parsed);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to parse EPUB');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tab.id, tab.buffer]);

  useEffect(() => {
    if (!book) return;
    let cancelled = false;
    let urlsToRevoke: string[] = [];

    book.loadChapterHtml(chapterIdx).then((res) => {
      urlsToRevoke = res.objectUrls;
      if (cancelled) {
        urlsToRevoke.forEach((u) => URL.revokeObjectURL(u));
        return;
      }
      setChapterHtml(res.html);
      scrollRef.current?.scrollTo({ top: 0 });
    });

    return () => {
      cancelled = true;
      urlsToRevoke.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [book, chapterIdx]);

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
  }, [query, chapterHtml, loading]);

  useEffect(() => {
    if (marksRef.current.length > 0) {
      const idx = Math.min(activeMatchIdx, marksRef.current.length - 1);
      focusDomMatch(marksRef.current, idx);
    }
  }, [activeMatchIdx]);

  const headings: TocHeading[] = useMemo(
    () =>
      (book?.chapters ?? []).map((ch) => ({
        id: ch.id,
        text: ch.title,
        depth: 1,
      })),
    [book]
  );

  const stepMatch = (delta: 1 | -1) => {
    if (matchCount === 0) return;
    const nextIdx = (activeMatchIdx + delta + matchCount) % matchCount;
    setActiveMatchIdx(nextIdx);
    focusDomMatch(marksRef.current, nextIdx);
  };

  return (
    <div className="dv-doc-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          {headings.length > 0 && (
            <button
              type="button"
              className={`dv-btn ${showToc ? 'is-active' : ''}`}
              onClick={() => setShowToc((v) => !v)}
            >
              <List size={13} />
              <span>Chapters ({headings.length})</span>
            </button>
          )}

          {book && (
            <div className="dv-toolbar-group" style={{ gap: 4 }}>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                disabled={chapterIdx <= 0}
                onClick={() => setChapterIdx((i) => Math.max(0, i - 1))}
                title="Previous chapter"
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
                onClick={() => setChapterIdx((i) => Math.min(book.chapters.length - 1, i + 1))}
                title="Next chapter"
                aria-label="Next chapter"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}

          <div className="dv-toolbar-group" style={{ gap: 4 }}>
            <button
              type="button"
              className="dv-btn"
              onClick={() => setFontSize((s) => Math.max(13, s - 1))}
              title="Smaller text"
            >
              A-
            </button>
            <button
              type="button"
              className="dv-btn"
              onClick={() => setFontSize((s) => Math.min(24, s + 1))}
              title="Larger text"
            >
              A+
            </button>
          </div>

          <div className="dv-search-box">
            <span className="dv-search-icon" aria-hidden="true">
              <Search size={13} />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              className="dv-search-input"
              placeholder="Find in chapter…"
              aria-label="Find in chapter"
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
            <div className="dv-toolbar-group" style={{ gap: 4 }}>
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
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {book?.title ? `${book.title} · ` : ''}
            {formatBytes(tab.size)}
          </span>
          <button
            type="button"
            className="dv-btn"
            onClick={() => window.print()}
            title="Print chapter"
            aria-label="Print chapter"
          >
            <Printer size={13} />
          </button>
        </div>
      </div>

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      <div className="dv-doc-layout">
        {showToc && headings.length > 0 && (
          <TocSidebar
            headings={headings}
            activeId={`ch-${chapterIdx}`}
            onSelect={(id) => {
              const idx = Number(id.replace('ch-', ''));
              if (Number.isInteger(idx)) setChapterIdx(idx);
              if (window.innerWidth <= 900) setShowToc(false);
            }}
          />
        )}

        <div className="dv-doc-scroll" ref={scrollRef}>
          {loading ? (
            <div className="dv-state-box" style={{ minHeight: 200 }}>
              <div className="dv-spinner" />
              <span>Opening EPUB book…</span>
            </div>
          ) : (
            <article
              ref={proseRef}
              className="dv-paper dv-prose"
              style={{ fontSize }}
              dangerouslySetInnerHTML={{
                __html: chapterHtml || '<p>Chapter is empty.</p>',
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
