import { FileUp } from 'lucide-react';
import { Fragment } from 'react';
import { SAMPLE_SPECS } from '../utils/samples';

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
      <div className="dv-hero">
        <div className="dv-intro">
          <h1 className="dv-hero-title">File Viewer Online</h1>
          <p className="dv-hero-tagline">
            View CSV, JSON, LOG, Word and Markdown in your browser. Nothing is uploaded.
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
            CSV, TSV, JSON, LOG, DOCX, MD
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
        </div>

        <a className="dv-scroll-cue" href="#how-it-works">
          How it works
        </a>
      </div>

      <article className="dv-about" id="how-it-works">
        <h2>How it works</h2>
        <ol>
          <li>
            <strong>Pick or drop a file.</strong> Drop one or more files anywhere on the page,
            click <strong>Browse files</strong>, or press <kbd>Ctrl</kbd> / <kbd>⌘</kbd> +{' '}
            <kbd>V</kbd> to open text from the clipboard.
          </li>
          <li>
            <strong>Parsed locally in memory.</strong> Your file is read directly by this browser
            tab with automatic format and encoding detection. No upload request is ever sent.
          </li>
          <li>
            <strong>Inspect cleanly.</strong> Virtualized tables and logs stay responsive on large
            files, with instant search (<kbd>/</kbd>), sorting, outline navigation, and theme
            switching.
          </li>
        </ol>

        <h2>Supported formats</h2>
        <ul>
          <li>
            <strong>CSV, TSV &amp; TAB.</strong> Auto-detects commas, tabs, semicolons, pipes, and
            UTF-8 / UTF-16 / GB18030 / Windows-1252 encodings. Includes column sorting, resizing,
            full-table search, and a row detail drawer.
          </li>
          <li>
            <strong>JSON &amp; JSONL.</strong> Collapsible structure tree and formatted raw view,
            search with auto-expanded matches, and one-click JSONPath or value copy.
          </li>
          <li>
            <strong>LOG &amp; TXT.</strong> Level filtering, stack trace grouping, regex search,
            quick jump to previous/next <code>ERROR</code>, and expandable inline JSON payloads.
          </li>
          <li>
            <strong>Word (.docx / .doc).</strong> Switch between a clean Reader view with a table
            of contents and an Original page layout view. Legacy <code>.doc</code> files use
            best-effort text extraction.
          </li>
          <li>
            <strong>Markdown (.md).</strong> GitHub Flavored Markdown, frontmatter summary,
            syntax-highlighted code blocks, KaTeX math, and a sticky outline.
          </li>
        </ul>

        <h2>FAQ</h2>

        <h3>Is my file uploaded anywhere?</h3>
        <p>
          No. Everything is decoded and rendered locally by JavaScript running in this browser tab.
          Closing the tab clears all file data from memory.
        </p>

        <h3>Can I open multiple files at once?</h3>
        <p>
          Yes. Drag or select multiple files to open each in its own tab at the top of the screen.
        </p>

        <h3>Does it work offline?</h3>
        <p>
          Yes. Install the app from your browser&apos;s address bar or menu to cache the viewer for
          offline use.
        </p>
      </article>
    </main>
  );
}
