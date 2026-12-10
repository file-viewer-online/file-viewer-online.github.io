import '../styles/viewer-chrome.css';
import '../styles/document.css';
import '../styles/media.css';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  List,
  Maximize,
  Printer,
  Rows3,
  Search,
  StickyNote,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { TocSidebar } from '../components/TocSidebar';
import { useWorkspaceSidebarSlot } from '../components/WorkspaceSidebarContext';
import type { TocHeading, ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { applyDomHighlights, clearDomHighlights, focusDomMatch } from '../utils/domSearch';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { parsePptxBuffer, type PptxSlide } from '../utils/pptxParser';

export default function PptxViewer({ tab, onNotify, searchInputRef }: ViewerProps) {
  const [slides, setSlides] = useState<PptxSlide[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'deck' | 'scroll'>('deck');
  const [deckIdx, setDeckIdx] = useState(0);
  const [showOutline, setShowOutline] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );
  const [showNotes, setShowNotes] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 768 : true
  );
  const [activeSlideId, setActiveSlideId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const deckRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef<HTMLElement[]>([]);
  const touchSwipeRef = useRef<{ x: number; y: number; time: number } | null>(null);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const onChange = (e: MediaQueryListEvent) => setShowOutline(!e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let urlsToRevoke: string[] = [];
    setLoading(true);
    setError(null);
    setSlides([]);
    setDeckIdx(0);

    parsePptxBuffer(tab.buffer)
      .then((res) => {
        urlsToRevoke = res.objectUrls;
        if (cancelled) {
          urlsToRevoke.forEach((u) => URL.revokeObjectURL(u));
          return;
        }
        setSlides(res.slides);
        setActiveSlideId(res.slides[0] ? `slide-${res.slides[0].number}` : null);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to parse presentation');
        setLoading(false);
      });

    return () => {
      cancelled = true;
      urlsToRevoke.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [tab.id, tab.buffer]);

  useEffect(() => {
    const targetEl = deckRef.current;
    if (!targetEl || loading) {
      marksRef.current = [];
      setMatchCount(0);
      return;
    }

    const q = query.trim();
    if (!q) {
      clearDomHighlights(targetEl);
      marksRef.current = [];
      setMatchCount(0);
      return;
    }

    const marks = applyDomHighlights(targetEl, q);
    marksRef.current = marks;
    setMatchCount(marks.length);
    if (marks.length > 0) {
      focusDomMatch(marks, 0);
    }
  }, [query, loading, slides, showNotes, viewMode, deckIdx]);

  useEffect(() => {
    if (marksRef.current.length > 0) {
      const idx = Math.min(activeMatchIdx, marksRef.current.length - 1);
      focusDomMatch(marksRef.current, idx);
    }
  }, [activeMatchIdx]);

  // Arrow/Space slide navigation in Deck mode
  useEffect(() => {
    if (viewMode !== 'deck' || slides.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        setDeckIdx((i) => {
          const next = Math.min(slides.length - 1, i + 1);
          setActiveSlideId(slides[next] ? `slide-${slides[next].number}` : null);
          return next;
        });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setDeckIdx((i) => {
          const prev = Math.max(0, i - 1);
          setActiveSlideId(slides[prev] ? `slide-${slides[prev].number}` : null);
          return prev;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewMode, slides]);

  const hasAnyNotes = useMemo(() => slides.some((s) => s.notes.length > 0), [slides]);

  const outlineHeadings: TocHeading[] = useMemo(
    () =>
      slides.map((s) => ({
        id: `slide-${s.number}`,
        text: `${s.number}. ${s.title}`,
        depth: 1,
      })),
    [slides]
  );

  const slot = useWorkspaceSidebarSlot({
    label: 'Slides',
    count: outlineHeadings.length,
    available: outlineHeadings.length > 0,
    localOpen: showOutline,
    setLocalOpen: setShowOutline,
  });

  const stepMatch = (delta: 1 | -1) => {
    if (matchCount === 0) return;
    const nextIdx = (activeMatchIdx + delta + matchCount) % matchCount;
    setActiveMatchIdx(nextIdx);
    focusDomMatch(marksRef.current, nextIdx);
  };

  const handleSelectSlide = (id: string) => {
    setActiveSlideId(id);
    const num = Number(id.replace('slide-', ''));
    const idx = slides.findIndex((s) => s.number === num);
    if (idx >= 0) setDeckIdx(idx);

    if (window.innerWidth <= 900) {
      setShowOutline(false);
    }
    if (viewMode === 'scroll') {
      const target = scrollRef.current?.querySelector(`#${CSS.escape(id)}`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  const buildPlainText = () =>
    slides
      .map((s) => {
        const body = s.blocks.flatMap((b) => b.paragraphs.map((p) => p.text)).join('\n');
        const notesText = s.notes.length ? `\n[Notes]\n${s.notes.join('\n')}` : '';
        return `--- Slide ${s.number}: ${s.title} ---\n${body}${notesText}`;
      })
      .join('\n\n');

  const handleCopyText = () => {
    void copyToClipboard(buildPlainText()).then((ok) =>
      onNotify(ok ? 'Copied slide text' : 'Failed to copy text', ok ? 'info' : 'warn')
    );
  };

  const handleExportMd = () => {
    const md = slides
      .map((s) => {
        const lines: string[] = [`## Slide ${s.number}: ${s.title}`];
        for (const b of s.blocks) {
          if (b.kind === 'title') continue;
          for (const p of b.paragraphs) {
            if (!p.text.trim()) continue;
            lines.push(p.isBullet ? `${'  '.repeat(Math.max(0, p.level))}- ${p.text}` : p.text);
          }
        }
        if (s.notes.length > 0) {
          lines.push('', `> **Notes:** ${s.notes.join(' ')}`);
        }
        return lines.join('\n');
      })
      .join('\n\n---\n\n');
    const outName = `${stripExtension(tab.name)}.md`;
    downloadBlob(md, outName, 'text/markdown;charset=utf-8');
    onNotify(`Exported slides to ${outName}`);
  };

  const handleFullscreen = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void el.requestFullscreen?.();
    }
  };

  const renderSlideCard = (slide: PptxSlide) => (
    <section key={slide.number} id={`slide-${slide.number}`} className="dv-pptx-slide">
      <header className="dv-pptx-slide-head">
        <span className="dv-pptx-slide-num">
          Slide {slide.number} / {slides.length}
        </span>
      </header>

      <div className="dv-pptx-slide-body dv-prose">
        {slide.blocks.map((block, bIdx) => {
          if (block.kind === 'title') {
            return (
              <h2 key={bIdx} className="dv-pptx-title">
                {block.paragraphs.map((p) => p.text).join(' ')}
              </h2>
            );
          }
          if (block.kind === 'subtitle') {
            return (
              <p key={bIdx} className="dv-pptx-subtitle">
                {block.paragraphs.map((p) => p.text).join(' ')}
              </p>
            );
          }
          return (
            <div key={bIdx} className="dv-pptx-textblock">
              {block.paragraphs.map((p, pIdx) => (
                <p
                  key={pIdx}
                  className={p.isBullet ? 'dv-pptx-bullet' : 'dv-pptx-para'}
                  style={{ paddingLeft: p.level * 18 }}
                >
                  {p.isBullet ? `• ${p.text}` : p.text}
                </p>
              ))}
            </div>
          );
        })}

        {slide.tables.map((tbl, tIdx) => (
          <div key={tIdx} className="dv-table-wrap">
            <table>
              <tbody>
                {tbl.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) =>
                      rIdx === 0 ? <th key={cIdx}>{cell}</th> : <td key={cIdx}>{cell}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

        {slide.images.length > 0 && (
          <div className="dv-pptx-images">
            {slide.images.map((img, iIdx) => (
              <img key={iIdx} src={img.url} alt={img.alt} className="dv-pptx-img" />
            ))}
          </div>
        )}
      </div>

      {showNotes && slide.notes.length > 0 && (
        <footer className="dv-pptx-notes">
          <span className="dv-pptx-notes-label">Speaker notes</span>
          {slide.notes.map((line, nIdx) => (
            <p key={nIdx}>{line}</p>
          ))}
        </footer>
      )}
    </section>
  );

  const currentSlide = slides[deckIdx];

  return (
    <div className="dv-doc-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          {slides.length > 0 && (
            <button
              type="button"
              className={`dv-btn ${slot.effectiveOpen ? 'is-active' : ''}`}
              onClick={slot.toggleSidebar}
            >
              <List size={13} />
              <span>Slides ({slides.length})</span>
            </button>
          )}

          <div className="dv-segmented" role="tablist" aria-label="Slide layout">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'deck'}
              className={`dv-segmented-btn ${viewMode === 'deck' ? 'is-active' : ''}`}
              onClick={() => setViewMode('deck')}
            >
              <Columns2 size={13} />
              <span>Deck</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'scroll'}
              className={`dv-segmented-btn ${viewMode === 'scroll' ? 'is-active' : ''}`}
              onClick={() => setViewMode('scroll')}
            >
              <Rows3 size={13} />
              <span>Scroll</span>
            </button>
          </div>

          {viewMode === 'deck' && slides.length > 0 && (
            <div className="dv-toolbar-group" style={{ gap: 4 }}>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                disabled={deckIdx <= 0}
                onClick={() => {
                  const prev = Math.max(0, deckIdx - 1);
                  setDeckIdx(prev);
                  setActiveSlideId(slides[prev] ? `slide-${slides[prev].number}` : null);
                }}
                title="Previous slide (←)"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="dv-stat-pill">
                {deckIdx + 1} / {slides.length}
              </span>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                disabled={deckIdx >= slides.length - 1}
                onClick={() => {
                  const next = Math.min(slides.length - 1, deckIdx + 1);
                  setDeckIdx(next);
                  setActiveSlideId(slides[next] ? `slide-${slides[next].number}` : null);
                }}
                title="Next slide (→ / Space)"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}

          {hasAnyNotes && (
            <button
              type="button"
              className={`dv-btn ${showNotes ? 'is-active' : ''}`}
              onClick={() => setShowNotes((v) => !v)}
            >
              <StickyNote size={13} />
              <span>Notes</span>
            </button>
          )}

          <div className="dv-search-box">
            <span className="dv-search-icon" aria-hidden="true">
              <Search size={13} />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              className="dv-search-input"
              placeholder="Search slides…"
              aria-label="Search slides"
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
                title="Previous match (Shift+Enter)"
                aria-label="Previous match"
                onClick={() => stepMatch(-1)}
              >
                <ArrowUp size={13} />
              </button>
              <button
                type="button"
                className="dv-btn dv-btn--icon"
                title="Next match (Enter)"
                aria-label="Next match"
                onClick={() => stepMatch(1)}
              >
                <ArrowDown size={13} />
              </button>
            </div>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {slides.length} {slides.length === 1 ? 'slide' : 'slides'} · {formatBytes(tab.size)}
          </span>
          <button type="button" className="dv-btn" onClick={handleCopyText}>
            <Copy size={13} />
            <span>Copy</span>
          </button>
          <button type="button" className="dv-btn" onClick={handleExportMd}>
            <Download size={13} />
            <span>MD</span>
          </button>
          <button
            type="button"
            className="dv-btn"
            onClick={handleFullscreen}
            title="Present fullscreen"
          >
            <Maximize size={13} />
          </button>
          <button
            type="button"
            className="dv-btn"
            onClick={() => window.print()}
            title="Print or save as PDF"
            aria-label="Print slides"
          >
            <Printer size={13} />
          </button>
        </div>
      </div>

      {viewMode === 'deck' && slides.length > 0 && (
        <div className="dv-progress-strip">
          <div
            className="dv-progress-fill"
            style={{ width: `${Math.round(((deckIdx + 1) / slides.length) * 100)}%` }}
          />
        </div>
      )}

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      <div className="dv-doc-layout">
        {outlineHeadings.length > 0 && (
          <TocSidebar
            headings={outlineHeadings}
            activeId={activeSlideId}
            onSelect={handleSelectSlide}
            open={slot.isPortaled ? true : showOutline}
            onToggle={slot.isPortaled ? undefined : () => setShowOutline((v) => !v)}
            title="Slides"
            portalHost={slot.portalHost}
          />
        )}

        <div className="dv-doc-scroll" ref={scrollRef}>
          {loading ? (
            <div className="dv-state-box" style={{ minHeight: 200 }}>
              <div className="dv-spinner" />
              <span>Parsing presentation…</span>
            </div>
          ) : (
            <div
              className="dv-pptx-deck"
              ref={deckRef}
              onTouchStart={(e) => {
                if (viewMode !== 'deck' || e.touches.length !== 1) return;
                touchSwipeRef.current = {
                  x: e.touches[0].clientX,
                  y: e.touches[0].clientY,
                  time: performance.now(),
                };
              }}
              onTouchEnd={(e) => {
                const start = touchSwipeRef.current;
                touchSwipeRef.current = null;
                if (!start || viewMode !== 'deck' || e.changedTouches.length !== 1) return;
                const dx = e.changedTouches[0].clientX - start.x;
                const dy = e.changedTouches[0].clientY - start.y;
                if (performance.now() - start.time < 550 && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                  if (dx < 0) {
                    setDeckIdx((i) => Math.min(slides.length - 1, i + 1));
                  } else {
                    setDeckIdx((i) => Math.max(0, i - 1));
                  }
                }
              }}
            >
              {viewMode === 'deck' && currentSlide
                ? renderSlideCard(currentSlide)
                : slides.map(renderSlideCard)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
