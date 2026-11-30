<script setup lang="ts">
import { storeToRefs } from "pinia";
import { computed, ref } from "vue";
import { toast } from "vue-sonner";

import BoardGrid from "@/components/business/BoardGrid.vue";
import ConstraintDialog from "@/components/business/ConstraintDialog.vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatScore, luckDirectionLabel } from "@/lib/format";
import { useSeatStore } from "@/stores/seat";
import { AlertTriangle, Pencil, Plus, SlidersHorizontal, Trash2 } from "@lucide/vue";
import type { StudentConstraint } from "@seat/core";
import {
  candidateSeatsForConstraint,
  conflictsWithLuckDirection,
  describeConstraint,
  isLuckExempt,
  luckDirectionForStudent,
} from "@seat/core";

const store = useSeatStore();
const { classState, activeStudents, luckPreview, constraintByStudent } = storeToRefs(store);

const dialogOpen = ref(false);
const dialogStudentId = ref<string | undefined>();
/** 右侧棋盘实时预览：当前选中的那条限制 */
const previewStudentId = ref("");

async function applyLimits(nextUpper: number, nextLower: number): Promise<void> {
  try {
    await store.setLuckLimits(nextUpper, nextLower);
  } catch (cause) {
    // 输入框允许中途是空串/半截数字，校验失败时保留旧值并提示，不落盘非法配置
    toast.error(cause instanceof Error ? cause.message : "容忍度不合法");
  }
}

const upper = computed({
  get: () => classState.value?.config.luckUpperLimit ?? 4,
  set: (value: number) => {
    if (!Number.isFinite(value)) return;

    const lower = classState.value?.config.luckLowerLimit ?? -4;

    void applyLimits(value, lower);
  },
});
const lower = computed({
  get: () => classState.value?.config.luckLowerLimit ?? -4,
  set: (value: number) => {
    if (!Number.isFinite(value)) return;

    const currentUpper = classState.value?.config.luckUpperLimit ?? 4;

    void applyLimits(currentUpper, value);
  },
});

const constraintRows = computed(() =>
  classState.value
    ? classState.value.constraints.map((constraint) => ({
        constraint,
        student: classState.value?.students.find((item) => item.id === constraint.studentId),
      }))
    : [],
);

/** 分值区间 / 固定座位会豁免幸运度：单独用绿色提示列出，避免老师以为规则没生效 */
const exemptRows = computed(() =>
  constraintRows.value.filter(
    (row) =>
      row.constraint.fixedSeatId != null ||
      row.constraint.scoreMin != null ||
      row.constraint.scoreMax != null,
  ),
);

const conflictRows = computed(() => {
  if (!classState.value) return [];

  const limits = {
    upperLimit: classState.value.config.luckUpperLimit,
    lowerLimit: classState.value.config.luckLowerLimit,
  };

  return classState.value.constraints.flatMap((constraint) => {
    if (isLuckExempt(constraint)) return [];

    const student = classState.value?.students.find((item) => item.id === constraint.studentId);

    if (!student) return [];

    const direction = luckDirectionForStudent(student, constraint, limits);

    if (direction === "NONE" || !conflictsWithLuckDirection(constraint, direction)) return [];

    return [{ student, constraint, direction }];
  });
});

function setSymmetry(value: number): void {
  void store.setLuckLimits(Math.abs(value), -Math.abs(value));
}

function editConstraint(studentId: string): void {
  dialogStudentId.value = studentId;
  dialogOpen.value = true;
}

function addConstraint(): void {
  dialogStudentId.value = undefined;
  dialogOpen.value = true;
}

async function removeConstraint(constraint: StudentConstraint): Promise<void> {
  const removed = await store.removeConstraint(constraint.studentId);

  if (removed) toast.success("已移除限制");
}

const previewRow = computed(() =>
  constraintRows.value.find((row) => row.constraint.studentId === previewStudentId.value),
);

/** 别人锁定的固定座位会从公共池移走，预览时必须扣除，否则会高亮实际抢不到的座位 */
const reservedByOthers = computed(() => {
  const studentId = previewRow.value?.constraint.studentId;
  const reserved = new Set<string>();

  for (const item of classState.value?.constraints ?? []) {
    if (item.studentId !== studentId && item.fixedSeatId) reserved.add(item.fixedSeatId);
  }

  return reserved;
});

/** 该生本轮的可选座位（固定座位/行列区间/分值区间取交集），用于右侧绿色高亮 */
const previewSeatIds = computed(() => {
  const constraint = previewRow.value?.constraint;

  if (!constraint || !classState.value) return new Set<string>();

  return new Set(
    candidateSeatsForConstraint(constraint, classState.value.board)
      .map((seat) => `r${seat.row}c${seat.col}`)
      .filter((seatId) => !reservedByOthers.value.has(seatId)),
  );
});

function focusConstraint(studentId: string): void {
  previewStudentId.value = studentId;
}

function studentName(studentId: string): string {
  return classState.value?.students.find((student) => student.id === studentId)?.name ?? studentId;
}

function constraintDescription(constraint: StudentConstraint): string {
  return classState.value ? describeConstraint(constraint, classState.value.board) : "";
}
</script>

<template>
  <div class="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
    <div class="grid content-start gap-4">
      <Card>
        <CardHeader class="gap-1">
          <CardTitle class="flex items-center gap-2 text-base">
            <SlidersHorizontal class="size-4" />
            幸运度容忍度
          </CardTitle>
          <CardDescription>
            累计分达到上限必须坐负分座，达到下限必须坐正分座；0 分座位不算任一方向。
          </CardDescription>
        </CardHeader>
        <CardContent class="grid gap-3">
          <div class="grid grid-cols-2 gap-3">
            <div class="grid gap-1.5">
              <Label class="text-xs">上限（达到必须坐负分座）</Label>
              <Input v-model.number="upper" type="number" :min="1" />
            </div>
            <div class="grid gap-1.5">
              <Label class="text-xs">下限（达到必须坐正分座）</Label>
              <Input v-model.number="lower" type="number" :max="-1" />
            </div>
          </div>
          <div class="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" @click="setSymmetry(3)">对称 ±3</Button>
            <Button size="sm" variant="outline" @click="setSymmetry(4)">对称 ±4</Button>
            <Button size="sm" variant="outline" @click="setSymmetry(5)">对称 ±5</Button>
          </div>
          <div class="flex items-center justify-between rounded-md border p-3">
            <div class="grid gap-0.5">
              <Label class="text-sm">特殊照顾本轮不累计</Label>
              <span class="text-xs text-muted-foreground">
                打开后，所有设置了个性化限制的学生本轮不累计幸运分。
              </span>
            </div>
            <Switch
              :model-value="classState?.config.constrainedStudentsSkipAccumulation ?? false"
              @update:model-value="(value) => store.setSkipAccumulation(Boolean(value))"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader class="gap-1">
          <CardTitle class="text-base">本轮触发预览</CardTitle>
          <CardDescription>共 {{ luckPreview.length }} 人需要按方向排座。</CardDescription>
        </CardHeader>
        <CardContent class="grid gap-2">
          <div
            v-for="item in luckPreview"
            :key="item.student.id"
            class="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
          >
            <span class="truncate">
              {{ item.student.name }}
              <span class="text-xs text-muted-foreground">
                {{ formatScore(item.student.cumulativeScore) }}
              </span>
            </span>
            <Badge :variant="item.direction === 'FORCE_NEGATIVE' ? 'destructive' : 'secondary'">
              {{ luckDirectionLabel(item.direction) }}
            </Badge>
          </div>
          <p v-if="luckPreview.length === 0" class="py-6 text-center text-sm text-muted-foreground">
            当前没有人触发幸运度规则。
          </p>
        </CardContent>
      </Card>
    </div>

    <Card>
      <CardHeader class="flex-row items-center justify-between gap-2">
        <div class="grid gap-1">
          <CardTitle class="text-base">个性化限制</CardTitle>
          <CardDescription>
            固定座位与分值区间会豁免幸运度；仅行列区间仍受幸运度约束。
          </CardDescription>
        </div>
        <Button size="sm" @click="addConstraint">
          <Plus />
          添加限制
        </Button>
      </CardHeader>
      <CardContent class="grid gap-3">
        <div
          v-for="row in conflictRows"
          :key="row.student.id"
          class="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
        >
          <AlertTriangle class="mt-0.5 size-4 shrink-0" />
          <span>
            {{ row.student.name }} 的{{ constraintDescription(row.constraint) }}里没有
            {{ row.direction === "FORCE_NEGATIVE" ? "负分" : "正分" }}座位，本轮可能降级排座。
          </span>
        </div>

        <div
          v-if="exemptRows.length > 0"
          class="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900"
        >
          <span class="font-medium">以下学生本轮豁免幸运度上下限：</span>
          {{ exemptRows.map((row) => row.student?.name ?? row.constraint.studentId).join("、") }}
          （设置了固定座位或分值区间；检查通过后仍会参与排座，只是不再强制落负分/正分座）。
        </div>

        <div class="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead class="w-32">学生</TableHead>
                <TableHead class="w-48">限制</TableHead>
                <TableHead>事由</TableHead>
                <TableHead class="w-32">幸运度</TableHead>
                <TableHead class="w-24">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow
                v-for="row in constraintRows"
                :key="row.constraint.studentId"
                class="cursor-pointer"
                :class="
                  previewStudentId === row.constraint.studentId
                    ? 'bg-accent/60'
                    : 'hover:bg-accent/30'
                "
                @click="focusConstraint(row.constraint.studentId)"
              >
                <TableCell class="font-medium">
                  {{ row.student?.name ?? studentName(row.constraint.studentId) }}
                </TableCell>
                <TableCell class="text-xs">{{ constraintDescription(row.constraint) }}</TableCell>
                <TableCell class="text-xs text-muted-foreground">
                  {{ row.constraint.reason || "—" }}
                </TableCell>
                <TableCell>
                  <Badge v-if="isLuckExempt(row.constraint)" variant="secondary">已豁免</Badge>
                  <Badge v-else variant="outline">受约束</Badge>
                </TableCell>
                <TableCell>
                  <div class="flex gap-1">
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="编辑限制"
                      @click="editConstraint(row.constraint.studentId)"
                    >
                      <Pencil />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="移除限制"
                      @click="removeConstraint(row.constraint)"
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
              <TableRow v-if="constraintRows.length === 0">
                <TableCell colspan="5" class="py-10 text-center text-sm text-muted-foreground">
                  暂无个性化限制。需要固定座位、限定行列或分值区间时再添加。
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>

        <p class="text-xs text-muted-foreground">
          在班 {{ activeStudents.length }} 人，其中 {{ constraintByStudent.size }} 人有个性化限制。
        </p>

        <div v-if="classState" class="grid gap-2 rounded-md border p-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-sm font-medium">
              <template v-if="previewRow">
                {{ previewRow.student?.name ?? studentName(previewRow.constraint.studentId) }}
                的可选座位
              </template>
              <template v-else>棋盘点选预览</template>
            </span>
            <span v-if="previewRow" class="text-xs text-muted-foreground">
              绿色描边 = 可选（{{ previewSeatIds.size }} 个），点表格任意一行切换
            </span>
            <span v-else class="text-xs text-muted-foreground">点上面表格里的学生查看可选座位</span>
          </div>
          <div class="overflow-x-auto">
            <BoardGrid
              class="min-w-[720px]"
              :board="classState.board"
              :highlighted-seat-ids="previewSeatIds"
            />
          </div>
        </div>
      </CardContent>
    </Card>

    <ConstraintDialog
      v-model:open="dialogOpen"
      :student-id="dialogStudentId"
      @saved="dialogStudentId = undefined"
    />
  </div>
</template>
