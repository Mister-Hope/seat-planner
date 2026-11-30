import { createBoard } from "../src/index.js";
import type {
  ClassConfig,
  ClassroomBoard,
  SeatScore,
  Student,
  StudentConstraint,
} from "../src/index.js";

export function makeConfig(overrides: Partial<ClassConfig> = {}): ClassConfig {
  return {
    id: "class-1",
    name: "测试班",
    luckUpperLimit: 3,
    luckLowerLimit: -3,
    rows: 3,
    cols: 3,
    podium: "top",
    constrainedStudentsSkipAccumulation: false,
    currentRound: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

export function makeStudent(
  id: string,
  name: string,
  cumulativeScore = 0,
  overrides: Partial<Student> = {},
): Student {
  return {
    id,
    studentNo: `S-${id}`,
    name,
    gender: "",
    note: "",
    cumulativeScore,
    isActive: true,
    ...overrides,
  };
}

export function makeConstraint(
  studentId: string,
  overrides: Partial<StudentConstraint> = {},
): StudentConstraint {
  return {
    studentId,
    reason: "",
    mode: "range",
    fixedSeatId: null,
    rowMin: null,
    rowMax: null,
    colMin: null,
    colMax: null,
    scoreMin: null,
    scoreMax: null,
    ignoreScoreInCum: false,
    ...overrides,
  };
}

/** `paint` 的键形如 `"2,3"`，值为分值或 null（过道）；未列出的格子为 0 分座位 */
export function makeBoard(
  rows: number,
  cols: number,
  paint: Record<string, SeatScore | null> = {},
): ClassroomBoard {
  const board = createBoard(rows, cols);
  const cells = board.cells.map((cell) => {
    const key = `${cell.row},${cell.col}`;

    if (!Object.hasOwn(paint, key)) return cell;

    const value = paint[key]!;

    return { ...cell, isSeat: value != null, score: value ?? 0 };
  });

  return { ...board, cells };
}

/** 可复现的伪随机数（mulberry32） */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;

    let value = state;

    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);

    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}
