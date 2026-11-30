import { MAX_BOARD_SIZE } from "./types.js";
import type { ClassroomBoard, PodiumPosition, SeatCell, SeatScore } from "./types.js";

/** 座位 id 形如 `r3c12`。凭证里按字典序排序，所以 id 必须稳定、可比较、可反解。 */
export function makeSeatId(row: number, col: number): string {
  return `r${row}c${col}`;
}

export function parseSeatId(seatId: string): { row: number; col: number } | null {
  const matched = /^r(?<row>\d{1,2})c(?<col>\d{1,2})$/.exec(seatId);
  const groups = matched?.groups;

  if (!groups?.row || !groups.col) return null;

  const row = Number(groups.row);
  const col = Number(groups.col);

  if (!Number.isInteger(row) || !Number.isInteger(col)) return null;

  return { row, col };
}

export function clampBoardSize(size: number): number {
  return Math.min(MAX_BOARD_SIZE, Math.max(1, Math.trunc(size)));
}

export function isValidBoardSize(rows: number, cols: number): boolean {
  return (
    Number.isInteger(rows) &&
    Number.isInteger(cols) &&
    rows >= 1 &&
    rows <= MAX_BOARD_SIZE &&
    cols >= 1 &&
    cols <= MAX_BOARD_SIZE
  );
}

function makeCell(row: number, col: number, score: SeatScore = 0, isSeat = true): SeatCell {
  return { row, col, isSeat, score };
}

/** 新班级棋盘：全部格子都是 0 分座位，由用户在 Step 2 涂改 */
export function createBoard(rows = 6, cols = 8, podium: PodiumPosition = "top"): ClassroomBoard {
  const safeRows = clampBoardSize(rows);
  const safeCols = clampBoardSize(cols);
  const cells: SeatCell[] = [];

  for (let row = 1; row <= safeRows; row++) {
    for (let col = 1; col <= safeCols; col++) {
      cells.push(makeCell(row, col));
    }
  }

  return { rows: safeRows, cols: safeCols, podium, cells };
}

export function cellIndex(board: Pick<ClassroomBoard, "cols">, row: number, col: number): number {
  return (row - 1) * board.cols + (col - 1);
}

export function getCell(board: ClassroomBoard, row: number, col: number): SeatCell | undefined {
  if (row < 1 || row > board.rows || col < 1 || col > board.cols) return undefined;

  return board.cells[cellIndex(board, row, col)];
}

export function getSeat(board: ClassroomBoard, seatId: string): SeatCell | undefined {
  const parsed = parseSeatId(seatId);

  if (!parsed) return undefined;

  const cell = getCell(board, parsed.row, parsed.col);

  return cell?.isSeat ? cell : undefined;
}

/** 改尺寸时保留重叠区域的内容：缩小后再放大，原来的过道与分值不会丢 （老师调错行列数时不会一键清空棋盘）。 */
export function resizeBoard(board: ClassroomBoard, rows: number, cols: number): ClassroomBoard {
  const safeRows = clampBoardSize(rows);
  const safeCols = clampBoardSize(cols);
  const cells: SeatCell[] = [];

  for (let row = 1; row <= safeRows; row++) {
    for (let col = 1; col <= safeCols; col++) {
      const existing = getCell(board, row, col);

      cells.push(existing ? { ...existing, row, col } : makeCell(row, col));
    }
  }

  return { rows: safeRows, cols: safeCols, podium: board.podium, cells };
}

export function listSeats(board: ClassroomBoard): SeatCell[] {
  return board.cells.filter((cell) => cell.isSeat);
}

export function countSeats(board: ClassroomBoard): number {
  return listSeats(board).length;
}

export function scoreDistribution(board: ClassroomBoard): Record<SeatScore, number> {
  const distribution: Record<SeatScore, number> = { "-2": 0, "-1": 0, "0": 0, "1": 0, "2": 0 };

  for (const cell of board.cells) {
    if (cell.isSeat) distribution[cell.score] += 1;
  }

  return distribution;
}

export function updateCell(
  board: ClassroomBoard,
  row: number,
  col: number,
  patch: Partial<Pick<SeatCell, "isSeat" | "score">>,
): ClassroomBoard {
  const current = getCell(board, row, col);

  if (!current) return board;

  const cells = board.cells.slice();
  const index = cellIndex(board, row, col);
  const next: SeatCell = { ...current, ...patch };

  // 过道没有「分值」概念，统一归零，避免导出/凭证里出现无意义数据
  if (!next.isSeat) next.score = 0;

  cells[index] = next;

  return { ...board, cells };
}

/** 拖拽涂抹或 Shift 框选：一次更新一个矩形区域 */
export function paintRect(
  board: ClassroomBoard,
  from: { row: number; col: number },
  to: { row: number; col: number },
  paint: { isSeat: boolean; score: SeatScore },
): ClassroomBoard {
  const rowStart = Math.max(1, Math.min(from.row, to.row));
  const rowEnd = Math.min(board.rows, Math.max(from.row, to.row));
  const colStart = Math.max(1, Math.min(from.col, to.col));
  const colEnd = Math.min(board.cols, Math.max(from.col, to.col));
  let next = board;

  for (let row = rowStart; row <= rowEnd; row++) {
    for (let col = colStart; col <= colEnd; col++) {
      next = updateCell(next, row, col, paint);
    }
  }

  return next;
}

/** 讲台方向只影响展示与打印顺序：`top` 时第 1 排离讲台最近， `bottom` 时最后排离讲台最近。数据层不改行号，避免历史凭证失效。 */
export function isPodiumRow(board: ClassroomBoard, row: number): boolean {
  return board.podium === "top" ? row === 1 : row === board.rows;
}
