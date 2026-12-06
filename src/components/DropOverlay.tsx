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
          CSV, XLSX, ODS, PDF, DOCX, PPTX, Images, Audio/Video, JSON, MD, Code &amp; ZIP
        </p>
      </div>
    </div>
  );
}
