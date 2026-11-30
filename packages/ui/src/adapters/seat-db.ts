import { Dexie } from "dexie";
import type { Table } from "dexie";

import type { ClassState } from "@seat/core";

import type { SessionRecord } from "./types.js";

export interface ClassRecord extends ClassState {
  /** 冗余一份 config.id / config.name，便于按时间列出而不用反序列化整班 */
  id: string;
  name: string;
  updatedAt: string;
}

/** Dexie 数据库定义；表结构变更时在这里升 version */
export class SeatDatabase extends Dexie {
  classes!: Table<ClassRecord, string>;
  sessions!: Table<SessionRecord, string>;

  constructor() {
    super("seat-planner");
    this.version(1).stores({
      classes: "id, updatedAt",
      sessions: "id, classId, round",
    });
  }
}
