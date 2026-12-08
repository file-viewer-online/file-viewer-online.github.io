import { Command, FilePlus2, Moon, PanelTopClose, Plus, Sun, X } from 'lucide-react';
import type { OpenFileTab, ThemeMode } from '../types';
import { FormatBadge } from './FormatBadge';

interface TopBarProps {
  tabs: OpenFileTab[];
  activeTabId: string | null;
  theme: ThemeMode;
  onSelectTab: (id: string | null) => void;
  onCloseTab: (id: string) => void;
  onOpenPicker: () => void;
  onOpenPalette: () => void;
  onToggleTheme: () => void;
  onHideHeader?: () => void;
}

export function TopBar({
  tabs,
  activeTabId,
  theme,
  onSelectTab,
  onCloseTab,
  onOpenPicker,
  onOpenPalette,
  onToggleTheme,
  onHideHeader,
}: TopBarProps) {
  return (
    <header className="dv-topbar">
      <div className="dv-topbar-left">
        <button
          type="button"
          className="dv-brand"
          onClick={() => onSelectTab(null)}
          title="File Viewer Online — Home"
        >
          <svg
            className="dv-brand-icon"
            width="20"
            height="20"
            viewBox="0 0 32 32"
            fill="none"
            aria-hidden="true"
          >
            <rect width="32" height="32" rx="8" fill="#126BCF" />
            <path
              d="M10 7.5h8.2L23 12.3V23a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 9 23V9A1.5 1.5 0 0 1 10.5 7.5Z"
              fill="#FFFFFF"
            />
            <path d="M18 7.5V12.5h5" fill="#DFE3EA" />
            <path
              d="M12.5 16h7M12.5 19.5h5"
              stroke="#126BCF"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
          <span className="dv-brand-text">File Viewer</span>
        </button>

        {tabs.length > 0 && (
          <>
            <span className="dv-divider-v" aria-hidden="true" />
            <div className="dv-tabs-scroll" role="tablist" aria-label="Open files">
              {tabs.map((tab) => {
                const isActive = tab.id === activeTabId;
                return (
                  <div
                    key={tab.id}
                    role="tab"
                    tabIndex={0}
                    aria-selected={isActive}
                    className={`dv-tab ${isActive ? 'is-active' : ''}`}
                    onClick={() => onSelectTab(tab.id)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        onCloseTab(tab.id);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectTab(tab.id);
                      }
                    }}
                    title={`${tab.name} (middle-click to close)`}
                  >
                    <FormatBadge kind={tab.kind} />
                    <span className="dv-tab-name">{tab.name}</span>
                    <button
                      type="button"
                      className="dv-tab-close"
                      aria-label={`Close ${tab.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTab(tab.id);
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                );
              })}

              <button
                type="button"
                className={`dv-tab-add ${activeTabId === null ? 'is-active' : ''}`}
                onClick={() => onSelectTab(null)}
                aria-label="New tab"
                title="Open another file in a new tab"
              >
                <Plus size={14} strokeWidth={2} />
              </button>
            </div>
          </>
        )}
      </div>

      <div className="dv-topbar-actions">
        <button
          type="button"
          className="dv-btn dv-btn--ghost"
          onClick={onOpenPalette}
          title="Command palette (Ctrl/Cmd + K)"
          aria-label="Command palette"
        >
          <Command size={13} />
          <span className="dv-btn-label-hide-sm">⌘K</span>
        </button>

        <button
          type="button"
          className="dv-btn dv-btn--primary"
          onClick={onOpenPicker}
          title="Open file (Ctrl/Cmd + O)"
          aria-label="Open file"
        >
          <FilePlus2 size={14} />
          <span className="dv-btn-label-hide-sm">Open file</span>
        </button>

        <button
          type="button"
          className="dv-btn dv-btn--icon dv-btn--ghost"
          onClick={onToggleTheme}
          aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
        >
          {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
        </button>

        {activeTabId && onHideHeader && (
          <button
            type="button"
            className="dv-btn dv-btn--icon dv-btn--ghost"
            onClick={onHideHeader}
            aria-label="Hide header and toolbar"
            title="Hide header & toolbar (Shift+F)"
          >
            <PanelTopClose size={15} />
          </button>
        )}
      </div>
    </header>
  );
}
