import '../styles/viewer-chrome.css';
import '../styles/document.css';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Columns2,
  Copy,
  Download,
  Eye,
  Image as ImageIcon,
  ListTree,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Wand2,
  WrapText,
  X,
} from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import { useWorkspaceSidebarSlot } from '../components/WorkspaceSidebarContext';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob } from '../utils/clipboard';
import {
  canFormatLanguage,
  FORMAT_MAX_CHARS,
  formatCodeAsync,
  isLikelyMinified,
} from '../utils/codeFormatter';
import { decodeBuffer } from '../utils/encoding';
import { detectCodeLanguage } from '../utils/fileDetect';
import { formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';
import { hljs } from '../utils/hljs';

const HIGHLIGHT_CHAR_LIMIT = 400_000;
const HIGHLIGHT_MAX_LINE_LEN = 8_000;
const HIGHLIGHT_CACHE_MAX = 14;

const highlightLruCache = new Map<string, string[]>();
const formattedCodeCache = new WeakMap<ArrayBuffer, Map<string, string>>();
const formattedTabIds = new Set<string>();

function getHighlightCacheKey(text: string, language: string): string {
  return `${language}:${text.length}:${text.slice(0, 80)}:${text.slice(-80)}`;
}

function putHighlightCache(key: string, lines: string[]): void {
  if (highlightLruCache.has(key)) {
    highlightLruCache.delete(key);
  } else if (highlightLruCache.size >= HIGHLIGHT_CACHE_MAX) {
    const oldest = highlightLruCache.keys().next().value;
    if (oldest !== undefined) highlightLruCache.delete(oldest);
  }
  highlightLruCache.set(key, lines);
}

function hasOversizedLine(lines: string[]): boolean {
  const cap = Math.min(lines.length, 80);
  for (let i = 0; i < cap; i += 1) {
    if (lines[i].length > HIGHLIGHT_MAX_LINE_LEN) return true;
  }
  return false;
}

interface CodeSymbol {
  line: number; // 0-based
  label: string;
  kind: 'fn' | 'cls' | 'key';
}

function splitHighlightedLines(html: string): string[] {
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

function extractCodeSymbols(lines: string[], lang: string): CodeSymbol[] {
  const out: CodeSymbol[] = [];
  const cap = Math.min(lines.length, 40_000);
  const l = lang.toLowerCase();

  for (let i = 0; i < cap; i += 1) {
    const line = lines[i];
    if (!line || line.length > 260) continue;

    if (l === 'python') {
      const m = line.match(/^(?: {0,4}|\t?)(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/);
      if (m) {
        out.push({ line: i, label: m[2], kind: m[1] === 'class' ? 'cls' : 'fn' });
      }
    } else if (
      l === 'javascript' ||
      l === 'typescript' ||
      l === 'jsx' ||
      l === 'tsx'
    ) {
      const mFn = line.match(/^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/);
      const mCls = line.match(/^\s*(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/);
      const mTyp = line.match(/^\s*(?:export\s+)?(interface|type|enum)\s+([A-Za-z_$][\w$]*)/);
      const mArrow = line.match(
        /^\s*(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/
      );
      if (mFn) out.push({ line: i, label: mFn[1], kind: 'fn' });
      else if (mCls) out.push({ line: i, label: mCls[1], kind: 'cls' });
      else if (mTyp) out.push({ line: i, label: mTyp[2], kind: 'key' });
      else if (mArrow) out.push({ line: i, label: mArrow[1], kind: 'fn' });
    } else if (l === 'go') {
      const mFn = line.match(/^func\s+(?:\([^)]+\)\s+)?([A-Za-z_]\w*)/);
      const mTyp = line.match(/^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)/);
      if (mFn) out.push({ line: i, label: mFn[1], kind: 'fn' });
      else if (mTyp) out.push({ line: i, label: mTyp[1], kind: 'cls' });
    } else if (l === 'rust') {
      const m = line.match(/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(fn|struct|enum|trait|impl)\s+([A-Za-z_]\w*)/);
      if (m) out.push({ line: i, label: m[2], kind: m[1] === 'fn' ? 'fn' : 'cls' });
    } else if (l === 'sql') {
      const m = line.match(/^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|INDEX|FUNCTION)\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z0-9_"`.\[\]]+)/i);
      if (m) out.push({ line: i, label: m[1], kind: 'cls' });
    } else if (l === 'css' || l === 'scss') {
      const m = line.match(/^([.#@][A-Za-z0-9_-]+(?:\s+[.#A-Za-z0-9_-]+){0,2})\s*\{/);
      if (m) out.push({ line: i, label: m[1], kind: 'key' });
    } else if (l === 'java' || l === 'csharp' || l === 'cpp' || l === 'c' || l === 'kotlin' || l === 'swift') {
      const m = line.match(/^\s*(?:public|private|protected|internal|final|static|abstract|data|\s)*(class|interface|struct|enum|func)\s+([A-Za-z_]\w*)/);
      if (m) out.push({ line: i, label: m[2], kind: m[1] === 'func' ? 'fn' : 'cls' });
    }

    if (out.length >= 600) break;
  }

  return out;
}

type HtmlViewMode = 'preview' | 'split' | 'source';
type PreviewViewport = 'full' | 'tablet' | 'mobile';

export default function CodeViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const isHtml = /\.(html?|xhtml)$/i.test(tab.name);
  const isSvg = /\.svg$/i.test(tab.name);

  const [viewMode, setViewMode] = useState<HtmlViewMode>(() =>
    isHtml ? 'preview' : 'source'
  );
  const [viewport, setViewport] = useState<PreviewViewport>('full');
  const [showOutline, setShowOutline] = useState(false);
  const [gotoInput, setGotoInput] = useState('');
  const [selectedRange, setSelectedRange] = useState<{
    anchor: number;
    start: number;
    end: number;
  } | null>(null);

  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [wrapLines, setWrapLines] = useState(false);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const language = useMemo(() => detectCodeLanguage(tab.name), [tab.name]);
  const formatCacheKey = `${tab.encoding}:${language}`;
  const canFormat = useMemo(
    () => canFormatLanguage(language) && decoded.text.length <= FORMAT_MAX_CHARS,
    [language, decoded.text.length]
  );

  const [formattedText, setFormattedText] = useState<string | null>(() => {
    if (!formattedTabIds.has(tab.id)) return null;
    return formattedCodeCache.get(tab.buffer)?.get(formatCacheKey) ?? null;
  });
  const [isFormatted, setIsFormatted] = useState<boolean>(() => {
    if (!formattedTabIds.has(tab.id)) return false;
    return Boolean(formattedCodeCache.get(tab.buffer)?.get(formatCacheKey));
  });
  const [isFormatting, setIsFormatting] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const gotoRef = useRef<HTMLInputElement>(null);
  const formatAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setViewMode(isHtml ? 'preview' : 'source');
    setViewport('full');
    setSelectedRange(null);
    setGotoInput('');
    const cachedFmt = formattedCodeCache.get(tab.buffer)?.get(formatCacheKey) ?? null;
    setFormattedText(cachedFmt);
    setIsFormatted(Boolean(cachedFmt && formattedTabIds.has(tab.id)));
    setIsFormatting(false);
    return () => {
      formatAbortRef.current?.abort();
      formatAbortRef.current = null;
    };
  }, [tab.id, tab.buffer, formatCacheKey, isHtml]);

  const originalLines = useMemo(() => {
    const split = decoded.text.split(/\r?\n/);
    if (split.length > 1 && split[split.length - 1] === '') {
      split.pop();
    }
    return split;
  }, [decoded.text]);

  const likelyMinified = useMemo(
    () => canFormat && isLikelyMinified(decoded.text, originalLines),
    [canFormat, decoded.text, originalLines]
  );

  const activeText = isFormatted && formattedText !== null ? formattedText : decoded.text;

  const rawLines = useMemo(() => {
    if (!isFormatted || formattedText === null) return originalLines;
    const split = formattedText.split(/\r?\n/);
    if (split.length > 1 && split[split.length - 1] === '') {
      split.pop();
    }
    return split;
  }, [isFormatted, formattedText, originalLines]);

  const symbols = useMemo(() => {
    if (activeText.length > 600_000) return [];
    return extractCodeSymbols(rawLines, language);
  }, [rawLines, language, activeText.length]);

  const highlightCacheKey = useMemo(
    () => getHighlightCacheKey(activeText, language),
    [activeText, language]
  );

  const [highlightedState, setHighlightedState] = useState<{
    key: string;
    lines: string[];
  } | null>(() => {
    const cached = highlightLruCache.get(highlightCacheKey);
    return cached ? { key: highlightCacheKey, lines: cached } : null;
  });

  // Deferred, non-blocking syntax highlighting with LRU cache and huge-minified-line guard
  useEffect(() => {
    if (
      viewMode === 'preview' ||
      deferredQuery.trim() ||
      language === 'plaintext' ||
      activeText.length > HIGHLIGHT_CHAR_LIMIT ||
      hasOversizedLine(rawLines) ||
      !hljs.getLanguage(language)
    ) {
      return;
    }

    const cached = highlightLruCache.get(highlightCacheKey);
    if (cached) {
      setHighlightedState((prev) =>
        prev?.key === highlightCacheKey ? prev : { key: highlightCacheKey, lines: cached }
      );
      return;
    }

    let cancelled = false;
    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      try {
        const html = hljs.highlight(activeText, { language }).value;
        const lines = splitHighlightedLines(html);
        putHighlightCache(highlightCacheKey, lines);
        if (!cancelled) {
          setHighlightedState({ key: highlightCacheKey, lines });
        }
      } catch {
        // Leave plain text rendering if highlight.js fails
      }
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [activeText, rawLines, language, deferredQuery, viewMode, highlightCacheKey]);

  const highlightedLines =
    !deferredQuery.trim() && highlightedState?.key === highlightCacheKey
      ? highlightedState.lines
      : null;

  const handleToggleFormat = useCallback(async () => {
    if (!canFormat || isFormatting) return;

    if (isFormatted) {
      formattedTabIds.delete(tab.id);
      setIsFormatted(false);
      setSelectedRange(null);
      return;
    }

    const cached = formattedCodeCache.get(tab.buffer)?.get(formatCacheKey);
    if (cached !== undefined) {
      formattedTabIds.add(tab.id);
      setFormattedText(cached);
      setIsFormatted(true);
      setSelectedRange(null);
      return;
    }

    formatAbortRef.current?.abort();
    const ctrl = new AbortController();
    formatAbortRef.current = ctrl;
    setIsFormatting(true);

    try {
      const formatted = await formatCodeAsync(decoded.text, language, ctrl.signal);
      if (ctrl.signal.aborted) return;

      let byKey = formattedCodeCache.get(tab.buffer);
      if (!byKey) {
        byKey = new Map();
        formattedCodeCache.set(tab.buffer, byKey);
      }
      byKey.set(formatCacheKey, formatted);
      formattedTabIds.add(tab.id);
      setFormattedText(formatted);
      setIsFormatted(true);
      setSelectedRange(null);
      onNotify(`Formatted ${language}`);
    } catch (err) {
      if (ctrl.signal.aborted) return;
      onNotify(err instanceof Error ? err.message : 'Failed to format code', 'warn');
    } finally {
      if (formatAbortRef.current === ctrl) {
        formatAbortRef.current = null;
        setIsFormatting(false);
      }
    }
  }, [canFormat, isFormatting, isFormatted, tab.id, tab.buffer, formatCacheKey, decoded.text, language, onNotify]);

  const matchLineIndices = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return [];
    const hits: number[] = [];
    for (let i = 0; i < rawLines.length; i += 1) {
      if (rawLines[i].toLowerCase().includes(q)) {
        hits.push(i);
      }
    }
    return hits;
  }, [rawLines, deferredQuery]);

  const safeMatchIdx =
    matchLineIndices.length > 0 ? Math.min(activeMatchIdx, matchLineIndices.length - 1) : 0;

  const rowVirtualizer = useVirtualizer({
    count: rawLines.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 22,
    overscan: 20,
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [wrapLines, viewMode, isFormatted, rowVirtualizer]);

  useEffect(() => {
    if (viewMode === 'preview' || matchLineIndices.length === 0) return;
    const targetLine = matchLineIndices[safeMatchIdx];
    if (targetLine !== undefined) {
      rowVirtualizer.scrollToIndex(targetLine, { align: 'center' });
    }
  }, [safeMatchIdx, matchLineIndices, viewMode, rowVirtualizer]);

  // Ctrl/Cmd + G for Go to Line, Shift+Alt+F for Format
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        if (viewMode === 'preview') setViewMode('source');
        window.setTimeout(() => {
          gotoRef.current?.focus();
          gotoRef.current?.select();
        }, 15);
      } else if (e.shiftKey && e.altKey && e.key.toLowerCase() === 'f' && canFormat) {
        e.preventDefault();
        if (viewMode === 'preview') setViewMode('source');
        void handleToggleFormat();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewMode, canFormat, handleToggleFormat]);

  const jumpToLine = (zeroBasedLine: number) => {
    const clamped = Math.max(0, Math.min(rawLines.length - 1, zeroBasedLine));
    if (viewMode === 'preview') setViewMode('source');
    setSelectedRange({ anchor: clamped, start: clamped, end: clamped });
    window.setTimeout(() => {
      rowVirtualizer.scrollToIndex(clamped, { align: 'center' });
    }, 10);
  };

  const handleLineNumberClick = (lineIdx: number, shiftKey: boolean) => {
    if (shiftKey && selectedRange) {
      setSelectedRange({
        anchor: selectedRange.anchor,
        start: Math.min(selectedRange.anchor, lineIdx),
        end: Math.max(selectedRange.anchor, lineIdx),
      });
    } else {
      setSelectedRange({ anchor: lineIdx, start: lineIdx, end: lineIdx });
    }
  };

  const handleCopyRange = () => {
    if (!selectedRange) return;
    const slice = rawLines.slice(selectedRange.start, selectedRange.end + 1).join('\n');
    void copyToClipboard(slice).then((ok) =>
      onNotify(
        ok
          ? `Copied lines ${selectedRange.start + 1}–${selectedRange.end + 1}`
          : 'Failed to copy',
        ok ? 'info' : 'warn'
      )
    );
  };

  const stepMatch = (delta: 1 | -1) => {
    if (matchLineIndices.length === 0) return;
    setActiveMatchIdx(
      (prev) => (prev + delta + matchLineIndices.length) % matchLineIndices.length
    );
  };

  const handleCopy = () => {
    void copyToClipboard(activeText).then((ok) =>
      onNotify(
        ok
          ? isFormatted
            ? 'Copied formatted code'
            : 'Copied source text'
          : 'Failed to copy — check clipboard permissions'
      )
    );
  };

  const handleDownload = () => {
    downloadBlob(
      activeText,
      tab.name,
      isHtml ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8'
    );
    onNotify(isFormatted ? `Downloaded formatted ${tab.name}` : `Downloaded ${tab.name}`);
  };

  const activeLineNumber =
    matchLineIndices.length > 0 ? matchLineIndices[safeMatchIdx] : -1;

  const showSourcePane = !isHtml || viewMode === 'source' || viewMode === 'split';
  const showPreviewPane = isHtml && (viewMode === 'preview' || viewMode === 'split');

  const slot = useWorkspaceSidebarSlot({
    label: 'Symbols',
    count: symbols.length,
    available: showSourcePane && symbols.length > 0,
    localOpen: showOutline,
    setLocalOpen: setShowOutline,
  });

  return (
    <div className="dv-code-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          {isHtml && (
            <div className="dv-segmented" role="tablist" aria-label="HTML view">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'preview'}
                className={`dv-segmented-btn ${viewMode === 'preview' ? 'is-active' : ''}`}
                onClick={() => setViewMode('preview')}
              >
                <Eye size={13} />
                <span>Preview</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'split'}
                className={`dv-segmented-btn ${viewMode === 'split' ? 'is-active' : ''}`}
                onClick={() => setViewMode('split')}
              >
                <Columns2 size={13} />
                <span>Split</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'source'}
                className={`dv-segmented-btn ${viewMode === 'source' ? 'is-active' : ''}`}
                onClick={() => setViewMode('source')}
              >
                <Code2 size={13} />
                <span>Source</span>
              </button>
            </div>
          )}

          {showPreviewPane && (
            <div className="dv-segmented" role="group" aria-label="Preview viewport width">
              {(['full', 'tablet', 'mobile'] as PreviewViewport[]).map((vp) => (
                <button
                  key={vp}
                  type="button"
                  className={`dv-segmented-btn ${viewport === vp ? 'is-active' : ''}`}
                  onClick={() => setViewport(vp)}
                >
                  {vp === 'full' ? 'Full' : vp === 'tablet' ? '768px' : '390px'}
                </button>
              ))}
            </div>
          )}

          {isSvg && (
            <button
              type="button"
              className="dv-btn"
              onClick={() => onChangeKind(tab.id, 'image')}
              title="Preview rendered SVG graphic"
            >
              <ImageIcon size={13} />
              <span>Preview SVG</span>
            </button>
          )}

          {showSourcePane && (
            <>
              {symbols.length > 0 && (
                <button
                  type="button"
                  className={`dv-btn ${slot.effectiveOpen ? 'is-active' : ''}`}
                  onClick={slot.toggleSidebar}
                  title="Toggle code symbol outline"
                >
                  <ListTree size={13} />
                  <span>Outline ({symbols.length})</span>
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
                  placeholder="Find in file…"
                  aria-label="Find in file"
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
                        {matchLineIndices.length > 0
                          ? `${safeMatchIdx + 1}/${formatNumber(matchLineIndices.length)}`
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

              {query && matchLineIndices.length > 0 && (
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

              <input
                ref={gotoRef}
                type="text"
                className="dv-code-goto-input"
                placeholder=":line (⌘G)"
                aria-label="Go to line number"
                value={gotoInput}
                onChange={(e) => setGotoInput(e.target.value.replace(/[^0-9]/g, ''))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && gotoInput) {
                    jumpToLine(Number(gotoInput) - 1);
                  }
                }}
              />

              <button
                type="button"
                className={`dv-btn ${wrapLines ? 'is-active' : ''}`}
                onClick={() => setWrapLines((v) => !v)}
                title="Toggle line wrap"
              >
                <WrapText size={13} />
                <span>Wrap</span>
              </button>

              {canFormat && (
                <button
                  type="button"
                  className={`dv-btn ${
                    isFormatted
                      ? 'is-active'
                      : likelyMinified
                      ? 'dv-btn--primary'
                      : ''
                  }`}
                  disabled={isFormatting}
                  onClick={() => void handleToggleFormat()}
                  title={
                    isFormatted
                      ? 'Switch back to raw source (Shift+Alt+F)'
                      : likelyMinified
                      ? 'Minified code detected — beautify (Shift+Alt+F)'
                      : 'Format / beautify code (Shift+Alt+F)'
                  }
                >
                  <Wand2 size={13} />
                  <span>
                    {isFormatting ? 'Formatting…' : isFormatted ? 'Formatted' : 'Format'}
                  </span>
                </button>
              )}

              {selectedRange && (
                <button
                  type="button"
                  className="dv-btn dv-btn--primary"
                  onClick={handleCopyRange}
                  title="Copy selected line range"
                >
                  <Copy size={12} />
                  <span>
                    L{selectedRange.start + 1}
                    {selectedRange.end > selectedRange.start ? `–${selectedRange.end + 1}` : ''}
                  </span>
                </button>
              )}
            </>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {isHtml && viewMode === 'preview'
              ? 'sandboxed HTML'
              : `${language} · ${formatNumber(rawLines.length)} lines`}
          </span>
          <button type="button" className="dv-btn" onClick={handleCopy}>
            <Copy size={13} />
            <span>Copy</span>
          </button>
          <button
            type="button"
            className="dv-btn"
            onClick={handleDownload}
            title="Download file"
            aria-label="Download file"
          >
            <Download size={13} />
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

      <div className="dv-code-main">
        {!slot.isPortaled && showSourcePane && !showOutline && symbols.length > 0 && (
          <button
            type="button"
            className="dv-sidebar-edge-btn is-left"
            onClick={() => setShowOutline(true)}
            aria-label="Show symbol outline"
            title="Show symbols"
          >
            <PanelLeftOpen size={15} />
          </button>
        )}
        {showSourcePane && (slot.isPortaled || showOutline) && symbols.length > 0 &&
          slot.renderSidebar(
            <aside className="dv-code-outline" aria-label="Symbol outline">
              <div className="dv-sidebar-head-row" data-ws-hide-in-portal="true">
                <div className="dv-toc-title">Symbols ({symbols.length})</div>
                <button
                  type="button"
                  className="dv-btn dv-btn--icon dv-btn--ghost"
                  onClick={() => setShowOutline(false)}
                  aria-label="Hide symbol outline"
                  title="Hide symbols"
                >
                  <PanelLeftClose size={14} />
                </button>
              </div>
              <div className="dv-psd-layers-list">
                {symbols.map((sym, idx) => (
                  <button
                    key={`${sym.line}-${idx}`}
                    type="button"
                    className={`dv-toc-link dv-code-sym-row ${
                      selectedRange && sym.line >= selectedRange.start && sym.line <= selectedRange.end
                        ? 'is-active'
                        : ''
                    }`}
                    onClick={() => jumpToLine(sym.line)}
                    title={`${sym.label} (line ${sym.line + 1})`}
                  >
                    <span className={`dv-code-sym-kind is-${sym.kind}`}>{sym.kind}</span>
                    <span className="dv-sql-table-name">{sym.label}</span>
                    <span className="dv-sql-table-cnt">:{sym.line + 1}</span>
                  </button>
                ))}
              </div>
            </aside>
          )}

        <div className={`dv-code-split ${viewMode === 'split' ? 'is-split' : ''}`}>
          {showSourcePane && (
            <div className="dv-code-scroll" ref={scrollRef}>
              <div className="dv-code-inner" style={{ height: rowVirtualizer.getTotalSize() }}>
                {rowVirtualizer.getVirtualItems().map((vRow) => {
                  const lineIdx = vRow.index;
                  const line = rawLines[lineIdx] ?? '';
                  const htmlLine = highlightedLines?.[lineIdx];
                  const isActiveMatch = lineIdx === activeLineNumber;
                  const isSelectedLine =
                    selectedRange !== null &&
                    lineIdx >= selectedRange.start &&
                    lineIdx <= selectedRange.end;

                  return (
                    <div
                      key={vRow.key}
                      data-index={vRow.index}
                      ref={rowVirtualizer.measureElement}
                      className={`dv-code-line ${isActiveMatch ? 'is-match' : ''} ${
                        isSelectedLine ? 'is-selected' : ''
                      } ${wrapLines ? 'is-wrap' : ''}`}
                      style={{ transform: `translateY(${vRow.start}px)` }}
                    >
                      <button
                        type="button"
                        className="dv-code-ln"
                        onClick={(e) => handleLineNumberClick(lineIdx, e.shiftKey)}
                        title="Click to select line, Shift+Click for range"
                      >
                        {lineIdx + 1}
                      </button>
                      {query.trim() ? (
                        <span className="dv-code-content">
                          {line ? highlightMatches(line, query.trim()) : ' '}
                        </span>
                      ) : htmlLine ? (
                        <span
                          className="dv-code-content hljs"
                          dangerouslySetInnerHTML={{ __html: htmlLine || ' ' }}
                        />
                      ) : (
                        <span className="dv-code-content">{line || ' '}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {showPreviewPane && (
            <div className="dv-html-preview-stage">
              <iframe
                className={`dv-html-preview-frame is-${viewport}`}
                sandbox=""
                srcDoc={decoded.text}
                title={tab.name}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
