import { FileUp } from 'lucide-react';
import { Fragment } from 'react';
import { SAMPLE_SPECS } from '../utils/sampleSpecs';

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
            View spreadsheets, docs, ebooks, PSD/RAW images, 3D models, notebooks, media, code &amp; archives locally. Nothing is uploaded.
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
            CSV, XLS/XLSX, Parquet, PDF, DOCX, PPTX, EPUB/MOBI/AZW3, XMind, PSD, RAW, 3D, Notebooks, Media &amp; Archives
            <br />
            Parsed locally — executables and unsupported binaries are safely filtered out.
          </p>
          <span className="dv-btn dv-btn--primary dv-browse-btn">Browse files</span>
        </div>

        <div className="dv-samples-inline" aria-label="Sample files">
          <span className="dv-samples-label">Try:</span>
          {SAMPLE_SPECS.filter((s) => s.featured !== false).map((sample, idx) => (
            <Fragment key={sample.id}>
              {idx > 0 && (
                <span className="dv-sample-dot" aria-hidden="true">
                  ·
                </span>
              )}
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
          <span className="dv-sample-dot" aria-hidden="true">
            ·
          </span>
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
            clipboard content, or press <kbd>⌘</kbd> / <kbd>Ctrl</kbd> + <kbd>K</kbd> for commands,
            extra samples, and remote URLs.
          </li>
          <li>
            <strong>Safe &amp; local with adaptive guards.</strong> Files are checked by header
            signature before decoding to block executables and adapt soft/hard size limits to your
            device memory, streaming PDFs, images, RAW, PSD, media, and 3D models directly from{' '}
            <code>Blob</code> storage.
          </li>
          <li>
            <strong>Inspect, search, and export.</strong> Virtualized tables, SQLite tables, HAR
            waterfalls, mind maps, notebooks, and trees stay fast on large files with clean exports.
          </li>
        </ol>

        <h2>Supported formats</h2>
        <ul>
          <li>
            <strong>Spreadsheets, Databases &amp; Data (.csv, .tsv, .xls, .xlsx, .xlsm, .ods, .parquet, .sqlite, .db).</strong>{' '}
            Multi-sheet workbooks, sheet banners, evaluated formulas, hyperlinks, inline cell editing,
            columnar Parquet tables, and interactive SQLite table &amp; query inspection.
          </li>
          <li>
            <strong>Docs, Ebooks, Mind Maps &amp; Notebooks (.pdf, .docx, .odt, .rtf, .doc, .pptx, .epub, .mobi, .azw3, .fb2, .xmind, .ipynb).</strong>{' '}
            Inline PDF viewer with outline &amp; thumbnails, Reader &amp; Original Word layouts, slide decks,
            continuous-scroll EPUB/MOBI/AZW3/FB2 reader, collapsible XMind trees, and Jupyter notebooks.
          </li>
          <li>
            <strong>Design, Camera RAW, 3D Models &amp; Fonts (.psd, .raw, .dng, .cr2, .cr3, .nef, .arw, .tif, .3mf, .stl, .obj, .glb, .fbx, .usdz, .dae, .3ds, .gcode, .blend, .ttf, .otf, .woff2).</strong>{' '}
            PSD composite &amp; layer breakdown, embedded RAW/TIFF previews, interactive WebGL 3D orbit
            viewer, and live font waterfall specimens.
          </li>
          <li>
            <strong>Images, Audio, Video &amp; Subtitles (.png, .jpg, .webp, .svg, .mp3, .mp4, .mkv, .webm, .srt, .vtt).</strong>{' '}
            Zoom/pan/rotate image canvas, media playback via zero-copy object URLs, and searchable
            subtitle cue lists.
          </li>
          <li>
            <strong>JSON, LOG, Markdown, Records, Web &amp; Archives (.json, .log, .md, .eml, .ics, .vcf, .mhtml, .html, .har, .zip, .skill, .tar, .tar.gz, .gz, 40+ code languages).</strong>{' '}
            Virtualized trees, HTTP HAR waterfalls, sandboxed HTML/MHTML previews, syntax
            highlighting, and safe archive browsing.
          </li>
        </ul>

        <h2>FAQ</h2>

        <h3>Is my file uploaded anywhere?</h3>
        <p>
          No. Every parser and WebAssembly engine (including SQLite) runs strictly in memory inside
          your browser tab. Files are never uploaded or saved to disk — refreshing or closing the
          browser tab clears everything immediately.
        </p>

        <h3>Which files are filtered out?</h3>
        <p>
          Executables, installers, and unsupported binary packages (such as <code>.exe</code>,{' '}
          <code>.msi</code>, <code>.dmg</code>, <code>.apk</code>, <code>.rar</code>,{' '}
          <code>.7z</code>, and compiled binary objects) are blocked by magic-byte header checks before
          reading. Size limits scale dynamically with your device memory: heavy payloads trigger an
          explicit confirmation prompt before parsing, while hard caps prevent tab out-of-memory
          crashes.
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
