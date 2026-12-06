import type { XlsxSheetRaw } from './xlsxParser';

const MAX_PARQUET_ROWS = 100_000;

function formatParquetValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'bigint') return val.toString();
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? '' : val.toISOString();
  }
  if (val instanceof Uint8Array) {
    const preview = Array.from(val.subarray(0, 16))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(' ');
    return val.byteLength > 16 ? `0x${preview}… (${val.byteLength} B)` : `0x${preview}`;
  }
  if (typeof val === 'object') {
    try {
      return JSON.stringify(val);
    } catch {
      return String(val);
    }
  }
  return String(val);
}

export async function parseParquetWorkbook(
  buffer: ArrayBuffer,
  fileName: string
): Promise<XlsxSheetRaw[]> {
  const [{ parquetMetadataAsync, parquetReadObjects }, { compressors }] = await Promise.all([
    import('hyparquet'),
    import('hyparquet-compressors'),
  ]);

  const asyncFile = {
    byteLength: buffer.byteLength,
    slice: (start: number, end?: number) => buffer.slice(start, end),
  };

  const metadata = await parquetMetadataAsync(asyncFile);
  const totalRows = Number(metadata.num_rows ?? 0);

  const schemaCols = (metadata.schema ?? [])
    .filter((s) => s.num_children === undefined || s.num_children === 0)
    .map((s) => s.name)
    .filter((n) => n && n !== 'schema');

  const records = await parquetReadObjects({
    file: asyncFile,
    rowStart: 0,
    rowEnd: MAX_PARQUET_ROWS,
    compressors,
  });

  const headers =
    records.length > 0
      ? Object.keys(records[0])
      : schemaCols.length > 0
      ? schemaCols
      : ['(empty)'];

  const rawRows: string[][] = [
    headers,
    ...records.map((rec) => headers.map((col) => formatParquetValue(rec[col]))),
  ];

  const banners: string[] = [];
  if (totalRows > MAX_PARQUET_ROWS) {
    banners.push(
      `Showing first ${MAX_PARQUET_ROWS.toLocaleString('en-US')} of ${totalRows.toLocaleString('en-US')} rows in ${fileName}`
    );
  }

  return [
    {
      name: 'Parquet Table',
      rawRows,
      banners: banners.length > 0 ? banners : undefined,
    },
  ];
}
