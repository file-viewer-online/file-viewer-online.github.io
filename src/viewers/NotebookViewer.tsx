import '../styles/viewer-chrome.css';
import '../styles/document.css';
import '../styles/media.css';
import DOMPurify from 'dompurify';
import 'katex/dist/katex.min.css';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Hash,
  List,
  Printer,
  Search,
  X,
  ZoomIn,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import { TocSidebar } from '../components/TocSidebar';
import { useWorkspaceSidebarSlot } from '../components/WorkspaceSidebarContext';
import type { TocHeading, ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { applyDomHighlights, clearDomHighlights, focusDomMatch } from '../utils/domSearch';
import { decodeBuffer } from '../utils/encoding';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { hljs } from '../utils/hljs';
import type { MermaidTheme } from '../utils/mermaidRenderer';
import { renderLatexMath, renderMarkdown } from '../utils/markdownRenderer';
import { hydrateLocalMarkdownImages } from '../utils/workspaceResolve';

function readDomTheme(): MermaidTheme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

interface RawNbOutput {
  output_type?: string;
  name?: string;
  execution_count?: number | null;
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

type CellFilter = 'all' | 'code' | 'markdown' | 'errors';

function joinSource(src: string | string[] | undefined): string {
  if (!src) return '';
  return Array.isArray(src) ? src.join('') : String(src);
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

const ANSI_COLOR_CLASS: Record<number, string> = {
  30: 'dv-ansi-muted',
  31: 'dv-ansi-red',
  32: 'dv-ansi-green',
  33: 'dv-ansi-amber',
  34: 'dv-ansi-blue',
  35: 'dv-ansi-coral',
  36: 'dv-ansi-teal',
  37: 'dv-ansi-fg',
  90: 'dv-ansi-muted',
  91: 'dv-ansi-red',
  92: 'dv-ansi-green',
  93: 'dv-ansi-amber',
  94: 'dv-ansi-blue',
  95: 'dv-ansi-coral',
  96: 'dv-ansi-teal',
  97: 'dv-ansi-fg',
};

function renderAnsiText(input: string): ReactNode {
  // Handle carriage returns inside tqdm / progress bars nicely by keeping last frame per line
  const cleaned = input.replace(/[^\n]*\r(?!\n)/g, '');
  // eslint-disable-next-line no-control-regex
  const re = /\x1b\[([0-9;]*)m/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let bold = false;
  let colorCls = '';
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = re.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      const seg = cleaned.slice(lastIndex, match.index);
      const cls = [bold ? 'dv-ansi-bold' : '', colorCls].filter(Boolean).join(' ');
      parts.push(
        cls ? (
          <span key={keyIdx++} className={cls}>
            {seg}
          </span>
        ) : (
          seg
        )
      );
    }
    lastIndex = re.lastIndex;

    const codes = (match[1] || '0').split(';').map(Number);
    for (const code of codes) {
      if (code === 0 || Number.isNaN(code)) {
        bold = false;
        colorCls = '';
      } else if (code === 1) {
        bold = true;
      } else if (code === 22) {
        bold = false;
      } else if (code === 39) {
        colorCls = '';
      } else if (ANSI_COLOR_CLASS[code]) {
        colorCls = ANSI_COLOR_CLASS[code];
      }
    }
  }

  if (lastIndex < cleaned.length) {
    const tail = cleaned.slice(lastIndex);
    const cls = [bold ? 'dv-ansi-bold' : '', colorCls].filter(Boolean).join(' ');
    parts.push(
      cls ? (
        <span key={keyIdx++} className={cls}>
          {tail}
        </span>
      ) : (
        tail
      )
    );
  }

  return parts.length > 0 ? parts : cleaned;
}

function splitHighlightedCodeLines(source: string, lang: string): string[] {
  const hlLang = hljs.getLanguage(lang) ? lang : 'python';
  let html = '';
  try {
    html = hljs.highlight(source, { language: hlLang }).value;
  } catch {
    html = escapeHtml(source);
  }
  const rawLines = html.split(/\r?\n/);
  const result: string[] = [];
  let openTags: string[] = [];

  for (const line of rawLines) {
    const prefix = openTags.join('');
    const tagRegex = /<\/?span(?:\s+[^>]*)?>/g;
    let m: RegExpExecArray | null;
    while ((m = tagRegex.exec(line)) !== null) {
      if (m[0] === '</span>') {
        openTags.pop();
      } else {
        openTags.push(m[0]);
      }
    }
    const suffix = '</span>'.repeat(openTags.length);
    result.push(`${prefix}${line}${suffix}`);
  }
  return result;
}

function StreamBlock({ text, isStderr }: { text: string; isStderr?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const lineCount = useMemo(() => text.split(/\r?\n/).length, [text]);
  const isLong = lineCount > 24;

  return (
    <div className="dv-jlab-stream-wrap">
      <pre
        className={`dv-nb-stream ${isStderr ? 'is-stderr' : ''} ${
          isLong && !expanded ? 'is-clamped' : ''
        }`}
      >
        {renderAnsiText(text)}
      </pre>
      {isLong && (
        <button
          type="button"
          className="dv-jlab-expand-btn"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <span>
            {expanded
              ? 'Collapse long output'
              : `Show full output (${formatNumber(lineCount)} lines)`}
          </span>
        </button>
      )}
    </div>
  );
}

export default function NotebookViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
  resolveAsset,
  hasWorkspace,
  assetContextKey,
}: ViewerProps) {
  const [mode, setMode] = useState<'notebook' | 'raw'>('notebook');
  const [showOutputs, setShowOutputs] = useState(true);
  const [showLineNumbers, setShowLineNumbers] = useState(false);
  const [cellFilter, setCellFilter] = useState<CellFilter>('all');
  const [showToc, setShowToc] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 960 : true
  );
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [activeCellIdx, setActiveCellIdx] = useState<number>(0);
  const [collapsedInputs, setCollapsedInputs] = useState<Set<number>>(() => new Set());
  const [collapsedOutputs, setCollapsedOutputs] = useState<Set<number>>(() => new Set());
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [theme, setTheme] = useState<MermaidTheme>(readDomTheme);

  const docRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef<HTMLElement[]>([]);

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

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 960px)');
    const onChange = (e: MediaQueryListEvent) => setShowToc(!e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    setActiveCellIdx(0);
    setCollapsedInputs(new Set());
    setCollapsedOutputs(new Set());
    setCellFilter('all');
    setLightboxSrc(null);
  }, [tab.id]);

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
        return {
          error: 'Not a valid Jupyter Notebook (.ipynb) file',
          cells: [] as RawNbCell[],
          lang: 'python',
          kernelName: 'Python',
        };
      }
      const lang = (
        nb.metadata?.kernelspec?.language ||
        nb.metadata?.language_info?.name ||
        'python'
      ).toLowerCase();
      const kernelName =
        nb.metadata?.kernelspec?.display_name ||
        nb.metadata?.language_info?.name ||
        'Python 3';
      return { error: null, cells, lang, kernelName };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'Invalid JSON in notebook',
        cells: [] as RawNbCell[],
        lang: 'python',
        kernelName: 'Notebook',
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
          codeLines: [] as string[],
          executionCount: null,
          outputs: [] as RawNbOutput[],
          hasError: false,
        };
      }

      if (cellType === 'code') {
        const codeLines = splitHighlightedCodeLines(source, parsed.lang);
        const outputs = Array.isArray(cell.outputs) ? cell.outputs : [];
        const hasError = outputs.some((o) => o.output_type === 'error');
        return {
          idx,
          cellType: 'code' as const,
          source,
          mdHtml: '',
          codeLines,
          executionCount: cell.execution_count ?? null,
          outputs,
          hasError,
        };
      }

      return {
        idx,
        cellType: 'raw' as const,
        source,
        mdHtml: '',
        codeLines: [] as string[],
        executionCount: null,
        outputs: [] as RawNbOutput[],
        hasError: false,
      };
    });

    return { items, headings };
  }, [parsed]);

  const slot = useWorkspaceSidebarSlot({
    label: 'Outline',
    count: renderedCells.headings.length,
    available: mode === 'notebook' && renderedCells.headings.length > 0,
    localOpen: showToc,
    setLocalOpen: setShowToc,
  });

  const errorCount = useMemo(
    () => renderedCells.items.filter((c) => c.hasError).length,
    [renderedCells.items]
  );

  const visibleCells = useMemo(() => {
    if (cellFilter === 'all') return renderedCells.items;
    if (cellFilter === 'code') return renderedCells.items.filter((c) => c.cellType === 'code');
    if (cellFilter === 'markdown') {
      return renderedCells.items.filter((c) => c.cellType === 'markdown');
    }
    return renderedCells.items.filter((c) => c.hasError);
  }, [renderedCells.items, cellFilter]);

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
  }, [query, mode, renderedCells, showOutputs, cellFilter]);

  useEffect(() => {
    if (marksRef.current.length > 0) {
      const idx = Math.min(activeMatchIdx, marksRef.current.length - 1);
      focusDomMatch(marksRef.current, idx);
    }
  }, [activeMatchIdx]);

  const resolveAssetRef = useRef(resolveAsset);
  resolveAssetRef.current = resolveAsset;

  useEffect(() => {
    if (mode !== 'notebook') return;
    const container = docRef.current;
    if (!container) return;
    return hydrateLocalMarkdownImages(
      container,
      (rawSrc) => resolveAssetRef.current?.(rawSrc) ?? Promise.resolve(null),
      { hasWorkspace }
    );
  }, [mode, visibleCells, renderedCells, hasWorkspace, assetContextKey, tab.workspacePath]);

  useEffect(() => {
    if (mode !== 'notebook') return;
    const container = docRef.current;
    if (!container || !container.querySelector('.dv-mermaid-block')) return;
    const ctrl = new AbortController();
    void import('../utils/mermaidRenderer').then(({ hydrateMermaidBlocks }) => {
      if (!ctrl.signal.aborted) {
        void hydrateMermaidBlocks(container, { theme, signal: ctrl.signal });
      }
    });
    return () => ctrl.abort();
  }, [mode, visibleCells, renderedCells, theme]);

  // Keyboard J/K navigation across cells + Esc to close lightbox
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && lightboxSrc) {
        e.stopPropagation();
        setLightboxSrc(null);
        return;
      }
      if (mode !== 'notebook' || visibleCells.length === 0) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        const pos = visibleCells.findIndex((c) => c.idx === activeCellIdx);
        const nextCell = visibleCells[Math.min(visibleCells.length - 1, pos + 1)] ?? visibleCells[0];
        setActiveCellIdx(nextCell.idx);
        scrollRef.current
          ?.querySelector(`[data-nb-cell="${nextCell.idx}"]`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else if (e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        const pos = visibleCells.findIndex((c) => c.idx === activeCellIdx);
        const prevCell = visibleCells[Math.max(0, pos <= 0 ? 0 : pos - 1)] ?? visibleCells[0];
        setActiveCellIdx(prevCell.idx);
        scrollRef.current
          ?.querySelector(`[data-nb-cell="${prevCell.idx}"]`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, visibleCells, activeCellIdx, lightboxSrc]);

  const stepMatch = (delta: 1 | -1) => {
    if (matchCount === 0) return;
    const nextIdx = (activeMatchIdx + delta + matchCount) % matchCount;
    setActiveMatchIdx(nextIdx);
    focusDomMatch(marksRef.current, nextIdx);
  };

  const handleNotebookClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    const mmdBtn = target?.closest('.dv-mermaid-btn') as HTMLButtonElement | null;
    if (mmdBtn) {
      e.stopPropagation();
      const block = mmdBtn.closest('.dv-mermaid-block') as HTMLElement | null;
      const action = mmdBtn.dataset.mmdAction;
      if (!block || !action) return;

      const sourceCode = block.querySelector('.dv-mermaid-code code')?.textContent ?? '';
      const svgEl = block.querySelector('.dv-mermaid-canvas svg');
      const allBlocks = Array.from(docRef.current?.querySelectorAll('.dv-mermaid-block') ?? []);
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
          const { svg } = ensureStandaloneSvg(rawSvg);
          setLightboxSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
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
    if (copyBtn) {
      e.stopPropagation();
      const codeBlock = copyBtn.closest('.dv-codeblock');
      const codeText = codeBlock?.querySelector('pre code')?.textContent ?? '';
      if (!codeText) return;
      void copyToClipboard(codeText).then((ok) => {
        if (!ok) {
          onNotify('Failed to copy — check clipboard permissions');
          return;
        }
        copyBtn.classList.add('is-copied');
        onNotify('Copied code cell block');
        window.setTimeout(() => copyBtn.classList.remove('is-copied'), 1400);
      });
    }
  };

  const handleSelectHeading = (id: string) => {
    setActiveHeadingId(id);
    if (window.innerWidth <= 960) setShowToc(false);
    const target = scrollRef.current?.querySelector(`#${CSS.escape(id)}`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const toggleCollapseInput = (cellIdx: number) => {
    setCollapsedInputs((prev) => {
      const next = new Set(prev);
      if (next.has(cellIdx)) next.delete(cellIdx);
      else next.add(cellIdx);
      return next;
    });
  };

  const toggleCollapseOutput = (cellIdx: number) => {
    setCollapsedOutputs((prev) => {
      const next = new Set(prev);
      if (next.has(cellIdx)) next.delete(cellIdx);
      else next.add(cellIdx);
      return next;
    });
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

  const handleExportMd = () => {
    const md = renderedCells.items
      .map((c) => {
        if (c.cellType === 'markdown') return c.source;
        if (c.cellType === 'code') return `\`\`\`${parsed.lang}\n${c.source}\n\`\`\``;
        return c.source;
      })
      .join('\n\n');
    const outName = `${stripExtension(tab.name)}.md`;
    downloadBlob(md, outName, 'text/markdown;charset=utf-8');
    onNotify(`Exported notebook to ${outName}`);
  };

  const renderOutputBody = (out: RawNbOutput) => {
    if (out.output_type === 'stream') {
      const txt = joinSource(out.text);
      if (!txt) return null;
      return <StreamBlock text={txt} isStderr={out.name === 'stderr'} />;
    }

    if (out.output_type === 'error') {
      const tb = (out.traceback ?? [`${out.ename ?? 'Error'}: ${out.evalue ?? ''}`]).join('\n');
      return <pre className="dv-nb-error">{renderAnsiText(tb)}</pre>;
    }

    const data = out.data;
    if (!data) return null;

    if (data['image/png']) {
      const src = `data:image/png;base64,${sanitizeImageBase64(data['image/png'])}`;
      return (
        <button
          type="button"
          className="dv-jlab-media-btn"
          onClick={() => setLightboxSrc(src)}
          title="Click to zoom chart"
        >
          <img src={src} alt="Notebook chart output" />
          <span className="dv-jlab-media-zoom">
            <ZoomIn size={12} /> Zoom
          </span>
        </button>
      );
    }
    if (data['image/jpeg']) {
      const src = `data:image/jpeg;base64,${sanitizeImageBase64(data['image/jpeg'])}`;
      return (
        <button
          type="button"
          className="dv-jlab-media-btn"
          onClick={() => setLightboxSrc(src)}
          title="Click to zoom chart"
        >
          <img src={src} alt="Notebook chart output" />
          <span className="dv-jlab-media-zoom">
            <ZoomIn size={12} /> Zoom
          </span>
        </button>
      );
    }
    if (data['image/svg+xml']) {
      const svgText = joinSource(data['image/svg+xml']);
      const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
      return (
        <button
          type="button"
          className="dv-jlab-media-btn"
          onClick={() => setLightboxSrc(src)}
          title="Click to zoom SVG chart"
        >
          <img src={src} alt="Notebook SVG output" />
          <span className="dv-jlab-media-zoom">
            <ZoomIn size={12} /> Zoom
          </span>
        </button>
      );
    }
    if (data['text/html']) {
      const cleanHtml = DOMPurify.sanitize(joinSource(data['text/html']), {
        ADD_ATTR: ['colspan', 'rowspan', 'border', 'class', 'style'],
      });
      return (
        <div
          className="dv-jlab-html dv-prose"
          dangerouslySetInnerHTML={{ __html: cleanHtml }}
        />
      );
    }
    if (data['text/latex']) {
      let expr = joinSource(data['text/latex']).trim();
      let displayMode = true;
      const blockDollar = expr.match(/^\$\$([\s\S]+)\$\$$/);
      const blockBracket = expr.match(/^\\\[([\s\S]+)\\\]$/);
      const inlineDollar = expr.match(/^\$([^\n]+)\$$/);
      const inlineParen = expr.match(/^\\\(([^\n]+)\\\)$/);
      if (blockDollar) {
        expr = blockDollar[1];
      } else if (blockBracket) {
        expr = blockBracket[1];
      } else if (inlineDollar) {
        expr = inlineDollar[1];
        displayMode = false;
      } else if (inlineParen) {
        expr = inlineParen[1];
        displayMode = false;
      }
      const katexHtml = DOMPurify.sanitize(renderLatexMath(expr, displayMode), {
        ADD_ATTR: ['style', 'aria-hidden'],
      });
      return (
        <div
          className={`dv-jlab-latex dv-prose ${displayMode ? 'is-display' : ''}`}
          dangerouslySetInnerHTML={{ __html: katexHtml }}
        />
      );
    }
    if (data['text/markdown']) {
      const mdOut = renderMarkdown(joinSource(data['text/markdown']));
      return (
        <div
          className="dv-jlab-md dv-prose"
          dangerouslySetInnerHTML={{ __html: mdOut.html }}
        />
      );
    }
    if (data['text/plain']) {
      return <StreamBlock text={joinSource(data['text/plain'])} />;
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

          {mode === 'notebook' && (
            <>
              {renderedCells.headings.length > 0 && (
                <button
                  type="button"
                  className={`dv-btn ${slot.effectiveOpen ? 'is-active' : ''}`}
                  onClick={slot.toggleSidebar}
                >
                  <List size={13} />
                  <span>Outline ({renderedCells.headings.length})</span>
                </button>
              )}

              <div className="dv-segmented" role="group" aria-label="Filter cells">
                <button
                  type="button"
                  className={`dv-segmented-btn ${cellFilter === 'all' ? 'is-active' : ''}`}
                  onClick={() => setCellFilter('all')}
                >
                  All
                </button>
                <button
                  type="button"
                  className={`dv-segmented-btn ${cellFilter === 'code' ? 'is-active' : ''}`}
                  onClick={() => setCellFilter('code')}
                >
                  Code
                </button>
                <button
                  type="button"
                  className={`dv-segmented-btn ${cellFilter === 'markdown' ? 'is-active' : ''}`}
                  onClick={() => setCellFilter('markdown')}
                >
                  MD
                </button>
                {errorCount > 0 && (
                  <button
                    type="button"
                    className={`dv-segmented-btn ${cellFilter === 'errors' ? 'is-active' : ''}`}
                    onClick={() => setCellFilter('errors')}
                  >
                    Errors ({errorCount})
                  </button>
                )}
              </div>

              <button
                type="button"
                className={`dv-btn ${showLineNumbers ? 'is-active' : ''}`}
                onClick={() => setShowLineNumbers((v) => !v)}
                title="Toggle code line numbers"
              >
                <Hash size={13} />
                <span>Lines</span>
              </button>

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
            {parsed.kernelName} · {renderedCells.items.length} cells · {formatBytes(tab.size)}
          </span>
          <button type="button" className="dv-btn" onClick={handleExportPy}>
            <Download size={13} />
            <span>.py</span>
          </button>
          <button type="button" className="dv-btn" onClick={handleExportMd}>
            <Download size={13} />
            <span>.md</span>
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
        {mode === 'notebook' && renderedCells.headings.length > 0 && (
          <TocSidebar
            headings={renderedCells.headings}
            activeId={activeHeadingId}
            onSelect={handleSelectHeading}
            open={slot.isPortaled ? true : showToc}
            onToggle={slot.isPortaled ? undefined : () => setShowToc((v) => !v)}
            portalHost={slot.portalHost}
          />
        )}

        <div className="dv-doc-scroll dv-jlab-desk" ref={scrollRef}>
          {mode === 'raw' ? (
            <pre className="dv-raw-paper">{decoded.text}</pre>
          ) : (
            <div className="dv-jlab-notebook" ref={docRef} onClick={handleNotebookClick}>
              {visibleCells.length === 0 ? (
                <div className="dv-state-box" style={{ minHeight: 200 }}>
                  <p>No notebook cells match the current filter.</p>
                </div>
              ) : (
                visibleCells.map((cell) => {
                  const isActive = activeCellIdx === cell.idx;
                  const inputCollapsed = collapsedInputs.has(cell.idx);
                  const outputCollapsed = collapsedOutputs.has(cell.idx);

                  if (cell.cellType === 'markdown') {
                    return (
                      <div
                        key={cell.idx}
                        data-nb-cell={cell.idx}
                        className={`dv-jlab-cell is-md ${isActive ? 'is-active' : ''}`}
                        onClick={() => setActiveCellIdx(cell.idx)}
                      >
                        <div className="dv-jlab-gutter">
                          <button
                            type="button"
                            className="dv-jlab-collapser"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleCollapseInput(cell.idx);
                            }}
                            title={inputCollapsed ? 'Expand markdown cell' : 'Collapse markdown cell'}
                            aria-label="Toggle markdown cell"
                          />
                          <span className="dv-jlab-prompt" />
                        </div>
                        <div className="dv-jlab-body">
                          {inputCollapsed ? (
                            <button
                              type="button"
                              className="dv-jlab-collapsed-pill"
                              onClick={() => toggleCollapseInput(cell.idx)}
                            >
                              ··· Markdown collapsed
                            </button>
                          ) : (
                            <div
                              className="dv-jlab-md dv-prose"
                              dangerouslySetInnerHTML={{ __html: cell.mdHtml }}
                            />
                          )}
                        </div>
                      </div>
                    );
                  }

                  if (cell.cellType === 'raw') {
                    return (
                      <div
                        key={cell.idx}
                        data-nb-cell={cell.idx}
                        className={`dv-jlab-cell is-raw ${isActive ? 'is-active' : ''}`}
                        onClick={() => setActiveCellIdx(cell.idx)}
                      >
                        <div className="dv-jlab-gutter">
                          <span className="dv-jlab-collapser is-static" />
                          <span className="dv-jlab-prompt">raw</span>
                        </div>
                        <div className="dv-jlab-body">
                          <pre className="dv-jlab-raw-box">{cell.source}</pre>
                        </div>
                      </div>
                    );
                  }

                  const execText =
                    cell.executionCount === null ? '[ ]:' : `[${cell.executionCount}]:`;

                  return (
                    <div
                      key={cell.idx}
                      data-nb-cell={cell.idx}
                      className={`dv-jlab-cell is-code ${isActive ? 'is-active' : ''}`}
                      onClick={() => setActiveCellIdx(cell.idx)}
                    >
                      <div className="dv-jlab-input-row">
                        <div className="dv-jlab-gutter">
                          <button
                            type="button"
                            className="dv-jlab-collapser"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleCollapseInput(cell.idx);
                            }}
                            title={inputCollapsed ? 'Expand code input' : 'Collapse code input'}
                            aria-label="Toggle code input"
                          />
                          <span className="dv-jlab-prompt is-in">{execText}</span>
                        </div>

                        <div className="dv-jlab-body">
                          {inputCollapsed ? (
                            <button
                              type="button"
                              className="dv-jlab-collapsed-pill"
                              onClick={() => toggleCollapseInput(cell.idx)}
                            >
                              ··· ({cell.codeLines.length} lines hidden)
                            </button>
                          ) : (
                            <div className="dv-jlab-code-box">
                              <button
                                type="button"
                                className="dv-jlab-code-copy"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void copyToClipboard(cell.source).then((ok) =>
                                    onNotify(
                                      ok ? 'Copied code cell' : 'Copy failed',
                                      ok ? 'info' : 'warn'
                                    )
                                  );
                                }}
                                title="Copy cell source"
                              >
                                <Copy size={11} />
                                <span>Copy</span>
                              </button>
                              <pre className="dv-jlab-code-pre">
                                <code className="hljs">
                                  {cell.codeLines.map((htmlLine, lIdx) => (
                                    <div key={lIdx} className="dv-jlab-code-line">
                                      {showLineNumbers && (
                                        <span className="dv-jlab-ln">{lIdx + 1}</span>
                                      )}
                                      <span
                                        className="dv-jlab-lc"
                                        dangerouslySetInnerHTML={{
                                          __html: htmlLine || ' ',
                                        }}
                                      />
                                    </div>
                                  ))}
                                </code>
                              </pre>
                            </div>
                          )}
                        </div>
                      </div>

                      {showOutputs && cell.outputs.length > 0 && (
                        <div className="dv-jlab-outputs">
                          {outputCollapsed ? (
                            <div className="dv-jlab-output-row">
                              <div className="dv-jlab-gutter">
                                <button
                                  type="button"
                                  className="dv-jlab-collapser"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleCollapseOutput(cell.idx);
                                  }}
                                  title="Expand cell outputs"
                                />
                                <span className="dv-jlab-prompt" />
                              </div>
                              <div className="dv-jlab-body">
                                <button
                                  type="button"
                                  className="dv-jlab-collapsed-pill"
                                  onClick={() => toggleCollapseOutput(cell.idx)}
                                >
                                  ··· {cell.outputs.length} output
                                  {cell.outputs.length > 1 ? 's' : ''} hidden
                                </button>
                              </div>
                            </div>
                          ) : (
                            cell.outputs.map((out, oIdx) => {
                              const body = renderOutputBody(out);
                              if (!body) return null;
                              const isExecResult = out.output_type === 'execute_result';
                              const outPrompt = isExecResult
                                ? `[${out.execution_count ?? cell.executionCount ?? ' '}]:`
                                : '';
                              return (
                                <div key={oIdx} className="dv-jlab-output-row">
                                  <div className="dv-jlab-gutter">
                                    <button
                                      type="button"
                                      className="dv-jlab-collapser"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleCollapseOutput(cell.idx);
                                      }}
                                      title="Collapse outputs"
                                    />
                                    <span className="dv-jlab-prompt is-out">{outPrompt}</span>
                                  </div>
                                  <div className="dv-jlab-body">{body}</div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {lightboxSrc && (
        <div
          className="dv-jlab-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Enlarged notebook chart"
          onClick={() => setLightboxSrc(null)}
        >
          <button
            type="button"
            className="dv-btn dv-btn--icon dv-jlab-lightbox-close"
            onClick={() => setLightboxSrc(null)}
            aria-label="Close chart zoom"
          >
            <X size={16} />
          </button>
          <img
            src={lightboxSrc}
            alt="Enlarged notebook chart output"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
