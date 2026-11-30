/** 便携凭证串：把完整凭证 JSON 编成 Base64，方便通过微信/邮件复制粘贴 */
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** 分块转换，避免 `String.fromCharCode(...bytes)` 在长凭证上爆栈 */
function bytesToBinary(chunks: Uint8Array[]): string {
  let binary = "";

  for (const chunk of chunks) binary += String.fromCodePoint(...chunk);

  return binary;
}

export function encodeCredentialString(value: unknown): string {
  const bytes = encoder.encode(JSON.stringify(value));
  const chunks: Uint8Array[] = [];

  for (let index = 0; index < bytes.length; index += 0x80)
    chunks.push(bytes.subarray(index, index + 0x80));

  return btoa(bytesToBinary(chunks));
}

/** 单条凭证串的长度上限：40 人班级约 8 KB，64 KB 足够且能挡住误粘的巨型文本 */
const MAX_CREDENTIAL_CHARS = 64 * 1024;

/** 不是 Base64（或解出来不是 JSON）时返回 null，由调用方按普通 JSON 处理 */
export function decodeCredentialString(input: string): string | null {
  // 超长输入直接拒绝：下面去空白会产生一份等长副本，先挡掉明显的巨型粘贴
  if (input.length > MAX_CREDENTIAL_CHARS * 2) return null;

  const compact = input.trim().replaceAll(/\s/gu, "");

  if (compact.length > MAX_CREDENTIAL_CHARS) return null;

  if (compact.length === 0 || compact.startsWith("{") || compact.startsWith("[")) return null;

  try {
    const binary = atob(compact);
    const bytes = Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
    const decoded = decoder.decode(bytes);

    return decoded.trimStart().startsWith("{") ? decoded : null;
  } catch {
    return null;
  }
}
