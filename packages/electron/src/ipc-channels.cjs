/**
 * 主进程与 preload 共用的 IPC 通道名。
 *
 * 这里用 CommonJS：preload 必须能在 `sandbox: true` 的渲染进程里运行，而沙箱化的 preload 不支持 ESM import，所以通道表做成 .cjs
 * 让主进程（ESM，通过默认导入）和 preload 都能用。
 */
const IPC = {
  listClasses: "seat:classes:list",
  loadClass: "seat:classes:load",
  saveClass: "seat:classes:save",
  deleteClass: "seat:classes:delete",
  listSessions: "seat:sessions:list",
  saveSession: "seat:sessions:save",
  deleteSession: "seat:sessions:delete",
  replaceClass: "seat:classes:replace",
  commitPlan: "seat:plan:commit",
  commitUndo: "seat:plan:undo",
};

module.exports = { IPC };
