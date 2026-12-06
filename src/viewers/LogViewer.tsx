import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  Braces,
  Copy,
  Search,
  WrapText,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import type { ViewerProps } from '../types';
import { decodeBuffer } from '../utils/encoding';
import { formatNumber } from '../utils/formatBytes';
import { escapeRegExp, highlightMatches } from '../utils/highlightText';
import { type LogLevel, parseLogText } from '../utils/logParser';

const LEVEL_ORDER: LogLevel[] = ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE', 'OTHER'];

export default function LogViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const [query, setQuery] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wrapLines, setWrapLines] = useState(true);
  const [enabledLevels, setEnabledLevels] = useState<Set<LogLevel>>(
    () => new Set(LEVEL_ORDER)
  );
  const [expandedJsonRows, setExpandedJsonRows] = useState<Set<number>>(() => new Set());
  const [focusedFilteredIdx, setFocusedFilteredIdx] = useState<number | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const parsed = useMemo(() => parseLogText(decoded.text), [decoded.text]);

  useEffect(() => {
    setExpandedJsonRows(new Set());
    setFocusedFilteredIdx(null);
  }, [tab.id]);

  const regexCheck = useMemo(() => {
    const q = query.trim();
    if (!q) return { regex: null as RegExp | null, error: null as string | null };
    try {
      const flags = caseSensitive ? '' : 'i';
      const pattern = useRegex ? q : escapeRegExp(q);
      return { regex: new RegExp(pattern, flags), error: null };
    } catch (err) {
      return {
        regex: null,
        error: err instanceof Error ? err.message : '正则表达式格式无效',
      };
    }
  }, [query, useRegex, caseSensitive]);

  const filteredEntries = useMemo(() => {
    const q = query.trim();
    return parsed.entries.filter((entry) => {
      if (!enabledLevels.has(entry.level)) return false;
      if (!q) return true;
      if (regexCheck.regex) {
        return regexCheck.regex.test(entry.raw);
      }
      return caseSensitive
        ? entry.raw.includes(q)
        : entry.raw.toLowerCase().includes(q.toLowerCase());
    });
  }, [parsed.entries, enabledLevels, query, regexCheck.regex, caseSensitive]);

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

  const toggleLevel = (lvl: LogLevel) => {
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

  const jumpError = (direction: 'prev' | 'next') => {
    if (visibleErrorPositions.length === 0) {
      onNotify('当前筛选结果中没有 ERROR 日志');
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
    navigator.clipboard.writeText(content).then(
      () => onNotify(`已复制 ${formatNumber(filteredEntries.length)} 行日志`),
      () => onNotify('复制失败，请检查剪贴板权限')
    );
  };

  const visibleLevels = LEVEL_ORDER.filter(
    (lvl) => parsed.counts[lvl] > 0 || lvl === 'ERROR' || lvl === 'WARN' || lvl === 'INFO'
  );

  return (
    <div className="dv-log-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 220 }}>
          <div className="dv-log-levels" role="group" aria-label="日志级别过滤">
            {visibleLevels.map((lvl) => {
              const isOn = enabledLevels.has(lvl);
              return (
                <button
                  key={lvl}
                  type="button"
                  className={`dv-level-chip dv-level-chip--${lvl} ${isOn ? 'is-on' : ''}`}
                  onClick={() => toggleLevel(lvl)}
                >
                  <span>{lvl}</span>
                  <span className="dv-level-count">{parsed.counts[lvl]}</span>
                </button>
              );
            })}
          </div>

          <div className="dv-toolbar-group" style={{ gap: 6, flex: 1, minWidth: 210, flexWrap: 'nowrap' }}>
            <div className="dv-search-box" style={{ minWidth: 130, maxWidth: 240 }}>
              <span className="dv-search-icon" aria-hidden="true">
                <Search size={13} />
              </span>
              <input
                ref={searchInputRef}
                type="text"
                className="dv-search-input"
                placeholder={useRegex ? '正则筛选日志… (/)' : '关键词过滤日志… (/)'}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <span className="dv-search-meta">
                {query && (
                  <button
                    type="button"
                    className="dv-search-clear"
                    aria-label="清空搜索"
                    onClick={() => setQuery('')}
                  >
                    <X size={12} />
                  </button>
                )}
              </span>
            </div>

            <button
              type="button"
              className={`dv-btn ${useRegex ? 'is-active' : ''}`}
              onClick={() => setUseRegex((v) => !v)}
              title="正则匹配模式"
            >
              .*
            </button>
            <button
              type="button"
              className={`dv-btn ${caseSensitive ? 'is-active' : ''}`}
              onClick={() => setCaseSensitive((v) => !v)}
              title="区分大小写"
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
              title="上一个 ERROR"
            >
              <ArrowUp size={13} />
              <span>上一个 ERROR</span>
            </button>
            <button
              type="button"
              className="dv-btn"
              onClick={() => jumpError('next')}
              disabled={visibleErrorPositions.length === 0}
              title="下一个 ERROR"
            >
              <ArrowDown size={13} />
              <span>下一个</span>
            </button>
          </div>

          <button
            type="button"
            className={`dv-btn ${wrapLines ? 'is-active' : ''}`}
            onClick={() => setWrapLines((v) => !v)}
            title="切换自动换行"
          >
            <WrapText size={13} />
            <span>换行</span>
          </button>

          <button
            type="button"
            className="dv-btn"
            onClick={copyFiltered}
            disabled={filteredEntries.length === 0}
          >
            <Copy size={13} />
            <span>复制筛选结果</span>
          </button>

          <span className="dv-stat-pill">
            {formatNumber(filteredEntries.length)} / {formatNumber(parsed.entries.length)} 行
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
          <span>正则表达式错误：{regexCheck.error}</span>
        </div>
      )}

      {filteredEntries.length === 0 ? (
        <div className="dv-state-box">
          <p>当前级别和搜索条件下暂无匹配的日志。</p>
          <button
            type="button"
            className="dv-btn"
            onClick={() => {
              setQuery('');
              setEnabledLevels(new Set(LEVEL_ORDER));
            }}
          >
            重置所有过滤条件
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
                          <span>{isJsonExpanded ? '收起 JSON' : '展开 JSON'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {entry.hasJson && isJsonExpanded && (
                    <pre className="dv-log-json-drawer">
                      {JSON.stringify(entry.jsonPayload, null, 2)}
                    </pre>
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
