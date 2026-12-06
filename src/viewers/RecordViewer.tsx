import '../styles/viewer-chrome.css';
import '../styles/document.css';
import { Calendar, Code2, Copy, Download, ExternalLink, Eye, Mail, Search, User, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { FormatEncodingControls } from '../components/FormatEncodingControls';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob } from '../utils/clipboard';
import { decodeBuffer } from '../utils/encoding';
import { formatBytes, formatNumber } from '../utils/formatBytes';
import { highlightMatches } from '../utils/highlightText';
import { parseEml, parseIcs, parseVcf } from '../utils/structuredParsers';

type RecordSubtype = 'eml' | 'ics' | 'vcf';

function detectRecordSubtype(name: string, text: string): RecordSubtype {
  const ext = (name.split('/').pop() ?? '').toLowerCase().split('.').pop() ?? '';
  if (ext === 'ics' || ext === 'ical') return 'ics';
  if (ext === 'vcf' || ext === 'vcard') return 'vcf';
  if (ext === 'eml') return 'eml';
  if (/^BEGIN:VCALENDAR\b/im.test(text)) return 'ics';
  if (/^BEGIN:VCARD\b/im.test(text)) return 'vcf';
  return 'eml';
}

export default function RecordViewer({
  tab,
  onChangeKind,
  onChangeEncoding,
  onNotify,
  searchInputRef,
  onOpenGeneratedFile,
}: ViewerProps) {
  const [mode, setMode] = useState<'formatted' | 'raw'>('formatted');
  const [query, setQuery] = useState('');

  const decoded = useMemo(
    () => decodeBuffer(tab.buffer, tab.encoding),
    [tab.buffer, tab.encoding]
  );

  const subtype = useMemo(
    () => detectRecordSubtype(tab.name, decoded.text.slice(0, 8192)),
    [tab.name, decoded.text]
  );

  const parsedEmail = useMemo(
    () => (subtype === 'eml' ? parseEml(decoded.text) : null),
    [subtype, decoded.text]
  );

  const parsedEvents = useMemo(
    () => (subtype === 'ics' ? parseIcs(decoded.text) : []),
    [subtype, decoded.text]
  );

  const parsedContacts = useMemo(
    () => (subtype === 'vcf' ? parseVcf(decoded.text) : []),
    [subtype, decoded.text]
  );

  const q = query.trim().toLowerCase();

  const filteredEvents = useMemo(() => {
    if (!q) return parsedEvents;
    return parsedEvents.filter((ev) =>
      `${ev.summary} ${ev.location} ${ev.organizer} ${ev.description} ${ev.start}`
        .toLowerCase()
        .includes(q)
    );
  }, [parsedEvents, q]);

  const filteredContacts = useMemo(() => {
    if (!q) return parsedContacts;
    return parsedContacts.filter((c) =>
      `${c.name} ${c.org} ${c.title} ${c.emails.join(' ')} ${c.phones.join(' ')} ${c.note}`
        .toLowerCase()
        .includes(q)
    );
  }, [parsedContacts, q]);

  const summaryPill = useMemo(() => {
    if (subtype === 'eml') {
      if (parsedEmail?.snapshotUrl) return 'Web Archive';
      const attCount = parsedEmail?.attachments.length ?? 0;
      return `Email${attCount > 0 ? ` · ${attCount} attachment${attCount > 1 ? 's' : ''}` : ''}`;
    }
    if (subtype === 'ics') {
      return `${formatNumber(parsedEvents.length)} event${parsedEvents.length === 1 ? '' : 's'}`;
    }
    return `${formatNumber(parsedContacts.length)} contact${parsedContacts.length === 1 ? '' : 's'}`;
  }, [subtype, parsedEmail, parsedEvents.length, parsedContacts.length]);

  const emlSrcDoc = useMemo(() => {
    if (!parsedEmail?.htmlBody) return '';
    return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:16px 20px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:14px;line-height:1.6;color:#16181d;background:#fff;word-break:break-word}img{max-width:100%;height:auto}table{border-collapse:collapse;max-width:100%}a{color:#126bcf}</style></head><body>${parsedEmail.htmlBody}</body></html>`;
  }, [parsedEmail]);

  return (
    <div className="dv-record-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1, minWidth: 200 }}>
          <div className="dv-segmented" role="tablist" aria-label="View mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'formatted'}
              className={`dv-segmented-btn ${mode === 'formatted' ? 'is-active' : ''}`}
              onClick={() => setMode('formatted')}
            >
              <Eye size={13} />
              <span>Formatted</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'raw'}
              className={`dv-segmented-btn ${mode === 'raw' ? 'is-active' : ''}`}
              onClick={() => setMode('raw')}
            >
              <Code2 size={13} />
              <span>Raw</span>
            </button>
          </div>

          <div className="dv-search-box">
            <span className="dv-search-icon" aria-hidden="true">
              <Search size={13} />
            </span>
            <input
              ref={searchInputRef}
              type="text"
              className="dv-search-input"
              placeholder={
                subtype === 'eml'
                  ? 'Highlight in raw/text…'
                  : subtype === 'ics'
                  ? 'Filter events…'
                  : 'Filter contacts…'
              }
              aria-label="Search record"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
            />
            {!query && <kbd className="dv-search-kbd">/</kbd>}
            <span className="dv-search-meta">
              {query && (
                <button
                  type="button"
                  className="dv-search-clear"
                  aria-label="Clear search"
                  onClick={() => setQuery('')}
                >
                  <X size={12} />
                </button>
              )}
            </span>
          </div>
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">
            {summaryPill} · {formatBytes(tab.size)}
          </span>
          <button
            type="button"
            className="dv-btn"
            onClick={() =>
              void copyToClipboard(decoded.text).then((ok) =>
                onNotify(ok ? 'Copied source text' : 'Failed to copy', ok ? 'info' : 'warn')
              )
            }
          >
            <Copy size={13} />
            <span>Copy</span>
          </button>
          <button
            type="button"
            className="dv-btn"
            onClick={() => {
              downloadBlob(decoded.text, tab.name, 'text/plain;charset=utf-8');
              onNotify(`Downloaded ${tab.name}`);
            }}
            title="Download file"
            aria-label="Download file"
          >
            <Download size={13} />
          </button>
          <span className="dv-divider-v" aria-hidden="true" />
          <FormatEncodingControls
            kind={tab.kind}
            encoding={tab.encoding}
            detectedEncoding={decoded.encoding}
            onChangeKind={(k) => onChangeKind(tab.id, k)}
            onChangeEncoding={(enc) => onChangeEncoding(tab.id, enc)}
          />
        </div>
      </div>

      <div className="dv-record-scroll">
        {mode === 'raw' ? (
          <pre className="dv-raw-paper">
            {query.trim() ? highlightMatches(decoded.text, query.trim()) : decoded.text}
          </pre>
        ) : subtype === 'eml' && parsedEmail ? (
          <div className="dv-record-stack">
            <div className="dv-record-card">
              <div className="dv-record-head">
                <Mail size={16} />
                <h2 className="dv-record-title">{parsedEmail.subject}</h2>
              </div>
              <dl className="dv-record-meta">
                {parsedEmail.from && (
                  <>
                    <dt>From</dt>
                    <dd>{parsedEmail.from}</dd>
                  </>
                )}
                {parsedEmail.to && (
                  <>
                    <dt>To</dt>
                    <dd>{parsedEmail.to}</dd>
                  </>
                )}
                {parsedEmail.cc && (
                  <>
                    <dt>Cc</dt>
                    <dd>{parsedEmail.cc}</dd>
                  </>
                )}
                {parsedEmail.date && (
                  <>
                    <dt>Date</dt>
                    <dd>{parsedEmail.date}</dd>
                  </>
                )}
                {parsedEmail.snapshotUrl && (
                  <>
                    <dt>Source</dt>
                    <dd>{parsedEmail.snapshotUrl}</dd>
                  </>
                )}
              </dl>

              {parsedEmail.htmlBody ? (
                <iframe
                  className="dv-eml-frame"
                  sandbox=""
                  srcDoc={emlSrcDoc}
                  title={parsedEmail.subject}
                />
              ) : (
                <pre className="dv-record-body">
                  {parsedEmail.textBody
                    ? query.trim()
                      ? highlightMatches(parsedEmail.textBody, query.trim())
                      : parsedEmail.textBody
                    : '(Empty message body)'}
                </pre>
              )}

              {parsedEmail.attachments.length > 0 && (
                <div className="dv-record-attachments">
                  <div className="dv-record-subhead">
                    Attachments ({parsedEmail.attachments.length})
                  </div>
                  <div className="dv-record-att-list">
                    {parsedEmail.attachments.map((att, idx) => (
                      <div key={idx} className="dv-record-att-row">
                        <span className="dv-zip-path" title={att.filename}>
                          {att.filename}
                        </span>
                        <div className="dv-toolbar-group" style={{ gap: 6 }}>
                          <span className="dv-stat-pill">{formatBytes(att.bytes.byteLength)}</span>
                          {onOpenGeneratedFile && (
                            <button
                              type="button"
                              className="dv-btn"
                              onClick={() => {
                                const buf = att.bytes.buffer.slice(
                                  att.bytes.byteOffset,
                                  att.bytes.byteOffset + att.bytes.byteLength
                                ) as ArrayBuffer;
                                onOpenGeneratedFile(att.filename, buf);
                              }}
                            >
                              <ExternalLink size={12} />
                              <span>Open</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="dv-btn dv-btn--ghost"
                            onClick={() => {
                              const copy = new Uint8Array(att.bytes.byteLength);
                              copy.set(att.bytes);
                              downloadBlob(copy.buffer, att.filename, att.contentType);
                              onNotify(`Downloaded ${att.filename}`);
                            }}
                            title={`Download ${att.filename}`}
                          >
                            <Download size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : subtype === 'ics' ? (
          <div className="dv-record-stack">
            {filteredEvents.length === 0 ? (
              <div className="dv-state-box">
                <Calendar size={24} />
                <p>No calendar events found.</p>
              </div>
            ) : (
              filteredEvents.map((ev, idx) => (
                <div key={ev.uid || idx} className="dv-record-card">
                  <div className="dv-record-head">
                    <Calendar size={16} />
                    <h2 className="dv-record-title">
                      {q ? highlightMatches(ev.summary, query.trim()) : ev.summary}
                    </h2>
                    {ev.status && <span className="dv-stat-pill">{ev.status}</span>}
                  </div>
                  <dl className="dv-record-meta">
                    {(ev.start || ev.end) && (
                      <>
                        <dt>When</dt>
                        <dd>
                          {ev.start}
                          {ev.end ? ` → ${ev.end}` : ''}
                        </dd>
                      </>
                    )}
                    {ev.location && (
                      <>
                        <dt>Location</dt>
                        <dd>{q ? highlightMatches(ev.location, query.trim()) : ev.location}</dd>
                      </>
                    )}
                    {ev.organizer && (
                      <>
                        <dt>Organizer</dt>
                        <dd>{ev.organizer}</dd>
                      </>
                    )}
                    {ev.rrule && (
                      <>
                        <dt>Repeats</dt>
                        <dd>
                          <code>{ev.rrule}</code>
                        </dd>
                      </>
                    )}
                  </dl>
                  {ev.description && (
                    <pre className="dv-record-body">
                      {q ? highlightMatches(ev.description, query.trim()) : ev.description}
                    </pre>
                  )}
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="dv-record-stack">
            {filteredContacts.length === 0 ? (
              <div className="dv-state-box">
                <User size={24} />
                <p>No contacts found.</p>
              </div>
            ) : (
              filteredContacts.map((c, idx) => (
                <div key={idx} className="dv-record-card">
                  <div className="dv-record-head">
                    <User size={16} />
                    <h2 className="dv-record-title">
                      {q ? highlightMatches(c.name, query.trim()) : c.name}
                    </h2>
                    {c.org && <span className="dv-stat-pill">{c.org}</span>}
                  </div>
                  <dl className="dv-record-meta">
                    {c.title && (
                      <>
                        <dt>Title</dt>
                        <dd>{c.title}</dd>
                      </>
                    )}
                    {c.emails.length > 0 && (
                      <>
                        <dt>Email</dt>
                        <dd>{c.emails.join(', ')}</dd>
                      </>
                    )}
                    {c.phones.length > 0 && (
                      <>
                        <dt>Phone</dt>
                        <dd>{c.phones.join(', ')}</dd>
                      </>
                    )}
                    {c.addresses.length > 0 && (
                      <>
                        <dt>Address</dt>
                        <dd>{c.addresses.join(' · ')}</dd>
                      </>
                    )}
                    {c.urls.length > 0 && (
                      <>
                        <dt>URL</dt>
                        <dd>{c.urls.join(', ')}</dd>
                      </>
                    )}
                    {c.bday && (
                      <>
                        <dt>Birthday</dt>
                        <dd>{c.bday}</dd>
                      </>
                    )}
                    {c.note && (
                      <>
                        <dt>Note</dt>
                        <dd>{c.note}</dd>
                      </>
                    )}
                  </dl>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
