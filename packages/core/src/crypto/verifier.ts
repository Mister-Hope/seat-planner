import { etc, verifyAsync } from "@noble/ed25519";

import type {
  CanonicalPayload,
  ClassState,
  SeatPackage,
  SeatingCredential,
  SeatingPlan,
} from "../types.js";
import { computeProofHash, shortCodeFromHash, stableStringify } from "./canonical.js";
import { buildSignatureMessage } from "./credential.js";
import { TIMESTAMP_PUBLIC_KEY_HEX, TIMESTAMP_PUBLIC_KEY_ID } from "./keys.js";

/** 权威时间与载荷排座时间允许的最大偏差：足够覆盖本机时钟偏差，又不容许「旧座位表重新签章」 */
const AUTHORITY_TIME_TOLERANCE_MS = 10 * 60 * 1000;

export interface VerificationCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface VerificationResult {
  ok: boolean;
  checks: VerificationCheck[];
  /** 通过 hash 完整性校验后返回，供 UI 还原棋盘 */
  payload: CanonicalPayload | null;
}

export interface VerifyOptions {
  publicKeyHex?: string;
}

const HEX_64 = /^[0-9a-f]{64}$/;
const HEX_SIGNATURE = /^[0-9a-f]{128}$/;

function check(id: string, label: string, passed: boolean, detail: string): VerificationCheck {
  return { id, label, passed, detail };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null;
}

function isSeatPayload(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.seatId === "string" &&
    typeof value.row === "number" &&
    typeof value.col === "number" &&
    typeof value.score === "number"
  );
}

function isAssignmentPayload(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.studentNo === "string" &&
    typeof value.name === "string" &&
    typeof value.seatId === "string" &&
    typeof value.seatScore === "number" &&
    typeof value.cumScoreBefore === "number"
  );
}

function isoText(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/**
 * 载荷自洽：座位不重复、每条分配都指向本班座位、分值一致。
 *
 * 注意：学号是选填字段（DESIGN.md 允许不填），所以**不能拿 studentNo 当学生唯一键**—— 空学号或重复学号是合法数据，判重只看座位。空名单（0
 * 名在班学生）同样允许签发与校验。
 */
function checkPayloadIntegrity(payload: CanonicalPayload): VerificationCheck[] {
  const checks: VerificationCheck[] = [];
  const seatIds = new Set<string>();
  const seatCoordinates = new Set<string>();
  let duplicateSeat = false;

  for (const seat of payload.seats) {
    if (seatIds.has(seat.seatId)) duplicateSeat = true;

    const coordinate = `${seat.row},${seat.col}`;

    if (seatCoordinates.has(coordinate)) duplicateSeat = true;

    seatIds.add(seat.seatId);
    seatCoordinates.add(coordinate);
  }

  const assignedSeats = new Set<string>();
  let badSeat = false;

  for (const assignment of payload.assignments) {
    const seat = payload.seats.find((item) => item.seatId === assignment.seatId);

    if (!seat || seat.seatId !== `r${seat.row}c${seat.col}` || seat.score !== assignment.seatScore)
      badSeat = true;
    if (assignedSeats.has(assignment.seatId)) badSeat = true;

    assignedSeats.add(assignment.seatId);
  }

  checks.push(
    check(
      "payload-structure",
      "凭证结构",
      (payload.version === 1 || payload.version === 2) &&
        Number.isInteger(payload.round) &&
        payload.round >= 1 &&
        isoText(payload.timestampIso) &&
        payload.assignments.length <= payload.seats.length &&
        !duplicateSeat &&
        !badSeat,
      payload.assignments.length === 0
        ? "版本/轮次/时间/座位一致性（本轮无在班学生）"
        : "版本/轮次/时间/座位唯一性/分值与座位一致性",
    ),
  );

  return checks;
}

/**
 * 校验一张凭证（不依赖数据包）：
 *
 * 1. Hash 可重算且一致——任何字段（含排座时间差 1 秒）被改动都会失败；
 * 2. 短校验码与 hash 前缀一致；
 * 3. Worker 签章时验 Ed25519 签名；本地签发时如实标注 authority=local。
 */
export async function verifyCredential(
  credential: SeatingCredential,
  options: VerifyOptions = {},
): Promise<VerificationResult> {
  // 校验器面向「用户拖进来的任意文件」，任何形状都不能抛 TypeError
  if (
    !isRecord(credential) ||
    !isRecord(credential.payload) ||
    !Array.isArray(credential.payload.seats) ||
    !Array.isArray(credential.payload.assignments) ||
    !credential.payload.seats.every((seat) => isSeatPayload(seat)) ||
    !credential.payload.assignments.every((assignment) => isAssignmentPayload(assignment)) ||
    (credential.authority !== "local" && credential.authority !== "worker")
  )
    return {
      ok: false,
      checks: [
        check(
          "payload-structure",
          "凭证结构",
          false,
          "凭证格式非法：payload.seats / payload.assignments 字段缺失或元素损坏，或签发方式未知",
        ),
      ],
      payload: null,
    };

  // 上面的形状检查保证了这里可以安全读取
  const checks: VerificationCheck[] = [];
  const hashLooksValid =
    typeof credential.proofHash === "string" && HEX_64.test(credential.proofHash);
  let computedHash: string | null = null;

  try {
    computedHash = await computeProofHash(credential.payload);
  } catch {
    computedHash = null;
  }

  checks.push(
    check(
      "hash-match",
      "凭证完整性（SHA-256）",
      hashLooksValid && computedHash === credential.proofHash,
      computedHash === credential.proofHash
        ? `hash=${credential.proofHash.slice(0, 16)}…`
        : "重算的 SHA-256 与凭证记录不一致：数据已被改动，或凭证格式损坏",
    ),
  );

  checks.push(
    check(
      "short-code",
      "短校验码",
      typeof credential.shortCode === "string" &&
        credential.shortCode === shortCodeFromHash(credential.proofHash),
      `应为 ${shortCodeFromHash(credential.proofHash)}`,
    ),
  );

  checks.push(...checkPayloadIntegrity(credential.payload));

  const timeValid = isoText(credential.authorityTimeIso);
  const localTimeConsistent =
    credential.authority !== "local" ||
    (credential.signature == null &&
      credential.authorityTimeIso === credential.payload.timestampIso);

  // Worker 签的只是「hash + 权威时间」，所以必须把权威时间钉在载荷的排座时间附近：
  // 否则拿一份旧座位表去重新签章，就能伪装成「刚刚排的座」。
  const authoritySkewMs = Math.abs(
    Date.parse(credential.authorityTimeIso) - Date.parse(credential.payload.timestampIso),
  );
  const authorityBound =
    credential.authority !== "worker" || authoritySkewMs <= AUTHORITY_TIME_TOLERANCE_MS;

  checks.push(
    check(
      "time",
      "时间戳",
      timeValid && localTimeConsistent && authorityBound,
      credential.authority === "local"
        ? `本地时间签发：${credential.authorityTimeIso}（离线降级，无法证明权威 UTC）`
        : authorityBound
          ? `权威 UTC：${credential.authorityTimeIso}（与排座时间相差 ${Math.round(authoritySkewMs / 1000)} 秒）`
          : `权威时间与本轮排座时间相差 ${Math.round(authoritySkewMs / 60_000)} 分钟，超出容差：可能是旧结果重新签章，也可能本机时间不准，请校准系统时间后重新确认`,
    ),
  );

  if (credential.authority === "worker") {
    const publicKeyHex = options.publicKeyHex ?? TIMESTAMP_PUBLIC_KEY_HEX;
    let signatureValid = false;
    let detail = "缺少 Ed25519 签名";

    if (credential.signature && HEX_SIGNATURE.test(credential.signature)) {
      try {
        signatureValid = await verifyAsync(
          etc.hexToBytes(credential.signature),
          new TextEncoder().encode(
            buildSignatureMessage(credential.proofHash, credential.authorityTimeIso),
          ),
          etc.hexToBytes(publicKeyHex),
        );
        detail = signatureValid
          ? `公钥 ${publicKeyHex.slice(0, 12)}… 验签通过`
          : "签名与公钥不匹配：凭证或时间被改动过";
      } catch {
        detail = "签名格式错误，无法验签";
      }
    }

    checks.push(check("signature", "Ed25519 数字签名", signatureValid, detail));

    const demoKey = (credential.keyId ?? "") === TIMESTAMP_PUBLIC_KEY_ID;

    checks.push(
      check(
        "key-id",
        "签章密钥",
        true,
        demoKey
          ? `正在使用演示密钥 ${TIMESTAMP_PUBLIC_KEY_ID}：正式部署请按 Worker README 重新生成密钥对并替换内置公钥`
          : `密钥标识 ${credential.keyId ?? "（未提供）"}`,
      ),
    );
  } else {
    checks.push(
      check("signature", "Ed25519 数字签名", true, "本地签发，无 Worker 签名（按设计降级）"),
    );
  }

  return {
    ok: checks.every((item) => item.passed),
    checks,
    payload: computedHash === credential.proofHash ? credential.payload : null,
  };
}

function comparePlanWithPayload(
  plan: SeatingPlan,
  payload: CanonicalPayload,
  config: ClassState["config"],
): VerificationCheck {
  // 按 seatId 对齐比较：导入时会重排 studentId，用 id 排序会让合法凭证误判为已篡改
  const expectedAssignments = [...plan.assignments]
    .sort((left, right) => (left.seatId < right.seatId ? -1 : left.seatId > right.seatId ? 1 : 0))
    .map((assignment) => ({
      studentNo: assignment.studentNo,
      name: assignment.name,
      seatId: assignment.seatId,
      seatScore: assignment.seatScore,
      cumScoreBefore: assignment.cumulativeBefore,
    }));

  const actualAssignments = [...payload.assignments].sort((left, right) =>
    left.seatId < right.seatId ? -1 : left.seatId > right.seatId ? 1 : 0,
  );

  // 副本班级会改名，但 plan.className 记录的是签发时的班级名，用它比较才不会被副本改名误伤
  const issuedClassName = plan.className ?? config.name;

  const reasons: string[] = [];

  if (plan.round !== payload.round) reasons.push(`轮次 ${plan.round} ≠ ${payload.round}`);
  if (issuedClassName !== payload.className) reasons.push("班级名不一致");

  // v2 起确认时会把 plan.generatedAt 对齐到凭证时间，要求严格相等；v1 旧包两者的差值来自签章往返，按容差放行
  if (payload.version >= 2) {
    if (plan.generatedAt !== payload.timestampIso) reasons.push("排座时间与凭证时间不一致");
  } else {
    const delta = Date.parse(payload.timestampIso) - Date.parse(plan.generatedAt);

    if (!Number.isFinite(delta) || delta < 0 || delta > AUTHORITY_TIME_TOLERANCE_MS)
      reasons.push("排座时间与凭证时间相差过大");
  }

  if (stableStringify(expectedAssignments) !== stableStringify(actualAssignments)) {
    reasons.push("排座名单/座位/分值/累计分与凭证载荷不一致");
  }

  return check(
    "round-consistency",
    "凭证与数据包一致",
    reasons.length === 0,
    reasons.length === 0 ? "排座结果与凭证载荷完全一致" : reasons.join("；"),
  );
}

/**
 * 名单一致性：凭证只签座位结果，但数据包里还有名单与阈值。
 *
 * 这里做交叉核对，避免「座位没问题、名单被改过」的数据包被当成未篡改通过： 阈值必须与凭证一致；每条分配都能在名单里找到同名同号的学生（或说明该生已不在名单里）；
 * 在班学生的累计分必须等于「本轮前累计分 + 本轮座位分」（特殊照顾不累计时保持不变）。
 */
function checkRosterConsistency(
  seatPackage: SeatPackage,
  payload: CanonicalPayload,
): VerificationCheck {
  const { class: classState, lastRound } = seatPackage;
  const plan = lastRound?.plan;

  if (!plan) {
    return check("roster-consistency", "名单与累计分", true, "数据包没有本轮结果，跳过名单核对");
  }

  const reasons: string[] = [];
  const constraintByStudent = new Map(
    classState.constraints.map((constraint) => [constraint.studentId, constraint]),
  );
  // 学号是选填字段，可能为空或重复，所以只用 studentId 关联；副本导入时 id 会与名单一起重映射
  const assignmentsByStudentId = new Map<string, typeof plan.assignments>();

  for (const item of plan.assignments) {
    const list = assignmentsByStudentId.get(item.studentId) ?? [];

    list.push(item);
    assignmentsByStudentId.set(item.studentId, list);
  }

  if (classState.config.luckUpperLimit !== payload.luckUpperLimit)
    reasons.push("班级的正向上限与凭证不一致");
  if (classState.config.luckLowerLimit !== payload.luckLowerLimit)
    reasons.push("班级的负向下限与凭证不一致");

  const activeStudents = classState.students.filter((item) => item.isActive);
  const activeIds = new Set(activeStudents.map((student) => student.id));

  for (const [studentId, items] of assignmentsByStudentId) {
    if (!activeIds.has(studentId)) reasons.push(`排座名单里出现了不在班的学生记录（${studentId}）`);
    if (items.length > 1) reasons.push(`名单里同一名学生被安排了 ${items.length} 个座位`);
  }

  for (const student of activeStudents) {
    const [planItem, ...extra] = assignmentsByStudentId.get(student.id) ?? [];

    if (!planItem) {
      reasons.push(`在班学生 ${student.name} 不在本轮排座名单里`);
      continue;
    }

    if (extra.length > 0) continue;

    if (planItem.name !== student.name) reasons.push(`学生 ${student.name} 的姓名被改过`);
    if ((planItem.studentNo ?? "") !== student.studentNo)
      reasons.push(`学生 ${student.name} 的学号被改过`);

    const constraint = constraintByStudent.get(student.id);
    const skipAccumulation =
      constraint?.ignoreScoreInCum === true ||
      (constraint != null && classState.config.constrainedStudentsSkipAccumulation);

    const expected = skipAccumulation
      ? planItem.cumulativeBefore
      : planItem.cumulativeBefore + planItem.seatScore;

    if (student.cumulativeScore !== expected)
      reasons.push(
        `${student.name} 的累计分 ${student.cumulativeScore} 与本轮结算结果 ${expected} 不一致`,
      );
  }

  return check(
    "roster-consistency",
    "名单与累计分",
    reasons.length === 0,
    reasons.length === 0 ? "名单、阈值与累计分与本轮结果一致" : reasons.slice(0, 3).join("；"),
  );
}

/** 校验 .seatpkg 数据包：除了凭证自身，还交叉核对「数据包里的棋盘/结果」是否被改过。 老师导入后可以继续编辑并抽下一轮，所以只校验数据包内的一致性，不要求与当前在线数据一致。 */
export async function verifySeatPackage(
  seatPackage: SeatPackage,
  options: VerifyOptions = {},
): Promise<VerificationResult> {
  if (
    !isRecord(seatPackage) ||
    !isRecord(seatPackage.class) ||
    !isRecord(seatPackage.class.board) ||
    !Array.isArray(seatPackage.class.board.cells) ||
    (seatPackage.lastRound != null &&
      (!isRecord(seatPackage.lastRound) ||
        !isRecord(seatPackage.lastRound.plan) ||
        !Array.isArray(seatPackage.lastRound.plan.assignments) ||
        !isRecord(seatPackage.lastRound.credential)))
  )
    return {
      ok: false,
      checks: [
        check(
          "package-format",
          "数据包结构",
          false,
          "数据包格式非法：缺少 class / lastRound.credential 等必要字段",
        ),
      ],
      payload: null,
    };

  const checks: VerificationCheck[] = [
    check(
      "package-format",
      "数据包格式",
      seatPackage.format === "seat-package" && seatPackage.version === 1,
      `${seatPackage.format} v${seatPackage.version}`,
    ),
  ];

  if (!seatPackage.lastRound) {
    checks.push(check("no-round", "凭证", true, "该数据包尚未排过座位，无凭证可验"));

    return { ok: checks.every((item) => item.passed), checks, payload: null };
  }

  const credentialResult = await verifyCredential(seatPackage.lastRound.credential, options);

  checks.push(...credentialResult.checks);

  // 凭证结构本身坏了就没有后续交叉核对可言，直接返回（避免抛 TypeError）
  if (!credentialResult.payload) return { ok: false, checks, payload: null };

  const payload = credentialResult.payload;

  // 数据包里的棋盘必须与凭证载荷里的座位一一对应：按坐标建 Map，重复坐标直接判失败，
  // 再双向核对，防止「删一格 + 复制另一格」仍凑够格子数
  const boardByCoordinate = new Map<string, (typeof seatPackage.class.board.cells)[number]>();
  let boardHasDuplicateCoordinate = false;

  for (const cell of seatPackage.class.board.cells) {
    const key = `${cell.row},${cell.col}`;

    if (boardByCoordinate.has(key)) boardHasDuplicateCoordinate = true;
    else boardByCoordinate.set(key, cell);
  }

  const payloadByCoordinate = new Map<string, (typeof payload.seats)[number]>();
  let payloadHasDuplicateCoordinate = false;

  for (const seat of payload.seats) {
    const key = `${seat.row},${seat.col}`;

    if (payloadByCoordinate.has(key)) payloadHasDuplicateCoordinate = true;
    else payloadByCoordinate.set(key, seat);
  }

  const boardSeats = seatPackage.class.board.cells.filter((cell) => cell.isSeat);
  const boardMatches =
    !boardHasDuplicateCoordinate &&
    !payloadHasDuplicateCoordinate &&
    boardByCoordinate.size === seatPackage.class.board.rows * seatPackage.class.board.cols &&
    boardSeats.length === payload.seats.length &&
    boardSeats.every((cell) => {
      const seat = payloadByCoordinate.get(`${cell.row},${cell.col}`);

      return seat !== undefined && seat.score === cell.score;
    }) &&
    payload.seats.every((seat) => {
      const cell = boardByCoordinate.get(`${seat.row},${seat.col}`);

      return cell !== undefined && cell.isSeat && cell.score === seat.score;
    });

  checks.push(
    check(
      "board-consistency",
      "棋盘与凭证一致",
      boardMatches,
      boardMatches ? `${boardSeats.length} 个座位完全一致` : "数据包棋盘被改动，与凭证记录不符",
    ),
  );

  checks.push(
    comparePlanWithPayload(seatPackage.lastRound.plan, payload, seatPackage.class.config),
  );
  checks.push(checkRosterConsistency(seatPackage, payload));

  return {
    ok: checks.every((item) => item.passed),
    checks,
    payload,
  };
}
