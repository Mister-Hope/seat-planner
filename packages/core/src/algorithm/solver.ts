import { luckDirectionForStudent } from "../constraints.js";
import type { LuckLimits } from "../constraints.js";
import { compareSeatIds } from "../seat-order.js";
import type {
  Assignment,
  DegradationWarning,
  LuckDirection,
  PrecheckError,
  SeatingPlan,
  SeatScore,
  StudentConstraint,
} from "../types.js";
import { MinCostFlow } from "./mcmf.js";
import { precheckSeating } from "./precheck.js";
import type { PrecheckInput, PrecheckResult } from "./precheck.js";

export interface GenerateSeatingInput extends PrecheckInput {
  /** 注入随机源便于测试复现；默认 Math.random */
  random?: () => number;
}

export type GenerateSeatingResult =
  | { ok: true; plan: SeatingPlan; precheck: PrecheckResult }
  | { ok: false; errors: PrecheckError[]; precheck: PrecheckResult };

/**
 * 费用权重（全部为整数，保证 Dijkstra 势能法精确）：
 *
 * - 违反幸运度方向：1e6 × (|C| + 1)，|C| 越大越优先保障；
 * - 公平项：|C + 座位分值| × 100，让累计分尽量回归 0；
 * - 随机扰动：0~49，仅用于打散同分方案，不足以翻转 1 分的公平差。
 */
export const LUCK_VIOLATION_PENALTY = 1_000_000;
export const BALANCE_WEIGHT = 100;
export const RANDOM_COST_BOUND = 50;

export function generateSeatingPlan(input: GenerateSeatingInput): GenerateSeatingResult {
  const precheck = precheckSeating(input);

  if (!precheck.ok) return { ok: false, errors: precheck.errors, precheck };

  const { config, constraints } = input;
  const students = precheck.activeStudents;
  const random = input.random ?? Math.random;
  const limits: LuckLimits = {
    upperLimit: config.luckUpperLimit,
    lowerLimit: config.luckLowerLimit,
  };
  const constraintByStudent = new Map(
    constraints.map((constraint) => [constraint.studentId, constraint]),
  );
  const seatIds = [...precheck.seatsById.keys()].sort(compareSeatIds);
  const seatIndex = new Map(seatIds.map((seatId, index) => [seatId, index]));
  const studentCount = students.length;
  const seatCount = seatIds.length;
  const source = 0;
  const studentOffset = 1;
  const seatOffset = studentOffset + studentCount;
  const sink = seatOffset + seatCount;
  const flow = new MinCostFlow(sink + 1);

  // Fisher-Yates 洗牌：消除「名单顺序」对同分方案的系统性偏差
  const order = Array.from({ length: studentCount }, (_, index) => index);

  for (let index = order.length - 1; index > 0; index--) {
    const swapWith = Math.floor(clampRandom(random()) * (index + 1));
    const temporary = order[index]!;

    order[index] = order[swapWith]!;
    order[swapWith] = temporary;
  }

  for (let studentIndex = 0; studentIndex < studentCount; studentIndex++) {
    flow.addEdge(source, studentOffset + studentIndex, 1, 0);
  }

  // 每个座位只有 1 个位置
  for (let seatIndexValue = 0; seatIndexValue < seatCount; seatIndexValue++) {
    flow.addEdge(seatOffset + seatIndexValue, sink, 1, 0);
  }

  for (const studentIndex of order) {
    const student = students[studentIndex]!;
    const direction = luckDirectionForStudent(student, constraintByStudent.get(student.id), limits);
    const candidates = [...(precheck.seatIdsByStudent.get(student.id) ?? [])].sort(compareSeatIds);

    for (const seatId of candidates) {
      const seat = precheck.seatsById.get(seatId)!;
      const cost = computeCost(student.cumulativeScore, seat.score, direction, random);

      flow.addEdge(studentOffset + studentIndex, seatOffset + seatIndex.get(seatId)!, 1, cost);
    }
  }

  const result = flow.run(source, sink, studentCount);

  if (result.flow < studentCount) {
    // 预检已保证存在完美匹配；走到这里说明求解器有 bug，宁可显式失败也不要输出缺人的结果
    return {
      ok: false,
      precheck,
      errors: [
        {
          code: "INSUFFICIENT_SEATS",
          studentIds: [],
          message: `求解器未能为全部 ${studentCount} 名学生找到座位（实际 ${result.flow} 人），请报告此问题`,
        },
      ],
    };
  }

  const assignments: Assignment[] = [];

  for (let studentIndex = 0; studentIndex < studentCount; studentIndex++) {
    const student = students[studentIndex]!;
    const targets = flow.usedTargets(studentOffset + studentIndex);
    const target = targets[0];

    if (target === undefined) throw new Error(`学生 ${student.name} 没有分配结果，请报告为 bug`);

    const assignedSeatId = seatIds[target - seatOffset]!;
    const seat = precheck.seatsById.get(assignedSeatId)!;

    assignments.push({
      studentId: student.id,
      studentNo: student.studentNo,
      name: student.name,
      seatId: assignedSeatId,
      seatScore: seat.score,
      cumulativeBefore: student.cumulativeScore,
    });
  }

  assignments.sort((left, right) => compareSeatIds(left.seatId, right.seatId));

  const warnings = buildWarnings(assignments, students, constraintByStudent, limits);

  return {
    ok: true,
    precheck,
    plan: {
      classId: config.id,
      className: config.name,
      round: config.currentRound + 1,
      generatedAt: new Date().toISOString(),
      assignments,
      warnings,
    },
  };
}

function clampRandom(value: number): number {
  if (!Number.isFinite(value)) return 0;

  return Math.min(0.999999999, Math.max(0, value));
}

function computeCost(
  cumulativeScore: number,
  seatScore: SeatScore,
  direction: LuckDirection,
  random: () => number,
): number {
  let cost = Math.abs(cumulativeScore + seatScore) * BALANCE_WEIGHT;

  if (direction === "FORCE_NEGATIVE" && seatScore >= 0) {
    cost += LUCK_VIOLATION_PENALTY * (Math.abs(cumulativeScore) + 1);
  } else if (direction === "FORCE_POSITIVE" && seatScore <= 0) {
    cost += LUCK_VIOLATION_PENALTY * (Math.abs(cumulativeScore) + 1);
  }

  cost += Math.floor(clampRandom(random()) * RANDOM_COST_BOUND);

  return cost;
}

function buildWarnings(
  assignments: readonly Assignment[],
  students: readonly { id: string; name: string; cumulativeScore: number }[],
  constraintByStudent: Map<string, StudentConstraint>,
  limits: LuckLimits,
): DegradationWarning[] {
  const warnings: DegradationWarning[] = [];
  const studentById = new Map(students.map((student) => [student.id, student]));

  for (const assignment of assignments) {
    const student = studentById.get(assignment.studentId);

    if (!student) continue;

    const direction = luckDirectionForStudent(student, constraintByStudent.get(student.id), limits);

    if (direction === "NONE") continue;

    const satisfied =
      direction === "FORCE_NEGATIVE" ? assignment.seatScore < 0 : assignment.seatScore > 0;

    if (satisfied) continue;

    warnings.push({
      studentId: assignment.studentId,
      name: assignment.name,
      expected: direction,
      actualScore: assignment.seatScore,
      cumulativeBefore: student.cumulativeScore,
      severity: Math.abs(student.cumulativeScore),
      message:
        direction === "FORCE_NEGATIVE"
          ? `累计分 ${formatScore(student.cumulativeScore)} 已达上限，应坐负分座，但负分座不足，本轮坐 ${formatScore(assignment.seatScore)} 分座（降级）`
          : `累计分 ${formatScore(student.cumulativeScore)} 已到下限，应坐正分座，但正分座不足，本轮坐 ${formatScore(assignment.seatScore)} 分座（降级）`,
    });
  }

  return warnings.sort(
    (left, right) => right.severity - left.severity || left.name.localeCompare(right.name, "zh-CN"),
  );
}

function formatScore(score: number): string {
  return score > 0 ? `+${score}` : String(score);
}
