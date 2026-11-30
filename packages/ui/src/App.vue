<script setup lang="ts">
import { storeToRefs } from "pinia";
import { defineAsyncComponent, onMounted, ref } from "vue";
import { toast } from "vue-sonner";

import ClassSwitcher from "@/components/business/ClassSwitcher.vue";
import HistorySheet from "@/components/business/HistorySheet.vue";
import VerifierDialog from "@/components/business/VerifierDialog.vue";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperSeparator,
  StepperTitle,
  StepperTrigger,
} from "@/components/ui/stepper";
import { useSeatStore } from "@/stores/seat";
import type { Step } from "@/stores/seat";
import {
  AlertTriangle,
  Armchair,
  History,
  LoaderCircle,
  PackageOpen,
  ShieldCheck,
  Sparkles,
} from "@lucide/vue";

// 四步视图按需加载：首屏只下载当前步骤，其余步骤在切换时再取（顺带把主包压到 500 kB 以下）
const StepRosterView = defineAsyncComponent(() => import("@/views/StepRosterView.vue"));
const StepBoardView = defineAsyncComponent(() => import("@/views/StepBoardView.vue"));
const StepRulesView = defineAsyncComponent(() => import("@/views/StepRulesView.vue"));
const StepSeatView = defineAsyncComponent(() => import("@/views/StepSeatView.vue"));

const store = useSeatStore();
const { ready, step, classState, mutating, initError } = storeToRefs(store);

const historyOpen = ref(false);
const verifierOpen = ref(false);

const steps: { step: Step; title: string; hint: string }[] = [
  { step: 1, title: "学生名单", hint: "导入 Excel 或手动核对" },
  { step: 2, title: "棋盘与标分", hint: "绘制座位、过道与幸运度" },
  { step: 3, title: "规则与限制", hint: "容忍度与个性化照顾" },
  { step: 4, title: "排座与凭证", hint: "生成、确认与归档" },
];

onMounted(async () => {
  await store.initialize();

  if (initError.value) toast.error(initError.value, { duration: 8000 });
});

function importPackage(): void {
  store.goToStep(1);
  store.requestPackageImport();
}
</script>

<template>
  <div class="min-h-screen bg-muted/30">
    <header class="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
      <div class="mx-auto flex max-w-[1400px] flex-wrap items-center gap-3 px-4 py-3">
        <div class="flex items-center gap-2">
          <div class="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground">
            <Armchair class="size-5" />
          </div>
          <div class="leading-tight">
            <h1 class="text-base font-semibold">公平排座</h1>
            <p class="text-xs text-muted-foreground">幸运座位 · 可验证公平</p>
          </div>
        </div>

        <div class="ml-auto flex flex-wrap items-center gap-2">
          <ClassSwitcher v-if="ready" :disabled="mutating" />
          <Button variant="outline" size="sm" :disabled="mutating" @click="importPackage">
            <PackageOpen />
            导入数据包
          </Button>
          <Button variant="outline" size="sm" @click="historyOpen = true">
            <History />
            历史
          </Button>
          <Button variant="outline" size="sm" @click="verifierOpen = true">
            <ShieldCheck />
            校验凭证
          </Button>
        </div>
      </div>
    </header>

    <main class="mx-auto grid max-w-[1400px] gap-4 px-4 py-4">
      <div
        v-if="!ready && initError"
        class="mx-auto grid max-w-lg place-items-center gap-3 rounded-xl border border-destructive/40 bg-background p-8 text-center"
      >
        <AlertTriangle class="size-6 text-destructive" />
        <p class="text-sm font-medium">初始化本地数据失败</p>
        <p class="text-xs text-muted-foreground">{{ initError }}</p>
        <Button size="sm" variant="outline" @click="store.initialize()">重试</Button>
      </div>

      <div
        v-else-if="!ready"
        class="grid place-items-center gap-2 py-24 text-sm text-muted-foreground"
      >
        <LoaderCircle class="size-6 animate-spin" />
        正在初始化本地数据…
      </div>

      <template v-else-if="classState">
        <Stepper
          :model-value="step"
          class="rounded-xl border bg-background p-2 sm:p-3"
          :class="mutating ? 'pointer-events-none opacity-60' : ''"
        >
          <StepperItem v-for="item in steps" :key="item.step" :step="item.step" class="flex-1">
            <StepperTrigger
              class="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted"
              @click="store.goToStep(item.step)"
            >
              <!-- Reka 默认渲染「Step N」，在 28px 的圆（size-7）里会折成两行；这里只显示步骤数字 -->
              <StepperIndicator class="size-7 shrink-0 text-xs">{{ item.step }}</StepperIndicator>
              <span class="min-w-0">
                <StepperTitle class="text-sm">{{ item.title }}</StepperTitle>
                <span class="hidden text-xs text-muted-foreground sm:block">{{ item.hint }}</span>
              </span>
            </StepperTrigger>
            <StepperSeparator
              v-if="item.step !== steps.length"
              class="mx-1 hidden h-px flex-1 bg-border sm:block"
            />
          </StepperItem>
        </Stepper>

        <StepRosterView v-if="step === 1" />
        <StepBoardView v-else-if="step === 2" />
        <StepRulesView v-else-if="step === 3" />
        <StepSeatView v-else />

        <div class="flex items-center justify-between gap-2 pb-2">
          <Button
            variant="ghost"
            :disabled="step === 1 || store.mutating"
            @click="store.goToStep((step - 1) as Step)"
          >
            上一步
          </Button>
          <p class="text-xs text-muted-foreground">
            <span v-if="store.mutating" class="text-amber-600">正在保存本轮结果，请稍候…</span>
            <span v-else
              >当前班级：{{ classState.config.name }} · 已排
              {{ classState.config.currentRound }} 轮</span
            >
          </p>
          <Button
            variant="ghost"
            :disabled="step === 4 || store.mutating"
            @click="store.goToStep((step + 1) as Step)"
          >
            下一步
          </Button>
        </div>
      </template>

      <div v-else class="grid place-items-center gap-2 py-24 text-sm text-muted-foreground">
        <Sparkles class="size-6" />
        还没有班级，请先新建一个班级。
      </div>
    </main>

    <HistorySheet v-model:open="historyOpen" />
    <VerifierDialog v-model:open="verifierOpen" />
    <Toaster position="top-center" rich-colors />
  </div>
</template>
