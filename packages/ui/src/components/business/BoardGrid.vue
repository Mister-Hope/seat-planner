<script setup lang="ts">
import { computed } from "vue";

import { formatScore, seatScoreClass } from "@/lib/format";
import type { ClassroomBoard, SeatCell } from "@seat/core";

interface AssignmentView {
  name: string;
  studentNo: string;
  seatScore: number;
  /** 限制/补偿标签（如「限制」「补偿」），只在结果视图里用 */
  badge?: string;
}

const props = defineProps<{
  board: ClassroomBoard;
  assignments?: Map<string, AssignmentView>;
  interactive?: boolean;
  /** 高亮选中的座位（个性化限制里点选固定座位用） */
  selectedSeatId?: string;
  /** 高亮一组候选座位（Step3 右侧实时预览某条限制的可选范围） */
  highlightedSeatIds?: Set<string>;
}>();

const emit = defineEmits<{
  cellDown: [cell: SeatCell, event: MouseEvent];
  cellEnter: [cell: SeatCell, event: MouseEvent];
  /** 点选（区别于按下：滚动/拖拽不会触发，适合在可滚动容器里选座位） */
  cellClick: [cell: SeatCell, event: MouseEvent];
}>();

const gridStyle = computed(() => ({
  gridTemplateColumns: `repeat(${props.board.cols}, minmax(0, 1fr))`,
}));

function assignmentAt(cell: SeatCell): AssignmentView | undefined {
  return props.assignments?.get(`r${cell.row}c${cell.col}`);
}

/** 悬浮提示：坐标 + 分值（Step2 涂抹时用来核对格子）。 */
function cellTitle(cell: SeatCell): string {
  return `第 ${cell.row} 排 · 第 ${cell.col} 列 · ${cell.isSeat ? formatScore(cell.score) : "过道"}`;
}

function onDown(cell: SeatCell, event: MouseEvent): void {
  if (props.interactive !== true) return;

  emit("cellDown", cell, event);
}

function onEnter(cell: SeatCell, event: MouseEvent): void {
  if (props.interactive !== true) return;

  emit("cellEnter", cell, event);
}

function onClick(cell: SeatCell, event: MouseEvent): void {
  if (props.interactive !== true) return;

  emit("cellClick", cell, event);
}
</script>

<template>
  <div class="grid gap-2">
    <div
      v-if="board.podium === 'top'"
      class="mx-auto rounded-md bg-slate-200 px-8 py-2 text-center text-xs font-semibold tracking-[0.5em] text-slate-700"
    >
      讲 台
    </div>

    <div class="grid gap-1.5" :style="gridStyle">
      <div
        v-for="cell in board.cells"
        :key="`${cell.row}-${cell.col}`"
        class="flex min-h-16 select-none flex-col items-center justify-center rounded-md border p-1 text-center text-[11px] leading-tight transition-colors"
        :title="cellTitle(cell)"
        :class="[
          cell.isSeat
            ? seatScoreClass(cell.score)
            : 'border-dashed border-muted-foreground/30 bg-muted/40 text-muted-foreground',
          interactive ? 'cursor-crosshair hover:ring-2 hover:ring-primary/40' : '',
          selectedSeatId === `r${cell.row}c${cell.col}` ? 'ring-2 ring-primary ring-offset-1' : '',
          highlightedSeatIds?.has(`r${cell.row}c${cell.col}`)
            ? 'ring-2 ring-emerald-500 ring-inset'
            : '',
        ]"
        @pointerdown="onDown(cell, $event)"
        @pointerenter="onEnter(cell, $event)"
        @click="onClick(cell, $event)"
      >
        <template v-if="cell.isSeat">
          <template v-if="assignmentAt(cell)">
            <span class="font-semibold">{{ assignmentAt(cell)?.name }}</span>
            <span class="text-[10px] opacity-80">{{ assignmentAt(cell)?.studentNo || "—" }}</span>
            <span class="text-[10px] opacity-70">{{ formatScore(cell.score) }}</span>
            <span
              v-if="assignmentAt(cell)?.badge"
              class="mt-0.5 rounded bg-white/70 px-1 text-[9px] font-medium text-slate-700"
            >
              {{ assignmentAt(cell)?.badge }}
            </span>
          </template>
          <span v-else class="font-medium opacity-70">{{ formatScore(cell.score) }}</span>
        </template>
        <span v-else class="text-[10px]">过道</span>
      </div>
    </div>

    <div
      v-if="board.podium === 'bottom'"
      class="mx-auto rounded-md bg-slate-200 px-8 py-2 text-center text-xs font-semibold tracking-[0.5em] text-slate-700"
    >
      讲 台
    </div>

    <div class="flex justify-between text-[11px] text-muted-foreground">
      <span>第 1 排</span>
      <span>第 {{ board.rows }} 排 · 共 {{ board.cols }} 列</span>
    </div>
  </div>
</template>
