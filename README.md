# File Viewer Online

Pure client-side, zero-upload viewer for **CSV/XLS/XLSX**, **Parquet**, **SQLite**, **PDF**, **Office**, **EPUB/MOBI/AZW3/FB2**, **XMind**, **Jupyter Notebooks**, **PSD**, **Camera RAW**, **3D Models**, **Fonts**, **Subtitles**, **HAR**, **Media**, **Code**, and **Archives**, built for GitHub Pages (`https://file-viewer-online.github.io/`).

## Supported Formats

- **CSV / TSV / Spreadsheets & Columnar Data (.csv / .tsv / .xls / .xlsx / .xlsm / .ods / .parquet)**: Streaming Web Worker CSV engine for large tables, multi-sheet workbooks (including BIFF8 `.xls`), extracted sheet title banners, formula evaluation, percentage/date/currency number formatting, clickable hyperlinks, Parquet embedded image thumbnails/gallery/lightbox & nested struct inspection, virtualized scrolling, sorting, inline cell editing with undo, and CSV/TSV/JSON export.
- **SQLite & HAR Waterfalls (.sqlite / .sqlite3 / .db / .har)**: Interactive local SQLite browser (powered by bundled WASM `sql.js`) with collapsible table sidebar and custom `SELECT` queries, plus HTTP Archive (`.har`) timeline waterfall and request/response inspector.
- **PDF, Office, Ebooks, Mind Maps & Notebooks (.pdf / .docx / .odt / .rtf / .doc / .pptx / .epub / .mobi / .azw3 / .fb2 / .xmind / .ipynb)**: Multi-page fit-width PDF viewer with local JBIG2/JPEG 2000 & CJK CMap decoding, collapsible outline tree, lazy page thumbnails, and pinch-to-zoom; Reader & Original `.docx` layout; `.pptx` deck reader; continuous-scroll & chaptered EPUB/MOBI/AZW3/FB2 reader with nested TOC, `Aa` typography settings, and illustration lightbox; collapsible `.xmind` mind maps; and JupyterLab-styled `.ipynb` notebooks.
- **Design, Camera RAW, 3D Models, Unreal Assets & Fonts (.psd / .raw / .dng / .cr2 / .cr3 / .nef / .arw / .orf / .raf / .rw2 / .tif / .3mf / .stl / .obj / .glb / .gltf / .ply / .fbx / .usdz / .usd / .dae / .3ds / .gcode / .blend / .uasset / .umap / .ttf / .otf / .woff2)**: Adobe `.psd` composite preview + live layer toggle/solo, Web Worker camera RAW & multi-page TIFF decoder, interactive WebGL 3D orbit/wireframe/cross-section/smooth-center inspector (with local Draco/Meshopt, Bambu `.3mf`, USD/USDZ, Collada `.dae`, Autodesk `.3ds`, 3D-printing `.gcode` toolpaths, and Web Worker Blender `.blend` base-mesh, UV, packed-texture, vertex-color & basic shader preview with clay fallback), Unreal Engine `.uasset`/`.umap` package inspector (embedded thumbnails, exports, imports, FNames & AssetRegistry tags), and live font waterfall preview.
- **Images, Audio, Video & Subtitles**: Pinch-to-zoom, pan, rotate, flip, EXIF/histogram inspector, and grid/light/dark backdrop for raster & `.svg` images, playback controls via zero-copy `Blob` URLs, and searchable `.srt`/`.vtt` subtitle timelines.
- **JSON / JSONL, LOG, Markdown, Records, Code & Archives**: Virtualized JSON tree/table, grouped log traces, GitHub README-styled GFM + KaTeX Markdown, formatted `.eml`/`.ics`/`.vcf`/`.mhtml` viewers, syntax highlighting for 40+ languages with one-click Web Worker code formatting (`Shift+Alt+F`), sandboxed HTML preview, and safe `.zip`/`.skill` (with quick `Read SKILL.md` action)/`.tar`/`.tar.gz`/`.tgz`/`.gz` browsing.

## Safety Filtering & Dynamic Limits

Before loading a full file into memory, the viewer skips folders, executables/installers (`.exe`, `.msi`, `.dmg`, `.dll`, `.apk`, etc.), unsupported proprietary archives (`.rar`, `.7z`), and compiled binary objects (detected by 64 KB magic-byte checks). Soft warning limits and hard memory caps scale dynamically with `navigator.deviceMemory`, JS heap quota, and viewport form factor—heavy payloads trigger an **Open anyway** confirmation prompt instead of failing silently, while PDF, raster/RAW/TIFF images, audio, video, 3D models, and PSD stream zero-copy through `Blob` storage.

## Shortcuts & Extras

- `⌘/Ctrl + K`: Command Palette & open remote URLs (`?url=...` / `?sample=...`)
- `⌘/Ctrl + O` / `⌘/Ctrl + V`: Open files or paste clipboard content
- `Shift + F` / `Esc`: Toggle full-screen Focus mode (hide/show header & toolbar)
- `/`, `Enter`, `Shift+Enter`: In-viewer search and match navigation
- `?`: Keyboard shortcuts guide
- Zero-storage ephemeral sessions (files stay strictly in tab memory) & desktop PWA OS file handler support

## Changelog & Releases

See [CHANGELOG.md](./CHANGELOG.md) and [GitHub Releases](https://github.com/file-viewer-online/file-viewer-online.github.io/releases) for version-by-version details and fixes.

## Development

```bash
npm install
npm run dev
```

Production build:

```bash
npm run build
```

## Deployment

Configured with relative assets (`base: './'`) and `.github/workflows/deploy.yml` for GitHub Pages (`https://file-viewer-online.github.io/`).
