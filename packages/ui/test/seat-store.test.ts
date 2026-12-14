import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ClassSummary, SessionRecord } from "@/adapters/types";
import type { ClassState, SeatPackage } from "@seat/core";

/* oxlint-disable typescript/require-await -- 内存适配器同步实现，只需返回 Promise */

/** 用内存适配器替换真实的 IndexedDB / IPC：这里测 store 的逻辑（快照、原子导入、切班守卫）， 存储实现本身在 electron 包里另有测试。 */
const memory = vi.hoisted(() => {
  const classes = new Map<string, ClassState>();
  const sessions = new Map<string, SessionRecord>();
  // store 传入的可能是 Vue 代理，真实适配器会剥成纯 JSON；测试适配器保持一致
  // oxlint-disable-next-line unicorn/prefer-structured-clone -- 与真实适配器一致：structuredClone 无法克隆 Vue 代理
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

  return {
    classes,
    sessions,
    adapter: {
      listClasses: async (): Promise<ClassSummary[]> =>
        [...classes.values()]
          .toSorted((left, right) => right.config.updatedAt.localeCompare(left.config.updatedAt))
          .map((state) => ({
            id: state.config.id,
            name: state.config.name,
            updatedAt: state.config.updatedAt,
          })),
      loadClass: async (id: string) => classes.get(id) ?? null,
      saveClass: async (state: ClassState) => {
        classes.set(state.config.id, clone(state));
      },
      deleteClass: async (id: string) => {
        classes.delete(id);

        for (const [key, item] of sessions) if (item.classId === id) sessions.delete(key);
      },
      listSessions: async (classId: string): Promise<SessionRecord[]> =>
        [...sessions.values()]
          .filter((item) => item.classId === classId)
          .toSorted((left, right) => right.round - left.round),
      saveSession: async (session: SessionRecord) => {
        sessions.set(session.id, clone(session));
      },
      deleteSession: async (id: string) => {
        sessions.delete(id);
      },
      commitPlan: async (state: ClassState, session: SessionRecord) => {
        classes.set(state.config.id, clone(state));
        sessions.set(session.id, clone(session));
      },
      commitUndo: async (state: ClassState, sessionId: string) => {
        sessions.delete(sessionId);
        classes.set(state.config.id, clone(state));
      },
      replaceClass: async (state: ClassState, session: SessionRecord | null) => {
        for (const [key, item] of sessions)
          if (item.classId === state.config.id) sessions.delete(key);
        classes.set(state.config.id, clone(state));
        if (session) sessions.set(session.id, clone(session));
      },
    },
  };
});

// oxlint-disable-next-line vitest/prefer-import-in-mock -- 内存适配器在 vi.hoisted 里构造，动态 import 拿不到它
vi.mock("@/adapters", () => ({ createStorageAdapter: () => memory.adapter }));

const { useSeatStore } = await import("@/stores/seat");
const { createDefaultClassState } = await import("@seat/core");

function makeState(id = "class-1", name = "测试班"): ClassState {
  const state = createDefaultClassState({ id, name, rows: 3, cols: 3 });

  state.students = [
    {
      id: "student-1",
      studentNo: "2026001",
      name: "张三",
      gender: "男",
      note: "",
      cumulativeScore: 0,
      isActive: true,
    },
    {
      id: "student-2",
      studentNo: "2026002",
      name: "李四",
      gender: "女",
      note: "",
      cumulativeScore: 0,
      isActive: true,
    },
  ];
  state.constraints = [];

  return state;
}

describe("seatStore", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    memory.classes.clear();
    memory.sessions.clear();
    localStorage.clear();
  });

  it("首次启动自动创建默认班级", async () => {
    const store = useSeatStore();

    await store.initialize();

    expect(store.classes).toHaveLength(1);
    expect(store.classState?.config.name).toBe("默认班级");
    expect(store.ready).toBe(true);
  });

  it("重命名班级后同步刷新班级列表", async () => {
    const store = useSeatStore();

    await store.initialize();

    const { id } = store.classState!.config;

    await store.renameClass("高一 (3) 班");

    expect(store.classState?.config.name).toBe("高一 (3) 班");
    expect(store.classes.find((item) => item.id === id)?.name).toBe("高一 (3) 班");

    // 落盘后的摘要也要刷新，否则重启后下拉框仍是旧名字
    expect(memory.classes.get(id)?.config.name).toBe("高一 (3) 班");
  });

  it("确认排座后把结算后的完整快照写进历史", async () => {
    await memory.adapter.saveClass(makeState());
    const store = useSeatStore();

    await store.initialize();

    // 所有座位标 +1 分：默认棋盘全是 0 分，否则累计分不会有任何变化
    const state = store.classState;

    for (const cell of state?.board.cells ?? []) cell.score = 1;

    expect(state?.board.cells[0]?.score).toBe(1);

    store.runPreview();

    expect(store.preview).not.toBeNull();

    await store.confirmPlan();

    const [session] = await memory.adapter.listSessions("class-1");

    expect(session).toBeDefined();
    expect(session?.snapshot?.board.rows).toBe(3);
    expect(session?.snapshot?.students).toHaveLength(2);
    // 快照里是结算后的累计分：本轮坐到的座位分应该已累加
    expect(
      session?.snapshot?.students.map((student) => [student.name, student.cumulativeScore]),
    ).toEqual([
      ["张三", 1],
      ["李四", 1],
    ]);
  });

  it("确认期间修改棋盘或跳步会被忽略，快照与凭证保持一致", async () => {
    await memory.adapter.saveClass(makeState());
    const store = useSeatStore();

    await store.initialize();

    for (const cell of store.classState?.board.cells ?? []) cell.score = 1;

    store.runPreview();
    const previewBoard = store.preview?.assignments.map((item) => item.seatId);

    // 让「确认」卡在落盘阶段，模拟 Worker 签章/写库的等待窗口
    let release = (): void => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const originalCommit = memory.adapter.commitPlan;
    const commit = vi
      .spyOn(memory.adapter, "commitPlan")
      .mockImplementation(async (state, session) => {
        await pending;
        await originalCommit(state, session);
      });

    const stepBefore = store.step;
    const confirming = store.confirmPlan();

    expect(store.mutating).toBe(true);

    try {
      store.goToStep(2);

      expect(store.step).toBe(stepBefore);

      await store.paint({ row: 1, col: 1 }, { row: 1, col: 1 }, { isSeat: true, score: -2 });

      expect(store.classState?.board.cells[0]?.score).toBe(1);
    } finally {
      release();
      commit.mockRestore();
    }

    await confirming;

    const [session] = await memory.adapter.listSessions("class-1");

    expect(session?.plan.assignments.map((item) => item.seatId)).toEqual(previewBoard);
    expect(session?.snapshot?.board.cells[0]?.score).toBe(1);
    expect(store.credential?.proofHash).toBe(session?.credential.proofHash);
  });

  it("旧版本历史没有布局快照时拒绝导出数据包", async () => {
    const state = makeState();

    await memory.adapter.saveClass(state);
    // 模拟旧版本归档：有历史但没有快照
    memory.sessions.set("legacy-session", {
      id: "legacy-session",
      classId: state.config.id,
      round: 1,
      createdAt: state.config.updatedAt,
      plan: {
        classId: state.config.id,
        round: 1,
        generatedAt: state.config.updatedAt,
        assignments: [],
        warnings: [],
      },
      credential: {
        payload: {
          version: 2,
          className: state.config.name,
          round: 1,
          timestampIso: state.config.updatedAt,
          luckUpperLimit: 4,
          luckLowerLimit: -4,
          seats: [],
          assignments: [],
        },
        proofHash: "0".repeat(64),
        shortCode: "000000000000",
        authorityTimeIso: state.config.updatedAt,
        authority: "local",
        signature: null,
      },
      snapshot: null,
    });
    const store = useSeatStore();

    await store.initialize();

    expect(store.latestSession?.snapshot).toBeNull();
    expect(() => store.exportPackage()).toThrow("没有布局快照");
  });

  it("篡改过的数据包被拒绝，本地班级不受影响", async () => {
    await memory.adapter.saveClass(makeState());
    const store = useSeatStore();

    await store.initialize();
    store.runPreview();
    await store.confirmPlan();

    const exported = JSON.parse(store.exportPackage()) as SeatPackage;
    const firstSeat = exported.lastRound?.credential.payload.seats[0];

    // 改一个座位分值：凭证里的 hash 与载荷不再匹配
    if (firstSeat) firstSeat.score = firstSeat.score === 2 ? -2 : 2;

    await expect(store.importPackage(exported, "copy")).rejects.toThrow(/校验未通过|结构损坏/u);
    expect(memory.classes.size).toBe(1);
    expect(memory.sessions.size).toBe(1);
  });

  it("覆盖导入只改目标班级，并清空它的旧历史", async () => {
    await memory.adapter.saveClass(makeState("class-1", "原班级"));
    const store = useSeatStore();

    await store.initialize();
    store.runPreview();
    await store.confirmPlan();

    const exported = JSON.parse(store.exportPackage()) as SeatPackage;

    // 再塞一条伪造的旧历史：覆盖导入必须把它清掉，只留下数据包里的那一轮
    const [existing] = await memory.adapter.listSessions("class-1");

    if (existing) {
      await memory.adapter.saveSession({
        ...existing,
        id: "legacy-session",
        round: 99,
        plan: { ...existing.plan, round: 99 },
      });
    }

    const beforeOverwrite = await memory.adapter.listSessions("class-1");

    expect(beforeOverwrite).toHaveLength(2);

    await store.importPackage(exported, "overwrite", "class-1");

    expect(memory.classes.size).toBe(1);
    expect(memory.classes.get("class-1")!.config.name).toBe("原班级");

    const afterOverwrite = await memory.adapter.listSessions("class-1");

    expect(afterOverwrite).toHaveLength(1);
  });
});
