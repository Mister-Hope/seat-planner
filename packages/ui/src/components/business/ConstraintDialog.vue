<script setup lang="ts">
import { storeToRefs } from "pinia";
import { computed, ref, watch } from "vue";
import { toast } from "vue-sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { formatScore } from "@/lib/format";
import { useSeatStore } from "@/stores/seat";
import { ChevronsUpDown, Info } from "@lucide/vue";
import type { SeatCell, StudentConstraint } from "@seat/core";
import { SEAT_SCORE_VALUES, candidateSeatsForConstraint, listSeats } from "@seat/core";

import BoardGrid from "./BoardGrid.vue";

const props = defineProps<{
  open: boolean;
  studentId?: string;
}>();

const emit = defineEmits<{
  "update:open": [value: boolean];
  saved: [];
}>();

const store = useSeatStore();
const { classState, activeStudents } = storeToRefs(store);

const targetStudentId = ref("");
const reason = ref("");
const fixedSeatId = ref("");
const rowMin = ref("");
const rowMax = ref("");
const colMin = ref("");
const colMax = ref("");
const scoreMin = ref("");
const scoreMax = ref("");
const ignoreScoreInCum = ref(false);
const error = ref("");
const busy = ref(false);
const removeOpen = ref(false);
const pickingSeat = ref(false);
const studentPickerOpen = ref(false);
const studentQuery = ref("");
const activeOptionIndex = ref(0);

const seats = computed(() => (classState.value ? listSeats(classState.value.board) : []));

const currentConstraint = computed<StudentConstraint | undefined>(() =>
  classState.value?.constraints.find((item) => item.studentId === targetStudentId.value),
);

const fixedSeatValue = computed(() => fixedSeatId.value || "none");

const selectedStudent = computed(() =>
  activeStudents.value.find((student) => student.id === targetStudentId.value),
);

/** 搜索框支持姓名/学号子串匹配（本仓没有引拼音库，见 DESIGN.md 的说明） */
const filteredStudents = computed(() => {
  const keyword = studentQuery.value.trim().toLowerCase();

  if (keyword.length === 0) return activeStudents.value;

  return activeStudents.value.filter(
    (student) =>
      student.name.toLowerCase().includes(keyword) ||
      (student.studentNo ?? "").toLowerCase().includes(keyword),
  );
});

// 搜索词变化后把高亮项复位，避免方向键从越界位置开始
watch(filteredStudents, () => {
  activeOptionIndex.value = 0;
});

const activeOption = computed(() => filteredStudents.value[activeOptionIndex.value]);

const activeOptionId = computed(() =>
  activeOption.value ? `constraint-student-${activeOption.value.id}` : undefined,
);

function chooseStudent(studentId: string): void {
  targetStudentId.value = studentId;
  studentQuery.value = "";
  studentPickerOpen.value = false;
  activeOptionIndex.value = 0;
}

/** 下拉里的键盘操作：上下移动、回车选中、Esc 关闭 */
function onPickerKeydown(event: KeyboardEvent): void {
  if (filteredStudents.value.length === 0) return;

  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const count = filteredStudents.value.length;

    activeOptionIndex.value = (activeOptionIndex.value + delta + count) % count;
    return;
  }

  if (event.key === "Enter") {
    event.preventDefault();
    const student = filteredStudents.value[activeOptionIndex.value];

    if (student) chooseStudent(student.id);
    return;
  }

  if (event.key === "Escape") {
    event.preventDefault();
    studentPickerOpen.value = false;
  }
}

/** 「已锁定」用老师看得懂的排/列文案，而不是 r3c5 这种内部 id */
const lockedSeatLabel = computed(() => {
  const cell = seats.value.find((seat) => `r${seat.row}c${seat.col}` === fixedSeatId.value);

  return cell ? `第 ${cell.row} 排第 ${cell.col} 列（${formatScore(cell.score)}）` : "—";
});

/** 点选棋盘锁定座位：只能点可用座位，过道给出提示但不改值 */
function pickSeat(cell: SeatCell, event: MouseEvent): void {
  if (event.button !== 0) return;

  if (!cell.isSeat) {
    toast.info("过道不能安排学生，请点可用座位");
    return;
  }

  fixedSeatId.value = `r${cell.row}c${cell.col}`;
  pickingSeat.value = false;
}

/** 下拉选择固定座位（空选项转成空串，表示不固定） */
function onFixedSeatChange(event: Event): void {
  const { value } = event.target as HTMLSelectElement;

  fixedSeatId.value = value === "none" ? "" : value;
}

function studentName(studentId: string): string {
  return activeStudents.value.find((student) => student.id === studentId)?.name ?? "其他学生";
}

/** 把某个学生已保存的限制读进表单；设为 @param studentId */
function loadFields(studentId: string): void {
  const constraint = classState.value?.constraints.find((item) => item.studentId === studentId);

  reason.value = constraint?.reason ?? "";
  fixedSeatId.value = constraint?.fixedSeatId ?? "";
  rowMin.value = constraint?.rowMin == null ? "" : String(constraint.rowMin);
  rowMax.value = constraint?.rowMax == null ? "" : String(constraint.rowMax);
  colMin.value = constraint?.colMin == null ? "" : String(constraint.colMin);
  colMax.value = constraint?.colMax == null ? "" : String(constraint.colMax);
  scoreMin.value = constraint?.scoreMin == null ? "" : String(constraint.scoreMin);
  scoreMax.value = constraint?.scoreMax == null ? "" : String(constraint.scoreMax);
  ignoreScoreInCum.value = constraint?.ignoreScoreInCum ?? false;
  error.value = "";
  pickingSeat.value = false;
  studentQuery.value = "";
  studentPickerOpen.value = false;
}

function reset(): void {
  targetStudentId.value = props.studentId ?? "";
  loadFields(targetStudentId.value);
}

watch(
  () => props.open,
  (open) => {
    if (open) reset();
  },
);

// 只重读表单，不回写 targetStudentId，否则「新增」时刚选的学生会被清空
watch(targetStudentId, (studentId) => {
  if (props.open) loadFields(studentId);
});

/** Type="number" 的 v-model 会直接给出 number，所以这里必须同时接受字符串 */
function numberOrNull(value: string | number | null | undefined): number | null {
  const text = String(value ?? "").trim();

  if (text.length === 0) return null;

  const parsed = Number(text);

  return Number.isFinite(parsed) ? parsed : null;
}

/** 行/列号必须落在当前教室范围内（HTML 的 min/max 拦不住手输） */
function outOfBounds(value: number | null, max: number): boolean {
  return value != null && (!Number.isInteger(value) || value < 1 || value > max);
}

function scoreOrNull(value: string | number | null | undefined): number | null {
  const parsed = numberOrNull(value);

  return parsed != null && (SEAT_SCORE_VALUES as readonly number[]).includes(parsed)
    ? parsed
    : null;
}

async function submit(): Promise<void> {
  error.value = "";

  if (!targetStudentId.value) {
    error.value = "请选择学生";
    return;
  }

  const rowMinValue = numberOrNull(rowMin.value);
  const rowMaxValue = numberOrNull(rowMax.value);
  const colMinValue = numberOrNull(colMin.value);
  const colMaxValue = numberOrNull(colMax.value);
  const scoreMinValue = scoreOrNull(scoreMin.value);
  const scoreMaxValue = scoreOrNull(scoreMax.value);

  if (rowMinValue != null && rowMaxValue != null && rowMinValue > rowMaxValue) {
    error.value = "行区间起点不能大于终点";
    return;
  }

  if (colMinValue != null && colMaxValue != null && colMinValue > colMaxValue) {
    error.value = "列区间起点不能大于终点";
    return;
  }

  if (scoreMinValue != null && scoreMaxValue != null && scoreMinValue > scoreMaxValue) {
    error.value = "分值区间起点不能大于终点";
    return;
  }

  const rows = classState.value?.config.rows ?? 0;
  const cols = classState.value?.config.cols ?? 0;

  if (outOfBounds(rowMinValue, rows) || outOfBounds(rowMaxValue, rows)) {
    error.value = `行号需在 1~${rows} 之间`;
    return;
  }

  if (outOfBounds(colMinValue, cols) || outOfBounds(colMaxValue, cols)) {
    error.value = `列号需在 1~${cols} 之间`;
    return;
  }

  const board = classState.value?.board;

  if (fixedSeatId.value && board) {
    // 固定座位可能已被改成过道或删掉，先于预检拦住，避免第 4 步才报 FIXED_SEAT_INVALID
    const fixed = seats.value.find((seat) => `r${seat.row}c${seat.col}` === fixedSeatId.value);

    if (!fixed) {
      error.value = "所选固定座位已不可用（可能被改成了过道），请重新选择";
      return;
    }

    // 同一个固定座位只能锁给一个学生，否则第 4 步预检才会报 FIXED_SEAT_DUPLICATED
    const owner = classState.value?.constraints.find(
      (item) => item.fixedSeatId === fixedSeatId.value && item.studentId !== targetStudentId.value,
    );

    if (owner) {
      const ownerName = studentName(owner.studentId);

      error.value = `这个座位已被「${ownerName}」锁定为固定座位，请先取消对方的固定座位`;
      return;
    }

    // 行/列/分值区间与固定座位必须至少交出一个候选座位，否则老师保存后必然排座失败
    const candidates = candidateSeatsForConstraint(
      {
        studentId: targetStudentId.value,
        reason: reason.value.trim(),
        mode: "fixed",
        fixedSeatId: fixedSeatId.value,
        rowMin: rowMinValue,
        rowMax: rowMaxValue,
        colMin: colMinValue,
        colMax: colMaxValue,
        scoreMin: scoreMinValue,
        scoreMax: scoreMaxValue,
        ignoreScoreInCum: ignoreScoreInCum.value,
      },
      board,
    );

    if (candidates.length === 0) {
      error.value = "固定座位与行/列/分值区间冲突，该生将没有可选座位";
      return;
    }
  }

  const mode: StudentConstraint["mode"] = fixedSeatId.value ? "fixed" : "range";

  busy.value = true;

  try {
    await store.saveConstraint({
      studentId: targetStudentId.value,
      reason: reason.value.trim(),
      mode,
      fixedSeatId: fixedSeatId.value || null,
      rowMin: rowMinValue,
      rowMax: rowMaxValue,
      colMin: colMinValue,
      colMax: colMaxValue,
      scoreMin: scoreMinValue,
      scoreMax: scoreMaxValue,
      ignoreScoreInCum: ignoreScoreInCum.value,
    });
    toast.success("个性化限制已保存");
    emit("saved");
    emit("update:open", false);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "保存失败";
  } finally {
    busy.value = false;
  }
}

async function remove(): Promise<void> {
  if (!targetStudentId.value) return;

  const removed = await store.removeConstraint(targetStudentId.value);

  removeOpen.value = false;

  if (removed) toast.success("已移除限制");
  else toast.info("当前正在保存排座结果，稍后再移除限制");
  emit("saved");
  emit("update:open", false);
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>个性化限制</DialogTitle>
        <DialogDescription>
          四个维度可组合：备注、固定座位、行列区间、分值区间。设置固定座位或分值区间后，该生本轮完全豁免幸运度上下限。
        </DialogDescription>
      </DialogHeader>

      <div class="grid max-h-[60vh] gap-4 overflow-y-auto pr-1">
        <div class="grid gap-1.5">
          <Label class="text-xs">学生</Label>
          <Popover v-model:open="studentPickerOpen">
            <PopoverTrigger as-child>
              <Button
                variant="outline"
                class="w-full justify-between font-normal"
                :disabled="Boolean(props.studentId)"
              >
                <span v-if="selectedStudent">
                  {{ selectedStudent.name }}（{{ selectedStudent.studentNo || "无学号" }}）
                </span>
                <span v-else class="text-muted-foreground">选择学生</span>
                <ChevronsUpDown class="size-4 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent class="w-(--reka-popover-trigger-width) p-2" align="start">
              <Input
                v-model="studentQuery"
                placeholder="搜索姓名或学号"
                class="mb-2 h-8"
                role="combobox"
                aria-autocomplete="list"
                :aria-expanded="studentPickerOpen"
                aria-controls="constraint-student-options"
                :aria-activedescendant="activeOptionId"
                @keydown="onPickerKeydown"
              />
              <div
                id="constraint-student-options"
                class="max-h-60 overflow-y-auto"
                role="listbox"
                aria-label="学生名单"
              >
                <button
                  v-for="(student, index) in filteredStudents"
                  :id="`constraint-student-${student.id}`"
                  :key="student.id"
                  type="button"
                  role="option"
                  :aria-selected="index === activeOptionIndex"
                  class="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-sm"
                  :class="index === activeOptionIndex ? 'bg-accent' : 'hover:bg-accent'"
                  @click="chooseStudent(student.id)"
                  @mouseenter="activeOptionIndex = index"
                >
                  <span>{{ student.name }}</span>
                  <span class="text-xs text-muted-foreground">{{
                    student.studentNo || "无学号"
                  }}</span>
                </button>
                <p
                  v-if="filteredStudents.length === 0"
                  class="px-2 py-3 text-sm text-muted-foreground"
                >
                  没有匹配的学生
                </p>
              </div>
            </PopoverContent>
          </Popover>
          <p v-if="!props.studentId" class="text-xs text-muted-foreground">
            切换学生会载入该生已保存的限制。
          </p>
        </div>

        <div class="grid gap-1.5">
          <Label class="text-xs">事由 / 备注</Label>
          <Input v-model="reason" placeholder="例如：视力矫正需要前排" />
        </div>

        <div class="grid gap-1.5">
          <Label class="text-xs">固定座位</Label>
          <select
            :value="fixedSeatValue"
            class="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
            @change="onFixedSeatChange"
          >
            <option value="none">不固定</option>
            <option
              v-for="seat in seats"
              :key="`r${seat.row}c${seat.col}`"
              :value="`r${seat.row}c${seat.col}`"
            >
              第 {{ seat.row }} 排第 {{ seat.col }} 列 · {{ formatScore(seat.score) }} 分
            </option>
          </select>
          <div class="flex items-center gap-2">
            <Button size="sm" variant="outline" @click="pickingSeat = !pickingSeat">
              {{ pickingSeat ? "收起棋盘" : "在棋盘上点选" }}
            </Button>
            <span v-if="fixedSeatId" class="text-xs text-muted-foreground">
              已锁定：{{ lockedSeatLabel }}
            </span>
          </div>
          <div
            v-if="pickingSeat && classState"
            class="max-h-80 overflow-auto rounded-md border p-2"
          >
            <BoardGrid
              :board="classState.board"
              :selected-seat-id="fixedSeatId"
              interactive
              @cell-click="pickSeat"
            />
          </div>
          <p class="text-xs text-muted-foreground">
            固定座位会从公共池移除，其他学生不再竞争该座位。
          </p>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div class="grid gap-1.5">
            <Label class="text-xs">行区间（起）</Label>
            <Input v-model="rowMin" type="number" min="1" max="20" placeholder="不限" />
          </div>
          <div class="grid gap-1.5">
            <Label class="text-xs">行区间（止）</Label>
            <Input v-model="rowMax" type="number" min="1" max="20" placeholder="不限" />
          </div>
          <div class="grid gap-1.5">
            <Label class="text-xs">列区间（起）</Label>
            <Input v-model="colMin" type="number" min="1" max="20" placeholder="不限" />
          </div>
          <div class="grid gap-1.5">
            <Label class="text-xs">列区间（止）</Label>
            <Input v-model="colMax" type="number" min="1" max="20" placeholder="不限" />
          </div>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div class="grid gap-1.5">
            <Label class="text-xs">座位分值区间（低）</Label>
            <select
              v-model="scoreMin"
              class="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
            >
              <option value="">不限</option>
              <option v-for="score in SEAT_SCORE_VALUES" :key="score" :value="String(score)">
                {{ formatScore(score) }}
              </option>
            </select>
          </div>
          <div class="grid gap-1.5">
            <Label class="text-xs">座位分值区间（高）</Label>
            <select
              v-model="scoreMax"
              class="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
            >
              <option value="">不限</option>
              <option v-for="score in SEAT_SCORE_VALUES" :key="score" :value="String(score)">
                {{ formatScore(score) }}
              </option>
            </select>
          </div>
        </div>

        <Alert
          v-if="scoreMin !== '' || scoreMax !== ''"
          class="border-emerald-300 bg-emerald-50 text-emerald-900"
        >
          <Info />
          <AlertDescription class="text-emerald-900">
            已设置分值区间，本轮排座将自动忽略该生的累计好坏分值条件。
          </AlertDescription>
        </Alert>

        <div class="flex items-center justify-between rounded-md border p-3">
          <div class="grid gap-0.5">
            <Label class="text-sm">本轮不累计幸运分</Label>
            <span class="text-xs text-muted-foreground"
              >用于特殊照顾，本轮坐哪都不改变累计分。</span
            >
          </div>
          <Switch v-model="ignoreScoreInCum" />
        </div>

        <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
      </div>

      <DialogFooter class="gap-2">
        <Button
          v-if="currentConstraint"
          variant="outline"
          class="mr-auto text-destructive"
          @click="removeOpen = true"
        >
          移除限制
        </Button>
        <Button variant="outline" @click="emit('update:open', false)">取消</Button>
        <Button :disabled="busy" @click="submit">保存</Button>
      </DialogFooter>

      <AlertDialog v-model:open="removeOpen">
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>移除该学生的个性化限制？</AlertDialogTitle>
            <AlertDialogDescription>
              移除后该生本轮重新受幸运度上下限约束，固定座位和分值区间也会一并失效。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              class="bg-destructive text-white hover:bg-destructive/90"
              @click="remove"
            >
              确认移除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DialogContent>
  </Dialog>
</template>
