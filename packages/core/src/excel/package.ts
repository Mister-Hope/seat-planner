import type { ClassState, SeatPackage, SeatingCredential, SeatingPlan } from "../types.js";

export const SEAT_PACKAGE_FORMAT = "seat-package";
export const SEAT_PACKAGE_VERSION = 1;

export function createSeatPackage(
  classState: ClassState,
  lastRound: { plan: SeatingPlan; credential: SeatingCredential } | null,
): SeatPackage {
  return {
    format: SEAT_PACKAGE_FORMAT,
    version: SEAT_PACKAGE_VERSION,
    exportedAt: new Date().toISOString(),
    class: classState,
    lastRound,
  };
}

export function serializeSeatPackage(seatPackage: SeatPackage): string {
  return JSON.stringify(seatPackage, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null;
}

function fail(message: string): never {
  throw new Error(message);
}

/** 结构校验：先保证「数据形状可信」，防篡改（hash/签名）交给 verifySeatPackage */
export function parseSeatPackage(text: string): SeatPackage {
  let raw: unknown;

  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("数据包不是合法的 JSON 文件");
  }

  if (typeof raw !== "object" || raw == null) throw new Error("数据包内容为空");

  const candidate = raw as Partial<SeatPackage>;

  if (candidate.format !== SEAT_PACKAGE_FORMAT) throw new Error("不是本系统的 .seatpkg 数据包");
  if (candidate.version !== SEAT_PACKAGE_VERSION)
    throw new Error(
      `数据包版本 ${String(candidate.version)} 不受支持（当前支持 v${SEAT_PACKAGE_VERSION}）`,
    );

  const classState = candidate.class;

  if (typeof classState !== "object" || classState == null) throw new Error("数据包缺少班级数据");

  const { config, board, students, constraints } = classState;

  if (!isRecord(config) || typeof config.name !== "string" || typeof config.id !== "string")
    fail("数据包缺少班级配置");

  if (
    typeof config.rows !== "number" ||
    typeof config.cols !== "number" ||
    typeof config.luckUpperLimit !== "number" ||
    typeof config.luckLowerLimit !== "number"
  )
    fail("数据包班级配置字段不完整（行列数 / 幸运度上下限）");

  if (!isRecord(board) || !Array.isArray(board.cells)) fail("数据包缺少棋盘数据");
  if (!Array.isArray(students) || !Array.isArray(constraints)) fail("数据包缺少名单或限制数据");
  if (board.rows !== config.rows || board.cols !== config.cols)
    fail("数据包棋盘尺寸与班级配置不一致");
  if (board.cells.length !== board.rows * board.cols) fail("数据包棋盘尺寸与格子数不一致");

  const seatIds = new Set<string>();

  for (const cell of board.cells) {
    if (
      !isRecord(cell) ||
      typeof cell.row !== "number" ||
      typeof cell.col !== "number" ||
      typeof cell.isSeat !== "boolean" ||
      typeof cell.score !== "number" ||
      cell.score < -2 ||
      cell.score > 2
    )
      fail("数据包棋盘里有非法格子（行列、是否座位或分值不合法）");

    if (cell.isSeat) seatIds.add(`r${cell.row}c${cell.col}`);
  }

  const studentIds = new Set<string>();

  for (const student of students) {
    if (
      !isRecord(student) ||
      typeof student.id !== "string" ||
      typeof student.name !== "string" ||
      student.name.trim().length === 0 ||
      typeof student.cumulativeScore !== "number" ||
      typeof student.isActive !== "boolean"
    )
      fail("数据包名单里有非法学生（缺少 id / 姓名 / 累计分）");

    if (studentIds.has(student.id)) fail(`数据包名单里学号/ID 重复：${student.id}`);

    studentIds.add(student.id);
  }

  for (const constraint of constraints) {
    if (
      !isRecord(constraint) ||
      typeof constraint.studentId !== "string" ||
      !studentIds.has(constraint.studentId)
    )
      fail("数据包限制规则引用了不存在的学生");

    if (
      constraint.fixedSeatId != null &&
      (typeof constraint.fixedSeatId !== "string" || !seatIds.has(constraint.fixedSeatId))
    )
      fail("数据包限制规则里的固定座位不在棋盘上");
  }

  const { lastRound } = candidate;

  if (lastRound != null) {
    if (!isRecord(lastRound) || !isRecord(lastRound.plan) || !isRecord(lastRound.credential))
      fail("数据包的最近一轮结果结构损坏（缺少 plan 或 credential）");

    const { plan, credential } = lastRound;

    if (typeof plan.round !== "number" || !Array.isArray(plan.assignments))
      fail("数据包最近一轮的排座结果结构损坏");

    for (const assignment of plan.assignments)
      if (
        !isRecord(assignment) ||
        typeof assignment.studentId !== "string" ||
        typeof assignment.seatId !== "string" ||
        typeof assignment.seatScore !== "number"
      )
        fail("数据包最近一轮的排座名单结构损坏");

    if (
      !isRecord(credential.payload) ||
      !Array.isArray(credential.payload.seats) ||
      !Array.isArray(credential.payload.assignments) ||
      typeof credential.proofHash !== "string"
    )
      fail("数据包最近一轮的凭证结构损坏");
  }

  return {
    format: SEAT_PACKAGE_FORMAT,
    version: SEAT_PACKAGE_VERSION,
    exportedAt: typeof candidate.exportedAt === "string" ? candidate.exportedAt : "",
    class: classState,
    lastRound: lastRound ?? null,
  };
}
