/**
 * 公平排座系统的数据契约。
 *
 * 这里只放「跨端共享」的结构与常量：Web（Dexie）、Electron（SQLite）、 签章 Worker、Excel 导入导出、凭证规范化全部以这些类型为准。 修改任何字段都要求同步升级
 * `SeatPackage.version`，否则旧数据包会被拒绝。
 */

/** 棋盘格分值：负数代表「冷板凳」，正数代表「好位置」 */
export const SEAT_SCORE_VALUES = [-2, -1, 0, 1, 2] as const;

export type SeatScore = (typeof SEAT_SCORE_VALUES)[number];

export function isSeatScore(value: unknown): value is SeatScore {
  return typeof value === "number" && (SEAT_SCORE_VALUES as readonly number[]).includes(value);
}

/** 教室最大规模：DESIGN.md 约定行、列各 1~20 */
export const MAX_BOARD_SIZE = 20;

export const DEFAULT_LUCK_UPPER_LIMIT = 4;
export const DEFAULT_LUCK_LOWER_LIMIT = -4;

export const DEFAULT_CLASS_NAME = "默认班级";

export type PodiumPosition = "top" | "bottom";

/** 棋盘上的一格。`isSeat=false` 表示过道/讲台区，不参与排座。 */
export interface SeatCell {
  row: number;
  col: number;
  isSeat: boolean;
  score: SeatScore;
}

export interface ClassroomBoard {
  rows: number;
  cols: number;
  podium: PodiumPosition;
  /** 长度必须等于 rows * cols，按行优先排列；由 `createBoard` / `resizeBoard` 保证 */
  cells: SeatCell[];
}

export interface Student {
  /** 内部 UUID，跨轮次唯一；不会被写进凭证（凭证里只有学号/姓名） */
  id: string;
  studentNo: string;
  name: string;
  gender: string;
  note: string;
  /** 持久累计幸运分：确认每轮结果后 += 座位分值 */
  cumulativeScore: number;
  /** 在班/转出：转出学生保留历史但不参与排座 */
  isActive: boolean;
}

/** 个性化限制。多个维度可组合（固定座位 + 行列区间 + 分值区间）， 但 `mode` 只用于 SQLite 列与 UI 分组，判定语义以各字段是否为空为准。 */
export interface StudentConstraint {
  studentId: string;
  reason: string;
  mode: "range" | "fixed";
  /** `mode=fixed` 时必填，指向棋盘格 id */
  fixedSeatId: string | null;
  /** 行列区间为闭区间；null 表示不限 */
  rowMin: number | null;
  rowMax: number | null;
  colMin: number | null;
  colMax: number | null;
  /** 期望的座位分值区间；null 表示不限。设置后本轮豁免幸运度上下限 */
  scoreMin: number | null;
  scoreMax: number | null;
  /** 本轮不累计幸运分（特殊照顾） */
  ignoreScoreInCum: boolean;
}

export interface ClassConfig {
  id: string;
  name: string;
  /** 达到该值（>=）本轮必须坐负分座 */
  luckUpperLimit: number;
  /** 低于或等于该值（<=）本轮必须坐正分座 */
  luckLowerLimit: number;
  rows: number;
  cols: number;
  podium: PodiumPosition;
  /** 开关打开时，所有有个性化限制的学生本轮不累计幸运分（对应「特殊照顾」） */
  constrainedStudentsSkipAccumulation: boolean;
  currentRound: number;
  createdAt: string;
  updatedAt: string;
}

/** 一个班级的完整可编辑状态：导出数据包、桌面端写入 SQLite 都以它为单位 */
export interface ClassState {
  config: ClassConfig;
  board: ClassroomBoard;
  students: Student[];
  constraints: StudentConstraint[];
}

export const LUCK_DIRECTIONS = ["FORCE_POSITIVE", "FORCE_NEGATIVE", "NONE"] as const;

export type LuckDirection = (typeof LUCK_DIRECTIONS)[number];

export interface Assignment {
  studentId: string;
  studentNo: string;
  name: string;
  seatId: string;
  seatScore: SeatScore;
  /** 本轮开始前的累计分，用于凭证与「本轮变化」展示 */
  cumulativeBefore: number;
}

export interface DegradationWarning {
  studentId: string;
  name: string;
  expected: LuckDirection;
  actualScore: SeatScore;
  cumulativeBefore: number;
  /** |累计分| 越大越优先保障；排序用 */
  severity: number;
  message: string;
}

export interface SeatingPlan {
  classId: string;
  /** 签发时的班级名：副本班级改名后，凭证仍按这里记录的原始名字校验 */
  className?: string;
  round: number;
  generatedAt: string;
  assignments: Assignment[];
  /** 资源不足时的降级说明；为空表示所有人都满足幸运度约束 */
  warnings: DegradationWarning[];
}

export type PrecheckErrorCode =
  | "INVALID_CONFIG"
  | "FIXED_SEAT_INVALID"
  | "FIXED_SEAT_DUPLICATED"
  | "NO_AVAILABLE_SEAT"
  | "INSUFFICIENT_SEATS";

export interface PrecheckError {
  code: PrecheckErrorCode;
  message: string;
  studentIds: string[];
}

/** 规范化凭证载荷：字段顺序、数组排序、数字格式全部固定，改任何一处都会改变 hash */
export interface CanonicalSeat {
  seatId: string;
  row: number;
  col: number;
  score: number;
}

export interface CanonicalAssignment {
  studentNo: string;
  name: string;
  seatId: string;
  seatScore: number;
  cumScoreBefore: number;
}

export interface CanonicalPayload {
  /** 1 = 旧格式（plan.generatedAt 与凭证时间允许相差一次签章往返）；2 = 确认时已对齐时间 */
  version: 1 | 2;
  className: string;
  round: number;
  timestampIso: string;
  luckUpperLimit: number;
  luckLowerLimit: number;
  seats: CanonicalSeat[];
  assignments: CanonicalAssignment[];
}

export type CredentialAuthority = "local" | "worker";

export interface SeatingCredential {
  payload: CanonicalPayload;
  /** SHA-256(canonicalPayload) 的 64 位小写 hex */
  proofHash: string;
  /** 12 位短校验码 = proofHash 前 12 位 */
  shortCode: string;
  /** Worker 返回的权威 UTC；本地签发时等于 payload.timestampIso */
  authorityTimeIso: string;
  authority: CredentialAuthority;
  /** Ed25519 签名（hex），仅 authority=worker 时存在 */
  signature: string | null;
  /** Worker 签章密钥标识：用于密钥轮换与「仍在用演示密钥」提示 */
  keyId?: string;
}

/** 导出/导入的接力数据包（.seatpkg / .json） */
export interface SeatPackage {
  format: "seat-package";
  version: 1;
  exportedAt: string;
  class: ClassState;
  /** 最近一轮结果与凭证；首次配置阶段可为空 */
  lastRound: {
    plan: SeatingPlan;
    credential: SeatingCredential;
  } | null;
}
