import 'katex/dist/katex.min.css';
import { BookOpen, Code2, Copy, List } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import { TocSidebar } from '../components/TocSidebar';
import type { ViewerProps } from '../types';
import { decodeBuffer } from '../utils/encoding';
import { formatNumber } from '../utils/formatBytes';
import { renderMarkdown } from '../utils/markdownRenderer';

type MdMode = 'preview' | 'raw';

export default function MarkdownViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
}: ViewerProps) {
  const [mode, setMode] = useState<MdMode>('preview');
  const [showToc, setShowToc] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const rendered = useMemo(() => renderMarkdown(decoded.text), [decoded.text]);

  useEffect(() => {
    setActiveHeadingId(rendered.headings[0]?.id ?? null);
  }, [tab.id, rendered.headings]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const onChange = (e: MediaQueryListEvent) => {
      setShowToc(!e.matches);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Scroll-spy active heading inside scroll container
  useEffect(() => {
    const container = scrollRef.current;
    if (!container || mode !== 'preview' || rendered.headings.length === 0) return;

    const onScroll = () => {
      const containerTop = container.getBoundingClientRect().top;
      let currentId = rendered.headings[0]?.id ?? null;
      for (const h of rendered.headings) {
        const el = container.querySelector(`#${CSS.escape(h.id)}`);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top - containerTop <= 72) {
          currentId = h.id;
        } else {
          break;
        }
      }
      setActiveHeadingId(currentId);
    };

    container.addEventListener('scroll', onScroll, { passive: true });
    return () => container.removeEventListener('scroll', onScroll);
  }, [mode, rendered.headings]);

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

  const handleProseClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    const copyBtn = target?.closest('.dv-code-copy') as HTMLButtonElement | null;
    if (!copyBtn) return;

    const codeBlock = copyBtn.closest('.dv-codeblock');
    const codeText = codeBlock?.querySelector('pre code')?.textContent ?? '';
    if (!codeText) return;

    navigator.clipboard.writeText(codeText).then(
      () => {
        const old = copyBtn.textContent;
        copyBtn.textContent = 'Copied';
        onNotify('Copied code block');
        window.setTimeout(() => {
          copyBtn.textContent = old || 'Copy';
        }, 1200);
      },
      () => onNotify('Failed to copy — check clipboard permissions')
    );
  };

  const copyAllMarkdown = () => {
    navigator.clipboard.writeText(decoded.text).then(
      () => onNotify('Copied Markdown source'),
      () => onNotify('Failed to copy — check clipboard permissions')
    );
  };

  return (
    <div className="dv-doc-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group">
          <div className="dv-segmented" role="tablist" aria-label="Markdown view">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'preview'}
              className={`dv-segmented-btn ${mode === 'preview' ? 'is-active' : ''}`}
              onClick={() => setMode('preview')}
            >
              <BookOpen size={13} />
              <span>Preview</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'raw'}
              className={`dv-segmented-btn ${mode === 'raw' ? 'is-active' : ''}`}
              onClick={() => setMode('raw')}
            >
              <Code2 size={13} />
              <span>Source</span>
            </button>
          </div>

          {mode === 'preview' && rendered.headings.length > 0 && (
            <button
              type="button"
              className={`dv-btn ${showToc ? 'is-active' : ''}`}
              onClick={() => setShowToc((v) => !v)}
            >
              <List size={13} />
              <span>Contents ({rendered.headings.length})</span>
            </button>
          )}
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {formatNumber(rendered.wordCount)} words · {rendered.readingMinutes} min read
          </span>
          <button type="button" className="dv-btn" onClick={copyAllMarkdown}>
            <Copy size={13} />
            <span>Copy</span>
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

      <div className="dv-doc-layout">
        {mode === 'preview' && showToc && rendered.headings.length > 0 && (
          <TocSidebar
            headings={rendered.headings}
            activeId={activeHeadingId}
            onSelect={handleSelectHeading}
          />
        )}

        <div className="dv-doc-scroll" ref={scrollRef}>
          {mode === 'raw' ? (
            <pre className="dv-raw-paper">{decoded.text}</pre>
          ) : (
            <article className="dv-paper">
              {rendered.frontmatter.length > 0 && (
                <div className="dv-frontmatter" aria-label="Document metadata">
                  {rendered.frontmatter.map((item, idx) => (
                    <span key={idx} className="dv-frontmatter-item">
                      <span className="dv-frontmatter-key">{item.key}:</span>
                      <span className="dv-frontmatter-val">{item.value}</span>
                    </span>
                  ))}
                </div>
              )}

              <div
                className="dv-prose"
                onClick={handleProseClick}
                dangerouslySetInnerHTML={{ __html: rendered.html }}
              />
            </article>
          )}
        </div>
      </div>
    </div>
  );
}
