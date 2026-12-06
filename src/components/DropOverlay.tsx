import { FileUp } from 'lucide-react';

export function DropOverlay() {
  return (
    <div className="dv-drop-overlay" role="presentation" aria-hidden="true">
      <div className="dv-drop-overlay-card">
        <div className="dv-dropzone-icon">
          <FileUp size={30} strokeWidth={1.6} />
        </div>
        <h2 className="dv-drop-overlay-title">Drop to open</h2>
        <p className="dv-drop-overlay-desc">
          CSV, XLS/XLSX, Parquet, PDF, DOCX, PPTX, EPUB, XMind, PSD, RAW, 3D, Media, Code &amp; Archives
        </p>
      </div>
    </div>
  );
}
