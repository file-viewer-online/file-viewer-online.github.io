import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { createPortal } from 'react-dom';
import type { TocHeading } from '../types';

interface TocSidebarProps {
  headings: TocHeading[];
  activeId: string | null;
  onSelect: (id: string) => void;
  open?: boolean;
  onToggle?: () => void;
  title?: string;
  portalHost?: HTMLDivElement | null;
}

export function TocSidebar({
  headings,
  activeId,
  onSelect,
  open = true,
  onToggle,
  title = 'Contents',
  portalHost,
}: TocSidebarProps) {
  if (headings.length === 0) return null;

  const isPortaled = Boolean(portalHost);

  if (!isPortaled && !open) {
    if (!onToggle) return null;
    return (
      <button
        type="button"
        className="dv-sidebar-edge-btn is-left"
        onClick={onToggle}
        aria-label={`Show ${title.toLowerCase()}`}
        title={`Show ${title.toLowerCase()}`}
      >
        <PanelLeftOpen size={15} />
      </button>
    );
  }

  const asideNode = (
    <aside className="dv-toc" aria-label="Table of contents">
      <div className="dv-sidebar-head-row" data-ws-hide-in-portal="true">
        <h2 className="dv-toc-title">{title}</h2>
        {onToggle && (
          <button
            type="button"
            className="dv-btn dv-btn--icon dv-btn--ghost"
            onClick={onToggle}
            aria-label={`Hide ${title.toLowerCase()}`}
            title={`Hide ${title.toLowerCase()}`}
          >
            <PanelLeftClose size={14} />
          </button>
        )}
      </div>
      <ul className="dv-toc-list">
        {headings.map((h) => {
          const depthClass =
            h.depth >= 4
              ? 'dv-toc-link--d4'
              : h.depth === 3
              ? 'dv-toc-link--d3'
              : h.depth === 2
              ? 'dv-toc-link--d2'
              : '';
          return (
            <li key={h.id}>
              <button
                type="button"
                className={`dv-toc-link ${depthClass} ${activeId === h.id ? 'is-active' : ''}`}
                onClick={() => onSelect(h.id)}
                title={h.text}
              >
                {h.text}
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );

  if (portalHost) {
    return createPortal(asideNode, portalHost);
  }

  return (
    <>
      {onToggle && (
        <div className="dv-toc-backdrop" onClick={onToggle} aria-hidden="true" />
      )}
      {asideNode}
    </>
  );
}
