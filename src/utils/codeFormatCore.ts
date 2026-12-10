import { formatLosslessJson } from './losslessJson';

const JS_LIKE_LANGS = new Set([
  'javascript',
  'typescript',
  'jsx',
  'tsx',
  'java',
  'c',
  'cpp',
  'csharp',
  'go',
  'rust',
  'kotlin',
  'swift',
  'php',
  'dart',
  'graphql',
]);

const CSS_LIKE_LANGS = new Set(['css', 'scss', 'less']);
const MARKUP_LANGS = new Set(['html', 'xml', 'svg']);
const JSON_LANGS = new Set(['json', 'jsonc']);

export function canFormatLanguage(language: string): boolean {
  const l = language.toLowerCase();
  return (
    JS_LIKE_LANGS.has(l) ||
    CSS_LIKE_LANGS.has(l) ||
    MARKUP_LANGS.has(l) ||
    JSON_LANGS.has(l) ||
    l === 'sql'
  );
}

/**
 * Clean clause-aware SQL formatter that preserves string literals and comments.
 */
function formatSql(source: string): string {
  // Tokenize into strings, comments, punctuation, and words/whitespace
  const tokens: Array<{ type: 'str' | 'comment' | 'word' | 'punct' | 'ws'; text: string }> = [];
  let i = 0;
  const n = source.length;

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1] ?? '';

    if (/\s/.test(ch)) {
      let j = i + 1;
      while (j < n && /\s/.test(source[j])) j += 1;
      tokens.push({ type: 'ws', text: ' ' });
      i = j;
      continue;
    }

    // Line comment --
    if (ch === '-' && next === '-') {
      let j = i + 2;
      while (j < n && source[j] !== '\n') j += 1;
      tokens.push({ type: 'comment', text: source.slice(i, j).trimEnd() });
      i = j;
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const j = end === -1 ? n : end + 2;
      tokens.push({ type: 'comment', text: source.slice(i, j) });
      i = j;
      continue;
    }

    // Quoted strings or identifiers
    if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < n) {
        if (source[j] === '\\' && ch !== '`') {
          j += 2;
          continue;
        }
        if (source[j] === ch) {
          if (source[j + 1] === ch) {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      tokens.push({ type: 'str', text: source.slice(i, j) });
      i = j;
      continue;
    }

    if (ch === '(' || ch === ')' || ch === ',' || ch === ';') {
      tokens.push({ type: 'punct', text: ch });
      i += 1;
      continue;
    }

    let j = i + 1;
    while (
      j < n &&
      !/[\s(),;'"`-]/.test(source[j]) &&
      !(source[j] === '/' && source[j + 1] === '*')
    ) {
      j += 1;
    }
    tokens.push({ type: 'word', text: source.slice(i, j) });
    i = j;
  }

  // Filter out redundant whitespace and merge multi-word SQL clauses
  const clean = tokens.filter((t) => t.type !== 'ws');
  const merged: typeof clean = [];
  const multiWordClauses = new Set([
    'GROUP BY',
    'ORDER BY',
    'INSERT INTO',
    'DELETE FROM',
    'CREATE TABLE',
    'ALTER TABLE',
    'DROP TABLE',
    'CREATE VIEW',
    'CREATE INDEX',
    'UNION ALL',
    'LEFT JOIN',
    'RIGHT JOIN',
    'INNER JOIN',
    'OUTER JOIN',
    'FULL JOIN',
    'CROSS JOIN',
    'LEFT OUTER JOIN',
    'RIGHT OUTER JOIN',
    'FULL OUTER JOIN',
  ]);

  for (let idx = 0; idx < clean.length; idx += 1) {
    const a = clean[idx];
    const b = clean[idx + 1];
    const c = clean[idx + 2];
    if (a.type === 'word' && b?.type === 'word' && c?.type === 'word') {
      const tri = `${a.text.toUpperCase()} ${b.text.toUpperCase()} ${c.text.toUpperCase()}`;
      if (multiWordClauses.has(tri)) {
        merged.push({ type: 'word', text: tri });
        idx += 2;
        continue;
      }
    }
    if (a.type === 'word' && b?.type === 'word') {
      const bi = `${a.text.toUpperCase()} ${b.text.toUpperCase()}`;
      if (multiWordClauses.has(bi)) {
        merged.push({ type: 'word', text: bi });
        idx += 1;
        continue;
      }
    }
    merged.push(a);
  }

  const topClauses = new Set([
    'SELECT',
    'FROM',
    'WHERE',
    'JOIN',
    'LEFT JOIN',
    'RIGHT JOIN',
    'INNER JOIN',
    'OUTER JOIN',
    'FULL JOIN',
    'CROSS JOIN',
    'LEFT OUTER JOIN',
    'RIGHT OUTER JOIN',
    'FULL OUTER JOIN',
    'GROUP BY',
    'ORDER BY',
    'HAVING',
    'LIMIT',
    'OFFSET',
    'UNION',
    'UNION ALL',
    'INSERT INTO',
    'VALUES',
    'UPDATE',
    'SET',
    'DELETE FROM',
    'CREATE TABLE',
    'ALTER TABLE',
    'DROP TABLE',
    'CREATE VIEW',
    'CREATE INDEX',
    'WITH',
  ]);
  const subClauses = new Set(['AND', 'OR', 'ON', 'WHEN', 'ELSE']);

  const lines: string[] = [];
  let current = '';
  let indent = 0;

  const pushLine = () => {
    const trimmed = current.trim();
    if (trimmed) lines.push('  '.repeat(Math.max(0, indent)) + trimmed);
    current = '';
  };

  for (let idx = 0; idx < merged.length; idx += 1) {
    const tok = merged[idx];
    const upper = tok.type === 'word' ? tok.text.toUpperCase() : '';

    if (tok.type === 'comment') {
      pushLine();
      lines.push('  '.repeat(Math.max(0, indent)) + tok.text);
      continue;
    }

    if (tok.type === 'punct' && tok.text === ';') {
      current = `${current.trimEnd()};`;
      pushLine();
      lines.push('');
      indent = 0;
      continue;
    }

    if (tok.type === 'punct' && tok.text === ',') {
      current = `${current.trimEnd()},`;
      pushLine();
      continue;
    }

    if (tok.type === 'punct' && tok.text === '(') {
      const nextUpper = merged[idx + 1]?.type === 'word' ? merged[idx + 1].text.toUpperCase() : '';
      if (nextUpper === 'SELECT' || nextUpper === 'WITH') {
        current = `${current.trimEnd()} (`;
        pushLine();
        indent += 1;
      } else {
        current = current ? `${current.trimEnd()} (` : '(';
      }
      continue;
    }

    if (tok.type === 'punct' && tok.text === ')') {
      if (indent > 0 && current.trim() === '') {
        indent -= 1;
        current = ')';
      } else if (indent > 0 && !current.includes('(')) {
        pushLine();
        indent -= 1;
        current = ')';
      } else {
        current = `${current.trimEnd()})`;
      }
      continue;
    }

    if (tok.type === 'word' && topClauses.has(upper)) {
      pushLine();
      if (upper === 'SELECT') {
        lines.push('  '.repeat(Math.max(0, indent)) + upper);
        indent += 1;
      } else if (
        upper === 'FROM' ||
        upper === 'WHERE' ||
        upper === 'GROUP BY' ||
        upper === 'ORDER BY' ||
        upper === 'HAVING' ||
        upper === 'LIMIT'
      ) {
        if (indent > 0) indent -= 1;
        current = upper;
      } else {
        current = upper;
      }
      continue;
    }

    if (tok.type === 'word' && subClauses.has(upper)) {
      pushLine();
      current = `  ${upper}`;
      continue;
    }

    const piece = tok.type === 'word' ? tok.text : tok.text;
    if (!current) {
      current = piece;
    } else if (current.endsWith('(') || piece.startsWith('.')) {
      current += piece;
    } else {
      current += ` ${piece}`;
    }
  }

  pushLine();
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export async function formatCodeSource(source: string, language: string): Promise<string> {
  const lang = language.toLowerCase();

  if (JSON_LANGS.has(lang)) {
    try {
      return formatLosslessJson(source, 2);
    } catch {
      // Fallback to js-beautify for JSONC / trailing commas / comments
    }
  }

  if (lang === 'sql') {
    return formatSql(source);
  }

  if (CSS_LIKE_LANGS.has(lang)) {
    const mod = await import('js-beautify');
    const cssBeautify = mod.css ?? mod.default?.css;
    if (typeof cssBeautify === 'function') {
      return cssBeautify(source, {
        indent_size: 2,
        newline_between_rules: true,
        selector_separator_newline: true,
        end_with_newline: true,
      });
    }
  }

  if (MARKUP_LANGS.has(lang)) {
    const mod = await import('js-beautify');
    const htmlBeautify = mod.html ?? mod.default?.html;
    if (typeof htmlBeautify === 'function') {
      return htmlBeautify(source, {
        indent_size: 2,
        wrap_line_length: 120,
        indent_inner_html: true,
        preserve_newlines: true,
        max_preserve_newlines: 2,
        end_with_newline: true,
      });
    }
  }

  if (JS_LIKE_LANGS.has(lang) || JSON_LANGS.has(lang)) {
    const mod = await import('js-beautify');
    const jsBeautify = mod.js ?? mod.default?.js;
    if (typeof jsBeautify === 'function') {
      return jsBeautify(source, {
        indent_size: 2,
        preserve_newlines: true,
        max_preserve_newlines: 2,
        space_in_empty_paren: false,
        break_chained_methods: false,
        brace_style: 'collapse',
        e4x: lang === 'jsx' || lang === 'tsx',
        end_with_newline: true,
      });
    }
  }

  return source;
}
