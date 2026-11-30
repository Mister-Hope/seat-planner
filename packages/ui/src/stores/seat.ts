import { defineStore } from "pinia";
import { computed, ref } from "vue";

import type { ClassSummary, SessionRecord } from "@/adapters";
import { createStorageAdapter } from "@/adapters";
import { cloneState } from "@/lib/clone";
import type {
  ClassState,
  ImportedStudentRow,
  SeatingCredential,
  SeatingPlan,
  SeatPackage,
  SeatScore,
  Student,
  StudentConstraint,
} from "@seat/core";
import {
  applyBoardSize,
  applyRoundToStudents,
  buildCanonicalPayload,
  buildLuckPreview,
  countSeats,
  createDefaultClassState,
  createSeatPackage,
  generateSeatingPlan,
  issueCredential,
  mergeImportedStudents,
  verifySeatPackage,
  paintRect,
  resizeBoard,
  scoreDistribution,
} from "@seat/core";

const WORKER_ENDPOINT_KEY = "seat-planner.worker-endpoint";

export type Step = 1 | 2 | 3 | 4;

export interface ImportSummary {
  added: number;
  updated: number;
  deactivated: number;
}

export const useSeatStore = defineStore("seat", () => {
  const adapter = createStorageAdapter();

  const classes = ref<ClassSummary[]>([]);
  const classState = ref<ClassState | null>(null);
  const sessions = ref<SessionRecord[]>([]);
  const step = ref<Step>(1);
  const preview = ref<SeatingPlan | null>(null);
  const credential = ref<SeatingCredential | null>(null);
  const busy = ref(false);
  /** 确认/撤销这类「读-改-写」操作进行中：期间禁止切班与改数据，避免写串班级 */
  const mutating = ref(false);
  const ready = ref(false);
  const initError = ref<string | null>(null);
  /** 顶部「导入数据包」按钮 → 第一步的文件选择器（避免把解析逻辑复制两份） */
  const packageImportRequest = ref(0);
  const workerEndpoint = ref(
    typeof localStorage === "undefined" ? "" : (localStorage.getItem(WORKER_ENDPOINT_KEY) ?? ""),
  );

  const activeStudents = computed<Student[]>(() =>
    classState.value ? classState.value.students.filter((student) => student.isActive) : [],
  );

  const availableSeatCount = computed(() =>
    classState.value ? countSeats(classState.value.board) : 0,
  );

  const distribution = computed(() =>
    classState.value
      ? scoreDistribution(classState.value.board)
      : { "-2": 0, "-1": 0, "0": 0, "1": 0, "2": 0 },
  );

  const constraintByStudent = computed(() => {
    const map = new Map<string, StudentConstraint>();

    for (const constraint of classState.value?.constraints ?? [])
      map.set(constraint.studentId, constraint);

    return map;
  });

  const luckPreview = computed(() =>
    classState.value
      ? buildLuckPreview(classState.value.students, classState.value.constraints, {
          upperLimit: classState.value.config.luckUpperLimit,
          lowerLimit: classState.value.config.luckLowerLimit,
        })
      : [],
  );

  const latestSession = computed<SessionRecord | null>(() => sessions.value[0] ?? null);

  const roster = computed<Student[]>(() =>
    classState.value
      ? classState.value.students.toSorted((left, right) =>
          left.studentNo === right.studentNo
            ? left.name.localeCompare(right.name, "zh-CN")
            : left.studentNo.localeCompare(right.studentNo, "zh-CN"),
        )
      : [],
  );

  async function refreshClasses(): Promise<void> {
    classes.value = await adapter.listClasses();
  }

  async function selectClass(id: string): Promise<void> {
    assertNotMutating();

    const state = await adapter.loadClass(id);

    classState.value = state;
    sessions.value = state ? await adapter.listSessions(id) : [];
    preview.value = null;
    credential.value = null;
    step.value = 1;
  }

  async function createClass(name: string): Promise<void> {
    assertNotMutating();

    const state = createDefaultClassState({ name: name.trim() || undefined });

    await adapter.saveClass(state);
    await refreshClasses();
    await selectClass(state.config.id);
  }

  async function renameClass(name: string): Promise<void> {
    assertNotMutating();

    const state = classState.value;
    const nextName = name.trim();

    if (!state || nextName.length === 0) return;

    state.config.name = nextName;
    // persist 会一并刷新 classes 摘要，下拉框列表里的名称随之更新
    await persist();
  }

  async function createDefaultIfNeeded(): Promise<void> {
    await refreshClasses();

    if (classes.value.length === 0) {
      const state = createDefaultClassState();

      await adapter.saveClass(state);
      await refreshClasses();
    }
  }

  async function initialize(): Promise<void> {
    if (ready.value) return;

    try {
      await createDefaultIfNeeded();

      const [first] = classes.value;

      if (first) await selectClass(first.id);

      ready.value = true;
      initError.value = null;
    } catch (cause) {
      initError.value = cause instanceof Error ? cause.message : String(cause);
    }
  }

  function requestPackageImport(): void {
    // 落盘期间不允许发起导入：导入会整班替换数据，和正在保存的本轮结果冲突
    assertNotMutating();
    packageImportRequest.value += 1;
  }

  async function deleteClass(id: string): Promise<void> {
    assertNotMutating();

    await adapter.deleteClass(id);
    await refreshClasses();

    if (classState.value?.config.id === id) {
      const [next] = classes.value;

      if (next) await selectClass(next.id);
      else {
        classState.value = null;
        sessions.value = [];
      }
    }

    await createDefaultIfNeeded();

    if (classState.value == null && classes.value[0]) await selectClass(classes.value[0].id);
  }

  function assertNotMutating(): void {
    if (mutating.value) throw new Error("正在保存排座结果，请稍候再切换班级");
  }

  /** 统一的落盘入口：所有会改变班级数据的操作都走这里。 顺带丢弃旧排座预览——改了名单/棋盘/规则之后，上一份预览已经不是当前配置的结果， 必须重新「开始排座」，否则会拿过期结果去「确认采纳」。 */
  async function persist(): Promise<void> {
    const state = classState.value;

    if (!state) return;

    preview.value = null;
    state.config.updatedAt = new Date().toISOString();
    await adapter.saveClass(state);
    await refreshClasses();
  }

  async function importStudents(
    rows: readonly ImportedStudentRow[],
    strategy: "merge" | "replace",
    matchKey: "studentNo" | "name",
  ): Promise<ImportSummary> {
    assertNotMutating();

    const state = classState.value;

    if (!state) throw new Error("请先选择班级");

    const result = mergeImportedStudents(state.students, rows, { strategy, matchKey });

    state.students = result.students;

    const ids = new Set(result.students.map((student) => student.id));

    state.constraints = state.constraints.filter((constraint) => ids.has(constraint.studentId));
    await persist();

    return { added: result.added, updated: result.updated, deactivated: result.deactivated };
  }

  async function toggleStudentActive(studentId: string): Promise<void> {
    // 确认/撤销落盘期间忽略编辑：避免 await 期间改状态导致凭证与快照错位
    if (mutating.value) return;

    const state = classState.value;

    if (!state) return;

    const student = state.students.find((item) => item.id === studentId);

    if (!student) return;

    student.isActive = !student.isActive;
    await persist();
  }

  async function setBoardSize(rows: number, cols: number): Promise<void> {
    // 确认/撤销落盘期间忽略编辑：避免 await 期间改状态导致凭证与快照错位
    if (mutating.value) return;

    const state = classState.value;

    if (!state) return;

    const board = resizeBoard(state.board, rows, cols);

    classState.value = applyBoardSize(state, board);
    await persist();
  }

  async function setPodium(podium: "top" | "bottom"): Promise<void> {
    // 确认/撤销落盘期间忽略编辑：避免 await 期间改状态导致凭证与快照错位
    if (mutating.value) return;

    const state = classState.value;

    if (!state) return;

    const board = { ...state.board, podium };

    classState.value = applyBoardSize(state, board);
    await persist();
  }

  async function paint(
    from: { row: number; col: number },
    to: { row: number; col: number },
    cell: { isSeat: boolean; score: SeatScore },
  ): Promise<void> {
    // 确认/撤销落盘期间忽略编辑：避免 await 期间改状态导致凭证与快照错位
    if (mutating.value) return;

    const state = classState.value;

    if (!state) return;

    classState.value = { ...state, board: paintRect(state.board, from, to, cell) };
    await persist();
  }

  async function setLuckLimits(upper: number, lower: number): Promise<void> {
    // 确认/撤销落盘期间忽略编辑：避免 await 期间改状态导致凭证与快照错位
    if (mutating.value) return;

    const state = classState.value;

    if (!state) return;

    if (!Number.isInteger(upper) || !Number.isInteger(lower))
      throw new TypeError("容忍度必须是整数");

    if (upper < 1) throw new Error("正向上限至少为 +1");
    if (lower > -1) throw new Error("负向下限至多为 -1");
    if (lower >= upper) throw new Error("负向下限必须小于正向上限");

    state.config.luckUpperLimit = upper;
    state.config.luckLowerLimit = lower;
    await persist();
  }

  async function setSkipAccumulation(enabled: boolean): Promise<void> {
    // 确认/撤销落盘期间忽略编辑：避免 await 期间改状态导致凭证与快照错位
    if (mutating.value) return;

    const state = classState.value;

    if (!state) return;

    state.config.constrainedStudentsSkipAccumulation = enabled;
    await persist();
  }

  async function saveConstraint(constraint: StudentConstraint): Promise<void> {
    assertNotMutating();

    const state = classState.value;

    if (!state) return;

    const index = state.constraints.findIndex((item) => item.studentId === constraint.studentId);

    if (index === -1) state.constraints.push(constraint);
    else state.constraints[index] = constraint;

    await persist();
  }

  /** 移除限制；返回是否真的改动了数据（调用方据此决定是否提示成功） */
  async function removeConstraint(studentId: string): Promise<boolean> {
    // 确认/撤销落盘期间忽略编辑：避免 await 期间改状态导致凭证与快照错位
    if (mutating.value) return false;

    const state = classState.value;

    if (!state) return false;

    const next = state.constraints.filter((constraint) => constraint.studentId !== studentId);

    if (next.length === state.constraints.length) return false;

    state.constraints = next;
    await persist();

    return true;
  }

  function runPreview(): void {
    assertNotMutating();

    const state = classState.value;

    if (!state) return;

    busy.value = true;

    try {
      const result = generateSeatingPlan({
        config: state.config,
        board: state.board,
        students: state.students,
        constraints: state.constraints,
      });

      if (!result.ok) throw new Error(result.errors.map((error) => error.message).join("\n"));

      preview.value = result.plan;
      credential.value = null;
    } finally {
      busy.value = false;
    }
  }

  async function confirmPlan(): Promise<SeatingCredential> {
    const state = classState.value;
    const plan = preview.value;

    if (!state || !plan) throw new Error("请先生成排座预览");

    assertNotMutating();
    mutating.value = true;
    busy.value = true;

    const classId = state.config.id;
    const confirmedAt = new Date().toISOString();
    // 凭证记录「确认采纳」的时间；plan 的排座时间同步成同一时刻，
    // 这样数据包里的排座时间被改 1 秒也能被凭证校验出来
    const confirmedPlan: SeatingPlan = { ...plan, generatedAt: confirmedAt };

    try {
      // 先冻结 payload 与结算快照，再等签章服务：等待期间用户改棋盘/名单也不会让凭证与快照错位
      const payload = buildCanonicalPayload({
        plan: confirmedPlan,
        config: state.config,
        board: state.board,
        timestampIso: confirmedAt,
      });
      const snapshot: ClassState = {
        config: { ...state.config, currentRound: confirmedPlan.round, updatedAt: confirmedAt },
        board: cloneState(state.board),
        students: cloneState(
          applyRoundToStudents(state.students, confirmedPlan.assignments, state.constraints, {
            constrainedStudentsSkipAccumulation: state.config.constrainedStudentsSkipAccumulation,
          }),
        ),
        constraints: cloneState(state.constraints),
      };

      const issued = await issueCredential(payload, {
        endpoint: workerEndpoint.value.trim() || undefined,
      });
      const session: SessionRecord = {
        id: globalThis.crypto.randomUUID(),
        classId,
        round: confirmedPlan.round,
        createdAt: confirmedAt,
        plan: confirmedPlan,
        credential: issued,
        snapshot,
      };

      // 单事务：历史与班级结算状态一起落盘，避免「历史写了、累计分没结算」的半成品
      await adapter.commitPlan(snapshot, session);
      await refreshClasses();

      if (classState.value?.config.id !== classId)
        throw new Error("班级已切换，本轮结果已保存到原班级，请重新进入该班级查看");

      classState.value = snapshot;
      sessions.value = await adapter.listSessions(classId);
      credential.value = issued;
      preview.value = null;

      return issued;
    } finally {
      busy.value = false;
      mutating.value = false;
    }
  }

  /** 撤销最近一轮：用凭证同源的 assignments.cumulativeBefore 回滚累计分 */
  async function undoLatest(): Promise<void> {
    const state = classState.value;
    const latest = latestSession.value;

    if (!state || !latest) return;

    assertNotMutating();
    mutating.value = true;
    busy.value = true;

    const classId = state.config.id;

    try {
      const before = new Map(
        latest.plan.assignments.map((assignment) => [
          assignment.studentId,
          assignment.cumulativeBefore,
        ]),
      );

      const next: ClassState = {
        config: {
          ...state.config,
          // currentRound 表示「已完成的轮数」，撤销一轮就减回去
          currentRound: Math.max(0, latest.round - 1),
          updatedAt: new Date().toISOString(),
        },
        board: cloneState(state.board),
        students: state.students.map((student) => {
          const value = before.get(student.id);

          return value === undefined ? student : { ...student, cumulativeScore: value };
        }),
        constraints: cloneState(state.constraints),
      };

      await adapter.commitUndo(next, latest.id);
      await refreshClasses();

      if (classState.value?.config.id === classId) {
        classState.value = next;
        sessions.value = await adapter.listSessions(classId);
        credential.value = null;
        preview.value = null;
      }
    } finally {
      busy.value = false;
      mutating.value = false;
    }
  }

  /** 数据包里的班级快照：优先用最新一轮的快照，保证导出的棋盘/名单与凭证一致 */
  function exportPackage(): string {
    // 落盘期间导出的数据包会与正在写入的本轮结果错位
    assertNotMutating();

    const latest = latestSession.value;

    // 旧版本历史没有布局快照：用它导出会拼出「当前棋盘 + 旧轮次凭证」的不一致数据包
    if (latest && !latest.snapshot) {
      throw new Error("该轮次是旧版本数据，没有布局快照，无法导出数据包");
    }

    const state = latest?.snapshot ?? classState.value;

    if (!state) throw new Error("请先选择班级");

    const seatPackage = createSeatPackage(state, latestSession.value);

    return JSON.stringify(seatPackage);
  }

  /** 本地是否已有同一个数据包对应的班级（先按 id，再按名称） */
  function findPackageConflict(seatPackage: SeatPackage): ClassSummary | null {
    const target = seatPackage.class.config;

    return (
      classes.value.find((item) => item.id === target.id) ??
      classes.value.find((item) => item.name === target.name) ??
      null
    );
  }

  async function countSessions(classId: string): Promise<number> {
    return (await adapter.listSessions(classId)).length;
  }

  async function importPackage(
    seatPackage: SeatPackage,
    mode: "overwrite" | "copy",
    targetClassId?: string,
  ): Promise<void> {
    assertNotMutating();

    // 先校验再动用本地数据：坏包不能留下半个班级
    let verification;

    try {
      verification = await verifySeatPackage(seatPackage);
    } catch (error) {
      throw new Error(`数据包结构损坏：${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }

    if (!verification.ok) {
      const failed = verification.checks
        .filter((check) => !check.passed)
        .map((check) => check.label)
        .join("；");

      throw new Error(`数据包校验未通过：${failed}`);
    }

    const source = cloneState(seatPackage.class);
    const now = new Date().toISOString();
    const currentId = classState.value?.config.id;

    if (mode === "overwrite") {
      const id = targetClassId ?? currentId;

      if (!id) throw new Error("请先选择要覆盖的班级");

      source.config.id = id;
    } else {
      source.config.id = globalThis.crypto.randomUUID();
      source.config.name = `${source.config.name} (副本)`;
      source.config.createdAt = now;
    }

    // 学生 id 是全局主键：导入时一律重新生成，避免与原班级或其它班级的行撞主键
    // （桌面端 SQLite 会直接报 UNIQUE constraint failed）。限制与历史分配里的 studentId 同步换新。
    const idMap = new Map<string, string>();

    for (const student of source.students) {
      const nextId = globalThis.crypto.randomUUID();

      idMap.set(student.id, nextId);
      student.id = nextId;
    }

    for (const constraint of source.constraints)
      constraint.studentId = idMap.get(constraint.studentId) ?? constraint.studentId;

    source.config.updatedAt = now;

    const { lastRound } = seatPackage;
    const session: SessionRecord | null = lastRound
      ? {
          id: globalThis.crypto.randomUUID(),
          classId: source.config.id,
          round: lastRound.plan.round,
          createdAt: lastRound.plan.generatedAt,
          plan: {
            ...lastRound.plan,
            classId: source.config.id,
            // 旧版本导出的 plan 没有 className：用凭证里签发时的班级名回填，
            // 这样副本改名后仍能通过校验（否则旧包复制一份就再也验不过了）
            className: lastRound.plan.className ?? lastRound.credential.payload.className,
            assignments: lastRound.plan.assignments.map((assignment) => ({
              ...assignment,
              studentId: idMap.get(assignment.studentId) ?? assignment.studentId,
            })),
          },
          credential: lastRound.credential,
          snapshot: cloneState(source),
        }
      : null;

    // 单事务：覆盖班级 + 清空旧历史 + 写入本轮（桌面端 SQLite 里是同一个事务）
    await adapter.replaceClass(source, session);
    await refreshClasses();
    await selectClass(source.config.id);
  }

  function setWorkerEndpoint(endpoint: string): void {
    const value = endpoint.trim();

    if (value.length > 0) {
      let url: URL;

      try {
        url = new URL(value);
      } catch {
        throw new Error("Worker 地址不是合法的 URL");
      }

      // 只有本地联调允许明文；公网必须是 https，否则签名时间可被中间人篡改
      const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";

      if (url.protocol !== "https:" && !isLocal)
        throw new Error("Worker 地址必须使用 https://（本地联调可用 localhost）");
    }

    workerEndpoint.value = value;

    if (typeof localStorage !== "undefined") {
      localStorage.setItem(WORKER_ENDPOINT_KEY, value);
    }
  }

  function goToStep(next: Step): void {
    // 确认/撤销正在落盘时忽略跳步：await 期间改棋盘或名单会让凭证与快照不一致
    if (mutating.value) return;

    step.value = next;
  }

  return {
    classes,
    mutating,
    findPackageConflict,
    countSessions,
    classState,
    sessions,
    step,
    preview,
    credential,
    busy,
    ready,
    initError,
    packageImportRequest,
    requestPackageImport,
    workerEndpoint,
    activeStudents,
    availableSeatCount,
    distribution,
    constraintByStudent,
    luckPreview,
    latestSession,
    roster,
    initialize,
    selectClass,
    createClass,
    renameClass,
    deleteClass,
    importStudents,
    toggleStudentActive,
    setBoardSize,
    setPodium,
    paint,
    setLuckLimits,
    setSkipAccumulation,
    saveConstraint,
    removeConstraint,
    runPreview,
    confirmPlan,
    undoLatest,
    exportPackage,
    importPackage,
    setWorkerEndpoint,
    goToStep,
  };
});
