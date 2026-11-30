/**
 * Preload：只把持久化方法桥接给渲染进程，不暴露 ipcRenderer 本体。
 *
 * 渲染进程是普通网页环境（contextIsolation + sandbox + 无 nodeIntegration），它拿到的 `window.seatApi` 形状与浏览器端
 * StorageAdapter 一致，UI 侧 `createStorageAdapter()` 会自动选中这条路径。
 */
const { contextBridge, ipcRenderer } = require("electron");

const { IPC } = require("./ipc-channels.cjs");

contextBridge.exposeInMainWorld("seatApi", {
  listClasses: () => ipcRenderer.invoke(IPC.listClasses),
  loadClass: (id) => ipcRenderer.invoke(IPC.loadClass, id),
  saveClass: (state) => ipcRenderer.invoke(IPC.saveClass, state),
  deleteClass: (id) => ipcRenderer.invoke(IPC.deleteClass, id),
  listSessions: (classId) => ipcRenderer.invoke(IPC.listSessions, classId),
  saveSession: (session) => ipcRenderer.invoke(IPC.saveSession, session),
  deleteSession: (id) => ipcRenderer.invoke(IPC.deleteSession, id),
  replaceClass: (state, session) => ipcRenderer.invoke(IPC.replaceClass, state, session),
});
