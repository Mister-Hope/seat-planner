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
  const activeExisting = existing.filter((student) => student.isActive);
  const byStudentNo = new Map<string, Student>();
  const byName = new Map<string, Student | null>();

  for (const student of activeExisting) {
    const studentNo = student.studentNo.trim();
    const name = student.name.trim();

    if (studentNo.length > 0 && !byStudentNo.has(studentNo)) byStudentNo.set(studentNo, student);

    // null = 班里有同名同学，无法判断该匹配谁
    if (name.length > 0) byName.set(name, byName.has(name) ? null : student);
  }

  const matchedIds = new Set<string>();

  /** 主键优先、另一个字段兜底；已被前面的行认领过的老生不再重复匹配 */
  function findPrevious(row: ImportedStudentRow): Student | undefined {
    const studentNo = row.studentNo.trim();
    const name = row.name.trim();
    const primaryValue = key === "studentNo" ? studentNo : name;
    const primary = key === "studentNo" ? byStudentNo : byName;
    const secondaryValue = key === "studentNo" ? name : studentNo;
    const secondary = key === "studentNo" ? byName : byStudentNo;

    const candidates = [
      primaryValue.length > 0 ? primary.get(primaryValue) : undefined,
      secondaryValue.length > 0 ? secondary.get(secondaryValue) : undefined,
    ];

    for (const candidate of candidates)
      if (candidate && !matchedIds.has(candidate.id)) return candidate;

    return undefined;
  }

  let added = 0;
  let updated = 0;

  const students = imported.map((row) => {
    if (options.strategy === "replace") return createStudent({ ...row, id: idFactory() });

    const previous = findPrevious(row);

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
