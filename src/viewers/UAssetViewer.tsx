import '../styles/viewer-chrome.css';
import '../styles/media.css';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AlertTriangle,
  Box,
  Copy,
  Download,
  FileCode2,
  Image as ImageIcon,
  Layers,
  Link2,
  Search,
  Tag,
  X,
} from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import type { ViewerProps } from '../types';
import { getTabArrayBuffer, getTabBlob } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';
import {
  parseUAssetBuffer,
  type ParsedUAsset,
  type UAssetThumbnail,
} from '../utils/uassetParser';

type UAssetTab = 'overview' | 'exports' | 'imports' | 'names' | 'registry';

const uassetCache = new WeakMap<ArrayBuffer, ParsedUAsset>();

function buildThumbnailUrl(thumb: UAssetThumbnail): { url: string; revoke: boolean } | null {
  if (thumb.kind === 'encoded' && thumb.bytes && thumb.mime) {
    const ab = thumb.bytes.buffer.slice(
      thumb.bytes.byteOffset,
      thumb.bytes.byteOffset + thumb.bytes.byteLength
    ) as ArrayBuffer;
    return {
      url: URL.createObjectURL(new Blob([ab], { type: thumb.mime })),
      revoke: true,
    };
  }
  if (thumb.kind === 'rgba' && thumb.rgba && thumb.width > 0 && thumb.height > 0) {
    const canvas = document.createElement('canvas');
    canvas.width = thumb.width;
    canvas.height = thumb.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const imgData = ctx.createImageData(thumb.width, thumb.height);
    imgData.data.set(thumb.rgba);
    ctx.putImageData(imgData, 0, 0);
    return { url: canvas.toDataURL('image/png'), revoke: false };
  }
  return null;
}

function shortEngineBadge(parsed: ParsedUAsset): string {
  const s = parsed.summary;
  const engMatch = s.engineVersion.match(/^(\d+\.\d+(?:\.\d+)?)/);
  const ver = engMatch
    ? `UE ${engMatch[1]}`
    : s.fileVersionUE5 > 0
    ? `UE5 (v${s.fileVersionUE5})`
    : `UE4 (v${s.fileVersionUE4})`;
  const mode = s.isCooked ? 'Cooked' : 'Editor';
  return `${ver} · ${mode}`;
}

export default function UAssetViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
}: ViewerProps) {
  const [parsed, setParsed] = useState<ParsedUAsset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<UAssetTab>('overview');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [thumbUrls, setThumbUrls] = useState<Array<{ thumb: UAssetThumbnail; url: string }>>([]);

  const listScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActiveTab('overview');
    setQuery('');

    (async () => {
      const buf = await getTabArrayBuffer(tab);
      if (cancelled) return;
      let res = uassetCache.get(buf);
      if (!res) {
        res = parseUAssetBuffer(buf);
        uassetCache.set(buf, res);
      }
      if (!cancelled) {
        setParsed(res);
        setLoading(false);
      }
    })().catch((err) => {
      if (cancelled) return;
      setParsed(null);
      setError(err instanceof Error ? err.message : 'Failed to parse Unreal Engine asset');
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [tab]);

  // Materialize thumbnail preview URLs with leak-free cleanup
  useEffect(() => {
    if (!parsed || parsed.thumbnails.length === 0) {
      setThumbUrls([]);
      return;
    }
    const created: Array<{ thumb: UAssetThumbnail; url: string; revoke: boolean }> = [];
    for (const thumb of parsed.thumbnails) {
      const built = buildThumbnailUrl(thumb);
      if (built) created.push({ thumb, url: built.url, revoke: built.revoke });
    }
    setThumbUrls(created.map(({ thumb, url }) => ({ thumb, url })));

    return () => {
      for (const item of created) {
        if (item.revoke) URL.revokeObjectURL(item.url);
      }
    };
  }, [parsed]);

  const q = deferredQuery.trim().toLowerCase();

  const filteredExports = useMemo(() => {
    if (!parsed) return [];
    if (!q) return parsed.exports;
    return parsed.exports.filter(
      (e) =>
        e.objectName.toLowerCase().includes(q) ||
        e.className.toLowerCase().includes(q) ||
        e.outerPath.toLowerCase().includes(q) ||
        e.superName.toLowerCase().includes(q)
    );
  }, [parsed, q]);

  const filteredImports = useMemo(() => {
    if (!parsed) return [];
    if (!q) return parsed.imports;
    return parsed.imports.filter(
      (imp) =>
        imp.objectName.toLowerCase().includes(q) ||
        imp.className.toLowerCase().includes(q) ||
        imp.outerPath.toLowerCase().includes(q) ||
        imp.packageName.toLowerCase().includes(q) ||
        imp.classPackage.toLowerCase().includes(q)
    );
  }, [parsed, q]);

  const filteredNames = useMemo(() => {
    if (!parsed) return [];
    if (!q) {
      return parsed.names.map((name, idx) => ({ idx, name }));
    }
    const out: Array<{ idx: number; name: string }> = [];
    for (let i = 0; i < parsed.names.length; i += 1) {
      if (parsed.names[i].toLowerCase().includes(q)) {
        out.push({ idx: i, name: parsed.names[i] });
      }
    }
    return out;
  }, [parsed, q]);

  const filteredRegistry = useMemo(() => {
    if (!parsed) return [];
    if (!q) return parsed.assetRegistry;
    return parsed.assetRegistry
      .map((rec) => {
        const recMatches =
          rec.path.toLowerCase().includes(q) || rec.className.toLowerCase().includes(q);
        const matchingTags = recMatches
          ? rec.tags
          : rec.tags.filter(
              (t) => t.key.toLowerCase().includes(q) || t.value.toLowerCase().includes(q)
            );
        if (!recMatches && matchingTags.length === 0) return null;
        return { ...rec, tags: matchingTags };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);
  }, [parsed, q]);

  const activeListCount =
    activeTab === 'exports'
      ? filteredExports.length
      : activeTab === 'imports'
      ? filteredImports.length
      : activeTab === 'names'
      ? filteredNames.length
      : 0;

  const rowVirtualizer = useVirtualizer({
    count: activeListCount,
    getScrollElement: () => listScrollRef.current,
    estimateSize: () => 34,
    overscan: 16,
  });

  useEffect(() => {
    if (listScrollRef.current) {
      listScrollRef.current.scrollTop = 0;
    }
    rowVirtualizer.measure();
  }, [activeTab, q, rowVirtualizer]);

  const buildSummaryJson = (): string => {
    if (!parsed) return '{}';
    return JSON.stringify(
      {
        file: tab.name,
        summary: parsed.summary,
        warnings: parsed.warnings,
        thumbnails: parsed.thumbnails.map((t) => ({
          label: t.label,
          className: t.className,
          objectPath: t.objectPath,
          width: t.width,
          height: t.height,
          format: t.mime ?? 'raw-rgba',
        })),
        assetRegistry: parsed.assetRegistry,
        exports: parsed.exports,
        imports: parsed.imports,
        softPackageRefs: parsed.softPackageRefs,
        names: parsed.names,
      },
      null,
      2
    );
  };

  const handleCopyJson = () => {
    void copyToClipboard(buildSummaryJson()).then((ok) =>
      onNotify(ok ? 'Copied Unreal asset JSON summary' : 'Failed to copy', ok ? 'info' : 'warn')
    );
  };

  const handleDownloadOriginal = () => {
    downloadBlob(getTabBlob(tab, 'application/octet-stream'), tab.name, 'application/octet-stream');
    onNotify(`Downloaded ${tab.name}`);
  };

  const handleSaveThumb = (item: { thumb: UAssetThumbnail; url: string }, idx: number) => {
    const ext = item.thumb.mime === 'image/jpeg' ? 'jpg' : item.thumb.mime === 'image/webp' ? 'webp' : 'png';
    const outName = `${stripExtension(tab.name)}-thumb-${idx + 1}.${ext}`;
    const a = document.createElement('a');
    a.href = item.url;
    a.download = outName;
    a.click();
    onNotify(`Saved ${outName}`);
  };

  return (
    <div className="dv-ue-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 220 }}>
          <div className="dv-segmented" role="tablist" aria-label="Unreal asset inspector views">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'overview'}
              className={`dv-segmented-btn ${activeTab === 'overview' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('overview')}
            >
              <Box size={13} />
              <span>Overview</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'exports'}
              className={`dv-segmented-btn ${activeTab === 'exports' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('exports')}
            >
              <Layers size={13} />
              <span>Exports{parsed ? ` (${formatNumber(parsed.exports.length)})` : ''}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'imports'}
              className={`dv-segmented-btn ${activeTab === 'imports' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('imports')}
            >
              <Link2 size={13} />
              <span>Imports{parsed ? ` (${formatNumber(parsed.imports.length)})` : ''}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'names'}
              className={`dv-segmented-btn ${activeTab === 'names' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('names')}
            >
              <FileCode2 size={13} />
              <span>Names{parsed ? ` (${formatNumber(parsed.names.length)})` : ''}</span>
            </button>
            {parsed && parsed.assetRegistry.length > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'registry'}
                className={`dv-segmented-btn ${activeTab === 'registry' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('registry')}
              >
                <Tag size={13} />
                <span>Registry ({parsed.assetRegistry.length})</span>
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
              placeholder="Filter exports, imports, names…"
              aria-label="Filter Unreal asset entries"
              value={query}
              onChange={(e) => {
                const next = e.target.value;
                setQuery(next);
                if (next.trim() && activeTab === 'overview' && parsed && parsed.exports.length > 0) {
                  setActiveTab('exports');
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
            />
            {!query && <kbd className="dv-search-kbd">/</kbd>}
            {query && (
              <button
                type="button"
                className="dv-search-clear"
                aria-label="Clear filter"
                onClick={() => setQuery('')}
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {parsed ? `${shortEngineBadge(parsed)} · ` : ''}
            {formatBytes(tab.size)}
          </span>
          {parsed && (
            <button
              type="button"
              className="dv-btn"
              onClick={handleCopyJson}
              title="Copy parsed Unreal package metadata as JSON"
            >
              <Copy size={13} />
              <span>JSON</span>
            </button>
          )}
          <button
            type="button"
            className="dv-btn"
            onClick={handleDownloadOriginal}
            title="Download original file"
            aria-label="Download original file"
          >
            <Download size={13} />
          </button>
          <span className="dv-divider-v" aria-hidden="true" />
          <FormatEncodingControls
            kind={tab.kind}
            encoding={tab.encoding}
            detectedEncoding={tab.detectedEncoding}
            onChangeKind={(k) => onChangeKind(tab.id, k)}
            onChangeEncoding={(enc) => onChangeEncoding(tab.id, enc)}
          />
        </div>
      </div>

      {loading && (
        <div className="dv-state-box">
          <div className="dv-spinner" />
          <span>Parsing Unreal Engine package…</span>
        </div>
      )}

      {!loading && error && (
        <div className="dv-state-box">
          <AlertTriangle size={22} style={{ color: '#d97706' }} />
          <p>{error}</p>
        </div>
      )}

      {!loading && !error && parsed && activeTab === 'overview' && (
        <div className="dv-ue-scroll">
          <div className="dv-ue-container">
            {parsed.warnings.map((w, idx) => (
              <div key={idx} className="dv-ue-notice" role="status">
                <AlertTriangle size={15} />
                <span>{w}</span>
              </div>
            ))}

            {thumbUrls.length > 0 && (
              <section className="dv-ue-section">
                <div className="dv-ue-section-head">
                  <ImageIcon size={14} />
                  <h3>Embedded Thumbnails ({thumbUrls.length})</h3>
                </div>
                <div className="dv-ue-thumbs-grid">
                  {thumbUrls.map((item, idx) => (
                    <div key={idx} className="dv-ue-thumb-card">
                      <div className="dv-ue-thumb-stage">
                        <img
                          src={item.url}
                          alt={item.thumb.label}
                          width={item.thumb.width || undefined}
                          height={item.thumb.height || undefined}
                        />
                      </div>
                      <div className="dv-ue-thumb-meta">
                        <div className="dv-ue-thumb-title" title={item.thumb.label}>
                          {item.thumb.objectPath || item.thumb.label}
                        </div>
                        <div className="dv-ue-thumb-sub">
                          <span>
                            {item.thumb.className}
                            {item.thumb.width > 0 && item.thumb.height > 0
                              ? ` · ${item.thumb.width}×${item.thumb.height}`
                              : ''}
                          </span>
                          <button
                            type="button"
                            className="dv-json-mini-btn"
                            onClick={() => handleSaveThumb(item, idx)}
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="dv-ue-section">
              <div className="dv-ue-section-head">
                <Box size={14} />
                <h3>Package Summary</h3>
              </div>
              <div className="dv-ue-stats-row">
                <button
                  type="button"
                  className="dv-ue-stat-card"
                  onClick={() => setActiveTab('exports')}
                >
                  <span className="dv-ue-stat-val">{formatNumber(parsed.exports.length)}</span>
                  <span className="dv-ue-stat-lbl">Exports</span>
                </button>
                <button
                  type="button"
                  className="dv-ue-stat-card"
                  onClick={() => setActiveTab('imports')}
                >
                  <span className="dv-ue-stat-val">{formatNumber(parsed.imports.length)}</span>
                  <span className="dv-ue-stat-lbl">Imports</span>
                </button>
                <button
                  type="button"
                  className="dv-ue-stat-card"
                  onClick={() => setActiveTab('names')}
                >
                  <span className="dv-ue-stat-val">{formatNumber(parsed.names.length)}</span>
                  <span className="dv-ue-stat-lbl">Names (FName)</span>
                </button>
                <div className="dv-ue-stat-card is-static">
                  <span className="dv-ue-stat-val">{thumbUrls.length}</span>
                  <span className="dv-ue-stat-lbl">Thumbnails</span>
                </div>
              </div>

              <dl className="dv-ue-kv-grid">
                <div>
                  <dt>Engine Version</dt>
                  <dd>
                    {parsed.summary.engineVersion ||
                      parsed.summary.inferredProfile ||
                      'Unknown'}
                  </dd>
                </div>
                <div>
                  <dt>Package Mode</dt>
                  <dd>
                    {parsed.summary.isCooked ? 'Cooked (FilterEditorOnly)' : 'Editor (Uncooked)'}
                    {parsed.summary.isMap ? ' · Level Map' : ''}
                  </dd>
                </div>
                <div>
                  <dt>Object Format</dt>
                  <dd>
                    UE4 v{parsed.summary.fileVersionUE4}
                    {parsed.summary.fileVersionUE5 > 0
                      ? ` · UE5 v${parsed.summary.fileVersionUE5}`
                      : ''}
                    {` · Legacy ${parsed.summary.legacyFileVersion}`}
                  </dd>
                </div>
                <div>
                  <dt>Package Folder</dt>
                  <dd>{parsed.summary.folderName || 'None'}</dd>
                </div>
                <div>
                  <dt>Header / File Size</dt>
                  <dd>
                    {formatBytes(parsed.summary.totalHeaderSize)} header ·{' '}
                    {formatBytes(parsed.summary.fileSize)} total
                  </dd>
                </div>
                <div>
                  <dt>Custom Versions</dt>
                  <dd>{parsed.summary.customVersionsCount}</dd>
                </div>
                {(parsed.summary.packageGuid || parsed.summary.savedHash) && (
                  <div className="is-wide">
                    <dt>{parsed.summary.savedHash ? 'Saved Hash (IoHash)' : 'Package GUID'}</dt>
                    <dd>{parsed.summary.savedHash || parsed.summary.packageGuid}</dd>
                  </div>
                )}
                {parsed.summary.packageFlagLabels.length > 0 && (
                  <div className="is-wide">
                    <dt>Package Flags</dt>
                    <dd className="dv-ue-chips">
                      {parsed.summary.packageFlagLabels.map((flg) => (
                        <span key={flg} className="dv-ue-chip">
                          {flg}
                        </span>
                      ))}
                    </dd>
                  </div>
                )}
              </dl>
            </section>

            {parsed.assetRegistry.length > 0 && (
              <section className="dv-ue-section">
                <div className="dv-ue-section-head">
                  <Tag size={14} />
                  <h3>Asset Registry Metadata ({parsed.assetRegistry.length})</h3>
                </div>
                {parsed.assetRegistry.map((rec, rIdx) => (
                  <div key={rIdx} className="dv-ue-reg-card">
                    <div className="dv-ue-reg-head">
                      <strong>{rec.path || `Asset #${rIdx + 1}`}</strong>
                      <span className="dv-ue-chip">{rec.className}</span>
                    </div>
                    {rec.tags.length > 0 && (
                      <div className="dv-ue-reg-tags">
                        {rec.tags.slice(0, 12).map((t, tIdx) => (
                          <div key={tIdx} className="dv-ue-reg-row">
                            <span className="dv-ue-reg-key">{t.key}</span>
                            <span className="dv-ue-reg-val">{t.value}</span>
                          </div>
                        ))}
                        {rec.tags.length > 12 && (
                          <button
                            type="button"
                            className="dv-json-mini-btn"
                            style={{ marginTop: 6 }}
                            onClick={() => setActiveTab('registry')}
                          >
                            View all {rec.tags.length} tags…
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </section>
            )}

            {parsed.softPackageRefs.length > 0 && (
              <section className="dv-ue-section">
                <div className="dv-ue-section-head">
                  <Link2 size={14} />
                  <h3>Soft Package References ({parsed.softPackageRefs.length})</h3>
                </div>
                <div className="dv-ue-chips">
                  {parsed.softPackageRefs.map((ref, idx) => (
                    <span key={idx} className="dv-ue-chip is-mono">
                      {ref}
                    </span>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      )}

      {!loading && !error && parsed && (activeTab === 'exports' || activeTab === 'imports' || activeTab === 'names') && (
        <div className="dv-ue-table-wrap">
          <div className={`dv-ue-table-head is-${activeTab}`}>
            {activeTab === 'exports' && (
              <>
                <span>#</span>
                <span>Object Name</span>
                <span>Class</span>
                <span>Outer / Path</span>
                <span className="is-right">Size</span>
                <span>Flags</span>
              </>
            )}
            {activeTab === 'imports' && (
              <>
                <span>#</span>
                <span>Object Name</span>
                <span>Class</span>
                <span>Outer / Package</span>
                <span>Class Package</span>
              </>
            )}
            {activeTab === 'names' && (
              <>
                <span>#</span>
                <span>FName String</span>
                <span className="is-right">Action</span>
              </>
            )}
          </div>

          <div className="dv-ue-list-scroll" ref={listScrollRef}>
            {activeListCount === 0 ? (
              <div className="dv-state-box">
                <span>No matching entries.</span>
              </div>
            ) : (
              <div style={{ height: rowVirtualizer.getTotalSize(), position: 'relative' }}>
                {rowVirtualizer.getVirtualItems().map((vRow) => {
                  const idx = vRow.index;
                  if (activeTab === 'exports') {
                    const exp = filteredExports[idx];
                    return (
                      <div
                        key={vRow.key}
                        className={`dv-ue-table-row is-exports ${exp.isAsset ? 'is-asset' : ''}`}
                        style={{ transform: `translateY(${vRow.start}px)` }}
                      >
                        <span className="dv-ue-cell-muted">{exp.index}</span>
                        <span className="dv-ue-cell-main" title={exp.objectName}>
                          {q ? highlightMatches(exp.objectName, q) : exp.objectName}
                        </span>
                        <span className="dv-ue-cell-cls" title={exp.className}>
                          {q ? highlightMatches(exp.className, q) : exp.className}
                        </span>
                        <span className="dv-ue-cell-muted" title={exp.outerPath}>
                          {q ? highlightMatches(exp.outerPath || '—', q) : exp.outerPath || '—'}
                        </span>
                        <span className="dv-ue-cell-muted is-right">
                          {formatBytes(exp.serialSize)}
                        </span>
                        <span className="dv-ue-cell-flags">
                          {exp.isAsset && <span className="dv-ue-chip is-accent">Asset</span>}
                          {exp.flagLabels.slice(0, 2).map((fl) => (
                            <span key={fl} className="dv-ue-chip">
                              {fl}
                            </span>
                          ))}
                        </span>
                      </div>
                    );
                  }
                  if (activeTab === 'imports') {
                    const imp = filteredImports[idx];
                    const pkg = imp.packageName && imp.packageName !== 'None' ? imp.packageName : imp.outerPath;
                    return (
                      <div
                        key={vRow.key}
                        className="dv-ue-table-row is-imports"
                        style={{ transform: `translateY(${vRow.start}px)` }}
                      >
                        <span className="dv-ue-cell-muted">-{imp.index}</span>
                        <span className="dv-ue-cell-main" title={imp.objectName}>
                          {q ? highlightMatches(imp.objectName, q) : imp.objectName}
                        </span>
                        <span className="dv-ue-cell-cls" title={imp.className}>
                          {q ? highlightMatches(imp.className, q) : imp.className}
                        </span>
                        <span className="dv-ue-cell-muted" title={pkg}>
                          {q ? highlightMatches(pkg || '—', q) : pkg || '—'}
                        </span>
                        <span className="dv-ue-cell-muted" title={imp.classPackage}>
                          {q ? highlightMatches(imp.classPackage, q) : imp.classPackage}
                        </span>
                      </div>
                    );
                  }
                  const entry = filteredNames[idx];
                  return (
                    <div
                      key={vRow.key}
                      className="dv-ue-table-row is-names"
                      style={{ transform: `translateY(${vRow.start}px)` }}
                    >
                      <span className="dv-ue-cell-muted">{entry.idx}</span>
                      <span className="dv-ue-cell-main" title={entry.name}>
                        {q ? highlightMatches(entry.name, q) : entry.name}
                      </span>
                      <span className="is-right">
                        <button
                          type="button"
                          className="dv-json-mini-btn"
                          onClick={() =>
                            void copyToClipboard(entry.name).then((ok) =>
                              onNotify(ok ? 'Copied FName' : 'Failed to copy')
                            )
                          }
                        >
                          Copy
                        </button>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {!loading && !error && parsed && activeTab === 'registry' && (
        <div className="dv-ue-scroll">
          <div className="dv-ue-container">
            {filteredRegistry.length === 0 ? (
              <div className="dv-state-box">
                <span>No matching AssetRegistry tags.</span>
              </div>
            ) : (
              filteredRegistry.map((rec, rIdx) => (
                <div key={rIdx} className="dv-ue-reg-card">
                  <div className="dv-ue-reg-head">
                    <strong>{q ? highlightMatches(rec.path, q) : rec.path}</strong>
                    <span className="dv-ue-chip">
                      {q ? highlightMatches(rec.className, q) : rec.className}
                    </span>
                  </div>
                  <div className="dv-ue-reg-tags">
                    {rec.tags.map((t, tIdx) => (
                      <div key={tIdx} className="dv-ue-reg-row">
                        <span className="dv-ue-reg-key">
                          {q ? highlightMatches(t.key, q) : t.key}
                        </span>
                        <span className="dv-ue-reg-val">
                          {q ? highlightMatches(t.value, q) : t.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
