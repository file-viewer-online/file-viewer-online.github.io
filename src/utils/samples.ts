import type { FileKind } from '../types';

export interface SampleSpec {
  id: string;
  name: string;
  kind: FileKind;
  subtitle: string;
}

export const SAMPLE_SPECS: SampleSpec[] = [
  { id: 'csv', name: '销售明细.csv', kind: 'csv', subtitle: '120 行表格' },
  { id: 'json', name: '服务配置.json', kind: 'json', subtitle: '嵌套配置树' },
  { id: 'log', name: '网关日志.log', kind: 'log', subtitle: '分级日志与堆栈' },
  { id: 'md', name: '系统架构说明.md', kind: 'markdown', subtitle: '代码 · 表格 · 公式' },
  { id: 'docx', name: '季度评审报告.docx', kind: 'docx', subtitle: 'Word 排版文档' },
];

function buildCsvSample(): string {
  const regions = ['华东区', '华北区', '华南区', '西南区', '海外亚太'];
  const products = [
    '企业协同套件 Pro',
    '云端分析引擎',
    '数据归档存储 10TB',
    'API 网关标准版',
    '实时日志检索插件',
  ];
  const statuses = ['已交付', '已交付', '已交付', '待确认', '退款中'];
  const owners = ['林致远', '陈思敏', '周子墨', '陆清晏', '张一帆', '赵微澜'];

  const lines = ['订单编号,下单日期,区域,产品名称,客户备注,数量,单价(元),金额(元),状态,负责人'];
  for (let i = 1; i <= 120; i += 1) {
    const id = `ORD-2026-${String(1000 + i)}`;
    const month = String(((i - 1) % 12) + 1).padStart(2, '0');
    const day = String(((i * 3) % 28) + 1).padStart(2, '0');
    const region = regions[i % regions.length];
    const product = products[i % products.length];
    const qty = ((i * 7) % 15) + 1;
    const price = [1280, 3600, 980, 2400, 1550][i % 5];
    const total = qty * price;
    const status = statuses[i % statuses.length];
    const owner = owners[i % owners.length];
    const note =
      i % 4 === 0
        ? `"需附带增值税专票, 交付邮箱 ops-${i}@example.com"`
        : i % 5 === 0
        ? '"优先部署至华东节点, 按季度结算"'
        : '标准合同条款';
    lines.push(
      `${id},2026-${month}-${day},${region},${product},${note},${qty},${price},${total},${status},${owner}`
    );
  }
  return lines.join('\n');
}

function buildJsonSample(): string {
  return JSON.stringify(
    {
      service: 'online-viewer-gateway',
      version: '2.4.1',
      environment: 'production',
      zeroUploadPolicy: true,
      maintainer: {
        team: 'Platform Experience',
        contact: 'ops@dropview.local',
        onCallRotation: ['Lin', 'Chen', 'Zhou'],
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
        gbkAutoDetection: true,
        deprecatedLegacyXml: null,
      },
    },
    null,
    2
  );
}

function buildLogSample(): string {
  return [
    '2026-12-06T07:10:02.114Z [INFO] gateway.bootstrap - Starting DropView static edge router v2.4.1',
    '2026-12-06T07:10:02.289Z [DEBUG] config.loader - Loaded 5 format parsers (lazy chunks enabled)',
    '2026-12-06T07:10:03.004Z [INFO] pwa.cache - ServiceWorker activated {"cache":"dropview-v1","precacheCount":4,"offlineReady":true}',
    '2026-12-06T07:11:15.420Z [WARN] encoding.detector - Non-UTF8 byte sequence detected in upload stream; switching decoder to GB18030',
    '2026-12-06T07:11:18.902Z [INFO] csv.parser - Parsed 120 rows in 4.2ms {"delimiter":",","columns":10,"encoding":"GB18030"}',
    '2026-12-06T07:12:41.557Z [ERROR] docx.preview - Failed to resolve embedded custom font "FZShuSong-Z01"; falling back to system serif',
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
title: DropView 本地文件阅读器架构说明
author: Platform Experience
updated: 2026-12-06
status: Production Ready
---

# DropView 本地文件阅读器架构说明

**DropView** 是一个完全在浏览器本地运行的只读多格式文件查看器。你拖入的每一个文件都不会离开本机，适合日常快速查阅各类技术文档、数据报表与日志文件。

> 设计初衷：在 VS Code 里看带公式的 Markdown、宽表格 CSV、或者切来切去看 Word 文档都很费劲；打开浏览器拖进去即可直接进入阅读状态。

## 1. 支持格式与处理引擎

| 格式类型 | 核心解析库 | 关键体验优化 | 隐私安全性 |
| :--- | :--- | :--- | :--- |
| **CSV / TSV** | PapaParse + Virtualizer | 自动识别 UTF-8 / GBK，十万行流畅滚动 | 100% 本地 |
| **JSON / JSONL** | Native JSON + Tree View | 节点折叠、搜索直达、一键复制 JSONPath | 100% 本地 |
| **LOG 日志** | 流式分块解析 + 虚拟列表 | 级别高亮、堆栈归组、点击展开行内 JSON | 100% 本地 |
| **Word (.docx)** | Mammoth + docx-preview | 支持**阅读排版**与**原版页面**双模式切换 | 100% 本地 |
| **Markdown** | Marked + highlight.js + KaTeX | 代码复制、目录大纲、GFM 表格与数学公式 | 100% 本地 |

## 2. 核心设计原则

- [x] **零后端架构**：静态产物可一键部署在 GitHub Pages
- [x] **按需懒加载**：首屏不加载重型 Word 与表格引擎，打开极快
- [x] **自适应明暗主题**：白天纸张质感，夜间护眼墨色（Word 原版页保持白纸显示）
- [ ] **更多格式扩展**：后续可按需接入 Parquet / YAML / PDF 预览

## 3. 代码高亮示例

\`\`\`typescript
export async function openLocalFile(file: File): Promise<void> {
  const buffer = await file.arrayBuffer();
  const { kind, detectedEncoding } = detectFileKind(file.name, buffer);
  console.info(\`Opened \${file.name} as \${kind} (\${detectedEncoding})\`);
}
\`\`\`

## 4. 数学公式渲染（KaTeX）

行内公式示例：当虚拟列表高度为 $H$、单行高度为 $h$ 时，可视区域仅需渲染约 $\\lceil H / h \\rceil + 2k$ 个 DOM 节点。

块级公式示例（信息熵评估编码复杂度）：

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
      <w:r><w:t>2026 Q4 研发效率与工具链评审报告</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>本报告用于演示 Word (.docx) 文档在浏览器中的即时阅读体验。你可以切换顶部的 </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>阅读排版</w:t></w:r>
      <w:r><w:t> 与 </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>原版排版</w:t></w:r>
      <w:r><w:t> 模式，分别获得自适应正文阅读流或高保真纸面布局。</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading2"/></w:pPr>
      <w:r><w:t>一、核心指标达成情况</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>本季度团队围绕“本地化、零等待”重构了文档与数据查阅流程，重点改善了跨格式打开耗时与中文编码兼容性：</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tblPr>
        <w:tblW w:w="8600" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="6" w:space="0" w:color="D4CFC5"/>
          <w:left w:val="single" w:sz="6" w:space="0" w:color="D4CFC5"/>
          <w:bottom w:val="single" w:sz="6" w:space="0" w:color="D4CFC5"/>
          <w:right w:val="single" w:sz="6" w:space="0" w:color="D4CFC5"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="E6E3DC"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="E6E3DC"/>
        </w:tblBorders>
      </w:tblPr>
      <w:tr>
        <w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>评估项目</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>上季度均值</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>本季度现状</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>结论</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>大表格首屏加载</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>3.8 秒</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>0.12 秒</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>大幅提升</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>GBK Excel CSV 乱码率</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>18.5%</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>0%</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>自动识别</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>外发服务器上传字节</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>随文件大小</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>0 B</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>纯浏览器解析</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading2"/></w:pPr>
      <w:r><w:t>二、下阶段重点行动项</w:t></w:r>
    </w:p>
    <w:p><w:r><w:t>• 持续完善离线 PWA 缓存策略，确保断网环境下直接打开本地目录文件。</w:t></w:r></w:p>
    <w:p><w:r><w:t>• 优化超长日志文件的正则检索与多行堆栈折叠体验。</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:i/></w:rPr><w:t>备注：本文档由 DropView 内置示例生成器在浏览器内存中即时构建。</w:t></w:r></w:p>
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
      return { name: '销售明细.csv', buffer: bytes.buffer };
    }
    case 'json': {
      const bytes = encoder.encode(buildJsonSample());
      return { name: '服务配置.json', buffer: bytes.buffer };
    }
    case 'log': {
      const bytes = encoder.encode(buildLogSample());
      return { name: '网关日志.log', buffer: bytes.buffer };
    }
    case 'md': {
      const bytes = encoder.encode(buildMarkdownSample());
      return { name: '系统架构说明.md', buffer: bytes.buffer };
    }
    case 'docx': {
      const buffer = await buildDocxArrayBuffer();
      return { name: '季度评审报告.docx', buffer };
    }
    default: {
      const bytes = encoder.encode(buildMarkdownSample());
      return { name: '系统架构说明.md', buffer: bytes.buffer };
    }
  }
}
