import type { EncodingChoice, FileKind } from '../types';
import { ENCODING_OPTIONS } from '../utils/encoding';
import { FORMAT_META, SWITCHABLE_TEXT_KINDS } from '../utils/fileDetect';

interface FormatEncodingControlsProps {
  kind: FileKind;
  encoding: EncodingChoice;
  detectedEncoding: string;
  showEncoding?: boolean;
  onChangeKind: (kind: FileKind) => void;
  onChangeEncoding: (encoding: EncodingChoice) => void;
}

export function FormatEncodingControls({
  kind,
  encoding,
  detectedEncoding,
  showEncoding = true,
  onChangeKind,
  onChangeEncoding,
}: FormatEncodingControlsProps) {
  const isSwitchable = SWITCHABLE_TEXT_KINDS.includes(kind);

  return (
    <>
      {isSwitchable && (
        <select
          className="dv-select"
          aria-label="视图格式"
          title="切换查看格式"
          value={kind}
          onChange={(e) => onChangeKind(e.target.value as FileKind)}
        >
          {SWITCHABLE_TEXT_KINDS.map((k) => (
            <option key={k} value={k}>
              格式: {FORMAT_META[k].shortLabel}
            </option>
          ))}
        </select>
      )}

      {showEncoding && (
        <select
          className="dv-select"
          aria-label="字符编码"
          title={`当前识别编码: ${detectedEncoding}`}
          value={encoding}
          onChange={(e) => onChangeEncoding(e.target.value as EncodingChoice)}
        >
          {ENCODING_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.value === 'auto' ? `编码: 自动 (${detectedEncoding})` : opt.label}
            </option>
          ))}
        </select>
      )}
    </>
  );
}
