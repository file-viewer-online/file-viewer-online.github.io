import { X } from 'lucide-react';
import { useEffect } from 'react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<{ label: string; keys: string[] }> = [
  { label: 'Command palette', keys: ['⌘ / Ctrl', 'K'] },
  { label: 'Open local files', keys: ['⌘ / Ctrl', 'O'] },
  { label: 'Open text or file from clipboard', keys: ['⌘ / Ctrl', 'V'] },
  { label: 'Focus search in active viewer', keys: ['/'] },
  { label: 'Jump to next / previous match', keys: ['Enter', 'Shift+Enter'] },
  { label: 'Previous / next open tab', keys: ['Alt', '[ / ]'] },
  { label: 'Edit CSV / Excel cell', keys: ['Double-click', 'Enter'] },
  { label: 'Undo last cell edit', keys: ['⌘ / Ctrl', 'Z'] },
  { label: 'Show this shortcuts guide', keys: ['?'] },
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
      <div className="dv-cmdk-card" onClick={(e) => e.stopPropagation()}>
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
          {SHORTCUTS.map((item) => (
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
      </div>
    </div>
  );
}
