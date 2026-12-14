import { describe, expect, it } from "vitest";

import {
  cellIndex,
  countSeats,
  createBoard,
  getCell,
  getSeat,
  isPodiumRow,
  listSeats,
  makeSeatId,
  paintRect,
  parseSeatId,
  resizeBoard,
  scoreDistribution,
  updateCell,
} from "../src/index.js";
import { makeBoard } from "./helpers.js";

describe("board", () => {
  it("创建默认棋盘并统计座位", () => {
    const board = createBoard(3, 4);

    expect(board.rows).toBe(3);
    expect(board.cols).toBe(4);
    expect(board.cells).toHaveLength(12);
    expect(countSeats(board)).toBe(12);
    expect(scoreDistribution(board)).toEqual({ "-2": 0, "-1": 0, 0: 12, 1: 0, 2: 0 });
  });

  it("行列数会被夹到 1~20", () => {
    expect(createBoard(0, 25).rows).toBe(1);
    expect(createBoard(0, 25).cols).toBe(20);
  });

  it("座位 id 可往返解析，非法 id 返回 null", () => {
    expect(makeSeatId(3, 12)).toBe("r3c12");
    expect(parseSeatId("r3c12")).toEqual({ row: 3, col: 12 });
    expect(parseSeatId("r0c1")).toEqual({ row: 0, col: 1 });
    expect(parseSeatId("r3c")).toBeNull();
    expect(parseSeatId("seat-1")).toBeNull();
  });

  it("getCell/getSeat 越界与过道安全", () => {
    const board = makeBoard(2, 2, { "1,1": null });

    expect(getCell(board, 0, 1)).toBeUndefined();
    expect(getCell(board, 3, 1)).toBeUndefined();
    expect(getSeat(board, "r1c1")).toBeUndefined();
    expect(getSeat(board, "r1c2")?.score).toBe(0);
    expect(getSeat(board, "r9c9")).toBeUndefined();
  });

  it("updateCell 把过道分值归零", () => {
    let board = createBoard(2, 2);

    board = updateCell(board, 1, 1, { score: 2 });

    expect(getCell(board, 1, 1)?.score).toBe(2);

    board = updateCell(board, 1, 1, { isSeat: false });

    expect(getCell(board, 1, 1)).toEqual({ row: 1, col: 1, isSeat: false, score: 0 });
    expect(updateCell(board, 9, 9, { score: 2 })).toBe(board);
  });

  it("paintRect 支持拖拽与矩形框选，并夹紧到棋盘范围", () => {
    let board = createBoard(3, 3);

    board = paintRect(board, { row: 2, col: 2 }, { row: 3, col: 3 }, { isSeat: true, score: -1 });

    expect(getCell(board, 1, 1)?.score).toBe(0);
    expect(getCell(board, 2, 2)?.score).toBe(-1);
    expect(getCell(board, 3, 3)?.score).toBe(-1);

    // 反向拖拽与越界坐标都要正常工作
    board = paintRect(board, { row: 9, col: 9 }, { row: 1, col: 1 }, { isSeat: false, score: 2 });

    expect(countSeats(board)).toBe(0);
    expect(getCell(board, 1, 1)?.score).toBe(0);
  });

  it("resizeBoard 保留重叠区域内容", () => {
    let board = makeBoard(3, 3, { "2,2": -2, "3,3": null });

    board = resizeBoard(board, 2, 2);

    expect(board.rows).toBe(2);
    expect(getCell(board, 2, 2)?.score).toBe(-2);

    board = resizeBoard(board, 4, 4);

    expect(getCell(board, 2, 2)?.score).toBe(-2);
    expect(getCell(board, 3, 3)?.isSeat).toBe(true);
    expect(countSeats(board)).toBe(16);
  });

  it("cellIndex 与行列顺序一致", () => {
    const board = createBoard(2, 3);

    expect(cellIndex(board, 2, 3)).toBe(5);
    expect(listSeats(board)[3]).toMatchObject({ row: 2, col: 1 });
  });

  it("讲台方向决定哪一排最靠近讲台", () => {
    expect(isPodiumRow(createBoard(3, 3, "top"), 1)).toBe(true);
    expect(isPodiumRow(createBoard(3, 3, "top"), 3)).toBe(false);
    expect(isPodiumRow(createBoard(3, 3, "bottom"), 3)).toBe(true);
    expect(isPodiumRow(createBoard(3, 3, "bottom"), 1)).toBe(false);
  });
});
