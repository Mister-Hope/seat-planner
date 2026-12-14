import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import CredentialCard from "@/components/business/CredentialCard.vue";
import { encodeCredentialString } from "@/lib/credential-string";
import type { SeatingCredential } from "@seat/core";
import { flushPromises, mount } from "@vue/test-utils";

// toast 自己会挂定时器，会干扰「兜底文本 60 秒定时器是否清掉」的计数
// oxlint-disable-next-line vitest/prefer-import-in-mock -- 只是屏蔽 toast 的副作用，不需要引用
vi.mock("vue-sonner", () => ({
  toast: {
    error: vi.fn<(message: string) => void>(),
    info: vi.fn<(message: string) => void>(),
    success: vi.fn<(message: string) => void>(),
  },
}));

const credential: SeatingCredential = {
  payload: {
    version: 2,
    className: "高一（3）班",
    round: 1,
    timestampIso: "2026-11-30T04:00:00.000Z",
    luckUpperLimit: 4,
    luckLowerLimit: -4,
    seats: [{ seatId: "r1c1", row: 1, col: 1, score: 0 }],
    assignments: [
      { studentNo: "1001", name: "张三", seatId: "r1c1", seatScore: 0, cumScoreBefore: 0 },
    ],
  },
  proofHash: "a".repeat(64),
  shortCode: "aaaaaaaaaaaa",
  authorityTimeIso: "2026-11-30T04:00:00.000Z",
  authority: "local",
  signature: null,
};

/** 模拟「历史抽屉」里的对话框焦点域 */
function mountInDialog(): { dialog: HTMLElement; wrapper: ReturnType<typeof mount> } {
  const dialog = document.createElement("div");

  dialog.setAttribute("role", "dialog");
  document.body.append(dialog);

  const wrapper = mount(CredentialCard, { props: { credential }, attachTo: dialog });

  return { dialog, wrapper };
}

function copyButton(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAll("button").find((item) => item.text().includes("复制凭证串"));
}

describe("凭证卡片复制兜底", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("剪贴板不可写时把可信文本选中在对话框内，并聚焦兜底文本", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });

    const { dialog, wrapper } = mountInDialog();
    const button = copyButton(wrapper);

    (button!.element as HTMLElement).focus();
    await button!.trigger("click");
    await flushPromises();

    const textarea = document.querySelector<HTMLTextAreaElement>("textarea");

    expect(textarea!.value).toBe(encodeCredentialString(credential));
    expect(textarea!.getAttribute("readonly")).not.toBeNull();
    expect(textarea!.parentElement).toBe(dialog);
    expect(document.activeElement).toBe(textarea);

    wrapper.unmount();
  });

  it("连续两次复制失败只保留最新的兜底文本", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });

    const { wrapper } = mountInDialog();
    const button = copyButton(wrapper);

    (button!.element as HTMLElement).focus();
    await button!.trigger("click");
    await flushPromises();
    await button!.trigger("click");
    await flushPromises();

    expect(document.querySelectorAll("textarea")).toHaveLength(1);

    wrapper.unmount();
  });

  it("组件卸载时移除兜底文本", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });

    const { wrapper } = mountInDialog();
    const button = copyButton(wrapper);

    (button!.element as HTMLElement).focus();
    await button!.trigger("click");
    await flushPromises();

    expect(document.querySelectorAll("textarea")).toHaveLength(1);

    wrapper.unmount();

    expect(document.querySelectorAll("textarea")).toHaveLength(0);
  });

  it("60 秒兜底只在文本仍保持聚焦时移除并恢复焦点", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });

    const { wrapper } = mountInDialog();
    const button = copyButton(wrapper);

    (button!.element as HTMLElement).focus();
    await button!.trigger("click");
    await flushPromises();

    const textarea = document.querySelector("textarea");
    const previous = document.activeElement;

    expect(textarea).not.toBeNull();
    expect(previous).toBe(textarea);

    await vi.advanceTimersByTimeAsync(60_000);

    expect(document.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(button!.element);

    wrapper.unmount();
  });

  it("60 秒兜底不会打断老师在其他输入框里的输入", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });

    const { wrapper } = mountInDialog();
    const button = copyButton(wrapper);

    (button!.element as HTMLElement).focus();
    await button!.trigger("click");
    await flushPromises();

    const other = document.createElement("input");

    document.body.append(other);
    other.focus();

    await vi.advanceTimersByTimeAsync(60_000);

    expect(document.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(other);

    wrapper.unmount();
  });

  it("老师按 ⌘C 后清理兜底文本并恢复焦点，60 秒定时器不再抢焦点", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });

    const { wrapper } = mountInDialog();
    const button = copyButton(wrapper);

    (button!.element as HTMLElement).focus();
    await button!.trigger("click");
    await flushPromises();

    const textarea = document.querySelector("textarea");
    // reka-ui 自己也会挂焦点定时器，只能盯着「我们清掉了自己的 60 秒兜底」这一个动作
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

    textarea!.dispatchEvent(new Event("copy"));
    await vi.advanceTimersByTimeAsync(0);

    expect(document.querySelector("textarea")).toBeNull();
    expect(document.activeElement).toBe(button!.element);
    expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);

    // copy 时已 clearTimeout，60 秒后不会再抢一次焦点
    document.body.append(Object.assign(document.createElement("input"), { id: "later" }));
    document.querySelector<HTMLInputElement>("#later")!.focus();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(document.activeElement).toBe(document.querySelector("#later"));

    wrapper.unmount();
  });

  it("复制成功时不创建兜底 textarea", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);

    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const { wrapper } = mountInDialog();

    await copyButton(wrapper)!.trigger("click");
    await vi.waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(encodeCredentialString(credential)),
    );

    expect(document.querySelector("textarea")).toBeNull();

    wrapper.unmount();
  });
});
