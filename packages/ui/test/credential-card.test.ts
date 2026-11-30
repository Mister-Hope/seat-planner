import { afterEach, describe, expect, it, vi } from "vitest";

import CredentialCard from "@/components/business/CredentialCard.vue";
import { encodeCredentialString } from "@/lib/credential-string";
import type { SeatingCredential } from "@seat/core";
import { mount } from "@vue/test-utils";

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

describe("凭证卡片复制兜底", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("剪贴板不可写时选中可信文本，并提示手动复制", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });

    const wrapper = mount(CredentialCard, { props: { credential }, attachTo: document.body });
    const shareButton = wrapper
      .findAll("button")
      .find((item) => item.text().includes("复制凭证串"));

    expect(shareButton).toBeDefined();
    await shareButton!.trigger("click");
    await vi.waitFor(() => expect(document.querySelector("textarea")).not.toBeNull());

    const textarea = document.querySelector<HTMLTextAreaElement>("textarea");

    expect(textarea!.value).toBe(encodeCredentialString(credential));
    expect(textarea!.getAttribute("readonly")).not.toBeNull();
    wrapper.unmount();
  });

  it("复制成功时不创建兜底 textarea", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);

    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const wrapper = mount(CredentialCard, { props: { credential }, attachTo: document.body });
    const shareButton = wrapper
      .findAll("button")
      .find((item) => item.text().includes("复制凭证串"));

    await shareButton!.trigger("click");
    await vi.waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(encodeCredentialString(credential)),
    );

    expect(document.querySelector("textarea")).toBeNull();
    wrapper.unmount();
  });
});
