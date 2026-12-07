export type EbookFormat = 'EPUB' | 'MOBI' | 'AZW3' | 'FB2';

export interface EbookChapterMeta {
  id: string;
  href: string;
  title: string;
  estimatedChars?: number;
}

export interface EbookTocItem {
  id: string;
  label: string;
  chapterIdx: number;
  fragment?: string;
  depth: number;
}

export interface LoadedEbookChapter {
  html: string;
  objectUrls: string[];
  discoveredTitle?: string;
}

export interface ParsedEbook {
  format: EbookFormat;
  title: string;
  creator: string;
  publisher?: string;
  language?: string;
  coverUrl?: string;
  chapters: EbookChapterMeta[];
  toc: EbookTocItem[];
  loadChapterHtml: (chapterIdx: number) => Promise<LoadedEbookChapter>;
  resolveInternalLink?: (
    href: string,
    fromChapterIdx: number
  ) => { chapterIdx: number; fragment?: string } | null;
  destroy?: () => void;
}
