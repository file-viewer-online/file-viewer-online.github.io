import type { ReactNode } from 'react';

export function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function highlightMatches(
  text: string,
  query: string,
  options?: { isRegex?: boolean; caseSensitive?: boolean }
): ReactNode {
  if (!query) return text;

  try {
    const flags = options?.caseSensitive ? 'g' : 'gi';
    const pattern = options?.isRegex ? query : escapeRegExp(query);
    if (!pattern) return text;
    const regex = new RegExp(`(${pattern})`, flags);
    const parts = text.split(regex);
    if (parts.length <= 1) return text;

    return parts.map((part, idx) =>
      idx % 2 === 1 ? (
        <mark key={idx} className="dv-mark">
          {part}
        </mark>
      ) : (
        part
      )
    );
  } catch {
    return text;
  }
}
