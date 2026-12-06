import '../styles/viewer-chrome.css';
import '../styles/media.css';
import { Code2, Copy, Download, Moon, Sun, Type } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ViewerProps } from '../types';
import { copyToClipboard, downloadBlob, stripExtension } from '../utils/clipboard';
import { getMimeType } from '../utils/fileDetect';
import { formatBytes } from '../utils/formatBytes';

const PRESETS: Array<{ id: string; label: string; sample: string }> = [
  {
    id: 'en',
    label: 'Pangram',
    sample: 'The quick brown fox jumps over a lazy dog. 0123456789 !@#$%&*()',
  },
  {
    id: 'intl',
    label: 'Extended Latin',
    sample: 'Typography Specimen · ÀÁÂÃÄÅ ÆÇ ÈÉÊË Ñ ÒÓÔÕÖ Ø ÙÚÛÜ ß · €£¥ §¶†‡ · Aa Bb Cc 123',
  },
  {
    id: 'code',
    label: 'Code',
    sample: 'const render = (x: number) => (x !== 0 && x <= 99 ? `0x${x.toString(16)}` : null);',
  },
];

const WATERFALL_SIZES = [12, 16, 20, 28, 36, 48] as const;

const GLYPH_SET = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).concat([
  '€',
  '£',
  '¥',
  '§',
  '¶',
  '©',
  '®',
  '™',
  '°',
  '±',
  '×',
  '÷',
  '—',
  '…',
]);

export default function FontViewer({ tab, onNotify }: ViewerProps) {
  const [familyName, setFamilyName] = useState<string>('sans-serif');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sampleText, setSampleText] = useState(PRESETS[0].sample);
  const [previewSize, setPreviewSize] = useState(34);
  const [letterSpacingEm, setLetterSpacingEm] = useState(0);
  const [lineHeight, setLineHeight] = useState(1.35);
  const [features, setFeatures] = useState<{
    liga: boolean;
    tnum: boolean;
    smcp: boolean;
    zero: boolean;
  }>({ liga: true, tnum: false, smcp: false, zero: false });
  const [darkCard, setDarkCard] = useState(false);
  const [selectedGlyph, setSelectedGlyph] = useState<string>('A');

  useEffect(() => {
    let cancelled = false;
    let activeFace: FontFace | null = null;
    setLoading(true);
    setError(null);

    const uniqueName = `FvoPreviewFont_${tab.id.replace(/[^a-zA-Z0-9]/g, '')}`;
    const face = new FontFace(uniqueName, tab.buffer);

    face
      .load()
      .then((loaded) => {
        if (cancelled) return;
        document.fonts.add(loaded);
        activeFace = loaded;
        setFamilyName(`"${uniqueName}", system-ui, sans-serif`);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Browser could not decode this font file');
        setLoading(false);
      });

    return () => {
      cancelled = true;
      if (activeFace) {
        document.fonts.delete(activeFace);
      }
    };
  }, [tab.id, tab.buffer]);

  const fontFeatureSettings = [
    `"liga" ${features.liga ? 1 : 0}`,
    `"tnum" ${features.tnum ? 1 : 0}`,
    `"smcp" ${features.smcp ? 1 : 0}`,
    `"zero" ${features.zero ? 1 : 0}`,
  ].join(', ');

  const specimenStyle: React.CSSProperties = {
    fontFamily: familyName,
    letterSpacing: `${letterSpacingEm}em`,
    lineHeight,
    fontFeatureSettings,
  };

  const handleCopyCss = () => {
    const cleanFamily = stripExtension(tab.name).replace(/[^a-zA-Z0-9 _-]/g, '') || 'CustomFont';
    const css = `@font-face {\n  font-family: '${cleanFamily}';\n  src: url('./${tab.name}');\n  font-display: swap;\n}\n\n.specimen {\n  font-family: '${cleanFamily}', sans-serif;\n  letter-spacing: ${letterSpacingEm}em;\n  line-height: ${lineHeight};\n  font-feature-settings: ${fontFeatureSettings};\n}`;
    void copyToClipboard(css).then((ok) =>
      onNotify(ok ? 'Copied @font-face CSS snippet' : 'Copy failed', ok ? 'info' : 'warn')
    );
  };

  const handleDownload = () => {
    const mime = getMimeType(tab.name, 'font');
    downloadBlob(tab.buffer, tab.name, mime);
    onNotify(`Downloaded ${tab.name}`);
  };

  const glyphHex = `U+${selectedGlyph.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;

  return (
    <div className="dv-font-wrap">
      <div className="dv-toolbar">
        <div className="dv-toolbar-group" style={{ flex: 1 }}>
          <div className="dv-segmented" role="group" aria-label="Sample presets">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`dv-segmented-btn ${sampleText === p.sample ? 'is-active' : ''}`}
                onClick={() => setSampleText(p.sample)}
              >
                {p.label}
              </button>
            ))}
          </div>

          <label className="dv-font-slider" title="Font size">
            <Type size={13} />
            <span>{previewSize}px</span>
            <input
              type="range"
              min={14}
              max={84}
              value={previewSize}
              onChange={(e) => setPreviewSize(Number(e.target.value))}
            />
          </label>

          <label className="dv-font-slider" title="Letter spacing">
            <span>Track {letterSpacingEm >= 0 ? `+${letterSpacingEm}` : letterSpacingEm}em</span>
            <input
              type="range"
              min={-0.05}
              max={0.25}
              step={0.01}
              value={letterSpacingEm}
              onChange={(e) => setLetterSpacingEm(Number(e.target.value))}
            />
          </label>

          <label className="dv-font-slider" title="Line height">
            <span>Lead {lineHeight}</span>
            <input
              type="range"
              min={1}
              max={2.2}
              step={0.05}
              value={lineHeight}
              onChange={(e) => setLineHeight(Number(e.target.value))}
            />
          </label>

          <div className="dv-segmented" role="group" aria-label="OpenType features">
            {(['liga', 'tnum', 'smcp', 'zero'] as const).map((tag) => (
              <button
                key={tag}
                type="button"
                className={`dv-segmented-btn ${features[tag] ? 'is-active' : ''}`}
                onClick={() => setFeatures((f) => ({ ...f, [tag]: !f[tag] }))}
                title={`Toggle OpenType feature ${tag}`}
              >
                {tag}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="dv-btn dv-btn--icon"
            onClick={() => setDarkCard((d) => !d)}
            title="Toggle specimen card theme"
          >
            {darkCard ? <Sun size={13} /> : <Moon size={13} />}
          </button>
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">{formatBytes(tab.size)}</span>
          <button type="button" className="dv-btn" onClick={handleCopyCss}>
            <Code2 size={13} />
            <span>Copy CSS</span>
          </button>
          <button type="button" className="dv-btn" onClick={handleDownload}>
            <Download size={13} />
            <span>Download</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="dv-banner-error">
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="dv-state-box">
          <div className="dv-spinner" />
          <span>Loading font specimen…</span>
        </div>
      ) : (
        <div className="dv-font-scroll">
          <div className={`dv-font-sheet ${darkCard ? 'is-dark-card' : ''}`}>
            <input
              type="text"
              className="dv-font-input"
              aria-label="Custom specimen text"
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
            />

            <div
              className="dv-font-hero"
              style={{ ...specimenStyle, fontSize: previewSize }}
            >
              {sampleText || 'Type above to preview glyphs…'}
            </div>

            <div className="dv-font-waterfall">
              {WATERFALL_SIZES.map((sz) => (
                <div key={sz} className="dv-font-wf-row">
                  <span className="dv-font-wf-label">{sz}px</span>
                  <div
                    className="dv-font-wf-sample"
                    style={{ ...specimenStyle, fontSize: sz }}
                  >
                    {sampleText || PRESETS[0].sample}
                  </div>
                </div>
              ))}
            </div>

            <div className="dv-font-glyph-section">
              <div className="dv-font-glyph-header">
                <div className="dv-font-glyph-spot">
                  <span className="dv-font-glyph-big" style={{ fontFamily: familyName }}>
                    {selectedGlyph}
                  </span>
                  <div className="dv-font-glyph-meta">
                    <strong>{glyphHex}</strong>
                    <span>HTML: &amp;#{selectedGlyph.codePointAt(0)};</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="dv-btn"
                  onClick={() =>
                    void copyToClipboard(selectedGlyph).then((ok) =>
                      onNotify(ok ? `Copied glyph ${selectedGlyph}` : 'Copy failed', ok ? 'info' : 'warn')
                    )
                  }
                >
                  <Copy size={12} />
                  <span>Copy Glyph</span>
                </button>
              </div>

              <div className="dv-font-glyph-grid" style={{ fontFamily: familyName }}>
                {GLYPH_SET.map((g, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={`dv-font-glyph-cell ${selectedGlyph === g ? 'is-active' : ''}`}
                    onClick={() => setSelectedGlyph(g)}
                    title={`${g} (U+${g.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')})`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
