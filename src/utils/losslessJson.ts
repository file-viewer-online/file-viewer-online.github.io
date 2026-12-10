type JsonParseReviverContext = {
  source?: string;
};

type JsonParseWithContext = (
  text: string,
  reviver?: (
    this: unknown,
    key: string,
    value: unknown,
    context?: JsonParseReviverContext
  ) => unknown
) => unknown;

/**
 * Wrapper for JSON numeric literals whose exact decimal representation would be
 * altered or rounded if converted through IEEE-754 double and back via String().
 */
export class JsonRawNumber {
  readonly raw: string;

  constructor(raw: string) {
    this.raw = raw;
  }

  toString(): string {
    return this.raw;
  }

  valueOf(): number {
    return Number(this.raw);
  }
}

export function isJsonRawNumber(value: unknown): value is JsonRawNumber {
  return value instanceof JsonRawNumber;
}

export function isJsonContainer(
  value: unknown
): value is Record<string, unknown> | unknown[] {
  return value !== null && typeof value === 'object' && !(value instanceof JsonRawNumber);
}

export function isJsonPlainObject(
  value: unknown
): value is Record<string, unknown> {
  return isJsonContainer(value) && !Array.isArray(value);
}

const SUPPORTS_PARSE_SOURCE = (() => {
  try {
    let sawSource = false;
    (JSON.parse as unknown as JsonParseWithContext)(
      '9007199254740993',
      (_key, value, context) => {
        if (context?.source === '9007199254740993') {
          sawSource = true;
        }
        return value;
      }
    );
    return sawSource;
  } catch {
    return false;
  }
})();

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isDigit1to9(code: number): boolean {
  return code >= 49 && code <= 57;
}

/**
 * Strict RFC 8259 JSON parser that preserves exact raw numeric tokens whenever
 * `String(Number(raw)) !== raw`. Used as fallback when ES2025 `context.source`
 * is unavailable, and exported for direct testing.
 */
export function parseLosslessJsonFallback(text: string): unknown {
  const len = text.length;
  let pos = 0;

  function skipWhitespace(): void {
    while (pos < len) {
      const ch = text.charCodeAt(pos);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
        pos += 1;
      } else {
        break;
      }
    }
  }

  function syntaxError(msg: string): SyntaxError {
    return new SyntaxError(`${msg} at position ${pos}`);
  }

  function parseString(): string {
    const start = pos;
    pos += 1; // skip opening "
    while (pos < len) {
      const code = text.charCodeAt(pos);
      if (code < 0x20) {
        throw syntaxError('Unescaped control character in JSON string');
      }
      if (code === 92 /* \ */) {
        pos += 1;
        if (pos >= len) {
          throw syntaxError('Unterminated escape sequence in JSON string');
        }
        pos += 1;
        continue;
      }
      if (code === 34 /* " */) {
        pos += 1;
        return JSON.parse(text.slice(start, pos)) as string;
      }
      pos += 1;
    }
    throw syntaxError('Unterminated JSON string');
  }

  function parseNumber(): number | JsonRawNumber {
    const start = pos;
    if (text.charCodeAt(pos) === 45 /* - */) {
      pos += 1;
    }
    if (pos >= len) {
      throw syntaxError('Unexpected end of JSON input in number');
    }

    const firstDigit = text.charCodeAt(pos);
    if (firstDigit === 48 /* 0 */) {
      pos += 1;
      if (pos < len && isDigit(text.charCodeAt(pos))) {
        throw syntaxError('Leading zero in JSON number');
      }
    } else if (isDigit1to9(firstDigit)) {
      pos += 1;
      while (pos < len && isDigit(text.charCodeAt(pos))) {
        pos += 1;
      }
    } else {
      throw syntaxError('Invalid JSON number');
    }

    if (pos < len && text.charCodeAt(pos) === 46 /* . */) {
      pos += 1;
      if (pos >= len || !isDigit(text.charCodeAt(pos))) {
        throw syntaxError('Invalid fraction in JSON number');
      }
      while (pos < len && isDigit(text.charCodeAt(pos))) {
        pos += 1;
      }
    }

    if (pos < len) {
      const exp = text.charCodeAt(pos);
      if (exp === 101 /* e */ || exp === 69 /* E */) {
        pos += 1;
        if (pos < len) {
          const sign = text.charCodeAt(pos);
          if (sign === 43 /* + */ || sign === 45 /* - */) {
            pos += 1;
          }
        }
        if (pos >= len || !isDigit(text.charCodeAt(pos))) {
          throw syntaxError('Invalid exponent in JSON number');
        }
        while (pos < len && isDigit(text.charCodeAt(pos))) {
          pos += 1;
        }
      }
    }

    const raw = text.slice(start, pos);
    const num = Number(raw);
    return String(num) === raw ? num : new JsonRawNumber(raw);
  }

  function parseArray(): unknown[] {
    pos += 1; // skip [
    skipWhitespace();
    const arr: unknown[] = [];
    if (pos < len && text.charCodeAt(pos) === 93 /* ] */) {
      pos += 1;
      return arr;
    }

    while (true) {
      arr.push(parseValue());
      skipWhitespace();
      if (pos >= len) {
        throw syntaxError('Unterminated JSON array');
      }
      const ch = text.charCodeAt(pos);
      if (ch === 44 /* , */) {
        pos += 1;
        continue;
      }
      if (ch === 93 /* ] */) {
        pos += 1;
        return arr;
      }
      throw syntaxError('Expected "," or "]" in JSON array');
    }
  }

  function parseObject(): Record<string, unknown> {
    pos += 1; // skip {
    skipWhitespace();
    const obj: Record<string, unknown> = {};
    if (pos < len && text.charCodeAt(pos) === 125 /* } */) {
      pos += 1;
      return obj;
    }

    while (true) {
      skipWhitespace();
      if (pos >= len || text.charCodeAt(pos) !== 34 /* " */) {
        throw syntaxError('Expected string property key in JSON object');
      }
      const key = parseString();
      skipWhitespace();
      if (pos >= len || text.charCodeAt(pos) !== 58 /* : */) {
        throw syntaxError('Expected ":" after property key in JSON object');
      }
      pos += 1;
      const val = parseValue();
      if (key === '__proto__') {
        Object.defineProperty(obj, key, {
          value: val,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      } else {
        obj[key] = val;
      }

      skipWhitespace();
      if (pos >= len) {
        throw syntaxError('Unterminated JSON object');
      }
      const ch = text.charCodeAt(pos);
      if (ch === 44 /* , */) {
        pos += 1;
        continue;
      }
      if (ch === 125 /* } */) {
        pos += 1;
        return obj;
      }
      throw syntaxError('Expected "," or "}" in JSON object');
    }
  }

  function parseValue(): unknown {
    skipWhitespace();
    if (pos >= len) {
      throw syntaxError('Unexpected end of JSON input');
    }

    const ch = text.charCodeAt(pos);
    if (ch === 123 /* { */) return parseObject();
    if (ch === 91 /* [ */) return parseArray();
    if (ch === 34 /* " */) return parseString();
    if (ch === 116 /* t */ && text.startsWith('true', pos)) {
      pos += 4;
      return true;
    }
    if (ch === 102 /* f */ && text.startsWith('false', pos)) {
      pos += 5;
      return false;
    }
    if (ch === 110 /* n */ && text.startsWith('null', pos)) {
      pos += 4;
      return null;
    }
    if (ch === 45 /* - */ || isDigit(ch)) {
      return parseNumber();
    }
    throw syntaxError(`Unexpected token "${text[pos]}"`);
  }

  const result = parseValue();
  skipWhitespace();
  if (pos !== len) {
    throw syntaxError(`Unexpected trailing character "${text[pos]}"`);
  }
  return result;
}

/**
 * Parses JSON without losing precision on 64-bit integers, arbitrary-precision
 * decimals, `-0`, or formatting-significant numeric literals.
 */
export function parseLosslessJson(text: string): unknown {
  if (!SUPPORTS_PARSE_SOURCE) {
    return parseLosslessJsonFallback(text);
  }

  return (JSON.parse as unknown as JsonParseWithContext)(
    text,
    (_key, value, context) => {
      if (
        typeof value === 'number' &&
        typeof context?.source === 'string' &&
        String(value) !== context.source
      ) {
        return new JsonRawNumber(context.source);
      }
      return value;
    }
  );
}

function serializeNode(value: unknown, indentStep: number, depth: number): string {
  if (value === null) return 'null';
  if (isJsonRawNumber(value)) return value.raw;

  const kind = typeof value;
  if (kind === 'string') return JSON.stringify(value);
  if (kind === 'boolean') return value ? 'true' : 'false';
  if (kind === 'number') return Number.isFinite(value as number) ? String(value) : 'null';
  if (kind === 'bigint') return (value as bigint).toString();

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items: string[] = new Array(value.length);
    for (let i = 0; i < value.length; i += 1) {
      const el = value[i];
      const elKind = typeof el;
      if (el === undefined || elKind === 'function' || elKind === 'symbol') {
        items[i] = 'null';
      } else {
        items[i] = serializeNode(el, indentStep, depth + 1);
      }
    }
    if (indentStep === 0) {
      return `[${items.join(',')}]`;
    }
    const pad = ' '.repeat(indentStep * (depth + 1));
    const closePad = ' '.repeat(indentStep * depth);
    return `[\n${pad}${items.join(`,\n${pad}`)}\n${closePad}]`;
  }

  if (kind === 'object') {
    const rec = value as Record<string, unknown>;
    const keys = Object.keys(rec);
    const entries: string[] = [];
    const sep = indentStep > 0 ? ': ' : ':';
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      const propVal = rec[key];
      const propKind = typeof propVal;
      if (propVal === undefined || propKind === 'function' || propKind === 'symbol') {
        continue;
      }
      entries.push(`${JSON.stringify(key)}${sep}${serializeNode(propVal, indentStep, depth + 1)}`);
    }
    if (entries.length === 0) return '{}';
    if (indentStep === 0) {
      return `{${entries.join(',')}}`;
    }
    const pad = ' '.repeat(indentStep * (depth + 1));
    const closePad = ' '.repeat(indentStep * depth);
    return `{\n${pad}${entries.join(`,\n${pad}`)}\n${closePad}}`;
  }

  return 'null';
}

/**
 * Serializes a JSON value (including `JsonRawNumber` tokens) back to valid JSON
 * without precision loss.
 */
export function stringifyLosslessJson(value: unknown, space = 0): string {
  const indentStep =
    typeof space === 'number' && Number.isFinite(space)
      ? Math.min(10, Math.max(0, Math.floor(space)))
      : 0;
  return serializeNode(value, indentStep, 0);
}

/**
 * Formats a raw JSON string while preserving exact numeric literals.
 * Throws SyntaxError if input is not valid JSON.
 */
export function formatLosslessJson(raw: string, space = 2): string {
  return stringifyLosslessJson(parseLosslessJson(raw), space);
}

/**
 * Best-effort lossless JSON formatter; returns null if input is invalid JSON.
 */
export function tryFormatLosslessJson(raw: string, space = 2): string | null {
  try {
    return formatLosslessJson(raw, space);
  } catch {
    return null;
  }
}
