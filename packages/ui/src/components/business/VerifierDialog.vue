<script setup lang="ts">
import { computed, ref } from "vue";
import { toast } from "vue-sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { decodeAnyCredentialString } from "@/lib/credential-string";
import { readFileAsText } from "@/lib/download";
import { formatDateTime } from "@/lib/format";
import { CheckCircle2, FileCheck2, ShieldCheck, Upload, XCircle } from "@lucide/vue";
import type { CanonicalPayload, ClassroomBoard, SeatPackage, SeatingCredential } from "@seat/core";
import { createBoard, verifyCredential, verifySeatPackage } from "@seat/core";

import BoardGrid from "./BoardGrid.vue";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ "update:open": [value: boolean] }>();

const text = ref("");
const checks = ref<{ id: string; label: string; passed: boolean; detail: string }[]>([]);
const payload = ref<CanonicalPayload | null>(null);
const verifying = ref(false);
const fileName = ref("");
const fileInput = ref<HTMLInputElement | null>(null);

const ok = computed(() => checks.value.length > 0 && checks.value.every((item) => item.passed));

const board = computed<ClassroomBoard | null>(() => {
  if (!payload.value) return null;

  const rows = Math.max(...payload.value.seats.map((seat) => seat.row), 1);
  const cols = Math.max(...payload.value.seats.map((seat) => seat.col), 1);
  const seatMap = new Map(payload.value.seats.map((seat) => [seat.seatId, seat]));
  const next = createBoard(rows, cols, "top");

  next.cells = next.cells.map((cell) => {
    const seat = seatMap.get(`r${cell.row}c${cell.col}`);

    return seat
      ? { ...cell, isSeat: true, score: cell.score }
      : { ...cell, isSeat: false, score: 0 };
  });

  for (const seat of payload.value.seats) {
    const index = (seat.row - 1) * cols + (seat.col - 1);
    const cell = next.cells[index];

    if (cell)
      next.cells[index] = {
        ...cell,
        isSeat: true,
        score: seat.score as ClassroomBoard["cells"][number]["score"],
      };
  }

  return next;
});

const assignmentMap = computed(() => {
  const map = new Map<string, { name: string; studentNo: string; seatScore: number }>();

  for (const item of payload.value?.assignments ?? []) {
    map.set(item.seatId, { name: item.name, studentNo: item.studentNo, seatScore: item.seatScore });
  }

  return map;
});

function isSeatPackage(value: unknown): value is SeatPackage {
  return (
    typeof value === "object" &&
    value != null &&
    (value as { format?: unknown }).format === "seat-package"
  );
}

function reset(): void {
  text.value = "";
  checks.value = [];
  payload.value = null;
  fileName.value = "";
}

async function verifyInput(raw: string): Promise<void> {
  verifying.value = true;
  checks.value = [];
  payload.value = null;

  try {
    // 兼容「Base64 便携凭证串」：老师从聊天窗口复制过来常常是这一串
    // 支持压缩凭证串（二维码内容）、普通 Base64 凭证串和裸 JSON 三种形式
    const parsed: unknown = JSON.parse((await decodeAnyCredentialString(raw)) ?? raw);

    if (typeof parsed !== "object" || parsed == null) throw new Error("不是合法的 JSON");

    const result = isSeatPackage(parsed)
      ? await verifySeatPackage(parsed)
      : await verifyCredential(parsed as SeatingCredential);

    checks.value = result.checks;
    payload.value = result.payload;
  } catch (cause) {
    if (cause instanceof SyntaxError) {
      toast.error("无法识别这段内容：请粘贴 .seatpkg、凭证 JSON 或 Base64 凭证串");
    } else {
      toast.error(cause instanceof Error ? cause.message : "凭证格式不正确");
    }
  } finally {
    verifying.value = false;
  }
}

async function verifyText(): Promise<void> {
  if (text.value.trim().length === 0) {
    toast.error("请粘贴 Base64 凭证串 / 凭证 JSON，或导入 .seatpkg");
    return;
  }

  await verifyInput(text.value);
}

async function onFile(files: FileList | null): Promise<void> {
  const file = files?.[0];

  if (!file) return;

  fileName.value = file.name;

  try {
    const raw = await readFileAsText(file);

    text.value = raw;
    await verifyInput(raw);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "读取文件失败，请重试");
  }
}

async function pasteFromClipboard(): Promise<void> {
  try {
    const clipboard = await navigator.clipboard.readText();

    text.value = clipboard;
    await verifyText();
  } catch {
    toast.error("无法读取剪贴板，请手动粘贴");
  }
}
</script>

<template>
  <Dialog :open="props.open" @update:open="emit('update:open', $event)">
    <DialogContent class="sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2">
          <ShieldCheck class="size-4" />
          校验排座凭证
        </DialogTitle>
        <DialogDescription>
          粘贴 Base64 凭证串 / 凭证 JSON，或导入 .seatpkg / .json。校验会重算 SHA-256、检查 Ed25519
          签名、时间戳与棋盘一致性。
        </DialogDescription>
      </DialogHeader>

      <div class="grid max-h-[70vh] gap-3 overflow-y-auto pr-1">
        <div class="grid gap-1.5">
          <Label class="text-xs">凭证内容</Label>
          <textarea
            v-model="text"
            rows="6"
            class="w-full rounded-md border border-input bg-transparent p-2 font-mono text-xs"
            placeholder="粘贴 Base64 凭证串、凭证 JSON，或 .seatpkg 内容"
          />
          <div class="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" @click="fileInput?.click()">
              <Upload />
              导入文件
            </Button>
            <Button size="sm" variant="outline" @click="pasteFromClipboard">从剪贴板粘贴</Button>
            <Button size="sm" variant="outline" @click="reset">清空</Button>
            <Button size="sm" :disabled="verifying" @click="verifyText">
              <FileCheck2 />
              开始校验
            </Button>
            <span v-if="fileName" class="self-center text-xs text-muted-foreground">{{
              fileName
            }}</span>
          </div>
          <input
            ref="fileInput"
            type="file"
            class="hidden"
            accept=".seatpkg,.json"
            @change="(event) => onFile((event.target as HTMLInputElement).files)"
          />
        </div>

        <div v-if="checks.length > 0" class="grid gap-2">
          <div class="flex items-center gap-2">
            <Badge :variant="ok ? 'default' : 'destructive'" class="gap-1">
              <component :is="ok ? CheckCircle2 : XCircle" class="size-3" />
              {{ ok ? "校验通过" : "校验未通过" }}
            </Badge>
            <span class="text-xs text-muted-foreground">{{ checks.length }} 项检查</span>
          </div>
          <div
            v-for="check in checks"
            :key="check.id"
            class="flex items-start gap-2 rounded-md border p-2 text-xs"
            :class="
              check.passed ? 'border-emerald-200 bg-emerald-50' : 'border-rose-200 bg-rose-50'
            "
          >
            <component
              :is="check.passed ? CheckCircle2 : XCircle"
              class="mt-0.5 size-3.5 shrink-0"
              :class="check.passed ? 'text-emerald-600' : 'text-rose-600'"
            />
            <span>
              <span class="font-medium">{{ check.label }}</span>
              <span class="block text-muted-foreground">{{ check.detail }}</span>
            </span>
          </div>
        </div>

        <div v-if="payload" class="grid gap-2">
          <div class="grid gap-1 rounded-md border p-3 text-xs text-muted-foreground">
            <span>
              {{ payload.className }} · 第 {{ payload.round }} 轮 ·
              {{ formatDateTime(payload.timestampIso) }}
            </span>
            <span>上限 {{ payload.luckUpperLimit }} / 下限 {{ payload.luckLowerLimit }}</span>
          </div>
          <BoardGrid v-if="board" :board="board" :assignments="assignmentMap" />
        </div>
      </div>
    </DialogContent>
  </Dialog>
</template>
