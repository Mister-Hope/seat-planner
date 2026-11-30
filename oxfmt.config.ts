import { defineHopeConfig } from "oxc-config-hope/oxfmt";
import type { OxfmtConfig } from "oxc-config-hope/oxfmt";

const oxfmtConfig: OxfmtConfig = defineHopeConfig({
  ignorePatterns: ["packages/electron/web-dist/**", "packages/electron/release/**"],
  sortImports: {
    internalPattern: ["@seat", "@"],
  },
});

export default oxfmtConfig;
