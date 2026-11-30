/**
 * 本地开发：同步网页产物 → 用工作区里的 electron 二进制启动桌面外壳。
 *
 * 需要 `node_modules/electron` 里有真实二进制（pnpm 默认不放行 electron 的 postinstall）。 缺二进制时给出补装提示，而不是让 `electron
 * .` 报一句看不懂的错。
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const APP_DIR = path.resolve(import.meta.dirname, "..");
const ELECTRON_BIN = path.join(
  APP_DIR,
  "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",
);
const log = (message) => process.stdout.write(`${message}\n`);

log("[dev] 同步网页产物 …");
const prepared = spawnSync(process.execPath, ["scripts/prepare-web.mjs"], {
  cwd: APP_DIR,
  stdio: "inherit",
});

if (prepared.status !== 0) {
  process.exitCode = prepared.status ?? 1;
} else if (process.platform === "darwin" && !existsSync(ELECTRON_BIN)) {
  log(
    [
      "[dev] 本地没有 Electron 二进制（pnpm 未放行 electron 的安装脚本）。三选一：",
      "  1) 直接跑打包产物：pnpm --filter @seat/electron build:mac --dir",
      "  2) 补装二进制：node node_modules/electron/install.js（在 packages/electron 下）",
      "  3) 临时放行：pnpm approve-builds（勾 electron）后重新 install",
    ].join("\n"),
  );
  process.exitCode = 1;
} else {
  // 某些开发壳会带 ELECTRON_RUN_AS_NODE=1：Electron 会退化成普通 Node，界面起不来
  const devEnv = { ...process.env };
  delete devEnv.ELECTRON_RUN_AS_NODE;

  const electron = spawnSync("pnpm", ["exec", "electron", "."], {
    cwd: APP_DIR,
    stdio: "inherit",
    env: devEnv,
  });

  process.exitCode = electron.status ?? 1;
}
