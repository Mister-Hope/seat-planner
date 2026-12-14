import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";

import VerifierDialog from "@/components/business/VerifierDialog.vue";
import { encodeCredentialString } from "@/lib/credential-string";
import type { ClassState, SeatingPlan } from "@seat/core";
import {
  buildCanonicalPayload,
  createDefaultClassState,
  createSeatPackage,
  issueLocalCredential,
} from "@seat/core";
import { flushPromises, mount } from "@vue/test-utils";

// 这里只想断言 toast 被调用；vi.mock(import(...)) 在 TS 下类型不匹配
// oxlint-disable-next-line vitest/prefer-import-in-mock
vi.mock("vue-sonner", async () => {
  const { vi } = await import("vitest");

  return { toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } };
});

const { toast } = await import("vue-sonner");

const TIMESTAMP = "2026-01-01T02:00:00.000Z";

function makeState(): ClassState {
  const state = createDefaultClassState({
    id: "class-1",
    name: "高一（1）班",
    rows: 2,
    cols: 2,
    now: new Date(TIMESTAMP),
  });

  state.students = [
    {
      id: "student-1",
      studentNo: "001",
      name: "张三",
      gender: "男",
      note: "",
      cumulativeScore: 0,
      isActive: true,
    },
    {
      id: "student-2",
      studentNo: "002",
      name: "李四",
      gender: "女",
      note: "",
      cumulativeScore: 0,
      isActive: true,
    },
  ];

  return state;
}

async function makeFixture() {
  const state = makeState();
  const plan: SeatingPlan = {
    classId: state.config.id,
    className: state.config.name,
    round: 1,
    generatedAt: TIMESTAMP,
    assignments: [
      {
        studentId: "student-1",
        studentNo: "001",
        name: "张三",
        seatId: "r1c1",
        seatScore: 0,
        cumulativeBefore: 0,
      },
      {
        studentId: "student-2",
        studentNo: "002",
        name: "李四",
        seatId: "r1c2",
        seatScore: 0,
        cumulativeBefore: 0,
      },
    ],
    warnings: [],
  };
  const payload = buildCanonicalPayload({
    plan,
    config: state.config,
    board: state.board,
    timestampIso: TIMESTAMP,
  });
  const credential = await issueLocalCredential(payload);

  return { state, plan, credential };
}

async function mountDialog() {
  const wrapper = mount(VerifierDialog, { props: { open: true }, attachTo: document.body });

  await flushPromises();

  return wrapper;
}

function setTextarea(value: string): void {
  const textarea = document.querySelector<HTMLTextAreaElement>("textarea");

  expect(textarea).not.toBeNull();

  textarea!.value = value;
  textarea!.dispatchEvent(new Event("input"));
}

async function clickVerify(): Promise<void> {
  const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) =>
    item.textContent?.includes("开始校验"),
  );

  button?.click();
  await flushPromises();
}

function unmountAll(wrapper: { unmount: () => void }): void {
  wrapper.unmount();
  document.body.innerHTML = "";
}

describe("凭证真伪校验对话框", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    setActivePinia(createPinia());
    vi.mocked(toast.error).mockClear();
  });

  it("粘贴凭证 JSON 可以校验通过并显示检查项", async () => {
    const wrapper = await mountDialog();
    const { credential } = await makeFixture();

    setTextarea(JSON.stringify(credential));
    await clickVerify();
    await vi.waitFor(() => expect(document.body.textContent).toContain("校验通过"));

    expect(document.body.textContent).toContain("项检查");
    expect(toast.error).not.toHaveBeenCalled();

    unmountAll(wrapper);
  });

  it("粘贴 Base64 凭证串可以校验通过（老师最常用的复制形式）", async () => {
    const wrapper = await mountDialog();
    const { credential } = await makeFixture();

    setTextarea(encodeCredentialString(credential));
    await clickVerify();
    await vi.waitFor(() => expect(document.body.textContent).toContain("校验通过"));
    unmountAll(wrapper);
  });

  it("粘贴 .seatpkg 内容会走数据包校验并还原棋盘", async () => {
    const wrapper = await mountDialog();
    const { state, plan, credential } = await makeFixture();
    const seatPackage = createSeatPackage(state, { plan, credential });

    setTextarea(JSON.stringify(seatPackage));
    await clickVerify();
    await vi.waitFor(() => expect(document.body.textContent).toContain("校验通过"));

    // 数据包路径会还原棋盘并展示学生
    expect(document.body.textContent).toContain("张三");

    unmountAll(wrapper);
  });

  it("内容不是凭证时给出可读提示，不显示校验结果", async () => {
    const wrapper = await mountDialog();

    setTextarea("{ 这不是 JSON");
    await clickVerify();

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.any(String)));

    expect(document.body.textContent).not.toContain("校验通过");

    unmountAll(wrapper);
  });
});
