# 时间戳签章 Worker

可选组件。作用只有一个：把「这轮排座发生在什么时间」变成一个**应用无法伪造**的第三方时间戳。

- 应用只上传 64 位凭证哈希（`proofHash`），**不上传学生名单、座位或任何隐私数据**；
- Worker 用自己的权威 UTC 时间，对 `proofHash|authorityTimeIso` 做 Ed25519 签名；
- 公钥内置在 `@seat/core`，老师/教育局在浏览器离线验签，不需要再信任本 Worker。

不部署也能用：应用会自动降级为「本地时间签发」，凭证卡片上会明确标注降级状态。

## 请求格式

```
POST /sign
content-type: application/json

{ "proofHash": "64 位十六进制" }
```

响应：

```json
{
  "ok": true,
  "keyId": "seat-planner-demo-2026",
  "algorithm": "Ed25519",
  "proofHash": "…",
  "authorityTimeIso": "2026-03-02T09:30:00.000Z",
  "signature": "128 位十六进制"
}
```

另有 `GET /health` 返回当前公钥，便于核对部署是否用对了密钥。

## 本地联调

```bash
cp workers/timestamp-signer/.dev.vars.example workers/timestamp-signer/.dev.vars
pnpm --filter @seat/timestamp-signer dev   # 默认 http://127.0.0.1:8787
```

然后在应用「排座与凭证」页把 Worker 地址填成 `http://127.0.0.1:8787/sign`。
`.dev.vars.example` 里是**演示密钥**（与仓库内置公钥配对），仅供联调，不要用于生产。

## 生产部署

1. 生成自己的密钥对：

   ```bash
   node -e "import('@noble/ed25519').then(async ({etc,keygenAsync,getPublicKeyAsync})=>{const k=await keygenAsync();console.log('private',etc.bytesToHex(k.secretKey));console.log('public ',etc.bytesToHex(await getPublicKeyAsync(k.secretKey)))})"
   ```

2. 把公钥写进 `packages/core/src/crypto/keys.ts` 的 `TIMESTAMP_PUBLIC_KEY_HEX` / `TIMESTAMP_KEY_ID`；
3. 在 `workers/timestamp-signer/wrangler.jsonc` 里改 `name` 与 `TIMESTAMP_KEY_ID`；
4. 注入私钥并部署：

   ```bash
   pnpm --filter @seat/timestamp-signer exec wrangler secret put TIMESTAMP_PRIVATE_KEY
   pnpm --filter @seat/timestamp-signer deploy
   ```

5. 把部署后的 `/sign` 地址填进应用设置；`wrangler deploy` 输出的域名即可。

## 安全边界

- 私钥只存在于 Cloudflare secret，代码与仓库里没有生产私钥；
- 签名内容包含哈希，所以换了座位分、名字或时间，签名立刻对不上；
- 该 Worker 不记录请求内容（无持久化、无日志落盘），只返回签名结果。
