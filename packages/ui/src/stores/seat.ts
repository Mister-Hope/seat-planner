import { defineStore } from "pinia";
import { computed, ref } from "vue";

import type { ClassSummary, SessionRecord } from "@/adapters";
import { createStorageAdapter } from "@/adapters";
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
  const ready = ref(false);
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
    const state = await adapter.loadClass(id);

    classState.value = state;
    sessions.value = state ? await adapter.listSessions(id) : [];
    preview.value = null;
    credential.value = null;
    step.value = 1;
  }

  async function createClass(name: string): Promise<void> {
    const state = createDefaultClassState({ name: name.trim() || undefined });

    await adapter.saveClass(state);
    await refreshClasses();
    await selectClass(state.config.id);
  }

  async function renameClass(name: string): Promise<void> {
    const state = classState.value;
    const nextName = name.trim();

    if (!state || nextName.length === 0) return;

    state.config.name = nextName;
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

    await createDefaultIfNeeded();

    const [first] = classes.value;

    if (first) await selectClass(first.id);

    ready.value = true;
  }

  async function deleteClass(id: string): Promise<void> {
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
    const state = classState.value;

    if (!state) return;

    const student = state.students.find((item) => item.id === studentId);

    if (!student) return;

    student.isActive = !student.isActive;
    await persist();
  }

  async function setBoardSize(rows: number, cols: number): Promise<void> {
    const state = classState.value;

    if (!state) return;

    const board = resizeBoard(state.board, rows, cols);

    classState.value = applyBoardSize(state, board);
    await persist();
  }

  async function setPodium(podium: "top" | "bottom"): Promise<void> {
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
    const state = classState.value;

    if (!state) return;

    classState.value = { ...state, board: paintRect(state.board, from, to, cell) };
    await persist();
  }

  async function setLuckLimits(upper: number, lower: number): Promise<void> {
    const state = classState.value;

    if (!state) return;

    state.config.luckUpperLimit = upper;
    state.config.luckLowerLimit = lower;
    await persist();
  }

  async function setSkipAccumulation(enabled: boolean): Promise<void> {
    const state = classState.value;

    if (!state) return;

    state.config.constrainedStudentsSkipAccumulation = enabled;
    await persist();
  }

  async function saveConstraint(constraint: StudentConstraint): Promise<void> {
    const state = classState.value;

    if (!state) return;

    const index = state.constraints.findIndex((item) => item.studentId === constraint.studentId);

    if (index === -1) state.constraints.push(constraint);
    else state.constraints[index] = constraint;

    await persist();
  }

  async function removeConstraint(studentId: string): Promise<void> {
    const state = classState.value;

    if (!state) return;

    state.constraints = state.constraints.filter(
      (constraint) => constraint.studentId !== studentId,
    );
    await persist();
  }

  function runPreview(): void {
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

    const payload = buildCanonicalPayload({ plan, config: state.config, board: state.board });
    const issued = await issueCredential(payload, {
      endpoint: workerEndpoint.value.trim() || undefined,
    });

    const session: SessionRecord = {
      id: globalThis.crypto.randomUUID(),
      classId: state.config.id,
      round: plan.round,
      createdAt: plan.generatedAt,
      plan,
      credential: issued,
      config: { ...state.config },
    };

    await adapter.saveSession(session);

    state.students = applyRoundToStudents(state.students, plan.assignments, state.constraints, {
      constrainedStudentsSkipAccumulation: state.config.constrainedStudentsSkipAccumulation,
    });
    // currentRound 表示「已完成的轮数」，下一轮预览时用 currentRound + 1
    state.config.currentRound = plan.round;
    await persist();

    sessions.value = await adapter.listSessions(state.config.id);
    credential.value = issued;
    preview.value = null;

    return issued;
  }

  /** 撤销最近一轮：用凭证同源的 assignments.cumulativeBefore 回滚累计分 */
  async function undoLatest(): Promise<void> {
    const state = classState.value;
    const latest = latestSession.value;

    if (!state || !latest) return;

    const before = new Map(
      latest.plan.assignments.map((assignment) => [
        assignment.studentId,
        assignment.cumulativeBefore,
      ]),
    );

    state.students = state.students.map((student) => {
      const value = before.get(student.id);

      return value === undefined ? student : { ...student, cumulativeScore: value };
    });
    state.config.currentRound = latest.round - 1;
    credential.value = null;
    await adapter.deleteSession(latest.id);
    await persist();
    sessions.value = await adapter.listSessions(state.config.id);
  }

  function exportPackage(): string {
    const state = classState.value;

    if (!state) throw new Error("请先选择班级");

    const seatPackage = createSeatPackage(state, latestSession.value);

    return JSON.stringify(seatPackage);
  }

  async function importPackage(
    seatPackage: SeatPackage,
    mode: "overwrite" | "copy",
  ): Promise<void> {
    const source = structuredClone(seatPackage.class);
    const currentId = classState.value?.config.id;
    const now = new Date().toISOString();

    // 「覆盖」= 把当前班级的数据整体换成数据包里的（保留当前班级 id），
    // 不是按数据包里的 id 再建一个同名班级——那样会悄悄多出一个班级。
    if (mode === "overwrite" && currentId) {
      source.config.id = currentId;

      // 名单已经换掉，旧轮次的历史与累计分对不上，先清空该班历史
      const staleSessions = await adapter.listSessions(currentId);

      await Promise.all(staleSessions.map((session) => adapter.deleteSession(session.id)));
    } else if (mode === "copy") {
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
    await adapter.saveClass(source);

    const { lastRound } = seatPackage;

    if (lastRound) {
      const plan = {
        ...lastRound.plan,
        classId: source.config.id,
        assignments: lastRound.plan.assignments.map((assignment) => ({
          ...assignment,
          studentId: idMap.get(assignment.studentId) ?? assignment.studentId,
        })),
      };

      await adapter.saveSession({
        id: globalThis.crypto.randomUUID(),
        classId: source.config.id,
        round: plan.round,
        createdAt: plan.generatedAt,
        plan,
        credential: lastRound.credential,
        config: { ...source.config },
      });
    }

    await refreshClasses();
    await selectClass(source.config.id);
  }

  function setWorkerEndpoint(endpoint: string): void {
    workerEndpoint.value = endpoint;

    if (typeof localStorage !== "undefined") {
      localStorage.setItem(WORKER_ENDPOINT_KEY, endpoint);
    }
  }

  function goToStep(next: Step): void {
    step.value = next;
  }

  return {
    classes,
    classState,
    sessions,
    step,
    preview,
    credential,
    busy,
    ready,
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
