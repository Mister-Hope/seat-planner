<script setup lang="ts">
import { storeToRefs } from "pinia";
import { ref } from "vue";
import { toast } from "vue-sonner";

import type { SessionRecord } from "@/adapters";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { formatDateTime } from "@/lib/format";
import { exportSeatSheetXlsx } from "@/lib/print-export";
import { useSeatStore } from "@/stores/seat";
import { AlertTriangle, FileSpreadsheet, History, RotateCcw } from "@lucide/vue";

import CredentialCard from "./CredentialCard.vue";

defineProps<{ open: boolean }>();
const emit = defineEmits<{ "update:open": [value: boolean] }>();

const store = useSeatStore();
const { sessions, latestSession } = storeToRefs(store);

const undoOpen = ref(false);
const selected = ref<SessionRecord | null>(null);

async function exportSession(session: SessionRecord): Promise<void> {
  const state = store.classState;

  if (!state) return;

  try {
    await exportSeatSheetXlsx({
      config: state.config,
      board: state.board,
      plan: session.plan,
      credential: session.credential,
    });
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : "导出失败");
  }
}

async function undo(): Promise<void> {
  await store.undoLatest();
  undoOpen.value = false;
  toast.success("已撤销最近一轮，累计分已回滚");
}
</script>

<template>
  <Sheet :open="open" @update:open="emit('update:open', $event)">
    <SheetContent class="w-full overflow-y-auto sm:max-w-xl">
      <SheetHeader>
        <SheetTitle class="flex items-center gap-2">
          <History class="size-4" />
          排座历史
        </SheetTitle>
        <SheetDescription>
          每轮确认后都会留档，可回看凭证、重导出座位表；撤销仅支持最近一轮。
        </SheetDescription>
      </SheetHeader>

      <div class="grid gap-3 px-4 pb-8">
        <Button
          v-if="latestSession"
          variant="outline"
          class="justify-start text-destructive"
          @click="undoOpen = true"
        >
          <RotateCcw />
          撤销最近一轮（第 {{ latestSession.round }} 轮）
        </Button>

        <div v-for="session in sessions" :key="session.id" class="grid gap-2 rounded-lg border p-3">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-medium">第 {{ session.round }} 轮</span>
            <Badge variant="outline">{{ formatDateTime(session.createdAt) }}</Badge>
            <Badge :variant="session.credential.authority === 'worker' ? 'default' : 'secondary'">
              {{ session.credential.authority === "worker" ? "权威签章" : "本地签发" }}
            </Badge>
            <span class="ml-auto font-mono text-xs">{{ session.credential.shortCode }}</span>
          </div>
          <p class="text-xs text-muted-foreground">
            {{ session.plan.assignments.length }} 人 · 降级警告
            {{ session.plan.warnings.length }} 条
          </p>
          <div class="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" @click="selected = session">查看详情</Button>
            <Button size="sm" variant="outline" @click="exportSession(session)">
              <FileSpreadsheet />
              重导出
            </Button>
          </div>

          <CredentialCard v-if="selected?.id === session.id" :credential="session.credential" />
        </div>

        <p v-if="sessions.length === 0" class="py-10 text-center text-sm text-muted-foreground">
          还没有排座记录。完成第 4 步并确认采纳后会出现在这里。
        </p>

        <Button v-if="selected" variant="ghost" @click="selected = null">收起详情</Button>
      </div>

      <AlertDialog v-model:open="undoOpen">
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle class="flex items-center gap-2">
              <AlertTriangle class="size-4 text-destructive" />
              撤销第 {{ latestSession?.round }} 轮？
            </AlertDialogTitle>
            <AlertDialogDescription>
              这会把本轮座位分从学生累计分中扣回，并删除该轮凭证与历史记录。只支持撤销最近一轮。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              class="bg-destructive text-white hover:bg-destructive/90"
              @click="undo"
            >
              确认撤销
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SheetContent>
  </Sheet>
</template>
