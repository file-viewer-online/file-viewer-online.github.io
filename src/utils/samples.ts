import type { FileKind } from '../types';

export interface SampleSpec {
  id: string;
  name: string;
  kind: FileKind;
  subtitle: string;
  featured?: boolean;
}

export const SAMPLE_SPECS: SampleSpec[] = [
  { id: 'csv', name: 'sales.csv', kind: 'csv', subtitle: '120 rows' },
  { id: 'xlsx', name: 'budget.xlsx', kind: 'xlsx', subtitle: '2 sheets' },
  { id: 'pdf', name: 'sample.pdf', kind: 'pdf', subtitle: '1-page PDF' },
  { id: 'docx', name: 'report.docx', kind: 'docx', subtitle: 'Word layout' },
  { id: 'pptx', name: 'slides.pptx', kind: 'pptx', subtitle: '3 slides' },
  { id: 'json', name: 'config.json', kind: 'json', subtitle: 'Nested config' },
  { id: 'md', name: 'guide.md', kind: 'markdown', subtitle: 'GFM & math' },
  { id: 'log', name: 'gateway.log', kind: 'log', subtitle: 'Levels & traces' },
  { id: 'notebook', name: 'notebook.ipynb', kind: 'notebook', subtitle: 'Jupyter cells', featured: false },
  { id: 'xmind', name: 'mindmap.xmind', kind: 'xmind', subtitle: 'Topic tree', featured: false },
  { id: 'stl', name: 'cube.stl', kind: 'model3d', subtitle: '3D mesh', featured: false },
  { id: 'srt', name: 'captions.srt', kind: 'subtitle', subtitle: 'Timecoded cues', featured: false },
  { id: 'har', name: 'network.har', kind: 'har', subtitle: 'HTTP waterfall', featured: false },
];

function buildCsvSample(): string {
  const regions = ['North America', 'Europe', 'Asia Pacific', 'Latin America', 'Middle East'];
  const products = [
    'Team Workspace Pro',
    'Cloud Analytics Engine',
    'Archive Storage 10TB',
    'API Gateway Standard',
    'Live Log Search Add-on',
  ];
  const statuses = ['Delivered', 'Delivered', 'Delivered', 'Pending', 'Refunded'];
  const owners = ['Alex Morgan', 'Elena Vance', 'Marcus Chen', 'Priya Nair', 'Sam Rivera', 'Claire Brooks'];

  const lines = ['Order ID,Order Date,Region,Product,Notes,Qty,Unit Price ($),Total ($),Status,Owner'];
  for (let i = 1; i <= 120; i += 1) {
    const id = `ORD-2026-${String(1000 + i)}`;
    const month = String(((i - 1) % 12) + 1).padStart(2, '0');
    const day = String(((i * 3) % 28) + 1).padStart(2, '0');
    const region = regions[i % regions.length];
    const product = products[i % products.length];
    const qty = ((i * 7) % 15) + 1;
    const price = [128, 360, 98, 240, 155][i % 5];
    const total = qty * price;
    const status = statuses[i % statuses.length];
    const owner = owners[i % owners.length];
    const note =
      i % 4 === 0
        ? `"Include VAT invoice, send receipt to ops-${i}@example.com"`
        : i % 5 === 0
        ? '"Priority US-East deployment, billed quarterly"'
        : 'Standard terms';
    lines.push(
      `${id},2026-${month}-${day},${region},${product},${note},${qty},${price},${total},${status},${owner}`
    );
  }
  return lines.join('\n');
}

function buildJsonSample(): string {
  return JSON.stringify(
    {
      service: 'file-viewer-online',
      version: '3.0.0',
      environment: 'production',
      zeroUploadPolicy: true,
      maintainer: {
        team: 'Web Tools',
        contact: 'hello@file-viewer-online.github.io',
        onCallRotation: ['Alex', 'Elena', 'Marcus'],
      },
      formats: [
        { kind: 'csv', maxPreviewRows: 500000, autoDetectDelimiter: true, virtualized: true },
        { kind: 'xlsx', sheets: true, formulas: true, hyperlinks: true, supportOds: true },
        { kind: 'pdf', nativeEmbed: true, printSupport: true },
        { kind: 'pptx', slides: true, notes: true, tables: true },
        { kind: 'image', formats: ['png', 'jpg', 'webp', 'gif', 'svg', 'avif'], zoomPan: true },
        { kind: 'json', supportJsonl: true, expandDepth: 2, highlightSyntax: true },
        { kind: 'log', levels: ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG'], stackGrouping: true },
        { kind: 'docx', modes: ['reader', 'original'], supportOdtRtf: true },
        { kind: 'markdown', gfm: true, math: 'katex', tocSticky: true },
      ],
      safetyGuard: {
        blockExecutables: true,
        blockBinaries: true,
        zipMaxMegabytes: 50,
      },
    },
    null,
    2
  );
}

function buildLogSample(): string {
  return [
    '2026-12-06T07:10:02.114Z [INFO] gateway.bootstrap - Starting File Viewer Online static edge router v3.0.0',
    '2026-12-06T07:10:02.289Z [DEBUG] config.loader - Loaded 15 format viewers (lazy chunks enabled)',
    '2026-12-06T07:10:03.004Z [INFO] pwa.cache - ServiceWorker activated {"cache":"fvo-v5","offlineReady":true}',
    '2026-12-06T07:11:15.420Z [WARN] encoding.detector - Non-UTF8 byte sequence detected in local stream; switching decoder to GB18030',
    '2026-12-06T07:11:18.902Z [INFO] csv.parser - Parsed 120 rows in 4.2ms {"delimiter":",","columns":10,"encoding":"GB18030"}',
    '2026-12-06T07:12:41.557Z [ERROR] docx.preview - Failed to resolve embedded font "CustomSerif-Regular"; falling back to system serif',
    '  at FontResolver.resolve (src/utils/docParser.ts:48:15)',
    '  at async renderOriginalLayout (src/viewers/DocViewer.tsx:92:9)',
    '  at async handleTabOpen (src/App.tsx:164:5)',
    '2026-12-06T07:13:02.011Z [INFO] markdown.render - Rendered document with 6 headings and 2 math blocks',
    '2026-12-06T07:13:45.678Z [WARN] file.guard - Skipped installer.exe before reading bytes (executable blocked)',
    '2026-12-06T07:14:10.319Z [ERROR] worker.pool - Parse timeout while scanning malformed CSV quote at line 8421',
    '  Caused by: UnterminatedQuotedFieldError: Expected closing quote before EOF',
    '    at PapaScanner.nextToken (vendor/papaparse.js:1120:23)',
    '    at parseCsvBuffer (src/utils/csvParser.ts:37:12)',
    '2026-12-06T07:14:12.005Z [DEBUG] telemetry.noop - Zero-upload mode active: 0 bytes transmitted to network',
    '2026-12-06T07:15:00.880Z [INFO] session.ready - Workspace idle, waiting for file drop or paste',
  ].join('\n');
}

function buildMarkdownSample(): string {
  return `---
title: File Viewer Online — Architecture Overview
author: Web Tools
updated: 2026-12-06
status: Production Ready
---

# File Viewer Online — Architecture Overview

**File Viewer Online** is a client-side multi-format file inspector that runs entirely in your browser tab. Files never leave your device, while executables and unsupported binary payloads are automatically filtered before full memory reads.

> Why: Opening spreadsheets, PDFs, Office decks, logs, or configs shouldn't require uploading private data to third-party servers. Drop a file in the tab and inspect it immediately.

## 1. Supported Formats & Engines

| Format | Core Engine | Key Features | Privacy |
| :--- | :--- | :--- | :--- |
| **CSV / Excel / ODS** | PapaParse + Custom OOXML | Multi-sheet, formulas, hyperlinks, sorting, cell edits | 100% Local |
| **PDF** | Native Browser PDF | Page count, zoom, text selection, search & print | 100% Local |
| **Word / ODT / RTF** | Mammoth + docx-preview | Switchable **Reader** outline and **Original** pages | 100% Local |
| **PowerPoint (.pptx)** | Custom OOXML Parser | Slide outline, tables, embedded images & speaker notes | 100% Local |
| **Images / Audio / Video** | Native Canvas & Media | Zoom/pan/rotate, playback speed, loop & metadata | 100% Local |
| **JSON / LOG / Code / ZIP** | Virtualized Tree & Highlight | 40+ languages, HTML sandbox preview, safe ZIP (≤50 MB) | 100% Local |

## 2. Safety & Performance Guarantees

- [x] **Pre-read guard**: Executables (\`.exe\`, \`.dmg\`, \`.dll\`) and oversized files are rejected before reading into RAM
- [x] **Magic-byte sniffing**: Renamed binaries are caught in a 64 KB header sample check
- [x] **Light and dark themes**: Crisp neutral surfaces with accessible contrast in both modes

## 3. Syntax Highlighting Example

\`\`\`typescript
export async function validateAndOpen(file: File): Promise<void> {
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  console.info(\`Validated header (\${head.byteLength} B) for \${file.name}\`);
}
\`\`\`

## 4. Math Rendering (KaTeX)

Inline math: With viewport height $H$ and row height $h$, virtualization renders roughly $\\lceil H / h \\rceil + 2k$ DOM nodes.

Display math (Shannon entropy):

$$
H(X) = -\\sum_{i=1}^{n} p(x_i) \\log_2 p(x_i)
$$
`;
}

function buildPdfSampleBuffer(): ArrayBuffer {
  const streamLines = [
    'BT',
    '/F1 20 Tf',
    '64 712 Td',
    '(File Viewer Online - Sample PDF) Tj',
    '/F1 11 Tf',
    '0 -28 Td',
    '(100% client-side, zero-upload PDF inspection directly in your browser.) Tj',
    '0 -32 Td',
    '/F1 13 Tf',
    '(Key Highlights) Tj',
    '/F1 11 Tf',
    '0 -22 Td',
    '(- Supports CSV, XLSX/ODS, PDF, DOCX/ODT/RTF, PPTX, Images, Audio/Video, JSON, LOG, Code & ZIP) Tj',
    '0 -18 Td',
    '(- Executables and malformed binaries are filtered before full-buffer reads) Tj',
    '0 -18 Td',
    '(- Use the toolbar to print, download, or open this PDF in a full browser tab) Tj',
    'ET',
  ].join('\n');

  const encoder = new TextEncoder();
  const streamBytes = encoder.encode(streamLines);

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${streamBytes.byteLength} >>\nstream\n${streamLines}\nendstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n';
  const offsets: number[] = [0];
  let cursor = encoder.encode(header).byteLength;
  const bodyChunks: string[] = [header];

  for (const obj of objects) {
    offsets.push(cursor);
    bodyChunks.push(obj);
    cursor += encoder.encode(obj).byteLength;
  }

  const xrefOffset = cursor;
  const xrefLines = [
    `xref\n0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.slice(1).map((off) => `${String(off).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    'startxref',
    String(xrefOffset),
    '%%EOF\n',
  ];

  const fullPdf = bodyChunks.join('') + xrefLines.join('\n');
  return encoder.encode(fullPdf).buffer;
}

async function buildPptxArrayBuffer(): Promise<ArrayBuffer> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slides/slide3.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`
  );

  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide3.xml"/>
</Relationships>`
  );

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId1"/>
    <p:sldId id="257" r:id="rId2"/>
    <p:sldId id="258" r:id="rId3"/>
  </p:sldIdLst>
</p:presentation>`
  );

  zip.file(
    'ppt/slides/_rels/slide1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
</Relationships>`
  );

  zip.file(
    'ppt/notesSlides/notesSlide1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:bodyPr/><a:lstStyle/>
        <a:p><a:r><a:t>Welcome! Use the Slides outline button to jump quickly or toggle Notes at the top.</a:t></a:r></a:p>
      </p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:notes>`
  );

  zip.file(
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>File Viewer Online</a:t></a:r></a:p></p:txBody>
    </p:sp>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="3" name="Subtitle"/><p:cNvSpPr/><p:nvPr><p:ph type="subTitle"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Instant local inspection for spreadsheets, documents, PDFs, slides, images &amp; media.</a:t></a:r></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:sld>`
  );

  zip.file(
    'ppt/slides/slide2.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Format Coverage Summary</a:t></a:r></a:p></p:txBody>
    </p:sp>
    <p:graphicFrame>
      <a:graphic><a:graphicData>
        <a:tbl>
          <a:tr>
            <a:tc><a:txBody><a:p><a:r><a:t>Category</a:t></a:r></a:p></a:txBody></a:tc>
            <a:tc><a:txBody><a:p><a:r><a:t>Supported Formats</a:t></a:r></a:p></a:txBody></a:tc>
            <a:tc><a:txBody><a:p><a:r><a:t>Size Guard</a:t></a:r></a:p></a:txBody></a:tc>
          </a:tr>
          <a:tr>
            <a:tc><a:txBody><a:p><a:r><a:t>Tables &amp; Docs</a:t></a:r></a:p></a:txBody></a:tc>
            <a:tc><a:txBody><a:p><a:r><a:t>CSV, XLSX, ODS, DOCX, ODT, RTF, PPTX, MD</a:t></a:r></a:p></a:txBody></a:tc>
            <a:tc><a:txBody><a:p><a:r><a:t>Up to 40 MB</a:t></a:r></a:p></a:txBody></a:tc>
          </a:tr>
          <a:tr>
            <a:tc><a:txBody><a:p><a:r><a:t>PDF &amp; Images</a:t></a:r></a:p></a:txBody></a:tc>
            <a:tc><a:txBody><a:p><a:r><a:t>PDF, PNG, JPG, WebP, GIF, BMP, ICO, AVIF, SVG</a:t></a:r></a:p></a:txBody></a:tc>
            <a:tc><a:txBody><a:p><a:r><a:t>Up to 80 MB</a:t></a:r></a:p></a:txBody></a:tc>
          </a:tr>
          <a:tr>
            <a:tc><a:txBody><a:p><a:r><a:t>Archives &amp; Media</a:t></a:r></a:p></a:txBody></a:tc>
            <a:tc><a:txBody><a:p><a:r><a:t>ZIP (50 MB), MP3, WAV, MP4, WebM, MOV</a:t></a:r></a:p></a:txBody></a:tc>
            <a:tc><a:txBody><a:p><a:r><a:t>50 – 150 MB</a:t></a:r></a:p></a:txBody></a:tc>
          </a:tr>
        </a:tbl>
      </a:graphicData></a:graphic>
    </p:graphicFrame>
  </p:spTree></p:cSld>
</p:sld>`
  );

  zip.file(
    'ppt/slides/slide3.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Built-in Safety Guard</a:t></a:r></a:p></p:txBody>
    </p:sp>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:bodyPr/><a:lstStyle/>
        <a:p><a:pPr lvl="0"/><a:r><a:t>Blocks executables (.exe, .msi, .dmg, .apk) before reading buffers</a:t></a:r></a:p>
        <a:p><a:pPr lvl="0"/><a:r><a:t>Rejects disguised binary files via 64 KB magic-byte checks</a:t></a:r></a:p>
        <a:p><a:pPr lvl="0"/><a:r><a:t>Caps .zip archives at 50 MB and blocks unsafe executable entries inside ZIPs</a:t></a:r></a:p>
      </p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:sld>`
  );

  return zip.generateAsync({ type: 'arraybuffer' });
}

async function buildDocxArrayBuffer(): Promise<ArrayBuffer> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );

  zip.file(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:outlineLvl w:val="0"/><w:spacing w:before="240" w:after="120"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:outlineLvl w:val="1"/><w:spacing w:before="200" w:after="80"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr>
  </w:style>
</w:styles>`
  );

  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>2026 Q4 Tooling &amp; Performance Review</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>This sample demonstrates instant Word (.docx) viewing directly in your browser. Switch between </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>Reader</w:t></w:r>
      <w:r><w:t> and </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>Original</w:t></w:r>
      <w:r><w:t> mode in the toolbar to compare a responsive reading layout against the original paginated document.</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading2"/></w:pPr>
      <w:r><w:t>1. Key Metrics</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Moving parsing and rendering completely into the browser tab eliminated server round-trips and improved initial load speed across all file types:</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="8600" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="6" w:space="0" w:color="C8CFD9"/>
          <w:left w:val="single" w:sz="6" w:space="0" w:color="C8CFD9"/>
          <w:bottom w:val="single" w:sz="6" w:space="0" w:color="C8CFD9"/>
          <w:right w:val="single" w:sz="6" w:space="0" w:color="C8CFD9"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="DFE3EA"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="DFE3EA"/>
        </w:tblBorders>
      </w:tblPr>
      <w:tr>
        <w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Metric</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Previous</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Current</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Status</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Large table first render</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>3.8 s</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>0.12 s</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Improved</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Legacy CSV encoding errors</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>18.5%</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>0%</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Auto-detected</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Bytes uploaded to server</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>File size</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>0 B</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Local only</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading2"/></w:pPr>
      <w:r><w:t>2. Next Steps</w:t></w:r>
    </w:p>
    <w:p><w:r><w:t>• Keep offline Service Worker cache lightweight for fast repeat visits.</w:t></w:r></w:p>
    <w:p><w:r><w:t>• Continue optimizing regex search and inline JSON drawers for large log files.</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:i/></w:rPr><w:t>Note: This document was generated locally in memory by File Viewer Online.</w:t></w:r></w:p>
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`
  );

  return zip.generateAsync({ type: 'arraybuffer' });
}

async function buildXlsxArrayBuffer(): Promise<ArrayBuffer> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();

  const strings = [
    'Department',
    'Category',
    'Budget ($)',
    'Actual ($)',
    'Variance ($)',
    'Target Date',
    'Status',
    'Engineering',
    'Cloud Infrastructure',
    'On Track',
    'Product Design',
    'Research & Testing',
    'Marketing',
    'Demand Generation',
    'Under Budget',
    'Operations',
    'Security & Compliance',
    'Over Budget',
    'Support',
    'Tooling & Licenses',
    'Region',
    'Q1 ($)',
    'Q2 ($)',
    'Q3 ($)',
    'Q4 ($)',
    'North America',
    'Europe',
    'Asia Pacific',
    'Latin America',
  ];

  const sIdx = (str: string) => strings.indexOf(str);

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Q4 Summary" sheetId="1" r:id="rId1"/>
    <sheet name="Regional Spend" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`
  );

  zip.file(
    'xl/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
    <xf numFmtId="14" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`
  );

  const siXml = strings
    .map((s) => `<si><t>${s.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</t></si>`)
    .join('');
  zip.file(
    'xl/sharedStrings.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${siXml}</sst>`
  );

  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>${sIdx('Department')}</v></c>
      <c r="B1" t="s"><v>${sIdx('Category')}</v></c>
      <c r="C1" t="s"><v>${sIdx('Budget ($)')}</v></c>
      <c r="D1" t="s"><v>${sIdx('Actual ($)')}</v></c>
      <c r="E1" t="s"><v>${sIdx('Variance ($)')}</v></c>
      <c r="F1" t="s"><v>${sIdx('Target Date')}</v></c>
      <c r="G1" t="s"><v>${sIdx('Status')}</v></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>${sIdx('Engineering')}</v></c>
      <c r="B2" t="s"><v>${sIdx('Cloud Infrastructure')}</v></c>
      <c r="C2"><v>84000</v></c>
      <c r="D2"><v>81250</v></c>
      <c r="E2"><v>2750</v></c>
      <c r="F2" s="1"><v>46356</v></c>
      <c r="G2" t="s"><v>${sIdx('On Track')}</v></c>
    </row>
    <row r="3">
      <c r="A3" t="s"><v>${sIdx('Product Design')}</v></c>
      <c r="B3" t="s"><v>${sIdx('Research & Testing')}</v></c>
      <c r="C3"><v>32000</v></c>
      <c r="D3"><v>29400</v></c>
      <c r="E3"><v>2600</v></c>
      <c r="F3" s="1"><v>46360</v></c>
      <c r="G3" t="s"><v>${sIdx('Under Budget')}</v></c>
    </row>
    <row r="4">
      <c r="A4" t="s"><v>${sIdx('Marketing')}</v></c>
      <c r="B4" t="s"><v>${sIdx('Demand Generation')}</v></c>
      <c r="C4"><v>58000</v></c>
      <c r="D4"><v>60900</v></c>
      <c r="E4"><v>-2900</v></c>
      <c r="F4" s="1"><v>46371</v></c>
      <c r="G4" t="s"><v>${sIdx('Over Budget')}</v></c>
    </row>
    <row r="5">
      <c r="A5" t="s"><v>${sIdx('Operations')}</v></c>
      <c r="B5" t="s"><v>${sIdx('Security & Compliance')}</v></c>
      <c r="C5"><v>45000</v></c>
      <c r="D5"><v>44100</v></c>
      <c r="E5"><v>900</v></c>
      <c r="F5" s="1"><v>46375</v></c>
      <c r="G5" t="s"><v>${sIdx('On Track')}</v></c>
    </row>
    <row r="6">
      <c r="A6" t="s"><v>${sIdx('Support')}</v></c>
      <c r="B6" t="s"><v>${sIdx('Tooling & Licenses')}</v></c>
      <c r="C6"><v>26500</v></c>
      <c r="D6"><v>24850</v></c>
      <c r="E6"><v>1650</v></c>
      <c r="F6" s="1"><v>46380</v></c>
      <c r="G6" t="s"><v>${sIdx('Under Budget')}</v></c>
    </row>
  </sheetData>
</worksheet>`
  );

  zip.file(
    'xl/worksheets/sheet2.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>${sIdx('Region')}</v></c>
      <c r="B1" t="s"><v>${sIdx('Q1 ($)')}</v></c>
      <c r="C1" t="s"><v>${sIdx('Q2 ($)')}</v></c>
      <c r="D1" t="s"><v>${sIdx('Q3 ($)')}</v></c>
      <c r="E1" t="s"><v>${sIdx('Q4 ($)')}</v></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>${sIdx('North America')}</v></c>
      <c r="B2"><v>112400</v></c>
      <c r="C2"><v>118900</v></c>
      <c r="D2"><v>124500</v></c>
      <c r="E2"><v>131200</v></c>
    </row>
    <row r="3">
      <c r="A3" t="s"><v>${sIdx('Europe')}</v></c>
      <c r="B3"><v>78200</v></c>
      <c r="C3"><v>81500</v></c>
      <c r="D3"><v>84900</v></c>
      <c r="E3"><v>89400</v></c>
    </row>
    <row r="4">
      <c r="A4" t="s"><v>${sIdx('Asia Pacific')}</v></c>
      <c r="B4"><v>64300</v></c>
      <c r="C4"><v>69800</v></c>
      <c r="D4"><v>74200</v></c>
      <c r="E4"><v>79100</v></c>
    </row>
    <row r="5">
      <c r="A5" t="s"><v>${sIdx('Latin America')}</v></c>
      <c r="B5"><v>24800</v></c>
      <c r="C5"><v>26400</v></c>
      <c r="D5"><v>28900</v></c>
      <c r="E5"><v>31500</v></c>
    </row>
  </sheetData>
</worksheet>`
  );

  return zip.generateAsync({ type: 'arraybuffer' });
}

function buildNotebookSample(): string {
  return JSON.stringify(
    {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {
        kernelspec: {
          display_name: 'Python 3',
          language: 'python',
          name: 'python3',
        },
        language_info: { name: 'python', version: '3.12.0' },
      },
      cells: [
        {
          cell_type: 'markdown',
          metadata: {},
          source: [
            '# Revenue Cohort Quick Check\n',
            '\n',
            'Interactive preview of local Jupyter notebook cells and execution outputs.\n',
          ],
        },
        {
          cell_type: 'code',
          execution_count: 1,
          metadata: {},
          source: [
            'import pandas as pd\n',
            '\n',
            'df = pd.DataFrame([\n',
            '    {"region": "North America", "mrr": 142500},\n',
            '    {"region": "Europe", "mrr": 98400},\n',
            '    {"region": "Asia Pacific", "mrr": 79100},\n',
            '])\n',
            'print(f"Total MRR: ${df[\'mrr\'].sum():,}")\n',
          ],
          outputs: [
            {
              name: 'stdout',
              output_type: 'stream',
              text: ['Total MRR: $320,000\n'],
            },
          ],
        },
      ],
    },
    null,
    2
  );
}

async function buildXmindArrayBuffer(): Promise<ArrayBuffer> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  zip.file(
    'content.json',
    JSON.stringify(
      [
        {
          id: 'sheet-1',
          class: 'sheet',
          title: 'Product Launch',
          rootTopic: {
            id: 'root',
            class: 'topic',
            title: 'Q4 Release Plan',
            notes: { plain: { content: 'Core release milestones across engineering, docs, and GTM.' } },
            children: {
              attached: [
                {
                  id: 't1',
                  title: 'Engineering',
                  labels: ['P0'],
                  children: {
                    attached: [
                      { id: 't1a', title: 'Local streaming parser' },
                      { id: 't1b', title: 'Offline PWA cache' },
                    ],
                  },
                },
                {
                  id: 't2',
                  title: 'Documentation',
                  labels: ['Docs'],
                  children: {
                    attached: [
                      { id: 't2a', title: 'Format compatibility matrix' },
                      { id: 't2b', title: 'Keyboard shortcuts guide' },
                    ],
                  },
                },
              ],
            },
          },
        },
      ],
      null,
      2
    )
  );
  return zip.generateAsync({ type: 'arraybuffer' });
}

function buildStlAsciiSample(): string {
  const f = (
    nx: number,
    ny: number,
    nz: number,
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number]
  ) =>
    `  facet normal ${nx} ${ny} ${nz}\n    outer loop\n      vertex ${a.join(' ')}\n      vertex ${b.join(' ')}\n      vertex ${c.join(' ')}\n    endloop\n  endfacet`;
  const p = [
    [-0.5, -0.5, -0.5],
    [0.5, -0.5, -0.5],
    [0.5, 0.5, -0.5],
    [-0.5, 0.5, -0.5],
    [-0.5, -0.5, 0.5],
    [0.5, -0.5, 0.5],
    [0.5, 0.5, 0.5],
    [-0.5, 0.5, 0.5],
  ] as [number, number, number][];
  const tris = [
    f(0, 0, 1, p[4], p[5], p[6]),
    f(0, 0, 1, p[4], p[6], p[7]),
    f(0, 0, -1, p[0], p[2], p[1]),
    f(0, 0, -1, p[0], p[3], p[2]),
    f(0, 1, 0, p[3], p[7], p[6]),
    f(0, 1, 0, p[3], p[6], p[2]),
    f(0, -1, 0, p[0], p[1], p[5]),
    f(0, -1, 0, p[0], p[5], p[4]),
    f(1, 0, 0, p[1], p[2], p[6]),
    f(1, 0, 0, p[1], p[6], p[5]),
    f(-1, 0, 0, p[0], p[4], p[7]),
    f(-1, 0, 0, p[0], p[7], p[3]),
  ].join('\n');
  return `solid unit_cube\n${tris}\nendsolid unit_cube\n`;
}

function buildSrtSample(): string {
  return [
    '1',
    '00:00:00,400 --> 00:00:03,100',
    'Welcome to File Viewer Online — zero uploads, instant local preview.',
    '',
    '2',
    '00:00:03,400 --> 00:00:06,800',
    'Every spreadsheet, subtitle track, and 3D model stays inside your browser tab.',
    '',
    '3',
    '00:00:07,200 --> 00:00:10,500',
    'Use Cmd/Ctrl+F to jump straight to any dialogue line or speaker.',
    '',
  ].join('\n');
}

function buildHarSample(): string {
  return JSON.stringify(
    {
      log: {
        version: '1.2',
        creator: { name: 'File Viewer Online', version: '2.0' },
        entries: [
          {
            startedDateTime: '2026-12-06T08:00:00.000Z',
            time: 42,
            request: { method: 'GET', url: 'https://example.com/app', httpVersion: 'HTTP/2', headers: [] },
            response: {
              status: 200,
              statusText: 'OK',
              httpVersion: 'HTTP/2',
              headers: [{ name: 'content-type', value: 'text/html' }],
              content: { size: 4210, mimeType: 'text/html' },
            },
            timings: { blocked: 4, dns: 8, connect: 10, send: 2, wait: 12, receive: 6 },
          },
          {
            startedDateTime: '2026-12-06T08:00:00.050Z',
            time: 68,
            request: { method: 'GET', url: 'https://example.com/api/v1/projects?limit=25', httpVersion: 'HTTP/2', headers: [] },
            response: {
              status: 200,
              statusText: 'OK',
              httpVersion: 'HTTP/2',
              headers: [{ name: 'content-type', value: 'application/json' }],
              content: { size: 18420, mimeType: 'application/json' },
            },
            timings: { blocked: 2, dns: 0, connect: 0, send: 3, wait: 48, receive: 15 },
          },
          {
            startedDateTime: '2026-12-06T08:00:00.125Z',
            time: 18,
            request: { method: 'POST', url: 'https://example.com/api/v1/events', httpVersion: 'HTTP/2', headers: [] },
            response: {
              status: 202,
              statusText: 'Accepted',
              httpVersion: 'HTTP/2',
              headers: [{ name: 'content-type', value: 'application/json' }],
              content: { size: 128, mimeType: 'application/json' },
            },
            timings: { blocked: 1, dns: 0, connect: 0, send: 2, wait: 13, receive: 2 },
          },
        ],
      },
    },
    null,
    2
  );
}

export async function buildSampleFile(id: string): Promise<{ name: string; buffer: ArrayBuffer }> {
  const encoder = new TextEncoder();
  switch (id) {
    case 'csv': {
      const bytes = encoder.encode(buildCsvSample());
      return { name: 'sales.csv', buffer: bytes.buffer };
    }
    case 'xlsx': {
      const buffer = await buildXlsxArrayBuffer();
      return { name: 'budget.xlsx', buffer };
    }
    case 'pdf': {
      return { name: 'sample.pdf', buffer: buildPdfSampleBuffer() };
    }
    case 'pptx': {
      const buffer = await buildPptxArrayBuffer();
      return { name: 'slides.pptx', buffer };
    }
    case 'json': {
      const bytes = encoder.encode(buildJsonSample());
      return { name: 'config.json', buffer: bytes.buffer };
    }
    case 'log': {
      const bytes = encoder.encode(buildLogSample());
      return { name: 'gateway.log', buffer: bytes.buffer };
    }
    case 'md': {
      const bytes = encoder.encode(buildMarkdownSample());
      return { name: 'guide.md', buffer: bytes.buffer };
    }
    case 'docx': {
      const buffer = await buildDocxArrayBuffer();
      return { name: 'report.docx', buffer };
    }
    case 'notebook': {
      const bytes = encoder.encode(buildNotebookSample());
      return { name: 'notebook.ipynb', buffer: bytes.buffer };
    }
    case 'xmind': {
      const buffer = await buildXmindArrayBuffer();
      return { name: 'mindmap.xmind', buffer };
    }
    case 'stl': {
      const bytes = encoder.encode(buildStlAsciiSample());
      return { name: 'cube.stl', buffer: bytes.buffer };
    }
    case 'srt': {
      const bytes = encoder.encode(buildSrtSample());
      return { name: 'captions.srt', buffer: bytes.buffer };
    }
    case 'har': {
      const bytes = encoder.encode(buildHarSample());
      return { name: 'network.har', buffer: bytes.buffer };
    }
    default: {
      const bytes = encoder.encode(buildMarkdownSample());
      return { name: 'guide.md', buffer: bytes.buffer };
    }
  }
}
