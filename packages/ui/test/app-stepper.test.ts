import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ClassSummary, SessionRecord } from "@/adapters/types";
import type { ClassState } from "@seat/core";
import { flushPromises, mount } from "@vue/test-utils";

// 这里只想断言步骤条文本；vi.mock(import(...)) 在 TS 下类型不匹配
// oxlint-disable-next-line vitest/prefer-import-in-mock
vi.mock("vue-sonner", async () => {
  const { vi } = await import("vitest");

  return {
    Toaster: { render: () => null },
    toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
  };
});

/* oxlint-disable typescript/require-await -- 内存适配器同步实现，只需返回 Promise */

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
      listClasses: async (): Promise<ClassSummary[]> =>
        [...classes.values()].map((state) => ({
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
        [...sessions.values()].filter((item) => item.classId === classId),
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

const { default: App } = await import("@/App.vue");
const { useSeatStore } = await import("@/stores/seat");

describe("步骤条导航", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    memory.classes.clear();
    memory.sessions.clear();
    localStorage.clear();
    document.body.innerHTML = "";
  });

  it("步骤指示器只显示数字，不出现「Step」字样", async () => {
    const store = useSeatStore();

    // App 挂载时自己会 initialize，这里先建好默认班级
    await store.initialize();

    // 四个步骤视图与本用例无关，桩掉以免加载 Excel 导出等重依赖
    const wrapper = mount(App, {
      attachTo: document.body,
      global: {
        stubs: {
          StepRosterView: true,
          StepBoardView: true,
          StepRulesView: true,
          StepSeatView: true,
        },
      },
    });

    await flushPromises();

    const stepButtons = [...document.querySelectorAll<HTMLButtonElement>("button")].filter(
      (button) => button.textContent?.includes("学生名单"),
    );

    expect(stepButtons).toHaveLength(1);

    // 指示器是触发按钮的第一个子元素；默认内容「Step 1」在 28px 圆（size-7）里会折成两行
    expect(stepButtons[0]!.firstElementChild?.textContent?.trim()).toBe("1");
    expect(stepButtons[0]!.textContent).not.toContain("Step");

    wrapper.unmount();
  });
});
