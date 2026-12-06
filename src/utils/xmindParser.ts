export interface XmindNode {
  id: string;
  title: string;
  notes?: string;
  labels?: string[];
  href?: string;
  children: XmindNode[];
}

export interface XmindSheet {
  id: string;
  title: string;
  root: XmindNode;
}

interface RawXmindJsonTopic {
  id?: string;
  title?: string;
  href?: string;
  labels?: string[];
  notes?: { plain?: { content?: string } };
  children?: {
    attached?: RawXmindJsonTopic[];
    detached?: RawXmindJsonTopic[];
  };
}

interface RawXmindJsonSheet {
  id?: string;
  title?: string;
  rootTopic?: RawXmindJsonTopic;
}

function normalizeJsonTopic(raw: RawXmindJsonTopic, fallbackId: string): XmindNode {
  const attached = Array.isArray(raw.children?.attached) ? raw.children!.attached! : [];
  const detached = Array.isArray(raw.children?.detached) ? raw.children!.detached! : [];
  const allKids = [...attached, ...detached];

  return {
    id: raw.id || fallbackId,
    title: (raw.title ?? '').trim() || '(Untitled)',
    notes: raw.notes?.plain?.content?.trim() || undefined,
    labels: Array.isArray(raw.labels) && raw.labels.length > 0 ? raw.labels : undefined,
    href: typeof raw.href === 'string' && /^https?:\/\//i.test(raw.href) ? raw.href : undefined,
    children: allKids.map((child, idx) => normalizeJsonTopic(child, `${fallbackId}-${idx}`)),
  };
}

function parseXmlTopic(el: Element, fallbackId: string): XmindNode {
  const directChildren = Array.from(el.children);
  const titleEl = directChildren.find((c) => c.localName === 'title');
  const notesEl = directChildren.find((c) => c.localName === 'notes');
  const labelsEl = directChildren.find((c) => c.localName === 'labels');
  const childrenEl = directChildren.find((c) => c.localName === 'children');

  const notes = notesEl?.textContent?.trim() || undefined;
  const labels = labelsEl
    ? Array.from(labelsEl.children)
        .filter((c) => c.localName === 'label')
        .map((c) => c.textContent?.trim() ?? '')
        .filter(Boolean)
    : undefined;

  const kids: XmindNode[] = [];
  if (childrenEl) {
    for (const topicsEl of Array.from(childrenEl.children)) {
      if (topicsEl.localName !== 'topics') continue;
      for (const topicEl of Array.from(topicsEl.children)) {
        if (topicEl.localName === 'topic') {
          kids.push(parseXmlTopic(topicEl, `${fallbackId}-${kids.length}`));
        }
      }
    }
  }

  const hrefAttr = el.getAttribute('xlink:href') ?? el.getAttribute('href') ?? '';

  return {
    id: el.getAttribute('id') || fallbackId,
    title: titleEl?.textContent?.trim() || '(Untitled)',
    notes,
    labels: labels && labels.length > 0 ? labels : undefined,
    href: /^https?:\/\//i.test(hrefAttr) ? hrefAttr : undefined,
    children: kids,
  };
}

export async function parseXmindBuffer(buffer: ArrayBuffer): Promise<XmindSheet[]> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);

  // Modern XMind (content.json)
  const jsonFile = zip.file('content.json');
  if (jsonFile) {
    const raw = JSON.parse(await jsonFile.async('string')) as RawXmindJsonSheet[];
    const list = Array.isArray(raw) ? raw : [];
    const sheets: XmindSheet[] = list
      .filter((s) => s && s.rootTopic)
      .map((s, idx) => ({
        id: s.id || `sheet-${idx}`,
        title: s.title || s.rootTopic?.title || `Map ${idx + 1}`,
        root: normalizeJsonTopic(s.rootTopic!, `s${idx}`),
      }));
    if (sheets.length > 0) return sheets;
  }

  // Legacy XMind 8 (content.xml)
  const xmlFile = zip.file('content.xml');
  if (xmlFile) {
    const doc = new DOMParser().parseFromString(await xmlFile.async('string'), 'application/xml');
    const rootEl = doc.documentElement;
    const sheetEls = Array.from(rootEl?.children ?? []).filter((c) => c.localName === 'sheet');
    const sheets: XmindSheet[] = [];

    sheetEls.forEach((sheetEl, idx) => {
      const kids = Array.from(sheetEl.children);
      const titleEl = kids.find((c) => c.localName === 'title');
      const rootTopicEl = kids.find((c) => c.localName === 'topic');
      if (!rootTopicEl) return;
      const root = parseXmlTopic(rootTopicEl, `xml-${idx}`);
      sheets.push({
        id: sheetEl.getAttribute('id') || `sheet-${idx}`,
        title: titleEl?.textContent?.trim() || root.title || `Map ${idx + 1}`,
        root,
      });
    });

    if (sheets.length > 0) return sheets;
  }

  throw new Error('Could not find content.json or content.xml inside this .xmind file');
}

export function xmindSheetToMarkdown(sheet: XmindSheet): string {
  const lines: string[] = [`# ${sheet.root.title}`];
  if (sheet.root.notes) {
    lines.push('', `> ${sheet.root.notes}`);
  }

  const walk = (nodes: XmindNode[], depth: number) => {
    for (const n of nodes) {
      if (depth === 1) {
        lines.push('', `## ${n.title}`);
        if (n.notes) lines.push('', n.notes);
        walk(n.children, depth + 1);
      } else {
        const indent = '  '.repeat(depth - 2);
        const suffix = n.labels?.length ? ` [${n.labels.join(', ')}]` : '';
        lines.push(`${indent}- ${n.title}${suffix}`);
        if (n.notes) {
          lines.push(`${indent}  > ${n.notes.replace(/\r?\n/g, ' ')}`);
        }
        walk(n.children, depth + 1);
      }
    }
  };

  walk(sheet.root.children, 1);
  return lines.join('\n');
}
