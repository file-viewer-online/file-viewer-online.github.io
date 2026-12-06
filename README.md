# File Viewer Online

Pure client-side, zero-upload viewer for **CSV**, **JSON**, **LOG**, **Word**, and **Markdown** files, built for GitHub Pages (`https://file-viewer-online.github.io/`).

## Supported Formats

- **CSV / TSV / TAB**: Auto-detects delimiter (`,`, `Tab`, `;`, `|`) and encoding (UTF-8 / UTF-16 / GB18030 / Windows-1252) with virtualized scrolling, sorting, column resizing, search, and a row detail drawer.
- **JSON / JSONL**: Collapsible structure tree and formatted raw view, search with auto-expanded matches, and one-click JSONPath or value copy.
- **LOG / TXT**: Level filtering (`FATAL` / `ERROR` / `WARN` / `INFO` / `DEBUG` / `TRACE`), grouped stack traces, regex search, jump to previous/next `ERROR`, and expandable inline JSON payloads.
- **Word (.docx / .doc)**: Switchable **Reader** view (with table of contents) and **Original** page layout view for `.docx`, plus best-effort text extraction for legacy `.doc` files.
- **Markdown (.md / .markdown)**: GitHub Flavored Markdown, frontmatter summary, syntax highlighting with copy buttons, KaTeX math, and a sticky outline.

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
