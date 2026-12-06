export type FileKind =
  | 'csv'
  | 'xlsx'
  | 'json'
  | 'log'
  | 'docx'
  | 'doc'
  | 'pptx'
  | 'pdf'
  | 'markdown'
  | 'image'
  | 'audio'
  | 'video'
  | 'record'
  | 'code'
  | 'zip';

export type EncodingChoice =
  | 'auto'
  | 'utf-8'
  | 'gb18030'
  | 'utf-16le'
  | 'utf-16be'
  | 'windows-1252';

export type ThemeMode = 'light' | 'dark';

export type ToastTone = 'info' | 'warn';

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
  onNotify: (message: string, tone?: ToastTone) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onOpenGeneratedFile?: (name: string, buffer: ArrayBuffer) => void;
}

export interface LaunchFileHandle {
  getFile: () => Promise<File>;
}

export interface LaunchParams {
  files: LaunchFileHandle[];
}

export interface LaunchQueue {
  setConsumer: (consumer: (launchParams: LaunchParams) => void) => void;
}

declare global {
  interface Window {
    launchQueue?: LaunchQueue;
  }
}
