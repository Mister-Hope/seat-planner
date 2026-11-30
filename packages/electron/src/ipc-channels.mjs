/** 主进程与 preload 共用的 IPC 通道名。 单独成文件是为了避免两边手写字符串拼错——通道名错了只会静默失败，很难查。 */
export const IPC = {
  listClasses: "seat:classes:list",
  loadClass: "seat:classes:load",
  saveClass: "seat:classes:save",
  deleteClass: "seat:classes:delete",
  listSessions: "seat:sessions:list",
  saveSession: "seat:sessions:save",
  deleteSession: "seat:sessions:delete",
};
