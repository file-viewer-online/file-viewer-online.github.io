import '../styles/viewer-chrome.css';
import { X } from 'lucide-react';
import { useEffect } from 'react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<{ label: string; keys: string[] }>;
}> = [
  {
    title: 'Global & Navigation',
    items: [
      { label: 'Command palette & workspace quick-open', keys: ['⌘ / Ctrl', 'K'] },
      { label: 'Open local files', keys: ['⌘ / Ctrl', 'O'] },
      { label: 'Open local folder tree', keys: ['⌘ / Ctrl', 'Shift+O'] },
      { label: 'Toggle folder sidebar', keys: ['⌘ / Ctrl', 'B'] },
      { label: 'Paste text or file from clipboard', keys: ['⌘ / Ctrl', 'V'] },
      { label: 'Focus search in active viewer', keys: ['/'] },
      { label: 'Jump to next / previous match', keys: ['Enter', 'Shift+Enter'] },
      { label: 'Previous / next open tab', keys: ['Alt', '[ / ]'] },
      { label: 'Previous / next file in folder (← / → for images)', keys: ['Alt', '← / →'] },
      { label: 'Hide / show header & toolbar (Focus mode)', keys: ['Shift+F', 'Esc'] },
      { label: 'Show this shortcuts guide', keys: ['?'] },
    ],
  },
  {
    title: 'Tables, Code & Notebooks',
    items: [
      { label: 'Edit CSV / Excel cell & undo', keys: ['Double-click', '⌘/Ctrl+Z'] },
      { label: 'Go to line in Code view', keys: ['⌘ / Ctrl', 'G'] },
      { label: 'Format / beautify code (Raw toggle)', keys: ['Shift+Alt+F'] },
      { label: 'Select line range in Code view', keys: ['Shift', 'Click line #'] },
      { label: 'Step next / previous Notebook cell', keys: ['J / K'] },
    ],
  },
  {
    title: 'Images, RAW, PSD & 3D Models',
    items: [
      { label: 'Zoom in / out / Fit / 100%', keys: ['+', '-', '0', '1'] },
      { label: 'Rotate image / Toggle Info / Eyedropper', keys: ['R', 'I', 'C'] },
      { label: 'Switch multi-page TIFF frames', keys: ['[ / ]'] },
      { label: '3D CAD views (Iso, Front, Top, Right, Left, Back)', keys: ['1 – 6', 'R'] },
      { label: '3D center / frame visible object', keys: ['F'] },
    ],
  },
  {
    title: 'Mind Maps, Slides, Books & Media',
    items: [
      { label: 'Navigate XMind topics / collapse / Fit', keys: ['Arrows', 'Space', 'F'] },
      { label: 'Copy selected XMind branch Markdown', keys: ['C'] },
      { label: 'Next / previous slide or EPUB chapter', keys: ['← / →'] },
      { label: 'Video play/pause, ±5s, frame-step, mute', keys: ['Space', '←/→', ', / .', 'M'] },
    ],
  },
];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="dv-cmdk-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onClick={onClose}
    >
      <div className="dv-cmdk-card dv-shortcuts-card" onClick={(e) => e.stopPropagation()}>
        <div
          className="dv-cmdk-input-row"
          style={{ justifyContent: 'space-between', color: 'var(--text-primary)' }}
        >
          <strong style={{ fontSize: 13.5 }}>Keyboard shortcuts</strong>
          <button
            type="button"
            className="dv-btn dv-btn--icon dv-btn--ghost"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>

        <div className="dv-shortcuts-grid">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="dv-shortcut-group">
              <div className="dv-shortcut-group-title">{group.title}</div>
              {group.items.map((item) => (
                <div key={item.label} className="dv-shortcut-row">
                  <span>{item.label}</span>
                  <span className="dv-shortcut-keys">
                    {item.keys.map((k) => (
                      <kbd key={k} className="dv-kbd-chip">
                        {k}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
