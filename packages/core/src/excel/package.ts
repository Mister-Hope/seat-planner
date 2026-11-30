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

/** 解析 .seatpkg / .json。只做结构门槛校验，防篡改交给 `verifySeatPackage`： 这里要保证「能导入」并给出人能看懂的报错，而不是把所有安全问题混在一起。 */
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

  if (config == null || typeof config.name !== "string") throw new Error("数据包缺少班级配置");
  if (
    board == null ||
    !Array.isArray(board.cells) ||
    !Array.isArray(students) ||
    !Array.isArray(constraints)
  )
    throw new Error("数据包班级数据不完整");
  if (board.cells.length !== board.rows * board.cols)
    throw new Error("数据包棋盘尺寸与格子数不一致");

  return {
    format: SEAT_PACKAGE_FORMAT,
    version: SEAT_PACKAGE_VERSION,
    exportedAt: candidate.exportedAt ?? "",
    class: classState,
    lastRound: candidate.lastRound ?? null,
  };
}
