/** 触发浏览器下载；Electron 内同样走 Chromium 下载流程 */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function downloadText(text: string, fileName: string, type = "application/json"): void {
  downloadBlob(new Blob([text], { type }), fileName);
}

export function sanitizeFileName(name: string): string {
  return name.replaceAll(/[\\/:*?"<>|]/g, "-").trim() || "座位表";
}

export async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  return file.arrayBuffer();
}

export async function readFileAsText(file: File): Promise<string> {
  return file.text();
}
