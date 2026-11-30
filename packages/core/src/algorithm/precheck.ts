import { getSeat, isValidBoardSize } from "../board.js";
import { candidateSeatsForConstraint, describeConstraint } from "../constraints.js";
import { MAX_BOARD_SIZE } from "../types.js";
import type {
  ClassConfig,
  ClassroomBoard,
  PrecheckError,
  SeatCell,
  Student,
  StudentConstraint,
} from "../types.js";
import { findBlockingSet, maximumMatching } from "./matching.js";

export interface PrecheckInput {
  config: ClassConfig;
  board: ClassroomBoard;
  students: readonly Student[];
  constraints: readonly StudentConstraint[];
}

export interface PrecheckResult {
  ok: boolean;
  errors: PrecheckError[];
  /** 在班学生（保持原顺序） */
  activeStudents: Student[];
  /** StudentId → 候选座位 id 列表（硬约束交集） */
  seatIdsByStudent: Map<string, string[]>;
  /** SeatId → 座位（候选并集） */
  seatsById: Map<string, SeatCell>;
}

export function validateConfig(config: ClassConfig): PrecheckError[] {
  const errors: PrecheckError[] = [];

  if (
    !Number.isInteger(config.rows) ||
    !Number.isInteger(config.cols) ||
    !isValidBoardSize(config.rows, config.cols)
  ) {
    errors.push({
      code: "INVALID_CONFIG",
      studentIds: [],
      message: `教室行列必须在 1~${MAX_BOARD_SIZE} 之间（当前 ${config.rows} 行 × ${config.cols} 列）`,
    });
  }

  if (
    !Number.isInteger(config.luckUpperLimit) ||
    !Number.isInteger(config.luckLowerLimit) ||
    config.luckUpperLimit < 1 ||
    config.luckLowerLimit > -1 ||
    config.luckLowerLimit >= config.luckUpperLimit
  ) {
    errors.push({
      code: "INVALID_CONFIG",
      studentIds: [],
      message: `幸运度阈值不合法：上限必须 ≥ 1、下限必须 ≤ -1，且上限 > 下限（当前 ${config.luckUpperLimit} / ${config.luckLowerLimit}）`,
    });
  }

  return errors;
}

/**
 * 排座前预检：
 *
 * 1. 配置合法性；
 * 2. 固定座位是否真实存在、是否被多人占用；
 * 3. 每名学生的硬约束候选集是否为空；
 * 4. 二分图最大匹配是否可达人数——不可达时给出具体阻塞学生与座位数。
 *
 * 注意：幸运度「方向」不在这里判死。若正/负分座不足，允许降级并在结果页警告， 不能让老师因为资源不足完全卡死（DESIGN.md「容易理解」原则）。
 */
export function precheckSeating(input: PrecheckInput): PrecheckResult {
  const errors: PrecheckError[] = [...validateConfig(input.config)];
  const activeStudents = input.students.filter((student) => student.isActive);
  const seatIdsByStudent = new Map<string, string[]>();
  const seatsById = new Map<string, SeatCell>();
  const constraintByStudent = new Map(
    input.constraints.map((constraint) => [constraint.studentId, constraint]),
  );

  if (errors.length > 0) {
    return { ok: false, errors, activeStudents, seatIdsByStudent, seatsById };
  }

  if (input.board.rows !== input.config.rows || input.board.cols !== input.config.cols) {
    errors.push({
      code: "INVALID_CONFIG",
      studentIds: [],
      message: `棋盘尺寸（${input.board.rows}×${input.board.cols}）与班级配置（${input.config.rows}×${input.config.cols}）不一致`,
    });
  }

  // 固定座位多人争抢：先报，避免到候选集为空时才给出含糊提示
  const fixedOwners = new Map<string, string[]>();

  for (const student of activeStudents) {
    const fixedSeatId = constraintByStudent.get(student.id)?.fixedSeatId;

    if (!fixedSeatId) continue;

    const owners = fixedOwners.get(fixedSeatId) ?? [];

    owners.push(student.id);
    fixedOwners.set(fixedSeatId, owners);
  }

  // 固定座位从公共池移除：其他人的候选集不能再包含它（DESIGN.md「不参与他人随机」）
  const reservedSeatIds = new Set(fixedOwners.keys());

  for (const [seatId, studentIds] of fixedOwners) {
    if (studentIds.length <= 1) continue;

    const names = studentIds
      .map((id) => activeStudents.find((student) => student.id === id)?.name ?? id)
      .join("、");

    errors.push({
      code: "FIXED_SEAT_DUPLICATED",
      studentIds,
      message: `固定座位 ${seatId} 被多名学生占用：${names}`,
    });
  }

  for (const student of activeStudents) {
    const constraint = constraintByStudent.get(student.id);

    if (constraint?.fixedSeatId && !getSeat(input.board, constraint.fixedSeatId)) {
      errors.push({
        code: "FIXED_SEAT_INVALID",
        studentIds: [student.id],
        message: `${student.name} 的固定座位 ${constraint.fixedSeatId} 不存在或已被设为过道`,
      });
      seatIdsByStudent.set(student.id, []);
      continue;
    }

    const candidates = candidateSeatsForConstraint(constraint, input.board).filter((seat) => {
      const seatId = `r${seat.row}c${seat.col}`;

      return !reservedSeatIds.has(seatId) || seatId === constraint?.fixedSeatId;
    });
    const seatIds = candidates.map((seat) => `r${seat.row}c${seat.col}`);

    seatIdsByStudent.set(student.id, seatIds);

    for (const seat of candidates) seatsById.set(`r${seat.row}c${seat.col}`, seat);

    if (seatIds.length === 0) {
      errors.push({
        code: "NO_AVAILABLE_SEAT",
        studentIds: [student.id],
        message:
          constraint?.fixedSeatId != null || fixedOwners.size > 0
            ? `${student.name} 的限制条件在扣除他人固定座位后没有可用座位${
                constraint && describeConstraint(constraint, input.board)
                  ? `（${describeConstraint(constraint, input.board)}）`
                  : ""
              }`
            : constraint && describeConstraint(constraint, input.board)
              ? `${student.name} 的限制条件（${describeConstraint(constraint, input.board)}）没有任何可用座位`
              : `${student.name} 没有可用座位：棋盘上没有任何可用格`,
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors, activeStudents, seatIdsByStudent, seatsById };
  }

  // 容量不足：对「硬约束候选集」做二分图最大匹配，给出 Hall 反例
  const seatIndex = new Map<string, number>();

  for (const seatId of seatsById.keys()) seatIndex.set(seatId, seatIndex.size);

  const adjacency = activeStudents.map((student) =>
    (seatIdsByStudent.get(student.id) ?? []).map((seatId) => seatIndex.get(seatId)!),
  );
  const graph = { leftCount: activeStudents.length, rightCount: seatIndex.size, adjacency };
  const matching = maximumMatching(graph);

  if (matching.matchedCount < activeStudents.length) {
    const blocking = findBlockingSet(graph, matching);
    const studentIds = blocking.studentIndices.map((index) => activeStudents[index]!.id);
    const names = blocking.studentIndices.map((index) => activeStudents[index]!.name).join("、");
    const seatCount = blocking.seatIndices.length;

    errors.push({
      code: "INSUFFICIENT_SEATS",
      studentIds,
      message:
        seatCount === 0
          ? `${activeStudents.length} 名学生没有任何可选座位`
          : `可用座位不足：${names} 只能竞争 ${seatCount} 个座位，无法同时满足各自限制`,
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    activeStudents,
    seatIdsByStudent,
    seatsById,
  };
}
