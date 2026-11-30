import type {
  CanonicalAssignment,
  CanonicalPayload,
  CanonicalSeat,
  ClassConfig,
  ClassroomBoard,
  SeatingPlan,
} from "../types.js";

export interface CanonicalInput {
  plan: SeatingPlan;
  config: ClassConfig;
  board: ClassroomBoard;
  /** 确认采纳的时刻；缺省用预览生成时间 */
  timestampIso?: string | undefined;
}

/** 无空格、键名递归排序的稳定 JSON：同一份数据在任何环境序列化结果都一致 */
export function stableStringify(value: unknown): string {
  if (value == null || typeof value !== "object") return JSON.stringify(value) ?? "null";

  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));

  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
}

/**
 * 凭证载荷。数组顺序按 DESIGN.md 固定：
 *
 * - Seats 按 seatId 字典序
 * - Assignments 按 studentId 字典序（内部用于排序，studentId 本身不进入载荷）
 */
export function buildCanonicalPayload(input: CanonicalInput): CanonicalPayload {
  const { plan, config, board } = input;
  const seats: CanonicalSeat[] = board.cells
    .filter((cell) => cell.isSeat)
    .map((cell) => ({
      seatId: `r${cell.row}c${cell.col}`,
      row: cell.row,
      col: cell.col,
      score: cell.score,
    }))
    .sort((left, right) => (left.seatId < right.seatId ? -1 : left.seatId > right.seatId ? 1 : 0));

  const assignments: CanonicalAssignment[] = [...plan.assignments]
    .sort((left, right) =>
      left.studentId < right.studentId ? -1 : left.studentId > right.studentId ? 1 : 0,
    )
    .map((assignment) => ({
      studentNo: assignment.studentNo,
      name: assignment.name,
      seatId: assignment.seatId,
      seatScore: assignment.seatScore,
      cumScoreBefore: assignment.cumulativeBefore,
    }));

  return {
    // v2：确认时把 plan.generatedAt 与凭证时间对齐（旧 v1 允许两者相差一次签章往返）
    version: 2,
    className: config.name,
    round: plan.round,
    // 预览时间与确认时间可能相差几分钟，凭证要记录「确认采纳」的时刻
    timestampIso: input.timestampIso ?? plan.generatedAt,
    luckUpperLimit: config.luckUpperLimit,
    luckLowerLimit: config.luckLowerLimit,
    seats,
    assignments,
  };
}

export function serializeCanonicalPayload(payload: CanonicalPayload): string {
  return stableStringify(payload);
}

/** SHA-256 → 64 位小写 hex */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);

  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function shortCodeFromHash(hash: string): string {
  return hash.slice(0, 12);
}

export async function computeProofHash(payload: CanonicalPayload): Promise<string> {
  return sha256Hex(serializeCanonicalPayload(payload));
}
