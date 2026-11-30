import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SeatingCredential } from "@seat/core";
import { flushPromises, mount } from "@vue/test-utils";

const toDataURL = vi.fn<() => Promise<string>>(() => Promise.resolve("data:image/png;base64,AAAA"));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- 需要拿到上面的 spy 引用，动态 import 拿不到
vi.mock("qrcode", () => ({ default: { toDataURL } }));

const { default: CredentialCard } = await import("@/components/business/CredentialCard.vue");

function makeCredential(className = "默认班级"): SeatingCredential {
  return {
    payload: {
      version: 2,
      className,
      round: 1,
      timestampIso: "2026-11-30T05:00:00.000Z",
      luckUpperLimit: 4,
      luckLowerLimit: -4,
      seats: [
        { seatId: "r1c1", row: 1, col: 1, score: 1 },
        { seatId: "r1c2", row: 1, col: 2, score: -1 },
      ],
      assignments: [
        {
          studentNo: "1001",
          name: "张三",
          seatId: "r1c1",
          seatScore: 1,
          cumScoreBefore: 0,
        },
      ],
    },
    proofHash: "a".repeat(64),
    shortCode: "aaaaaaaaaaaa",
    authorityTimeIso: "2026-11-30T05:00:00.000Z",
    authority: "local",
    signature: null,
  };
}

describe("凭证二维码", () => {
  beforeEach(() => {
    toDataURL.mockClear();
  });

  it("凭证串放得下时生成二维码图片", async () => {
    const wrapper = mount(CredentialCard, {
      props: { credential: makeCredential() },
      attachTo: document.body,
    });

    await flushPromises();

    const image = wrapper.find("img[alt='凭证校验二维码']");

    expect(image.exists()).toBe(true);
    expect(image.attributes("src")).toContain("data:image/png");
    expect(toDataURL).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it("名单太大超过二维码容量时提示改用凭证串，不生成图片", async () => {
    const wrapper = mount(CredentialCard, {
      props: { credential: makeCredential("超长班级名".repeat(400)) },
      attachTo: document.body,
    });

    await flushPromises();

    expect(wrapper.find("img[alt='凭证校验二维码']").exists()).toBe(false);
    expect(wrapper.text()).toContain("二维码容量不足");
    expect(toDataURL).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});
