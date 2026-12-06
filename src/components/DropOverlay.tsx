import { UploadCloud } from 'lucide-react';

export function DropOverlay() {
  return (
    <div className="dv-drop-overlay" role="presentation" aria-hidden="true">
      <div className="dv-drop-overlay-card">
        <div className="dv-dropzone-icon">
          <UploadCloud size={26} strokeWidth={1.8} />
        </div>
        <h2 className="dv-drop-overlay-title">松开鼠标即可打开文件</h2>
        <p className="dv-drop-overlay-desc">
          支持 CSV、TSV、JSON、JSONL、LOG、DOCX、DOC 与 Markdown
        </p>
      </div>
    </div>
  );
}
