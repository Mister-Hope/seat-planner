import { describe, expect, it } from "vitest";

import {
  applyRoundToStudents,
  buildLuckPreview,
  candidateSeatsForConstraint,
  conflictsWithLuckDirection,
  getLuckDirection,
  isLuckExempt,
  luckDirectionForStudent,
} from "../src/index.js";
import { makeBoard, makeConstraint, makeStudent } from "./helpers.js";

const limits = { upperLimit: 3, lowerLimit: -3 };

describe("幸运度方向", () => {
  it("达到上限/下限才触发，0 分不算任一方", () => {
    expect(getLuckDirection(3, limits)).toBe("FORCE_NEGATIVE");
    expect(getLuckDirection(10, limits)).toBe("FORCE_NEGATIVE");
    expect(getLuckDirection(2, limits)).toBe("NONE");
    expect(getLuckDirection(0, limits)).toBe("NONE");
    expect(getLuckDirection(-2, limits)).toBe("NONE");
    expect(getLuckDirection(-3, limits)).toBe("FORCE_POSITIVE");
  });

  it("分值区间/固定座位豁免，仅行列区间不豁免", () => {
    expect(isLuckExempt(undefined)).toBe(false);
    expect(isLuckExempt(makeConstraint("s1"))).toBe(false);
    expect(isLuckExempt(makeConstraint("s1", { rowMin: 1, rowMax: 2 }))).toBe(false);
    expect(isLuckExempt(makeConstraint("s1", { scoreMin: 1, scoreMax: 2 }))).toBe(true);
    expect(isLuckExempt(makeConstraint("s1", { fixedSeatId: "r1c1" }))).toBe(true);

    const student = makeStudent("s1", "小明", 5);

    expect(luckDirectionForStudent(student, makeConstraint("s1", { scoreMin: 1 }), limits)).toBe(
      "NONE",
    );
    expect(luckDirectionForStudent(student, makeConstraint("s1", { rowMin: 1 }), limits)).toBe(
      "FORCE_NEGATIVE",
    );
  });
});

describe("候选座位", () => {
  const board = makeBoard(3, 3, {
    "1,1": -2,
    "1,2": -1,
    "2,1": 0,
    "2,2": 1,
    "3,3": 2,
    "3,1": null,
  });

  it("没有限制时返回所有可用座位", () => {
    expect(candidateSeatsForConstraint(undefined, board)).toHaveLength(8);
  });

  it("固定座位与行列/分值区间取交集", () => {
    expect(
      candidateSeatsForConstraint(makeConstraint("s1", { fixedSeatId: "r2c2" }), board),
    ).toHaveLength(1);
    expect(
      candidateSeatsForConstraint(makeConstraint("s1", { fixedSeatId: "r2c2", rowMin: 3 }), board),
    ).toHaveLength(0);
    expect(
      candidateSeatsForConstraint(
        makeConstraint("s1", { fixedSeatId: "r3c3", scoreMin: 0, scoreMax: 1 }),
        board,
      ),
    ).toHaveLength(0);
  });

  it("行/列/分值区间可任意组合", () => {
    const seats = candidateSeatsForConstraint(
      makeConstraint("s1", { rowMin: 2, rowMax: 3, colMin: 2, scoreMin: 1 }),
      board,
    );

    expect(seats.map((seat) => `${seat.row},${seat.col}`)).toEqual(["2,2", "3,3"]);
  });
});

describe("规则冲突提示", () => {
  it("区间是否含有所需方向的分值", () => {
    expect(
      conflictsWithLuckDirection(
        makeConstraint("s1", { scoreMin: -2, scoreMax: -1 }),
        "FORCE_NEGATIVE",
      ),
    ).toBe(false);
    expect(
      conflictsWithLuckDirection(
        makeConstraint("s1", { scoreMin: -2, scoreMax: 0 }),
        "FORCE_NEGATIVE",
      ),
    ).toBe(false);
    expect(
      conflictsWithLuckDirection(makeConstraint("s1", { scoreMin: 0 }), "FORCE_NEGATIVE"),
    ).toBe(true);
    expect(
      conflictsWithLuckDirection(
        makeConstraint("s1", { scoreMin: 1, scoreMax: 2 }),
        "FORCE_POSITIVE",
      ),
    ).toBe(false);
    expect(
      conflictsWithLuckDirection(makeConstraint("s1", { scoreMax: 0 }), "FORCE_POSITIVE"),
    ).toBe(true);
    expect(conflictsWithLuckDirection(makeConstraint("s1"), "FORCE_POSITIVE")).toBe(false);
    expect(conflictsWithLuckDirection(makeConstraint("s1"), "NONE")).toBe(false);
  });
});

describe("本轮结算", () => {
  const students = [
    makeStudent("s1", "甲", 1),
    makeStudent("s2", "乙", 2),
    makeStudent("s3", "丙", 3),
    makeStudent("s4", "丁", 0, { isActive: false }),
  ];
  const assignments = [
    {
      studentId: "s1",
      studentNo: "S-s1",
      name: "甲",
      seatId: "r1c1",
      seatScore: 2 as const,
      cumulativeBefore: 1,
    },
    {
      studentId: "s2",
      studentNo: "S-s2",
      name: "乙",
      seatId: "r1c2",
      seatScore: -1 as const,
      cumulativeBefore: 2,
    },
    {
      studentId: "s3",
      studentNo: "S-s3",
      name: "丙",
      seatId: "r1c3",
      seatScore: 1 as const,
      cumulativeBefore: 3,
    },
  ];

  it("把座位分累加到累计分，不修改入参", () => {
    const next = applyRoundToStudents(students, assignments, []);

    expect(next.map((student) => student.cumulativeScore)).toEqual([3, 1, 4, 0]);
    expect(students[0]!.cumulativeScore).toBe(1);
  });

  it("ignoreScoreInCum 的学生本轮不累计", () => {
    const next = applyRoundToStudents(students, assignments, [
      makeConstraint("s3", { ignoreScoreInCum: true }),
    ]);

    expect(next[2]!.cumulativeScore).toBe(3);
  });

  it("开启特殊照顾后，有任何个性化限制的学生都不累计", () => {
    const next = applyRoundToStudents(
      students,
      assignments,
      [makeConstraint("s2", { rowMin: 1 })],
      { constrainedStudentsSkipAccumulation: true },
    );

    expect(next.map((student) => student.cumulativeScore)).toEqual([3, 2, 4, 0]);
  });
});

describe("幸运度预览", () => {
  it("只列出在班且本轮会触发规则的学生", () => {
    const preview = buildLuckPreview(
      [
        makeStudent("s1", "甲", 3),
        makeStudent("s2", "乙", 0),
        makeStudent("s3", "丙", -3),
        makeStudent("s4", "丁", 5, { isActive: false }),
      ],
      [makeConstraint("s3", { scoreMin: 1 })],
      limits,
    );

    expect(preview.map((item) => [item.student.id, item.direction])).toEqual([
      ["s1", "FORCE_NEGATIVE"],
    ]);
  });
});
