import { describe, expect, it } from "vitest";

import {
  buildCanonicalPayload,
  computeProofHash,
  shortCodeFromHash,
  verifyCredential,
  buildPrintableSeatSheet,
  createDefaultClassState,
  createSeatPackage,
  generateSeatingPlan,
  issueLocalCredential,
  parseSeatPackage,
  serializeSeatPackage,
  verifySeatPackage,
} from "../src/index.js";
import type { ClassState, SeatPackage } from "../src/index.js";
import { makeBoard, makeStudent, seededRandom } from "./helpers.js";

function createClassState(): ClassState {
  const base = createDefaultClassState({
    id: "class-1",
    name: "测试班",
    rows: 3,
    cols: 3,
    now: new Date("2026-03-01T08:00:00.000Z"),
  });

  return {
    ...base,
    board: makeBoard(3, 3, { "1,1": -1, "3,3": 2 }),
    students: [
      makeStudent("s1", "张三", 3),
      makeStudent("s2", "李四", 0),
      makeStudent("s3", "王五", -3),
    ],
  };
}

async function createPackageFixture(): Promise<SeatPackage> {
  const classState = createClassState();
  const result = generateSeatingPlan({
    config: classState.config,
    board: classState.board,
    students: classState.students,
    constraints: classState.constraints,
    random: seededRandom(5),
  });

  if (!result.ok) throw new Error("夹具排座应成功");

  const payload = buildCanonicalPayload({
    plan: result.plan,
    config: classState.config,
    board: classState.board,
  });
  const credential = await issueLocalCredential(payload);
  // 确认采纳后累计分会结算，导出的数据包必须是结算后的班级状态
  const settledStudents = classState.students.map((student) => {
    const assignment = result.plan.assignments.find((item) => item.studentId === student.id);

    if (!assignment) return student;

    return {
      ...student,
      cumulativeScore: assignment.cumulativeBefore + assignment.seatScore,
    };
  });
  const settled: ClassState = { ...classState, students: settledStudents };

  return createSeatPackage(settled, { plan: result.plan, credential });
}

describe("数据包导出/导入", () => {
  it("序列化与解析可往返", async () => {
    const seatPackage = await createPackageFixture();
    const parsed = parseSeatPackage(serializeSeatPackage(seatPackage));

    expect(parsed).toEqual(seatPackage);
    expect(parsed.lastRound?.plan.assignments).toHaveLength(3);
  });

  it("损坏/异版本/缺字段时给人话报错", () => {
    expect(() => parseSeatPackage("{")).toThrow(/不是合法的 JSON/);
    expect(() => parseSeatPackage("null")).toThrow(/内容为空/);
    expect(() => parseSeatPackage('{"format":"other","version":1}')).toThrow(/不是本系统的/);
    expect(() =>
      parseSeatPackage(
        JSON.stringify({ format: "seat-package", version: 9, class: { config: { name: "x" } } }),
      ),
    ).toThrow(/版本 9 不受支持/);
    expect(() =>
      parseSeatPackage(
        JSON.stringify({
          format: "seat-package",
          version: 1,
          class: {
            config: { name: "x" },
            board: { rows: 2, cols: 2, podium: "top", cells: [{}] },
            students: [],
            constraints: [],
          },
        }),
      ),
    ).toThrow(/缺少班级配置|尺寸与格子数不一致/);
  });
});

describe("数据包防篡改校验", () => {
  it("原封不动的数据包通过，并还原棋盘载荷", async () => {
    const seatPackage = await createPackageFixture();
    const result = await verifySeatPackage(seatPackage);

    expect(result.ok).toBe(true);
    expect(result.payload?.assignments).toHaveLength(3);
    expect(result.checks.map((check) => check.id)).toContain("board-consistency");
    expect(result.checks.map((check) => check.id)).toContain("round-consistency");
  });

  it("修改数据包里的座位分会被检出", async () => {
    const seatPackage = await createPackageFixture();
    const tampered: SeatPackage = structuredClone(seatPackage);

    tampered.class.board.cells[0]!.score = 2;

    const result = await verifySeatPackage(tampered);

    expect(result.ok).toBe(false);
    expect(result.checks.find((check) => check.id === "board-consistency")?.passed).toBe(false);
  });

  it("修改排座结果里的座位分会被检出", async () => {
    const seatPackage = await createPackageFixture();
    const tampered: SeatPackage = structuredClone(seatPackage);

    tampered.lastRound!.plan.assignments[0]!.seatId = "r3c3";

    const result = await verifySeatPackage(tampered);

    expect(result.ok).toBe(false);
    expect(result.checks.find((check) => check.id === "round-consistency")?.passed).toBe(false);
  });

  it("直接改凭证载荷会被 hash 检出", async () => {
    const seatPackage = await createPackageFixture();
    const tampered: SeatPackage = structuredClone(seatPackage);

    tampered.lastRound!.credential.payload.className = "伪造班级";

    const result = await verifySeatPackage(tampered);

    expect(result.ok).toBe(false);
    expect(result.checks.find((check) => check.id === "hash-match")?.passed).toBe(false);
  });

  it("导入后重排 studentId 或副本改名都不会误报篡改", async () => {
    const seatPackage = await createPackageFixture();
    const remapped: SeatPackage = structuredClone(seatPackage);

    // 模拟 importPackage：按逆序重新生成学生 id，并同步 lastRound.plan.assignments
    const idMap = new Map<string, string>();

    remapped.class.students = remapped.class.students.map((student, index) => {
      const nextId = `imported-${remapped.class.students.length - index}`;

      idMap.set(student.id, nextId);

      return { ...student, id: nextId };
    });
    remapped.class.constraints = remapped.class.constraints.map((constraint) => ({
      ...constraint,
      studentId: idMap.get(constraint.studentId) ?? constraint.studentId,
    }));
    for (const assignment of remapped.lastRound!.plan.assignments) {
      assignment.studentId = idMap.get(assignment.studentId) ?? assignment.studentId;
    }

    remapped.lastRound!.plan.assignments = remapped.lastRound!.plan.assignments.toReversed();
    // 副本改名：配置名变了，但 plan.className 记录的是签发时的名字
    remapped.class.config.name = `${remapped.class.config.name} (副本)`;

    const result = await verifySeatPackage(remapped);

    expect(result.ok).toBe(true);
  });

  it("修改名单姓名、累计分或阈值会被检出", async () => {
    const seatPackage = await createPackageFixture();
    const renamed = structuredClone(seatPackage);

    renamed.class.students[0]!.name = "冒名顶替";

    const renamedResult = await verifySeatPackage(renamed);

    expect(renamedResult.ok).toBe(false);
    expect(renamedResult.checks.find((check) => check.id === "roster-consistency")?.passed).toBe(
      false,
    );

    const scored = structuredClone(seatPackage);

    scored.class.students[0]!.cumulativeScore = 999;

    const scoredResult = await verifySeatPackage(scored);

    expect(scoredResult.ok).toBe(false);

    const limits = structuredClone(seatPackage);

    limits.class.config.luckUpperLimit = 99;

    const limitsResult = await verifySeatPackage(limits);

    expect(limitsResult.ok).toBe(false);
    expect(limitsResult.checks.find((check) => check.id === "roster-consistency")?.passed).toBe(
      false,
    );
  });

  it("两个空学号的学生各自核对，不会互相误判", async () => {
    const classState = createClassState();

    classState.students = [
      makeStudent("s1", "张三", 0, { studentNo: "" }),
      makeStudent("s2", "李四", 0, { studentNo: "" }),
      makeStudent("s3", "王五", 0, { studentNo: "001" }),
    ];
    const result = generateSeatingPlan({
      config: classState.config,
      board: classState.board,
      students: classState.students,
      constraints: [],
      random: seededRandom(7),
    });

    if (!result.ok) throw new Error("夹具排座应成功");

    const payload = buildCanonicalPayload({
      plan: result.plan,
      config: classState.config,
      board: classState.board,
    });
    const credential = await issueLocalCredential(payload);
    const settledStudents = classState.students.map((student) => {
      const assignment = result.plan.assignments.find((item) => item.studentId === student.id);

      return {
        id: student.id,
        studentNo: student.studentNo,
        name: student.name,
        gender: student.gender,
        note: student.note,
        cumulativeScore: assignment
          ? assignment.cumulativeBefore + assignment.seatScore
          : student.cumulativeScore,
        isActive: student.isActive,
      };
    });
    const settled: ClassState = { ...classState, students: settledStudents };
    const seatPackage = createSeatPackage(settled, { plan: result.plan, credential });
    const verify = await verifySeatPackage(seatPackage);

    expect(verify.ok).toBe(true);
    expect(verify.checks.find((check) => check.id === "roster-consistency")?.passed).toBe(true);
  });

  it("同一名学生被安排两个座位时名单核对失败", async () => {
    const seatPackage = await createPackageFixture();
    const duplicated: SeatPackage = structuredClone(seatPackage);
    const [first, second] = duplicated.lastRound!.plan.assignments;

    second!.studentId = first!.studentId;
    second!.name = first!.name;
    second!.studentNo = first!.studentNo;

    const result = await verifySeatPackage(duplicated);

    expect(result.ok).toBe(false);
    expect(result.checks.find((check) => check.id === "roster-consistency")?.passed).toBe(false);
  });

  it("旧版凭证（排座时间与签章时间相差几分钟）仍能校验通过", async () => {
    const seatPackage = await createPackageFixture();
    const legacy: SeatPackage = structuredClone(seatPackage);
    const generatedAt = Date.parse(legacy.lastRound!.plan.generatedAt);
    const payload = {
      ...legacy.lastRound!.credential.payload,
      version: 1 as const,
      timestampIso: new Date(generatedAt + 5 * 60 * 1000).toISOString(),
    };
    const proofHash = await computeProofHash(payload);

    legacy.lastRound!.credential = {
      ...legacy.lastRound!.credential,
      payload,
      proofHash,
      shortCode: shortCodeFromHash(proofHash),
      authorityTimeIso: payload.timestampIso,
      authority: "local",
      signature: null,
    };

    const result = await verifySeatPackage(legacy);

    expect(result.checks.find((check) => check.id === "round-consistency")?.passed).toBe(true);
    expect(result.ok).toBe(true);
  });

  it("缺少 studentNo 的数据包解析后补空串，校验不抛异常", async () => {
    const seatPackage = await createPackageFixture();
    const legacy = structuredClone(seatPackage) as unknown as {
      class: { students: { studentNo?: string }[] };
    };

    delete legacy.class.students[0]!.studentNo;

    const parsed = parseSeatPackage(JSON.stringify(legacy));

    expect(parsed.class.students[0]?.studentNo).toBe("");
  });

  it("裸凭证里座位坐标重复会被结构校验拒绝", async () => {
    const seatPackage = await createPackageFixture();
    const credential = structuredClone(seatPackage.lastRound!.credential);

    credential.payload.seats[1]!.row = credential.payload.seats[0]!.row;
    credential.payload.seats[1]!.col = credential.payload.seats[0]!.col;

    const result = await verifyCredential(credential);

    expect(result.checks.find((check) => check.id === "payload-structure")?.passed).toBe(false);
  });

  it("把两格改成同一坐标会被棋盘校验检出", async () => {
    const seatPackage = await createPackageFixture();
    const duplicated = structuredClone(seatPackage);
    const first = duplicated.class.board.cells[0]!;
    const second = duplicated.class.board.cells[1]!;

    second.row = first.row;
    second.col = first.col;

    expect(() => parseSeatPackage(serializeSeatPackage(duplicated))).toThrow(/同一位置/);

    // 绕过文件解析、直接改内存对象：交叉校验也必须拒绝
    const result = await verifySeatPackage(duplicated);

    expect(result.ok).toBe(false);
    expect(result.checks.find((check) => check.id === "board-consistency")?.passed).toBe(false);
  });

  it("删掉一格再复制另一格（总格数不变）也会被棋盘校验检出", async () => {
    const seatPackage = await createPackageFixture();
    const tampered = structuredClone(seatPackage);
    const { cells } = tampered.class.board;
    const first = cells[0]!;
    const second = cells[1]!;

    // 让第二格伪装成第一格，同时把「另一格」的坐标改成越界值，保持总格数不变
    second.row = first.row;
    second.col = first.col;
    second.score = first.score;

    const result = await verifySeatPackage(tampered);

    expect(result.ok).toBe(false);
    expect(result.checks.find((check) => check.id === "board-consistency")?.passed).toBe(false);
  });

  it("排座时间被改 1 秒会被检出", async () => {
    const seatPackage = await createPackageFixture();
    const tampered = structuredClone(seatPackage);

    tampered.lastRound!.plan.generatedAt = new Date(
      Date.parse(tampered.lastRound!.plan.generatedAt) + 1000,
    ).toISOString();

    const result = await verifySeatPackage(tampered);

    expect(result.ok).toBe(false);
    expect(result.checks.find((check) => check.id === "round-consistency")?.passed).toBe(false);
  });

  it("棋盘或排座结果缺失时返回结构失败而不是抛异常", async () => {
    const seatPackage = await createPackageFixture();
    const noBoard = structuredClone(seatPackage) as unknown as Record<string, unknown>;

    (noBoard.class as { board?: unknown }).board = undefined;
    const boardResult = await verifySeatPackage(noBoard as unknown as SeatPackage);

    expect(boardResult.ok).toBe(false);

    const noPlan = structuredClone(seatPackage);

    (noPlan.lastRound as { plan?: unknown }).plan = null;
    const planResult = await verifySeatPackage(noPlan);

    expect(planResult.ok).toBe(false);
  });

  it("固定座位已改成过道时仍可导入，交给排座预检提示", async () => {
    const seatPackage = await createPackageFixture();
    const stale = structuredClone(seatPackage);

    stale.class.constraints = [
      {
        studentId: stale.class.students[0]!.id,
        reason: "",
        mode: "fixed",
        fixedSeatId: "r9c9",
        rowMin: null,
        rowMax: null,
        colMin: null,
        colMax: null,
        scoreMin: null,
        scoreMax: null,
        ignoreScoreInCum: false,
      },
    ];

    expect(() => parseSeatPackage(serializeSeatPackage(stale))).not.toThrow();
  });

  it("畸形数据包不抛异常，返回结构检查失败", async () => {
    const broken = {
      format: "seat-package",
      version: 1,
      class: {
        config: { id: "c", name: "x" },
        board: { cells: [] },
        students: [],
        constraints: [],
      },
      lastRound: { plan: {}, credential: {} },
    } as unknown as SeatPackage;
    const result = await verifySeatPackage(broken);

    expect(result.ok).toBe(false);
    expect(result.checks.some((check) => !check.passed)).toBe(true);
  });

  it("尚未排座的数据包只校验格式", async () => {
    const seatPackage = createSeatPackage(createClassState(), null);
    const result = await verifySeatPackage(seatPackage);

    expect(result.ok).toBe(true);
    expect(result.checks.map((check) => check.id)).toEqual(["package-format", "no-round"]);
  });
});

describe("打印版座位表模型", () => {
  it("按棋盘矩阵生成可读文本，讲台方向与凭证信息保留", async () => {
    const seatPackage = await createPackageFixture();
    const { class: classState, lastRound } = seatPackage;
    const sheet = buildPrintableSeatSheet({
      config: classState.config,
      board: classState.board,
      plan: lastRound!.plan,
      credential: lastRound!.credential,
    });

    expect(sheet.title).toContain("第 1 轮座位表");
    expect(sheet.rows).toHaveLength(3);
    expect(sheet.rows[0]).toHaveLength(3);
    expect(sheet.podiumPosition).toBe("top");
    expect(sheet.proofHash).toBe(lastRound!.credential.proofHash);
    expect(sheet.shortCode).toHaveLength(12);

    const seatTexts = sheet.rows.flat().filter((cell) => cell.kind === "seat");

    expect(seatTexts.every((cell) => cell.text.length > 0)).toBe(true);
    expect(sheet.legend).toContain("分值图例");
  });
});
