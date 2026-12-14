import { describe, expect, it } from "vitest";

/**
 * 签章 Worker 的行为测试：直接调默认导出的 fetch，不经过 wrangler。
 *
 * 用演示密钥对签发，再用 @seat/core 内置公钥验签——这条链路就是「老师自建 Worker + 客户端离线校验」的真实路径。
 */
import { etc, getPublicKeyAsync, verifyAsync } from "@noble/ed25519";
import { TIMESTAMP_PUBLIC_KEY_HEX } from "@seat/core";

import worker from "../src/index";

/** 演示私钥（与 packages/core/src/crypto/keys.ts 的公钥配对，仅测试用）。 */
const DEMO_SECRET_KEY_HEX = "5f2e1a493f104b1d64494b1efe5c9d5f86f476ba55b4d3f7f8c4f253203e7178";
const ENV = {
  TIMESTAMP_PRIVATE_KEY: DEMO_SECRET_KEY_HEX,
  TIMESTAMP_KEY_ID: "seat-planner-demo-2026",
};

const textEncoder = new TextEncoder();

function signRequest(body: unknown): Request {
  return new Request("https://signer.example.com/sign", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("timestamp-signer", () => {
  it("derives the public key matching the bundled key", async () => {
    const publicKey = etc.bytesToHex(await getPublicKeyAsync(etc.hexToBytes(DEMO_SECRET_KEY_HEX)));

    expect(publicKey).toBe(TIMESTAMP_PUBLIC_KEY_HEX);
  });

  it("signs the hash with authoritative UTC time", async () => {
    const proofHash = "a".repeat(64);
    const response = await worker.fetch(signRequest({ proofHash }), ENV);

    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      ok: boolean;
      authorityTimeIso: string;
      signature: string;
      keyId: string;
      algorithm: string;
    };

    expect(body.ok).toBe(true);
    expect(body.algorithm).toBe("Ed25519");
    expect(body.keyId).toBe("seat-planner-demo-2026");
    expect(Number.isNaN(Date.parse(body.authorityTimeIso))).toBe(false);

    const verified = await verifyAsync(
      etc.hexToBytes(body.signature),
      textEncoder.encode(`${proofHash}|${body.authorityTimeIso}`),
      etc.hexToBytes(TIMESTAMP_PUBLIC_KEY_HEX),
    );

    expect(verified).toBe(true);
  });

  it("rejects tampered hash or timestamp", async () => {
    const proofHash = "b".repeat(64);
    const body = (await (await worker.fetch(signRequest({ proofHash }), ENV)).json()) as {
      authorityTimeIso: string;
      signature: string;
    };

    const tamperedHash = await verifyAsync(
      etc.hexToBytes(body.signature),
      textEncoder.encode(`${"c".repeat(64)}|${body.authorityTimeIso}`),
      etc.hexToBytes(TIMESTAMP_PUBLIC_KEY_HEX),
    );

    expect(tamperedHash).toBe(false);

    const oneSecondLater = new Date(Date.parse(body.authorityTimeIso) + 1000).toISOString();
    const tamperedTime = await verifyAsync(
      etc.hexToBytes(body.signature),
      textEncoder.encode(`${proofHash}|${oneSecondLater}`),
      etc.hexToBytes(TIMESTAMP_PUBLIC_KEY_HEX),
    );

    expect(tamperedTime).toBe(false);
  });

  it("normalizes uppercase hashes before signing", async () => {
    const proofHash = "ABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCD";
    const body = (await (await worker.fetch(signRequest({ proofHash }), ENV)).json()) as {
      proofHash: string;
      authorityTimeIso: string;
      signature: string;
    };

    expect(body.proofHash).toBe(proofHash.toLowerCase());

    const verified = await verifyAsync(
      etc.hexToBytes(body.signature),
      textEncoder.encode(`${body.proofHash}|${body.authorityTimeIso}`),
      etc.hexToBytes(TIMESTAMP_PUBLIC_KEY_HEX),
    );

    expect(verified).toBe(true);
  });

  it("rejects malformed proof hashes with 400", async () => {
    const cases: unknown[] = [
      {},
      { proofHash: "xyz" },
      { proofHash: "a".repeat(63) },
      { proofHash: 42 },
    ];

    const statuses = await Promise.all(
      cases.map(async (body) => (await worker.fetch(signRequest(body), ENV)).status),
    );

    expect(statuses).toEqual(cases.map(() => 400));

    const notJson = new Request("https://signer.example.com/sign", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    });

    expect((await worker.fetch(notJson, ENV)).status).toBe(400);
  });

  it("returns 404 for unknown routes", async () => {
    expect((await worker.fetch(new Request("https://signer.example.com/nope"), ENV)).status).toBe(
      404,
    );
    expect((await worker.fetch(new Request("https://signer.example.com/sign"), ENV)).status).toBe(
      404,
    );
  });

  it("answers CORS preflight and exposes headers", async () => {
    const preflight = await worker.fetch(
      new Request("https://signer.example.com/sign", { method: "OPTIONS" }),
      ENV,
    );

    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
    expect(preflight.headers.get("access-control-allow-methods")).toContain("POST");

    const response = await worker.fetch(signRequest({ proofHash: "d".repeat(64) }), ENV);

    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("exposes the public key and fails without a secret", async () => {
    const response = await worker.fetch(new Request("https://signer.example.com/health"), ENV);
    const body = (await response.json()) as { ok: boolean; publicKeyHex: string; keyId: string };

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.publicKeyHex).toBe(TIMESTAMP_PUBLIC_KEY_HEX);
    expect(body.keyId).toBe("seat-planner-demo-2026");

    const broken = await worker.fetch(signRequest({ proofHash: "e".repeat(64) }), {
      TIMESTAMP_PRIVATE_KEY: "",
    });

    expect(broken.status).toBe(500);
  });
});
