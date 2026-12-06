import DOMPurify from 'dompurify';

export interface EmailAttachment {
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface ParsedEmail {
  subject: string;
  from: string;
  to: string;
  cc: string;
  date: string;
  snapshotUrl?: string;
  textBody: string;
  htmlBody: string;
  attachments: EmailAttachment[];
}

export interface CalendarEvent {
  uid: string;
  summary: string;
  start: string;
  end: string;
  location: string;
  organizer: string;
  status: string;
  description: string;
  url: string;
  rrule: string;
}

export interface ContactCard {
  name: string;
  org: string;
  title: string;
  emails: string[];
  phones: string[];
  addresses: string[];
  urls: string[];
  bday: string;
  note: string;
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  try {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return new Uint8Array(0);
  }
}

function decodeQuotedPrintableBytes(input: string): Uint8Array {
  const normalized = input.replace(/=\r?\n/g, '');
  const out: number[] = [];
  for (let i = 0; i < normalized.length; i += 1) {
    if (normalized[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(normalized.slice(i + 1, i + 3))) {
      out.push(parseInt(normalized.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      out.push(normalized.charCodeAt(i) & 0xff);
    }
  }
  return new Uint8Array(out);
}

function decodeWithCharset(bytes: Uint8Array, charset = 'utf-8'): string {
  try {
    return new TextDecoder(charset, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
}

function decodeRfc2047Words(raw: string): string {
  return raw.replace(
    /=\?([^?]+)\?([BQ])\?([^?]+)\?=(?:\s+(?==\?))/gi,
    (_m, cs: string, enc: string, payload: string) => {
      const bytes =
        enc.toUpperCase() === 'B'
          ? decodeBase64ToBytes(payload)
          : decodeQuotedPrintableBytes(payload.replace(/_/g, ' '));
      return decodeWithCharset(bytes, cs);
    }
  ).replace(/=\?([^?]+)\?([BQ])\?([^?]+)\?=/gi, (_m, cs: string, enc: string, payload: string) => {
    const bytes =
      enc.toUpperCase() === 'B'
        ? decodeBase64ToBytes(payload)
        : decodeQuotedPrintableBytes(payload.replace(/_/g, ' '));
    return decodeWithCharset(bytes, cs);
  });
}

function parseHeadersMap(headerBlock: string): Map<string, string> {
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, ' ');
  const map = new Map<string, string>();
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = decodeRfc2047Words(line.slice(idx + 1).trim());
    if (!map.has(key)) {
      map.set(key, val);
    }
  }
  return map;
}

function parseParam(headerVal: string, param: string): string {
  const re = new RegExp(`;\\s*${param}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i');
  const m = headerVal.match(re);
  return (m?.[1] ?? m?.[2] ?? '').trim();
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function parseEml(rawText: string): ParsedEmail {
  const sepMatch = rawText.match(/\r?\n\r?\n/);
  const sepIdx = sepMatch?.index ?? -1;
  const headerBlock = sepIdx >= 0 ? rawText.slice(0, sepIdx) : rawText;
  const rootBody = sepIdx >= 0 ? rawText.slice(sepIdx + sepMatch![0].length) : '';

  const headers = parseHeadersMap(headerBlock);
  let textBody = '';
  let rawHtmlBody = '';
  const attachments: EmailAttachment[] = [];
  const inlineAssets = new Map<string, string>();

  function walkPart(partHeaders: Map<string, string>, body: string, depth: number) {
    if (depth > 4) return;
    const ct = partHeaders.get('content-type') ?? 'text/plain; charset=utf-8';
    const cte = (partHeaders.get('content-transfer-encoding') ?? '').toLowerCase();
    const cd = partHeaders.get('content-disposition') ?? '';
    const contentId = (partHeaders.get('content-id') ?? '').replace(/^<|>$/g, '').trim();
    const contentLocation = (partHeaders.get('content-location') ?? '').trim();
    const mimeType = (ct.split(';')[0] ?? 'text/plain').trim().toLowerCase();
    const boundary = parseParam(ct, 'boundary');

    if (mimeType.startsWith('multipart/') && boundary) {
      const marker = `--${boundary}`;
      const segments = body.split(marker);
      for (const seg of segments) {
        const trimmedSeg = seg.replace(/^\r?\n/, '');
        if (!trimmedSeg || trimmedSeg.startsWith('--')) continue;
        const innerSep = trimmedSeg.match(/\r?\n\r?\n/);
        if (!innerSep || innerSep.index === undefined) continue;
        const subHeaderBlock = trimmedSeg.slice(0, innerSep.index);
        const subBody = trimmedSeg.slice(innerSep.index + innerSep[0].length);
        walkPart(parseHeadersMap(subHeaderBlock), subBody, depth + 1);
      }
      return;
    }

    const charset = parseParam(ct, 'charset') || 'utf-8';
    let decodedBytes: Uint8Array;
    if (cte === 'base64') {
      decodedBytes = decodeBase64ToBytes(body);
    } else if (cte === 'quoted-printable') {
      decodedBytes = decodeQuotedPrintableBytes(body);
    } else {
      decodedBytes = new TextEncoder().encode(body);
    }

    if (
      (contentId || contentLocation) &&
      mimeType !== 'text/html' &&
      decodedBytes.byteLength > 0 &&
      decodedBytes.byteLength <= 2_000_000
    ) {
      const dataUri = `data:${mimeType};base64,${bytesToBase64(decodedBytes)}`;
      if (contentId) inlineAssets.set(`cid:${contentId}`, dataUri);
      if (contentLocation) inlineAssets.set(contentLocation, dataUri);
    }

    const filename =
      decodeRfc2047Words(parseParam(cd, 'filename') || parseParam(ct, 'name'));
    const isAttachment =
      cd.toLowerCase().startsWith('attachment') ||
      (filename !== '' && !mimeType.startsWith('text/'));

    if (isAttachment && filename) {
      attachments.push({
        filename,
        contentType: mimeType,
        bytes: decodedBytes,
      });
      return;
    }

    const decodedText =
      cte === 'base64' || cte === 'quoted-printable'
        ? decodeWithCharset(decodedBytes, charset)
        : body;

    if (mimeType === 'text/html' && !rawHtmlBody) {
      rawHtmlBody = decodedText;
    } else if (mimeType === 'text/plain' && !textBody) {
      textBody = decodedText.trim();
    }
  }

  walkPart(headers, rootBody, 0);

  let htmlBody = '';
  if (rawHtmlBody) {
    let rewritten = rawHtmlBody;
    for (const [key, dataUri] of inlineAssets.entries()) {
      if (key) {
        rewritten = rewritten.replaceAll(key, dataUri);
      }
    }
    htmlBody = DOMPurify.sanitize(rewritten, { WHOLE_DOCUMENT: false });
  }

  return {
    subject: headers.get('subject') || '(No subject)',
    from: headers.get('from') || '',
    to: headers.get('to') || '',
    cc: headers.get('cc') || '',
    date: headers.get('date') || '',
    snapshotUrl: headers.get('snapshot-content-location') || undefined,
    textBody,
    htmlBody,
    attachments,
  };
}

function unfoldLines(text: string): string[] {
  return text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
}

function unescapeStructuredText(val: string): string {
  return val
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function formatIcsDate(raw: string): string {
  const clean = raw.trim();
  const m = clean.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return clean;
  const datePart = `${m[1]}-${m[2]}-${m[3]}`;
  if (!m[4]) return datePart;
  return `${datePart} ${m[4]}:${m[5]}${m[7] ? ' UTC' : ''}`;
}

export function parseIcs(rawText: string): CalendarEvent[] {
  const lines = unfoldLines(rawText);
  const events: CalendarEvent[] = [];
  let cur: CalendarEvent | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^BEGIN:VEVENT$/i.test(trimmed) || /^BEGIN:VTODO$/i.test(trimmed)) {
      cur = {
        uid: '',
        summary: 'Untitled event',
        start: '',
        end: '',
        location: '',
        organizer: '',
        status: '',
        description: '',
        url: '',
        rrule: '',
      };
      continue;
    }
    if ((/^END:VEVENT$/i.test(trimmed) || /^END:VTODO$/i.test(trimmed)) && cur) {
      events.push(cur);
      cur = null;
      continue;
    }
    if (!cur) continue;

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawKey = trimmed.slice(0, colonIdx);
    const key = rawKey.split(';')[0].toUpperCase();
    const val = unescapeStructuredText(trimmed.slice(colonIdx + 1).trim());

    switch (key) {
      case 'UID':
        cur.uid = val;
        break;
      case 'SUMMARY':
        if (val) cur.summary = val;
        break;
      case 'DTSTART':
        cur.start = formatIcsDate(val);
        break;
      case 'DTEND':
      case 'DUE':
        cur.end = formatIcsDate(val);
        break;
      case 'LOCATION':
        cur.location = val;
        break;
      case 'ORGANIZER':
        cur.organizer = val.replace(/^mailto:/i, '');
        break;
      case 'STATUS':
        cur.status = val;
        break;
      case 'DESCRIPTION':
        cur.description = val;
        break;
      case 'URL':
        cur.url = val;
        break;
      case 'RRULE':
        cur.rrule = val;
        break;
    }
  }

  return events;
}

export function parseVcf(rawText: string): ContactCard[] {
  const lines = unfoldLines(rawText);
  const cards: ContactCard[] = [];
  let cur: ContactCard | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^BEGIN:VCARD$/i.test(trimmed)) {
      cur = {
        name: '',
        org: '',
        title: '',
        emails: [],
        phones: [],
        addresses: [],
        urls: [],
        bday: '',
        note: '',
      };
      continue;
    }
    if (/^END:VCARD$/i.test(trimmed) && cur) {
      if (!cur.name) cur.name = cur.emails[0] || cur.phones[0] || 'Unnamed contact';
      cards.push(cur);
      cur = null;
      continue;
    }
    if (!cur) continue;

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 0) continue;
    const rawKey = trimmed.slice(0, colonIdx);
    const parts = rawKey.split(';');
    const key = parts[0].replace(/^item\d+\./i, '').toUpperCase();
    const isQp = parts.some((p) => /ENCODING=QUOTED-PRINTABLE/i.test(p));
    let val = trimmed.slice(colonIdx + 1).trim();
    if (isQp) {
      val = decodeWithCharset(decodeQuotedPrintableBytes(val), 'utf-8');
    }
    val = unescapeStructuredText(val);
    if (!val) continue;

    switch (key) {
      case 'FN':
        cur.name = val;
        break;
      case 'N':
        if (!cur.name) {
          const [last, first] = val.split(';');
          cur.name = [first, last].filter(Boolean).join(' ').trim();
        }
        break;
      case 'ORG':
        cur.org = val.split(';').filter(Boolean).join(' · ');
        break;
      case 'TITLE':
        cur.title = val;
        break;
      case 'EMAIL':
        cur.emails.push(val);
        break;
      case 'TEL':
        cur.phones.push(val);
        break;
      case 'ADR': {
        const formatted = val.split(';').map((s) => s.trim()).filter(Boolean).join(', ');
        if (formatted) cur.addresses.push(formatted);
        break;
      }
      case 'URL':
        cur.urls.push(val);
        break;
      case 'BDAY':
        cur.bday = val;
        break;
      case 'NOTE':
        cur.note = val;
        break;
    }
  }

  return cards;
}
