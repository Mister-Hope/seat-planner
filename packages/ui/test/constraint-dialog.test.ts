import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";

import type { SessionRecord } from "@/adapters/types";
import type { ClassState } from "@seat/core";
import { flushPromises, mount } from "@vue/test-utils";

const memory = vi.hoisted(() => {
  const classes = new Map<string, ClassState>();
  const sessions = new Map<string, SessionRecord>();
  // store 写入的是 Vue 响应式 Proxy，structuredClone 会拒绝它，只能 JSON 往返
  // oxlint-disable-next-line unicorn/prefer-structured-clone
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

  return {
    classes,
    sessions,
    adapter: {
      listClasses: () =>
        Promise.resolve(
          [...classes.values()].map((state) => ({
            id: state.config.id,
            name: state.config.name,
            updatedAt: state.config.updatedAt,
          })),
        ),
      loadClass: (id: string) => Promise.resolve(classes.has(id) ? clone(classes.get(id)!) : null),
      saveClass: (state: ClassState) => {
        classes.set(state.config.id, clone(state));
        return Promise.resolve();
      },
      deleteClass: (id: string) => {
        classes.delete(id);
        for (const [sessionId, session] of sessions)
          if (session.classId === id) sessions.delete(sessionId);
        return Promise.resolve();
      },
      listSessions: (classId: string) =>
        Promise.resolve(
          [...sessions.values()]
            .filter((session) => session.classId === classId)
            .map((session) => clone(session)),
        ),
      saveSession: (session: SessionRecord) => {
        sessions.set(session.id, clone(session));
        return Promise.resolve();
      },
      deleteSession: (id: string) => {
        sessions.delete(id);
        return Promise.resolve();
      },
      replaceClass: (state: ClassState, session: SessionRecord | null) => {
        for (const [sessionId, item] of sessions)
          if (item.classId === state.config.id) sessions.delete(sessionId);
        classes.set(state.config.id, clone(state));
        if (session) sessions.set(session.id, clone(session));
        return Promise.resolve();
      },
      commitPlan: (state: ClassState, session: SessionRecord) => {
        classes.set(state.config.id, clone(state));
        sessions.set(session.id, clone(session));
        return Promise.resolve();
      },
      commitUndo: (state: ClassState, sessionId: string) => {
        sessions.delete(sessionId);
        classes.set(state.config.id, clone(state));
        return Promise.resolve();
      },
    },
  };
});

// oxlint-disable-next-line vitest/prefer-import-in-mock -- 内存适配器在 vi.hoisted 里构造，动态 import 拿不到它
vi.mock("@/adapters", () => ({ createStorageAdapter: () => memory.adapter }));

const { default: ConstraintDialog } = await import("@/components/business/ConstraintDialog.vue");
const { useSeatStore } = await import("@/stores/seat");

/** 学生选择器是搜索式 Popover：先点触发器，再点列表里的学生 */
async function chooseStudent(name: string): Promise<void> {
  const trigger = [...document.querySelectorAll("button")].find((item) =>
    item.textContent?.includes("选择学生"),
  );

  expect(trigger).toBeDefined();
  trigger!.click();
  await nextTick();
  await flushPromises();

  const option = [...document.querySelectorAll("button")].find((item) =>
    item.textContent?.includes(name),
  );

  expect(option).toBeDefined();
  option!.click();
  await nextTick();
}

describe("个性化限制对话框", () => {
  beforeEach(() => {
    memory.classes.clear();
    memory.sessions.clear();
    document.body.innerHTML = "";
    setActivePinia(createPinia());
  });

  it("新增模式下选中学生后不会被重置，保存成功", async () => {
    const store = useSeatStore();
    await store.initialize();
    await store.importStudents(
      [{ studentNo: "1001", name: "张三", gender: "男", note: "", cumulativeScore: 0 }],
      "replace",
      "studentNo",
    );
    const [student] = store.activeStudents;

    expect(student).toBeDefined();

    mount(ConstraintDialog, { props: { open: true }, attachTo: document.body });
    await nextTick();

    // Dialog 内容被 Teleport 到 body，只能从 document 里找
    await chooseStudent("张三");

    // 选中后不应被 watch 清空
    expect(document.body.textContent).toContain("张三（1001）");

    const reasonInput = document.querySelector<HTMLInputElement>("input[placeholder^='例如']");

    expect(reasonInput).not.toBeNull();
    reasonInput!.value = "视力矫正";
    reasonInput!.dispatchEvent(new Event("input"));
    await nextTick();

    const saveButton = [...document.querySelectorAll("button")].find((item) =>
      item.textContent?.includes("保存"),
    );

    expect(saveButton).toBeDefined();
    saveButton!.click();
    await vi.waitFor(() => expect(store.classState?.constraints.length).toBe(1));

    expect(store.classState?.constraints[0]).toMatchObject({
      studentId: student!.id,
      reason: "视力矫正",
    });
  });

  it("行/列区间输入数字后可以保存（number 输入不会让解析崩溃）", async () => {
    const store = useSeatStore();
    await store.initialize();
    await store.importStudents(
      [{ studentNo: "1002", name: "李四", gender: "女", note: "", cumulativeScore: 0 }],
      "replace",
      "studentNo",
    );
    const [student] = store.activeStudents;

    mount(ConstraintDialog, { props: { open: true }, attachTo: document.body });
    await nextTick();

    await chooseStudent("李四");

    const rowInputs = [...document.querySelectorAll<HTMLInputElement>('input[type="number"]')];

    // 0:行起 1:行止 2:列起 3:列止
    const [rowStart, rowEnd, colStart, colEnd] = rowInputs;

    for (const [input, value] of [
      [rowStart, "1"],
      [rowEnd, "2"],
      [colStart, "1"],
      [colEnd, "3"],
    ] as const) {
      input!.value = value;
      input!.dispatchEvent(new Event("input"));
    }

    await nextTick();

    const saveButton = [...document.querySelectorAll("button")].find((item) =>
      item.textContent?.includes("保存"),
    );

    saveButton!.click();
    await vi.waitFor(() => expect(store.classState?.constraints.length).toBe(1));

    expect(store.classState?.constraints[0]).toMatchObject({
      studentId: student!.id,
      rowMin: 1,
      rowMax: 2,
      colMin: 1,
      colMax: 3,
    });
  });

  it("固定座位落在行/列区间外时直接提示，不保存", async () => {
    const store = useSeatStore();
    await store.initialize();
    await store.importStudents(
      [{ studentNo: "1003", name: "王五", gender: "男", note: "", cumulativeScore: 0 }],
      "replace",
      "studentNo",
    );

    mount(ConstraintDialog, { props: { open: true }, attachTo: document.body });
    await nextTick();

    await chooseStudent("王五");

    // 只剩一个 select：固定座位
    const select = document.querySelector<HTMLSelectElement>("select");

    expect(select).not.toBeNull();
    select!.value = "r1c1";
    select!.dispatchEvent(new Event("change"));
    await nextTick();

    const rowInputs = [...document.querySelectorAll<HTMLInputElement>('input[type="number"]')];

    rowInputs[0]!.value = "3";
    rowInputs[0]!.dispatchEvent(new Event("input"));
    await nextTick();

    const saveButton = [...document.querySelectorAll("button")].find((item) =>
      item.textContent?.includes("保存"),
    );

    saveButton!.click();
    await nextTick();

    expect(document.body.textContent).toContain("固定座位不在所设的行/列区间内");
    expect(store.classState?.constraints).toHaveLength(0);
  });
});
