# AGENTS.md

给在这个仓库里写代码的人（以及 Agent）的工程约定。面向访客的项目介绍见 [README.md](README.md)，原始产品需求/算法推导见 [DESIGN.md](DESIGN.md)。

## 1. 项目面貌

pnpm workspace，四个包：

| 路径                       | 包名                     | 职责                                                                                                                                                       |
| -------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core`            | `@seat/core`             | 纯 TS 内核：类型、棋盘、幸运度规则、约束预检、MCMF 排座、凭证规范化与验签、Excel 智能导入/打印模型、`.seatpkg` 打包。不依赖 DOM/Node，Web 与 Electron 共用 |
| `packages/ui`              | `@seat/ui`               | Vue 3 + shadcn-vue + Pinia：四步工作流、班级切换、棋盘、历史抽屉、凭证校验器；适配器 `indexeddb` / `electron` 屏蔽双端存储差异                             |
| `packages/electron`        | `@seat/electron`         | Electron 外壳：`app://bundle/` 协议 + CSP、CJS sandbox preload、IPC 参数与 senderFrame 校验、`db.mjs`（sql.js）四表与事务、electron-builder 配置           |
| `workers/timestamp-signer` | `@seat/timestamp-signer` | Cloudflare Worker：只接收哈希，返回权威 UTC + Ed25519 签名                                                                                                 |

## 2. 环境与依赖铁律

- Node ≥ 22.18（`engines.node` 的下限；提交钩子 `node scripts/verifyCommit.ts` 直接跑 TS，依赖 22.18+ 的类型擦除），pnpm 12（用仓库 `packageManager` 指定的版本；`corepack enable` 后自动生效）。
- **只用默认全局 store**：`pnpm install`，不加任何 `--store-dir` / `--virtual-store-dir`，不在仓库内生成 `.pnpm-store`，不改 `.npmrc`/`pnpm-workspace.yaml` 的 store 配置。安装后可用 `grep storeDir node_modules/.modules.yaml` 校验仍是全局路径。
- `pnpm-workspace.yaml` 把 `xlsx` 固定到 `vendor/xlsx-0.20.3.tgz`（SheetJS 官方 tarball 已不在 npm registry），升级时同步替换 tarball。
- `allowBuilds.electron: false`：日常 install 不下载 ~100 MB Electron 二进制。需要跑桌面端或打包时，在 `packages/electron` 下执行：

  ```bash
  node node_modules/electron/install.js
  ```

- 新增依赖前先确认必要性；这个项目尽量不引新库（拼音检索、二维码都因此没做或被移除）。

## 3. 常用命令

```bash
pnpm install          # 安装依赖（默认全局 store）
pnpm dev              # Web 开发服务器（packages/ui）
pnpm desktop:dev      # Electron 桌面端（需先装 Electron 二进制）
pnpm test             # vitest（core/ui/worker）+ 桌面持久层 node:test
pnpm typecheck        # 各包 vue-tsc / tsc
pnpm lint:check       # oxlint + oxfmt --check（CI 用这个）
pnpm lint             # 自动修复
pnpm verify           # lint:check + typecheck + test + build，提交前跑这个
pnpm build            # core（tsdown）+ ui（vite）+ electron（同步 web-dist）
pnpm desktop:build:mac / desktop:build:win   # 打安装包到 packages/electron/release/
```

CI 在 Node 22 与 26 上跑 `lint:check`、`typecheck`、`test`、`build`；提交前本地至少跑一遍 `pnpm verify`。

## 4. 关键不变量（改之前先读）

这些是踩过坑之后定下来的语义，改动会静默破坏凭证或历史数据：

1. **轮次**：`ClassState.config.currentRound` 是**已完成**的轮数。`generateSeatingPlan` 生成 `currentRound + 1` 轮；`confirmPlan` 才把 `currentRound` 设为 `plan.round`。预览态不写入历史、不动累计分。
2. **历史快照**：`SessionRecord.snapshot` 是确认时的完整 `ClassState`（**结算后**）。历史回看、重导出、撤销都必须用快照，不能用当前班级状态——否则老师改完棋盘，旧轮次凭证就对不上了。
3. **凭证载荷**：`CanonicalPayload.version = 2`，要求 `plan.generatedAt === timestampIso`；`version = 1` 的旧凭证允许 10 分钟容差。规范化字段顺序见 `packages/core/src/crypto/canonical.ts`，**不要随意加字段或改顺序**。
4. **固定座位**：已指定固定座位的学生，该座位必须从其他人的候选池中剔除；同一座位不能被两人锁定（对话框与 `precheck` 双重拦截）。
5. **学号是选填**：空学号、重复学号都是合法数据，不要拿 `studentNo` 当唯一键。凭证/棋盘匹配按座位（`seatId`）比对；增量导入（`mergeImportedStudents`）默认按学号匹配、也允许按姓名匹配，这是学生身份识别，不是凭证判重。
6. **确认/撤销是单事务**：走 `commitPlan` / `commitUndo`，期间 `mutating` 会冻结编辑与跳步；不要在页面层自己拼多次写入。
7. **preload 是 sandbox + CJS**：不能 `require` 相对文件、不能用 ESM 语法；渲染层依赖 `window.seatApi` 是否存在来选适配器，preload 加载失败会静默退回 IndexedDB，改动后务必实测桌面端确实写进了 sql.js。
8. **导入不可信**：`.seatpkg` 先过 `parseSeatPackage` 结构校验，再由 `verifySeatPackage` 交叉核对哈希、签名、棋盘、名单/累计分、时间与排座一致性（当前无文件大小上限）；凭证串走 `decodeCredentialString`（64 KB 上限）解析后再验签。导入与现有班级冲突时必须二次确认（覆盖「班级名」/ 作为新班级导入 / 取消），无冲突时直接作为新班级导入。
9. **Vue 响应式对象不能 `structuredClone`**：需要深拷贝时用 `cloneState`（JSON 序列化）。

## 5. 测试与验证

- 单测在 `packages/*/test/*.test.ts`（vitest，`node` 环境 + 少量 `jsdom` 组件测试）；Electron 持久层是 `packages/electron/test/*.test.mjs`（`node --test`）。
- 组件测试：`mount` + `attachTo`，对话框/弹出层内容 Teleport 到 body，需要 `document.querySelector` 查节点；用完 `wrapper.unmount()` 并清 `document.body`。
- 不要把 `enableAutoUnmount` 和手动清 body 混用（会报 `Cannot read properties of null (reading 'nextSibling')`）。
- 依赖 toast 的测试 mock `vue-sonner`，否则真实定时器会拖住卸载。
- 修 bug 的用例请做**变异验证**：删掉修复分支，测试必须失败，否则用例没抓到问题。
- 会话/事务/凭证这类高风险逻辑，先读代码再下结论，别凭报告类比。

## 6. 代码风格

- 规则全部来自 `oxc-config-hope`（`oxlint.config.ts` / `oxfmt.config.ts`），**不要引入 ESLint/Prettier**。
- 提交钩子（husky + nano-staged）会对暂存文件跑 `oxlint --fix` 与 `oxfmt`。
- Tailwind 4 语法：任意属性值写 `w-(--reka-popover-trigger-width)`，而不是 `w-[--var]`（后者不生成 `var()`）。
- 注释写「为什么」，尤其是算法取舍、凭证时间容差、降级路径这类容易改坏的地方。

## 7. 提交与审查

- 提交信息 `<type>(<scope>): subject`，subject ≤ 50 字符、动词开头、小写。`type` 用 `feat`/`fix`/`docs`/`style`/`refactor`/`perf`/`test`/`workflow`/`build`/`ci`/`chore`/`types`/`release`；回滚用 `revert: <type>(<scope>): <subject>` 的前缀形式（裸 `revert:` 会被钩子拒绝）。`scope` 必须是 `core`、`ui`、`electron`、`worker`、`deps`、`docs`、`release` 之一，跨包改动省略 scope。钩子会用 `@mr-hope/verify-commit-message` 校验。
- 分阶段提交，一次提交只做一件事，保证每个提交都能独立回滚。
- **所有涉及代码的改动都必须由独立子代理/审查者看过**再合入；初始化、纯文档类改动可以不审。审查结论以「可交付 / 0 阻塞」为准，报告里指出的问题要么修，要么在 PR 描述里说明为什么不修。

## 8. 发布

- 推 `v*` tag 触发 `.github/workflows/release.yml`：从 tag 解析版本号 → macOS arm64 出 dmg + zip、Windows x64 出 NSIS exe → 上传 artifact 并发到该 tag 的 Release。工作流也支持手动触发（只打包不发版）。
- 打 tag 前先 `pnpm verify`，并核对根 `package.json`、`packages/*/package.json` 的版本一致。
- 安装包未签名（`CSC_IDENTITY_AUTO_DISCOVERY=false`、mac `identity: null`），macOS 需右键打开，Windows 会有 SmartScreen 提示。
- CI 坑位备忘：macOS runner 用 `macos-15`（`macos-14` 在公共仓库会报 runner configuration 不支持）；根脚本里的 pnpm filter 用包名 `--filter "@seat/*"`，不要用带引号的文件 glob（Windows PowerShell 不剥引号）。

## 9. 已知边界

- 学生选择器只做姓名/学号子串匹配，没有拼音检索（会引入新依赖，未采用）。
- 凭证二维码方案已整体移除（容量与可扫性不达标），校验入口只保留 JSON / Base64 凭证串 / `.seatpkg`。
- Worker 里的密钥是**演示用**：生产环境必须重新生成密钥对、替换 `packages/core/src/crypto/keys.ts` 的公钥，并给 `/sign` 加访问控制。
- Web 端没有官方托管实例，需要自己 `pnpm build` 后部署静态站点。
