export interface SubtitleCue {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
}

export function parseTimestampMs(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 2) {
    const mins = Number(parts[0]) || 0;
    const secs = Number(parts[1]) || 0;
    return Math.max(0, Math.round((mins * 60 + secs) * 1000));
  }
  if (parts.length >= 3) {
    const hrs = Number(parts[0]) || 0;
    const mins = Number(parts[1]) || 0;
    const secs = Number(parts[2]) || 0;
    return Math.max(0, Math.round((hrs * 3600 + mins * 60 + secs) * 1000));
  }
  return 0;
}

function splitHmsMs(ms: number): { h: string; m: string; s: string; frac: string } {
  const clamped = Math.max(0, Math.round(ms));
  const hrs = Math.floor(clamped / 3_600_000);
  const mins = Math.floor((clamped % 3_600_000) / 60_000);
  const secs = Math.floor((clamped % 60_000) / 1000);
  const frac = clamped % 1000;
  return {
    h: String(hrs).padStart(2, '0'),
    m: String(mins).padStart(2, '0'),
    s: String(secs).padStart(2, '0'),
    frac: String(frac).padStart(3, '0'),
  };
}

export function formatTimestampSrt(ms: number): string {
  const { h, m, s, frac } = splitHmsMs(ms);
  return `${h}:${m}:${s},${frac}`;
}

export function formatTimestampVtt(ms: number): string {
  const { h, m, s, frac } = splitHmsMs(ms);
  return `${h}:${m}:${s}.${frac}`;
}

export function parseSubtitles(rawText: string): SubtitleCue[] {
  const blocks = rawText.trim().split(/\r?\n\s*\r?\n/);
  const cues: SubtitleCue[] = [];
  let seq = 1;

  for (const block of blocks) {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim() !== '');
    if (lines.length === 0) continue;

    if (
      lines[0].startsWith('WEBVTT') ||
      lines[0].startsWith('NOTE') ||
      lines[0].startsWith('STYLE')
    ) {
      continue;
    }

    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;

    const timeLine = lines[timeIdx];
    const [rawStart, rawEndRest] = timeLine.split('-->');
    const startMs = parseTimestampMs(rawStart ?? '');
    const endToken = (rawEndRest ?? '').trim().split(/\s+/)[0] ?? '';
    const endMs = Math.max(startMs, parseTimestampMs(endToken));
    const id = timeIdx > 0 ? lines[0].trim() : String(seq);
    const body = lines
      .slice(timeIdx + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '');

    cues.push({
      id: id || String(seq),
      startMs,
      endMs,
      text: body,
    });
    seq += 1;
  }

  return cues;
}

export function shiftCues(cues: SubtitleCue[], offsetMs: number): SubtitleCue[] {
  if (offsetMs === 0) return cues;
  return cues.map((c) => {
    const startMs = Math.max(0, c.startMs + offsetMs);
    const duration = Math.max(0, c.endMs - c.startMs);
    const endMs = Math.max(startMs, c.endMs + offsetMs);
    return {
      ...c,
      startMs,
      endMs: startMs === 0 ? Math.max(duration, endMs) : endMs,
    };
  });
}

export function computeCueMetrics(cue: SubtitleCue): {
  durationSec: number;
  cps: number;
  isFast: boolean;
} {
  const durationSec = Math.max(0.05, (cue.endMs - cue.startMs) / 1000);
  const charCount = cue.text.replace(/\s+/g, '').length;
  const cps = Number((charCount / durationSec).toFixed(1));
  return {
    durationSec: Number(durationSec.toFixed(1)),
    cps,
    isFast: cps > 22,
  };
}

export function serializeSrt(cues: SubtitleCue[]): string {
  return cues
    .map((c, idx) => `${idx + 1}\n${formatTimestampSrt(c.startMs)} --> ${formatTimestampSrt(c.endMs)}\n${c.text}`)
    .join('\n\n')
    .concat('\n');
}

export function serializeVtt(cues: SubtitleCue[]): string {
  const body = cues
    .map((c) => `${formatTimestampVtt(c.startMs)} --> ${formatTimestampVtt(c.endMs)}\n${c.text}`)
    .join('\n\n');
  return `WEBVTT\n\n${body}\n`;
}
