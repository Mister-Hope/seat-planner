import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";

import {
  analyzeStudentWorkbook,
  buildStudentTemplateArrayBuffer,
  extractStudentRows,
  IMPORT_FIELDS,
} from "../src/index.js";

function workbookArray(rows: unknown[][]): ArrayBuffer {
  const worksheet = XLSX.utils.aoa_to_sheet(rows);
  const workbook = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(workbook, worksheet, "名单");

  return XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

describe("excel 智能导入", () => {
  it("只有「序号」列时不当作学号，并提示回退按姓名匹配", () => {
    const csv = "序号,姓名\n1,张三\n2,李四\n";
    const parsed = analyzeStudentWorkbook(new TextEncoder().encode(csv));

    expect(parsed.mapping.studentNo).toBeNull();
    expect(parsed.warnings.join("")).toContain("未识别到学号列");
  });

  it("单列名单跳过标题行，把「姓名」当表头", () => {
    const csv = "学生名单\n姓名\n张三\n李四\n";
    const parsed = analyzeStudentWorkbook(new TextEncoder().encode(csv));

    expect(parsed.headerRowIndex).toBe(1);
    expect(parsed.headers).toEqual(["姓名"]);

    const result = extractStudentRows(parsed);

    expect(result.students.map((student) => student.name)).toEqual(["张三", "李四"]);
  });

  it("同表同时有「序号」和「学号」时选学号列", () => {
    const data = workbookArray([
      ["序号", "姓名", "学号", "幸运分"],
      [1, "张三", "2026001", 2],
      [2, "李四", "2026002", -1],
    ]);
    const parsed = analyzeStudentWorkbook(data);

    expect(parsed.mapping.name).toBe(1);
    expect(parsed.mapping.studentNo).toBe(2);

    const result = extractStudentRows(parsed);

    expect(result.students.map((student) => student.studentNo)).toEqual(["2026001", "2026002"]);
  });

  it("跳过合并大标题，按同义词识别表头", () => {
    const data = workbookArray([
      ["三年级（1）班 学生名单"],
      ["学生姓名", "考号", "性别", "备注", "累计分"],
      ["张三", "2026001", "男", "视力不好", 2],
      ["李四", "2026002", "女", "", 3],
    ]);
    const parsed = analyzeStudentWorkbook(data);

    expect(parsed.headerRowIndex).toBe(1);
    expect(parsed.mapping).toEqual({
      name: 0,
      studentNo: 1,
      gender: 2,
      note: 3,
      cumulativeScore: 4,
    });
    expect(parsed.warnings).toEqual([]);

    const result = extractStudentRows(parsed);

    expect(result.students).toEqual([
      { studentNo: "2026001", name: "张三", gender: "男", note: "视力不好", cumulativeScore: 2 },
      { studentNo: "2026002", name: "李四", gender: "女", note: "", cumulativeScore: 3 },
    ]);
    expect(result.skippedRows).toBe(0);
  });

  it("空姓名跳过、非法分值按 0 并提示、重复学号只留第一行", () => {
    const parsed = analyzeStudentWorkbook(
      workbookArray([
        ["姓名", "学号", "性别", "备注", "幸运分"],
        ["张三", "001", "m", "", "abc"],
        ["", "002", "女", "", "1"],
        ["重复学号", "001", "男", "", "0"],
        ["李四", "003", "女", "", "-2"],
      ]),
    );
    const result = extractStudentRows(parsed);

    expect(result.students.map((student) => student.name)).toEqual(["张三", "李四"]);
    expect(result.students[0]).toMatchObject({ gender: "男", cumulativeScore: 0 });
    expect(result.students[1]?.cumulativeScore).toBe(-2);
    expect(result.skippedRows).toBe(1);
    expect(result.warnings.join("\n")).toContain("不是数字");
    expect(result.warnings.join("\n")).toContain("学号 001 重复");
  });

  it("没有学号列时给出警告但可导入", () => {
    const parsed = analyzeStudentWorkbook(
      workbookArray([
        ["姓名", "备注"],
        ["张三", "坐在前排"],
      ]),
    );
    const result = extractStudentRows(parsed);

    expect(parsed.mapping.studentNo).toBeNull();
    expect(parsed.warnings.join("\n")).toContain("未识别到学号列");
    expect(result.students[0]).toMatchObject({ name: "张三", studentNo: "" });
  });

  it("找不到表头时抛出面向老师的错误", () => {
    expect(() =>
      analyzeStudentWorkbook(workbookArray([["随便写点什么"], ["这是一行无关内容"]])),
    ).toThrow(/未能识别表头/);
  });

  it("支持 CSV 文本", () => {
    const csv = "姓名,学号,性别,备注,幸运分\n张三,001,男,,1\n";
    const data = new TextEncoder().encode(csv);
    const parsed = analyzeStudentWorkbook(data);
    const result = extractStudentRows(parsed);

    expect(parsed.mapping.name).toBe(0);
    expect(result.students).toHaveLength(1);
    expect(result.students[0]).toMatchObject({ name: "张三", cumulativeScore: 1 });
  });

  it("手动纠正映射后重新解析", () => {
    const parsed = analyzeStudentWorkbook(
      workbookArray([
        ["学号", "姓名"],
        ["001", "张三"],
      ]),
    );
    const result = extractStudentRows(parsed, { ...parsed.mapping, name: 0, studentNo: 1 });

    expect(result.students[0]).toMatchObject({ name: "001", studentNo: "张三" });
  });

  it("模板可以被自己的解析器读回", () => {
    const parsed = analyzeStudentWorkbook(buildStudentTemplateArrayBuffer());
    const result = extractStudentRows(parsed);

    expect(parsed.headers).toEqual(["姓名", "学号", "性别", "备注", "幸运分"]);
    expect(result.students).toHaveLength(2);
    expect(result.students[1]).toMatchObject({ name: "李四", cumulativeScore: 2 });
    expect(IMPORT_FIELDS).toEqual(["name", "studentNo", "gender", "note", "cumulativeScore"]);
  });
});
