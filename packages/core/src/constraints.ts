import { getSeat } from "./board.js";
import { DEFAULT_LUCK_LOWER_LIMIT, DEFAULT_LUCK_UPPER_LIMIT } from "./types.js";
import type {
  Assignment,
  ClassroomBoard,
  LuckDirection,
  SeatCell,
  SeatScore,
  Student,
  StudentConstraint,
} from "./types.js";

export interface LuckLimits {
  upperLimit: number;
  lowerLimit: number;
}

export function defaultLuckLimits(): LuckLimits {
  return { upperLimit: DEFAULT_LUCK_UPPER_LIMIT, lowerLimit: DEFAULT_LUCK_LOWER_LIMIT };
}

/**
 * 幸运度方向：
 *
 * - 累计分 >= 上限 → 本轮必须坐负分座
 * - 累计分 <= 下限 → 本轮必须坐正分座
 * - 0 分不算任一方向
 */
export function getLuckDirection(cumulativeScore: number, limits: LuckLimits): LuckDirection {
  if (cumulativeScore >= limits.upperLimit) return "FORCE_NEGATIVE";
  if (cumulativeScore <= limits.lowerLimit) return "FORCE_POSITIVE";

  return "NONE";
}

export function hasConstraint(
  constraint: StudentConstraint | undefined,
): constraint is StudentConstraint {
  return constraint !== undefined;
}

/** 核心豁免规则：只要设置了「分值区间」或「固定座位」，本轮完全跳过幸运度上下限检查； 仅设置行/列区间（含只写备注）的学生仍受幸运度约束。 */
export function isLuckExempt(constraint: StudentConstraint | undefined): boolean {
  if (!constraint) return false;

  return (
    constraint.fixedSeatId != null || constraint.scoreMin != null || constraint.scoreMax != null
  );
}

export function luckDirectionForStudent(
  student: Pick<Student, "cumulativeScore">,
  constraint: StudentConstraint | undefined,
  limits: LuckLimits,
): LuckDirection {
  if (isLuckExempt(constraint)) return "NONE";

  return getLuckDirection(student.cumulativeScore, limits);
}

/** 学生本轮可用的硬约束候选座位（已包含固定座位/行列/分值区间的交集） */
export function candidateSeatsForConstraint(
  constraint: StudentConstraint | undefined,
  board: ClassroomBoard,
): SeatCell[] {
  if (!constraint) return board.cells.filter((cell) => cell.isSeat);

  if (constraint.fixedSeatId != null) {
    const fixed = getSeat(board, constraint.fixedSeatId);

    // 固定座位必须真实存在且是可用座位；行列/分值区间再与它取交集
    return fixed && matchesRanges(constraint, fixed) ? [fixed] : [];
  }

  return board.cells.filter((cell) => cell.isSeat && matchesRanges(constraint, cell));
}

function matchesRanges(constraint: StudentConstraint, seat: SeatCell): boolean {
  if (constraint.rowMin != null && seat.row < constraint.rowMin) return false;
  if (constraint.rowMax != null && seat.row > constraint.rowMax) return false;
  if (constraint.colMin != null && seat.col < constraint.colMin) return false;
  if (constraint.colMax != null && seat.col > constraint.colMax) return false;
  if (constraint.scoreMin != null && seat.score < constraint.scoreMin) return false;
  if (constraint.scoreMax != null && seat.score > constraint.scoreMax) return false;

  return true;
}

/** 限制条件的可读描述，用于规则列表与冲突报错 */
export function describeConstraint(constraint: StudentConstraint, board: ClassroomBoard): string {
  const parts: string[] = [];

  if (constraint.fixedSeatId) {
    const parsed = getSeat(board, constraint.fixedSeatId);

    parts.push(
      parsed ? `固定 ${parsed.row} 排 ${parsed.col} 列` : `固定座位 ${constraint.fixedSeatId}`,
    );
  }

  if (constraint.rowMin != null || constraint.rowMax != null) {
    parts.push(`行 ${constraint.rowMin ?? 1}~${constraint.rowMax ?? board.rows}`);
  }

  if (constraint.colMin != null || constraint.colMax != null) {
    parts.push(`列 ${constraint.colMin ?? 1}~${constraint.colMax ?? board.cols}`);
  }

  if (constraint.scoreMin != null || constraint.scoreMax != null) {
    parts.push(`分值 ${constraint.scoreMin ?? -2}~${constraint.scoreMax ?? 2}`);
  }

  return parts.join(" · ");
}

/** 检查分值区间方向是否与幸运度要求冲突（UI 提示用，不阻断排座） */
export function conflictsWithLuckDirection(
  constraint: StudentConstraint,
  direction: LuckDirection,
): boolean {
  if (direction === "NONE") return false;

  const min = constraint.scoreMin ?? -2;
  const max = constraint.scoreMax ?? 2;

  if (direction === "FORCE_NEGATIVE") {
    // 区间里一个负分座都没有（例如 [0, 2]）
    return min >= 0;
  }

  // FORCE_POSITIVE：区间里一个正分座都没有（例如 [-2, 0]）
  return max <= 0;
}

/**
 * 确认采纳本轮结果：把座位分值累加到学生累计分上。 不修改入参，返回新数组；`constrainedStudentsSkipAccumulation` 打开时，
 * 有个性化限制的学生本轮不累计（特殊照顾）。
 */
export function applyRoundToStudents(
  students: readonly Student[],
  assignments: readonly Assignment[],
  constraints: readonly StudentConstraint[],
  options: { constrainedStudentsSkipAccumulation?: boolean } = {},
): Student[] {
  const scoreByStudent = new Map<string, SeatScore>();
  const constrained = new Set(constraints.map((constraint) => constraint.studentId));
  const ignored = new Set(
    constraints
      .filter((constraint) => constraint.ignoreScoreInCum)
      .map((constraint) => constraint.studentId),
  );

  for (const assignment of assignments)
    scoreByStudent.set(assignment.studentId, assignment.seatScore);

  return students.map((student) => {
    const delta = scoreByStudent.get(student.id);

    if (delta === undefined) return student;

    const skip =
      ignored.has(student.id) ||
      (options.constrainedStudentsSkipAccumulation === true && constrained.has(student.id));

    return skip ? student : { ...student, cumulativeScore: student.cumulativeScore + delta };
  });
}

/** 汇总「本轮谁会触发幸运度规则」，Step 3 预览与 Step 4 结果页共用 */
export function buildLuckPreview(
  students: readonly Student[],
  constraints: readonly StudentConstraint[],
  limits: LuckLimits,
): { student: Student; direction: LuckDirection }[] {
  const map = new Map(constraints.map((constraint) => [constraint.studentId, constraint]));

  return students
    .filter((student) => student.isActive)
    .map((student) => ({
      student,
      direction: luckDirectionForStudent(student, map.get(student.id), limits),
    }))
    .filter((item) => item.direction !== "NONE");
}
