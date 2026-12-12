declare module 'libheif-js/libheif-wasm/libheif.js' {
  export interface HeifDisplayData {
    data: Uint8ClampedArray;
    width: number;
    height: number;
  }

  export interface HeifImage {
    handle: unknown;
    get_width(): number;
    get_height(): number;
    is_primary(): boolean;
    has_alpha_channel(): boolean;
    is_premultiplied_alpha(): boolean;
    display(
      imageData: HeifDisplayData,
      callback: (result: HeifDisplayData | null) => void
    ): void;
    free(): void;
  }

  export interface HeifDecoderInstance {
    decoder: number | null;
    decode(buffer: Uint8Array | ArrayBuffer): HeifImage[];
  }

  export interface LibHeifModule {
    calledRun?: boolean;
    HeifDecoder: new () => HeifDecoderInstance;
    heif_context_free?: (ctxPtr: number) => void;
  }

  export interface LibHeifInitOptions {
    wasmBinary?: ArrayBuffer | Uint8Array;
    locateFile?: (path: string, scriptDirectory: string) => string;
    onRuntimeInitialized?: () => void;
    onAbort?: (err: unknown) => void;
  }

  function libheifFactory(options?: LibHeifInitOptions): LibHeifModule;
  export default libheifFactory;
}
