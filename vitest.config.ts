import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

import vue from "@vitejs/plugin-vue";

const resolvePath = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

/** 让测试直接跑 src，不必先构建 */
const coreAlias = {
  "@seat/core": resolvePath("./packages/core/src/index.ts"),
};

/**
 * Web 源码里用 `@/lib/...` 指代 `packages/ui/src`，这个别名必须和 `packages/ui/vite.config.ts`
 * 保持一致，否则从仓库根跑测试会解析失败。
 */
const uiAlias = {
  ...coreAlias,
  "@": resolvePath("./packages/ui/src"),
};

export default defineConfig({
  test: {
    projects: [
      {
        // 算法、Excel、凭证、签章 Worker：纯 Node，零 DOM
        resolve: { alias: coreAlias },
        test: {
          name: "node",
          include: ["packages/core/test/**/*.test.ts", "workers/*/test/**/*.test.ts"],
          environment: "node",
          testTimeout: 30_000,
        },
      },
      {
        // 网页：需要 DOM 与 Vue 单文件组件编译
        plugins: [vue()],
        resolve: { alias: uiAlias },
        test: {
          name: "ui",
          include: ["packages/ui/test/**/*.test.ts"],
          environment: "jsdom",
        },
      },
    ],
  },
});
