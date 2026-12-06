import { FileUp } from 'lucide-react';
import { Fragment } from 'react';
import { SAMPLE_SPECS } from '../utils/samples';

interface LandingViewProps {
  onOpenPicker: () => void;
  onLoadSample: (sampleId: string) => void;
  onOpenUrlPrompt: () => void;
  loadingSampleId: string | null;
}

export function LandingView({
  onOpenPicker,
  onLoadSample,
  onOpenUrlPrompt,
  loadingSampleId,
}: LandingViewProps) {
  return (
    <main className="dv-landing">
      <div className="dv-hero">
        <div className="dv-intro">
          <h1 className="dv-hero-title">File Viewer Online</h1>
          <p className="dv-hero-tagline">
            View spreadsheets, PDFs, Office docs, images, media, code &amp; ZIP files in your browser. Nothing is uploaded.
          </p>
        </div>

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
            <FileUp size={32} strokeWidth={1.5} />
          </div>
          <p className="dv-dropzone-heading">Drop your file here</p>
          <p className="dv-dropzone-sub">
            CSV, XLSX, ODS, PDF, DOCX, PPTX, Images, Audio, Video, JSON, MD, Code &amp; ZIP
            <br />
            Parsed locally — executables and unsupported binaries are safely filtered out.
          </p>
          <span className="dv-btn dv-btn--primary dv-browse-btn">Browse files</span>
        </div>

        <div className="dv-samples-inline" aria-label="Sample files">
          <span>Try:</span>
          {SAMPLE_SPECS.map((sample, idx) => (
            <Fragment key={sample.id}>
              {idx > 0 && <span aria-hidden="true">·</span>}
              <button
                type="button"
                className="dv-sample-link"
                id={`sample-btn-${sample.id}`}
                disabled={loadingSampleId === sample.id}
                onClick={() => onLoadSample(sample.id)}
              >
                {sample.name}
              </button>
            </Fragment>
          ))}
          <span aria-hidden="true">·</span>
          <button type="button" className="dv-sample-link" onClick={onOpenUrlPrompt}>
            URL…
          </button>
        </div>

        <a className="dv-scroll-cue" href="#how-it-works">
          How it works
        </a>
      </div>

      <article className="dv-about" id="how-it-works">
        <h2>How it works</h2>
        <ol>
          <li>
            <strong>Pick, drop, or paste.</strong> Drop files anywhere, click{' '}
            <strong>Browse files</strong>, press <kbd>⌘</kbd> / <kbd>Ctrl</kbd> + <kbd>V</kbd> for
            clipboard content, or press <kbd>⌘</kbd> / <kbd>Ctrl</kbd> + <kbd>K</kbd> for commands
            and remote URLs.
          </li>
          <li>
            <strong>Safe &amp; local in memory.</strong> Files are validated by header before reading
            to block executables (<code>.exe</code>, <code>.dmg</code>, raw binaries) and enforce
            safe size limits, then decoded locally on your device.
          </li>
          <li>
            <strong>Inspect, search, and export.</strong> Virtualized tables, logs, PDFs, slides,
            and trees stay fast on large files, with inline cell editing, column statistics, and
            clean exports.
          </li>
        </ol>

        <h2>Supported formats</h2>
        <ul>
          <li>
            <strong>Spreadsheets (CSV, TSV, XLSX, XLSM, ODS).</strong> Multi-sheet workbooks,
            sheet banner summaries, evaluated formulas, percentage/date/currency formatting,
            clickable hyperlinks, inline cell editing with undo, and CSV/TSV/JSON export.
          </li>
          <li>
            <strong>PDF, Word &amp; Slides (.pdf, .docx, .odt, .rtf, .doc, .pptx).</strong>{' '}
            Native inline PDF viewing and printing, Reader &amp; Original Word layouts, and a
            slide-by-slide PowerPoint deck reader with tables, embedded images, and speaker notes.
          </li>
          <li>
            <strong>Images, Audio &amp; Video.</strong> PNG, JPG, WebP, GIF, BMP, ICO, AVIF, and
            SVG with zoom, pan, rotate, checkerboard grid toggle, and HTML preview — plus MP3, WAV,
            OGG, M4A, FLAC, MP4, WebM, and MOV playback with speed controls.
          </li>
          <li>
            <strong>JSON, LOG, Markdown &amp; Records (.eml, .ics, .vcf).</strong> Virtualized JSON
            tree and table view, grouped log stack traces, GFM + KaTeX Markdown, and formatted
            cards for emails, calendar invites, and contacts.
          </li>
          <li>
            <strong>Code, Config &amp; ZIP Archives.</strong> Syntax highlighting for 40+
            languages, live sandboxed HTML preview, and a virtualized ZIP browser (up to 50 MB)
            that guards against opening executable entries.
          </li>
        </ul>

        <h2>FAQ</h2>

        <h3>Is my file uploaded anywhere?</h3>
        <p>
          No. Every parser runs locally in your browser tab. Closing your tabs clears the local
          IndexedDB workspace cache.
        </p>

        <h3>Which files are filtered out?</h3>
        <p>
          Executables and installers (such as <code>.exe</code>, <code>.msi</code>,{' '}
          <code>.dmg</code>, <code>.dll</code>, <code>.apk</code>), legacy binary containers,
          non-ZIP compressed archives, folders, and oversized payloads (over 50 MB for{' '}
          <code>.zip</code>, 40 MB for text/docs, 80 MB for PDF/images, or 150 MB for audio/video)
          are skipped automatically before reading into memory.
        </p>

        <h3>Does it work offline?</h3>
        <p>
          Yes. Install the app from your browser&apos;s address bar or menu to cache the viewer for
          offline use and open supported files straight from Finder or Explorer.
        </p>
      </article>
    </main>
  );
}
