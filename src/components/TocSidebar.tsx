import type { TocHeading } from '../types';

interface TocSidebarProps {
  headings: TocHeading[];
  activeId: string | null;
  onSelect: (id: string) => void;
}

export function TocSidebar({ headings, activeId, onSelect }: TocSidebarProps) {
  if (headings.length === 0) return null;

  return (
    <aside className="dv-toc" aria-label="Table of contents">
      <h2 className="dv-toc-title">Contents</h2>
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
}
