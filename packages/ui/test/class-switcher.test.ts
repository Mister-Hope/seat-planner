import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ClassSummary, SessionRecord } from "@/adapters/types";
import type { ClassState } from "@seat/core";
import { flushPromises, mount } from "@vue/test-utils";

/* oxlint-disable typescript/require-await -- 内存适配器同步实现，只需返回 Promise */

/** 与其它组件测试一致：用内存适配器替换真实存储，只验证界面行为 */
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

const { default: ClassSwitcher } = await import("@/components/business/ClassSwitcher.vue");
const { useSeatStore } = await import("@/stores/seat");

describe("班级切换器", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    memory.classes.clear();
    memory.sessions.clear();
    localStorage.clear();
    document.body.innerHTML = "";
  });

  it("重命名后下拉框标签自动更新，不需要先点开", async () => {
    const store = useSeatStore();

    await store.initialize();

    const wrapper = mount(ClassSwitcher, { attachTo: document.body });

    await flushPromises();

    const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="切换班级"]');

    expect(trigger).not.toBeNull();
    expect(trigger!.textContent?.trim()).toBe("默认班级");

    await store.renameClass("高一 (3) 班");
    await flushPromises();

    // 关闭状态下也必须刷新：Reka 的 SelectValue 读的是选项挂载时缓存的文本
    expect(trigger!.textContent?.trim()).toBe("高一 (3) 班");

    wrapper.unmount();
  });
});
