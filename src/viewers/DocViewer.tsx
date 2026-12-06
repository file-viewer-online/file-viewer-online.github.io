import { renderAsync } from 'docx-preview';
import { BookOpen, Copy, FileText, List } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { TocSidebar } from '../components/TocSidebar';
import type { TocHeading, ViewerProps } from '../types';
import { extractLegacyDocText, parseDocxToReader } from '../utils/docParser';
import { formatBytes } from '../utils/formatBytes';

type DocMode = 'reader' | 'original';

export default function DocViewer({ tab, onNotify }: ViewerProps) {
  const [mode, setMode] = useState<DocMode>('reader');
  const [showToc, setShowToc] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );
  const [readerLoading, setReaderLoading] = useState(false);
  const [originalLoading, setOriginalLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readerHtml, setReaderHtml] = useState('');
  const [headings, setHeadings] = useState<TocHeading[]>([]);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const originalContainerRef = useRef<HTMLDivElement>(null);

  const isLegacyDoc = tab.kind === 'doc';

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const onChange = (e: MediaQueryListEvent) => {
      setShowToc(!e.matches);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const legacyParagraphs = useMemo(() => {
    if (!isLegacyDoc) return [];
    return extractLegacyDocText(tab.buffer);
  }, [isLegacyDoc, tab.buffer]);

  // Parse .docx for Reader Mode
  useEffect(() => {
    if (isLegacyDoc) return;
    let cancelled = false;
    setReaderLoading(true);
    setError(null);

    parseDocxToReader(tab.buffer.slice(0))
      .then((res) => {
        if (cancelled) return;
        setReaderHtml(res.html);
        setHeadings(res.headings);
        setActiveHeadingId(res.headings[0]?.id ?? null);
        setReaderLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Word 文档解析失败');
        setReaderLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tab.id, tab.buffer, isLegacyDoc]);

  // Render .docx for Original Word Layout Mode
  useEffect(() => {
    if (isLegacyDoc || mode !== 'original') return;
    const container = originalContainerRef.current;
    if (!container) return;

    let cancelled = false;
    setOriginalLoading(true);
    setError(null);
    container.innerHTML = '';

    renderAsync(tab.buffer.slice(0), container, undefined, {
      className: 'docx',
      inWrapper: true,
      ignoreWidth: false,
      ignoreHeight: false,
      ignoreFonts: false,
      breakPages: true,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true,
      useBase64URL: true,
    })
      .then(() => {
        if (!cancelled) setOriginalLoading(false);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '原版排版渲染失败');
          setOriginalLoading(false);
        }
      });

    return () => {
      cancelled = true;
      setOriginalLoading(false);
    };
  }, [tab.id, tab.buffer, isLegacyDoc, mode]);

  const handleSelectHeading = (id: string) => {
    setActiveHeadingId(id);
    if (window.innerWidth <= 900) {
      setShowToc(false);
    }
    const target = scrollRef.current?.querySelector(`#${CSS.escape(id)}`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const copyPlainText = () => {
    const text = isLegacyDoc
      ? legacyParagraphs.join('\n\n')
      : mode === 'original'
      ? originalContainerRef.current?.textContent ?? ''
      : scrollRef.current?.querySelector('.dv-prose')?.textContent ?? '';
    if (!text.trim()) return;
    navigator.clipboard.writeText(text.trim()).then(
      () => onNotify('已复制文档纯文本'),
      () => onNotify('复制失败，请检查剪贴板权限')
    );
  };

  const isLoading = mode === 'reader' ? readerLoading : originalLoading;

  return (
    <div className="dv-doc-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group">
          {!isLegacyDoc ? (
            <div className="dv-segmented" role="tablist" aria-label="Word 阅读模式">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'reader'}
                className={`dv-segmented-btn ${mode === 'reader' ? 'is-active' : ''}`}
                onClick={() => setMode('reader')}
              >
                <BookOpen size={13} />
                <span>阅读排版</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'original'}
                className={`dv-segmented-btn ${mode === 'original' ? 'is-active' : ''}`}
                onClick={() => setMode('original')}
              >
                <FileText size={13} />
                <span>原版排版</span>
              </button>
            </div>
          ) : (
            <span className="dv-stat-pill">旧版 Word 二进制格式 (.doc)</span>
          )}

          {!isLegacyDoc && mode === 'reader' && headings.length > 0 && (
            <button
              type="button"
              className={`dv-btn ${showToc ? 'is-active' : ''}`}
              onClick={() => setShowToc((v) => !v)}
            >
              <List size={13} />
              <span>目录 ({headings.length})</span>
            </button>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">{formatBytes(tab.size)}</span>
          <button type="button" className="dv-btn" onClick={copyPlainText}>
            <Copy size={13} />
            <span>复制文本</span>
          </button>
        </div>
      </div>

      {isLegacyDoc && (
        <div className="dv-banner-warn">
          <span>
            检测到旧版 Word 97–2003 二进制文件（.doc），纯浏览器端无法完整还原版式，以下已尽量提取可读文本段落。建议在 Word 或 WPS 中另存为 .docx 后再拖入。
          </span>
        </div>
      )}

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      <div className="dv-doc-layout">
        {!isLegacyDoc && mode === 'reader' && showToc && headings.length > 0 && (
          <TocSidebar
            headings={headings}
            activeId={activeHeadingId}
            onSelect={handleSelectHeading}
          />
        )}

        <div className="dv-doc-scroll" ref={scrollRef}>
          {isLoading && (
            <div className="dv-state-box" style={{ minHeight: 200 }}>
              <div className="dv-spinner" />
              <span>正在本地解析文档排版…</span>
            </div>
          )}

          {isLegacyDoc ? (
            <article className="dv-paper dv-prose">
              {legacyParagraphs.length === 0 ? (
                <p>未能从该 .doc 文件中提取出可读文本，请尝试转换为 .docx 格式。</p>
              ) : (
                legacyParagraphs.map((p, idx) => <p key={idx}>{p}</p>)
              )}
            </article>
          ) : mode === 'reader' ? (
            !readerLoading &&
            !error && (
              <article
                className="dv-paper dv-prose"
                dangerouslySetInnerHTML={{
                  __html: readerHtml || '<p>文档正文内容为空。</p>',
                }}
              />
            )
          ) : (
            <div className="dv-docx-desk" ref={originalContainerRef} />
          )}
        </div>
      </div>
    </div>
  );
}
