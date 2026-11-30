<script setup lang="ts">
import { storeToRefs } from "pinia";
import { computed, ref } from "vue";

import BoardGrid from "@/components/business/BoardGrid.vue";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatScore, seatScoreClass } from "@/lib/format";
import { useSeatStore } from "@/stores/seat";
import { Brush, Rows3, Undo2 } from "@lucide/vue";
import type { ClassroomBoard, SeatCell, SeatScore } from "@seat/core";

type PaintMode = "aisle" | SeatScore;

const store = useSeatStore();
const { classState, availableSeatCount, activeStudents, distribution } = storeToRefs(store);

const paintMode = ref<PaintMode>(0);
const anchor = ref<{ row: number; col: number } | null>(null);
const lastCell = ref<{ row: number; col: number } | null>(null);
const painting = ref(false);
const shiftMode = ref(false);
const rowDraft = ref(0);
const colDraft = ref(0);

const board = computed<ClassroomBoard | null>(() => classState.value?.board ?? null);
const paintOptions: readonly PaintMode[] = ["aisle", -2, -1, 0, 1, 2];

if (classState.value) {
  rowDraft.value = classState.value.config.rows;
  colDraft.value = classState.value.config.cols;
}

function paintValue(): { isSeat: boolean; score: SeatScore } {
  return paintMode.value === "aisle"
    ? { isSeat: false, score: 0 }
    : { isSeat: true, score: paintMode.value };
}

function paintLabel(mode: PaintMode): string {
  return mode === "aisle" ? "过道" : formatScore(mode);
}

function seatCount(mode: PaintMode): number {
  return mode === "aisle" ? 0 : (distribution.value[mode] ?? 0);
}

function onCellDown(cell: SeatCell, event: MouseEvent): void {
  anchor.value = { row: cell.row, col: cell.col };
  lastCell.value = { row: cell.row, col: cell.col };
  painting.value = true;
  shiftMode.value = event.shiftKey;

  if (!event.shiftKey) void store.paint(anchor.value, anchor.value, paintValue());
}

function onCellEnter(cell: SeatCell, event: MouseEvent): void {
  if (!painting.value) return;

  lastCell.value = { row: cell.row, col: cell.col };

  if (shiftMode.value || event.shiftKey) return;

  void store.paint(
    { row: cell.row, col: cell.col },
    { row: cell.row, col: cell.col },
    paintValue(),
  );
}

function finishPaint(): void {
  if (!painting.value) return;

  if (shiftMode.value && anchor.value && lastCell.value) {
    void store.paint(anchor.value, lastCell.value, paintValue());
  }

  painting.value = false;
  anchor.value = null;
}

function applySize(): void {
  if (!board.value) return;

  const rows = Math.min(20, Math.max(1, Math.round(rowDraft.value)));
  const cols = Math.min(20, Math.max(1, Math.round(colDraft.value)));

  rowDraft.value = rows;
  colDraft.value = cols;
  void store.setBoardSize(rows, cols);
}

function stepSize(kind: "rows" | "cols", delta: number): void {
  if (kind === "rows") rowDraft.value = Math.min(20, Math.max(1, rowDraft.value + delta));
  else colDraft.value = Math.min(20, Math.max(1, colDraft.value + delta));

  applySize();
}
</script>

<template>
  <div
    v-if="board"
    class="grid gap-4 xl:grid-cols-[280px_minmax(0,1fr)]"
    @pointerup="finishPaint"
    @pointerleave="finishPaint"
  >
    <div class="grid content-start gap-4">
      <Card>
        <CardHeader class="gap-1">
          <CardTitle class="flex items-center gap-2 text-base">
            <Rows3 class="size-4" />
            教室尺寸
          </CardTitle>
          <CardDescription>行、列各 1~20，调整时保留重叠区域的分值。</CardDescription>
        </CardHeader>
        <CardContent class="grid gap-3">
          <div class="grid gap-1.5">
            <Label class="text-xs">行数</Label>
            <div class="flex gap-2">
              <Button variant="outline" size="icon" @click="stepSize('rows', -1)">−</Button>
              <Input
                v-model.number="rowDraft"
                type="number"
                min="1"
                max="20"
                class="text-center"
                @change="applySize"
              />
              <Button variant="outline" size="icon" @click="stepSize('rows', 1)">+</Button>
            </div>
          </div>
          <div class="grid gap-1.5">
            <Label class="text-xs">列数</Label>
            <div class="flex gap-2">
              <Button variant="outline" size="icon" @click="stepSize('cols', -1)">−</Button>
              <Input
                v-model.number="colDraft"
                type="number"
                min="1"
                max="20"
                class="text-center"
                @change="applySize"
              />
              <Button variant="outline" size="icon" @click="stepSize('cols', 1)">+</Button>
            </div>
          </div>
          <div class="grid gap-1.5">
            <Label class="text-xs">讲台方向</Label>
            <div class="grid grid-cols-2 gap-2">
              <Button
                :variant="board.podium === 'top' ? 'default' : 'outline'"
                size="sm"
                @click="store.setPodium('top')"
              >
                讲台在上
              </Button>
              <Button
                :variant="board.podium === 'bottom' ? 'default' : 'outline'"
                size="sm"
                @click="store.setPodium('bottom')"
              >
                讲台在下
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader class="gap-1">
          <CardTitle class="flex items-center gap-2 text-base">
            <Brush class="size-4" />
            画笔
          </CardTitle>
          <CardDescription>按住拖动连续涂抹；按住 Shift 拖出矩形框选。</CardDescription>
        </CardHeader>
        <CardContent class="grid gap-3">
          <div class="grid grid-cols-3 gap-2">
            <Button
              v-for="mode in paintOptions"
              :key="String(mode)"
              size="sm"
              variant="outline"
              class="h-14 flex-col gap-0"
              :class="paintMode === mode ? 'border-primary ring-2 ring-primary/40' : ''"
              @click="paintMode = mode"
            >
              <span v-if="mode === 'aisle'" class="text-xs">过道</span>
              <span v-else class="text-sm font-semibold">{{ paintLabel(mode) }}</span>
              <span v-if="mode !== 'aisle'" class="text-[10px] opacity-70">
                {{ seatCount(mode) }} 个
              </span>
            </Button>
          </div>
          <p class="text-xs text-muted-foreground">
            <Undo2 class="mr-1 inline size-3" />
            单次涂抹立即保存；误操作可撤销最近一轮排座，但棋盘修改需手动改回。
          </p>
        </CardContent>
      </Card>
    </div>

    <Card>
      <CardHeader class="gap-1">
        <CardTitle class="text-base">座位分值</CardTitle>
        <CardDescription>
          可用座位 {{ availableSeatCount }} 个 · 在班学生 {{ activeStudents.length }} 人
          <span v-if="activeStudents.length > availableSeatCount" class="ml-2 text-destructive">
            座位不足，请增加可用座位
          </span>
        </CardDescription>
      </CardHeader>
      <CardContent class="overflow-x-auto">
        <BoardGrid :board="board" interactive @cell-down="onCellDown" @cell-enter="onCellEnter" />
        <div class="mt-4 flex flex-wrap gap-2 text-xs text-muted-foreground">
          <span
            v-for="mode in paintOptions"
            :key="String(mode)"
            class="rounded border px-2 py-1"
            :class="mode === 'aisle' ? 'border-dashed' : seatScoreClass(mode as SeatScore)"
          >
            {{ paintLabel(mode) }}：{{ mode === "aisle" ? "不排座" : `${seatCount(mode)} 个` }}
          </span>
        </div>
      </CardContent>
    </Card>
  </div>
</template>
