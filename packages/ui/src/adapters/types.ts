import type { ClassState, SeatingCredential, SeatingPlan } from "@seat/core";

/** 一次已确认排座的完整快照：历史回看、撤销、重导出都靠它 */
export interface SessionRecord {
  id: string;
  classId: string;
  round: number;
  createdAt: string;
  plan: SeatingPlan;
  credential: SeatingCredential;
  /** 本轮结算后的完整班级状态（配置、棋盘、名单、限制）。 历史重导出必须用它，不能用「当前」棋盘去渲染旧轮次—— 老师确认后改过座位分/尺寸时，旧轮次的 xlsx 会与凭证对不上。 */
  snapshot: ClassState | null;
}

/** 班级切换器只需要摘要；完整状态按需 loadClass */
export interface ClassSummary {
  id: string;
  name: string;
  updatedAt: string;
}

/** Web（IndexedDB）与 Electron（SQLite IPC）共用的持久层契约 */
export interface StorageAdapter {
  listClasses: () => Promise<ClassSummary[]>;
  loadClass: (id: string) => Promise<ClassState | null>;
  saveClass: (state: ClassState) => Promise<void>;
  deleteClass: (id: string) => Promise<void>;
  listSessions: (classId: string) => Promise<SessionRecord[]>;
  saveSession: (session: SessionRecord) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;
  /** 用数据包原子替换一个班级：整班数据 + 清空后的历史 + 可选的上一轮归档。 导入失败必须保持原数据不变（Dexie/SQLite 事务）。 */
  replaceClass: (state: ClassState, session: SessionRecord | null) => Promise<void>;
  /** 确认排座：班级结算状态与本轮历史必须一起落盘（单事务），避免半成品 */
  commitPlan: (state: ClassState, session: SessionRecord) => Promise<void>;
  /** 撤销最近一轮：删除历史与回滚累计分必须一起落盘（单事务） */
  commitUndo: (state: ClassState, sessionId: string) => Promise<void>;
}

/** Electron preload 暴露的桥接对象 */
export interface SeatDesktopBridge {
  listClasses: () => Promise<ClassSummary[]>;
  loadClass: (id: string) => Promise<ClassState | null>;
  saveClass: (state: ClassState) => Promise<void>;
  deleteClass: (id: string) => Promise<void>;
  listSessions: (classId: string) => Promise<SessionRecord[]>;
  saveSession: (session: SessionRecord) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;
  /** 用数据包原子替换一个班级：整班数据 + 清空后的历史 + 可选的上一轮归档。 导入失败必须保持原数据不变（Dexie/SQLite 事务）。 */
  replaceClass: (state: ClassState, session: SessionRecord | null) => Promise<void>;
  /** 确认排座：班级结算状态与本轮历史必须一起落盘（单事务），避免半成品 */
  commitPlan: (state: ClassState, session: SessionRecord) => Promise<void>;
  /** 撤销最近一轮：删除历史与回滚累计分必须一起落盘（单事务） */
  commitUndo: (state: ClassState, sessionId: string) => Promise<void>;
}

declare global {
  interface Window {
    seatApi?: SeatDesktopBridge;
  }
}
