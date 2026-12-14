# File Viewer Online

Pure client-side, zero-upload viewer for **CSV/XLS/XLSX**, **Parquet**, **SQLite**, **PDF**, **OFD**, **Office**, **EPUB/MOBI/AZW3/FB2**, **GPX**, **XMind**, **Jupyter Notebooks**, **HEIC/HEIF**, **PSD**, **Camera RAW**, **3D Models**, **Fonts**, **Subtitles**, **HAR**, **Media**, **Code**, **Archives (.zip/.7z/.rar/.tar/.bz2/.xz/.zst/.cab)**, and **Read-Only Hex/Binary**, built for GitHub Pages (`https://file-viewer-online.github.io/`).

## Supported Formats

- **CSV / TSV / Spreadsheets, Columnar & GIS Data (.csv / .tsv / .xls / .xlsx / .xlsm / .ods / .parquet / .gpx)**: Streaming Web Worker CSV engine for large tables, multi-sheet workbooks (including BIFF8 `.xls`), extracted sheet title banners, formula evaluation, percentage/date/currency number formatting, clickable hyperlinks, Parquet embedded image thumbnails/gallery/lightbox & nested struct inspection, virtualized scrolling, sorting, inline cell editing with undo, CSV/TSV/JSON export, and GPX 1.0/1.1 GPS track viewer with interactive route map, synced SVG elevation profile, and GeoJSON/CSV export.
- **SQLite & HAR Waterfalls (.sqlite / .sqlite3 / .db / .har)**: Interactive local SQLite browser (powered by bundled WASM `sql.js`) with collapsible table sidebar and custom `SELECT` queries, plus HTTP Archive (`.har`) timeline waterfall and request/response inspector.
- **PDF, OFD, Office, Ebooks, Mind Maps & Notebooks (.pdf / .ofd / .docx / .odt / .rtf / .doc / .pptx / .epub / .mobi / .azw3 / .fb2 / .xmind / .ipynb)**: Multi-page fit-width PDF viewer with local JBIG2/JPEG 2000 & CJK CMap decoding, collapsible outline tree, lazy page thumbnails, and pinch-to-zoom; pure client-side GB/T 33190 `.ofd` fixed-layout document & e-invoice reader with high-DPI canvas rendering, search, metadata, outlines, and electronic seals; Reader & Original `.docx` layout; `.pptx` deck reader; continuous-scroll & chaptered EPUB/MOBI/AZW3/FB2 reader with nested TOC, `Aa` typography settings, and illustration lightbox; collapsible `.xmind` mind maps; and JupyterLab-styled `.ipynb` notebooks.
- **Design, Camera RAW, 3D Models, Unreal Assets & Fonts (.psd / .raw / .dng / .cr2 / .cr3 / .nef / .arw / .orf / .raf / .rw2 / .tif / .3mf / .stl / .obj / .glb / .gltf / .ply / .fbx / .usdz / .usd / .dae / .3ds / .gcode / .blend / .uasset / .umap / .ttf / .otf / .woff2)**: Adobe `.psd` composite preview + live layer toggle/solo, Web Worker camera RAW & multi-page TIFF decoder, interactive WebGL 3D orbit/wireframe/cross-section/smooth-center inspector (with local Draco/Meshopt, Bambu `.3mf`, USD/USDZ, Collada `.dae`, Autodesk `.3ds`, 3D-printing `.gcode` toolpaths, and Web Worker Blender `.blend` base-mesh, UV, packed-texture, vertex-color & basic shader preview with clay fallback), Unreal Engine `.uasset`/`.umap` package inspector (embedded thumbnails, exports, imports, FNames & AssetRegistry tags), and live font waterfall preview.
- **Images, HEIC/HEIF, Audio, Video & Subtitles (.png / .jpg / .webp / .heic / .heif / .hif / .avif / .svg / .mp3 / .mp4 / .mkv / .webm / .avi / .ts / .m2ts / .flv / .wmv / .mpg / .vob / .rmvb / .srt / .vtt)**: Off-thread WebAssembly `.heic`/`.heif` decoder (`libheif` + `libde265`, including multi-frame bursts, ISO-BMFF Camera EXIF extraction, misnamed `.jpg` detection, and one-click PNG export), pinch-to-zoom, pan, rotate, flip, histogram/eyedropper inspector, and grid/light/dark backdrop for raster & `.svg` images, zero-copy multi-format video playback with in-browser fMP4 remux (`mediabunny`), WebCodecs, and `libav.js` WASM fallback (including AC-3/DTS audio tracks), and searchable `.srt`/`.vtt` subtitle timelines.
- **Archives, Hex/Binary, JSON, LOG, Markdown, Mermaid, LaTeX, Records & Code (.zip / .skill / .7z / .rar / .tar / .tar.gz / .tgz / .tar.bz2 / .tar.xz / .tar.zst / .gz / .bz2 / .xz / .zst / .cab / .bin / .exe / .elf / .wasm / .md / .mmd / .mermaid / .tex / .latex / 40+ code languages)**: Encrypted archive unlock & WASM extraction (`libarchive.js` + `fzstd`), read-only virtualized Hex + ASCII Inspector with 50+ magic-byte signatures, LE/BE Data Inspector, printable Strings, Shannon entropy + CRC32/SHA-256 Overview, and one-click misnamed format switching; virtualized JSON tree/table; grouped log traces; GFM + KaTeX math + Mermaid Markdown diagrams; interactive zoomable `.mmd`/`.mermaid` preview with SVG/PNG export; lightweight `.tex`/`.latex` academic reader with outline, KaTeX equations, theorems, tables & citations; formatted `.eml`/`.ics`/`.vcf`/`.mhtml`; Web Worker code formatting (`Shift+Alt+F`); and sandboxed HTML preview.

## Safety Filtering & Dynamic Limits

Before loading a full file into memory, the viewer skips folders and macOS `.DS_Store` metadata and adapts soft warning limits and hard memory caps dynamically with `navigator.deviceMemory`, JS heap quota, and viewport form factor—heavy payloads trigger an **Open anyway** confirmation prompt instead of failing silently. Unknown binaries and executables (`.exe`, `.dll`, `.elf`, `.wasm`, `.bin`, etc.) are never executed and instead stream zero-copy from `Blob` storage into the read-only Hex / Binary Inspector alongside PDF, raster/RAW/TIFF images, audio, video, 3D models, and PSD.

## Shortcuts & Extras

- `⌘/Ctrl + K`: Command Palette, quick workspace file switcher & open remote URLs (`?url=...` / `?sample=...`)
- `⌘/Ctrl + O` / `⌘/Ctrl + V`: Open files or paste clipboard content
- `⌘/Ctrl + Shift + O` / Drag Folder: Open a local directory into a Typora-style single-rail `Files | Contents` sidebar with italic single-click preview tabs
- `⌘/Ctrl + B`: Show/hide folder sidebar when a directory is open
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
