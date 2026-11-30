import { describe, expect, it } from "vitest";

import { precheckSeating, validateConfig } from "../src/index.js";
import { makeBoard, makeConfig, makeConstraint, makeStudent } from "./helpers.js";

const students = ["s1", "s2", "s3"].map((id, index) => makeStudent(id, `学生${index + 1}`));

describe("配置校验 validateConfig()", () => {
  it("拒绝非法行列数与幸运度阈值", () => {
    expect(validateConfig(makeConfig())).toEqual([]);
    expect(validateConfig(makeConfig({ rows: 0 })).map((error) => error.code)).toEqual([
      "INVALID_CONFIG",
    ]);
    expect(validateConfig(makeConfig({ cols: 21 })).map((error) => error.code)).toEqual([
      "INVALID_CONFIG",
    ]);
    expect(
      validateConfig(makeConfig({ luckUpperLimit: -1, luckLowerLimit: -3 })).map(
        (error) => error.code,
      ),
    ).toEqual(["INVALID_CONFIG"]);
    expect(
      validateConfig(makeConfig({ luckUpperLimit: 1, luckLowerLimit: 1 })).map(
        (error) => error.code,
      ),
    ).toEqual(["INVALID_CONFIG"]);
  });

  it("棋盘尺寸与配置不一致时报错", () => {
    const result = precheckSeating({
      config: makeConfig({ rows: 3, cols: 3 }),
      board: makeBoard(2, 3),
      students,
      constraints: [],
    });

    expect(result.ok).toBe(false);
    expect(result.errors[0]?.message).toContain("不一致");
  });
});

describe("预检：固定座位", () => {
  it("多人锁同一个固定座位时点名报错", () => {
    const result = precheckSeating({
      config: makeConfig(),
      board: makeBoard(3, 3),
      students,
      constraints: [
        makeConstraint("s1", { fixedSeatId: "r1c1" }),
        makeConstraint("s2", { fixedSeatId: "r1c1" }),
      ],
    });

    expect(result.ok).toBe(false);
    expect(result.errors[0]?.code).toBe("FIXED_SEAT_DUPLICATED");
    expect(result.errors[0]?.studentIds).toEqual(["s1", "s2"]);
    expect(result.errors[0]?.message).toContain("学生1");
  });

  it("固定座位不存在或已是过道时报错", () => {
    const result = precheckSeating({
      config: makeConfig(),
      board: makeBoard(3, 3, { "1,1": null }),
      students,
      constraints: [
        makeConstraint("s1", { fixedSeatId: "r1c1" }),
        makeConstraint("s2", { fixedSeatId: "r5c5" }),
      ],
    });

    expect(result.ok).toBe(false);
    expect(result.errors.map((error) => error.code)).toEqual([
      "FIXED_SEAT_INVALID",
      "FIXED_SEAT_INVALID",
    ]);
  });
});

describe("预检：容量", () => {
  it("某生的限制交集为空时给出可读原因", () => {
    const result = precheckSeating({
      config: makeConfig(),
      board: makeBoard(3, 3),
      students,
      constraints: [makeConstraint("s1", { rowMin: 4 })],
    });

    expect(result.ok).toBe(false);
    expect(result.errors[0]?.code).toBe("NO_AVAILABLE_SEAT");
    expect(result.errors[0]?.message).toContain("学生1");
    expect(result.errors[0]?.message).toContain("行 4~3");
  });

  it("座位总数不足时用 Hall 反例点名", () => {
    const result = precheckSeating({
      config: makeConfig({ rows: 1, cols: 2 }),
      board: makeBoard(1, 2),
      students,
      constraints: [],
    });

    expect(result.ok).toBe(false);
    expect(result.errors[0]?.code).toBe("INSUFFICIENT_SEATS");
    expect(result.errors[0]?.studentIds).toHaveLength(3);
    expect(result.errors[0]?.message).toContain("只能竞争 2 个座位");
  });

  it("限制区域互相争抢导致总量不足时精准报错", () => {
    // 三名学生都只能坐同一间小教室的两个座位
    const result = precheckSeating({
      config: makeConfig({ rows: 3, cols: 3 }),
      board: makeBoard(3, 3),
      students,
      constraints: students.map((student) =>
        makeConstraint(student.id, { rowMin: 1, rowMax: 1, colMin: 1, colMax: 2 }),
      ),
    });

    expect(result.ok).toBe(false);
    expect(result.errors[0]?.code).toBe("INSUFFICIENT_SEATS");
    expect(result.errors[0]?.studentIds).toHaveLength(3);
  });

  it("固定座位从公共池移除，别人不能再把它当候选", () => {
    const board = makeBoard(1, 2);
    const [first, second] = students;

    const result = precheckSeating({
      config: makeConfig({ rows: 1, cols: 2 }),
      board,
      students: [first!, second!],
      constraints: [
        makeConstraint(first!.id, { fixedSeatId: "r1c1" }),
        makeConstraint(second!.id, { rowMin: 1, rowMax: 1, colMin: 1, colMax: 1 }),
      ],
    });

    expect(result.ok).toBe(false);
    // 报「该生没有可用座位」而不是「两人抢一个座位」：r1c1 已经被固定座位锁定
    expect(result.errors.map((error) => error.code)).toEqual(["NO_AVAILABLE_SEAT"]);
    expect(result.errors[0]?.studentIds).toEqual([second!.id]);
    expect(result.seatIdsByStudent.get(first!.id)).toEqual(["r1c1"]);
  });

  it("有解时返回候选集", () => {
    const result = precheckSeating({
      config: makeConfig(),
      board: makeBoard(3, 3),
      students,
      constraints: [makeConstraint("s1", { rowMin: 3 })],
    });

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.activeStudents).toHaveLength(3);
    expect(result.seatIdsByStudent.get("s1")).toHaveLength(3);
    expect(result.seatsById.size).toBe(9);
  });

  it("不在班学生不参与排座", () => {
    const result = precheckSeating({
      config: makeConfig(),
      board: makeBoard(1, 2),
      students: [...students, makeStudent("s4", "转出", 0, { isActive: false })],
      constraints: [],
    });

    expect(result.ok).toBe(false);
    expect(result.activeStudents.map((student) => student.id)).toEqual(["s1", "s2", "s3"]);
  });
});
