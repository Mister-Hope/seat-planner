import type { ClassConfig, ClassState, SeatingCredential, SeatingPlan } from "@seat/core";

/** 一次已确认排座的完整快照：历史回看、撤销、重导出都靠它 */
export interface SessionRecord {
  id: string;
  classId: string;
  round: number;
  createdAt: string;
  plan: SeatingPlan;
  credential: SeatingCredential;
  /** 当轮开始时的班级配置，撤销时用于恢复阈值与轮次 */
  config: ClassConfig;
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
}

declare global {
  interface Window {
    seatApi?: SeatDesktopBridge;
  }
}
