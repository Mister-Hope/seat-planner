import { defineHopeConfig } from "oxc-config-hope/oxlint";
import type { OxlintConfig } from "oxc-config-hope/oxlint";

const oxlintConfig: OxlintConfig = defineHopeConfig(
  {
    ignore: [
      "**/dist/**",
      "**/coverage/**",
      "**/node_modules/**",
      "**/web-dist/**",
      "**/release/**",
    ],
    options: {
      // 类型检查交给 `pnpm typecheck`（core 用 tsc，ui 用 vue-tsc）。
      // oxlint 的 typeCheck 走原生 TS 编译器，认不出 `.vue` 导入，会在 ui 包里报一堆假阳性。
      typeCheck: false,
      // 本仓**不允许** warning 存量：warning 与 error 一样阻断门禁。
      // 确有正当理由的「规模类」提示按文件单独豁免并写清理由，不要用总量上限掩盖新增警告。
      denyWarnings: false,
      maxWarnings: 0,
    },
    rules: {
      complexity: "off",
      "max-depth": ["warn", 5],
      // 求解器里不少函数就是参数多、语句长，拆开反而更难读
      "max-params": ["warn", 6],
      "max-statements": "off",
      "max-lines-per-function": "off",
      "no-plusplus": "off",
      "require-unicode-regexp": "off",

      // —— 本项目的既定风格与预设的冲突，逐条说明理由 ——
      // 预设会强制把 catch 参数改名为 err，曾制造出 `catch (err) { const err = err }` 的 TDZ 错误
      "unicorn/catch-error-name": "off",
      // core 刻意用函数声明（提升 + V8 内联友好），不用箭头函数
      "func-style": "off",
      // 求解器热循环里大量 i/j/s/a/b 这类短名
      "id-length": "off",
      // 开了 noUncheckedIndexedAccess，取值后必须断言；`!` 是这里最清晰的写法
      "typescript/no-non-null-assertion": "off",
      "typescript/explicit-function-return-type": "off",
      // 只给公开 API 写 jsdoc，不要求每个函数都补 @param/@returns
      "jsdoc/require-param": "off",
      "jsdoc/require-returns": "off",
      // 单行 guard 是热路径里的常规写法
      curly: "off",
      // undefined 在本项目里是有意使用的（例如「不限分值」）
      "no-undefined": "off",
      // 求解器用位运算做快速折半与判奇偶
      "no-bitwise": "off",
      "no-use-before-define": "off",
      "no-shadow": "off",
      // 对原始值用 toBe 是刻意的
      "vitest/prefer-strict-equal": "off",
      "vitest/no-conditional-in-test": "off",
      "unicorn/prefer-single-call": "off",
      // scripts 与 electron 测试本来就要用 node 子模块
      "import/no-nodejs-modules": "off",
      // SheetJS（vendor 的 xlsx）官方用法就是命名空间导入
      "import/no-namespace": "off",
      // Vue composable 的返回对象是一堆 ref + 方法，写全类型又长又容易和实现漂移
      "typescript/explicit-module-boundary-types": "off",
      // typeCheck 关掉时这条会误判：泛型 K 是联合键写入所必需的
      "typescript/no-unnecessary-type-parameters": "off",
    },
  },
  {
    // 算法内核是密集的数值循环，性能优先：关掉一批「写起来更优雅但更慢」的风格规则
    files: ["packages/core/src/**"],
    rules: {
      "prefer-destructuring": "off",
      "prefer-object-spread": "off",
      "prefer-spread": "off",
      "typescript/prefer-for-of": "off",
      "unicorn/prefer-array-flat": "off",
      "unicorn/prefer-code-point": "off",
      "unicorn/prefer-spread": "off",
    },
  },
  {
    // 脚本与构建配置：允许直接 process.exit / console
    files: ["scripts/**/*.ts", "*.config.ts", "workers/**/*.ts"],
    rules: {
      "no-console": "off",
      "unicorn/no-process-exit": "off",
    },
  },
  {
    files: ["**/test/**/*.ts"],
    plugins: ["eslint", "vitest"],
    rules: {
      "vitest/max-expects": ["warn", { max: 24 }],
      "vitest/no-hooks": "off",
      "class-methods-use-this": "off",
    },
  },
  {
    // Vue 单文件组件会把模板里用到的每个子组件都算成一次 import，15 个的上限对页面型组件太紧
    files: ["packages/ui/src/**"],
    rules: {
      "import/max-dependencies": ["warn", { max: 40 }],
    },
  },
  {
    // 四步流程的状态机集中在一个 Pinia store 里（名单/棋盘/规则/排座/凭证互相牵连），
    // 拆成多个 store 会引入跨 store 的循环依赖；行数上限对这类聚合文件不适用
    files: ["packages/ui/src/stores/seat.ts"],
    rules: {
      "max-lines": "off",
    },
  },
  {
    // `packages/ui/src/components/ui/**` 是 shadcn-vue 生成的上游结构：
    // 组件 .vue 从同目录 index.ts 取 variants，天然形成 import 环；
    // 其余几条也都是生成代码的固定写法。只关掉这几条风格规则，error 级规则照常生效。
    files: ["packages/ui/src/components/ui/**"],
    rules: {
      "import/no-cycle": "off",
      "unicorn/no-negated-condition": "off",
      "no-negated-condition": "off",
      "typescript/array-type": "off",
      "no-implicit-coercion": "off",
      "no-else-return": "off",
    },
  },
  {
    // oxlint 认不出 `.vue` 的导出，main.ts 里的 App 在 oxlint 眼里是 error type；
    // ui 的类型检查交给 vue-tsc
    files: ["packages/ui/src/main.ts"],
    rules: {
      "typescript/no-unsafe-argument": "off",
    },
  },
  {
    // electron 主进程是纯 JS（.mjs），类型门禁靠 `tsc --checkJs`；
    // 对这类文件 JSDoc 的 `@type` 是唯一的注解手段，不是冗余
    files: ["packages/electron/**/*.mjs"],
    rules: {
      "jsdoc/check-tag-names": "off",
      // 桌面包的方法注释只标类型不写散文描述，否则 sql.js 的行结构要重复解释一遍
      "jsdoc/require-param-description": "off",
      "jsdoc/require-returns-description": "off",
    },
  },
);

export default oxlintConfig;
