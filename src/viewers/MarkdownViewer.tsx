import '../styles/viewer-chrome.css';
import '../styles/document.css';
import 'katex/dist/katex.min.css';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Code2,
  Copy,
  Download,
  List,
  Printer,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import { TocSidebar } from '../components/TocSidebar';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { applyDomHighlights, clearDomHighlights, focusDomMatch } from '../utils/domSearch';
import { decodeBuffer } from '../utils/encoding';
import { formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';
import { renderMarkdown } from '../utils/markdownRenderer';

type MdMode = 'preview' | 'raw';

export default function MarkdownViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const [mode, setMode] = useState<MdMode>('preview');
  const [showToc, setShowToc] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );
  const [query, setQuery] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const proseContainerRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef<HTMLElement[]>([]);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const rendered = useMemo(() => renderMarkdown(decoded.text), [decoded.text]);

  useEffect(() => {
    setActiveHeadingId(rendered.headings[0]?.id ?? null);
  }, [tab.id, rendered.headings]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const onChange = (e: MediaQueryListEvent) => {
      setShowToc(!e.matches);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Scroll-spy active heading inside scroll container
  useEffect(() => {
    const container = scrollRef.current;
    if (!container || mode !== 'preview' || rendered.headings.length === 0) return;

    const onScroll = () => {
      const containerTop = container.getBoundingClientRect().top;
      let currentId = rendered.headings[0]?.id ?? null;
      for (const h of rendered.headings) {
        const el = container.querySelector(`#${CSS.escape(h.id)}`);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top - containerTop <= 72) {
          currentId = h.id;
        } else {
          break;
        }
      }
      setActiveHeadingId(currentId);
    };

    container.addEventListener('scroll', onScroll, { passive: true });
    return () => container.removeEventListener('scroll', onScroll);
  }, [mode, rendered.headings]);

  // Apply in-document DOM search highlights in Preview mode
  useEffect(() => {
    if (mode !== 'preview') {
      marksRef.current = [];
      setMatchCount(0);
      return;
    }
    const el = proseContainerRef.current;
    if (!el) return;

    const q = query.trim();
    if (!q) {
      clearDomHighlights(el);
      marksRef.current = [];
      setMatchCount(0);
      return;
    }

    const marks = applyDomHighlights(el, q);
    marksRef.current = marks;
    setMatchCount(marks.length);
    if (marks.length > 0) {
      focusDomMatch(marks, 0);
    }
  }, [mode, query, rendered.html]);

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

  const handleProseClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    const copyBtn = target?.closest('.dv-code-copy') as HTMLButtonElement | null;
    if (!copyBtn) return;

    const codeBlock = copyBtn.closest('.dv-codeblock');
    const codeText = codeBlock?.querySelector('pre code')?.textContent ?? '';
    if (!codeText) return;

    void copyToClipboard(codeText).then((ok) => {
      if (!ok) {
        onNotify('Failed to copy — check clipboard permissions');
        return;
      }
      const old = copyBtn.textContent;
      copyBtn.textContent = 'Copied';
      onNotify('Copied code block');
      window.setTimeout(() => {
        copyBtn.textContent = old || 'Copy';
      }, 1200);
    });
  };

  const copyAllMarkdown = () => {
    void copyToClipboard(decoded.text).then((ok) =>
      onNotify(
        ok ? 'Copied Markdown source' : 'Failed to copy — check clipboard permissions'
      )
    );
  };

  const downloadHtml = () => {
    const htmlDoc = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${tab.name}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.7; color: #16181d; max-width: 760px; margin: 40px auto; padding: 0 20px; }
  pre, code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  pre { background: #f4f6fa; border: 1px solid #dfe3ea; border-radius: 8px; padding: 14px; overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; margin: 16px 0; }
  th, td { border: 1px solid #dfe3ea; padding: 8px 10px; text-align: left; }
  th { background: #f4f6fa; }
  blockquote { border-left: 3px solid #126bcf; margin: 16px 0; padding: 4px 14px; color: #4b5563; }
</style>
</head>
<body>
${rendered.html}
</body>
</html>`;
    downloadBlob(htmlDoc, `${stripExtension(tab.name)}.html`, 'text/html;charset=utf-8');
    onNotify('Downloaded standalone HTML');
  };

  return (
    <div className="dv-doc-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          <div className="dv-segmented" role="tablist" aria-label="Markdown view">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'preview'}
              className={`dv-segmented-btn ${mode === 'preview' ? 'is-active' : ''}`}
              onClick={() => setMode('preview')}
            >
              <BookOpen size={13} />
              <span>Preview</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'raw'}
              className={`dv-segmented-btn ${mode === 'raw' ? 'is-active' : ''}`}
              onClick={() => setMode('raw')}
            >
              <Code2 size={13} />
              <span>Source</span>
            </button>
          </div>

          {mode === 'preview' && rendered.headings.length > 0 && (
            <button
              type="button"
              className={`dv-btn ${showToc ? 'is-active' : ''}`}
              onClick={() => setShowToc((v) => !v)}
            >
              <List size={13} />
              <span>Contents ({rendered.headings.length})</span>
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
                if (e.key === 'Enter' && mode === 'preview') {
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
                  {mode === 'preview' && (
                    <span>
                      {matchCount > 0
                        ? `${Math.min(activeMatchIdx, matchCount - 1) + 1}/${formatNumber(matchCount)}`
                        : '0'}
                    </span>
                  )}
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

          {mode === 'preview' && query && matchCount > 0 && (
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
            {formatNumber(rendered.wordCount)} words · {rendered.readingMinutes} min read
          </span>
          <button type="button" className="dv-btn" onClick={copyAllMarkdown}>
            <Copy size={13} />
            <span>Copy</span>
          </button>
          <button
            type="button"
            className="dv-btn"
            onClick={downloadHtml}
            title="Download as HTML"
            aria-label="Download HTML"
          >
            <Download size={13} />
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
          <span className="dv-divider-v" aria-hidden="true" />
          <FormatEncodingControls
            kind={tab.kind}
            encoding={tab.encoding}
            detectedEncoding={decoded.encoding}
            onChangeKind={(k) => onChangeKind(tab.id, k)}
            onChangeEncoding={(enc) => onChangeEncoding(tab.id, enc)}
          />
        </div>
      </div>

      <div className="dv-doc-layout">
        {mode === 'preview' && showToc && rendered.headings.length > 0 && (
          <TocSidebar
            headings={rendered.headings}
            activeId={activeHeadingId}
            onSelect={handleSelectHeading}
          />
        )}

        <div className="dv-doc-scroll" ref={scrollRef}>
          {mode === 'raw' ? (
            <pre className="dv-raw-paper">
              {query.trim() ? highlightMatches(decoded.text, query.trim()) : decoded.text}
            </pre>
          ) : (
            <article className="dv-paper">
              {rendered.frontmatter.length > 0 && (
                <div className="dv-frontmatter" aria-label="Document metadata">
                  {rendered.frontmatter.map((item, idx) => (
                    <span key={idx} className="dv-frontmatter-item">
                      <span className="dv-frontmatter-key">{item.key}:</span>
                      <span className="dv-frontmatter-val">{item.value}</span>
                    </span>
                  ))}
                </div>
              )}

              <div
                ref={proseContainerRef}
                className="dv-prose"
                onClick={handleProseClick}
                dangerouslySetInnerHTML={{ __html: rendered.html }}
              />
            </article>
          )}
        </div>
      </div>
    </div>
  );
}
