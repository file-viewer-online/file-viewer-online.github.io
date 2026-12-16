export type FileKind =
  | 'csv'
  | 'xlsx'
  | 'json'
  | 'log'
  | 'docx'
  | 'doc'
  | 'pptx'
  | 'pdf'
  | 'epub'
  | 'markdown'
  | 'mermaid'
  | 'latex'
  | 'notebook'
  | 'xmind'
  | 'subtitle'
  | 'har'
  | 'sqlite'
  | 'font'
  | 'model3d'
  | 'uasset'
  | 'psd'
  | 'image'
  | 'audio'
  | 'video'
  | 'record'
  | 'code'
  | 'zip'
  | 'binary'
  | 'gpx'
  | 'ofd';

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
  blob?: Blob;
  streamUrl?: string;
  kind: FileKind;
  detectedKind: FileKind;
  encoding: EncodingChoice;
  detectedEncoding: string;
  addedAt: number;
  workspacePath?: string;
  isPreview?: boolean;
}

export function getTabBlob(tab: OpenFileTab, mimeType: string): Blob {
  if (tab.blob) {
    return mimeType && tab.blob.type !== mimeType
      ? tab.blob.slice(0, tab.blob.size, mimeType)
      : tab.blob;
  }
  return new Blob([tab.buffer], { type: mimeType });
}

export async function getTabArrayBuffer(tab: OpenFileTab): Promise<ArrayBuffer> {
  if (tab.buffer.byteLength > 0 || !tab.blob) {
    return tab.buffer;
  }
  return tab.blob.arrayBuffer();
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
  onMediaBusyChange?: (busy: boolean) => void;
  resolveAsset?: (rawSrc: string) => Promise<{ blob: Blob; name: string } | null>;
  hasWorkspace?: boolean;
  assetContextKey?: string;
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
    showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  }
}
