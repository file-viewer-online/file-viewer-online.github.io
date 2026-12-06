import { useVirtualizer } from '@tanstack/react-virtual';
import { Code2, Database, Download, Play, Search, Table2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import type { Database as SqlJsDatabase } from 'sql.js';
import type { ViewerProps } from '../types';
import { downloadBlob, stripExtension } from '../utils/clipboard';
import { serializeDelimited } from '../utils/csvParser';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';

interface TableInfo {
  name: string;
  type: 'table' | 'view';
  sql: string;
  rowCount: number;
}

interface QueryGrid {
  columns: string[];
  rows: string[][];
}

function formatSqlCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Uint8Array) {
    return `[BLOB ${val.byteLength} B]`;
  }
  return String(val);
}

export default function SqliteViewer({ tab, onNotify, searchInputRef }: ViewerProps) {
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [activeTable, setActiveTable] = useState<string>('');
  const [grid, setGrid] = useState<QueryGrid>({ columns: [], rows: [] });
  const [sqlInput, setSqlInput] = useState('');
  const [showSchema, setShowSchema] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const dbRef = useRef<SqlJsDatabase | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setTables([]);
    setGrid({ columns: [], rows: [] });

    import('sql.js')
      .then((mod) => {
        const initSqlJs = mod.default;
        return initSqlJs({ locateFile: () => wasmUrl });
      })
      .then((SQL) => {
        if (cancelled) return;
        const db = new SQL.Database(new Uint8Array(tab.buffer));
        dbRef.current = db;

        const metaRes = db.exec(
          "SELECT name, type, COALESCE(sql, '') FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name;"
        );
        const list: TableInfo[] = [];
        if (metaRes[0]) {
          for (const row of metaRes[0].values) {
            const name = String(row[0] ?? '');
            const type = row[1] === 'view' ? 'view' : 'table';
            const sql = String(row[2] ?? '');
            let rowCount = 0;
            try {
              const safeName = name.replace(/"/g, '""');
              const cntRes = db.exec(`SELECT COUNT(*) FROM "${safeName}";`);
              rowCount = Number(cntRes[0]?.values?.[0]?.[0] ?? 0);
            } catch {
              rowCount = 0;
            }
            list.push({ name, type, sql, rowCount });
          }
        }

        setTables(list);
        if (list[0]) {
          const safe = list[0].name.replace(/"/g, '""');
          const initialSql = `SELECT * FROM "${safe}" LIMIT 5000;`;
          setActiveTable(list[0].name);
          setSqlInput(initialSql);
          const dataRes = db.exec(initialSql);
          if (dataRes[0]) {
            setGrid({
              columns: dataRes[0].columns,
              rows: dataRes[0].values.map((r) => r.map(formatSqlCell)),
            });
          }
        }
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load SQLite database');
        setLoading(false);
      });

    return () => {
      cancelled = true;
      dbRef.current?.close();
      dbRef.current = null;
    };
  }, [tab.id, tab.buffer]);

  const runSql = (statement: string) => {
    const db = dbRef.current;
    if (!db) return;
    const trimmed = statement.trim();
    if (!trimmed) return;

    if (!/^(SELECT|PRAGMA|EXPLAIN|WITH)\b/i.test(trimmed)) {
      onNotify('Read-only mode: only SELECT, WITH, PRAGMA, and EXPLAIN queries are allowed', 'warn');
      return;
    }

    setError(null);
    try {
      const res = db.exec(trimmed);
      if (!res[0]) {
        setGrid({ columns: [], rows: [] });
        onNotify('Query returned 0 rows');
        return;
      }
      setGrid({
        columns: res[0].columns,
        rows: res[0].values.slice(0, 10000).map((r) => r.map(formatSqlCell)),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SQL query error');
    }
  };

  const selectTable = (name: string) => {
    setActiveTable(name);
    const safe = name.replace(/"/g, '""');
    const q = `SELECT * FROM "${safe}" LIMIT 5000;`;
    setSqlInput(q);
    runSql(q);
  };

  const filteredRows = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return grid.rows;
    return grid.rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)));
  }, [grid.rows, filterQuery]);

  const rowVirtualizer = useVirtualizer({
    count: filteredRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 33,
    overscan: 12,
  });

  const activeSchema = useMemo(
    () => tables.find((t) => t.name === activeTable)?.sql ?? '',
    [tables, activeTable]
  );

  const handleExportCsv = () => {
    if (grid.columns.length === 0) return;
    const outName = `${stripExtension(tab.name)}-${activeTable || 'query'}.csv`;
    downloadBlob(
      serializeDelimited([grid.columns, ...filteredRows], ','),
      outName,
      'text/csv;charset=utf-8'
    );
    onNotify(`Exported ${filteredRows.length} rows to ${outName}`);
  };

  return (
    <div className="dv-sql-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 220 }}>
          <div className="dv-sql-query-box">
            <input
              type="text"
              className="dv-sql-query-input"
              aria-label="Read-only SQL query"
              value={sqlInput}
              onChange={(e) => setSqlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  runSql(sqlInput);
                }
              }}
              placeholder="SELECT * FROM table LIMIT 5000;"
            />
            <button
              type="button"
              className="dv-btn dv-btn--primary"
              onClick={() => runSql(sqlInput)}
            >
              <Play size={12} />
              <span>Run</span>
            </button>
          </div>

          <div className="dv-search-box" style={{ maxWidth: 220 }}>
            <span className="dv-search-icon" aria-hidden="true">
              <Search size={13} />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              className="dv-search-input"
              placeholder="Filter rows…"
              aria-label="Filter query rows"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && filterQuery) {
                  e.stopPropagation();
                  setFilterQuery('');
                }
              }}
            />
            {!filterQuery && <kbd className="dv-search-kbd">/</kbd>}
            {filterQuery && (
              <span className="dv-search-meta">
                <span>{filteredRows.length}</span>
                <button
                  type="button"
                  className="dv-search-clear"
                  aria-label="Clear filter"
                  onClick={() => setFilterQuery('')}
                >
                  <X size={12} />
                </button>
              </span>
            )}
          </div>

          {activeSchema && (
            <button
              type="button"
              className={`dv-btn ${showSchema ? 'is-active' : ''}`}
              onClick={() => setShowSchema((v) => !v)}
            >
              <Code2 size={13} />
              <span>DDL</span>
            </button>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {tables.length} tables · {formatNumber(filteredRows.length)} rows · {formatBytes(tab.size)}
          </span>
          <button
            type="button"
            className="dv-btn"
            disabled={grid.columns.length === 0}
            onClick={handleExportCsv}
          >
            <Download size={13} />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      {showSchema && activeSchema && (
        <pre className="dv-sql-schema">{activeSchema}</pre>
      )}

      <div className="dv-sql-layout">
        <aside className="dv-sql-sidebar" aria-label="Database tables">
          <div className="dv-toc-title">Tables &amp; Views</div>
          {tables.length === 0 ? (
            <div style={{ padding: '6px 8px', fontSize: 12, color: 'var(--text-muted)' }}>
              No tables
            </div>
          ) : (
            <ul className="dv-toc-list">
              {tables.map((t) => (
                <li key={t.name}>
                  <button
                    type="button"
                    className={`dv-toc-link dv-sql-table-btn ${activeTable === t.name ? 'is-active' : ''}`}
                    onClick={() => selectTable(t.name)}
                    title={t.name}
                  >
                    <Table2 size={12} />
                    <span className="dv-sql-table-name">{t.name}</span>
                    <span className="dv-sql-table-cnt">{formatNumber(t.rowCount)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <div className="dv-sql-grid-wrap">
          {loading ? (
            <div className="dv-state-box">
              <div className="dv-spinner" />
              <span>Initializing SQLite engine…</span>
            </div>
          ) : grid.columns.length === 0 ? (
            <div className="dv-state-box">
              <Database size={24} />
              <p>Select a table or run a read-only SQL query.</p>
            </div>
          ) : (
            <div className="dv-csv-scroll" ref={scrollRef}>
              <div
                className="dv-csv-table-inner"
                style={{ width: 56 + grid.columns.length * 160 }}
              >
                <div className="dv-csv-header" role="row">
                  <div className="dv-csv-rownum-head">#</div>
                  {grid.columns.map((col, idx) => (
                    <div key={idx} className="dv-csv-th" style={{ width: 160 }}>
                      <span className="dv-csv-th-label">{col}</span>
                    </div>
                  ))}
                </div>

                <div className="dv-csv-body" style={{ height: rowVirtualizer.getTotalSize() }}>
                  {rowVirtualizer.getVirtualItems().map((vRow) => {
                    const row = filteredRows[vRow.index];
                    if (!row) return null;
                    return (
                      <div
                        key={vRow.key}
                        className={`dv-csv-row ${vRow.index % 2 === 1 ? 'is-alt' : ''}`}
                        style={{
                          height: vRow.size,
                          transform: `translateY(${vRow.start}px)`,
                        }}
                      >
                        <div className="dv-csv-rownum">{vRow.index + 1}</div>
                        {row.map((val, cIdx) => (
                          <div key={cIdx} className="dv-csv-cell" style={{ width: 160 }} title={val}>
                            <span className="dv-csv-cell-text">
                              {val ? (
                                filterQuery.trim() ? (
                                  highlightMatches(val, filterQuery.trim())
                                ) : (
                                  val
                                )
                              ) : (
                                <span className="dv-csv-empty-cell">NULL</span>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
