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

/**
 * 导入名单时的两种策略：
 *
 * - `merge`（增量合并）：先按主键（学号或姓名）匹配；主键为空或没匹配上时，再用另一个字段兜底（学号 ↔ 姓名），
 *   这样「老生有学号、这次表格没填」或「新生填了学号但老生记录里没有」都不会被当成两个人。
 *   老生保留累计分、更新姓名/备注，名单里没有的老生标记转出（`isActive=false`，历史仍保留），新面孔从 0 开始；
 * - `replace`（清空重置）：全部按表格重建，累计分以表格为准。
 *
 * 姓名兜底只在姓名在班里唯一时生效：重名时宁可新建，也不猜是哪一个学生。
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
  // 已转出的老生也要参与匹配：他们回流时得接上原来的累计分（活跃的优先认领）
  const activeExisting = [
    ...existing.filter((student) => student.isActive),
    ...existing.filter((student) => !student.isActive),
  ];
  const byStudentNo = new Map<string, Student>();
  const byName = new Map<string, Student | null>();
  const byNameQueue = new Map<string, Student[]>();

  for (const student of activeExisting) {
    const studentNo = student.studentNo.trim();
    const name = student.name.trim();

    if (studentNo.length > 0 && !byStudentNo.has(studentNo)) byStudentNo.set(studentNo, student);

    if (name.length > 0) {
      // null = 班里有同名同学，无法唯一定位
      byName.set(name, byName.has(name) ? null : student);

      const queue = byNameQueue.get(name) ?? [];

      queue.push(student);
      byNameQueue.set(name, queue);
    }
  }

  const matchedIds = new Set<string>();

  /**
   * 主键优先，另一个字段只在「本次主键字段为空」或「老生主键字段为空」时兜底：
   *
   * - 学号不同但同名的，是转学来的新同学，不能把老生的累计分并过去；
   * - 没填学号时按姓名认领，重名则按名单出现顺序依次匹配，尽量保留累计分。
   */
  function findPrevious(row: ImportedStudentRow): Student | undefined {
    const studentNo = row.studentNo.trim();
    const name = row.name.trim();

    function matchByName(): Student | undefined {
      if (name.length === 0) return undefined;

      const unique = byName.get(name);

      if (unique && !matchedIds.has(unique.id)) return unique;

      // 重名歧义：按出现顺序认领第一个还没被认领的同名学生
      const queue = byNameQueue.get(name) ?? [];

      return queue.find((student) => !matchedIds.has(student.id));
    }

    if (key === "studentNo") {
      if (studentNo.length > 0) {
        const byNumber = byStudentNo.get(studentNo);

        if (byNumber && !matchedIds.has(byNumber.id)) return byNumber;

        // 老生记录里没有学号、这次名单补上了：按姓名认领，算同一人
        const byNameWithBlankNumber = matchByName();

        if (byNameWithBlankNumber && byNameWithBlankNumber.studentNo.trim().length === 0)
          return byNameWithBlankNumber;

        return undefined;
      }

      return matchByName();
    }

    const byUniqueName = name.length > 0 ? byName.get(name) : undefined;

    if (byUniqueName && !matchedIds.has(byUniqueName.id)) return byUniqueName;

    if (name.length > 0) {
      const queueMatch = matchByName();

      if (queueMatch) return queueMatch;
    }

    if (studentNo.length > 0 && name.length === 0) {
      const byNumber = byStudentNo.get(studentNo);

      if (byNumber && !matchedIds.has(byNumber.id)) return byNumber;
    }

    return undefined;
  }

  let added = 0;
  let updated = 0;

  if (options.strategy === "replace") {
    const replaced = imported.map((row) => createStudent({ ...row, id: idFactory() }));

    return { students: replaced, added: replaced.length, updated: 0, deactivated: 0 };
  }

  const students: Student[] = Array.from({ length: imported.length });

  function resolveRow(row: ImportedStudentRow, index: number): void {
    const previous = findPrevious(row);

    if (!previous) {
      added++;
      students[index] = createStudent({ ...row, id: idFactory() });

      return;
    }

    matchedIds.add(previous.id);
    updated++;

    students[index] = {
      ...previous,
      studentNo: previous.studentNo || row.studentNo,
      name: row.name,
      gender: row.gender || previous.gender,
      note: row.note || previous.note,
      isActive: true,
    };
  }

  // 两阶段匹配：先认领所有「带学号」的行，再处理空学号的行。
  // 否则「空学号行先按姓名抢走了学号 002 的老生」，同号行只能新建，凭空造出重复学号。
  imported.forEach((row, index) => {
    if (row.studentNo.trim().length > 0) resolveRow(row, index);
  });
  imported.forEach((row, index) => {
    if (row.studentNo.trim().length === 0) resolveRow(row, index);
  });

  let deactivated = 0;

  for (const student of existing) {
    if (matchedIds.has(student.id)) continue;

    // 已转出的学生继续留在名单里（isActive=false），回流时才能接上原来的累计分
    students.push({ ...student, isActive: false });

    if (student.isActive) deactivated++;
  }

  return { students, added, updated, deactivated };
}
