import '../styles/viewer-chrome.css';
import '../styles/media.css';
import { Download, ExternalLink, Printer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ViewerProps } from '../types';
import { getTabBlob } from '../types';
import { downloadBlob } from '../utils/clipboard';
import { formatBytes, formatNumber } from '../utils/formatBytes';

export default function PdfViewer({ tab, onNotify }: ViewerProps) {
  const [blobUrl, setBlobUrl] = useState<string>('');
  const [pageCount, setPageCount] = useState<number | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    let cancelled = false;
    const blob = getTabBlob(tab, 'application/pdf');
    const url = URL.createObjectURL(blob);
    setBlobUrl(url);
    setPageCount(null);

    let idleId: number | null = null;
    let timerId: number | null = null;

    if (blob.size <= 2 * 1024 * 1024) {
      const scanPages = () => {
        if (cancelled) return;
        blob
          .arrayBuffer()
          .then((buf) => {
            if (cancelled) return;
            const text = new TextDecoder('latin1').decode(new Uint8Array(buf));
            const matches = text.match(/\/Type\s*\/Page\b(?!s)/g);
            if (matches && matches.length > 0) {
              setPageCount(matches.length);
            }
          })
          .catch(() => {});
      };

      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(scanPages, { timeout: 1200 });
      } else {
        timerId = window.setTimeout(scanPages, 200);
      }
    }

    return () => {
      cancelled = true;
      if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      URL.revokeObjectURL(url);
    };
  }, [tab.id, tab.buffer, tab.blob, tab.size]);

  const handlePrint = () => {
    try {
      iframeRef.current?.contentWindow?.focus();
      iframeRef.current?.contentWindow?.print();
    } catch {
      window.print();
    }
  };

  const handleDownload = () => {
    downloadBlob(getTabBlob(tab, 'application/pdf'), tab.name, 'application/pdf');
    onNotify(`Downloaded ${tab.name}`);
  };

  return (
    <div className="dv-pdf-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            PDF {pageCount !== null ? `· ${formatNumber(pageCount)} ${pageCount === 1 ? 'page' : 'pages'}` : ''} ·{' '}
            {formatBytes(tab.size)}
          </span>
        </div>

        <div className="dv-toolbar-group">
          {blobUrl && (
            <a
              href={blobUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="dv-btn"
              style={{ textDecoration: 'none' }}
              title="Open PDF in a dedicated browser tab"
            >
              <ExternalLink size={13} />
              <span>Open in tab</span>
            </a>
          )}
          <button
            type="button"
            className="dv-btn"
            onClick={handlePrint}
            title="Print PDF"
            aria-label="Print PDF"
          >
            <Printer size={13} />
            <span>Print</span>
          </button>
          <button type="button" className="dv-btn dv-btn--primary" onClick={handleDownload}>
            <Download size={13} />
            <span>Download</span>
          </button>
        </div>
      </div>

      {blobUrl ? (
        <div className="dv-pdf-stage">
          <iframe
            ref={iframeRef}
            className="dv-pdf-frame"
            src={blobUrl}
            title={tab.name}
          />
        </div>
      ) : (
        <div className="dv-state-box">
          <div className="dv-spinner" />
          <span>Loading PDF…</span>
        </div>
      )}
    </div>
  );
}
