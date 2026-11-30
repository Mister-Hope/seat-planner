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

/** 不是 Base64（或解出来不是 JSON）时返回 null，由调用方按普通 JSON 处理 */
export function decodeCredentialString(input: string): string | null {
  const compact = input.trim().replaceAll(/\s/gu, "");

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

/** 压缩凭证串前缀：gzip + base64url，二维码用的就是这一份（比原始 Base64 小一个数量级） */
export const COMPACT_CREDENTIAL_PREFIX = "seat-cred:v2:";

/** 扫码/粘贴来的文本先做长度上限，避免超大输入把解压拖死 */
const MAX_COMPACT_CHARS = 64 * 1024;
/** 解压后的凭证 JSON 上限：100 人班级约 25 KB，留足余量后仍能挡住 zip bomb */
const MAX_DECODED_BYTES = 4 * 1024 * 1024;

function bytesToBase64Url(bytes: Uint8Array): string {
  const chunks: Uint8Array[] = [];

  for (let index = 0; index < bytes.length; index += 0x80)
    chunks.push(bytes.subarray(index, index + 0x80));

  return btoa(bytesToBinary(chunks)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));

  return Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
}

async function pipeBytes(
  bytes: Uint8Array,
  transform: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  // jsdom 的 Blob 没有 stream()，直接给压缩流喂一个单块 ReadableStream
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes));
      controller.close();
    },
  });
  const chunks: Uint8Array[] = [];
  let total = 0;

  for await (const chunk of source.pipeThrough(
    transform as unknown as ReadableWritablePair<Uint8Array, Uint8Array>,
  )) {
    const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);

    total += bytes.length;

    // 解压炸弹防护：超过上限立即中止，不再继续读取
    if (total > MAX_DECODED_BYTES) throw new RangeError("凭证串解压后过大");

    chunks.push(bytes);
  }

  const merged = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  return merged;
}

/** 二维码用：gzip 压缩后 base64url，常见 40 人班级也能塞进单幅二维码 */
export async function encodeCompactCredentialString(value: unknown): Promise<string> {
  const compressed = await pipeBytes(
    encoder.encode(JSON.stringify(value)),
    new CompressionStream("gzip"),
  );

  return COMPACT_CREDENTIAL_PREFIX + bytesToBase64Url(compressed);
}

export function isCompactCredentialString(input: string): boolean {
  return input.trim().startsWith(COMPACT_CREDENTIAL_PREFIX);
}

/** 解出压缩凭证串里的 JSON；格式不对时返回 null，由调用方按普通 Base64/JSON 处理 */
export async function decodeCompactCredentialString(input: string): Promise<string | null> {
  const trimmed = input.trim();

  if (trimmed.length > MAX_COMPACT_CHARS) return null;

  const body = trimmed.slice(COMPACT_CREDENTIAL_PREFIX.length);

  if (body.length === 0 || /[^A-Za-z0-9\-_]/u.test(body)) return null;

  try {
    const decoded = decoder.decode(
      await pipeBytes(base64UrlToBytes(body), new DecompressionStream("gzip")),
    );

    return decoded.trimStart().startsWith("{") ? decoded : null;
  } catch {
    return null;
  }
}

/** 校验器入口：自动识别压缩串、普通 Base64 凭证串与裸 JSON */
export async function decodeAnyCredentialString(input: string): Promise<string | null> {
  if (isCompactCredentialString(input)) return decodeCompactCredentialString(input);

  return decodeCredentialString(input);
}
