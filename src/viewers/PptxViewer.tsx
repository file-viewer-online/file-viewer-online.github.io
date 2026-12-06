import {
  ArrowDown,
  ArrowUp,
  Copy,
  List,
  Printer,
  Search,
  StickyNote,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { TocSidebar } from '../components/TocSidebar';
import type { TocHeading, ViewerProps } from '../types';
import { copyToClipboard } from '../utils/clipboard';
import { applyDomHighlights, clearDomHighlights, focusDomMatch } from '../utils/domSearch';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { parsePptxBuffer, type PptxSlide } from '../utils/pptxParser';

export default function PptxViewer({ tab, onNotify, searchInputRef }: ViewerProps) {
  const [slides, setSlides] = useState<PptxSlide[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showOutline, setShowOutline] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );
  const [showNotes, setShowNotes] = useState(true);
  const [activeSlideId, setActiveSlideId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const deckRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef<HTMLElement[]>([]);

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
  }, [query, loading, slides, showNotes]);

  useEffect(() => {
    if (marksRef.current.length > 0) {
      const idx = Math.min(activeMatchIdx, marksRef.current.length - 1);
      focusDomMatch(marksRef.current, idx);
    }
  }, [activeMatchIdx]);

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

  const stepMatch = (delta: 1 | -1) => {
    if (matchCount === 0) return;
    const nextIdx = (activeMatchIdx + delta + matchCount) % matchCount;
    setActiveMatchIdx(nextIdx);
    focusDomMatch(marksRef.current, nextIdx);
  };

  const handleSelectSlide = (id: string) => {
    setActiveSlideId(id);
    if (window.innerWidth <= 900) {
      setShowOutline(false);
    }
    const target = scrollRef.current?.querySelector(`#${CSS.escape(id)}`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleCopyText = () => {
    const out = slides
      .map((s) => {
        const body = s.blocks
          .flatMap((b) => b.paragraphs.map((p) => p.text))
          .join('\n');
        const notesText = s.notes.length ? `\n[Notes]\n${s.notes.join('\n')}` : '';
        return `--- Slide ${s.number}: ${s.title} ---\n${body}${notesText}`;
      })
      .join('\n\n');

    void copyToClipboard(out).then((ok) =>
      onNotify(ok ? 'Copied slide text' : 'Failed to copy text', ok ? 'info' : 'warn')
    );
  };

  return (
    <div className="dv-doc-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          {slides.length > 0 && (
            <button
              type="button"
              className={`dv-btn ${showOutline ? 'is-active' : ''}`}
              onClick={() => setShowOutline((v) => !v)}
            >
              <List size={13} />
              <span>Slides ({slides.length})</span>
            </button>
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
            <span>Copy text</span>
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

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      <div className="dv-doc-layout">
        {showOutline && outlineHeadings.length > 0 && (
          <TocSidebar
            headings={outlineHeadings}
            activeId={activeSlideId}
            onSelect={handleSelectSlide}
          />
        )}

        <div className="dv-doc-scroll" ref={scrollRef}>
          {loading ? (
            <div className="dv-state-box" style={{ minHeight: 200 }}>
              <div className="dv-spinner" />
              <span>Parsing presentation…</span>
            </div>
          ) : (
            <div className="dv-pptx-deck" ref={deckRef}>
              {slides.map((slide) => (
                <section
                  key={slide.number}
                  id={`slide-${slide.number}`}
                  className="dv-pptx-slide"
                >
                  <header className="dv-pptx-slide-head">
                    <span className="dv-pptx-slide-num">Slide {slide.number}</span>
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
                                  rIdx === 0 ? (
                                    <th key={cIdx}>{cell}</th>
                                  ) : (
                                    <td key={cIdx}>{cell}</td>
                                  )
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
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
