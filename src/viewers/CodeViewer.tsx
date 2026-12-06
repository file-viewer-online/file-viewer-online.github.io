import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Copy,
  Download,
  Eye,
  Image as ImageIcon,
  Search,
  WrapText,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob } from '../utils/clipboard';
import { decodeBuffer } from '../utils/encoding';
import { detectCodeLanguage } from '../utils/fileDetect';
import { formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';
import { hljs } from '../utils/hljs';

const HIGHLIGHT_CHAR_LIMIT = 400_000;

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

export default function CodeViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const isHtml = /\.(html?|xhtml)$/i.test(tab.name);
  const isSvg = /\.svg$/i.test(tab.name);

  const [viewMode, setViewMode] = useState<'preview' | 'source'>(() =>
    isHtml ? 'preview' : 'source'
  );
  const [query, setQuery] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [wrapLines, setWrapLines] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setViewMode(isHtml ? 'preview' : 'source');
  }, [tab.id, isHtml]);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const language = useMemo(() => detectCodeLanguage(tab.name), [tab.name]);

  const rawLines = useMemo(() => {
    const split = decoded.text.split(/\r?\n/);
    if (split.length > 1 && split[split.length - 1] === '') {
      split.pop();
    }
    return split;
  }, [decoded.text]);

  const highlightedLines = useMemo(() => {
    if (
      viewMode === 'preview' ||
      query.trim() ||
      language === 'plaintext' ||
      decoded.text.length > HIGHLIGHT_CHAR_LIMIT ||
      !hljs.getLanguage(language)
    ) {
      return null;
    }
    try {
      const html = hljs.highlight(decoded.text, { language }).value;
      return splitHighlightedLines(html);
    } catch {
      return null;
    }
  }, [decoded.text, language, query, viewMode]);

  const matchLineIndices = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const hits: number[] = [];
    for (let i = 0; i < rawLines.length; i += 1) {
      if (rawLines[i].toLowerCase().includes(q)) {
        hits.push(i);
      }
    }
    return hits;
  }, [rawLines, query]);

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
  }, [wrapLines, viewMode, rowVirtualizer]);

  useEffect(() => {
    if (viewMode !== 'source' || matchLineIndices.length === 0) return;
    const targetLine = matchLineIndices[safeMatchIdx];
    if (targetLine !== undefined) {
      rowVirtualizer.scrollToIndex(targetLine, { align: 'center' });
    }
  }, [safeMatchIdx, matchLineIndices, viewMode, rowVirtualizer]);

  const stepMatch = (delta: 1 | -1) => {
    if (matchLineIndices.length === 0) return;
    setActiveMatchIdx(
      (prev) => (prev + delta + matchLineIndices.length) % matchLineIndices.length
    );
  };

  const handleCopy = () => {
    void copyToClipboard(decoded.text).then((ok) =>
      onNotify(ok ? 'Copied source text' : 'Failed to copy — check clipboard permissions')
    );
  };

  const handleDownload = () => {
    downloadBlob(
      decoded.text,
      tab.name,
      isHtml ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8'
    );
    onNotify(`Downloaded ${tab.name}`);
  };

  const activeLineNumber =
    matchLineIndices.length > 0 ? matchLineIndices[safeMatchIdx] : -1;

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
                aria-selected={viewMode === 'source'}
                className={`dv-segmented-btn ${viewMode === 'source' ? 'is-active' : ''}`}
                onClick={() => setViewMode('source')}
              >
                <Code2 size={13} />
                <span>Source</span>
              </button>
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

          {(!isHtml || viewMode === 'source') && (
            <>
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

              <button
                type="button"
                className={`dv-btn ${wrapLines ? 'is-active' : ''}`}
                onClick={() => setWrapLines((v) => !v)}
                title="Toggle line wrap"
              >
                <WrapText size={13} />
                <span>Wrap</span>
              </button>
            </>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {isHtml && viewMode === 'preview'
              ? 'sandboxed HTML preview'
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

      {isHtml && viewMode === 'preview' ? (
        <div className="dv-html-preview-stage">
          <iframe
            className="dv-html-preview-frame"
            sandbox=""
            srcDoc={decoded.text}
            title={tab.name}
          />
        </div>
      ) : (
        <div className="dv-code-scroll" ref={scrollRef}>
          <div className="dv-code-inner" style={{ height: rowVirtualizer.getTotalSize() }}>
            {rowVirtualizer.getVirtualItems().map((vRow) => {
              const lineIdx = vRow.index;
              const line = rawLines[lineIdx] ?? '';
              const htmlLine = highlightedLines?.[lineIdx];
              const isActiveMatch = lineIdx === activeLineNumber;

              return (
                <div
                  key={vRow.key}
                  data-index={vRow.index}
                  ref={rowVirtualizer.measureElement}
                  className={`dv-code-row ${isActiveMatch ? 'is-focused' : ''}`}
                  style={{ transform: `translateY(${vRow.start}px)` }}
                >
                  <span className="dv-code-ln">{lineIdx + 1}</span>
                  {htmlLine !== undefined ? (
                    <code
                      className={`dv-code-line hljs ${wrapLines ? 'is-wrap' : 'is-nowrap'}`}
                      dangerouslySetInnerHTML={{ __html: htmlLine || ' ' }}
                    />
                  ) : (
                    <code className={`dv-code-line ${wrapLines ? 'is-wrap' : 'is-nowrap'}`}>
                      {query.trim() ? highlightMatches(line, query.trim()) : line || ' '}
                    </code>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
