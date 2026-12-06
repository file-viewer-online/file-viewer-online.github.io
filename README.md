# File Viewer Online

Pure client-side, zero-upload viewer for **CSV**, **Excel (.xlsx)**, **JSON**, **LOG**, **Word**, **Markdown**, **Code**, and **ZIP** files, built for GitHub Pages (`https://file-viewer-online.github.io/`).

## Supported Formats

- **CSV / TSV / TAB & Excel (.xlsx)**: Multi-sheet Excel workbooks, auto-detected delimiters and encodings (UTF-8 / UTF-16 / GB18030 / Windows-1252), virtualized scrolling, sorting, double-click auto-fit columns, inline cell editing with undo, live column stats, row detail drawer, and CSV/TSV/JSON export.
- **JSON / JSONL**: Virtualized collapsible tree, instant **Table** mode for object arrays, search with match jumping, JSONPath status bar, and Pretty/Minified/CSV export.
- **LOG / TXT**: Level filtering (double-click to solo), grouped stack traces, **Filter** or **Find-in-context** search with regex, quick jump to `ERROR`, expandable inline JSON payloads, and filtered `.log` download.
- **Word (.docx / .doc) & Markdown (.md)**: Switchable **Reader** (with table of contents) and **Original** page layout for `.docx`, GFM + KaTeX math + code copy for Markdown, live in-document search (`/`), HTML export, and Print/PDF layout.
- **Code, Config & ZIP**: Syntax-highlighted source/config/text files and an interactive ZIP archive browser to filter, open archived files directly in new tabs, or download individual entries.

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
