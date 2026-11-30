/**
 * Npm-check-updates 配置。
 *
 * 通过 `ncu` 直接使用本文件；内部工具链（oxc、vitest、tsdown）在自己的发布节奏上， 不参与 1 天冷却期，避免刚发布的修复被拖一天。
 */
export default {
  cooldown: (pkg) => {
    if (
      ["@mr-hope/", "@oxfmt/", "@oxlint/", "@oxlint-tsgolint/", "@vitest/"].some((prefix) =>
        pkg.startsWith(prefix),
      ) ||
      ["oxc-config-hope", "oxfmt", "oxlint", "oxlint-tsgolint", "tsdown", "vitest"].includes(pkg)
    )
      return 0;

    return 1;
  },
  workspaces: true,
  upgrade: true,
  timeout: 360000,
  target: (name) => {
    // Vue 工具链目前只支持到 TypeScript 6
    if (name === "typescript") return "minor";
    if (name === "@types/node") return "minor";

    return "latest";
  },
};
