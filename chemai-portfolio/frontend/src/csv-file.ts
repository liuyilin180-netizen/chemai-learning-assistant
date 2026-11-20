export class CsvFileError extends Error {
  constructor(public kind: "unreadable" | "encoding") {
    super(
      kind === "encoding"
        ? "文件文字编码无法识别。请在表格软件中另存为“CSV UTF-8”后重试。"
        : "文件暂时无法读取，请等待下载完成后重新选择；仍失败时可换一个浏览器重试。",
    );
  }
}

function readerBuffer(file: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      reader.result instanceof ArrayBuffer
        ? resolve(reader.result)
        : reject(new CsvFileError("unreadable"));
    reader.onerror = () => reject(new CsvFileError("unreadable"));
    reader.onabort = () => reject(new CsvFileError("unreadable"));
    try {
      reader.readAsArrayBuffer(file);
    } catch {
      reject(new CsvFileError("unreadable"));
    }
  });
}

export async function readUtf8Csv(file: File): Promise<string> {
  let buffer: ArrayBuffer | undefined;
  // Embedded browsers can expose the selected file through an older Blob bridge.
  // Fall back to FileReader when its arrayBuffer method is absent or rejects.
  try {
    if (typeof file.arrayBuffer === "function")
      buffer = await file.arrayBuffer();
  } catch {
    buffer = undefined;
  }
  if (
    !buffer ||
    Object.prototype.toString.call(buffer) !== "[object ArrayBuffer]"
  ) {
    buffer = await readerBuffer(file);
  }
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder("utf-8", { fatal: true });
  } catch {
    throw new CsvFileError("unreadable");
  }
  try {
    return decoder.decode(buffer);
  } catch {
    throw new CsvFileError("encoding");
  }
}
