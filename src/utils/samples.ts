import type { FileKind } from '../types';

export interface SampleSpec {
  id: string;
  name: string;
  kind: FileKind;
  subtitle: string;
}

export const SAMPLE_SPECS: SampleSpec[] = [
  { id: 'csv', name: 'sales.csv', kind: 'csv', subtitle: '120 rows' },
  { id: 'json', name: 'config.json', kind: 'json', subtitle: 'Nested config' },
  { id: 'log', name: 'gateway.log', kind: 'log', subtitle: 'Levels & traces' },
  { id: 'md', name: 'guide.md', kind: 'markdown', subtitle: 'GFM & math' },
  { id: 'docx', name: 'report.docx', kind: 'docx', subtitle: 'Word layout' },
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
      version: '2.4.1',
      environment: 'production',
      zeroUploadPolicy: true,
      maintainer: {
        team: 'Web Tools',
        contact: 'hello@file-viewer-online.github.io',
        onCallRotation: ['Alex', 'Elena', 'Marcus'],
      },
      formats: [
        { kind: 'csv', maxPreviewRows: 500000, autoDetectDelimiter: true, virtualized: true },
        { kind: 'json', supportJsonl: true, expandDepth: 2, highlightSyntax: true },
        { kind: 'log', levels: ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG'], stackGrouping: true },
        { kind: 'docx', modes: ['reader', 'original'], sanitizeHtml: true },
        { kind: 'markdown', gfm: true, math: 'katex', tocSticky: true },
      ],
      cachePolicy: {
        offlinePwa: true,
        strategy: 'cache-first-assets',
        ttlSeconds: 86400,
        fallbackHtml: './index.html',
      },
      featureFlags: {
        clipboardPasteOpen: true,
        encodingAutoDetection: true,
        deprecatedLegacyXml: null,
      },
    },
    null,
    2
  );
}

function buildLogSample(): string {
  return [
    '2026-12-06T07:10:02.114Z [INFO] gateway.bootstrap - Starting File Viewer Online static edge router v2.4.1',
    '2026-12-06T07:10:02.289Z [DEBUG] config.loader - Loaded 5 format parsers (lazy chunks enabled)',
    '2026-12-06T07:10:03.004Z [INFO] pwa.cache - ServiceWorker activated {"cache":"fvo-v2","precacheCount":4,"offlineReady":true}',
    '2026-12-06T07:11:15.420Z [WARN] encoding.detector - Non-UTF8 byte sequence detected in local stream; switching decoder to GB18030',
    '2026-12-06T07:11:18.902Z [INFO] csv.parser - Parsed 120 rows in 4.2ms {"delimiter":",","columns":10,"encoding":"GB18030"}',
    '2026-12-06T07:12:41.557Z [ERROR] docx.preview - Failed to resolve embedded font "CustomSerif-Regular"; falling back to system serif',
    '  at FontResolver.resolve (src/utils/docParser.ts:48:15)',
    '  at async renderOriginalLayout (src/viewers/DocViewer.tsx:92:9)',
    '  at async handleTabOpen (src/App.tsx:164:5)',
    '2026-12-06T07:13:02.011Z [INFO] markdown.render - Rendered document with 6 headings and 2 math blocks',
    '2026-12-06T07:13:45.678Z [WARN] json.viewer - Large payload detected (4.8 MB); tree auto-collapsed beyond depth 2',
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

**File Viewer Online** is a read-only multi-format file inspector that runs entirely in your browser. Files never leave your device, making it ideal for quick checks of exports, configs, logs, and technical docs.

> Why: Opening wide CSV exports, math-heavy Markdown, or Word docs inside an IDE or uploading them to random web tools adds friction. Drop a file in the tab and start reading immediately.

## 1. Supported Formats & Engines

| Format | Core Engine | Key Optimizations | Privacy |
| :--- | :--- | :--- | :--- |
| **CSV / TSV** | PapaParse + Virtualizer | Auto-detects UTF-8 / UTF-16 / GB18030, smooth scrolling | 100% Local |
| **JSON / JSONL** | Native JSON + Tree View | Collapsible nodes, search auto-expand, JSONPath copy | 100% Local |
| **LOG** | Line Parser + Virtual List | Level filters, grouped stack traces, inline JSON viewer | 100% Local |
| **Word (.docx)** | Mammoth + docx-preview | Switchable **Reader** flow and **Original** page layout | 100% Local |
| **Markdown** | Marked + highlight.js + KaTeX | Code copy, sticky outline, GFM tables, math formulas | 100% Local |

## 2. Design Principles

- [x] **Zero-backend static hosting**: Deploys cleanly as static assets on GitHub Pages
- [x] **Lazy-loaded viewers**: Heavy parsers load on demand so first paint stays instant
- [x] **Light and dark themes**: Crisp neutral surfaces with readable contrast in both modes
- [ ] **More formats**: Extend on demand for YAML, Parquet, or PDF previews

## 3. Syntax Highlighting Example

\`\`\`typescript
export async function openLocalFile(file: File): Promise<void> {
  const buffer = await file.arrayBuffer();
  const { kind, detectedEncoding } = detectFileKind(file.name, buffer);
  console.info(\`Opened \${file.name} as \${kind} (\${detectedEncoding})\`);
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

export async function buildSampleFile(id: string): Promise<{ name: string; buffer: ArrayBuffer }> {
  const encoder = new TextEncoder();
  switch (id) {
    case 'csv': {
      const bytes = encoder.encode(buildCsvSample());
      return { name: 'sales.csv', buffer: bytes.buffer };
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
    default: {
      const bytes = encoder.encode(buildMarkdownSample());
      return { name: 'guide.md', buffer: bytes.buffer };
    }
  }
}
