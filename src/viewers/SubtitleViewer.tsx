import '../styles/viewer-chrome.css';
import '../styles/media.css';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Code2, Copy, Download, FileText, List, RotateCcw, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { decodeBuffer } from '../utils/encoding';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';
import {
  computeCueMetrics,
  formatTimestampSrt,
  formatTimestampVtt,
  parseSubtitles,
  serializeSrt,
  serializeVtt,
  shiftCues,
} from '../utils/subtitleUtils';

export default function SubtitleViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const isVttSource = /\.vtt$/i.test(tab.name);
  const [mode, setMode] = useState<'timeline' | 'transcript' | 'raw'>('timeline');
  const [query, setQuery] = useState('');
  const [offsetMs, setOffsetMs] = useState(0);
  const [editedTexts, setEditedTexts] = useState<Map<number, string>>(() => new Map());
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOffsetMs(0);
    setEditedTexts(new Map());
    setEditingIdx(null);
  }, [tab.id]);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const rawCues = useMemo(() => parseSubtitles(decoded.text), [decoded.text]);

  const activeCues = useMemo(() => {
    const withEdits = rawCues.map((c, idx) =>
      editedTexts.has(idx) ? { ...c, text: editedTexts.get(idx)! } : c
    );
    return shiftCues(withEdits, offsetMs);
  }, [rawCues, editedTexts, offsetMs]);

  const indexedFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out: Array<{ origIdx: number; cue: (typeof activeCues)[number] }> = [];
    activeCues.forEach((cue, origIdx) => {
      if (!q) {
        out.push({ origIdx, cue });
      } else {
        const ts = `${formatTimestampSrt(cue.startMs)} ${formatTimestampSrt(cue.endMs)}`;
        if (
          cue.text.toLowerCase().includes(q) ||
          ts.toLowerCase().includes(q) ||
          cue.id.toLowerCase().includes(q)
        ) {
          out.push({ origIdx, cue });
        }
      }
    });
    return out;
  }, [activeCues, query]);

  const stats = useMemo(() => {
    if (activeCues.length === 0) return { runtime: '0:00', avgCps: 0, words: 0 };
    const endMs = activeCues[activeCues.length - 1].endMs;
    const totalSec = Math.floor(endMs / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    const runtime = `${mins}:${String(secs).padStart(2, '0')}`;
    let totalCps = 0;
    let words = 0;
    for (const c of activeCues) {
      totalCps += computeCueMetrics(c).cps;
      words += c.text.trim().split(/\s+/).filter(Boolean).length;
    }
    return {
      runtime,
      avgCps: Number((totalCps / activeCues.length).toFixed(1)),
      words,
    };
  }, [activeCues]);

  const rowVirtualizer = useVirtualizer({
    count: indexedFiltered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 78,
    overscan: 12,
  });

  const plainTranscript = useMemo(
    () => indexedFiltered.map((x) => x.cue.text).filter(Boolean).join('\n'),
    [indexedFiltered]
  );

  const liveRawText = useMemo(() => {
    if (offsetMs === 0 && editedTexts.size === 0) return decoded.text;
    return isVttSource ? serializeVtt(activeCues) : serializeSrt(activeCues);
  }, [offsetMs, editedTexts.size, decoded.text, isVttSource, activeCues]);

  const commitInlineEdit = (origIdx: number) => {
    setEditedTexts((prev) => {
      const next = new Map(prev);
      next.set(origIdx, editDraft);
      return next;
    });
    setEditingIdx(null);
  };

  const handleCopyTranscript = () => {
    void copyToClipboard(plainTranscript).then((ok) =>
      onNotify(ok ? `Copied ${indexedFiltered.length} cue lines` : 'Copy failed', ok ? 'info' : 'warn')
    );
  };

  const handleExportSrt = () => {
    const outName = `${stripExtension(tab.name)}.srt`;
    downloadBlob(serializeSrt(activeCues), outName, 'text/plain;charset=utf-8');
    onNotify(`Exported ${outName}`);
  };

  const handleExportVtt = () => {
    const outName = `${stripExtension(tab.name)}.vtt`;
    downloadBlob(serializeVtt(activeCues), outName, 'text/vtt;charset=utf-8');
    onNotify(`Exported ${outName}`);
  };

  const handleExportTxt = () => {
    const outName = `${stripExtension(tab.name)}-transcript.txt`;
    downloadBlob(plainTranscript, outName, 'text/plain;charset=utf-8');
    onNotify(`Exported ${outName}`);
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
              aria-selected={mode === 'transcript'}
              className={`dv-segmented-btn ${mode === 'transcript' ? 'is-active' : ''}`}
              onClick={() => setMode('transcript')}
            >
              <FileText size={13} />
              <span>Transcript</span>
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

          <div className="dv-sub-sync-group" aria-label="Subtitle sync shift">
            <span className="dv-sub-sync-lbl">Sync:</span>
            <button
              type="button"
              className="dv-btn"
              onClick={() => setOffsetMs((v) => v - 1000)}
              title="Shift 1s earlier"
            >
              -1s
            </button>
            <button
              type="button"
              className="dv-btn"
              onClick={() => setOffsetMs((v) => v - 500)}
              title="Shift 500ms earlier"
            >
              -0.5s
            </button>
            <input
              type="number"
              className="dv-sub-offset-input"
              step={100}
              value={offsetMs}
              onChange={(e) => setOffsetMs(Number(e.target.value) || 0)}
              aria-label="Sync offset in milliseconds"
            />
            <span className="dv-sub-sync-lbl">ms</span>
            <button
              type="button"
              className="dv-btn"
              onClick={() => setOffsetMs((v) => v + 500)}
              title="Shift 500ms later"
            >
              +0.5s
            </button>
            <button
              type="button"
              className="dv-btn"
              onClick={() => setOffsetMs((v) => v + 1000)}
              title="Shift 1s later"
            >
              +1s
            </button>
            {(offsetMs !== 0 || editedTexts.size > 0) && (
              <button
                type="button"
                className="dv-btn dv-btn--ghost"
                onClick={() => {
                  setOffsetMs(0);
                  setEditedTexts(new Map());
                }}
                title="Reset sync & edits"
              >
                <RotateCcw size={12} />
              </button>
            )}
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
                  <span>{formatNumber(indexedFiltered.length)}</span>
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
            {formatNumber(activeCues.length)} cues · {stats.runtime} · {stats.avgCps} CPS ·{' '}
            {formatBytes(tab.size)}
          </span>
          <button type="button" className="dv-btn" onClick={handleCopyTranscript}>
            <Copy size={13} />
            <span>Copy</span>
          </button>
          <button type="button" className="dv-btn" onClick={handleExportSrt}>
            <Download size={13} />
            <span>.srt</span>
          </button>
          <button type="button" className="dv-btn" onClick={handleExportVtt}>
            <Download size={13} />
            <span>.vtt</span>
          </button>
          <button type="button" className="dv-btn" onClick={handleExportTxt}>
            <Download size={13} />
            <span>.txt</span>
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
          <pre className="dv-raw-paper">{liveRawText}</pre>
        </div>
      ) : indexedFiltered.length === 0 ? (
        <div className="dv-state-box">
          <p>No subtitle cues found.</p>
        </div>
      ) : mode === 'transcript' ? (
        <div className="dv-record-scroll">
          <article className="dv-paper dv-sub-transcript">
            {indexedFiltered.map(({ origIdx, cue }) => (
              <div key={origIdx} className="dv-sub-tr-line">
                <button
                  type="button"
                  className="dv-sub-tr-ts"
                  onClick={() => {
                    const ts = formatTimestampSrt(cue.startMs);
                    void copyToClipboard(ts).then((ok) =>
                      onNotify(ok ? `Copied ${ts}` : 'Copy failed', ok ? 'info' : 'warn')
                    );
                  }}
                  title="Copy timestamp"
                >
                  [{formatTimestampVtt(cue.startMs).slice(0, 8)}]
                </button>
                <span className="dv-sub-tr-txt">
                  {query.trim() ? highlightMatches(cue.text, query.trim()) : cue.text}
                </span>
              </div>
            ))}
          </article>
        </div>
      ) : (
        <div className="dv-sub-scroll" ref={scrollRef}>
          <div className="dv-sub-list" style={{ height: rowVirtualizer.getTotalSize() }}>
            {rowVirtualizer.getVirtualItems().map((vRow) => {
              const item = indexedFiltered[vRow.index];
              if (!item) return null;
              const { origIdx, cue } = item;
              const metrics = computeCueMetrics(cue);
              const tsRange = `${formatTimestampSrt(cue.startMs)} → ${formatTimestampSrt(cue.endMs)}`;
              const isEditing = editingIdx === origIdx;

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
                    <button
                      type="button"
                      className="dv-sub-time"
                      onClick={() =>
                        void copyToClipboard(tsRange).then((ok) =>
                          onNotify(ok ? 'Copied cue timestamp' : 'Copy failed', ok ? 'info' : 'warn')
                        )
                      }
                      title="Click to copy timestamp"
                    >
                      {tsRange}
                    </button>
                    <span className="dv-sub-dur">{metrics.durationSec}s</span>
                    <span className={`dv-sub-cps ${metrics.isFast ? 'is-fast' : ''}`}>
                      {metrics.cps} CPS
                    </span>
                  </div>

                  {isEditing ? (
                    <textarea
                      className="dv-sub-editor"
                      autoFocus
                      rows={Math.max(2, editDraft.split('\n').length)}
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onBlur={() => commitInlineEdit(origIdx)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.stopPropagation();
                          setEditingIdx(null);
                        } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                          commitInlineEdit(origIdx);
                        }
                      }}
                    />
                  ) : (
                    <div
                      className="dv-sub-text"
                      onClick={() => {
                        setEditingIdx(origIdx);
                        setEditDraft(cue.text);
                      }}
                      title="Click to edit cue text"
                    >
                      {query.trim() ? highlightMatches(cue.text, query.trim()) : cue.text}
                    </div>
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
