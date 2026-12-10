import '../styles/viewer-chrome.css';
import '../styles/binary.css';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  Binary,
  Copy,
  Download,
  FileSearch,
  Info,
  Search,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import { getTabArrayBuffer, getTabBlob, type OpenFileTab, type ViewerProps } from '../types';
import {
  computeByteStats,
  computeCrc32,
  computeSha256,
  detectBinarySignature,
  extractPrintableStrings,
  searchBinaryPattern,
  type ByteStats,
} from '../utils/binaryInspector';
import { copyToClipboard, downloadBlob } from '../utils/clipboard';
import { FORMAT_META } from '../utils/fileDetect';
import { formatBytes, formatNumber } from '../utils/formatBytes';

type BinaryTabMode = 'hex' | 'strings' | 'overview';
type SearchMode = 'ascii' | 'hex';

const PAGE_SIZE = 65536;
const MAX_CACHED_PAGES = 24;
const SAMPLE_SCAN_LIMIT = 16 * 1024 * 1024;
const STRINGS_SCAN_LIMIT = 8 * 1024 * 1024;
const AUTO_HASH_LIMIT = 32 * 1024 * 1024;

function getTotalSize(tab: OpenFileTab): number {
  if (tab.blob) return tab.blob.size;
  if (tab.buffer.byteLength > 0) return tab.buffer.byteLength;
  return tab.size;
}

async function readTabRange(
  tab: OpenFileTab,
  offset: number,
  length: number
): Promise<Uint8Array> {
  const total = getTotalSize(tab);
  if (offset < 0 || offset >= total || length <= 0) {
    return new Uint8Array(0);
  }
  const end = Math.min(total, offset + length);
  if (tab.blob) {
    const ab = await tab.blob.slice(offset, end).arrayBuffer();
    return new Uint8Array(ab);
  }
  if (tab.buffer.byteLength > 0) {
    return new Uint8Array(tab.buffer, offset, Math.max(0, Math.min(tab.buffer.byteLength - offset, end - offset)));
  }
  return new Uint8Array(0);
}

function formatOffsetHex(offset: number): string {
  return offset.toString(16).toUpperCase().padStart(8, '0');
}

function classifyEntropy(e: number): string {
  if (e < 2.0) return 'Sparse / uniform';
  if (e < 5.2) return 'Structured / text or code';
  if (e < 7.2) return 'Dense executable / binary data';
  return 'High entropy (compressed or encrypted)';
}

export default function BinaryViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const [mode, setMode] = useState<BinaryTabMode>('hex');
  const [bytesPerRow, setBytesPerRow] = useState<8 | 16 | 32>(16);
  const [gotoInput, setGotoInput] = useState('');
  const [selectedOffset, setSelectedOffset] = useState<number>(0);
  const [littleEndian, setLittleEndian] = useState(true);

  const [searchMode, setSearchMode] = useState<SearchMode>('ascii');
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<number[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [searching, setSearching] = useState(false);

  const [minStrLen, setMinStrLen] = useState<4 | 6 | 8>(4);
  const [strFilter, setStrFilter] = useState('');

  const [headBytes, setHeadBytes] = useState<Uint8Array>(() => new Uint8Array(0));
  const [scanBytes, setScanBytes] = useState<Uint8Array>(() => new Uint8Array(0));
  const [pageRevision, setPageRevision] = useState(0);
  const [inspectorBytes, setInspectorBytes] = useState<Uint8Array>(() => new Uint8Array(0));

  const [hashes, setHashes] = useState<{ crc32: string; sha256: string } | null>(null);
  const [hashing, setHashing] = useState(false);

  const totalSize = getTotalSize(tab);
  const pageCacheRef = useRef<Map<number, Uint8Array>>(new Map());
  const inFlightPagesRef = useRef<Set<number>>(new Set());
  const hexScrollRef = useRef<HTMLDivElement>(null);
  const strScrollRef = useRef<HTMLDivElement>(null);

  // Clear page cache and reset state on tab change
  useEffect(() => {
    pageCacheRef.current.clear();
    inFlightPagesRef.current.clear();
    setSelectedOffset(0);
    setGotoInput('');
    setQuery('');
    setMatches([]);
    setActiveMatchIdx(0);
    setStrFilter('');
    setHashes(null);
    setPageRevision(0);

    let cancelled = false;
    const headLen = Math.min(totalSize, PAGE_SIZE);
    void readTabRange(tab, 0, headLen).then((bytes) => {
      if (cancelled) return;
      pageCacheRef.current.set(0, bytes);
      setHeadBytes(bytes);
      setPageRevision((r) => r + 1);
    });

    const scanLen = Math.min(totalSize, SAMPLE_SCAN_LIMIT);
    if (scanLen <= PAGE_SIZE && headLen === scanLen) {
      void readTabRange(tab, 0, scanLen).then((bytes) => {
        if (!cancelled) setScanBytes(bytes);
      });
    } else {
      void readTabRange(tab, 0, scanLen).then((bytes) => {
        if (!cancelled) setScanBytes(bytes);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [tab.id, tab.buffer, tab.blob, totalSize]);

  // Auto-compute checksums for moderate files
  useEffect(() => {
    if (totalSize === 0 || totalSize > AUTO_HASH_LIMIT) {
      setHashes(null);
      return;
    }
    let cancelled = false;
    setHashing(true);
    void (async () => {
      try {
        const ab = await getTabArrayBuffer(tab);
        const all = new Uint8Array(ab);
        const crc32 = computeCrc32(all);
        const sha256 = await computeSha256(all);
        if (!cancelled) {
          setHashes({ crc32, sha256 });
        }
      } catch {
        // Ignore hash failures
      } finally {
        if (!cancelled) setHashing(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, totalSize]);

  const computeHashesNow = useCallback(async () => {
    if (hashing) return;
    setHashing(true);
    try {
      const ab = await getTabArrayBuffer(tab);
      const all = new Uint8Array(ab);
      const crc32 = computeCrc32(all);
      const sha256 = await computeSha256(all);
      setHashes({ crc32, sha256 });
    } catch {
      onNotify('Failed to compute hashes', 'warn');
    } finally {
      setHashing(false);
    }
  }, [hashing, tab, onNotify]);

  const signature = useMemo(
    () => detectBinarySignature(headBytes, tab.name),
    [headBytes, tab.name]
  );

  const byteStats = useMemo<ByteStats | null>(() => {
    const src = scanBytes.length > 0 ? scanBytes : headBytes;
    if (src.length === 0) return null;
    return computeByteStats(src);
  }, [scanBytes, headBytes]);

  const extractedStrings = useMemo(() => {
    const src = scanBytes.length > 0 ? scanBytes : headBytes;
    if (src.length === 0) return [];
    const slice = src.length > STRINGS_SCAN_LIMIT ? src.subarray(0, STRINGS_SCAN_LIMIT) : src;
    return extractPrintableStrings(slice, minStrLen, 5000);
  }, [scanBytes, headBytes, minStrLen]);

  const filteredStrings = useMemo(() => {
    const q = strFilter.trim().toLowerCase();
    if (!q) return extractedStrings;
    return extractedStrings.filter((s) => s.text.toLowerCase().includes(q));
  }, [extractedStrings, strFilter]);

  // Load 8 bytes for Data Inspector at selectedOffset
  useEffect(() => {
    let cancelled = false;
    if (totalSize === 0) {
      setInspectorBytes(new Uint8Array(0));
      return;
    }
    void readTabRange(tab, selectedOffset, 8).then((bytes) => {
      if (!cancelled) setInspectorBytes(bytes);
    });
    return () => {
      cancelled = true;
    };
  }, [tab, selectedOffset, totalSize]);

  // Pattern search over scanBytes (up to 16 MB)
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setMatches([]);
      setActiveMatchIdx(0);
      setSearching(false);
      return;
    }

    setSearching(true);
    const timer = window.setTimeout(() => {
      const src = scanBytes.length > 0 ? scanBytes : headBytes;
      const found = searchBinaryPattern(src, trimmed, searchMode, 1000);
      setMatches(found);
      setActiveMatchIdx(0);
      setSearching(false);
    }, 80);

    return () => window.clearTimeout(timer);
  }, [query, searchMode, scanBytes, headBytes]);

  const matchSet = useMemo(() => {
    const set = new Set<number>();
    const byteLen =
      searchMode === 'hex'
        ? Math.max(1, Math.floor(query.replace(/0x/gi, '').replace(/[\s,:-]+/g, '').length / 2))
        : Math.max(1, query.trim().length);
    for (const start of matches) {
      for (let i = 0; i < byteLen; i += 1) {
        set.add(start + i);
      }
    }
    return set;
  }, [matches, query, searchMode]);

  const activeMatchOffset = matches.length > 0 ? matches[activeMatchIdx] : -1;

  const rowCount = Math.max(1, Math.ceil(totalSize / bytesPerRow));

  const hexVirtualizer = useVirtualizer({
    count: mode === 'hex' ? rowCount : 0,
    getScrollElement: () => hexScrollRef.current,
    estimateSize: () => 24,
    overscan: 16,
  });

  const strVirtualizer = useVirtualizer({
    count: mode === 'strings' ? filteredStrings.length : 0,
    getScrollElement: () => strScrollRef.current,
    estimateSize: () => 30,
    overscan: 12,
  });

  // Ensure all 64 KB pages intersecting the currently virtualized rows are loaded
  const virtualRows = hexVirtualizer.getVirtualItems();
  useEffect(() => {
    if (mode !== 'hex' || totalSize === 0 || virtualRows.length === 0) return;
    const firstRow = virtualRows[0]?.index ?? 0;
    const lastRow = virtualRows[virtualRows.length - 1]?.index ?? firstRow;
    const startPage = Math.floor((firstRow * bytesPerRow) / PAGE_SIZE);
    const endPage = Math.floor((Math.min(totalSize - 1, (lastRow + 1) * bytesPerRow - 1)) / PAGE_SIZE);

    let cancelled = false;
    for (let p = startPage; p <= endPage; p += 1) {
      if (pageCacheRef.current.has(p) || inFlightPagesRef.current.has(p)) continue;
      inFlightPagesRef.current.add(p);
      void readTabRange(tab, p * PAGE_SIZE, PAGE_SIZE).then((chunk) => {
        inFlightPagesRef.current.delete(p);
        if (cancelled) return;
        const cache = pageCacheRef.current;
        if (cache.has(p)) cache.delete(p);
        cache.set(p, chunk);
        while (cache.size > MAX_CACHED_PAGES) {
          const oldest = cache.keys().next().value;
          if (oldest === undefined) break;
          cache.delete(oldest);
        }
        setPageRevision((r) => r + 1);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [mode, totalSize, bytesPerRow, virtualRows, tab]);

  const jumpToOffset = useCallback(
    (offset: number) => {
      if (totalSize === 0) return;
      const clamped = Math.max(0, Math.min(totalSize - 1, offset));
      setSelectedOffset(clamped);
      setMode('hex');
      const row = Math.floor(clamped / bytesPerRow);
      window.setTimeout(() => {
        hexVirtualizer.scrollToIndex(row, { align: 'center' });
      }, 0);
    },
    [totalSize, bytesPerRow, hexVirtualizer]
  );

  // Scroll to active search hit when activeMatchIdx changes
  useEffect(() => {
    if (mode !== 'hex' || activeMatchOffset < 0) return;
    const row = Math.floor(activeMatchOffset / bytesPerRow);
    hexVirtualizer.scrollToIndex(row, { align: 'center' });
  }, [mode, activeMatchOffset, bytesPerRow, hexVirtualizer]);

  const stepMatch = (delta: 1 | -1) => {
    if (matches.length === 0) return;
    setActiveMatchIdx((prev) => (prev + delta + matches.length) % matches.length);
  };

  const handleGotoSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = gotoInput.trim();
    if (!raw) return;
    const val = /^0x/i.test(raw)
      ? Number.parseInt(raw.slice(2), 16)
      : Number.parseInt(raw, 10);
    if (!Number.isFinite(val) || val < 0 || val >= totalSize) {
      onNotify(`Offset must be between 0 and 0x${(Math.max(0, totalSize - 1)).toString(16)}`, 'warn');
      return;
    }
    jumpToOffset(val);
  };

  const getByteAt = useCallback(
    (offset: number): number | null => {
      if (offset < 0 || offset >= totalSize) return null;
      const pageIdx = Math.floor(offset / PAGE_SIZE);
      const page = pageCacheRef.current.get(pageIdx);
      if (page) {
        const inner = offset % PAGE_SIZE;
        return inner < page.length ? page[inner] : null;
      }
      if (tab.buffer.byteLength > offset) {
        return new Uint8Array(tab.buffer, offset, 1)[0];
      }
      return null;
    },
    [totalSize, tab.buffer, pageRevision]
  );

  const decodedPrimitives = useMemo(() => {
    if (inspectorBytes.length === 0) return null;
    const dv = new DataView(
      inspectorBytes.buffer,
      inspectorBytes.byteOffset,
      inspectorBytes.byteLength
    );
    const u8 = dv.getUint8(0);
    const i8 = dv.getInt8(0);
    return {
      bits: u8.toString(2).padStart(8, '0'),
      u8,
      i8,
      u16: inspectorBytes.length >= 2 ? dv.getUint16(0, littleEndian) : null,
      i16: inspectorBytes.length >= 2 ? dv.getInt16(0, littleEndian) : null,
      u32: inspectorBytes.length >= 4 ? dv.getUint32(0, littleEndian) : null,
      i32: inspectorBytes.length >= 4 ? dv.getInt32(0, littleEndian) : null,
      f32: inspectorBytes.length >= 4 ? dv.getFloat32(0, littleEndian) : null,
      u64: inspectorBytes.length >= 8 ? dv.getBigUint64(0, littleEndian) : null,
    };
  }, [inspectorBytes, littleEndian]);

  const copyText = (text: string, msg: string) => {
    void copyToClipboard(text).then((ok) =>
      onNotify(ok ? msg : 'Failed to copy — check clipboard permissions')
    );
  };

  const histogramSvgBars = useMemo(() => {
    if (!byteStats) return null;
    const bins = 64;
    const grouped = new Array<number>(bins).fill(0);
    let maxVal = 1;
    for (let i = 0; i < 256; i += 1) {
      const b = Math.floor(i / 4);
      grouped[b] += byteStats.histogram[i];
    }
    for (let b = 0; b < bins; b += 1) {
      if (grouped[b] > maxVal) maxVal = grouped[b];
    }
    return grouped.map((val, idx) => ({
      x: (idx / bins) * 100,
      h: Math.max(2, (val / maxVal) * 100),
      w: 100 / bins - 0.35,
    }));
  }, [byteStats]);

  return (
    <div className="dv-bin-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          <div className="dv-segmented" role="tablist" aria-label="Binary view mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'hex'}
              className={`dv-segmented-btn ${mode === 'hex' ? 'is-active' : ''}`}
              onClick={() => setMode('hex')}
            >
              <Binary size={13} />
              <span>Hex</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'strings'}
              className={`dv-segmented-btn ${mode === 'strings' ? 'is-active' : ''}`}
              onClick={() => setMode('strings')}
            >
              <FileSearch size={13} />
              <span>Strings ({formatNumber(extractedStrings.length)})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'overview'}
              className={`dv-segmented-btn ${mode === 'overview' ? 'is-active' : ''}`}
              onClick={() => setMode('overview')}
            >
              <Info size={13} />
              <span>Overview</span>
            </button>
          </div>

          {mode === 'hex' && (
            <>
              <div className="dv-search-box">
                <span className="dv-search-icon" aria-hidden="true">
                  <Search size={13} />
                </span>
                <input
                  ref={searchInputRef}
                  type="text"
                  className="dv-search-input"
                  placeholder={searchMode === 'hex' ? 'Hex bytes (e.g. 50 4B 03)…' : 'Search ASCII…'}
                  aria-label="Search binary"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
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
                <span className="dv-search-meta">
                  {query && (
                    <>
                      <span>
                        {searching
                          ? '…'
                          : matches.length > 0
                          ? `${activeMatchIdx + 1}/${formatNumber(matches.length)}`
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

              <button
                type="button"
                className="dv-btn"
                title="Toggle ASCII or Hex byte pattern search"
                onClick={() => setSearchMode((m) => (m === 'ascii' ? 'hex' : 'ascii'))}
              >
                <span>{searchMode === 'hex' ? 'Hex' : 'ASCII'}</span>
              </button>

              {matches.length > 0 && (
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

              <form onSubmit={handleGotoSubmit} style={{ display: 'inline-flex', gap: 4 }}>
                <input
                  type="text"
                  className="dv-code-goto-input"
                  placeholder="0x0…"
                  aria-label="Go to offset"
                  value={gotoInput}
                  onChange={(e) => setGotoInput(e.target.value)}
                />
              </form>

              <select
                className="dv-select"
                aria-label="Bytes per row"
                value={bytesPerRow}
                onChange={(e) => setBytesPerRow(Number(e.target.value) as 8 | 16 | 32)}
              >
                <option value={8}>8 bytes/row</option>
                <option value={16}>16 bytes/row</option>
                <option value={32}>32 bytes/row</option>
              </select>
            </>
          )}

          {mode === 'strings' && (
            <>
              <div className="dv-search-box">
                <span className="dv-search-icon" aria-hidden="true">
                  <Search size={13} />
                </span>
                <input
                  type="text"
                  className="dv-search-input"
                  placeholder="Filter extracted strings…"
                  aria-label="Filter strings"
                  value={strFilter}
                  onChange={(e) => setStrFilter(e.target.value)}
                />
                {strFilter && (
                  <button
                    type="button"
                    className="dv-search-clear"
                    aria-label="Clear filter"
                    onClick={() => setStrFilter('')}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <select
                className="dv-select"
                aria-label="Minimum string length"
                value={minStrLen}
                onChange={(e) => setMinStrLen(Number(e.target.value) as 4 | 6 | 8)}
              >
                <option value={4}>Min length 4</option>
                <option value={6}>Min length 6</option>
                <option value={8}>Min length 8</option>
              </select>

              <button
                type="button"
                className="dv-btn"
                disabled={filteredStrings.length === 0}
                onClick={() =>
                  copyText(
                    filteredStrings.map((s) => `0x${formatOffsetHex(s.offset)}  ${s.text}`).join('\n'),
                    `Copied ${filteredStrings.length} strings`
                  )
                }
              >
                <Copy size={13} />
                <span>Copy all</span>
              </button>
            </>
          )}
        </div>

        <div className="dv-toolbar-group">
          {signature && (
            <span className="dv-stat-pill" title={signature.description}>
              {signature.formatName}
            </span>
          )}
          <span className="dv-stat-pill">{formatBytes(totalSize)}</span>

          {signature?.suggestedKind && signature.suggestedKind !== 'binary' && (
            <button
              type="button"
              className="dv-btn dv-btn--primary"
              onClick={() => onChangeKind(tab.id, signature.suggestedKind!)}
            >
              <Sparkles size={13} />
              <span>Open as {FORMAT_META[signature.suggestedKind].shortLabel}</span>
            </button>
          )}

          <button
            type="button"
            className="dv-btn"
            onClick={() => {
              downloadBlob(getTabBlob(tab, 'application/octet-stream'), tab.name, 'application/octet-stream');
              onNotify(`Downloaded ${tab.name}`);
            }}
          >
            <Download size={13} />
            <span>Download</span>
          </button>

          <span className="dv-divider-v" aria-hidden="true" />
          <FormatEncodingControls
            kind={tab.kind}
            encoding={tab.encoding}
            detectedEncoding={tab.detectedEncoding}
            showEncoding={false}
            onChangeKind={(k) => onChangeKind(tab.id, k)}
            onChangeEncoding={(enc) => onChangeEncoding(tab.id, enc)}
          />
        </div>
      </div>

      {signature?.isExecutable && (
        <div className="dv-bin-exec-banner">
          <ShieldAlert size={14} />
          <span>Read-only binary inspection — executables are never run in your browser.</span>
        </div>
      )}

      <div className="dv-bin-main">
        {totalSize === 0 ? (
          <div className="dv-state-box">
            <p>This file is 0 bytes (empty).</p>
          </div>
        ) : mode === 'hex' ? (
          <div className="dv-bin-hex-scroll" ref={hexScrollRef}>
            <div className="dv-bin-hex-inner" style={{ height: hexVirtualizer.getTotalSize() }}>
              {virtualRows.map((vRow) => {
                const rowStart = vRow.index * bytesPerRow;
                return (
                  <div
                    key={vRow.key}
                    className="dv-bin-hex-row"
                    style={{ transform: `translateY(${vRow.start}px)` }}
                  >
                    <span className="dv-bin-offset">{formatOffsetHex(rowStart)}</span>
                    <span className="dv-bin-bytes">
                      {Array.from({ length: bytesPerRow }, (_, i) => {
                        const off = rowStart + i;
                        const gapClass = i === 7 && bytesPerRow > 8 ? 'is-gap' : '';
                        if (off >= totalSize) {
                          return (
                            <span key={i} className={`dv-bin-byte is-pad ${gapClass}`}>
                              00
                            </span>
                          );
                        }
                        const val = getByteAt(off);
                        const isSelected = off === selectedOffset;
                        const isMatch = matchSet.has(off);
                        const isPrintable = val !== null && val >= 0x20 && val <= 0x7e;
                        const isNull = val === 0;
                        return (
                          <span
                            key={i}
                            className={`dv-bin-byte ${gapClass} ${isNull ? 'is-null' : ''} ${
                              isPrintable ? 'is-ascii' : ''
                            } ${isMatch ? 'is-match' : ''} ${isSelected ? 'is-selected' : ''}`}
                            onClick={() => setSelectedOffset(off)}
                          >
                            {val === null ? '..' : val.toString(16).toUpperCase().padStart(2, '0')}
                          </span>
                        );
                      })}
                    </span>
                    <span className="dv-bin-ascii-col">
                      {Array.from({ length: bytesPerRow }, (_, i) => {
                        const off = rowStart + i;
                        if (off >= totalSize) return null;
                        const val = getByteAt(off);
                        const isPrintable = val !== null && val >= 0x20 && val <= 0x7e;
                        const isSelected = off === selectedOffset;
                        const isMatch = matchSet.has(off);
                        return (
                          <span
                            key={i}
                            className={`dv-bin-ascii-ch ${!isPrintable ? 'is-dot' : ''} ${
                              isMatch ? 'is-match' : ''
                            } ${isSelected ? 'is-selected' : ''}`}
                            onClick={() => setSelectedOffset(off)}
                          >
                            {isPrintable && val !== null ? String.fromCharCode(val) : '.'}
                          </span>
                        );
                      })}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : mode === 'strings' ? (
          filteredStrings.length === 0 ? (
            <div className="dv-state-box">
              <p>No printable ASCII strings matched in first {formatBytes(Math.min(totalSize, STRINGS_SCAN_LIMIT))}.</p>
            </div>
          ) : (
            <div className="dv-bin-strings-list" ref={strScrollRef}>
              <div style={{ position: 'relative', height: strVirtualizer.getTotalSize() }}>
                {strVirtualizer.getVirtualItems().map((vRow) => {
                  const item = filteredStrings[vRow.index];
                  return (
                    <div
                      key={vRow.key}
                      className="dv-bin-string-row"
                      style={{ transform: `translateY(${vRow.start}px)` }}
                    >
                      <button
                        type="button"
                        className="dv-bin-string-off"
                        title="Jump to offset in Hex view"
                        onClick={() => jumpToOffset(item.offset)}
                      >
                        0x{formatOffsetHex(item.offset)}
                      </button>
                      <span className="dv-bin-string-text" title={item.text}>
                        {item.text}
                      </span>
                      <button
                        type="button"
                        className="dv-json-mini-btn"
                        onClick={() => copyText(item.text, 'Copied string')}
                      >
                        <Copy size={10} /> Copy
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )
        ) : (
          <div className="dv-bin-overview">
            <section className="dv-bin-card">
              <h3 className="dv-bin-card-title">
                <span>Magic Signature Identification</span>
                {signature && <span className="dv-stat-pill">{signature.category}</span>}
              </h3>
              <div className="dv-bin-kv-grid">
                <div className="dv-bin-kv">
                  <span className="dv-bin-kv-k">Detected Type</span>
                  <span className="dv-bin-kv-v">
                    {signature ? signature.formatName : 'Unrecognized binary / raw data'}
                  </span>
                </div>
                <div className="dv-bin-kv">
                  <span className="dv-bin-kv-k">MIME Type</span>
                  <span className="dv-bin-kv-v">{signature?.mime ?? 'application/octet-stream'}</span>
                </div>
                <div className="dv-bin-kv">
                  <span className="dv-bin-kv-k">Magic Match</span>
                  <span className="dv-bin-kv-v">
                    {signature
                      ? `0x${signature.matchedOffset.toString(16).toUpperCase()} (${signature.matchedHex})`
                      : 'None'}
                  </span>
                </div>
                <div className="dv-bin-kv">
                  <span className="dv-bin-kv-k">First 16 Bytes</span>
                  <span className="dv-bin-kv-v">
                    {Array.from(headBytes.subarray(0, 16))
                      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
                      .join(' ')}
                  </span>
                </div>
              </div>
              {signature?.description && (
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  {signature.description}
                </div>
              )}
            </section>

            {byteStats && (
              <section className="dv-bin-card">
                <h3 className="dv-bin-card-title">
                  <span>Entropy &amp; Byte Distribution</span>
                  <span className="dv-stat-pill">
                    Sample: {formatBytes(byteStats.sampleSize)}
                  </span>
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                    <span>
                      Shannon Entropy: <strong>{byteStats.entropy.toFixed(3)}</strong> / 8.000 bits/byte
                    </span>
                    <span style={{ color: 'var(--text-secondary)' }}>
                      {classifyEntropy(byteStats.entropy)}
                    </span>
                  </div>
                  <div className="dv-bin-entropy-track">
                    <div
                      className="dv-bin-entropy-fill"
                      style={{ width: `${Math.min(100, (byteStats.entropy / 8) * 100)}%` }}
                    />
                  </div>
                </div>

                <div className="dv-bin-kv-grid">
                  <div className="dv-bin-kv">
                    <span className="dv-bin-kv-k">Exact Size</span>
                    <span className="dv-bin-kv-v">
                      {formatNumber(totalSize)} bytes ({formatBytes(totalSize)})
                    </span>
                  </div>
                  <div className="dv-bin-kv">
                    <span className="dv-bin-kv-k">Printable ASCII</span>
                    <span className="dv-bin-kv-v">
                      {((byteStats.printableCount / Math.max(1, byteStats.sampleSize)) * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="dv-bin-kv">
                    <span className="dv-bin-kv-k">Null Bytes (0x00)</span>
                    <span className="dv-bin-kv-v">
                      {((byteStats.nullCount / Math.max(1, byteStats.sampleSize)) * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="dv-bin-kv">
                    <span className="dv-bin-kv-k">Valid UTF-8 Sample</span>
                    <span className="dv-bin-kv-v">{byteStats.isValidUtf8 ? 'Yes' : 'No'}</span>
                  </div>
                </div>

                {histogramSvgBars && (
                  <svg className="dv-bin-hist-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Byte frequency histogram">
                    {histogramSvgBars.map((bar, idx) => (
                      <rect
                        key={idx}
                        x={bar.x}
                        y={100 - bar.h}
                        width={bar.w}
                        height={bar.h}
                        fill="var(--accent)"
                        opacity={0.78}
                      />
                    ))}
                  </svg>
                )}
              </section>
            )}

            <section className="dv-bin-card">
              <h3 className="dv-bin-card-title">
                <span>Checksums</span>
                {!hashes && (
                  <button
                    type="button"
                    className="dv-btn"
                    disabled={hashing}
                    onClick={() => void computeHashesNow()}
                  >
                    {hashing ? 'Computing…' : 'Compute SHA-256 & CRC32'}
                  </button>
                )}
              </h3>
              {hashes ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="dv-bin-hash-row">
                    <span style={{ color: 'var(--text-muted)', minWidth: 64 }}>CRC32</span>
                    <span className="dv-bin-hash-val">{hashes.crc32}</span>
                    <button
                      type="button"
                      className="dv-json-mini-btn"
                      onClick={() => copyText(hashes.crc32, 'Copied CRC32')}
                    >
                      <Copy size={10} /> Copy
                    </button>
                  </div>
                  <div className="dv-bin-hash-row">
                    <span style={{ color: 'var(--text-muted)', minWidth: 64 }}>SHA-256</span>
                    <span className="dv-bin-hash-val">{hashes.sha256}</span>
                    <button
                      type="button"
                      className="dv-json-mini-btn"
                      onClick={() => copyText(hashes.sha256, 'Copied SHA-256')}
                    >
                      <Copy size={10} /> Copy
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  {hashing
                    ? 'Calculating hashes…'
                    : 'Click "Compute SHA-256 & CRC32" to digest this large payload locally.'}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {mode === 'hex' && totalSize > 0 && (
        <footer className="dv-bin-inspector-bar">
          <div className="dv-bin-inspector-items">
            <span className="dv-bin-inspector-cell">
              Offset: <strong>0x{formatOffsetHex(selectedOffset)}</strong> ({formatNumber(selectedOffset)})
            </span>
            {decodedPrimitives && (
              <>
                <span className="dv-bin-inspector-cell">
                  Bits: <strong>{decodedPrimitives.bits}</strong>
                </span>
                <span className="dv-bin-inspector-cell">
                  u8/i8: <strong>{decodedPrimitives.u8}</strong> / <strong>{decodedPrimitives.i8}</strong>
                </span>
                <span className="dv-bin-inspector-cell">
                  u16/i16:{' '}
                  <strong>{decodedPrimitives.u16 !== null ? decodedPrimitives.u16 : '—'}</strong> /{' '}
                  <strong>{decodedPrimitives.i16 !== null ? decodedPrimitives.i16 : '—'}</strong>
                </span>
                <span className="dv-bin-inspector-cell">
                  u32/i32:{' '}
                  <strong>{decodedPrimitives.u32 !== null ? decodedPrimitives.u32 : '—'}</strong> /{' '}
                  <strong>{decodedPrimitives.i32 !== null ? decodedPrimitives.i32 : '—'}</strong>
                </span>
                <span className="dv-bin-inspector-cell">
                  f32:{' '}
                  <strong>
                    {decodedPrimitives.f32 !== null
                      ? Number.isFinite(decodedPrimitives.f32)
                        ? decodedPrimitives.f32.toPrecision(6)
                        : String(decodedPrimitives.f32)
                      : '—'}
                  </strong>
                </span>
                <span className="dv-bin-inspector-cell">
                  u64:{' '}
                  <strong>{decodedPrimitives.u64 !== null ? decodedPrimitives.u64.toString() : '—'}</strong>
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            className="dv-json-mini-btn"
            onClick={() => setLittleEndian((v) => !v)}
            title="Toggle Little-Endian / Big-Endian data interpretation"
          >
            {littleEndian ? 'Little-Endian (LE)' : 'Big-Endian (BE)'}
          </button>
        </footer>
      )}
    </div>
  );
}
