import { describe, expect, it } from "vitest";

import { createStudent, mergeImportedStudents } from "../src/index.js";
import { makeStudent } from "./helpers.js";

describe("createStudent 工厂函数", () => {
  it("默认值合理", () => {
    const student = createStudent({ id: "s1", name: "张三" });

    expect(student).toEqual({
      id: "s1",
      studentNo: "",
      name: "张三",
      gender: "",
      note: "",
      cumulativeScore: 0,
      isActive: true,
    });
  });
});

describe("导入名单合并", () => {
  const existing = [
    makeStudent("s1", "张三", 5, { studentNo: "001" }),
    makeStudent("s2", "李四", -2, { studentNo: "002", note: "旧备注" }),
    makeStudent("s3", "转走同学", 1, { studentNo: "003" }),
  ];

  it("增量合并：老生保留累计分，新生从表格分开始，消失的老生标记转出", () => {
    let counter = 0;
    const result = mergeImportedStudents(
      existing,
      [
        { name: "张三", studentNo: "001", gender: "男", note: "新备注", cumulativeScore: 0 },
        { name: "王五", studentNo: "004", gender: "女", note: "", cumulativeScore: 2 },
      ],
      { strategy: "merge", idFactory: () => `new-${++counter}` },
    );

    expect(result.added).toBe(1);
    expect(result.updated).toBe(1);
    expect(result.deactivated).toBe(2);

    const byNo = new Map(result.students.map((student) => [student.studentNo, student]));

    expect(byNo.get("001")).toMatchObject({
      id: "s1",
      cumulativeScore: 5,
      note: "新备注",
      gender: "男",
    });
    expect(byNo.get("004")).toMatchObject({ id: "new-1", cumulativeScore: 2, isActive: true });
    expect(byNo.get("002")?.isActive).toBe(false);
    expect(byNo.get("002")?.cumulativeScore).toBe(-2);
    expect(byNo.get("003")?.isActive).toBe(false);
  });

  it("学号为空时按姓名匹配", () => {
    const result = mergeImportedStudents(
      [makeStudent("s1", "张三", 4, { studentNo: "" })],
      [{ name: "张三", studentNo: "", gender: "", note: "", cumulativeScore: 0 }],
      { strategy: "merge", matchKey: "name", idFactory: () => "new" },
    );

    expect(result.students).toHaveLength(1);
    expect(result.students[0]).toMatchObject({ id: "s1", cumulativeScore: 4, isActive: true });
  });

  it("按学号合并时空学号老生回退到姓名匹配，累计分不丢", () => {
    const result = mergeImportedStudents(
      [
        makeStudent("s1", "张三", 7, { studentNo: "" }),
        makeStudent("s2", "王五", 3, { studentNo: "002" }),
      ],
      [
        { name: "张三", studentNo: "", gender: "", note: "", cumulativeScore: 0 },
        { name: "王五", studentNo: "002", gender: "", note: "", cumulativeScore: 0 },
      ],
      { strategy: "merge", idFactory: () => "new" },
    );

    expect(result).toMatchObject({ added: 0, updated: 2, deactivated: 0 });
    expect(result.students.find((student) => student.name === "张三")).toMatchObject({
      id: "s1",
      cumulativeScore: 7,
      isActive: true,
    });
  });

  it("本次表格没填学号、老生记录里有学号时也能按姓名兜底匹配", () => {
    const result = mergeImportedStudents(
      [makeStudent("s1", "张三", 4, { studentNo: "001" })],
      [{ name: "张三", studentNo: "", gender: "", note: "", cumulativeScore: 0 }],
      { strategy: "merge" },
    );

    expect(result).toMatchObject({ added: 0, updated: 1, deactivated: 0 });
    expect(result.students[0]).toMatchObject({ id: "s1", studentNo: "001", cumulativeScore: 4 });
  });

  it("清空重置：全部重建并使用表格累计分", () => {
    let counter = 0;
    const result = mergeImportedStudents(
      existing,
      [
        { name: "张三", studentNo: "001", gender: "", note: "", cumulativeScore: 9 },
        { name: "新同学", studentNo: "009", gender: "", note: "", cumulativeScore: 0 },
      ],
      { strategy: "replace", idFactory: () => `r-${++counter}` },
    );

    expect(result.added).toBe(2);
    expect(result.updated).toBe(0);
    expect(result.deactivated).toBe(0);
    expect(result.students.map((student) => student.id)).toEqual(["r-1", "r-2"]);
    expect(result.students[0]?.cumulativeScore).toBe(9);
  });
});
