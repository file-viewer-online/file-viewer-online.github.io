import { escapeRegExp } from './highlightText';

export function clearDomHighlights(container: HTMLElement | null): void {
  if (!container) return;
  const marks = Array.from(container.querySelectorAll('mark[data-dv-find="true"]'));
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(document.createTextNode(mark.textContent ?? ''), mark);
    parent.normalize();
  }
}

export function applyDomHighlights(container: HTMLElement | null, query: string): HTMLElement[] {
  clearDomHighlights(container);
  const q = query.trim();
  if (!container || !q) return [];

  const pattern = escapeRegExp(q);
  const testRegex = new RegExp(pattern, 'i');
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      const tag = parent.tagName;
      if (
        tag === 'SCRIPT' ||
        tag === 'STYLE' ||
        tag === 'MARK' ||
        tag === 'BUTTON' ||
        parent.closest('svg, .dv-mermaid-canvas')
      ) {
        return NodeFilter.FILTER_REJECT;
      }
      if (!node.nodeValue || !testRegex.test(node.nodeValue)) {
        return NodeFilter.FILTER_SKIP;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    textNodes.push(current as Text);
    current = walker.nextNode();
  }

  const createdMarks: HTMLElement[] = [];
  const splitRegex = new RegExp(`(${pattern})`, 'gi');

  for (const textNode of textNodes) {
    const val = textNode.nodeValue ?? '';
    const parts = val.split(splitRegex);
    if (parts.length <= 1) continue;

    const frag = document.createDocumentFragment();
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (!part) continue;
      if (i % 2 === 1) {
        const mark = document.createElement('mark');
        mark.className = 'dv-mark';
        mark.setAttribute('data-dv-find', 'true');
        mark.textContent = part;
        frag.appendChild(mark);
        createdMarks.push(mark);
      } else {
        frag.appendChild(document.createTextNode(part));
      }
    }
    textNode.parentNode?.replaceChild(frag, textNode);
  }

  return createdMarks;
}

export function focusDomMatch(marks: HTMLElement[], activeIdx: number): void {
  marks.forEach((mark, idx) => {
    if (idx === activeIdx) {
      mark.classList.add('is-current');
      mark.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      mark.classList.remove('is-current');
    }
  });
}
