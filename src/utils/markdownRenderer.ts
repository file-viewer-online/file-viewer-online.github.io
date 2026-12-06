import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import markdownLang from 'highlight.js/lib/languages/markdown';
import plaintext from 'highlight.js/lib/languages/plaintext';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import katex from 'katex';
import { Marked, Renderer, type Tokens } from 'marked';
import type { TocHeading } from '../types';

hljs.registerLanguage('bash', bash);
hljs.registerLanguage('sh', bash);
hljs.registerLanguage('shell', bash);
hljs.registerLanguage('c', c);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('csharp', csharp);
hljs.registerLanguage('cs', csharp);
hljs.registerLanguage('css', css);
hljs.registerLanguage('diff', diff);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('go', go);
hljs.registerLanguage('ini', ini);
hljs.registerLanguage('toml', ini);
hljs.registerLanguage('java', java);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('js', javascript);
hljs.registerLanguage('jsx', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('markdown', markdownLang);
hljs.registerLanguage('md', markdownLang);
hljs.registerLanguage('plaintext', plaintext);
hljs.registerLanguage('text', plaintext);
hljs.registerLanguage('python', python);
hljs.registerLanguage('py', python);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('rs', rust);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('ts', typescript);
hljs.registerLanguage('tsx', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('html', xml);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('yml', yaml);

export interface FrontmatterItem {
  key: string;
  value: string;
}

export interface RenderedMarkdown {
  html: string;
  headings: TocHeading[];
  frontmatter: FrontmatterItem[];
  wordCount: number;
  readingMinutes: number;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function extractFrontmatter(raw: string): {
  frontmatter: FrontmatterItem[];
  body: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return { frontmatter: [], body: raw };
  }

  const lines = match[1].split(/\r?\n/);
  const frontmatter: FrontmatterItem[] = [];
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const value = line
      .slice(colon + 1)
      .trim()
      .replace(/^["']|["']$/g, '');
    if (key && value) {
      frontmatter.push({ key, value });
    }
  }

  return {
    frontmatter,
    body: raw.slice(match[0].length),
  };
}

function protectMath(markdown: string): {
  text: string;
  placeholders: Map<string, string>;
} {
  const placeholders = new Map<string, string>();
  let counter = 0;

  // Split by fenced code blocks and inline code so we never alter code literals
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  const transformed = segments.map((seg, idx) => {
    if (idx % 2 === 1) return seg;

    // Display math $$...$$
    let out = seg.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
      const token = `DV_MATH_BLOCK_${counter++}_END`;
      const rendered = katex.renderToString(expr.trim(), {
        output: 'html',
        displayMode: true,
        throwOnError: false,
      });
      placeholders.set(token, `<div class="katex-display-wrap">${rendered}</div>`);
      return `\n\n${token}\n\n`;
    });

    // Inline math $...$
    out = out.replace(/(?<!\\)\$([^\n$]+?)(?<!\\)\$/g, (_m, expr: string) => {
      if (/^\s|\s$/.test(expr) || /^\d/.test(expr)) {
        // Avoid accidental currency like "$100 and $200"
        return `$${expr}$`;
      }
      const token = `DV_MATH_INLINE_${counter++}_END`;
      const rendered = katex.renderToString(expr.trim(), {
        output: 'html',
        displayMode: false,
        throwOnError: false,
      });
      placeholders.set(token, rendered);
      return token;
    });

    return out;
  });

  return {
    text: transformed.join(''),
    placeholders,
  };
}

function countWords(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latin = (text.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9_]+/g) ?? []).length;
  return cjk + latin;
}

export function renderMarkdown(raw: string): RenderedMarkdown {
  const { frontmatter, body } = extractFrontmatter(raw);
  const { text: protectedBody, placeholders } = protectMath(body);

  const headings: TocHeading[] = [];
  const usedSlugs = new Map<string, number>();
  const renderer = new Renderer();

  renderer.heading = function (token: Tokens.Heading): string {
    const innerHtml = this.parser.parseInline(token.tokens);
    const plainText = token.text.replace(/[*_`~]/g, '').trim();
    const baseSlug =
      plainText
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, '')
        .replace(/\s+/g, '-') || 'section';
    const seen = usedSlugs.get(baseSlug) ?? 0;
    usedSlugs.set(baseSlug, seen + 1);
    const id = seen === 0 ? `md-${baseSlug}` : `md-${baseSlug}-${seen}`;

    if (token.depth <= 4 && plainText) {
      headings.push({ id, text: plainText, depth: token.depth });
    }
    return `<h${token.depth} id="${id}">${innerHtml}</h${token.depth}>\n`;
  };

  renderer.code = function (token: Tokens.Code): string {
    const rawLang = (token.lang ?? '').trim().split(/\s+/)[0].toLowerCase();
    const hasLang = Boolean(rawLang && hljs.getLanguage(rawLang));
    const highlighted = hasLang
      ? hljs.highlight(token.text, { language: rawLang }).value
      : escapeHtml(token.text);
    const langLabel = rawLang || 'text';

    return `<div class="dv-codeblock">
      <div class="dv-codeblock-head">
        <span>${escapeHtml(langLabel)}</span>
        <button type="button" class="dv-code-copy">Copy</button>
      </div>
      <pre><code class="hljs${hasLang ? ` language-${escapeHtml(rawLang)}` : ''}">${highlighted}</code></pre>
    </div>\n`;
  };

  renderer.table = function (token: Tokens.Table): string {
    const htmlTable = Renderer.prototype.table.call(this, token);
    return `<div class="dv-table-wrap">${htmlTable}</div>\n`;
  };

  renderer.link = function (token: Tokens.Link): string {
    const inner = this.parser.parseInline(token.tokens);
    const href = escapeHtml(token.href);
    const titleAttr = token.title ? ` title="${escapeHtml(token.title)}"` : '';
    const external = /^https?:\/\//i.test(token.href)
      ? ' target="_blank" rel="noopener noreferrer"'
      : '';
    return `<a href="${href}"${titleAttr}${external}>${inner}</a>`;
  };

  const marked = new Marked({
    gfm: true,
    breaks: false,
    renderer,
  });

  let rawHtml = marked.parse(protectedBody) as string;

  for (const [token, rendered] of placeholders.entries()) {
    rawHtml = rawHtml.replace(`<p>${token}</p>`, rendered);
    rawHtml = rawHtml.replaceAll(token, rendered);
  }

  const sanitized = DOMPurify.sanitize(rawHtml, {
    ADD_TAGS: ['button', 'input'],
    ADD_ATTR: ['type', 'checked', 'disabled', 'aria-hidden', 'style', 'target', 'rel'],
  });

  const wordCount = countWords(body);
  const readingMinutes = Math.max(1, Math.ceil(wordCount / 320));

  return {
    html: sanitized,
    headings,
    frontmatter,
    wordCount,
    readingMinutes,
  };
}
