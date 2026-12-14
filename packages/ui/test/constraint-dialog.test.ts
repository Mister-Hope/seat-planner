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

async function setupClass(
  name: string,
  studentNo: string,
): Promise<ReturnType<typeof useSeatStore>> {
  const store = useSeatStore();

  await store.initialize();
  await store.importStudents(
    [{ studentNo, name, gender: "", note: "", cumulativeScore: 0 }],
    "replace",
    "studentNo",
  );

  return store;
}

function saveButton(): HTMLButtonElement {
  const button = [...document.querySelectorAll("button")].find((item) =>
    item.textContent?.includes("保存"),
  );

  expect(button).toBeDefined();

  return button!;
}

async function pickFixedSeat(seatId: string): Promise<void> {
  const select = document.querySelector<HTMLSelectElement>("select");

  expect(select).not.toBeNull();

  select!.value = seatId;
  select!.dispatchEvent(new Event("change"));
  await nextTick();
}

async function setNumberInput(index: number, value: string): Promise<void> {
  const inputs = [...document.querySelectorAll<HTMLInputElement>('input[type="number"]')];

  expect(inputs[index]).toBeDefined();

  inputs[index]!.value = value;
  inputs[index]!.dispatchEvent(new Event("input"));
  await nextTick();
}

/** 分值区间下拉：selects 依次是固定座位、分值低、分值高 */
async function pickScoreRange(scoreMin: string): Promise<void> {
  const selects = [...document.querySelectorAll<HTMLSelectElement>("select")];

  expect(selects[1]).toBeDefined();

  selects[1]!.value = scoreMin;
  selects[1]!.dispatchEvent(new Event("change"));
  await nextTick();
}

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

    const wrapper = mount(ConstraintDialog, { props: { open: true }, attachTo: document.body });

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

    wrapper.unmount();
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

    const wrapper = mount(ConstraintDialog, { props: { open: true }, attachTo: document.body });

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

    wrapper.unmount();
  });

  it("固定座位已被别人锁定时给出提示，不保存", async () => {
    const store = useSeatStore();
    await store.initialize();
    await store.importStudents(
      [
        { studentNo: "1001", name: "张三", gender: "男", note: "", cumulativeScore: 0 },
        { studentNo: "1002", name: "李四", gender: "女", note: "", cumulativeScore: 0 },
      ],
      "replace",
      "studentNo",
    );
    const [zhang, li] = store.activeStudents;

    expect(zhang).toBeDefined();
    expect(li).toBeDefined();

    await store.saveConstraint({
      studentId: zhang!.id,
      reason: "视力矫正",
      mode: "fixed",
      fixedSeatId: "r1c1",
      rowMin: null,
      rowMax: null,
      colMin: null,
      colMax: null,
      scoreMin: null,
      scoreMax: null,
      ignoreScoreInCum: false,
    });

    const wrapper = mount(ConstraintDialog, { props: { open: true }, attachTo: document.body });

    await nextTick();
    await chooseStudent("李四");
    await pickFixedSeat("r1c1");
    saveButton().click();
    await nextTick();

    expect(document.body.textContent).toContain("这个座位已被「张三」锁定为固定座位");
    expect(store.classState?.constraints).toHaveLength(1);

    wrapper.unmount();
  });

  it("搜索框支持方向键 + 回车选择学生", async () => {
    const store = useSeatStore();
    await store.initialize();
    await store.importStudents(
      [
        { studentNo: "2001", name: "王一", gender: "男", note: "", cumulativeScore: 0 },
        { studentNo: "2002", name: "王二", gender: "女", note: "", cumulativeScore: 0 },
      ],
      "replace",
      "studentNo",
    );

    const wrapper = mount(ConstraintDialog, { props: { open: true }, attachTo: document.body });

    await nextTick();

    const trigger = [...document.querySelectorAll("button")].find((item) =>
      item.textContent?.includes("选择学生"),
    );

    expect(trigger).toBeDefined();

    trigger!.click();
    await flushPromises();
    await nextTick();

    const search = document.querySelector<HTMLInputElement>('input[role="combobox"]');

    expect(search).not.toBeNull();

    search!.value = "王";
    search!.dispatchEvent(new Event("input"));
    await nextTick();

    const options = [...document.querySelectorAll('[role="option"]')];

    expect(options).toHaveLength(2);
    // 搜索后默认高亮第一项
    expect(options[0]?.getAttribute("aria-selected")).toBe("true");

    search!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await nextTick();

    expect(options[1]?.getAttribute("aria-selected")).toBe("true");

    search!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await nextTick();

    expect(document.body.textContent).toContain("王二（2002）");

    wrapper.unmount();
  });

  it("固定座位与行区间冲突时直接提示，不保存", async () => {
    const store = await setupClass("王五", "1003");
    const wrapper = mount(ConstraintDialog, {
      props: { open: true },
      attachTo: document.body,
    });

    await nextTick();
    await chooseStudent("王五");
    await pickFixedSeat("r1c1");
    await setNumberInput(0, "3");

    saveButton().click();
    await nextTick();

    expect(document.body.textContent).toContain("固定座位与行/列/分值区间冲突");
    expect(store.classState?.constraints).toHaveLength(0);

    wrapper.unmount();
  });

  it("固定座位与列区间冲突时直接提示，不保存", async () => {
    const store = await setupClass("赵六", "1004");
    const wrapper = mount(ConstraintDialog, {
      props: { open: true },
      attachTo: document.body,
    });

    await nextTick();
    await chooseStudent("赵六");
    await pickFixedSeat("r1c1");
    // 2:列起 3:列止
    await setNumberInput(2, "2");

    saveButton().click();
    await nextTick();

    expect(document.body.textContent).toContain("固定座位与行/列/分值区间冲突");
    expect(store.classState?.constraints).toHaveLength(0);

    wrapper.unmount();
  });

  it("固定座位与分值区间冲突时直接提示，不保存", async () => {
    const store = await setupClass("钱七", "1005");

    // r1c1 默认 0 分，要求 +1 分以上就没有候选座位
    const wrapper = mount(ConstraintDialog, {
      props: { open: true },
      attachTo: document.body,
    });

    await nextTick();
    await chooseStudent("钱七");
    await pickFixedSeat("r1c1");
    await pickScoreRange("1");

    saveButton().click();
    await nextTick();

    expect(document.body.textContent).toContain("固定座位与行/列/分值区间冲突");
    expect(store.classState?.constraints).toHaveLength(0);

    wrapper.unmount();
  });

  it("固定座位已被改成过道时提示重新选择", async () => {
    const store = await setupClass("孙八", "1006");

    // 先把 r1c1 改成过道，再让对话框选它（模拟老师在别的标签页改了棋盘）
    const state = store.classState!;
    const cell = state.board.cells.find((item) => item.row === 1 && item.col === 1);

    cell!.isSeat = false;

    const wrapper = mount(ConstraintDialog, { props: { open: true }, attachTo: document.body });

    await nextTick();
    await chooseStudent("孙八");
    await pickFixedSeat("r1c2");
    // 选完后把选中的格子也改成过道，模拟保存前棋盘被改
    const fixed = state.board.cells.find((item) => item.row === 1 && item.col === 2);

    fixed!.isSeat = false;

    saveButton().click();
    await nextTick();

    expect(document.body.textContent).toContain("固定座位已不可用");
    expect(store.classState?.constraints).toHaveLength(0);

    wrapper.unmount();
  });
});
