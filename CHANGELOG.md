# Changelog

All notable refinements, format improvements, and fixes to **File Viewer Online** are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [1.6.0] — 2026-12-12

Off-thread WebAssembly HEIC/HEIF image decoding with EXIF metadata, multi-frame bursts, and PNG export, plus deterministic media teardown, persistent `<video>`/`<audio>` reuse, and slow-mount/SMB-friendly folder indexing to eliminate UI freezes during video switching.

### Added
- **Off-Thread WebAssembly HEIC / HEIF Support (`heicWorker.ts`, `heicDecoder.ts`, `heicDetect.ts`, `ImageViewer.tsx`, `ZipViewer.tsx`)**:
  - Added client-side `.heic`, `.heif`, and `.hif` decoding powered by `libheif-js` (`1.23.7`) running in a dedicated Web Worker (`heicWorker.ts`), supporting zoom/pan/rotate, multi-frame burst/sequence page stepping, PNG export, and inline preview extraction inside archives (`ZipViewer`).
  - Extended ISO-BMFF magic-byte detection (`heic`, `heix`, `heim`, `heis`, `hevc`, `hevx`, `mif1`, `msf1`) across `fileDetect.ts`, `binaryInspector.ts`, `manifest.webmanifest`, and `exifParser.ts` (ISO/IEC 23008-12 Annex A.2.1 embedded EXIF parsing).
- **Deterministic Media Teardown & Recovery (`mediaTeardown.ts`, `MediaViewer.tsx`, `App.tsx`)**:
  - Added synchronous pre-switch media teardown (`resetMediaElement`: `pause()`, exit Picture-in-Picture, strip `<source>`/`src`/`srcObject`, `load()`, deferred `URL.revokeObjectURL` + `pagehide` flush) and `releaseActiveMedia()` / `restoreActiveMedia()` coordination so aborted, blocked, or boundary switches cleanly recover without leaving stale spinners.
  - Added non-blocking stage loading feedback (`.dv-video-loading-overlay`) and sidebar per-file loading spinner (`loadingFilePath` in `WorkspaceSidebar`).
- **MPEG-TS Stream Detection (`fileDetect.ts`, `fileGuard.ts`)**:
  - Added 188-byte MPEG-TS and 192-byte M2TS sync-byte detection (`isMpegTsMagicBytes`) plus binary-byte guards on text extensions so `.ts` video streams open safely as zero-copy binary streams instead of being parsed into RAM as TypeScript code, while preserving normal TypeScript `.ts` files.

### Changed
- **Persistent `<video>` / `<audio>` DOM Reuse & Debounced Switching (`MediaViewer.tsx`, `VideoOverlayControls.tsx`, `App.tsx`)**:
  - Reused persistent `<video>` and `<audio>` elements across same-kind tab/file switches (`key="media-video"` / `key="media-audio"`, `ViewerErrorBoundary` `resetKey={activeTab.id}`, and persistent `AudioContext` across audio track switches) with `preload="metadata"`, `80ms` rapid-switch settling, and active-source event guards.
  - Added `emptied` event handling and ref-stabilized auto-hide timers in `VideoOverlayControls`.
- **Deferred & Cancellable MP4 Codec Sniffing (`mp4CodecSniff.ts`, `MediaViewer.tsx`)**:
  - Deferred ISO-BMFF codec sniffing until after `loadedmetadata` (`scheduleCodecSniff`), lowered the `moov` cap from `8 MB` to `4 MB`, and wired `AbortSignal` checks before/after every `blob.slice().arrayBuffer()` read.
- **Adaptive Slow-Disk / SMB Folder Indexing (`folderWorkspace.ts`, `App.tsx`)**:
  - Added EMA directory-read latency tracking to `ProgressiveWorkspaceController`: slow mounts (`>= 120ms`) skip eager top-level subfolder preloading and throttle background BFS concurrency to `1`.
  - Added `setIndexingPaused(paused)` coordination so background BFS pauses automatically while media is loading/playing or a workspace file is opening without marking the folder `truncated`.
- **Expanded Media Streaming Guardrails & Legacy NAS Video Extensions (`fileGuard.ts`)**:
  - Raised zero-copy media soft/hard caps to `32 GB` / `128 GB`, classified legacy NAS video containers (`.avi`, `.flv`, `.wmv`, `.mpg`, `.mpeg`, `.m2ts`, `.mts`, `.vob`, `.rmvb`, `.divx`, etc.) under zero-copy binary limits, and added `overrideCategory` support to `validateFilePreRead`.
- **Offline Service Worker (`sw.js` v25)**: Updated cache versions through `fvo-shell-v25` / `fvo-assets-v25`.

### Fixed
- **Eliminated UI Freezes When Switching Mounted / SMB Folder Videos**: Prevented Chromium `WebMediaPlayer` buildup, concurrent SMB directory scans, double-click duplicate `entry.getFile()` calls, and uncancellable header/box reads from stalling playback or locking the interface when rapidly switching network-mounted videos.

---

## [1.5.0] — 2026-12-12

Folder album navigation with floating Previous/Next controls and arrow-key shortcuts, plus a progressive shallow-first folder workspace engine with on-click lazy subfolder loading and background Breadth-First indexing.

### Added
- **Floating Folder Previous / Next Navigation & Album Shortcuts (`App.tsx`, `WorkspaceSidebar.tsx`, `ShortcutsModal.tsx`)**:
  - Added subtle circular Previous (`<`) and Next (`>`) floating stage buttons inside `.dv-ws-stage` whenever a multi-file folder workspace item is active, reusing preview tabs so stepping through photo albums does not spawn extra tabs.
  - Added keyboard stepping across folder files: `←` / `→` directly switches previous/next files when viewing images or PSDs, and `Alt + ←` / `Alt + →` switches across all file types (documented in the `?` Shortcuts guide).
  - Synced virtualized `WorkspaceSidebar` scrolling (`scrollToIndex`) and ancestor folder auto-expansion so the active file stays visible as you step across files and subfolders, and automatically lazy-loads unloaded adjacent subfolders on demand during cross-folder stepping (`listWorkspaceNavTargets`).
- **Progressive Shallow-First Folder Loading & On-Click Lazy Subfolders (`ProgressiveWorkspaceController`, `folderWorkspace.ts`)**:
  - **Instant Shallow Open**: `showDirectoryPicker()` and folder drag-and-drop now mount immediately after reading only the root directory (and top-level subfolders when `<= 8`), displaying all outer folders and root files within milliseconds instead of blocking on a full recursive scan.
  - **On-Click Priority Lazy Loading**: Unindexed subfolders retain directory handles (`loadState: 'unloaded' | 'loading' | 'loaded'`) and load immediately on click—preempting the background queue and remaining interactive even past the automatic indexing threshold. Empty subfolders are preserved and display an `Empty folder` row when expanded.
  - **Background Breadth-First (BFS) Indexing**: Quietly indexes deeper directory levels in strict outer-to-inner BFS batches (`50,000` automatic threshold, with an `Index remaining subfolders` action in the folder menu and automatic cancellation on folder switch/close).

### Changed
- **Zero-Prestat Drag-and-Drop & Natural Numeric Sorting (`folderWorkspace.ts`)**:
  - Deferred `FileSystemFileEntry.file()` resolution in drag-and-drop workspaces until a file is actually opened (`getFile()`), eliminating thousands of serial upfront filesystem stat calls during folder drops.
  - Upgraded directory and file ordering to natural numeric collation (`Intl.Collator` with `numeric: true`, e.g., `photo_2.png` before `photo_10.png`) and raised the `<input webkitdirectory>` fallback ceiling to `100,000` files sorted shallowest-depth-first so outer directories are never truncated.
- **Offline Service Worker (`sw.js` v23)**: Updated cache versions through `fvo-shell-v23` / `fvo-assets-v23`.

### Fixed
- **Eliminated Depth-First Folder Truncation**: Replaced the previous `5,000`-file depth-first cutoff—where a single deep subfolder could consume the entire quota and hide subsequent top-level folders—with shallow-first BFS discovery and first-class directory nodes.

---

## [1.4.0] — 2026-12-10

Typora-style local folder workspace with unified `Files | Contents` sidebar, smooth iPhone/mobile large-video playback, custom player controls with in-fullscreen landscape/portrait rotation, and mobile top-bar & XMind footer polish.

### Added
- **Typora-Style Local Folder Workspace (`WorkspaceSidebar`)**:
  - Open local folders via `showDirectoryPicker()`, `<input webkitdirectory>`, or drag-and-drop with a unified `Files | Contents` left rail (hosting PDF outlines, Markdown/DOCX TOCs, Code symbols, ZIP contents, SQLite tables, and 3D parts inside a single collapsible sidebar via `WorkspaceSidebarContext`).
  - Added preview vs. pinned tabs, live file filtering, and `Ctrl/Cmd + B` / `Ctrl/Cmd + Shift + O` shortcuts.
- **Custom Video Player Controls & In-Fullscreen Landscape/Portrait Rotation (`VideoOverlayControls`, `MediaViewer`)**:
  - Replaced native `<video controls>` with a lightweight auto-hiding overlay featuring Play/Pause, buffered & played scrubber with angle-aware pointer projection (`0°` / `+90°` / `-90°`), Mute/Volume, playback speed cycler (`0.5x`–`2x`), `Landscape`/`Portrait` toggle (`R`), `180°` hand-flip toggle, and container fullscreen (`F`).
  - Supports iPhone web fullscreen with rotated landscape playback even when iOS Portrait Orientation Lock is enabled, safe-area inset handling for Dynamic Island and Home Indicator, progressive OS container fullscreen + Android `screen.orientation.lock` when supported, and an optional iOS native player (`webkitEnterFullscreen`) fallback button.
- **MP4/MOV Video Codec Sniffing (`mp4CodecSniff.ts`)**:
  - Reads the first 128 KB of local MP4/MOV/M4V files to display H.264 / HEVC / VP9 / AV1 codec labels in the media stats pill and warn iOS users when a software-decoded codec may drop frames.

### Changed
- **Top-Right Layout Controls & Cleaner Sidebar Chrome**:
  - Moved the collapsible workspace sidebar toggle into the top-right layout button group alongside Focus Mode (`Hide header & toolbar`), removed the redundant bottom sidebar footer, and kept Focus Mode edge restore controls non-intrusive.
- **Mobile Navigation & XMind Status Bar Polish**:
  - Hid prominent `Open folder` buttons on narrow mobile screens (adapting mobile dropzone copy to `Tap to open a file`), while retaining capability-gated Command Palette access (`supportsDirectorySelection`) and synchronous `<input webkitdirectory>` triggering.
  - Balanced mobile top-bar proportions (`32×32` brand mark inside a `34×34` container matching `34×34` action buttons and `34px` tabs) and fixed right-edge padding/clipping around the active tab close (`×`) button.
  - Removed XMind's bottom-right floating node card (`.dv-xm-float-card`) and moved selected topic title, `Branch MD` copy action, links, notes, and keyboard hints into a compact bottom `.dv-status-bar` consistent with `CsvViewer`.
- **Offline Service Worker (`sw.js` v21)**: Updated cache versions through `fvo-shell-v21` / `fvo-assets-v21`.

### Fixed
- **Smooth Large-File Video Playback on iPhone / Mobile**:
  - Removed CSS `contain: layout paint style`, `transform: translateZ(0)`, `backface-visibility: hidden`, and `backdrop-filter` from the normal unrotated video stage so iOS WebKit preserves direct `AVPlayerLayer` hardware scanout.
  - Switched Apple mobile and `> 32 MB` media to `preload="metadata"`, preserved zero-copy `File` Blob URLs with explicit MIME typing, and removed `disableRemotePlayback`.

---

## [1.3.0] — 2026-12-09

Universal binary/Hex inspection, extended archives (7z/RAR/BZ2/XZ/Zstd/CAB), GPX route & elevation viewer, OFD fixed-layout documents, Unreal Engine `.uasset` inspector, lossless 64-bit JSON numbers, ephemeral zero-storage sessions, and smoother video playback.

### Added
- **Read-Only Binary / Hex Inspector (`BinaryViewer`)**:
  - Replaced hard blocking of `.bin`, `.exe`, `.dll`, `.elf`, `.wasm`, `.msi`, `.dmg`, and unknown binaries with safe, zero-copy `Blob`-paged Hex + ASCII inspection (`8`/`16`/`32` bytes per row), `0x` offset jump, and ASCII/Hex byte search.
  - Added 50+ magic-byte header signatures (`detectBinarySignature`), LE/BE Data Inspector (`u8`–`u64`, `i8`–`i64`, `f32`/`f64`), printable ASCII `Strings` extractor, Shannon entropy + byte distribution histogram + CRC32/SHA-256 `Overview`, and one-click misnamed format switching.
- **Extended Archive Formats (`.7z`, `.rar`, `.tar.bz2`/`.tbz2`/`.bz2`, `.tar.xz`/`.txz`/`.xz`, `.tar.zst`/`.tzst`/`.zst`, `.cab`)**:
  - Integrated lazy-loaded `libarchive.js` WASM Web Worker (no `SharedArrayBuffer` / COOP-COEP required, offline-cached in `sw.js` `v14`) plus bundled `fzstd` fast path for Zstandard archives.
  - Added inline encrypted-archive password unlock and updated category filtering in `ZipViewer`, while preserving `.blend` Zstd scene routing to `Model3DViewer`.
- **GPX GPS Track & Elevation Viewer (`.gpx`)**:
  - Pure client-side GPX 1.0/1.1 XML parser (`gpxParser.ts`) and interactive `GpxViewer` with Web Mercator Canvas route map (optional OSM tiles with silent offline grid fallback, elevation/speed color gradients), synced SVG elevation profile scrubbing, track/waypoint sidebar, and GeoJSON/CSV/GPX exports.
- **OFD Fixed-Layout Document Reader (`.ofd`, GB/T 33190)**:
  - Pure client-side OFD parser (`ofdParser.ts`) and high-DPI Canvas `OfdViewer` supporting `OFD.xml`, `DocInfo`/`CustomDatas`, `TemplatePage` layers, embedded fonts, `TextObject` (including `g N v` `DeltaX`/`DeltaY`), `PathObject` (including elliptical arcs `A`), `ImageObject` with `CTM` + `Boundary` clipping, outlines, annotations, electronic seals (`Signs`), full-text search, copy, and PNG export.
- **Unreal Engine Asset Inspector (`.uasset`, `.umap`)**:
  - Pure client-side binary package parser (`uassetParser.ts`) and lazy-loaded `UAssetViewer` supporting Unreal Engine 4 (4.0–4.27) and Unreal Engine 5 (5.0–5.7+) packages (including heuristic layout inference and honest notices for unversioned cooked packages whose payloads live in companion `.uexp`/`.ubulk` files).
  - Displays package summary (Engine version, UE4/UE5 format versions, Editor vs Cooked mode, GUID/IoHash, flags), embedded `FObjectThumbnail` preview gallery (PNG/JPEG/WebP and raw BGRA8 with one-click Save), searchable & virtualized `Exports`, `Imports` dependency table, `NameMap` (`FName`) table, `AssetRegistry` metadata tags, Soft Package References, and one-click JSON summary export.

### Changed
- **Zero-Storage Ephemeral Sessions**: Removed IndexedDB file caching (`fvo-db`) and automatically purge legacy stored session data on startup, ensuring opened files remain strictly in browser tab memory and clear immediately when refreshing or closing Chrome (FAQ and README copy updated to match).
- **Offline Service Worker (`sw.js` v14)**: Bumped cache version to `v14` and added cache-first offline support for local `/libarchive/` WASM decoder assets.

### Fixed
- **Lossless 64-Bit JSON Integer Precision & Clearer CSV Export**: Preserved exact large integer and decimal tokens (such as 64-bit Snowflake IDs `> 2^53 - 1`) across `JsonViewer`, `codeFormatCore`, `CsvViewer`, `HarViewer`, `ZipViewer`, `SqliteViewer`, and `LogViewer` via `losslessJson.ts`; kept the `JsonViewer` Raw tab showing unmodified text with `Download original JSON`; clarified the `CsvViewer` Export menu into explicit `Filtered (x / y rows)` vs `All rows (y)` sections.
- **Video Decoding, Streaming & Playback Smoothness**:
  - Added direct HTTP Byte-Range URL streaming (`streamUrl`) for remote videos opened via `?url=` or Command Palette (sniffing only the first 64 KB header before aborting the probe fetch), and extended zero-copy `File` object URL streaming to `.mkv`/`.3gp`/`.3g2` and sniffed binary media without `.slice()` re-wrapping.
  - Updated `<video>` stage styling to unlock hardware video overlay promotion (`border-radius: 0`, `box-shadow: none`, GPU layer hint, `contain: layout paint style`), added deterministic hardware video decoder teardown on tab switch/unmount (`pause()`, `removeAttribute('src')`, `load()`), `fastSeek` scrubbing, playback position resume, and zero-overhead dropped-frame diagnostics.

---

## [1.2.0] — 2026-12-08

Major 3D expansion (Blender `.blend` with materials & packed textures, USDZ, Collada, 3DS, G-Code), non-blocking multi-language Code Formatter, scanned/CJK PDF decoding, and instant tab switching.

### Added
- **Blender Scene & Basic Material Preview (`.blend`, `.blend1`, `.blend2`)**:
  - Pure client-side, lazy-loaded Web Worker SDNA binary parser (`blendCore.ts`, `blendWorker.ts`, `blendParser.ts`) supporting uncompressed, Zstd (Blender 3.0+), and Gzip (Blender 2.x) `.blend` files across Blender 2.7–5.x (12-byte classic headers and 17-byte `LargeBHead8` headers).
  - Extracts static base meshes (`AttributeStorage`, `CustomData`, and legacy `MVert`/`MPoly`/`MLoop`), UV maps, Vertex Colors (`Color Attributes` / `MLoopCol` on Point & Corner domains), object transforms & parenting, embedded `TEST` thumbnails, and scene inventory counts.
  - Supports packed image textures (`Image.packedfile` / `packedfiles`), basic shader node graphs (`ShaderNodeOutputMaterial`, `Principled BSDF`, `Diffuse`/`Glossy`/`Emission`/`Glass`, `MixShader`/`Transparent`, PBR `ShaderNodeGroup`, `RGB`/`Value`/`NormalMap`/`HueSaturation`/`AmbientOcclusion`), Alpha & Emission, and automatic neutral clay-material fallback whenever textures are external or shader nodes are unsupported.
- **Additional 3D Formats (Zero New Dependencies)**:
  - **USD / USDZ (`.usdz`, `.usda`, `.usdc`, `.usd`)**: Lazy-loaded `USDLoader` supporting ASCII USDA, binary USDC Crate, and USDZ packages with embedded textures, preserved `upAxis`, and animations.
  - **Collada (`.dae`)**: Lazy-loaded `ColladaLoader` preserving `Z_UP` orientation, unit scaling, animations, and offline-safe texture fallback.
  - **Autodesk 3DS (`.3ds`)**: Lazy-loaded `TDSLoader` with Z-Up default orientation, automatic vertex normals, and offline texture fallback.
  - **3D Printing G-Code (`.gcode`, `.gco`)**: Lazy-loaded `GCodeLoader` with `Parts` toggling (`Extrusion Path` vs `Travel Moves`), adaptive high-contrast line colors, automatic `mm`/`in` unit detection, segment stats, and horizontal `Slice` clipping.
- **3D Smooth Center / Frame Selected & Visible Objects**:
  - Soloing a part in the `Parts` sidebar (or hiding siblings down to a single visible object) smoothly glides the camera to center that object, updating bounding box & camera presets (`Iso / Front / Top / Right / Left / Back`); exiting Solo or clicking `Show all` smoothly reframes the full scene.
  - Added a **Center visible object** crosshair button in the viewport HUD and `F` shortcut (keeping `Shift+F` reserved for Focus mode), with active-row highlighting for the soloed part.
- **Multi-Language Code Formatter (`Format` / `Formatted`)**:
  - One-click non-blocking Web Worker beautifier in `CodeViewer` (`Shift+Alt+F`) supporting JavaScript, TypeScript, JSX/TSX, CSS/SCSS/LESS, HTML/XML/SVG, JSON/JSONC, SQL, and C-like brace languages via lazy-loaded `js-beautify` plus a built-in SQL formatter.
  - Automatic minified-file detection highlights `Format` on single-line or bundled `.js` / `.css` files, caches formatted output per tab across switches, and wires Search, Go to Line, Symbol Outline, Copy, and Download to the formatted view.

### Fixed
- **Smooth, Instant Tab Switching Across All Viewers (Including `.blend` & Minified Code)**:
  - Decoupled active-tab tracking (`localStorage`) from heavy IndexedDB session persistence so clicking between tabs no longer re-serializes up to 20 MB of `ArrayBuffer`s on the main thread.
  - Moved `.blend` decompression and SDNA parsing into a Web Worker with `WeakMap` parsed-scene caching, `AbortController` cancellation on tab switch, 1-frame paint yield, deferred `RoomEnvironment` PMREM generation, and explicit `WEBGL_lose_context` cleanup on unmount.
  - Deferred `CodeViewer` syntax highlighting off the synchronous render path with an LRU cache and oversized-minified-line guard, and added `WeakMap` caching to `decodeBuffer` and `MarkdownViewer`.
- **PDF Reader Blank Pages on Scanned & CJK PDFs**: Bundled `pdfjs-dist` local runtime decoders (`wasmUrl`: `jbig2.wasm`, `openjpeg.wasm`, `qcms_bg.wasm` + `iccUrl`), Adobe CJK `cmaps`, and `standard_fonts` via a Vite plugin—all fetched strictly on demand with zero initial bundle overhead—plus a `4096 px` max canvas edge safeguard.
- **3D Viewer Shading, Wireframe & Focus HUD Layout**: Fixed a stale closure in `Model3DViewer` when toggling `Wire`/`Slice`, added complete GPU texture disposal on unmount, and offset `.dv-3d-hud-top` cleanly beside (desktop) / below (mobile) the Focus mode `Show bar` button while hiding `.dv-blend-bar` in Focus mode.
- **TopBar Tab Cursor & Hover Behavior**: Added `cursor: pointer` and `user-select: none` to inactive tabs and `cursor: default` with a stable active surface to the selected tab so hovering tab titles no longer shows a text-editing I-beam cursor.

---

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
