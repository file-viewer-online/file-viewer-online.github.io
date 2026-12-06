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
            View CSV, Excel, JSON, LOG, Word, Markdown, Code &amp; ZIP in your browser. Nothing is uploaded.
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
            CSV, XLSX, JSON, LOG, DOCX, MD, Code &amp; ZIP
            <br />
            Parsed locally — never leaves your device.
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
            <strong>Parsed locally in memory.</strong> Your browser reads and formats every byte on
            your device with automatic encoding and format detection. Open tabs restore instantly
            across refreshes via local IndexedDB.
          </li>
          <li>
            <strong>Inspect, search, and export.</strong> Virtualized tables, logs, and trees stay
            fast on large files, with inline cell editing, column statistics, and clean exports.
          </li>
        </ol>

        <h2>Supported formats</h2>
        <ul>
          <li>
            <strong>CSV, TSV &amp; Excel (.xlsx).</strong> Multi-sheet workbooks, auto-detected
            delimiters &amp; encodings, sorting, double-click auto-fit columns, inline cell editing
            with undo, live column stats, and filtered CSV/TSV/JSON export.
          </li>
          <li>
            <strong>JSON &amp; JSONL.</strong> Virtualized collapsible tree, instant{' '}
            <strong>Table</strong> mode for object arrays, search match jumping, JSONPath footer,
            and CSV/JSON export.
          </li>
          <li>
            <strong>LOG &amp; TXT.</strong> Level filtering (double-click to solo), grouped stack
            traces, Filter or Find-in-context search with regex, jump to <code>ERROR</code>, and
            inline JSON drawers.
          </li>
          <li>
            <strong>Word (.docx / .doc) &amp; Markdown (.md).</strong> Reader &amp; Original page
            modes, sticky outline, KaTeX math, live in-document <kbd>/</kbd> search, HTML export,
            and print/PDF layout.
          </li>
          <li>
            <strong>Code, Config &amp; ZIP.</strong> Syntax-highlighted YAML, TOML, SQL, Python,
            TypeScript, XML, and plain text, plus an interactive ZIP explorer to inspect or open
            archived files directly in tabs.
          </li>
        </ul>

        <h2>FAQ</h2>

        <h3>Is my file uploaded anywhere?</h3>
        <p>
          No. Every parser runs in your browser tab. Closing your tabs clears the local session
          cache.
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
