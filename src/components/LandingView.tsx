import { FolderOpen, Lock, Sparkles, UploadCloud } from 'lucide-react';
import { SAMPLE_SPECS } from '../utils/samples';
import { FormatBadge } from './FormatBadge';

interface LandingViewProps {
  onOpenPicker: () => void;
  onLoadSample: (sampleId: string) => void;
  loadingSampleId: string | null;
}

export function LandingView({
  onOpenPicker,
  onLoadSample,
  loadingSampleId,
}: LandingViewProps) {
  return (
    <main className="dv-landing">
      <div className="dv-landing-inner">
        <h1 className="dv-hero-title">拖入文件，即刻开始阅读</h1>
        <p className="dv-hero-subtitle">
          无需安装、不进编辑器、不上传任何内容到服务器。在浏览器中用更舒服的排版查看表格、JSON、日志、Word 与 Markdown。
        </p>

        <div
          className="dv-dropzone"
          role="button"
          tabIndex={0}
          id="dropzone-trigger"
          onClick={onOpenPicker}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenPicker();
            }
          }}
        >
          <div className="dv-dropzone-icon" aria-hidden="true">
            <UploadCloud size={24} strokeWidth={1.8} />
          </div>
          <p className="dv-dropzone-heading">把文件拖到页面任意位置</p>
          <p className="dv-dropzone-sub">支持同时拖入多个文件，自动分标签页并识别编码与格式</p>
          <div className="dv-dropzone-actions">
            <span className="dv-btn dv-btn--primary">
              <FolderOpen size={14} />
              选择本地文件
            </span>
            <span className="dv-kbd-hint">
              或直接按 <kbd className="dv-kbd">Ctrl / ⌘ + V</kbd> 粘贴文本内容
            </span>
          </div>
        </div>

        <div className="dv-formats-row" aria-label="支持的文件格式">
          <span className="dv-format-item">
            <FormatBadge kind="csv" /> CSV / TSV / TAB
          </span>
          <span className="dv-format-item">
            <FormatBadge kind="json" /> JSON / JSONL
          </span>
          <span className="dv-format-item">
            <FormatBadge kind="log" /> LOG / OUT / TXT
          </span>
          <span className="dv-format-item">
            <FormatBadge kind="docx" /> DOCX / DOC
          </span>
          <span className="dv-format-item">
            <FormatBadge kind="markdown" /> Markdown
          </span>
        </div>

        <section className="dv-samples-section" aria-label="快速体验内置示例">
          <p className="dv-samples-label">手边暂无文件？点击下方内置示例直接预览效果</p>
          <div className="dv-samples-list">
            {SAMPLE_SPECS.map((sample) => (
              <button
                key={sample.id}
                type="button"
                className="dv-sample-btn"
                id={`sample-btn-${sample.id}`}
                disabled={loadingSampleId === sample.id}
                onClick={() => onLoadSample(sample.id)}
              >
                <FormatBadge kind={sample.kind} />
                <span>{sample.name}</span>
                {loadingSampleId === sample.id && <Sparkles size={12} />}
              </button>
            ))}
          </div>
        </section>

        <p className="dv-privacy-note">
          <Lock size={13} />
          <span>100% 本地解析：文件仅在当前浏览器标签页内存中读取，关闭页面即释放。</span>
        </p>
      </div>
    </main>
  );
}
