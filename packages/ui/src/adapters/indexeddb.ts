import { cloneState } from "@/lib/clone";
import type { ClassState } from "@seat/core";

import { SeatDatabase } from "./seat-db.js";
import type { ClassRecord } from "./seat-db.js";
import type { ClassSummary, SessionRecord, StorageAdapter } from "./types.js";

/** 班级状态 → Dexie 记录：id/name/updatedAt 作为索引列单独冗余一份 */
function toClassRecord(state: ClassState): ClassRecord {
  return {
    ...state,
    id: state.config.id,
    name: state.config.name,
    updatedAt: state.config.updatedAt,
  };
}

/** 浏览器端的持久层：Dexie + IndexedDB，离线可用，刷新不丢 */
export class IndexedDbAdapter implements StorageAdapter {
  private readonly db = new SeatDatabase();

  async listClasses(): Promise<ClassSummary[]> {
    const records = await this.db.classes.orderBy("updatedAt").reverse().toArray();

    return records.map((record) => ({
      id: record.id,
      name: record.name,
      updatedAt: record.updatedAt,
    }));
  }

  async loadClass(id: string): Promise<ClassState | null> {
    const record = await this.db.classes.get(id);

    if (!record) return null;

    return {
      config: record.config,
      board: record.board,
      students: record.students,
      constraints: record.constraints,
    };
  }

  async saveClass(state: ClassState): Promise<void> {
    const plain = cloneState(state);

    await this.db.classes.put(toClassRecord(plain));
  }

  async deleteClass(id: string): Promise<void> {
    await this.db.transaction("rw", this.db.classes, this.db.sessions, async () => {
      await this.db.classes.delete(id);
      await this.db.sessions.where("classId").equals(id).delete();
    });
  }

  async listSessions(classId: string): Promise<SessionRecord[]> {
    const records = await this.db.sessions.where("classId").equals(classId).toArray();

    return records.sort((a, b) => b.round - a.round);
  }

  async saveSession(session: SessionRecord): Promise<void> {
    await this.db.sessions.put(cloneState(session));
  }

  async deleteSession(id: string): Promise<void> {
    await this.db.sessions.delete(id);
  }

  async commitPlan(state: ClassState, session: SessionRecord): Promise<void> {
    const plainState = cloneState(state);
    const plainSession = cloneState(session);

    await this.db.transaction("rw", this.db.classes, this.db.sessions, async () => {
      await this.db.classes.put(toClassRecord(plainState));
      await this.db.sessions.put(plainSession);
    });
  }

  async commitUndo(state: ClassState, sessionId: string): Promise<void> {
    const plainState = cloneState(state);

    await this.db.transaction("rw", this.db.classes, this.db.sessions, async () => {
      await this.db.sessions.delete(sessionId);
      await this.db.classes.put(toClassRecord(plainState));
    });
  }

  async replaceClass(state: ClassState, session: SessionRecord | null): Promise<void> {
    await this.db.transaction("rw", this.db.classes, this.db.sessions, async () => {
      await this.db.sessions.where("classId").equals(state.config.id).delete();
      await this.db.classes.put(toClassRecord(state));

      if (session) await this.db.sessions.put(session);
    });
  }
}
