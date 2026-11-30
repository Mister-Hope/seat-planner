import { describe, expect, it } from "vitest";

import { generateSeatingPlan, LUCK_VIOLATION_PENALTY } from "../src/index.js";
import type { SeatingPlan } from "../src/index.js";
import { makeBoard, makeConfig, makeConstraint, makeStudent, seededRandom } from "./helpers.js";

function buildBoardWithScoreColumns() {
  // 每行固定为 -2,-1,0,+1,+2，方便断言方向
  return makeBoard(3, 5, {
    "1,1": -2,
    "1,2": -1,
    "1,3": 0,
    "1,4": 1,
    "1,5": 2,
    "2,1": -2,
    "2,2": -1,
    "2,3": 0,
    "2,4": 1,
    "2,5": 2,
    "3,1": -2,
    "3,2": -1,
    "3,3": 0,
    "3,4": 1,
    "3,5": 2,
  });
}

const fiveStudents = [
  makeStudent("peak", "高分同学", 3),
  makeStudent("a", "甲", 0),
  makeStudent("b", "乙", 0),
  makeStudent("c", "丙", 0),
  makeStudent("d", "丁", 0),
];

function assignmentFor(plan: SeatingPlan, studentId: string) {
  return plan.assignments.find((assignment) => assignment.studentId === studentId);
}

describe("排座求解器", () => {
  it("为全部在班学生分配唯一座位，并写回座位分", () => {
    const board = buildBoardWithScoreColumns();
    const result = generateSeatingPlan({
      config: makeConfig({ rows: 3, cols: 5, currentRound: 4 }),
      board,
      students: fiveStudents,
      constraints: [],
      random: seededRandom(1),
    });

    expect(result.ok).toBe(true);

    if (!result.ok) return;

    expect(result.plan.round).toBe(5);
    expect(result.plan.assignments).toHaveLength(5);
    expect(new Set(result.plan.assignments.map((assignment) => assignment.seatId)).size).toBe(5);

    for (const assignment of result.plan.assignments) {
      const [row, col] = assignment.seatId.slice(1).split("c").map(Number);
      const cell = board.cells.find((item) => item.row === row && item.col === col);

      expect(cell?.isSeat).toBe(true);
      expect(assignment.seatScore).toBe(cell?.score);
    }
  });

  it("累计分达到上限的学生连测 50 次都坐负分座", () => {
    const board = buildBoardWithScoreColumns();

    for (let seed = 0; seed < 50; seed++) {
      const result = generateSeatingPlan({
        config: makeConfig({ rows: 3, cols: 5 }),
        board,
        students: fiveStudents,
        constraints: [],
        random: seededRandom(seed),
      });

      expect(result.ok).toBe(true);

      if (!result.ok) return;

      const assignment = assignmentFor(result.plan, "peak");

      expect(assignment).toBeDefined();
      expect(assignment!.seatScore).toBeLessThan(0);
      expect(result.plan.warnings).toHaveLength(0);
    }
  });

  it("设置分值区间后完全豁免幸运度方向", () => {
    const board = buildBoardWithScoreColumns();
    const constraints = [
      makeConstraint("peak", {
        scoreMin: 1,
        scoreMax: 2,
        reason: "需要明亮位置",
      }),
    ];

    for (let seed = 0; seed < 50; seed++) {
      const result = generateSeatingPlan({
        config: makeConfig({ rows: 3, cols: 5 }),
        board,
        students: fiveStudents,
        constraints,
        random: seededRandom(seed + 100),
      });

      expect(result.ok).toBe(true);

      if (!result.ok) return;

      expect(assignmentFor(result.plan, "peak")!.seatScore).toBeGreaterThan(0);
    }
  });

  it("仅行列区间仍受幸运度约束：负分座不足时降级并警告", () => {
    // 只有第 3 排有负分座，学生被限制在第 1~2 排
    const board = makeBoard(3, 5, {
      "3,1": -2,
      "3,2": -1,
      "1,4": 1,
      "1,5": 2,
      "2,4": 1,
      "2,5": 2,
    });
    const result = generateSeatingPlan({
      config: makeConfig({ rows: 3, cols: 5 }),
      board,
      students: [
        makeStudent("peak", "高分同学", 3),
        makeStudent("a", "甲"),
        makeStudent("b", "乙"),
        makeStudent("c", "丙"),
        makeStudent("d", "丁"),
      ],
      constraints: [makeConstraint("peak", { rowMin: 1, rowMax: 2 })],
      random: seededRandom(7),
    });

    expect(result.ok).toBe(true);

    if (!result.ok) return;

    expect(assignmentFor(result.plan, "peak")!.seatScore).toBeGreaterThanOrEqual(0);
    expect(result.plan.warnings).toHaveLength(1);
    expect(result.plan.warnings[0]).toMatchObject({
      studentId: "peak",
      expected: "FORCE_NEGATIVE",
      severity: 3,
    });
    expect(result.plan.warnings[0]!.message).toContain("降级");
  });

  it("固定座位必然生效", () => {
    const result = generateSeatingPlan({
      config: makeConfig({ rows: 3, cols: 5 }),
      board: buildBoardWithScoreColumns(),
      students: fiveStudents,
      constraints: [makeConstraint("a", { fixedSeatId: "r2c4" })],
      random: seededRandom(3),
    });

    expect(result.ok).toBe(true);

    if (!result.ok) return;

    expect(assignmentFor(result.plan, "a")!.seatId).toBe("r2c4");
    expect(assignmentFor(result.plan, "a")!.seatScore).toBe(1);
  });

  it("违反方向的惩罚权重足以压过公平项", () => {
    expect(LUCK_VIOLATION_PENALTY).toBeGreaterThan(1000);
  });

  it("预检失败时不输出半成品方案", () => {
    const result = generateSeatingPlan({
      config: makeConfig({ rows: 1, cols: 2 }),
      board: makeBoard(1, 2),
      students: [makeStudent("s1", "甲"), makeStudent("s2", "乙"), makeStudent("s3", "丙")],
      constraints: [],
    });

    expect(result.ok).toBe(false);

    if (result.ok) return;

    expect(result.errors[0]?.code).toBe("INSUFFICIENT_SEATS");
  });

  it("相同随机种子得到相同座位（可复现）", () => {
    const plan = (seed: number) => {
      const result = generateSeatingPlan({
        config: makeConfig({ rows: 3, cols: 5 }),
        board: buildBoardWithScoreColumns(),
        students: fiveStudents,
        constraints: [],
        random: seededRandom(seed),
      });

      if (!result.ok) throw new Error("预期排座成功");

      return result.plan.assignments.map(
        (assignment) => `${assignment.studentId}:${assignment.seatId}`,
      );
    };

    expect(plan(42)).toEqual(plan(42));
  });

  it("100 人 × 20×20 在 2 秒内求解", () => {
    const students = Array.from({ length: 100 }, (_, index) =>
      makeStudent(`student-${index}`, `学生${index + 1}`, (index % 7) - 3),
    );
    const board = makeBoard(20, 20);
    const startedAt = performance.now();
    const result = generateSeatingPlan({
      config: makeConfig({ rows: 20, cols: 20, luckUpperLimit: 4, luckLowerLimit: -4 }),
      board,
      students,
      constraints: [],
      random: seededRandom(9),
    });
    const elapsed = performance.now() - startedAt;

    expect(result.ok).toBe(true);
    expect(elapsed).toBeLessThan(2000);
  });
});
