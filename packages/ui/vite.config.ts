import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";

const resolvePath = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  // Electron 用自定义 app:// scheme 加载，相对 base 让资源路径同时适配 Web 与桌面端
  base: "./",
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      "@": resolvePath("./src"),
      // 直接跑 core 的 TS 源码：改算法不用先 build，Vite 负责转译
      "@seat/core": resolvePath("../core/src/index.ts"),
    },
  },
  build: {
    outDir: "dist",
    target: "es2022",
    sourcemap: true,
  },
  // 时间戳签名校验用 ES module worker
  worker: { format: "es" },
});
