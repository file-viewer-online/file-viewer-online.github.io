import '../styles/viewer-chrome.css';
import '../styles/log.css';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  Braces,
  Copy,
  Download,
  Search,
  WrapText,
  X,
} from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { decodeBuffer } from '../utils/encoding';
import { formatNumber } from '../utils/formatBytes';
import { escapeRegExp, highlightMatches } from '../utils/highlightText';
import { extractLogJson, type LogLevel, parseLogText } from '../utils/logParser';
import { stringifyLosslessJson } from '../utils/losslessJson';

const LEVEL_ORDER: LogLevel[] = ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE', 'OTHER'];

type SearchMode = 'filter' | 'find';

export default function LogViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [searchMode, setSearchMode] = useState<SearchMode>('filter');
  const [useRegex, setUseRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wrapLines, setWrapLines] = useState(true);
  const [enabledLevels, setEnabledLevels] = useState<Set<LogLevel>>(
    () => new Set(LEVEL_ORDER)
  );
  const [expandedJsonRows, setExpandedJsonRows] = useState<Set<number>>(() => new Set());
  const [focusedFilteredIdx, setFocusedFilteredIdx] = useState<number | null>(null);
  const [activeFindIdx, setActiveFindIdx] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const parsed = useMemo(() => parseLogText(decoded.text), [decoded.text]);

  useEffect(() => {
    setExpandedJsonRows(new Set());
    setFocusedFilteredIdx(null);
    setActiveFindIdx(0);
  }, [tab.id]);

  const regexCheck = useMemo(() => {
    const q = deferredQuery.trim();
    if (!q) return { regex: null as RegExp | null, error: null as string | null };
    try {
      const flags = caseSensitive ? '' : 'i';
      const pattern = useRegex ? q : escapeRegExp(q);
      return { regex: new RegExp(pattern, flags), error: null };
    } catch (err) {
      return {
        regex: null,
        error: err instanceof Error ? err.message : 'Invalid regular expression',
      };
    }
  }, [deferredQuery, useRegex, caseSensitive]);

  const entryMatchesQuery = useMemo(() => {
    const q = deferredQuery.trim();
    const qLower = q.toLowerCase();
    return (raw: string) => {
      if (!q) return false;
      if (regexCheck.regex) return regexCheck.regex.test(raw);
      return caseSensitive ? raw.includes(q) : raw.toLowerCase().includes(qLower);
    };
  }, [deferredQuery, regexCheck.regex, caseSensitive]);

  const filteredEntries = useMemo(() => {
    const q = deferredQuery.trim();
    return parsed.entries.filter((entry) => {
      if (!enabledLevels.has(entry.level)) return false;
      if (!q || searchMode === 'find') return true;
      return entryMatchesQuery(entry.raw);
    });
  }, [parsed.entries, enabledLevels, deferredQuery, searchMode, entryMatchesQuery]);

  const findMatchPositions = useMemo(() => {
    const q = deferredQuery.trim();
    if (!q || searchMode !== 'find') return [];
    const pos: number[] = [];
    for (let i = 0; i < filteredEntries.length; i += 1) {
      if (entryMatchesQuery(filteredEntries[i].raw)) {
        pos.push(i);
      }
    }
    return pos;
  }, [deferredQuery, searchMode, filteredEntries, entryMatchesQuery]);

  const safeFindIdx =
    findMatchPositions.length > 0 ? Math.min(activeFindIdx, findMatchPositions.length - 1) : 0;

  const visibleErrorPositions = useMemo(() => {
    const pos: number[] = [];
    for (let i = 0; i < filteredEntries.length; i += 1) {
      const e = filteredEntries[i];
      if (!e.isContinuation && (e.level === 'ERROR' || e.level === 'FATAL')) {
        pos.push(i);
      }
    }
    return pos;
  }, [filteredEntries]);

  const rowVirtualizer = useVirtualizer({
    count: filteredEntries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 28,
    overscan: 16,
  });

  useEffect(() => {
    if (searchMode !== 'find' || findMatchPositions.length === 0) return;
    const target = findMatchPositions[safeFindIdx];
    if (target !== undefined) {
      setFocusedFilteredIdx(target);
      rowVirtualizer.scrollToIndex(target, { align: 'center' });
    }
  }, [searchMode, safeFindIdx, findMatchPositions, rowVirtualizer]);

  const handleLevelClick = (lvl: LogLevel, soloRequested: boolean) => {
    if (soloRequested) {
      setEnabledLevels((prev) => {
        if (prev.size === 1 && prev.has(lvl)) {
          return new Set(LEVEL_ORDER);
        }
        return new Set([lvl]);
      });
      return;
    }

    setEnabledLevels((prev) => {
      const next = new Set(prev);
      if (next.has(lvl)) {
        next.delete(lvl);
      } else {
        next.add(lvl);
      }
      return next;
    });
  };

  const toggleJsonRow = (lineNumber: number) => {
    setExpandedJsonRows((prev) => {
      const next = new Set(prev);
      if (next.has(lineNumber)) {
        next.delete(lineNumber);
      } else {
        next.add(lineNumber);
      }
      return next;
    });
  };

  const stepFindMatch = (delta: 1 | -1) => {
    if (findMatchPositions.length === 0) return;
    setActiveFindIdx(
      (prev) => (prev + delta + findMatchPositions.length) % findMatchPositions.length
    );
  };

  const jumpError = (direction: 'prev' | 'next') => {
    if (visibleErrorPositions.length === 0) {
      onNotify('No matching ERROR entries');
      return;
    }

    let target = visibleErrorPositions[0];
    if (focusedFilteredIdx !== null) {
      if (direction === 'next') {
        const found = visibleErrorPositions.find((p) => p > focusedFilteredIdx);
        target = found ?? visibleErrorPositions[0];
      } else {
        const reversed = visibleErrorPositions.slice().reverse();
        const found = reversed.find((p) => p < focusedFilteredIdx);
        target = found ?? visibleErrorPositions[visibleErrorPositions.length - 1];
      }
    } else if (direction === 'prev') {
      target = visibleErrorPositions[visibleErrorPositions.length - 1];
    }

    setFocusedFilteredIdx(target);
    rowVirtualizer.scrollToIndex(target, { align: 'center' });
  };

  const copyFiltered = () => {
    const content = filteredEntries.map((e) => e.raw).join('\n');
    void copyToClipboard(content).then((ok) =>
      onNotify(
        ok
          ? `Copied ${formatNumber(filteredEntries.length)} lines`
          : 'Failed to copy — check clipboard permissions'
      )
    );
  };

  const downloadFiltered = () => {
    const content = filteredEntries.map((e) => e.raw).join('\n');
    const filename = `${stripExtension(tab.name)}-filtered.log`;
    downloadBlob(content, filename, 'text/plain;charset=utf-8');
    onNotify(`Downloaded ${formatNumber(filteredEntries.length)} lines`);
  };

  const visibleLevels = LEVEL_ORDER.filter(
    (lvl) => parsed.counts[lvl] > 0 || lvl === 'ERROR' || lvl === 'WARN' || lvl === 'INFO'
  );

  return (
    <div className="dv-log-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 220 }}>
          <div className="dv-log-levels" role="group" aria-label="Log level filter">
            {visibleLevels.map((lvl) => {
              const isOn = enabledLevels.has(lvl);
              return (
                <button
                  key={lvl}
                  type="button"
                  className={`dv-level-chip dv-level-chip--${lvl} ${isOn ? 'is-on' : ''}`}
                  title="Click to toggle · Double-click or Alt+click to solo"
                  onClick={(e) => handleLevelClick(lvl, e.altKey)}
                  onDoubleClick={() => handleLevelClick(lvl, true)}
                >
                  <span>{lvl}</span>
                  <span className="dv-level-count">{parsed.counts[lvl]}</span>
                </button>
              );
            })}
          </div>

          <div
            className="dv-toolbar-group"
            style={{ gap: 6, flex: 1, minWidth: 220, flexWrap: 'nowrap' }}
          >
            <div className="dv-segmented" role="tablist" aria-label="Search mode">
              <button
                type="button"
                role="tab"
                aria-selected={searchMode === 'filter'}
                className={`dv-segmented-btn ${searchMode === 'filter' ? 'is-active' : ''}`}
                onClick={() => setSearchMode('filter')}
                title="Hide non-matching lines"
              >
                Filter
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={searchMode === 'find'}
                className={`dv-segmented-btn ${searchMode === 'find' ? 'is-active' : ''}`}
                onClick={() => setSearchMode('find')}
                title="Highlight matches inside full context"
              >
                Find
              </button>
            </div>

            <div className="dv-search-box" style={{ minWidth: 130, maxWidth: 240 }}>
              <span className="dv-search-icon" aria-hidden="true">
                <Search size={13} />
              </span>
              <input
                ref={searchInputRef}
                type="text"
                className="dv-search-input"
                placeholder={
                  useRegex
                    ? searchMode === 'find'
                      ? 'Find regex…'
                      : 'Filter regex…'
                    : searchMode === 'find'
                    ? 'Find in logs…'
                    : 'Filter logs…'
                }
                aria-label="Search logs"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveFindIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchMode === 'find') {
                    e.preventDefault();
                    stepFindMatch(e.shiftKey ? -1 : 1);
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
                    {searchMode === 'find' && (
                      <span>
                        {findMatchPositions.length > 0
                          ? `${safeFindIdx + 1}/${formatNumber(findMatchPositions.length)}`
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

            {searchMode === 'find' && query && findMatchPositions.length > 0 && (
              <div className="dv-toolbar-group" style={{ gap: 4 }}>
                <button
                  type="button"
                  className="dv-btn dv-btn--icon"
                  title="Previous match (Shift+Enter)"
                  aria-label="Previous match"
                  onClick={() => stepFindMatch(-1)}
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  type="button"
                  className="dv-btn dv-btn--icon"
                  title="Next match (Enter)"
                  aria-label="Next match"
                  onClick={() => stepFindMatch(1)}
                >
                  <ArrowDown size={13} />
                </button>
              </div>
            )}

            <button
              type="button"
              className={`dv-btn ${useRegex ? 'is-active' : ''}`}
              onClick={() => setUseRegex((v) => !v)}
              title="Regular expression"
            >
              .*
            </button>
            <button
              type="button"
              className={`dv-btn ${caseSensitive ? 'is-active' : ''}`}
              onClick={() => setCaseSensitive((v) => !v)}
              title="Match case"
            >
              Aa
            </button>
          </div>
        </div>

        <div className="dv-toolbar-group">
          <div className="dv-toolbar-group" style={{ gap: 4 }}>
            <button
              type="button"
              className="dv-btn"
              onClick={() => jumpError('prev')}
              disabled={visibleErrorPositions.length === 0}
              title="Previous ERROR"
            >
              <ArrowUp size={13} />
              <span>Prev</span>
            </button>
            <button
              type="button"
              className="dv-btn"
              onClick={() => jumpError('next')}
              disabled={visibleErrorPositions.length === 0}
              title="Next ERROR"
            >
              <ArrowDown size={13} />
              <span>Next</span>
            </button>
          </div>

          <button
            type="button"
            className={`dv-btn ${wrapLines ? 'is-active' : ''}`}
            onClick={() => setWrapLines((v) => !v)}
            title="Toggle line wrap"
          >
            <WrapText size={13} />
            <span>Wrap</span>
          </button>

          <button
            type="button"
            className="dv-btn"
            onClick={copyFiltered}
            disabled={filteredEntries.length === 0}
            title="Copy filtered lines"
          >
            <Copy size={13} />
            <span>Copy</span>
          </button>

          <button
            type="button"
            className="dv-btn"
            onClick={downloadFiltered}
            disabled={filteredEntries.length === 0}
            title="Download filtered log"
            aria-label="Download filtered log"
          >
            <Download size={13} />
          </button>

          <span className="dv-stat-pill">
            {formatNumber(filteredEntries.length)} / {formatNumber(parsed.entries.length)} lines
          </span>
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

      {regexCheck.error && (
        <div className="dv-banner-error">
          <span>Regex error: {regexCheck.error}</span>
        </div>
      )}

      {filteredEntries.length === 0 ? (
        <div className="dv-state-box">
          <p>No log lines match the current filter.</p>
          <button
            type="button"
            className="dv-btn"
            onClick={() => {
              setQuery('');
              setEnabledLevels(new Set(LEVEL_ORDER));
            }}
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="dv-log-scroll" ref={scrollRef}>
          <div className="dv-log-inner" style={{ height: rowVirtualizer.getTotalSize() }}>
            {rowVirtualizer.getVirtualItems().map((vRow) => {
              const entry = filteredEntries[vRow.index];
              const isJsonExpanded = expandedJsonRows.has(entry.lineNumber);
              const lineTone =
                entry.level === 'ERROR' || entry.level === 'FATAL'
                  ? 'is-error'
                  : entry.level === 'WARN'
                  ? 'is-warn'
                  : '';

              return (
                <div
                  key={vRow.key}
                  data-index={vRow.index}
                  ref={rowVirtualizer.measureElement}
                  className="dv-log-row"
                  style={{ transform: `translateY(${vRow.start}px)` }}
                >
                  <div
                    className={`dv-log-line ${lineTone} ${
                      focusedFilteredIdx === vRow.index ? 'is-focused' : ''
                    }`}
                  >
                    <span className="dv-log-ln">{entry.lineNumber}</span>
                    {entry.isContinuation ? (
                      <span className="dv-log-badge dv-log-badge--CONT">↳</span>
                    ) : entry.level !== 'OTHER' ? (
                      <span className={`dv-log-badge dv-log-badge--${entry.level}`}>
                        {entry.level}
                      </span>
                    ) : (
                      <span className="dv-log-badge dv-log-badge--CONT">·</span>
                    )}

                    <div className={`dv-log-text ${wrapLines ? 'is-wrap' : 'is-nowrap'}`}>
                      {entry.timestamp && (
                        <span className="dv-log-ts">
                          {query.trim()
                            ? highlightMatches(entry.timestamp, query.trim(), {
                                isRegex: useRegex,
                                caseSensitive,
                              })
                            : entry.timestamp}{' '}
                        </span>
                      )}
                      <span>
                        {query.trim()
                          ? highlightMatches(entry.body, query.trim(), {
                              isRegex: useRegex,
                              caseSensitive,
                            })
                          : entry.body}
                      </span>

                      {entry.hasJson && (
                        <button
                          type="button"
                          className="dv-log-json-pill"
                          onClick={() => toggleJsonRow(entry.lineNumber)}
                        >
                          <Braces size={10} />
                          <span>{isJsonExpanded ? 'Hide JSON' : 'JSON'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {entry.hasJson && isJsonExpanded && (() => {
                    const payload = entry.jsonPayload ?? extractLogJson(entry.body);
                    return (
                      <pre className="dv-log-json-drawer">
                        {payload !== null ? stringifyLosslessJson(payload, 2) : entry.body}
                      </pre>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
