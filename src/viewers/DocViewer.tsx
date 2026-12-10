import '../styles/viewer-chrome.css';
import '../styles/document.css';
import { renderAsync } from 'docx-preview';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Copy,
  FileText,
  List,
  Printer,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { TocSidebar } from '../components/TocSidebar';
import { useWorkspaceSidebarSlot } from '../components/WorkspaceSidebarContext';
import type { TocHeading, ViewerProps } from '../types';
import { copyToClipboard } from '../utils/clipboard';
import {
  detectRichDocFormat,
  extractLegacyDocText,
  parseDocxToReader,
  parseOdtToReader,
  parseRtfToReader,
} from '../utils/docParser';
import { applyDomHighlights, clearDomHighlights, focusDomMatch } from '../utils/domSearch';
import { formatBytes, formatNumber } from '../utils/formatBytes';

type DocMode = 'reader' | 'original';

export default function DocViewer({ tab, onNotify, searchInputRef }: ViewerProps) {
  const [mode, setMode] = useState<DocMode>('reader');
  const [showToc, setShowToc] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );
  const [query, setQuery] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const [readerLoading, setReaderLoading] = useState(false);
  const [originalLoading, setOriginalLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readerHtml, setReaderHtml] = useState('');
  const [headings, setHeadings] = useState<TocHeading[]>([]);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const readerProseRef = useRef<HTMLElement>(null);
  const originalContainerRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef<HTMLElement[]>([]);

  const isLegacyDoc = tab.kind === 'doc';
  const richSubtype = useMemo(
    () => (isLegacyDoc ? 'doc' : detectRichDocFormat(tab.buffer, tab.name)),
    [isLegacyDoc, tab.buffer, tab.name]
  );

  const slot = useWorkspaceSidebarSlot({
    label: 'Outline',
    count: headings.length,
    available: !isLegacyDoc && mode === 'reader' && headings.length > 0,
    localOpen: showToc,
    setLocalOpen: setShowToc,
  });

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const onChange = (e: MediaQueryListEvent) => {
      setShowToc(!e.matches);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (richSubtype !== 'docx') {
      setMode('reader');
    }
  }, [tab.id, richSubtype]);

  const legacyParagraphs = useMemo(() => {
    if (!isLegacyDoc) return [];
    return extractLegacyDocText(tab.buffer);
  }, [isLegacyDoc, tab.buffer]);

  // Parse .docx / .odt / .rtf for Reader Mode
  useEffect(() => {
    if (isLegacyDoc) return;
    let cancelled = false;
    setReaderLoading(true);
    setError(null);

    const run =
      richSubtype === 'rtf'
        ? Promise.resolve().then(() => parseRtfToReader(tab.buffer))
        : richSubtype === 'odt'
        ? parseOdtToReader(tab.buffer)
        : parseDocxToReader(tab.buffer.slice(0));

    run
      .then((res) => {
        if (cancelled) return;
        setReaderHtml(res.html);
        setHeadings(res.headings);
        setActiveHeadingId(res.headings[0]?.id ?? null);
        setReaderLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to parse document');
        setReaderLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tab.id, tab.buffer, isLegacyDoc, richSubtype]);

  // Render .docx for Original Word Layout Mode
  useEffect(() => {
    if (richSubtype !== 'docx' || mode !== 'original') return;
    const container = originalContainerRef.current;
    if (!container) return;

    let cancelled = false;
    setOriginalLoading(true);
    setError(null);
    container.innerHTML = '';

    renderAsync(tab.buffer.slice(0), container, undefined, {
      className: 'docx',
      inWrapper: true,
      ignoreWidth: false,
      ignoreHeight: false,
      ignoreFonts: false,
      breakPages: true,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true,
      useBase64URL: true,
    })
      .then(() => {
        if (!cancelled) setOriginalLoading(false);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to render original layout');
          setOriginalLoading(false);
        }
      });

    return () => {
      cancelled = true;
      setOriginalLoading(false);
    };
  }, [tab.id, tab.buffer, richSubtype, mode]);

  const isLoading = mode === 'reader' ? readerLoading : originalLoading;

  useEffect(() => {
    const targetEl =
      isLegacyDoc || mode === 'reader'
        ? readerProseRef.current
        : originalContainerRef.current;

    if (!targetEl || isLoading) {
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
  }, [query, mode, readerHtml, isLoading, isLegacyDoc]);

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

  const handleSelectHeading = (id: string) => {
    setActiveHeadingId(id);
    if (window.innerWidth <= 900) {
      setShowToc(false);
    }
    const target = scrollRef.current?.querySelector(`#${CSS.escape(id)}`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const copyPlainText = () => {
    const text = isLegacyDoc
      ? legacyParagraphs.join('\n\n')
      : mode === 'original'
      ? originalContainerRef.current?.textContent ?? ''
      : readerProseRef.current?.textContent ?? '';
    if (!text.trim()) return;
    void copyToClipboard(text.trim()).then((ok) =>
      onNotify(ok ? 'Copied plain text' : 'Failed to copy — check clipboard permissions')
    );
  };

  return (
    <div className="dv-doc-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          {richSubtype === 'docx' ? (
            <div className="dv-segmented" role="tablist" aria-label="Word view">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'reader'}
                className={`dv-segmented-btn ${mode === 'reader' ? 'is-active' : ''}`}
                onClick={() => setMode('reader')}
              >
                <BookOpen size={13} />
                <span>Reader</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'original'}
                className={`dv-segmented-btn ${mode === 'original' ? 'is-active' : ''}`}
                onClick={() => setMode('original')}
              >
                <FileText size={13} />
                <span>Original</span>
              </button>
            </div>
          ) : (
            <span className="dv-stat-pill">
              {richSubtype === 'odt'
                ? 'OpenDocument (.odt)'
                : richSubtype === 'rtf'
                ? 'Rich Text (.rtf)'
                : 'Legacy Word (.doc)'}
            </span>
          )}

          {!isLegacyDoc && mode === 'reader' && headings.length > 0 && (
            <button
              type="button"
              className={`dv-btn ${slot.effectiveOpen ? 'is-active' : ''}`}
              onClick={slot.toggleSidebar}
            >
              <List size={13} />
              <span>Contents ({headings.length})</span>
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
              placeholder="Search document…"
              aria-label="Search document"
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
          <span className="dv-stat-pill">{formatBytes(tab.size)}</span>
          <button type="button" className="dv-btn" onClick={copyPlainText}>
            <Copy size={13} />
            <span>Copy text</span>
          </button>
          <button
            type="button"
            className="dv-btn"
            onClick={() => window.print()}
            title="Print or save as PDF"
            aria-label="Print document"
          >
            <Printer size={13} />
          </button>
        </div>
      </div>

      {isLegacyDoc && (
        <div className="dv-banner-warn">
          <span>
            Legacy Word 97–2003 binary format (.doc). Best-effort text extraction shown below — save as .docx for full layout.
          </span>
        </div>
      )}

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      <div className="dv-doc-layout">
        {!isLegacyDoc && mode === 'reader' && headings.length > 0 && (
          <TocSidebar
            headings={headings}
            activeId={activeHeadingId}
            onSelect={handleSelectHeading}
            open={slot.isPortaled ? true : showToc}
            onToggle={slot.isPortaled ? undefined : () => setShowToc((v) => !v)}
            portalHost={slot.portalHost}
          />
        )}

        <div className="dv-doc-scroll" ref={scrollRef}>
          {isLoading && (
            <div className="dv-state-box" style={{ minHeight: 200 }}>
              <div className="dv-spinner" />
              <span>Parsing document…</span>
            </div>
          )}

          {isLegacyDoc ? (
            <article className="dv-paper dv-prose" ref={readerProseRef}>
              {legacyParagraphs.length === 0 ? (
                <p>No readable text could be extracted from this .doc file. Try converting it to .docx.</p>
              ) : (
                legacyParagraphs.map((p, idx) => <p key={idx}>{p}</p>)
              )}
            </article>
          ) : mode === 'reader' ? (
            !readerLoading &&
            !error && (
              <article
                ref={readerProseRef}
                className="dv-paper dv-prose"
                dangerouslySetInnerHTML={{
                  __html: readerHtml || '<p>Document is empty.</p>',
                }}
              />
            )
          ) : (
            <div className="dv-docx-desk" ref={originalContainerRef} />
          )}
        </div>
      </div>
    </div>
  );
}
