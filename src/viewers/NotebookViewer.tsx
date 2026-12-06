import DOMPurify from 'dompurify';
import 'katex/dist/katex.min.css';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Copy,
  Download,
  Eye,
  EyeOff,
  List,
  Printer,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import { TocSidebar } from '../components/TocSidebar';
import type { TocHeading, ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { applyDomHighlights, clearDomHighlights, focusDomMatch } from '../utils/domSearch';
import { decodeBuffer } from '../utils/encoding';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { hljs } from '../utils/hljs';
import { renderMarkdown } from '../utils/markdownRenderer';

interface RawNbOutput {
  output_type?: string;
  name?: string;
  text?: string | string[];
  data?: Record<string, string | string[]>;
  ename?: string;
  evalue?: string;
  traceback?: string[];
}

interface RawNbCell {
  cell_type?: 'markdown' | 'code' | 'raw' | string;
  source?: string | string[];
  execution_count?: number | null;
  outputs?: RawNbOutput[];
}

interface RawNotebook {
  cells?: RawNbCell[];
  worksheets?: Array<{ cells?: RawNbCell[] }>; // nbformat v3 fallback
  metadata?: {
    kernelspec?: { language?: string; display_name?: string };
    language_info?: { name?: string };
  };
  nbformat?: number;
}

function joinSource(src: string | string[] | undefined): string {
  if (!src) return '';
  return Array.isArray(src) ? src.join('') : String(src);
}

function stripAnsi(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeImageBase64(raw: string | string[]): string {
  return joinSource(raw).replace(/\s+/g, '');
}

export default function NotebookViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const [mode, setMode] = useState<'notebook' | 'raw'>('notebook');
  const [showOutputs, setShowOutputs] = useState(true);
  const [showToc, setShowToc] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 960 : true
  );
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const docRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef<HTMLElement[]>([]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 960px)');
    const onChange = (e: MediaQueryListEvent) => setShowToc(!e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const parsed = useMemo(() => {
    try {
      const nb = JSON.parse(decoded.text) as RawNotebook;
      const cells = Array.isArray(nb.cells)
        ? nb.cells
        : Array.isArray(nb.worksheets?.[0]?.cells)
        ? nb.worksheets![0].cells!
        : null;
      if (!cells) {
        return { error: 'Not a valid Jupyter Notebook (.ipynb) file', cells: [], lang: 'python' };
      }
      const lang = (
        nb.metadata?.kernelspec?.language ||
        nb.metadata?.language_info?.name ||
        'python'
      ).toLowerCase();
      return { error: null, cells, lang };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'Invalid JSON in notebook',
        cells: [] as RawNbCell[],
        lang: 'python',
      };
    }
  }, [decoded.text]);

  const renderedCells = useMemo(() => {
    const headings: TocHeading[] = [];
    const seenIds = new Map<string, number>();

    const items = parsed.cells.map((cell, idx) => {
      const source = joinSource(cell.source);
      const cellType = cell.cell_type ?? 'raw';

      if (cellType === 'markdown') {
        const md = renderMarkdown(source);
        let rewrittenHtml = md.html;
        for (const h of md.headings) {
          const count = seenIds.get(h.id) ?? 0;
          seenIds.set(h.id, count + 1);
          const uniqueId = `nb-c${idx}-${h.id}-${count}`;
          rewrittenHtml = rewrittenHtml.replace(`id="${h.id}"`, `id="${uniqueId}"`);
          headings.push({ ...h, id: uniqueId });
        }
        return {
          idx,
          cellType: 'markdown' as const,
          source,
          mdHtml: rewrittenHtml,
          codeHtml: '',
          executionCount: null,
          outputs: [] as RawNbOutput[],
        };
      }

      if (cellType === 'code') {
        const hlLang = hljs.getLanguage(parsed.lang) ? parsed.lang : 'python';
        let codeHtml = '';
        try {
          codeHtml = hljs.highlight(source, { language: hlLang }).value;
        } catch {
          codeHtml = escapeHtml(source);
        }
        return {
          idx,
          cellType: 'code' as const,
          source,
          mdHtml: '',
          codeHtml,
          executionCount: cell.execution_count ?? null,
          outputs: Array.isArray(cell.outputs) ? cell.outputs : [],
        };
      }

      return {
        idx,
        cellType: 'raw' as const,
        source,
        mdHtml: '',
        codeHtml: '',
        executionCount: null,
        outputs: [] as RawNbOutput[],
      };
    });

    return { items, headings };
  }, [parsed]);

  useEffect(() => {
    setActiveHeadingId(renderedCells.headings[0]?.id ?? null);
  }, [tab.id, renderedCells.headings]);

  useEffect(() => {
    const targetEl = docRef.current;
    if (!targetEl || mode !== 'notebook') {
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
    if (marks.length > 0) focusDomMatch(marks, 0);
  }, [query, mode, renderedCells, showOutputs]);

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
    if (window.innerWidth <= 960) setShowToc(false);
    const target = scrollRef.current?.querySelector(`#${CSS.escape(id)}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleExportPy = () => {
    const script = renderedCells.items
      .filter((c) => c.cellType === 'code' || (c.cellType === 'markdown' && c.source.trim()))
      .map((c) => {
        if (c.cellType === 'markdown') {
          return `# %%\n${c.source
            .split(/\r?\n/)
            .map((l) => `# ${l}`)
            .join('\n')}`;
        }
        return `# %%\n${c.source}`;
      })
      .join('\n\n');
    const ext = parsed.lang === 'r' ? 'R' : 'py';
    const outName = `${stripExtension(tab.name)}.${ext}`;
    downloadBlob(script, outName, 'text/plain;charset=utf-8');
    onNotify(`Exported code cells to ${outName}`);
  };

  const renderOutput = (out: RawNbOutput, oIdx: number) => {
    if (out.output_type === 'stream') {
      const txt = stripAnsi(joinSource(out.text));
      if (!txt) return null;
      return (
        <pre
          key={oIdx}
          className={`dv-nb-stream ${out.name === 'stderr' ? 'is-stderr' : ''}`}
        >
          {txt}
        </pre>
      );
    }

    if (out.output_type === 'error') {
      const tb = stripAnsi((out.traceback ?? [`${out.ename ?? 'Error'}: ${out.evalue ?? ''}`]).join('\n'));
      return (
        <pre key={oIdx} className="dv-nb-error">
          {tb}
        </pre>
      );
    }

    const data = out.data;
    if (!data) return null;

    if (data['image/png']) {
      return (
        <div key={oIdx} className="dv-nb-media">
          <img
            src={`data:image/png;base64,${sanitizeImageBase64(data['image/png'])}`}
            alt="Notebook output"
          />
        </div>
      );
    }
    if (data['image/jpeg']) {
      return (
        <div key={oIdx} className="dv-nb-media">
          <img
            src={`data:image/jpeg;base64,${sanitizeImageBase64(data['image/jpeg'])}`}
            alt="Notebook output"
          />
        </div>
      );
    }
    if (data['image/svg+xml']) {
      const svgText = joinSource(data['image/svg+xml']);
      return (
        <div key={oIdx} className="dv-nb-media">
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`}
            alt="Notebook SVG output"
          />
        </div>
      );
    }
    if (data['text/html']) {
      const cleanHtml = DOMPurify.sanitize(joinSource(data['text/html']), {
        ADD_ATTR: ['colspan', 'rowspan', 'border', 'class'],
      });
      return (
        <div
          key={oIdx}
          className="dv-nb-html dv-prose"
          dangerouslySetInnerHTML={{ __html: cleanHtml }}
        />
      );
    }
    if (data['text/plain']) {
      return (
        <pre key={oIdx} className="dv-nb-stream">
          {stripAnsi(joinSource(data['text/plain']))}
        </pre>
      );
    }

    return null;
  };

  return (
    <div className="dv-doc-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          <div className="dv-segmented" role="tablist" aria-label="Notebook view">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'notebook'}
              className={`dv-segmented-btn ${mode === 'notebook' ? 'is-active' : ''}`}
              onClick={() => setMode('notebook')}
            >
              <Eye size={13} />
              <span>Notebook</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'raw'}
              className={`dv-segmented-btn ${mode === 'raw' ? 'is-active' : ''}`}
              onClick={() => setMode('raw')}
            >
              <Code2 size={13} />
              <span>Raw JSON</span>
            </button>
          </div>

          {mode === 'notebook' && renderedCells.headings.length > 0 && (
            <button
              type="button"
              className={`dv-btn ${showToc ? 'is-active' : ''}`}
              onClick={() => setShowToc((v) => !v)}
            >
              <List size={13} />
              <span>Contents ({renderedCells.headings.length})</span>
            </button>
          )}

          {mode === 'notebook' && (
            <>
              <button
                type="button"
                className={`dv-btn ${showOutputs ? 'is-active' : ''}`}
                onClick={() => setShowOutputs((v) => !v)}
                title="Toggle cell outputs"
              >
                {showOutputs ? <Eye size={13} /> : <EyeOff size={13} />}
                <span>Outputs</span>
              </button>

              <div className="dv-search-box">
                <span className="dv-search-icon" aria-hidden="true">
                  <Search size={13} />
                </span>
                <input
                  ref={searchInputRef}
                  type="text"
                  className="dv-search-input"
                  placeholder="Search cells…"
                  aria-label="Search notebook"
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
            </>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {parsed.lang} · {renderedCells.items.length} cells · {formatBytes(tab.size)}
          </span>
          <button type="button" className="dv-btn" onClick={handleExportPy}>
            <Download size={13} />
            <span>Export .py</span>
          </button>
          <button
            type="button"
            className="dv-btn"
            onClick={() => window.print()}
            title="Print or save as PDF"
            aria-label="Print notebook"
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

      {parsed.error && (
        <div className="dv-banner-error">
          <span>{parsed.error}</span>
        </div>
      )}

      <div className="dv-doc-layout">
        {mode === 'notebook' && showToc && renderedCells.headings.length > 0 && (
          <TocSidebar
            headings={renderedCells.headings}
            activeId={activeHeadingId}
            onSelect={handleSelectHeading}
          />
        )}

        <div className="dv-doc-scroll" ref={scrollRef}>
          {mode === 'raw' ? (
            <pre className="dv-raw-paper">{decoded.text}</pre>
          ) : (
            <div className="dv-nb-sheet" ref={docRef}>
              {renderedCells.items.map((cell) => {
                if (cell.cellType === 'markdown') {
                  return (
                    <div
                      key={cell.idx}
                      className="dv-nb-cell is-md dv-prose"
                      dangerouslySetInnerHTML={{ __html: cell.mdHtml }}
                    />
                  );
                }

                if (cell.cellType === 'raw') {
                  return (
                    <div key={cell.idx} className="dv-nb-cell is-raw">
                      <pre className="dv-nb-stream">{cell.source}</pre>
                    </div>
                  );
                }

                return (
                  <div key={cell.idx} className="dv-nb-cell is-code">
                    <div className="dv-nb-code-card">
                      <div className="dv-nb-code-head">
                        <span className="dv-nb-exec">
                          In [{cell.executionCount === null ? ' ' : cell.executionCount}]
                        </span>
                        <button
                          type="button"
                          className="dv-code-copy"
                          onClick={() =>
                            void copyToClipboard(cell.source).then((ok) =>
                              onNotify(ok ? 'Copied code cell' : 'Copy failed', ok ? 'info' : 'warn')
                            )
                          }
                        >
                          <Copy size={11} />
                          <span>Copy</span>
                        </button>
                      </div>
                      <pre className="dv-nb-code-pre">
                        <code
                          className="hljs"
                          dangerouslySetInnerHTML={{ __html: cell.codeHtml }}
                        />
                      </pre>
                    </div>

                    {showOutputs && cell.outputs.length > 0 && (
                      <div className="dv-nb-outputs">
                        {cell.outputs.map((out, oIdx) => renderOutput(out, oIdx))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
