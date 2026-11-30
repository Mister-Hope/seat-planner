import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SeatingCredential } from "@seat/core";
import { flushPromises, mount } from "@vue/test-utils";

const create = vi.fn<() => { modules: { size: number } }>(() => ({ modules: { size: 149 } }));
const toDataURL = vi.fn<() => Promise<string>>();

// oxlint-disable-next-line vitest/prefer-import-in-mock -- 需要拿到上面的 spy 引用，动态 import 拿不到
vi.mock("qrcode", () => ({ default: { create, toDataURL } }));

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

/** 压缩流要经过宏任务才推进，flushPromises 单独不够 */
async function settle(): Promise<void> {
  await flushPromises();
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 20);
  });
  await flushPromises();
}

describe("凭证二维码", () => {
  beforeEach(() => {
    create.mockReset();
    toDataURL.mockReset();
    create.mockReturnValue({ modules: { size: 149 } });
    toDataURL.mockResolvedValue("data:image/png;base64,AAAA");
  });

  it("按模块数放大到 3px/模块，并带 4 模块静区", async () => {
    const wrapper = mount(CredentialCard, {
      props: { credential: makeCredential() },
      attachTo: document.body,
    });

    await settle();

    const image = wrapper.find("img[alt='凭证校验二维码']");

    expect(image.exists()).toBe(true);
    expect(image.attributes("src")).toContain("data:image/png");
    expect(create).toHaveBeenCalledTimes(1);
    expect(toDataURL).toHaveBeenCalledWith(
      expect.stringMatching(/^seat-cred:v2:/u),
      expect.objectContaining({ errorCorrectionLevel: "M", margin: 4, width: (149 + 8) * 3 }),
    );
    wrapper.unmount();
  });

  it("二维码尺寸超过上限时提示改用凭证串，不生成图片", async () => {
    create.mockReturnValue({ modules: { size: 260 } });

    const wrapper = mount(CredentialCard, {
      props: { credential: makeCredential() },
      attachTo: document.body,
    });

    await settle();

    expect(wrapper.find("img[alt='凭证校验二维码']").exists()).toBe(false);
    expect(wrapper.text()).toContain("单幅二维码放不下");
    expect(toDataURL).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("切换到新凭证时，旧请求的结果不会覆盖新二维码", async () => {
    const pending: ((value: string) => void)[] = [];

    // 每次调用都要一个新的挂起 Promise，不能复用同一个 mockReturnValue
    // oxlint-disable-next-line vitest/prefer-mock-return-shorthand
    toDataURL.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          pending.push(resolve);
        }),
    );

    const wrapper = mount(CredentialCard, {
      props: { credential: makeCredential("第一班") },
      attachTo: document.body,
    });

    await vi.waitFor(() => expect(pending).toHaveLength(1));

    await wrapper.setProps({ credential: makeCredential("第二班") });
    await vi.waitFor(() => expect(pending).toHaveLength(2));

    // 新凭证先完成，旧凭证后完成：界面上必须保留新的二维码
    pending[1]?.("data:image/png;base64,NEW");
    await settle();
    pending[0]?.("data:image/png;base64,OLD");
    await settle();

    const image = wrapper.find("img[alt='凭证校验二维码']");

    expect(image.attributes("src")).toBe("data:image/png;base64,NEW");
    wrapper.unmount();
  });

  it("二维码生成失败时给出可见错误，而不是空白", async () => {
    toDataURL.mockRejectedValue(new Error("canvas unavailable"));

    const wrapper = mount(CredentialCard, {
      props: { credential: makeCredential() },
      attachTo: document.body,
    });

    await settle();

    expect(wrapper.find("img[alt='凭证校验二维码']").exists()).toBe(false);
    expect(wrapper.text()).toContain("canvas unavailable");
    wrapper.unmount();
  });
});
