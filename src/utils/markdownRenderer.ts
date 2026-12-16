import DOMPurify from 'dompurify';
import katex from 'katex';
import { Marked, Renderer, type Tokens } from 'marked';
import type { TocHeading } from '../types';
import { hljs } from './hljs';
import { isExternalOrInlineSrc } from './workspaceResolve';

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

const ALERT_META: Record<
  string,
  { cls: string; title: string; svg: string }
> = {
  NOTE: {
    cls: 'note',
    title: 'Note',
    svg: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"></path></svg>',
  },
  TIP: {
    cls: 'tip',
    title: 'Tip',
    svg: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z"></path></svg>',
  },
  IMPORTANT: {
    cls: 'important',
    title: 'Important',
    svg: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"></path></svg>',
  },
  WARNING: {
    cls: 'warning',
    title: 'Warning',
    svg: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"></path></svg>',
  },
  CAUTION: {
    cls: 'caution',
    title: 'Caution',
    svg: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"></path></svg>',
  },
};

const ANCHOR_SVG =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="m7.775 3.275 1.25-1.25a3.5 3.5 0 1 1 4.95 4.95l-2.5 2.5a3.5 3.5 0 0 1-4.95 0 .751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018 1.998 1.998 0 0 0 2.83 0l2.5-2.5a2.002 2.002 0 0 0-2.83-2.83l-1.25 1.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042Zm-4.69 9.64a1.998 1.998 0 0 0 2.83 0l1.25-1.25a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042l-1.25 1.25a3.5 3.5 0 1 1-4.95-4.95l2.5-2.5a3.5 3.5 0 0 1 4.95 0 .751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018 1.998 1.998 0 0 0-2.83 0l-2.5 2.5a1.998 1.998 0 0 0 0 2.83Z"></path></svg>';

const COPY_SVG =
  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"></path><path fill="currentColor" d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"></path></svg>';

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

export function renderLatexMath(
  expr: string,
  displayMode: boolean,
  macros?: Record<string, string>
): string {
  const normalized = expr
    .trim()
    .replace(
      /\\begin\{multline(\*?)\}([\s\S]*?)\\end\{multline\1\}/g,
      '\\begin{gather$1}$2\\end{gather$1}'
    )
    .replace(
      /\\begin\{eqnarray(\*?)\}([\s\S]*?)\\end\{eqnarray\1\}/g,
      '\\begin{align$1}$2\\end{align$1}'
    )
    .replace(
      /\\begin\{flalign(\*?)\}([\s\S]*?)\\end\{flalign\1\}/g,
      '\\begin{align$1}$2\\end{align$1}'
    )
    .replace(
      /\\begin\{alignat(\*?)\}\{[^}]*\}([\s\S]*?)\\end\{alignat\1\}/g,
      '\\begin{align$1}$2\\end{align$1}'
    )
    .replace(/\\label\{[^{}]*\}/g, '');

  return katex.renderToString(normalized, {
    output: 'html',
    displayMode,
    throwOnError: false,
    strict: 'ignore',
    ...(macros ? { macros } : {}),
  });
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif)(?:[?#][^)\s]*)?$/i;

function preprocessMarkdownImages(seg: string): string {
  // 1. Obsidian-style wiki-link images: ![[path/to/img.png]] or ![[img.png|300]] or ![[img.png|alt]]
  let out = seg.replace(/!\[\[([^\]\n|]+?)(?:\|([^\]\n]*))?\]\]/g, (full, rawTarget: string, rawPipe?: string) => {
    const target = rawTarget.trim();
    if (!IMAGE_EXT_RE.test(target)) return full;
    const pipe = (rawPipe ?? '').trim();
    if (/^\d+(?:x\d+)?$/i.test(pipe)) {
      const [w, h] = pipe.toLowerCase().split('x');
      const alt = target.split(/[\\/]/).pop() ?? target;
      const attrs = [
        `src="${escapeHtml(target)}"`,
        `alt="${escapeHtml(alt)}"`,
        w ? `width="${escapeHtml(w)}"` : '',
        h ? `height="${escapeHtml(h)}"` : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `<img ${attrs} />`;
    }
    const alt = pipe || target.split(/[\\/]/).pop() || target;
    return `![${alt}](<${target}>)`;
  });

  // 2. Standard Markdown images with unencoded spaces in path: ![alt](my folder/pic 1.png)
  out = out.replace(/!\[([^\]\n]*)\]\(([^)<>\n"]+)\)/g, (full, alt: string, dest: string) => {
    const trimmed = dest.trim();
    if (!/\s/.test(trimmed)) return full;
    // Skip if it looks like `url "title"` or `url 'title'`
    if (/\s+["']/.test(trimmed)) return full;
    if (!IMAGE_EXT_RE.test(trimmed)) return full;
    return `![${alt}](<${trimmed}>)`;
  });

  return out;
}

function rewriteSanitizedHtmlImages(html: string): string {
  return html.replace(/<img\b([^>]*)>/gi, (full, rawAttrs: string) => {
    // Already rewritten by renderer.image
    if (/\bdata-local-src\s*=/i.test(rawAttrs)) return full;

    const srcMatch = rawAttrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!srcMatch) return full;

    const rawSrc = (srcMatch[1] ?? srcMatch[2] ?? '').trim();
    if (!rawSrc) return full;

    if (isExternalOrInlineSrc(rawSrc)) {
      let attrs = rawAttrs;
      if (!/\breferrerpolicy\s*=/i.test(attrs)) {
        attrs += ' referrerpolicy="no-referrer"';
      }
      if (!/\bloading\s*=/i.test(attrs)) {
        attrs += ' loading="lazy"';
      }
      return `<img${attrs}>`;
    }

    // Rewrite relative/local raw HTML <img src="..."> to data-local-src to avoid premature 404s
    let attrs = rawAttrs.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*')/i, (m) =>
      m.replace(/^\s*src\b/i, 'data-local-src')
    );
    if (/\bclass\s*=\s*"([^"]*)"/i.test(attrs)) {
      attrs = attrs.replace(/\bclass\s*=\s*"([^"]*)"/i, (_m, cls: string) => `class="${cls} dv-md-local-img is-loading"`);
    } else if (/\bclass\s*=\s*'([^']*)'/i.test(attrs)) {
      attrs = attrs.replace(/\bclass\s*=\s*'([^']*)'/i, (_m, cls: string) => `class="${cls} dv-md-local-img is-loading"`);
    } else {
      attrs += ' class="dv-md-local-img is-loading"';
    }
    return `<img${attrs}>`;
  });
}

function protectMath(markdown: string): {
  text: string;
  placeholders: Map<string, string>;
} {
  const placeholders = new Map<string, string>();
  let counter = 0;

  // Split by fenced code blocks and inline code so we never alter code literals
  const segments = markdown.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g);
  const transformed = segments.map((seg, idx) => {
    if (idx % 2 === 1) return seg;

    const pushDisplay = (expr: string) => {
      const token = `DV_MATH_BLOCK_${counter++}_END`;
      const rendered = renderLatexMath(expr, true);
      placeholders.set(token, `<div class="katex-display-wrap">${rendered}</div>`);
      return `\n\n${token}\n\n`;
    };

    // Display math $$...$$
    let out = preprocessMarkdownImages(seg).replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => pushDisplay(expr));

    // Display math \[...\]
    out = out.replace(/(?<!\\)\\\[([\s\S]+?)\\\]/g, (_m, expr: string) => pushDisplay(expr));

    // Top-level LaTeX math environments (\begin{equation}, \begin{align*}, etc.)
    out = out.replace(
      /\\begin\{(equation\*?|align\*?|gather\*?|multline\*?|eqnarray\*?|flalign\*?|alignat\*?|CD)\}([\s\S]*?)\\end\{\1\}/g,
      (full) => pushDisplay(full)
    );

    // Inline math \(...\)
    out = out.replace(/(?<!\\)\\\(([^\n]+?)\\\)/g, (_m, expr: string) => {
      const token = `DV_MATH_INLINE_${counter++}_END`;
      const rendered = renderLatexMath(expr, false);
      placeholders.set(token, rendered);
      return token;
    });

    // Inline math $...$
    out = out.replace(/(?<!\\)\$([^\n$]+?)(?<!\\)\$/g, (_m, expr: string) => {
      if (/^\s|\s$/.test(expr)) {
        return `$${expr}$`;
      }
      if (/^\d+(?:[.,]\d+)*$/.test(expr)) {
        return `$${expr}$`;
      }
      if (/^\d[\d.,]*\s+/.test(expr) && !/[=+\-*/^_\\<>]/.test(expr)) {
        // Avoid accidental currency like "$100 and $200"
        return `$${expr}$`;
      }
      const token = `DV_MATH_INLINE_${counter++}_END`;
      const rendered = renderLatexMath(expr, false);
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
    return `<h${token.depth} id="${id}" class="gh-heading"><a class="gh-anchor" href="#${id}" aria-label="Link to ${escapeHtml(plainText)}">${ANCHOR_SVG}</a>${innerHtml}</h${token.depth}>\n`;
  };

  renderer.blockquote = function (token: Tokens.Blockquote): string {
    const bodyHtml = this.parser.parse(token.tokens);
    // Support GitHub Flavored Markdown Alerts: > [!NOTE], [!TIP], [!IMPORTANT], [!WARNING], [!CAUTION]
    const alertMatch = bodyHtml.match(
      /^\s*<p>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:<br\s*\/?>|\r?\n)?([\s\S]*?)<\/p>([\s\S]*)$/i
    );
    if (alertMatch) {
      const kind = alertMatch[1].toUpperCase();
      const meta = ALERT_META[kind];
      if (meta) {
        const firstBody = alertMatch[2].trim();
        const restBody = alertMatch[3] ?? '';
        const contentHtml = `${firstBody ? `<p>${firstBody}</p>` : ''}${restBody}`;
        return `<div class="markdown-alert markdown-alert-${meta.cls}"><p class="markdown-alert-title">${meta.svg}<span>${meta.title}</span></p>${contentHtml}</div>\n`;
      }
    }
    return `<blockquote>\n${bodyHtml}</blockquote>\n`;
  };

  renderer.code = function (token: Tokens.Code): string {
    const rawLang = (token.lang ?? '').trim().split(/\s+/)[0].toLowerCase();
    if (rawLang === 'mermaid') {
      return `<div class="dv-mermaid-block is-loading">
        <div class="dv-mermaid-bar">
          <span class="dv-mermaid-badge">Mermaid</span>
          <div class="dv-mermaid-actions">
            <button type="button" class="dv-mermaid-btn" data-mmd-action="toggle" title="Toggle Mermaid source">Source</button>
            <button type="button" class="dv-mermaid-btn" data-mmd-action="zoom" title="Enlarge diagram">Zoom</button>
            <button type="button" class="dv-mermaid-btn" data-mmd-action="svg" title="Download SVG">SVG</button>
            <button type="button" class="dv-mermaid-btn" data-mmd-action="png" title="Download PNG">PNG</button>
            <button type="button" class="dv-mermaid-btn" data-mmd-action="copy" title="Copy Mermaid source">Copy</button>
          </div>
        </div>
        <div class="dv-mermaid-canvas" aria-label="Mermaid diagram"><span class="dv-mermaid-loading">Rendering diagram…</span></div>
        <div class="dv-mermaid-error" hidden></div>
        <pre class="dv-mermaid-code"><code class="hljs language-mermaid">${escapeHtml(token.text)}</code></pre>
      </div>\n`;
    }

    const hasLang = Boolean(rawLang && hljs.getLanguage(rawLang));
    const highlighted = hasLang
      ? hljs.highlight(token.text, { language: rawLang }).value
      : escapeHtml(token.text);
    const langTag = rawLang
      ? `<span class="gh-code-lang">${escapeHtml(rawLang)}</span>`
      : '';

    return `<div class="dv-codeblock gh-codeblock">
      <div class="gh-code-actions">
        ${langTag}
        <button type="button" class="dv-code-copy gh-code-copy" title="Copy code" aria-label="Copy code">${COPY_SVG}</button>
      </div>
      <pre><code class="hljs${hasLang ? ` language-${escapeHtml(rawLang)}` : ''}">${highlighted}</code></pre>
    </div>\n`;
  };

  renderer.table = function (token: Tokens.Table): string {
    const htmlTable = Renderer.prototype.table.call(this, token);
    return `<div class="dv-table-wrap gh-table-wrap">${htmlTable}</div>\n`;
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

  renderer.image = function (token: Tokens.Image): string {
    const href = (token.href ?? '').trim();
    const alt = escapeHtml(token.text ?? '');
    const titleAttr = token.title ? ` title="${escapeHtml(token.title)}"` : '';

    if (isExternalOrInlineSrc(href)) {
      return `<img src="${escapeHtml(href)}" alt="${alt}"${titleAttr} loading="lazy" decoding="async" referrerpolicy="no-referrer" />`;
    }
    return `<img data-local-src="${escapeHtml(href)}" alt="${alt}"${titleAttr} class="dv-md-local-img is-loading" loading="lazy" decoding="async" />`;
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

  const sanitized = rewriteSanitizedHtmlImages(
    DOMPurify.sanitize(rawHtml, {
      ADD_TAGS: ['button', 'input', 'details', 'summary', 'kbd', 'svg', 'path', 'picture', 'source'],
      ADD_ATTR: [
        'type',
        'checked',
        'disabled',
        'aria-hidden',
        'aria-label',
        'style',
        'target',
        'rel',
        'open',
        'align',
        'viewBox',
        'width',
        'height',
        'fill',
        'd',
        'title',
        'data-mmd-action',
        'data-local-src',
        'referrerpolicy',
        'loading',
        'decoding',
        'srcset',
        'hidden',
      ],
    })
  );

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
