import { formatCodeSource } from './codeFormatCore';

interface FormatWorkerRequest {
  id: number;
  source: string;
  language: string;
}

interface FormatWorkerResponse {
  id: number;
  formatted?: string;
  error?: string;
}

self.onmessage = async (event: MessageEvent<FormatWorkerRequest>) => {
  const { id, source, language } = event.data;
  try {
    const formatted = await formatCodeSource(source, language);
    const msg: FormatWorkerResponse = { id, formatted };
    self.postMessage(msg);
  } catch (err) {
    const msg: FormatWorkerResponse = {
      id,
      error: err instanceof Error ? err.message : 'Failed to format code',
    };
    self.postMessage(msg);
  }
};
