import { describe, expect, it } from "vitest";

import { decodeCredentialString, encodeCredentialString } from "@/lib/credential-string";

const credential = {
  payload: { version: 2, className: "高一（3）班", students: ["张三", "李四"] },
  proofHash: "a".repeat(64),
  shortCode: "aaaaaaaaaaaa",
};

describe("凭证串编解码", () => {
  it("编码后能还原同样的 JSON", () => {
    const encoded = encodeCredentialString(credential);

    expect(encoded).toMatch(/^[A-Za-z0-9+/=]+$/u);
    expect(JSON.parse(decodeCredentialString(encoded) ?? "")).toEqual(credential);
  });

  it("中文字符与长凭证不会丢失", () => {
    const long = { ...credential, note: "照".repeat(5000) };
    const encoded = encodeCredentialString(long);

    expect(JSON.parse(decodeCredentialString(encoded) ?? "")).toEqual(long);
  });

  it("超长输入直接判失败，不复制整段文本", () => {
    const huge = ` ${"A".repeat(200_000)}`;

    expect(decodeCredentialString(huge)).toBeNull();
  });

  it("普通 JSON 与非法 Base64 不会被误判为凭证串", () => {
    expect(decodeCredentialString('{"a":1}')).toBeNull();
    expect(decodeCredentialString("not-base64!!")).toBeNull();
    expect(decodeCredentialString("aGVsbG8=")).toBeNull();
  });
});
