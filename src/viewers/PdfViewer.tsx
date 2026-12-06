import { Download, ExternalLink, Printer } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ViewerProps } from '../types';
import { downloadBlob } from '../utils/clipboard';
import { formatBytes, formatNumber } from '../utils/formatBytes';

function estimatePdfPages(buffer: ArrayBuffer): number | null {
  if (buffer.byteLength > 15 * 1024 * 1024) return null;
  try {
    const text = new TextDecoder('latin1').decode(new Uint8Array(buffer));
    const matches = text.match(/\/Type\s*\/Page\b(?!s)/g);
    if (matches && matches.length > 0) {
      return matches.length;
    }
  } catch {
    // Ignore scan failure
  }
  return null;
}

export default function PdfViewer({ tab, onNotify }: ViewerProps) {
  const [blobUrl, setBlobUrl] = useState<string>('');
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const blob = new Blob([tab.buffer], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    setBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [tab.id, tab.buffer]);

  const pageCount = useMemo(() => estimatePdfPages(tab.buffer), [tab.buffer]);

  const handlePrint = () => {
    try {
      iframeRef.current?.contentWindow?.focus();
      iframeRef.current?.contentWindow?.print();
    } catch {
      window.print();
    }
  };

  const handleDownload = () => {
    downloadBlob(tab.buffer, tab.name, 'application/pdf');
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
