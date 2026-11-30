import QRCode from "qrcode";
import { describe, expect, it } from "vitest";

import {
  decodeCompactCredentialString,
  encodeCompactCredentialString,
  isCompactCredentialString,
} from "@/lib/credential-string";
import { buildCanonicalPayload, createBoard, issueLocalCredential, updateCell } from "@seat/core";
import type { ClassConfig, SeatingPlan, SeatScore, Student } from "@seat/core";

function makeClass(studentCount: number): {
  board: ReturnType<typeof createBoard>;
  config: ClassConfig;
  plan: SeatingPlan;
} {
  let board = createBoard(6, 8);

  // 40 人班级：座位分值铺满 -2~2，模拟老师真实标分
  board.cells.forEach((cell, index) => {
    const score = ((index % 5) - 2) as SeatScore;

    board = updateCell(board, cell.row, cell.col, { score });
  });

  const students: Student[] = Array.from({ length: studentCount }, (_, index) => ({
    id: `student-${index}`,
    studentNo: `2026${String(index).padStart(4, "0")}`,
    name: `学生${index}`,
    gender: index % 2 === 0 ? "男" : "女",
    note: "",
    cumulativeScore: (index % 7) - 3,
    isActive: true,
  }));
  const seats = board.cells.filter((cell) => cell.isSeat);

  const config: ClassConfig = {
    id: "class-1",
    name: "高二（3）班",
    luckUpperLimit: 4,
    luckLowerLimit: -4,
    rows: 6,
    cols: 8,
    podium: "top",
    constrainedStudentsSkipAccumulation: false,
    currentRound: 0,
    createdAt: "2026-11-30T00:00:00.000Z",
    updatedAt: "2026-11-30T00:00:00.000Z",
  };
  const plan: SeatingPlan = {
    classId: config.id,
    round: 1,
    generatedAt: "2026-11-30T08:00:00.000Z",
    className: config.name,
    assignments: students.map((student, index) => {
      const seat = seats[index];

      if (!seat) throw new Error("测试数据座位不足");

      return {
        studentId: student.id,
        studentNo: student.studentNo,
        name: student.name,
        seatId: `r${seat.row}c${seat.col}`,
        seatScore: seat.score,
        cumulativeBefore: student.cumulativeScore,
      };
    }),
    warnings: [],
  };

  return { board, config, plan };
}

async function credentialFor(studentCount: number): Promise<unknown> {
  const { board, config, plan } = makeClass(studentCount);
  const payload = buildCanonicalPayload({ config, board, plan });

  return issueLocalCredential(payload);
}

describe("压缩凭证串", () => {
  it("40 人班级的真实凭证压缩后仍能放进单幅二维码", async () => {
    const compact = await encodeCompactCredentialString(await credentialFor(40));

    expect(isCompactCredentialString(compact)).toBe(true);
    // M 级版本 40 二维码容量约 2331 字节，留出余量后仍应可编码
    expect(compact.length).toBeLessThan(2300);
    expect(compact.length).toBeGreaterThan(200);
  });

  it("压缩凭证串能无损还原成原始 JSON", async () => {
    const credential = await credentialFor(40);
    const compact = await encodeCompactCredentialString(credential);
    const decoded = await decodeCompactCredentialString(compact);

    expect(JSON.parse(decoded ?? "null")).toEqual(credential);
  });

  it("不同班级数据产生不同压缩串", async () => {
    const first = await encodeCompactCredentialString(await credentialFor(30));
    const second = await encodeCompactCredentialString(await credentialFor(40));

    expect(first).not.toBe(second);
  });

  it("40 人凭证的压缩串能用真实二维码库编码", async () => {
    const compact = await encodeCompactCredentialString(await credentialFor(40));
    const qr = QRCode.create(compact, { errorCorrectionLevel: "M" });

    // 版本 40 的模块数是 177；能编码说明真实二维码确实放得下，而不是 mock 出来的
    expect(qr.modules.size).toBeLessThanOrEqual(177);
    expect(compact.length).toBeLessThanOrEqual(2331);
  });

  it("超长输入直接判失败，不去解压", async () => {
    const huge = `seat-cred:v2:${"A".repeat(70_000)}`;

    await expect(decodeCompactCredentialString(huge)).resolves.toBeNull();
  });

  it("含非 base64url 字符的串被拒绝", async () => {
    await expect(decodeCompactCredentialString("seat-cred:v2:abc$def")).resolves.toBeNull();
  });

  it("解压后超过 4MB 上限时判失败（防解压炸弹）", async () => {
    const bomb = await encodeCompactCredentialString({ payload: "x".repeat(5 * 1024 * 1024) });

    expect(bomb.length).toBeLessThan(64 * 1024);
    await expect(decodeCompactCredentialString(bomb)).resolves.toBeNull();
  });

  it("损坏的压缩串返回 null 而不是抛异常", async () => {
    await expect(decodeCompactCredentialString("seat-cred:v2:not-a-gzip")).resolves.toBeNull();
  });
});
