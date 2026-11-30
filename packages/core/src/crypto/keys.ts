/**
 * 内置的签章公钥。
 *
 * 公钥是**公开信息**，可以随仓库分发；私钥只存在于 Cloudflare Worker 的 Secret 中， 绝不进入代码库。
 *
 * 这个 demo 密钥对只用于本地联调（对应 `workers/timestamp-signer/.dev.vars.example`）。 正式部署时请用
 * `workers/timestamp-signer/README.md` 里的命令重新生成密钥对， 并把这里的值替换为新公钥。
 */
export const TIMESTAMP_PUBLIC_KEY_HEX =
  "2fe12ac86c4c7930d70bb4c354f8aec5b33353451b2d5273652b99aad1ad88d4";

/** 内置公钥的标识，写入凭证便于将来轮换（当前未使用） */
export const TIMESTAMP_PUBLIC_KEY_ID = "seat-planner-demo-2026";
