<script setup lang="ts">
import { computed } from "vue";

import { formatScore, seatScoreClass } from "@/lib/format";
import type { ClassroomBoard, SeatCell } from "@seat/core";

const props = defineProps<{
  board: ClassroomBoard;
  assignments?: Map<string, { name: string; studentNo: string; seatScore: number }>;
  interactive?: boolean;
}>();

const emit = defineEmits<{
  cellDown: [cell: SeatCell, event: MouseEvent];
  cellEnter: [cell: SeatCell, event: MouseEvent];
}>();

const gridStyle = computed(() => ({
  gridTemplateColumns: `repeat(${props.board.cols}, minmax(0, 1fr))`,
}));

function assignmentAt(
  cell: SeatCell,
): { name: string; studentNo: string; seatScore: number } | undefined {
  return props.assignments?.get(`r${cell.row}c${cell.col}`);
}

function onDown(cell: SeatCell, event: MouseEvent): void {
  if (props.interactive !== true) return;

  emit("cellDown", cell, event);
}

function onEnter(cell: SeatCell, event: MouseEvent): void {
  if (props.interactive !== true) return;

  emit("cellEnter", cell, event);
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
        :class="[
          cell.isSeat
            ? seatScoreClass(cell.score)
            : 'border-dashed border-muted-foreground/30 bg-muted/40 text-muted-foreground',
          interactive ? 'cursor-crosshair hover:ring-2 hover:ring-primary/40' : '',
        ]"
        @pointerdown="onDown(cell, $event)"
        @pointerenter="onEnter(cell, $event)"
      >
        <template v-if="cell.isSeat">
          <template v-if="assignmentAt(cell)">
            <span class="font-semibold">{{ assignmentAt(cell)?.name }}</span>
            <span class="text-[10px] opacity-80">{{ assignmentAt(cell)?.studentNo || "—" }}</span>
            <span class="text-[10px] opacity-70">{{ formatScore(cell.score) }}</span>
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
