/**
 * Preload：只把持久化方法桥接给渲染进程，不暴露 ipcRenderer 本体。
 *
 * 渲染进程是普通网页环境（contextIsolation + sandbox + 无 nodeIntegration），它拿到的 `window.seatApi` 形状与浏览器端
 * StorageAdapter 一致，UI 侧 `createStorageAdapter()` 会自动选中这条路径。
 *
 * ⚠️ 这里必须把通道名内联：sandbox 下 preload 的 `require` 只能加载 electron 与内置 polyfill， 不能
 * `require("./ipc-channels.cjs")`（会抛 module not found，导致 window.seatApi 不存在、UI 静默退回 IndexedDB）。
 * `test/preload.test.mjs` 会核对这里的通道名与 ipc-channels.cjs 保持一致。
 */
const { contextBridge, ipcRenderer } = require("electron");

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

contextBridge.exposeInMainWorld("seatApi", {
  listClasses: () => ipcRenderer.invoke(IPC.listClasses),
  loadClass: (id) => ipcRenderer.invoke(IPC.loadClass, id),
  saveClass: (state) => ipcRenderer.invoke(IPC.saveClass, state),
  deleteClass: (id) => ipcRenderer.invoke(IPC.deleteClass, id),
  listSessions: (classId) => ipcRenderer.invoke(IPC.listSessions, classId),
  saveSession: (session) => ipcRenderer.invoke(IPC.saveSession, session),
  deleteSession: (id) => ipcRenderer.invoke(IPC.deleteSession, id),
  replaceClass: (state, session) => ipcRenderer.invoke(IPC.replaceClass, state, session),
  commitPlan: (state, session) => ipcRenderer.invoke(IPC.commitPlan, state, session),
  commitUndo: (state, sessionId) => ipcRenderer.invoke(IPC.commitUndo, state, sessionId),
});
