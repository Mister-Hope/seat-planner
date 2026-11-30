import { describe, expect, it } from "vitest";

import { etc, keygenAsync, signAsync } from "@noble/ed25519";

import {
  buildCanonicalPayload,
  buildSignatureMessage,
  computeProofHash,
  issueCredential,
  issueLocalCredential,
  serializeCanonicalPayload,
  sha256Hex,
  shortCodeFromHash,
  stableStringify,
  TIMESTAMP_PUBLIC_KEY_HEX,
  verifyCredential,
} from "../src/index.js";
import type { CanonicalPayload, SeatingCredential } from "../src/index.js";
import { makeBoard, makeConfig } from "./helpers.js";

const config = makeConfig({ rows: 2, cols: 2, name: "三年级一班" });
const board = makeBoard(2, 2, { "1,1": -1 });
const plan = {
  classId: config.id,
  round: 2,
  generatedAt: "2026-03-01T08:00:00.000Z",
  warnings: [],
  assignments: [
    {
      studentId: "student-b",
      studentNo: "S-B",
      name: "乙",
      seatId: "r1c1",
      seatScore: -1 as const,
      cumulativeBefore: 3,
    },
    {
      studentId: "student-a",
      studentNo: "S-A",
      name: "甲",
      seatId: "r1c2",
      seatScore: 0 as const,
      cumulativeBefore: 0,
    },
  ],
};

const payload = buildCanonicalPayload({ plan, config, board });

function tamperFirstSeat(seats: CanonicalPayload["seats"]): CanonicalPayload["seats"] {
  const next = [...seats];

  next[0] = { ...next[0]!, score: 2 };

  return next;
}

describe("凭证结构的边界情况", () => {
  const blankPlan = {
    ...plan,
    assignments: [
      {
        studentId: "student-x",
        studentNo: "",
        name: "无学号甲",
        seatId: "r1c1",
        seatScore: -1 as const,
        cumulativeBefore: 0,
      },
      {
        studentId: "student-y",
        studentNo: "",
        name: "无学号乙",
        seatId: "r1c2",
        seatScore: 0 as const,
        cumulativeBefore: 0,
      },
    ],
  };

  it("多名学生都没有学号时，自签凭证仍应校验通过", async () => {
    const blankPayload = buildCanonicalPayload({ plan: blankPlan, config, board });
    const credential = await issueLocalCredential(blankPayload);
    const result = await verifyCredential(credential);

    expect(result.ok).toBe(true);
    expect(result.checks.find((item) => item.id === "payload-structure")?.passed).toBe(true);
  });

  it("空名单（0 名在班学生）的凭证也应校验通过", async () => {
    const emptyPlan = { ...plan, assignments: [] };
    const emptyPayload = buildCanonicalPayload({ plan: emptyPlan, config, board });
    const credential = await issueLocalCredential(emptyPayload);
    const result = await verifyCredential(credential);

    expect(result.ok).toBe(true);
  });
});

describe("canonical payload", () => {
  it("稳定序列化：键排序、无空格、数组保序", () => {
    expect(stableStringify({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(stableStringify({ list: [3, 1, 2] })).toBe('{"list":[3,1,2]}');
    expect(stableStringify({ keep: 1, drop: undefined })).toBe('{"keep":1}');
    expect(stableStringify(null)).toBe("null");
    expect(() => serializeCanonicalPayload(payload)).not.toThrow();
    expect(serializeCanonicalPayload(payload)).not.toMatch(/\s/);
  });

  it("座位按 seatId 字典序，名单按 studentId 排序且不含 studentId", () => {
    expect(payload.seats.map((seat) => seat.seatId)).toEqual(["r1c1", "r1c2", "r2c1", "r2c2"]);
    expect(payload.assignments.map((assignment) => assignment.name)).toEqual(["甲", "乙"]);
    expect(payload.assignments[0]).not.toHaveProperty("studentId");
    expect(payload.luckUpperLimit).toBe(3);
    expect(payload.luckLowerLimit).toBe(-3);
  });

  it("sha-256 为 64 位小写 hex，短码取前 12 位", async () => {
    const hash = await sha256Hex("seat");

    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    await expect(computeProofHash(payload)).resolves.toBe(await computeProofHash(payload));
    expect(shortCodeFromHash(hash)).toBe(hash.slice(0, 12));
  });
});

describe("本地凭证校验", () => {
  it("正常凭证全部检查通过，并标注本地时间签发", async () => {
    const credential = await issueLocalCredential(payload);
    const result = await verifyCredential(credential);

    expect(result.ok).toBe(true);
    expect(result.payload).toEqual(payload);
    expect(credential.authority).toBe("local");
    expect(credential.signature).toBeNull();
    expect(credential.authorityTimeIso).toBe(payload.timestampIso);
    expect(result.checks.map((check) => check.id)).toEqual([
      "hash-match",
      "short-code",
      "payload-structure",
      "time",
      "signature",
    ]);
  });

  it("篡改任意座位分立即被 hash 检出", async () => {
    const credential = await issueLocalCredential(payload);
    const tampered: SeatingCredential = {
      ...credential,
      payload: {
        ...credential.payload,
        seats: tamperFirstSeat(credential.payload.seats),
      },
    };
    const result = await verifyCredential(tampered);

    expect(result.ok).toBe(false);
    expect(result.payload).toBeNull();
    expect(result.checks.find((check) => check.id === "hash-match")?.passed).toBe(false);
  });

  it("排座时间改动 1 秒也会被检出", async () => {
    const credential = await issueLocalCredential(payload);
    const later = new Date(Date.parse(credential.payload.timestampIso) + 1000).toISOString();
    const tampered = {
      ...credential,
      payload: { ...credential.payload, timestampIso: later },
    };
    const result = await verifyCredential(tampered);

    expect(result.ok).toBe(false);
    expect(result.checks.find((check) => check.id === "hash-match")?.passed).toBe(false);
  });

  it("只改 proofHash / 短码也会被发现", async () => {
    const credential = await issueLocalCredential(payload);
    const brokenHash = await verifyCredential({ ...credential, proofHash: "0".repeat(64) });
    const brokenCode = await verifyCredential({ ...credential, shortCode: "000000000000" });

    expect(brokenHash.ok).toBe(false);
    expect(brokenCode.ok).toBe(false);
    expect(brokenCode.checks.find((check) => check.id === "short-code")?.passed).toBe(false);
  });

  it("载荷内部重复座位/分值不一致会被结构检查拦住", async () => {
    const broken: CanonicalPayload = {
      ...payload,
      seats: [payload.seats[0]!, { ...payload.seats[0]!, col: 2, score: 2 }],
    };
    const credential = await issueLocalCredential(broken);
    const result = await verifyCredential(credential);

    expect(result.ok).toBe(false);
    expect(result.checks.find((check) => check.id === "payload-structure")?.passed).toBe(false);
  });
});

describe("worker Ed25519 签名校验", () => {
  it("正确签名通过，错误公钥/篡改时间不通过", async () => {
    const { secretKey, publicKey } = await keygenAsync();
    const proofHash = await computeProofHash(payload);
    const authorityTimeIso = "2026-03-01T08:00:05.000Z";
    const message = new TextEncoder().encode(buildSignatureMessage(proofHash, authorityTimeIso));
    const signature = etc.bytesToHex(await signAsync(message, secretKey));
    const credential: SeatingCredential = {
      payload,
      proofHash,
      shortCode: shortCodeFromHash(proofHash),
      authorityTimeIso,
      authority: "worker",
      signature,
    };
    const publicKeyHex = etc.bytesToHex(publicKey);

    expect((await verifyCredential(credential, { publicKeyHex })).ok).toBe(true);

    const wrongKey = await verifyCredential(credential, { publicKeyHex: "11".repeat(32) });

    expect(wrongKey.ok).toBe(false);
    expect(wrongKey.checks.find((check) => check.id === "signature")?.passed).toBe(false);

    // 只改权威时间：hash 仍匹配，但签名原文变了
    const tamperedTime = await verifyCredential(
      { ...credential, authorityTimeIso: "2026-03-01T08:00:06.000Z" },
      { publicKeyHex },
    );

    expect(tamperedTime.ok).toBe(false);
    expect(tamperedTime.checks.find((check) => check.id === "signature")?.passed).toBe(false);
  });

  it("权威时间与排座时间相差过大时判失败（旧座位表重新签章）", async () => {
    const { secretKey, publicKey } = await keygenAsync();
    const backdatedPayload = buildCanonicalPayload({
      plan: { ...plan, generatedAt: "2020-01-01T00:00:00.000Z" },
      config,
      board,
    });
    const proofHash = await computeProofHash(backdatedPayload);
    const authorityTimeIso = "2026-03-01T08:00:00.000Z";
    const message = new TextEncoder().encode(buildSignatureMessage(proofHash, authorityTimeIso));
    const signature = etc.bytesToHex(await signAsync(message, secretKey));
    const credential: SeatingCredential = {
      payload: backdatedPayload,
      proofHash,
      shortCode: shortCodeFromHash(proofHash),
      authorityTimeIso,
      authority: "worker",
      signature,
    };
    const result = await verifyCredential(credential, { publicKeyHex: etc.bytesToHex(publicKey) });

    expect(result.ok).toBe(false);
    expect(result.checks.find((check) => check.id === "time")?.passed).toBe(false);
  });

  it("客户端拒绝签名不匹配的 Worker 响应", async () => {
    const fetcher = (() =>
      Promise.resolve(
        Response.json({
          authorityTimeIso: payload.timestampIso,
          signature: "00".repeat(64),
        }),
      )) as typeof fetch;

    await expect(
      issueCredential(payload, { endpoint: "https://example.com/sign", fetcher }),
    ).rejects.toThrow(/签名校验失败/u);
  });

  it("畸形凭证返回失败而不是抛异常", async () => {
    const result = await verifyCredential(null as unknown as SeatingCredential);

    expect(result.ok).toBe(false);
    expect(result.payload).toBeNull();
    expect(result.checks[0]?.id).toBe("payload-structure");
  });

  it("座位/分配数组里有坏元素或未知签发方式时返回结构失败", async () => {
    const valid = await issueLocalCredential(payload);
    const broken: SeatingCredential = {
      ...valid,
      payload: { ...valid.payload, seats: [null as never] },
    };

    const badSeat = await verifyCredential(broken);

    expect(badSeat.ok).toBe(false);
    expect(badSeat.checks[0]?.id).toBe("payload-structure");

    const unknownAuthority = await verifyCredential({
      ...valid,
      authority: "server" as never,
    });

    expect(unknownAuthority.ok).toBe(false);
    expect(unknownAuthority.checks[0]?.id).toBe("payload-structure");
  });

  it("声称权威签发却没有签名时判失败", async () => {
    const credential: SeatingCredential = {
      payload,
      proofHash: await computeProofHash(payload),
      shortCode: shortCodeFromHash(await computeProofHash(payload)),
      authorityTimeIso: "2026-03-01T08:00:05.000Z",
      authority: "worker",
      signature: null,
    };
    const result = await verifyCredential(credential, { publicKeyHex: TIMESTAMP_PUBLIC_KEY_HEX });

    expect(result.ok).toBe(false);
    expect(result.checks.find((check) => check.id === "signature")?.passed).toBe(false);
  });
});
