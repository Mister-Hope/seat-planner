import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
  dts: true,
  clean: true,
  // SheetJS 由使用方提供（UI 端由 Vite 打包、core 里只做解析逻辑），不重复打进 core 产物
  deps: { neverBundle: ["xlsx", "@noble/ed25519"] },
});
