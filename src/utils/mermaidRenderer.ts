export type MermaidTheme = 'light' | 'dark';

export interface RenderedMermaid {
  svg: string;
  bindFunctions?: (element: Element) => void;
}

let renderSeq = 0;
let renderQueue: Promise<void> = Promise.resolve();

export function getCurrentTheme(): MermaidTheme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

export function subscribeThemeChange(callback: (theme: MermaidTheme) => void): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => {};
  }
  let last = getCurrentTheme();
  const observer = new MutationObserver(() => {
    const next = getCurrentTheme();
    if (next !== last) {
      last = next;
      callback(next);
    }
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  return () => observer.disconnect();
}

export function detectMermaidDiagramType(source: string): string {
  let probe = source.trimStart();
  if (probe.startsWith('---')) {
    const fmEnd = probe.indexOf('\n---', 3);
    if (fmEnd !== -1) {
      probe = probe.slice(fmEnd + 4);
    }
  }
  const firstLine =
    probe
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && !line.startsWith('%%')) ?? '';

  if (/^(?:flowchart|graph)\b/.test(firstLine)) return 'Flowchart';
  if (/^sequenceDiagram\b/.test(firstLine)) return 'Sequence';
  if (/^classDiagram/.test(firstLine)) return 'Class';
  if (/^stateDiagram/.test(firstLine)) return 'State';
  if (/^erDiagram\b/.test(firstLine)) return 'ER Diagram';
  if (/^gantt\b/.test(firstLine)) return 'Gantt';
  if (/^pie\b/.test(firstLine)) return 'Pie Chart';
  if (/^journey\b/.test(firstLine)) return 'User Journey';
  if (/^gitGraph\b/.test(firstLine)) return 'GitGraph';
  if (/^mindmap\b/.test(firstLine)) return 'Mindmap';
  if (/^timeline\b/.test(firstLine)) return 'Timeline';
  if (/^quadrantChart\b/.test(firstLine)) return 'Quadrant';
  if (/^requirementDiagram\b/.test(firstLine)) return 'Requirement';
  if (/^sankey-beta\b/.test(firstLine)) return 'Sankey';
  if (/^xychart-beta\b/.test(firstLine)) return 'XY Chart';
  if (/^block-beta\b/.test(firstLine)) return 'Block';
  if (/^packet-beta\b/.test(firstLine)) return 'Packet';
  if (/^kanban\b/.test(firstLine)) return 'Kanban';
  if (/^architecture-beta\b/.test(firstLine)) return 'Architecture';
  if (/^radar-beta\b/.test(firstLine)) return 'Radar';
  if (/^treemap-beta\b/.test(firstLine)) return 'Treemap';
  if (/^C4(?:Context|Container|Component|Dynamic|Deployment)\b/.test(firstLine)) return 'C4';
  if (/^zenuml\b/.test(firstLine)) return 'ZenUML';
  return 'Diagram';
}

function enqueueRender<T>(task: () => Promise<T>): Promise<T> {
  const result = renderQueue.then(task, task);
  renderQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

export function renderMermaidSvg(
  code: string,
  theme: MermaidTheme,
  options?: { htmlLabels?: boolean }
): Promise<RenderedMermaid> {
  const trimmed = code.trim();
  if (!trimmed) {
    return Promise.reject(new Error('Empty Mermaid diagram source'));
  }

  return enqueueRender(async () => {
    const { default: mermaid } = await import('mermaid');
    const useHtmlLabels = options?.htmlLabels ?? true;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: theme === 'dark' ? 'dark' : 'default',
      suppressErrorRendering: true,
      htmlLabels: useHtmlLabels,
      flowchart: {
        htmlLabels: useHtmlLabels,
      },
    });

    const id = `dv-mmd-${++renderSeq}`;
    try {
      const rendered = await mermaid.render(id, trimmed);
      return {
        svg: rendered.svg,
        bindFunctions: rendered.bindFunctions,
      };
    } finally {
      if (typeof document !== 'undefined') {
        document.getElementById(`d${id}`)?.remove();
      }
    }
  });
}

function parsePositiveDimension(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.endsWith('%')) return null;
  const val = Number.parseFloat(trimmed);
  return Number.isFinite(val) && val > 0 ? val : null;
}

export function ensureStandaloneSvg(svgMarkup: string): {
  svg: string;
  width: number;
  height: number;
} {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
  const svgEl = doc.documentElement;
  if (!svgEl || svgEl.tagName.toLowerCase() !== 'svg') {
    return { svg: svgMarkup, width: 800, height: 600 };
  }

  if (!svgEl.getAttribute('xmlns')) {
    svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }
  if (!svgEl.getAttribute('xmlns:xlink')) {
    svgEl.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  }

  let width = 800;
  let height = 600;
  const viewBox = svgEl.getAttribute('viewBox');
  if (viewBox) {
    const parts = viewBox
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4 && Number.isFinite(parts[2]) && Number.isFinite(parts[3]) && parts[2] > 0 && parts[3] > 0) {
      width = Math.ceil(parts[2]);
      height = Math.ceil(parts[3]);
    }
  } else {
    const attrW = parsePositiveDimension(svgEl.getAttribute('width'));
    const attrH = parsePositiveDimension(svgEl.getAttribute('height'));
    if (attrW && attrH) {
      width = Math.ceil(attrW);
      height = Math.ceil(attrH);
    }
  }

  svgEl.setAttribute('width', String(width));
  svgEl.setAttribute('height', String(height));
  svgEl.style.maxWidth = 'none';

  const serialized = new XMLSerializer().serializeToString(svgEl);
  return { svg: serialized, width, height };
}

function loadSvgImage(svgText: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode SVG for PNG export'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
  });
}

async function rasterizeSvgToPng(
  svgMarkup: string,
  theme: MermaidTheme,
  scale: number
): Promise<Blob> {
  const { svg, width, height } = ensureStandaloneSvg(svgMarkup);
  const maxDim = Math.max(width, height, 1);
  const clampedScale = Math.min(scale, 4096 / maxDim);
  const canvasW = Math.max(1, Math.round(width * clampedScale));
  const canvasH = Math.max(1, Math.round(height * clampedScale));

  const img = await loadSvgImage(svg);
  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  ctx.fillStyle = theme === 'dark' ? '#0d1117' : '#ffffff';
  ctx.fillRect(0, 0, canvasW, canvasH);
  ctx.drawImage(img, 0, 0, canvasW, canvasH);

  return await new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error('Canvas failed to export PNG blob'));
          return;
        }
        resolve(blob);
      }, 'image/png');
    } catch (err) {
      reject(err);
    }
  });
}

export async function mermaidSvgToPngBlob(
  svgMarkup: string,
  sourceCode: string,
  theme: MermaidTheme,
  scale = 2
): Promise<Blob> {
  try {
    return await rasterizeSvgToPng(svgMarkup, theme, scale);
  } catch {
    if (!sourceCode.trim()) {
      throw new Error('Failed to export Mermaid diagram as PNG');
    }
    // Re-render without foreignObject htmlLabels to avoid canvas taint in browsers
    const clean = await renderMermaidSvg(sourceCode, theme, { htmlLabels: false });
    return await rasterizeSvgToPng(clean.svg, theme, scale);
  }
}

export async function hydrateMermaidBlocks(
  container: HTMLElement | null,
  options: { theme: MermaidTheme; signal: AbortSignal }
): Promise<void> {
  if (!container || options.signal.aborted) return;
  const blocks = Array.from(container.querySelectorAll<HTMLElement>('.dv-mermaid-block'));
  if (blocks.length === 0) return;

  for (const block of blocks) {
    if (options.signal.aborted) return;
    const codeEl = block.querySelector<HTMLElement>('.dv-mermaid-code code');
    const canvasEl = block.querySelector<HTMLElement>('.dv-mermaid-canvas');
    const errorEl = block.querySelector<HTMLElement>('.dv-mermaid-error');
    const sourceCode = codeEl?.textContent ?? '';
    if (!canvasEl || !sourceCode.trim()) continue;

    block.classList.add('is-loading');
    block.classList.remove('is-error');
    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = '';
    }

    try {
      const rendered = await renderMermaidSvg(sourceCode, options.theme);
      if (options.signal.aborted) return;

      canvasEl.innerHTML = rendered.svg;
      rendered.bindFunctions?.(canvasEl);
      block.classList.remove('is-loading', 'is-error');
      block.dataset.mmdRendered = '1';
      if (errorEl) {
        errorEl.hidden = true;
        errorEl.textContent = '';
      }
    } catch (err) {
      if (options.signal.aborted) return;
      const msg = err instanceof Error ? err.message : String(err ?? 'Invalid Mermaid syntax');
      canvasEl.innerHTML = '';
      block.classList.remove('is-loading');
      block.classList.add('is-error', 'is-source');
      delete block.dataset.mmdRendered;
      if (errorEl) {
        errorEl.textContent = `Mermaid syntax error: ${msg}`;
        errorEl.hidden = false;
      }
      const toggleLabel = block.querySelector<HTMLElement>(
        '.dv-mermaid-btn[data-mmd-action="toggle"]'
      );
      if (toggleLabel) {
        toggleLabel.textContent = 'Diagram';
      }
    }
  }
}
