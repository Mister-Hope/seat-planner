import { createBoard } from "./board.js";
import { DEFAULT_CLASS_NAME, DEFAULT_LUCK_LOWER_LIMIT, DEFAULT_LUCK_UPPER_LIMIT } from "./types.js";
import type { ClassState, ClassroomBoard, PodiumPosition } from "./types.js";

function newId(): string {
  return globalThis.crypto.randomUUID();
}

export interface CreateDefaultClassOptions {
  id?: string;
  name?: string;
  rows?: number;
  cols?: number;
  podium?: PodiumPosition;
  now?: Date;
}

/** 首次启动自动创建的「默认班级」。 DESIGN.md 要求：不跳过配置，但第一步就要有一个可改名的默认班级，老师可以立刻开始导入名单。 */
export function createDefaultClassState(options: CreateDefaultClassOptions = {}): ClassState {
  const now = (options.now ?? new Date()).toISOString();

  return {
    config: {
      id: options.id ?? newId(),
      name: options.name ?? DEFAULT_CLASS_NAME,
      luckUpperLimit: DEFAULT_LUCK_UPPER_LIMIT,
      luckLowerLimit: DEFAULT_LUCK_LOWER_LIMIT,
      rows: options.rows ?? 6,
      cols: options.cols ?? 8,
      podium: options.podium ?? "top",
      constrainedStudentsSkipAccumulation: false,
      currentRound: 0,
      createdAt: now,
      updatedAt: now,
    },
    board: createBoard(options.rows ?? 6, options.cols ?? 8, options.podium ?? "top"),
    students: [],
    constraints: [],
  };
}

/** 改行列数时同步 class.config 与棋盘，避免两处尺寸漂移 */
export function applyBoardSize(
  classState: ClassState,
  board: ClassroomBoard,
  now: Date = new Date(),
): ClassState {
  return {
    ...classState,
    board,
    config: {
      ...classState.config,
      rows: board.rows,
      cols: board.cols,
      podium: board.podium,
      updatedAt: now.toISOString(),
    },
  };
}
