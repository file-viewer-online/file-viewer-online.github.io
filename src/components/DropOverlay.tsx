import { FileUp } from 'lucide-react';

export function DropOverlay() {
  return (
    <div className="dv-drop-overlay" role="presentation" aria-hidden="true">
      <div className="dv-drop-overlay-card">
        <div className="dv-dropzone-icon">
          <FileUp size={30} strokeWidth={1.6} />
        </div>
        <h2 className="dv-drop-overlay-title">Drop files or a folder to open</h2>
        <p className="dv-drop-overlay-desc">
          CSV, XLS/XLSX, Parquet, PDF, OFD, DOCX, PPTX, EPUB, GPX, XMind, PSD, RAW, 3D, Media, Code, Archives &amp; Hex
        </p>
      </div>
    </div>
  );
}
