/**
 * Preload 通道一致性测试。
 *
 * Sandbox 下 preload 不能 `require` 相对路径文件，所以通道名必须内联在 preload.cjs； 这个测试保证内联的那份与 ipc-channels.cjs
 * 不漂移，并守住「preload 不能再 require 本地文件」这条约束。
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { IPC } = require("../src/ipc-channels.cjs");
const preloadSource = await readFile(path.join(import.meta.dirname, "../src/preload.cjs"), "utf8");
const preloadCode = preloadSource
  .replaceAll(/\/\*[\s\S]*?\*\//gu, "")
  .replaceAll(/^\s*\/\/.*$/gmu, "");

test("preload 内联的通道名与 ipc-channels.cjs 完全一致", () => {
  for (const [name, channel] of Object.entries(IPC))
    assert.ok(preloadSource.includes(`"${channel}"`), `preload.cjs 缺少通道 ${name}（${channel}）`);
});

test("preload 不 require 任何相对路径文件", () => {
  assert.doesNotMatch(
    preloadCode,
    /require\(\s*["']\.\.?\//u,
    "sandbox 下 preload 不能 require 本地文件，请把依赖内联",
  );
});

test("preload 暴露的 seatApi 方法覆盖全部通道", () => {
  const exposed = [...preloadSource.matchAll(/^\s{2}(?<method>\w+):/gmu)].map(
    (match) => match.groups?.method ?? "",
  );

  assert.deepEqual(
    [...new Set(exposed)].sort(),
    Object.keys(IPC).sort(),
    "seatApi 的方法必须与通道一一对应",
  );
});
