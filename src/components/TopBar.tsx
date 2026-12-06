import { FilePlus2, FileText, Moon, Sun, X } from 'lucide-react';
import type { OpenFileTab, ThemeMode } from '../types';
import { FormatBadge } from './FormatBadge';

interface TopBarProps {
  tabs: OpenFileTab[];
  activeTabId: string | null;
  theme: ThemeMode;
  onSelectTab: (id: string | null) => void;
  onCloseTab: (id: string) => void;
  onOpenPicker: () => void;
  onToggleTheme: () => void;
}

export function TopBar({
  tabs,
  activeTabId,
  theme,
  onSelectTab,
  onCloseTab,
  onOpenPicker,
  onToggleTheme,
}: TopBarProps) {
  return (
    <header className="dv-topbar">
      <div className="dv-topbar-left">
        <button
          type="button"
          className="dv-brand"
          onClick={() => onSelectTab(null)}
          title="返回首页 / 拖放区"
        >
          <span className="dv-brand-mark" aria-hidden="true">
            <FileText size={13} strokeWidth={2.2} />
          </span>
          <span className="dv-brand-text">DropView</span>
        </button>

        {tabs.length > 0 && (
          <nav className="dv-tabs-scroll" aria-label="已打开文件标签页">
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
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectTab(tab.id);
                    }
                  }}
                  title={tab.name}
                >
                  <FormatBadge kind={tab.kind} />
                  <span className="dv-tab-name">{tab.name}</span>
                  <button
                    type="button"
                    className="dv-tab-close"
                    aria-label={`关闭 ${tab.name}`}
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
          </nav>
        )}
      </div>

      <div className="dv-topbar-actions">
        <button
          type="button"
          className="dv-btn"
          onClick={onOpenPicker}
          title="打开文件 (Ctrl/Cmd + O)"
        >
          <FilePlus2 size={14} />
          <span className="dv-btn-label-hide-sm">打开文件</span>
        </button>

        <button
          type="button"
          className="dv-btn dv-btn--icon"
          onClick={onToggleTheme}
          aria-label={theme === 'light' ? '切换到深色模式' : '切换到浅色模式'}
          title={theme === 'light' ? '切换到深色模式' : '切换到浅色模式'}
        >
          {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
        </button>
      </div>
    </header>
  );
}
