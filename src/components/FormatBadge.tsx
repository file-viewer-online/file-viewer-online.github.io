import type { FileKind } from '../types';
import { FORMAT_META } from '../utils/fileDetect';

interface FormatBadgeProps {
  kind: FileKind;
}

export function FormatBadge({ kind }: FormatBadgeProps) {
  const meta = FORMAT_META[kind];
  return <span className={`dv-badge dv-badge--${kind}`}>{meta.shortLabel}</span>;
}
