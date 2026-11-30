/**
 * 桌面端持久层测试：sql.js 在纯内存模式下跑完整读写路径，最后一组用真实文件验证「关掉再打开」。
 *
 * 运行：pnpm --filter @seat/electron test
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { openClassDatabase } from "../src/db.mjs";

/** 造一份最小的班级状态，字段与 @seat/core 的 ClassState 对齐。 */
function makeClassState(overrides = {}) {
  const now = "2026-03-01T08:00:00.000Z";
  const board = {
    rows: 2,
    cols: 2,
    podium: "top",
    cells: [
      { row: 1, col: 1, isSeat: true, score: -1 },
      { row: 1, col: 2, isSeat: true, score: 0 },
      { row: 2, col: 1, isSeat: true, score: 1 },
      { row: 2, col: 2, isSeat: false, score: 0 },
    ],
  };

  return {
    config: {
      id: "class-1",
      name: "高二 (3) 班",
      luckUpperLimit: 4,
      luckLowerLimit: -4,
      rows: 2,
      cols: 2,
      podium: "top",
      constrainedStudentsSkipAccumulation: true,
      currentRound: 2,
      createdAt: now,
      updatedAt: now,
    },
    board,
    students: [
      {
        id: "student-1",
        studentNo: "2026001",
        name: "张三",
        gender: "男",
        note: "近视",
        cumulativeScore: 3,
        isActive: true,
      },
      {
        id: "student-2",
        studentNo: "",
        name: "李四",
        gender: "女",
        note: "",
        cumulativeScore: -2,
        isActive: false,
      },
    ],
    constraints: [
      {
        studentId: "student-1",
        reason: "需要靠近讲台",
        mode: "fixed",
        fixedSeatId: "r1c1",
        rowMin: undefined,
        rowMax: undefined,
        colMin: undefined,
        colMax: undefined,
        scoreMin: undefined,
        scoreMax: undefined,
        ignoreScoreInCum: true,
      },
      {
        studentId: "student-2",
        reason: "靠窗",
        mode: "range",
        fixedSeatId: undefined,
        rowMin: 2,
        rowMax: 2,
        colMin: 1,
        colMax: 2,
        scoreMin: -1,
        scoreMax: 2,
        ignoreScoreInCum: false,
      },
    ],
    ...overrides,
  };
}

/** 造一条历史轮次记录，形状与 UI 的 SessionRecord 一致。 */
function makeSession(overrides = {}) {
  const generatedAt = "2026-03-02T09:30:00.000Z";

  return {
    id: "session-1",
    classId: "class-1",
    round: 2,
    createdAt: generatedAt,
    snapshot: makeClassState(),
    plan: {
      classId: "class-1",
      round: 2,
      generatedAt,
      assignments: [
        {
          studentId: "student-1",
          studentNo: "2026001",
          name: "张三",
          seatId: "r1c1",
          seatScore: -1,
          cumulativeBefore: 3,
        },
      ],
      warnings: [],
    },
    credential: {
      payload: { version: 1, className: "高二 (3) 班", round: 2 },
      proofHash: "a".repeat(64),
      shortCode: "aaaaaaaaaaaa",
      authorityTimeIso: generatedAt,
      authority: "local",
      signature: null,
    },
    ...overrides,
  };
}

test("班级保存后能原样读回（含棋盘、限制与 JSON 备注）", async () => {
  const store = await openClassDatabase({ filePath: null });

  try {
    const state = makeClassState();
    store.saveClass(state);

    const loaded = store.loadClass("class-1");
    assert.ok(loaded);
    assert.deepEqual(loaded.config, state.config);
    assert.deepEqual(loaded.board, state.board);

    assert.equal(loaded.students.length, 2);
    const [first, second] = loaded.students;
    assert.deepEqual(first, state.students[0]);
    assert.deepEqual(second, state.students[1]);

    assert.equal(loaded.constraints.length, 2);
    const fixed = loaded.constraints.find((item) => item.studentId === "student-1");
    assert.equal(fixed?.mode, "fixed");
    assert.equal(fixed?.fixedSeatId, "r1c1");
    assert.equal(fixed?.rowMin, undefined);
    assert.equal(fixed?.ignoreScoreInCum, true);

    const range = loaded.constraints.find((item) => item.studentId === "student-2");
    assert.equal(range?.fixedSeatId, undefined);
    assert.equal(range?.rowMin, 2);
    assert.equal(range?.scoreMin, -1);
    assert.equal(range?.scoreMax, 2);
    assert.equal(range?.ignoreScoreInCum, false);
  } finally {
    store.close();
  }
});

test("再次保存同一班级会整班替换学生与限制，而不是累加", async () => {
  const store = await openClassDatabase({ filePath: null });

  try {
    store.saveClass(makeClassState());

    const updated = makeClassState({
      students: [
        {
          id: "student-1",
          studentNo: "2026001",
          name: "张三丰",
          gender: "男",
          note: "",
          cumulativeScore: 1,
          isActive: true,
        },
      ],
      constraints: [],
    });
    store.saveClass(updated);

    const loaded = store.loadClass("class-1");
    assert.equal(loaded?.config.name, "高二 (3) 班");
    assert.equal(loaded?.students.length, 1);
    const [onlyStudent] = loaded?.students ?? [];
    assert.equal(onlyStudent?.name, "张三丰");
    assert.equal(loaded?.constraints.length, 0);
  } finally {
    store.close();
  }
});

test("班级列表按更新时间倒序，未知班级返回 null", async () => {
  const store = await openClassDatabase({ filePath: null });

  try {
    // 学生 id 是全局主键，不同班级必须用不同 id（复制班级时 UI 会重新生成）
    store.saveClass(
      makeClassState({
        config: {
          ...makeClassState().config,
          id: "class-old",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        students: [{ ...makeClassState().students[0], id: "student-old", studentNo: "2025001" }],
        constraints: [],
      }),
    );
    store.saveClass(
      makeClassState({
        config: {
          ...makeClassState().config,
          id: "class-new",
          updatedAt: "2026-02-01T00:00:00.000Z",
        },
        students: [{ ...makeClassState().students[1], id: "student-new", studentNo: "2026002" }],
        constraints: [],
      }),
    );

    const classes = store.listClasses();
    assert.deepEqual(
      classes.map((item) => item.id),
      ["class-new", "class-old"],
    );
    assert.equal(store.loadClass("nope"), null);
  } finally {
    store.close();
  }
});

test("历史轮次按轮次倒序返回，删除班级会级联清掉历史", async () => {
  const store = await openClassDatabase({ filePath: null });

  try {
    store.saveClass(makeClassState());
    store.saveSession(makeSession({ id: "session-r1", round: 1 }));
    store.saveSession(makeSession({ id: "session-r2", round: 2 }));

    const sessions = store.listSessions("class-1");
    assert.deepEqual(
      sessions.map((item) => item.round),
      [2, 1],
    );
    const [latest] = sessions;
    assert.ok(latest);
    assert.equal(latest.plan.assignments.length, 1);
    assert.equal(latest.credential.shortCode, "aaaaaaaaaaaa");
    assert.equal(latest.snapshot.config.id, "class-1");

    store.deleteClass("class-1");
    assert.equal(store.loadClass("class-1"), null);
    assert.deepEqual(store.listSessions("class-1"), []);
  } finally {
    store.close();
  }
});

test("删除单条历史只影响那一条", async () => {
  const store = await openClassDatabase({ filePath: null });

  try {
    store.saveClass(makeClassState());
    store.saveSession(makeSession({ id: "session-r1", round: 1 }));
    store.saveSession(makeSession({ id: "session-r2", round: 2 }));

    store.deleteSession("session-r2");
    assert.deepEqual(
      store.listSessions("class-1").map((item) => item.id),
      ["session-r1"],
    );
  } finally {
    store.close();
  }
});

test("commitPlan 一次写入班级结算状态与本轮历史", async () => {
  const store = await openClassDatabase({ filePath: null });

  try {
    const state = makeClassState();

    await store.saveClass(state);
    await store.commitPlan(
      { ...state, config: { ...state.config, currentRound: 1 } },
      makeSession(),
    );
    const loaded = await store.loadClass(state.config.id);

    assert.ok(loaded);
    assert.equal(loaded.config.currentRound, 1);
    assert.equal((await store.listSessions(state.config.id)).length, 1);
  } finally {
    store.close();
  }
});

test("commitUndo 删除历史并回滚班级", async () => {
  const store = await openClassDatabase({ filePath: null });

  try {
    const state = makeClassState();
    const session = makeSession();

    await store.saveClass(state);
    await store.commitPlan(state, session);
    await store.commitUndo({ ...state, config: { ...state.config, currentRound: 0 } }, session.id);

    assert.equal((await store.listSessions(state.config.id)).length, 0);
    const loaded = await store.loadClass(state.config.id);

    assert.ok(loaded);
    assert.equal(loaded.config.currentRound, 0);
  } finally {
    store.close();
  }
});

test("replaceClass 原子替换整班并清空旧历史", async () => {
  const store = await openClassDatabase({ filePath: null });

  try {
    store.saveClass(makeClassState());
    store.saveSession(makeSession({ id: "old-session", round: 1 }));

    const replaced = makeClassState({
      config: { ...makeClassState().config, name: "高二 (4) 班", currentRound: 2 },
      students: [],
      constraints: [],
    });
    const incoming = makeSession({ id: "new-session", round: 2 });

    store.replaceClass(replaced, incoming);

    assert.equal(store.loadClass("class-1")?.config.name, "高二 (4) 班");
    assert.deepEqual(
      store.listSessions("class-1").map((item) => item.id),
      ["new-session"],
    );
    assert.equal(store.listSessions("class-1")[0]?.snapshot.students.length, 2);
  } finally {
    store.close();
  }
});

test("写入真实文件后重新打开，数据仍在", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "seat-db-"));
  const filePath = path.join(directory, "seat-planner.sqlite");

  try {
    const store = await openClassDatabase({ filePath });
    store.saveClass(makeClassState());
    store.saveSession(makeSession());
    store.close();

    const reopened = await openClassDatabase({ filePath });

    try {
      const classes = reopened.listClasses();
      assert.equal(classes.length, 1);
      const [firstClass] = classes;
      assert.ok(firstClass);
      assert.equal(firstClass.name, "高二 (3) 班");
      assert.equal(reopened.loadClass("class-1")?.students.length, 2);
      assert.equal(reopened.listSessions("class-1").length, 1);
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
