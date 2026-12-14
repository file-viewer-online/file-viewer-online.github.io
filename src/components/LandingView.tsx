import { FileUp, FolderOpen } from 'lucide-react';
import { Fragment } from 'react';
import { SAMPLE_SPECS } from '../utils/sampleSpecs';

interface LandingViewProps {
  onOpenPicker: () => void;
  onOpenFolder: () => void;
  onLoadSample: (sampleId: string) => void;
  onOpenUrlPrompt: () => void;
  loadingSampleId: string | null;
}

export function LandingView({
  onOpenPicker,
  onOpenFolder,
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
          <p className="dv-dropzone-heading">
            <span className="dv-hide-mobile">Drop files or a folder here</span>
            <span className="dv-show-mobile">Tap to open a file</span>
          </p>
          <p className="dv-dropzone-sub">
            CSV, XLS/XLSX, Parquet, PDF, OFD, DOCX, PPTX, EPUB/MOBI/AZW3, GPX, XMind, HEIC, PSD, RAW, 3D, Media, Archives &amp; Hex
            <br />
            Parsed strictly in-browser — binaries open read-only in Hex Inspector and are never executed.
          </p>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            <span className="dv-btn dv-btn--primary dv-browse-btn">Browse files</span>
            <button
              type="button"
              className="dv-btn dv-browse-btn dv-hide-mobile"
              id="open-folder-trigger"
              onClick={(e) => {
                e.stopPropagation();
                onOpenFolder();
              }}
            >
              <FolderOpen size={14} />
              <span>Open folder</span>
            </button>
          </div>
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
            <strong>Pick, drop, paste, or browse a folder.</strong> Drop files or an entire folder
            anywhere, click <strong>Browse files</strong> / <strong>Open folder</strong> (
            <kbd>⌘</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd>), press <kbd>⌘</kbd> / <kbd>Ctrl</kbd> +{' '}
            <kbd>V</kbd> for clipboard content, or <kbd>⌘</kbd>+<kbd>K</kbd> for quick file switch
            and URLs.
          </li>
          <li>
            <strong>Safe &amp; local with adaptive guards.</strong> Files are checked by 64 KB
            header signature before decoding, adapting soft/hard size limits to your device memory.
            PDFs, images, HEIC, RAW, PSD, media, 3D models, and binary Hex dumps stream directly from{' '}
            <code>Blob</code> storage; executables and unknown binaries are inspected purely
            read-only and never executed.
          </li>
          <li>
            <strong>Inspect, search, and export.</strong> Folder workspaces share a single{' '}
            <code>Files | Contents</code> left rail without double nested sidebars, while tables,
            SQLite queries, HAR waterfalls, GPX elevation profiles, OFD documents, and hex dumps stay
            fast with clean exports.
          </li>
        </ol>

        <h2>Supported formats</h2>
        <ul>
          <li>
            <strong>Spreadsheets, Databases &amp; Data (.csv, .tsv, .xls, .xlsx, .xlsm, .ods, .parquet, .sqlite, .db, .gpx).</strong>{' '}
            Multi-sheet workbooks, evaluated formulas, hyperlinks, inline cell editing, columnar
            Parquet tables, interactive SQLite queries, and GPX GPS tracks with synced elevation
            profiles and GeoJSON/CSV exports.
          </li>
          <li>
            <strong>Docs, Fixed-Layout, Ebooks, Mind Maps &amp; Notebooks (.pdf, .ofd, .docx, .odt, .rtf, .doc, .pptx, .epub, .mobi, .azw3, .fb2, .xmind, .ipynb).</strong>{' '}
            Inline PDF viewer with outline &amp; thumbnails, China GB/T 33190 OFD reader with canvas
            rendering, search, metadata &amp; electronic seals, Reader &amp; Original Word layouts,
            slide decks, continuous-scroll ebooks, collapsible XMind trees, and Jupyter notebooks.
          </li>
          <li>
            <strong>Design, Camera RAW, 3D Models &amp; Fonts (.psd, .raw, .dng, .cr2, .cr3, .nef, .arw, .tif, .3mf, .stl, .obj, .glb, .fbx, .usdz, .dae, .3ds, .gcode, .blend, .uasset, .ttf, .otf, .woff2).</strong>{' '}
            PSD composite &amp; layer breakdown, embedded RAW/TIFF previews, interactive WebGL 3D orbit
            viewer, Unreal asset inspector, and live font waterfall specimens.
          </li>
          <li>
            <strong>Images, HEIC, Audio, Video &amp; Subtitles (.png, .jpg, .webp, .heic, .heif, .avif, .svg, .mp3, .mp4, .mkv, .webm, .avi, .ts, .m2ts, .flv, .wmv, .mpg, .vob, .rmvb, .srt, .vtt).</strong>{' '}
            Zoom/pan/rotate image canvas, off-thread WebAssembly HEIC/HEIF decoding with EXIF &amp; PNG export, multi-format media playback via zero-copy object URLs with pure-JS remux, WebCodecs &amp; WASM fallback, and searchable
            subtitle cue lists.
          </li>
          <li>
            <strong>Archives, Hex/Binary, JSON, Markdown, Mermaid, LaTeX &amp; Code (.zip, .skill, .7z, .rar, .tar, .tar.gz, .tar.bz2, .tar.xz, .tar.zst, .gz, .bz2, .xz, .zst, .cab, .bin, .exe, .elf, .wasm, .json, .log, .md, .mmd, .tex, .eml, .ics, .vcf, .mhtml, .html, .har, 40+ code languages).</strong>{' '}
            Encrypted archive unlock, read-only Hex + ASCII dump with Magic Bytes identification,
            Data Inspector, Strings &amp; Entropy/SHA-256 overview, HTTP HAR waterfalls, Mermaid diagrams &amp; KaTeX math, LaTeX paper preview, syntax
            highlighting, and sandboxed HTML previews.
          </li>
        </ul>

        <h2>FAQ</h2>

        <h3>Is my file uploaded anywhere?</h3>
        <p>
          No. Every parser and WebAssembly engine (including SQLite and libarchive) runs strictly in
          memory inside your browser tab. Files are never uploaded or saved to disk — refreshing or
          closing the browser tab clears everything immediately.
        </p>

        <h3>Which files are filtered out or opened in Hex Inspector?</h3>
        <p>
          Only macOS folder metadata (<code>.DS_Store</code>) and payloads exceeding hard browser
          memory caps are skipped. Executables and unknown binary files (such as <code>.exe</code>,{' '}
          <code>.dll</code>, <code>.elf</code>, <code>.wasm</code>, <code>.msi</code>,{' '}
          <code>.dmg</code>, and <code>.bin</code>) open safely in the read-only Hex / Binary
          Inspector without ever being executed, and misnamed files trigger a one-click{' '}
          <strong>Open as detected format</strong> banner. Heavy payloads show a confirmation
          prompt before parsing.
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
