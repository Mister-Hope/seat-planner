import { etc, verifyAsync } from "@noble/ed25519";

import type { CanonicalPayload, SeatingCredential } from "../types.js";
import { computeProofHash, shortCodeFromHash } from "./canonical.js";
import { TIMESTAMP_PUBLIC_KEY_HEX } from "./keys.js";

export interface WorkerSignatureResponse {
  authorityTimeIso: string;
  signature: string;
  /** Worker 侧实际使用的密钥标识（历史字段 publicKeyId 也兼容） */
  keyId?: string;
  publicKeyId?: string;
}

/** 本地签发：没有网络或未部署 Worker 时的降级路径。 防篡改仍成立（SHA-256 覆盖全部字段），但「权威时间」就是本机时间。 */
export async function issueLocalCredential(payload: CanonicalPayload): Promise<SeatingCredential> {
  const proofHash = await computeProofHash(payload);

  return {
    payload,
    proofHash,
    shortCode: shortCodeFromHash(proofHash),
    authorityTimeIso: payload.timestampIso,
    authority: "local",
    signature: null,
  };
}

/** 只发送 hash，不发送任何学生数据 */
export async function requestWorkerSignature(
  proofHash: string,
  endpoint: string,
  fetcher: typeof fetch = fetch,
): Promise<WorkerSignatureResponse> {
  const response = await fetcher(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ proofHash }),
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    throw new Error(`签章服务返回 HTTP ${response.status}`);
  }

  const data: unknown = await response.json();

  if (
    typeof data !== "object" ||
    data == null ||
    typeof (data as WorkerSignatureResponse).authorityTimeIso !== "string" ||
    typeof (data as WorkerSignatureResponse).signature !== "string"
  ) {
    throw new Error("签章服务返回格式不正确");
  }

  return data as WorkerSignatureResponse;
}

/** 向 Worker 申请权威签章；失败（离线、未部署、超时）时自动降级为本地签发， 并在 `authority` 字段如实标注，绝不假装拿到了权威时间。 */
export async function issueCredential(
  payload: CanonicalPayload,
  options: { endpoint?: string | undefined; fetcher?: typeof fetch; publicKeyHex?: string } = {},
): Promise<SeatingCredential> {
  if (!options.endpoint) return issueLocalCredential(payload);

  const proofHash = await computeProofHash(payload);

  let signature: WorkerSignatureResponse;

  try {
    signature = await requestWorkerSignature(proofHash, options.endpoint, options.fetcher);
  } catch {
    // 降级路径：不能让老师因为没网就无法完成本轮
    return issueLocalCredential(payload);
  }

  // Worker 必须用内置公钥签，否则「权威时间」没有意义；签名不对就直接拒绝，不降级冒充
  const signatureValid = await verifyAsync(
    etc.hexToBytes(signature.signature),
    new TextEncoder().encode(buildSignatureMessage(proofHash, signature.authorityTimeIso)),
    etc.hexToBytes(options.publicKeyHex ?? TIMESTAMP_PUBLIC_KEY_HEX),
  ).catch(() => false);

  if (!signatureValid)
    throw new Error("签章服务返回的签名校验失败：请检查 Worker 私钥与内置公钥是否配对");

  return {
    payload,
    proofHash,
    shortCode: shortCodeFromHash(proofHash),
    authorityTimeIso: signature.authorityTimeIso,
    authority: "worker",
    signature: signature.signature,
    keyId: signature.keyId ?? signature.publicKeyId,
  };
}

/** 签名原文：hash + "|" + 权威时间，Worker 与校验器必须完全一致 */
export function buildSignatureMessage(proofHash: string, authorityTimeIso: string): string {
  return `${proofHash}|${authorityTimeIso}`;
}
