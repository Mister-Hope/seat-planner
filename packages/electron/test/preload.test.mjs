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
import vm from "node:vm";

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

test("preload 在受限沙箱里真正注册 seatApi 且方法覆盖全部通道", () => {
  const exposed = new Map();
  const invoked = [];
  const context = {
    module: { exports: {} },
    require(specifier) {
      if (specifier !== "electron") throw new Error(`preload 不允许 require ${specifier}`);

      return {
        contextBridge: {
          exposeInMainWorld: (name, api) => {
            exposed.set(name, api);
          },
        },
        ipcRenderer: {
          invoke: (channel, ...args) => {
            invoked.push([channel, ...args]);

            return Promise.resolve(null);
          },
        },
      };
    },
  };

  vm.runInNewContext(preloadCode, context, { filename: "preload.cjs" });

  assert.deepEqual([...exposed.keys()], ["seatApi"]);

  const api = exposed.get("seatApi");

  assert.ok(api);
  assert.deepEqual(
    Object.keys(api).sort(),
    Object.keys(IPC).sort(),
    "seatApi 方法必须与通道一一对应",
  );

  for (const [method, channel] of Object.entries(IPC)) {
    invoked.length = 0;
    void api[method]("arg-1", "arg-2");
    assert.deepEqual(
      invoked.map(([name]) => name),
      [channel],
      `${method} 必须调用通道 ${channel}`,
    );
  }
});
