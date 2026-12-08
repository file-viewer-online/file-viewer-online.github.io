# Changelog

All notable refinements, format improvements, and fixes to **File Viewer Online** are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [1.1.0] — 2026-12-08

Focused on dataset inspection, distraction-free reading, multi-tab ergonomics, and brand consistency.

### Added
- **Parquet Embedded Image & Vision Dataset Support**:
  - Automatic detection of embedded binary images (**PNG, JPEG, WebP, GIF, BMP, AVIF, SVG**) in Hugging Face `datasets.Image` structs (`{ bytes, path }`), raw `BYTE_ARRAY` columns, `LIST`-encoded byte arrays, and Base64 data URIs.
  - Lazy-loaded inline image thumbnails inside the virtualized table with automatic row-height scaling and leak-free `blob:` URL cleanup on tab switch/unmount.
  - **`Table | Gallery` view toggle** (shown only when images are present) with responsive card grids and incremental `Load more` paging.
  - **Full-screen image lightbox** with `← / →` row navigation, row field caption strip, and original-file `Download`.
  - **Row Detail Drawer upgrades**: full-width image previews with `Save image` action, plus automatic multi-line pretty-printing for nested JSON struct cells.
- **Full-Screen Focus Mode & Unified Sidebar Controls**:
  - One-click **Hide header & toolbar** button in the top bar (plus `Shift+F`, Command Palette `⌘K`, and `Esc` / `/` auto-restore), freeing ~94 px of vertical viewing space across all 23+ viewers.
  - Consistent collapse buttons inside sidebar headers and quiet floating edge expand handles across Markdown, DOCX, PPTX, Jupyter Notebook, PDF, E-Book, Image Inspector, 3D Parts, PSD Layers, Code Symbols, and SQLite Tables (newly collapsible).
  - Mobile-first Focus ergonomics: symmetric `38×38` translucent corner buttons respecting `env(safe-area-inset-*)`, safe top clearance at scroll `y = 0`, and zero floating clutter while the toolbar is visible.
- **Multi-Tab Discoverability**:
  - Subtle borderless **`+` New Tab** button right after the last open tab on desktop (`> 768px`), switching to the dropzone/URL/sample launcher while keeping all open tabs intact (hidden on mobile to avoid duplicating the primary Open button).
- **Brand & Social Preview Polish**:
  - Unified TopBar SVG brand mark matching `favicon.svg`, package name aligned to `file-viewer-online`, and a crisp `1200×630` OpenGraph / Twitter card (`public/og-card.png`).

### Fixed
- **Parquet Binary Corruption**: Switched `hyparquet` to `utf8: false` so untagged binary `BYTE_ARRAY` image columns are no longer corrupted into replacement-character UTF-8 strings while `UTF8` / `STRING` columns still decode normally.
- **Parquet Nested `BigInt` Structs**: Replaced naive `JSON.stringify` with a `BigInt`-safe, binary-aware serializer so nested struct columns render clean JSON instead of falling back to `[object Object]`.
- **Legacy Metadata Cleanup**: Removed leftover `DropView` description on the GitHub repository and added 13 discoverability topics.

---

## [1.0.0] — 2026-12-07

First stable release of **File Viewer Online** — a pure client-side, zero-upload universal file viewer for 50+ formats running 100% locally in the browser.

### Highlights
- **Spreadsheets & Data**: Streaming Web Worker CSV/TSV engine for multi-megabyte tables, Excel (`.xlsx`, `.xlsm`, BIFF8 `.xls`), `.ods`, `.parquet`, formula evaluation, hyperlinks, inline cell editing with undo, and CSV/TSV/JSON export.
- **PDF Reader**: Multi-page fit-width `pdfjs-dist` rendering on desktop and mobile, collapsible outline/bookmark tree, `IntersectionObserver` lazy page thumbnails, search, and two-finger pinch-to-zoom.
- **E-Book Reader (`.epub`, `.mobi`, `.azw`, `.azw3`, `.kf8`, `.prc`, `.fb2`)**: Default continuous-scroll reading with progressive chapter hydration, single-chapter mode toggle, nested TOC, `Aa` typography popover (Paper/Sepia/Night, CJK-tuned Serif/Sans, font size, line spacing, page width), internal link navigation, SVG cover handling, and illustration lightbox.
- **Documents, Markdown & Notebooks**: Reader & Original `.docx` layouts, `.odt`/`.rtf`/`.doc`, `.pptx` slide decks, GitHub README-styled GFM + KaTeX Markdown, collapsible `.xmind` mind maps, and JupyterLab-styled `.ipynb` notebooks.
- **Design, Camera RAW, 3D, Media & DevTools**: `.psd` composite preview + live layer toggle/solo, Web Worker camera RAW & multi-page TIFF decoding, Three.js 3D viewer (`.3mf` incl. Bambu Production, `.stl`, `.obj`, `.glb`, `.gltf`, `.ply`, `.fbx` with local Draco/Meshopt), local WASM SQLite browser, HAR waterfall inspector, subtitles, fonts, code (40+ languages), and archives (`.zip`, `.skill`, `.tar`, `.tar.gz`, `.gz`).
- **Performance, Safety & Mobile**: PageSpeed Mobile 100/100/100/100, `~15 kB` gzip entry bundle, magic-byte safety filtering, adaptive device-memory limits, multi-touch pinch/pan gestures across viewers, single-row mobile toolbars, off-canvas drawers, and offline PWA caching (`sw.js` v10).
