/**
 * 主进程 IPC 注册：把渲染进程的持久化请求转成 SQLite 读写。
 *
 * 安全约束：
 *
 * - 只注册固定通道，不接受渲染进程指定的 SQL；渲染进程永远拿不到数据库句柄；
 * - 每个请求都要校验发送方是自家 `app://bundle/` 页面（防止未来出现 XSS 后被任意页面调用）；
 * - 参数做最小形状校验，避免畸形数据把 SQLite 写坏。
 */
import channels from "./ipc-channels.cjs";

const { IPC } = channels;

const TRUSTED_ORIGIN = "app://bundle/";
const MAX_ID_LENGTH = 200;

/** @param {unknown} value - @param {string} label */
function assertId(value, label) {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_ID_LENGTH)
    throw new TypeError(`${label} 必须是长度 1~${MAX_ID_LENGTH} 的字符串`);
}

/** @param {unknown} value - @param {string} label */
function assertClassState(value, label) {
  const state = /** @type {any} */ (value);

  if (!state || typeof state !== "object") throw new TypeError(`${label} 必须是对象`);
  if (!state.config || typeof state.config !== "object")
    throw new TypeError(`${label}.config 缺失`);
  assertId(state.config.id, `${label}.config.id`);
  if (!state.board || !Array.isArray(state.board.cells))
    throw new TypeError(`${label}.board.cells 缺失`);
  if (!Array.isArray(state.students)) throw new TypeError(`${label}.students 必须是数组`);
  if (!Array.isArray(state.constraints)) throw new TypeError(`${label}.constraints 必须是数组`);
}

/** @param {unknown} session */
function assertSession(session) {
  const value = /** @type {any} */ (session);

  if (!value || typeof value !== "object") throw new TypeError("session 必须是对象");
  assertId(value.id, "session.id");
  assertId(value.classId, "session.classId");
  if (!value.plan || !value.credential || !value.snapshot)
    throw new TypeError("session 缺少 plan/credential/snapshot");
}

/**
 * 会话必须属于正在写入的班级：否则一个渲染层 bug 就能把 A 班历史挂到 B 班。
 *
 * @param {unknown} session
 * @param {any} state
 */
function assertSessionForState(session, state) {
  assertSession(session);

  const value = /** @type {any} */ (session);

  if (value.classId !== state.config.id)
    throw new TypeError(
      `session.classId（${value.classId}）与 state.config.id（${state.config.id}）不一致`,
    );
}

/** @param {import("electron").IpcMainInvokeEvent} event */
function assertTrustedSender(event) {
  const url = event.senderFrame?.url ?? "";

  if (!url.startsWith(TRUSTED_ORIGIN))
    throw new Error(`拒绝来自非受信页面的 IPC 请求：${url || "(无 senderFrame)"}`);
}

/**
 * @param {import("electron").IpcMain} ipcMain
 * @param {Awaited<ReturnType<typeof import("./db.mjs").openClassDatabase>>} store
 */
export function registerSeatIpc(ipcMain, store) {
  /**
   * @param {string} channel
   * @param {(event: import("electron").IpcMainInvokeEvent, ...args: any[]) => unknown} handler
   */
  function handle(channel, handler) {
    ipcMain.handle(channel, async (event, ...args) => {
      assertTrustedSender(event);

      return handler(event, ...args);
    });
  }

  handle(IPC.listClasses, () => store.listClasses());

  handle(IPC.loadClass, (_event, id) => {
    assertId(id, "classId");

    return store.loadClass(id);
  });

  handle(IPC.saveClass, (_event, state) => {
    assertClassState(state, "state");

    return store.saveClass(state);
  });

  handle(IPC.deleteClass, (_event, id) => {
    assertId(id, "classId");

    return store.deleteClass(id);
  });

  handle(IPC.listSessions, (_event, classId) => {
    assertId(classId, "classId");

    return store.listSessions(classId);
  });

  handle(IPC.saveSession, (_event, session) => {
    assertSession(session);

    return store.saveSession(session);
  });

  handle(IPC.deleteSession, (_event, id) => {
    assertId(id, "id");

    return store.deleteSession(id);
  });

  handle(IPC.replaceClass, (_event, state, session) => {
    assertClassState(state, "state");
    if (session != null) assertSessionForState(session, state);

    return store.replaceClass(state, session);
  });

  handle(IPC.commitPlan, (_event, state, session) => {
    assertClassState(state, "state");
    assertSessionForState(session, state);

    return store.commitPlan(state, session);
  });

  handle(IPC.commitUndo, (_event, state, sessionId) => {
    assertClassState(state, "state");
    assertId(sessionId, "sessionId");

    return store.commitUndo(state, sessionId);
  });
}
