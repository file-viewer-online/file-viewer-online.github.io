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
import { useWorkspaceSidebarSlot } from '../components/WorkspaceSidebarContext';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { applyDomHighlights, clearDomHighlights, focusDomMatch } from '../utils/domSearch';
import { decodeBuffer } from '../utils/encoding';
import { formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';
import { hljs } from '../utils/hljs';
import { renderLatex } from '../utils/latexRenderer';

type TexMode = 'preview' | 'raw';

const latexRenderCache = new WeakMap<
  ArrayBuffer,
  Map<string, ReturnType<typeof renderLatex>>
>();

export default function LatexViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const [mode, setMode] = useState<TexMode>('preview');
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

  const rendered = useMemo(() => {
    let byEnc = latexRenderCache.get(tab.buffer);
    const cached = byEnc?.get(tab.encoding);
    if (cached) return cached;
    const result = renderLatex(decoded.text);
    if (!byEnc) {
      byEnc = new Map();
      latexRenderCache.set(tab.buffer, byEnc);
    }
    byEnc.set(tab.encoding, result);
    return result;
  }, [tab.buffer, tab.encoding, decoded.text]);

  const highlightedSource = useMemo(() => {
    if (mode !== 'raw' || query.trim() || decoded.text.length > 350_000) return null;
    try {
      return hljs.highlight(decoded.text, { language: 'latex' }).value;
    } catch {
      return null;
    }
  }, [mode, query, decoded.text]);

  const slot = useWorkspaceSidebarSlot({
    label: 'Outline',
    count: rendered.headings.length,
    available: mode === 'preview' && rendered.headings.length > 0,
    localOpen: showToc,
    setLocalOpen: setShowToc,
  });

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

    const anchor = target?.closest('a[href^="#"]') as HTMLAnchorElement | null;
    if (anchor) {
      const hash = anchor.getAttribute('href')?.slice(1);
      if (hash) {
        const dest = scrollRef.current?.querySelector(`#${CSS.escape(hash)}`);
        if (dest) {
          e.preventDefault();
          dest.scrollIntoView({ behavior: 'smooth', block: 'start' });
          if (rendered.headings.some((h) => h.id === hash)) {
            setActiveHeadingId(hash);
          }
          return;
        }
      }
    }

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
      copyBtn.classList.add('is-copied');
      onNotify('Copied code listing');
      window.setTimeout(() => {
        copyBtn.classList.remove('is-copied');
      }, 1400);
    });
  };

  const copyAllSource = () => {
    void copyToClipboard(decoded.text).then((ok) =>
      onNotify(
        ok ? 'Copied LaTeX source' : 'Failed to copy — check clipboard permissions'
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
  body { font-family: Georgia, "Times New Roman", "Noto Serif", serif; font-size: 16px; line-height: 1.65; color: #1f2328; background: #ffffff; max-width: 820px; margin: 40px auto; padding: 0 32px; }
  h1, h2, h3 { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; font-weight: 600; }
  table { border-collapse: collapse; margin: 16px auto; }
  th, td { border-top: 1px solid #d1d9e0; border-bottom: 1px solid #d1d9e0; padding: 6px 12px; }
  .dv-tex-eq-row { display: flex; align-items: center; justify-content: space-between; margin: 14px 0; }
  .dv-tex-eq-math { flex: 1; text-align: center; }
  .dv-tex-theorem { border-left: 3px solid #2563eb; background: #f8fafc; padding: 10px 14px; margin: 14px 0; }
  .dv-tex-abstract { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px; margin: 16px 0; }
  .gh-code-actions { display: none; }
</style>
</head>
<body>
${rendered.html}
</body>
</html>`;
    downloadBlob(htmlDoc, `${stripExtension(tab.name)}.html`, 'text/html;charset=utf-8');
    onNotify('Downloaded standalone HTML');
  };

  const statParts = [
    `${formatNumber(rendered.wordCount)} words`,
    rendered.equationCount > 0 ? `${formatNumber(rendered.equationCount)} eq` : '',
    `${rendered.readingMinutes} min read`,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="dv-doc-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          <div className="dv-segmented" role="tablist" aria-label="LaTeX view">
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
              className={`dv-btn ${slot.effectiveOpen ? 'is-active' : ''}`}
              onClick={slot.toggleSidebar}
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
              aria-label="Search LaTeX document"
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
          <span className="dv-stat-pill">{statParts}</span>
          <button type="button" className="dv-btn" onClick={copyAllSource}>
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
        {mode === 'preview' && rendered.headings.length > 0 && (
          <TocSidebar
            headings={rendered.headings}
            activeId={activeHeadingId}
            onSelect={handleSelectHeading}
            open={slot.isPortaled ? true : showToc}
            onToggle={slot.isPortaled ? undefined : () => setShowToc((v) => !v)}
            portalHost={slot.portalHost}
          />
        )}

        <div className="dv-doc-scroll dv-gh-scroll" ref={scrollRef}>
          {mode === 'raw' ? (
            highlightedSource ? (
              <pre className="dv-raw-paper">
                <code
                  className="hljs language-latex"
                  dangerouslySetInnerHTML={{ __html: highlightedSource }}
                />
              </pre>
            ) : (
              <pre className="dv-raw-paper">
                {query.trim() ? highlightMatches(decoded.text, query.trim()) : decoded.text}
              </pre>
            )
          ) : (
            <article className="dv-gh-readme dv-tex-paper">
              <header className="dv-gh-readme-head">
                <span className="dv-gh-readme-title">
                  <BookOpen size={15} strokeWidth={1.8} aria-hidden="true" />
                  <span>{tab.name}</span>
                </span>
                <span className="dv-gh-readme-meta">
                  {[
                    rendered.metadata.documentClass ? `\\documentclass{${rendered.metadata.documentClass}}` : '',
                    rendered.macroCount > 0 ? `${rendered.macroCount} macros` : '',
                    statParts,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </header>

              <div className="dv-gh-readme-inner">
                <div
                  ref={proseContainerRef}
                  className="markdown-body dv-tex-body"
                  onClick={handleProseClick}
                  dangerouslySetInnerHTML={{ __html: rendered.html }}
                />
              </div>
            </article>
          )}
        </div>
      </div>
    </div>
  );
}
