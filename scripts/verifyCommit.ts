import { verifyCommitMessage } from "@mr-hope/verify-commit-message";

await verifyCommitMessage({
  importMeta: import.meta,
  process,
  packages: ["packages/*"],
  // 除了 packages/ 下目录自动推导出的 scope，本仓还常用这些：
  // - deps/release 是依赖与发布提交
  // - electron/ui/worker 是私有包或非 packages/ 目录
  extraScopes: ["deps", "docs", "electron", "release", "ui", "worker"],
});
