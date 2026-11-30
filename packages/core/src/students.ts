import type { ImportedStudentRow } from "./excel/smartImport.js";
import type { Student } from "./types.js";

export interface CreateStudentInput {
  id?: string;
  studentNo?: string;
  name: string;
  gender?: string;
  note?: string;
  cumulativeScore?: number;
  isActive?: boolean;
}

export function createStudent(input: CreateStudentInput): Student {
  return {
    id: input.id ?? globalThis.crypto.randomUUID(),
    studentNo: input.studentNo ?? "",
    name: input.name,
    gender: input.gender ?? "",
    note: input.note ?? "",
    cumulativeScore: input.cumulativeScore ?? 0,
    isActive: input.isActive ?? true,
  };
}

export type MergeStrategy = "merge" | "replace";
export type MatchKey = "studentNo" | "name";

export interface MergeStudentsResult {
  students: Student[];
  added: number;
  updated: number;
  deactivated: number;
}

function identityKey(student: Pick<Student, "studentNo" | "name">, key: MatchKey): string {
  const value = key === "studentNo" ? student.studentNo : student.name;

  return value.trim();
}

/**
 * 导入名单时的两种策略：
 *
 * - `merge`（增量合并）：按学号（缺学号时按姓名）匹配，老生保留累计分、更新姓名/备注， 名单里没有的老生标记转出（`isActive=false`，历史仍保留），新面孔从 0 开始；
 * - `replace`（清空重置）：全部按表格重建，累计分以表格为准。
 *
 * 学号为空的行只能按姓名匹配，重名时有串号风险，UI 必须提示老师。
 */
export function mergeImportedStudents(
  existing: readonly Student[],
  imported: readonly ImportedStudentRow[],
  options: {
    strategy: MergeStrategy;
    matchKey?: MatchKey;
    idFactory?: () => string;
  },
): MergeStudentsResult {
  const idFactory = options.idFactory ?? (() => globalThis.crypto.randomUUID());
  const key = options.matchKey ?? "studentNo";
  const activeExisting = existing.filter((student) => student.isActive);
  const byKey = new Map<string, Student>();

  for (const student of activeExisting) {
    const identity = identityKey(student, key);

    if (identity.length > 0 && !byKey.has(identity)) byKey.set(identity, student);
  }

  let added = 0;
  let updated = 0;
  const matchedIds = new Set<string>();

  const students = imported.map((row) => {
    if (options.strategy === "replace") {
      return createStudent({ ...row, id: idFactory() });
    }

    const identity = identityKey(row, key);
    const previous = identity.length > 0 ? byKey.get(identity) : undefined;

    if (!previous) {
      added++;
      return createStudent({ ...row, id: idFactory() });
    }

    matchedIds.add(previous.id);
    updated++;

    return {
      ...previous,
      studentNo: previous.studentNo || row.studentNo,
      name: row.name,
      gender: row.gender || previous.gender,
      note: row.note || previous.note,
      isActive: true,
    };
  });

  if (options.strategy === "replace") {
    return { students, added: students.length, updated: 0, deactivated: 0 };
  }

  let deactivated = 0;

  for (const student of existing) {
    if (!student.isActive || matchedIds.has(student.id)) continue;

    students.push({ ...student, isActive: false });
    deactivated++;
  }

  return { students, added, updated, deactivated };
}
