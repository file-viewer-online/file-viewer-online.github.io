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
import type { MermaidTheme } from '../utils/mermaidRenderer';
import { renderMarkdown } from '../utils/markdownRenderer';
import { hydrateLocalMarkdownImages } from '../utils/workspaceResolve';

type MdMode = 'preview' | 'raw';

function readDomTheme(): MermaidTheme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

const markdownRenderCache = new WeakMap<
  ArrayBuffer,
  Map<string, ReturnType<typeof renderMarkdown>>
>();

export default function MarkdownViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
  resolveAsset,
  hasWorkspace,
  assetContextKey,
}: ViewerProps) {
  const [mode, setMode] = useState<MdMode>('preview');
  const [showToc, setShowToc] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );
  const [query, setQuery] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [theme, setTheme] = useState<MermaidTheme>(readDomTheme);
  const [lightboxSvg, setLightboxSvg] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const proseContainerRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef<HTMLElement[]>([]);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const rendered = useMemo(() => {
    let byEnc = markdownRenderCache.get(tab.buffer);
    const cached = byEnc?.get(tab.encoding);
    if (cached) return cached;
    const result = renderMarkdown(decoded.text);
    if (!byEnc) {
      byEnc = new Map();
      markdownRenderCache.set(tab.buffer, byEnc);
    }
    byEnc.set(tab.encoding, result);
    return result;
  }, [tab.buffer, tab.encoding, decoded.text]);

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

  // Hydrate Mermaid diagrams only when preview HTML actually contains Mermaid blocks
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => {
      const next = readDomTheme();
      setTheme((prev) => (prev === next ? prev : next));
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, []);

  const resolveAssetRef = useRef(resolveAsset);
  resolveAssetRef.current = resolveAsset;

  useEffect(() => {
    if (mode !== 'preview') return;
    const container = proseContainerRef.current;
    if (!container) return;
    return hydrateLocalMarkdownImages(
      container,
      (rawSrc) => resolveAssetRef.current?.(rawSrc) ?? Promise.resolve(null),
      { hasWorkspace }
    );
  }, [mode, rendered.html, hasWorkspace, assetContextKey, tab.workspacePath]);

  useEffect(() => {
    if (mode !== 'preview') return;
    const container = proseContainerRef.current;
    if (!container || !container.querySelector('.dv-mermaid-block')) return;
    const ctrl = new AbortController();
    void import('../utils/mermaidRenderer').then(({ hydrateMermaidBlocks }) => {
      if (!ctrl.signal.aborted) {
        void hydrateMermaidBlocks(container, { theme, signal: ctrl.signal });
      }
    });
    return () => ctrl.abort();
  }, [mode, rendered.html, theme]);

  useEffect(() => {
    if (!lightboxSvg) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxSvg(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxSvg]);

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

    // Smooth-scroll internal heading anchor links
    const anchor = target?.closest('a[href^="#"]') as HTMLAnchorElement | null;
    if (anchor) {
      const hash = anchor.getAttribute('href')?.slice(1);
      if (hash) {
        const dest = scrollRef.current?.querySelector(`#${CSS.escape(hash)}`);
        if (dest) {
          e.preventDefault();
          dest.scrollIntoView({ behavior: 'smooth', block: 'start' });
          setActiveHeadingId(hash);
          return;
        }
      }
    }

    const mmdBtn = target?.closest('.dv-mermaid-btn') as HTMLButtonElement | null;
    if (mmdBtn) {
      const block = mmdBtn.closest('.dv-mermaid-block') as HTMLElement | null;
      const action = mmdBtn.dataset.mmdAction;
      if (!block || !action) return;

      const sourceCode = block.querySelector('.dv-mermaid-code code')?.textContent ?? '';
      const svgEl = block.querySelector('.dv-mermaid-canvas svg');
      const allBlocks = Array.from(
        proseContainerRef.current?.querySelectorAll('.dv-mermaid-block') ?? []
      );
      const diagramIdx = Math.max(0, allBlocks.indexOf(block)) + 1;
      const baseName = `${stripExtension(tab.name)}-diagram-${diagramIdx}`;

      if (action === 'toggle') {
        const showSource = !block.classList.contains('is-source');
        block.classList.toggle('is-source', showSource);
        mmdBtn.textContent = showSource ? 'Diagram' : 'Source';
      } else if (action === 'zoom') {
        if (!svgEl) {
          onNotify('Diagram is not rendered yet', 'warn');
          return;
        }
        const rawSvg = svgEl.outerHTML;
        void import('../utils/mermaidRenderer').then(({ ensureStandaloneSvg }) => {
          setLightboxSvg(ensureStandaloneSvg(rawSvg).svg);
        });
      } else if (action === 'copy') {
        if (!sourceCode) return;
        void copyToClipboard(sourceCode).then((ok) =>
          onNotify(ok ? 'Copied Mermaid source' : 'Failed to copy — check clipboard permissions')
        );
      } else if (action === 'svg') {
        if (!svgEl) {
          onNotify('Diagram is not rendered yet', 'warn');
          return;
        }
        const rawSvg = svgEl.outerHTML;
        void import('../utils/mermaidRenderer').then(({ ensureStandaloneSvg }) => {
          const { svg } = ensureStandaloneSvg(rawSvg);
          downloadBlob(svg, `${baseName}.svg`, 'image/svg+xml;charset=utf-8');
          onNotify(`Downloaded ${baseName}.svg`);
        });
      } else if (action === 'png') {
        if (!svgEl) {
          onNotify('Diagram is not rendered yet', 'warn');
          return;
        }
        const rawSvg = svgEl.outerHTML;
        void import('../utils/mermaidRenderer')
          .then(({ mermaidSvgToPngBlob }) => mermaidSvgToPngBlob(rawSvg, sourceCode, theme))
          .then((blob) => {
            downloadBlob(blob, `${baseName}.png`, 'image/png');
            onNotify(`Downloaded ${baseName}.png`);
          })
          .catch(() => onNotify('Failed to export Mermaid PNG', 'warn'));
      }
      return;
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
      onNotify('Copied code block');
      window.setTimeout(() => {
        copyBtn.classList.remove('is-copied');
      }, 1400);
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
    let bodyHtml = rendered.html;
    if (mode === 'preview' && proseContainerRef.current && !query.trim()) {
      const clone = proseContainerRef.current.cloneNode(true) as HTMLElement;
      clone.querySelectorAll<HTMLImageElement>('img[data-local-src]').forEach((img) => {
        const orig = img.getAttribute('data-local-src');
        if (orig) {
          img.setAttribute('src', orig);
        }
        img.removeAttribute('data-local-src');
        img.classList.remove('dv-md-local-img', 'is-loading', 'is-missing');
      });
      clone.querySelectorAll('.dv-md-img-missing').forEach((el) => el.remove());
      bodyHtml = clone.innerHTML;
    }
    const htmlDoc = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${tab.name}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif; font-size: 16px; line-height: 1.5; color: #1f2328; background: #ffffff; max-width: 980px; margin: 40px auto; padding: 0 32px; }
  h1, h2 { padding-bottom: 0.3em; border-bottom: 1px solid #d1d9e0b3; font-weight: 600; }
  a { color: #0969da; text-decoration: none; } a:hover { text-decoration: underline; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 85%; padding: 0.2em 0.4em; background: rgba(129, 139, 152, 0.12); border-radius: 6px; }
  pre { background: #f6f8fa; border-radius: 6px; padding: 16px; overflow-x: auto; font-size: 85%; line-height: 1.45; }
  pre code { padding: 0; background: transparent; font-size: 100%; }
  table { border-collapse: collapse; margin: 16px 0; }
  th, td { border: 1px solid #d1d9e0; padding: 6px 13px; }
  tr:nth-child(2n) { background: #f6f8fa; }
  blockquote { border-left: 0.25em solid #d1d9e0; margin: 16px 0; padding: 0 1em; color: #59636e; }
  .dv-mermaid-bar, .dv-mermaid-code, .gh-anchor, .gh-code-actions { display: none; }
</style>
</head>
<body>
${bodyHtml}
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
            <pre className="dv-raw-paper">
              {query.trim() ? highlightMatches(decoded.text, query.trim()) : decoded.text}
            </pre>
          ) : (
            <article className="dv-gh-readme">
              <header className="dv-gh-readme-head">
                <span className="dv-gh-readme-title">
                  <BookOpen size={15} strokeWidth={1.8} aria-hidden="true" />
                  <span>{tab.name}</span>
                </span>
                <span className="dv-gh-readme-meta">
                  {formatNumber(rendered.wordCount)} words · {rendered.readingMinutes} min read
                </span>
              </header>

              <div className="dv-gh-readme-inner">
                {rendered.frontmatter.length > 0 && (
                  <div className="dv-gh-frontmatter" aria-label="Document metadata">
                    <table>
                      <thead>
                        <tr>
                          {rendered.frontmatter.map((item, idx) => (
                            <th key={idx}>{item.key}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          {rendered.frontmatter.map((item, idx) => (
                            <td key={idx}>{item.value}</td>
                          ))}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}

                <div
                  ref={proseContainerRef}
                  className="markdown-body"
                  onClick={handleProseClick}
                  dangerouslySetInnerHTML={{ __html: rendered.html }}
                />
              </div>
            </article>
          )}
        </div>
      </div>

      {lightboxSvg && (
        <div
          className="dv-mermaid-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Enlarged Mermaid diagram"
          onClick={() => setLightboxSvg(null)}
        >
          <button
            type="button"
            className="dv-btn dv-btn--icon dv-mermaid-lightbox-close"
            onClick={() => setLightboxSvg(null)}
            aria-label="Close diagram zoom"
          >
            <X size={16} />
          </button>
          <div
            className="dv-mermaid-lightbox-inner"
            onClick={(e) => e.stopPropagation()}
            dangerouslySetInnerHTML={{ __html: lightboxSvg }}
          />
        </div>
      )}
    </div>
  );
}
