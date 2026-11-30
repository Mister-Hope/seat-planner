/**
 * 时间戳签章 Worker（Cloudflare Workers）。
 *
 * 职责非常窄：收一个 64 位十六进制凭证哈希，用**服务端自己的 UTC 时间**与 Ed25519 私钥签发
 * `proofHash|authorityTimeIso`，把时间与签名返回。它不接触学生名单、座位或任何隐私数据， 因此部署方（老师/学校）可以完全自建，也可以选择不部署走本地签发。
 *
 * 端到端校验在客户端离线完成：公钥内置在 `@seat/core` 的 verifier 里， 拿到 signature 后浏览器用 WebCrypto 验签，不需要再信任本 Worker。
 */

import { etc, getPublicKeyAsync, signAsync } from "@noble/ed25519";

/** 部署时通过 `wrangler secret put TIMESTAMP_PRIVATE_KEY` 注入（32 字节 hex）。 */
export interface Env {
  TIMESTAMP_PRIVATE_KEY: string;
  /** 可选，便于以后轮换密钥时区分签名来源。 */
  TIMESTAMP_KEY_ID?: string;
}

const DEFAULT_KEY_ID = "seat-planner-demo-2026";
const PROOF_HASH_PATTERN = /^[0-9a-f]{64}$/u;

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

const textEncoder = new TextEncoder();

function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { ...CORS_HEADERS },
  });
}

function errorResponse(message: string, status: number): Response {
  return jsonResponse({ ok: false, error: message }, status);
}

/** 私钥只解码一次；同一个 isolate 里重复请求不用反复解析。 */
function decodePrivateKey(env: Env): Uint8Array {
  const raw = env.TIMESTAMP_PRIVATE_KEY?.trim() ?? "";
  if (raw.length === 0) throw new Error("未配置 TIMESTAMP_PRIVATE_KEY");

  const secretKey = etc.hexToBytes(raw);
  if (secretKey.length !== 32) throw new Error("TIMESTAMP_PRIVATE_KEY 必须是 32 字节十六进制");

  return secretKey;
}

async function readProofHash(request: Request): Promise<string | null> {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return null;
  }

  if (typeof body !== "object" || body == null || !("proofHash" in body)) return null;

  const { proofHash } = body;
  if (typeof proofHash !== "string") return null;

  const normalized = proofHash.toLowerCase();
  return PROOF_HASH_PATTERN.test(normalized) ? normalized : null;
}

/** 权威时间：服务端 UTC，毫秒精度 ISO 字符串。 */
function authorityTimeIso(): string {
  return new Date().toISOString();
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: CORS_HEADERS });

    if (request.method === "GET" && url.pathname === "/health") {
      try {
        const publicKeyHex = etc.bytesToHex(await getPublicKeyAsync(decodePrivateKey(env)));
        return jsonResponse({
          ok: true,
          keyId: env.TIMESTAMP_KEY_ID ?? DEFAULT_KEY_ID,
          publicKeyHex,
        });
      } catch (error) {
        return errorResponse(error instanceof Error ? error.message : "签名密钥不可用", 500);
      }
    }

    if (request.method !== "POST" || url.pathname !== "/sign") {
      return errorResponse("只支持 POST /sign 与 GET /health", 404);
    }

    const proofHash = await readProofHash(request);
    if (proofHash == null) return errorResponse("proofHash 必须是 64 位十六进制字符串", 400);

    try {
      const secretKey = decodePrivateKey(env);
      const timeIso = authorityTimeIso();
      // 与 @seat/core 的 buildSignatureMessage 完全一致：hash|时间，客户端据此验签
      const signature = await signAsync(textEncoder.encode(`${proofHash}|${timeIso}`), secretKey);

      return jsonResponse({
        ok: true,
        keyId: env.TIMESTAMP_KEY_ID ?? DEFAULT_KEY_ID,
        algorithm: "Ed25519",
        proofHash,
        authorityTimeIso: timeIso,
        signature: etc.bytesToHex(signature),
      });
    } catch (error) {
      return errorResponse(error instanceof Error ? error.message : "签发失败", 500);
    }
  },
};
