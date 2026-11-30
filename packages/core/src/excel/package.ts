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
  const cellCoordinates = new Set<string>();

  for (const cell of board.cells) {
    if (
      !isRecord(cell) ||
      !Number.isInteger(cell.row) ||
      !Number.isInteger(cell.col) ||
      cell.row < 1 ||
      cell.row > config.rows ||
      cell.col < 1 ||
      cell.col > config.cols ||
      typeof cell.isSeat !== "boolean" ||
      typeof cell.score !== "number" ||
      cell.score < -2 ||
      cell.score > 2
    )
      fail(
        `数据包棋盘里有非法格子（第 ${String((cell as { row?: unknown }).row)} 排第 ${String((cell as { col?: unknown }).col)} 列：行列越界、不是座位或分值不在 -2~2）`,
      );

    const coordinate = `r${cell.row}c${cell.col}`;

    // 全盘坐标唯一性：过道格重复会让界面渲染重复 key、且真实坐标缺失
    if (cellCoordinates.has(coordinate))
      fail(`数据包棋盘里有两格同一位置（${coordinate}），文件可能被手工修改过`);

    cellCoordinates.add(coordinate);

    if (cell.isSeat) seatIds.add(coordinate);
  }

  const studentIds = new Set<string>();

  for (const student of students) {
    if (
      !isRecord(student) ||
      typeof student.id !== "string" ||
      typeof student.name !== "string" ||
      student.name.trim().length === 0 ||
      (student.studentNo != null && typeof student.studentNo !== "string") ||
      typeof student.cumulativeScore !== "number" ||
      typeof student.isActive !== "boolean"
    )
      fail("数据包名单里有非法学生（缺少 id / 姓名 / 累计分，或学号不是文本）");

    if (studentIds.has(student.id))
      fail("数据包名单里有重复的学生记录（内部 ID 冲突），可能被手工修改过");

    studentIds.add(student.id);
  }

  for (const constraint of constraints) {
    if (
      !isRecord(constraint) ||
      typeof constraint.studentId !== "string" ||
      !studentIds.has(constraint.studentId)
    )
      fail("数据包限制规则引用了不存在的学生");

    // 固定座位已不在棋盘上属于「业务上待修正」而不是「文件损坏」：
    // 老师可能先设了固定座位、之后把该格涂成过道，导入时交给排座预检提示更友好
    if (constraint.fixedSeatId != null && typeof constraint.fixedSeatId !== "string")
      fail("数据包限制规则里的固定座位格式不正确");
  }

  const { lastRound } = candidate;

  if (lastRound != null) {
    if (!isRecord(lastRound) || !isRecord(lastRound.plan) || !isRecord(lastRound.credential))
      fail("数据包的最近一轮结果结构损坏（缺少 plan 或 credential）");

    const { plan, credential } = lastRound;

    if (typeof plan.round !== "number" || !Array.isArray(plan.assignments))
      fail("数据包最近一轮的排座结果结构损坏");

    if (typeof plan.generatedAt === "string" && Number.isNaN(Date.parse(plan.generatedAt)))
      fail("数据包最近一轮的排座时间不是合法时间");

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

  // 学号是选填字段：缺省归一成空串，避免后续核对解引用 undefined
  const normalizedStudents = students.map((student) =>
    Object.assign({}, student, {
      studentNo: typeof student.studentNo === "string" ? student.studentNo : "",
    }),
  );

  return {
    format: SEAT_PACKAGE_FORMAT,
    version: SEAT_PACKAGE_VERSION,
    exportedAt: typeof candidate.exportedAt === "string" ? candidate.exportedAt : "",
    class: { ...classState, students: normalizedStudents },
    lastRound: lastRound ?? null,
  };
}
