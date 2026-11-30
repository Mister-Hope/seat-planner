import { cloneState } from "@/lib/clone";
import type { ClassState } from "@seat/core";

import type { ClassSummary, SeatDesktopBridge, SessionRecord, StorageAdapter } from "./types.js";

/** Electron 端：所有读写都走 preload 暴露的 SQLite IPC 桥 */
export class ElectronAdapter implements StorageAdapter {
  constructor(private readonly bridge: SeatDesktopBridge) {}

  async listClasses(): Promise<ClassSummary[]> {
    return this.bridge.listClasses();
  }

  async loadClass(id: string): Promise<ClassState | null> {
    return this.bridge.loadClass(id);
  }

  async saveClass(state: ClassState): Promise<void> {
    await this.bridge.saveClass(cloneState(state));
  }

  async deleteClass(id: string): Promise<void> {
    await this.bridge.deleteClass(id);
  }

  async listSessions(classId: string): Promise<SessionRecord[]> {
    return this.bridge.listSessions(classId);
  }

  async saveSession(session: SessionRecord): Promise<void> {
    await this.bridge.saveSession(cloneState(session));
  }

  async deleteSession(id: string): Promise<void> {
    await this.bridge.deleteSession(id);
  }

  async replaceClass(state: ClassState, session: SessionRecord | null): Promise<void> {
    await this.bridge.replaceClass(cloneState(state), session ? cloneState(session) : null);
  }

  async commitPlan(state: ClassState, session: SessionRecord): Promise<void> {
    await this.bridge.commitPlan(cloneState(state), cloneState(session));
  }

  async commitUndo(state: ClassState, sessionId: string): Promise<void> {
    await this.bridge.commitUndo(cloneState(state), sessionId);
  }
}
