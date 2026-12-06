export type FileKind = 'csv' | 'json' | 'log' | 'docx' | 'doc' | 'markdown';

export type EncodingChoice =
  | 'auto'
  | 'utf-8'
  | 'gb18030'
  | 'utf-16le'
  | 'utf-16be'
  | 'windows-1252';

export type ThemeMode = 'light' | 'dark';

export interface OpenFileTab {
  id: string;
  name: string;
  size: number;
  buffer: ArrayBuffer;
  kind: FileKind;
  detectedKind: FileKind;
  encoding: EncodingChoice;
  detectedEncoding: string;
  addedAt: number;
}

export interface TocHeading {
  id: string;
  text: string;
  depth: number;
}

export interface ViewerProps {
  tab: OpenFileTab;
  onChangeKind: (id: string, kind: FileKind) => void;
  onChangeEncoding: (id: string, encoding: EncodingChoice) => void;
  onNotify: (message: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
}
