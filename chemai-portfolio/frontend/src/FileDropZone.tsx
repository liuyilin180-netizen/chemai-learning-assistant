import { useRef, useState } from "react";
import { UploadCloud } from "lucide-react";

export function FileDropZone({
  disabled,
  onSelect,
  multiple = false,
  onSelectMany,
}: {
  disabled: boolean;
  onSelect: (file: File) => void;
  multiple?: boolean;
  onSelectMany?: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false),
    [error, setError] = useState("");
  const select = (files: File[]) => {
    if (disabled) return;
    setDragging(false);
    if (multiple) {
      if (!files.length || files.length > 10) { setError("请一次选择1—10份答题卡文件。"); return; }
      if (files.some(f => !/\.(png|jpe?g|pdf)$/i.test(f.name) || !f.size || f.size > 5 * 1024 * 1024)) { setError("每份文件须为5MiB内的PNG、JPEG或PDF，原选择已保留。"); return; }
      setError(""); onSelectMany?.(files); return;
    }
    if (files.length !== 1) {
      setError(
        files.length
          ? "请每次选择一份答题卡；多页可合并为一份PDF。原选择已保留。"
          : "请拖入文件，不能拖入文件夹或网页链接。原选择已保留。",
      );
      return;
    }
    const file = files[0]!;
    if (
      !/\.(png|jpe?g|pdf)$/i.test(file.name) ||
      !file.size ||
      file.size > 5 * 1024 * 1024
    ) {
      setError("请选择不超过5MiB的PNG、JPEG或PDF文件。原选择已保留。");
      return;
    }
    setError("");
    onSelect(file);
  };
  return (
    <div className="file-picker">
      <input
        ref={input}
        className="dropzone-input"
        type="file"
        multiple={multiple}
        aria-label="选择文件"
        accept=".png,.jpg,.jpeg,.pdf"
        disabled={disabled}
        onChange={(e) => {
          select(Array.from(e.target.files || []));
          e.target.value = "";
        }}
      />
      <button
        type="button"
        className={`upload-dropzone ${dragging ? "is-dragging" : ""}`}
        disabled={disabled}
        aria-label="选择或拖拽答题卡"
        onClick={() => input.current?.click()}
        onDragEnter={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = disabled ? "none" : "copy";
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node))
            setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          select(Array.from(e.dataTransfer.files));
        }}
      >
        <span className="dropzone-icon">
          <UploadCloud size={30} />
        </span>
        <strong>
          {dragging
            ? "松开文件，查看上传预览"
            : "点击选择答题卡，或拖拽文件到这里"}
        </strong>
        <span>PNG / JPEG / PDF · 单份不超过5MiB，PDF最多10页{multiple ? " · 每批最多10份" : ""}</span>
        <small>选择后先预览，点击上传才保存；不会自动识别或调用AI。</small>
      </button>
      {error && (
        <p role="alert" className="material-notice">
          {error}
        </p>
      )}
    </div>
  );
}
