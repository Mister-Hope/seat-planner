/**
 * 主进程 IPC 注册：把渲染进程的持久化请求转成 SQLite 读写。
 *
 * 安全约束：
 *
 * - 只注册固定通道，不接受渲染进程指定的 SQL（渲染进程永远拿不到数据库句柄）；
 * - 每个 handler 都只做一件事，参数由 preload 侧的类型约束保证形状。
 */
import { IPC } from "./ipc-channels.mjs";

/**
 * @param {import("electron").IpcMain} ipcMain
 * @param {Awaited<ReturnType<typeof import("./db.mjs").openClassDatabase>>} store
 */
export function registerSeatIpc(ipcMain, store) {
  ipcMain.handle(IPC.listClasses, () => store.listClasses());
  ipcMain.handle(IPC.loadClass, (_event, id) => store.loadClass(id));
  ipcMain.handle(IPC.saveClass, (_event, state) => store.saveClass(state));
  ipcMain.handle(IPC.deleteClass, (_event, id) => store.deleteClass(id));
  ipcMain.handle(IPC.listSessions, (_event, classId) => store.listSessions(classId));
  ipcMain.handle(IPC.saveSession, (_event, session) => store.saveSession(session));
  ipcMain.handle(IPC.deleteSession, (_event, id) => store.deleteSession(id));
}
