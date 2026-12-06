import { useVirtualizer } from '@tanstack/react-virtual';
import { Code2, Copy, Download, List, Search, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { decodeBuffer } from '../utils/encoding';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';

interface SubtitleCue {
  id: string;
  start: string;
  end: string;
  text: string;
}

function parseSubtitles(rawText: string): SubtitleCue[] {
  const blocks = rawText.trim().split(/\r?\n\s*\r?\n/);
  const cues: SubtitleCue[] = [];
  let seq = 1;

  for (const block of blocks) {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim() !== '');
    if (lines.length === 0) continue;

    if (
      lines[0].startsWith('WEBVTT') ||
      lines[0].startsWith('NOTE') ||
      lines[0].startsWith('STYLE')
    ) {
      continue;
    }

    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;

    const timeLine = lines[timeIdx];
    const [rawStart, rawEndRest] = timeLine.split('-->');
    const start = (rawStart ?? '').trim();
    const end = (rawEndRest ?? '').trim().split(/\s+/)[0] ?? '';
    const id = timeIdx > 0 ? lines[0].trim() : String(seq);
    const body = lines
      .slice(timeIdx + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '');

    cues.push({
      id: id || String(seq),
      start,
      end,
      text: body,
    });
    seq += 1;
  }

  return cues;
}

export default function SubtitleViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const [mode, setMode] = useState<'timeline' | 'raw'>('timeline');
  const [query, setQuery] = useState('');

  const scrollRef = useRef<HTMLDivElement>(null);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const cues = useMemo(() => parseSubtitles(decoded.text), [decoded.text]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return cues;
    return cues.filter(
      (c) =>
        c.text.toLowerCase().includes(q) ||
        c.start.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q)
    );
  }, [cues, query]);

  const rowVirtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 68,
    overscan: 12,
  });

  const plainTranscript = useMemo(
    () => filtered.map((c) => c.text).filter(Boolean).join('\n'),
    [filtered]
  );

  const handleCopyTranscript = () => {
    void copyToClipboard(plainTranscript).then((ok) =>
      onNotify(ok ? `Copied ${filtered.length} cue lines` : 'Copy failed', ok ? 'info' : 'warn')
    );
  };

  const handleExportTxt = () => {
    const outName = `${stripExtension(tab.name)}-transcript.txt`;
    downloadBlob(plainTranscript, outName, 'text/plain;charset=utf-8');
    onNotify(`Exported transcript to ${outName}`);
  };

  return (
    <div className="dv-sub-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          <div className="dv-segmented" role="tablist" aria-label="Subtitle view">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'timeline'}
              className={`dv-segmented-btn ${mode === 'timeline' ? 'is-active' : ''}`}
              onClick={() => setMode('timeline')}
            >
              <List size={13} />
              <span>Timeline</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'raw'}
              className={`dv-segmented-btn ${mode === 'raw' ? 'is-active' : ''}`}
              onClick={() => setMode('raw')}
            >
              <Code2 size={13} />
              <span>Raw</span>
            </button>
          </div>

          <div className="dv-search-box">
            <span className="dv-search-icon" aria-hidden="true">
              <Search size={13} />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              className="dv-search-input"
              placeholder="Search dialogue or timestamps…"
              aria-label="Search subtitles"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
            />
            {!query && <kbd className="dv-search-kbd">/</kbd>}
            <span className="dv-search-meta">
              {query && (
                <>
                  <span>{formatNumber(filtered.length)}</span>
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
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {formatNumber(cues.length)} cues · {formatBytes(tab.size)}
          </span>
          <button type="button" className="dv-btn" onClick={handleCopyTranscript}>
            <Copy size={13} />
            <span>Copy text</span>
          </button>
          <button type="button" className="dv-btn" onClick={handleExportTxt}>
            <Download size={13} />
            <span>Export .txt</span>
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

      {mode === 'raw' ? (
        <div className="dv-record-scroll">
          <pre className="dv-raw-paper">{decoded.text}</pre>
        </div>
      ) : filtered.length === 0 ? (
        <div className="dv-state-box">
          <p>No subtitle cues found.</p>
        </div>
      ) : (
        <div className="dv-sub-scroll" ref={scrollRef}>
          <div className="dv-sub-list" style={{ height: rowVirtualizer.getTotalSize() }}>
            {rowVirtualizer.getVirtualItems().map((vRow) => {
              const cue = filtered[vRow.index];
              if (!cue) return null;
              return (
                <div
                  key={vRow.key}
                  data-index={vRow.index}
                  ref={rowVirtualizer.measureElement}
                  className="dv-sub-card"
                  style={{ transform: `translateY(${vRow.start}px)` }}
                >
                  <div className="dv-sub-head">
                    <span className="dv-sub-idx">#{cue.id}</span>
                    <span className="dv-sub-time">
                      {cue.start} → {cue.end}
                    </span>
                  </div>
                  <div className="dv-sub-text">
                    {query.trim() ? highlightMatches(cue.text, query.trim()) : cue.text}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
