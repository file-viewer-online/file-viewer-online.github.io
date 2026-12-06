import { Download, Type } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ViewerProps } from '../types';
import { downloadBlob } from '../utils/clipboard';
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

export default function FontViewer({ tab, onNotify }: ViewerProps) {
  const [familyName, setFamilyName] = useState<string>('sans-serif');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sampleText, setSampleText] = useState(PRESETS[0].sample);
  const [previewSize, setPreviewSize] = useState(34);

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

  const handleDownload = () => {
    const mime = getMimeType(tab.name, 'font');
    downloadBlob(tab.buffer, tab.name, mime);
    onNotify(`Downloaded ${tab.name}`);
  };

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

          <label className="dv-font-slider">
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
        </div>

        <div className="dv-toolbar-group">
          <span className="dv-stat-pill">{formatBytes(tab.size)}</span>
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
          <div className="dv-font-sheet">
            <input
              type="text"
              className="dv-font-input"
              aria-label="Custom specimen text"
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
            />

            <div
              className="dv-font-hero"
              style={{ fontFamily: familyName, fontSize: previewSize }}
            >
              {sampleText || 'Type above to preview glyphs…'}
            </div>

            <div className="dv-font-waterfall">
              {WATERFALL_SIZES.map((sz) => (
                <div key={sz} className="dv-font-wf-row">
                  <span className="dv-font-wf-label">{sz}px</span>
                  <div
                    className="dv-font-wf-sample"
                    style={{ fontFamily: familyName, fontSize: sz }}
                  >
                    {sampleText || PRESETS[0].sample}
                  </div>
                </div>
              ))}
            </div>

            <div className="dv-font-charset" style={{ fontFamily: familyName }}>
              <div>ABCDEFGHIJKLMNOPQRSTUVWXYZ</div>
              <div>abcdefghijklmnopqrstuvwxyz</div>
              <div>0123456789 !@#$%^&amp;*()-_=+[]&#123;&#125;;:&apos;&quot;,&lt;.&gt;/?\|~`</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
