# File Viewer Online

Pure client-side, zero-upload viewer for **CSV**, **Excel (.xlsx/.ods)**, **PDF**, **Word**, **PowerPoint (.pptx)**, **Images**, **Audio/Video**, **JSON**, **LOG**, **Markdown**, **Code**, and **ZIP** files, built for GitHub Pages (`https://file-viewer-online.github.io/`).

## Supported Formats

- **CSV / TSV / TAB & Spreadsheets (.xlsx / .xlsm / .ods)**: Multi-sheet workbooks, extracted sheet title banners, formula evaluation, percentage/date/currency number formatting, clickable hyperlinks, virtualized scrolling, sorting, double-click auto-fit columns, inline cell editing with undo, live column stats, row detail drawer, and CSV/TSV/JSON export.
- **PDF & Office Docs (.pdf / .docx / .odt / .rtf / .doc / .pptx)**: Inline PDF viewer with page estimates and printing, switchable **Reader** (with outline) and **Original** page layout for `.docx`, `.odt`/`.rtf` support, and a `.pptx` slide viewer with tables, embedded images, and speaker notes.
- **Images, Audio & Video**: Zoom, pan, rotate, flip, and grid/light/dark backdrop for `.png`, `.jpg`, `.webp`, `.gif`, `.bmp`, `.ico`, `.avif`, and `.svg`, plus playback speed (`0.5x–2x`) and looping for common audio and video formats.
- **JSON / JSONL, LOG & Markdown**: Virtualized collapsible tree, instant **Table** mode for object arrays, grouped log stack traces with regex search and inline JSON drawers, GFM + KaTeX math Markdown, and Print/PDF export.
- **Records, Code & Safe ZIP**: Formatted cards for `.eml`, `.ics`, and `.vcf`; syntax highlighting for 40+ languages; sandboxed HTML live preview; and a virtualized `.zip` archive browser (up to 50 MB) that filters out executable entries.

## Safety Filtering & Limits

Before loading a full file into memory, the viewer skips folders, executables/installers (`.exe`, `.msi`, `.dmg`, `.dll`, `.apk`, etc.), unsupported non-ZIP archives (`.rar`, `.7z`, `.tar.gz`), legacy `.xls`/`.ppt`, and disguised binary payloads via a 64 KB header check. Size caps: `50 MB` for `.zip`, `40 MB` for text/spreadsheets/docs, `80 MB` for PDF/images, and `150 MB` for audio/video.

## Shortcuts & Extras

- `⌘/Ctrl + K`: Command Palette & open remote URLs (`?url=...` / `?sample=...`)
- `⌘/Ctrl + O` / `⌘/Ctrl + V`: Open files or paste clipboard content
- `/`, `Enter`, `Shift+Enter`: In-viewer search and match navigation
- `?`: Keyboard shortcuts guide
- Local IndexedDB session persistence & desktop PWA OS file handler support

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
