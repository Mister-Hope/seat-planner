<script setup lang="ts">
import { storeToRefs } from "pinia";
import { computed, ref } from "vue";
import { toast } from "vue-sonner";

import BoardGrid from "@/components/business/BoardGrid.vue";
import CredentialCard from "@/components/business/CredentialCard.vue";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { downloadText, sanitizeFileName } from "@/lib/download";
import { formatDateTime } from "@/lib/format";
import { exportSeatSheetXlsx } from "@/lib/print-export";
import { useSeatStore } from "@/stores/seat";
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  PackageOpen,
  RotateCcw,
  Sparkles,
} from "@lucide/vue";
import type { ClassState, SeatingPlan } from "@seat/core";

const store = useSeatStore();
const {
  classState,
  preview,
  credential,
  latestSession,
  activeStudents,
  availableSeatCount,
  workerEndpoint,
} = storeToRefs(store);

const busy = ref(false);
const endpointDraft = ref(workerEndpoint.value);

const plan = computed<SeatingPlan | null>(() => preview.value ?? latestSession.value?.plan ?? null);
/** 结果页展示的棋盘/规则：预览时用当前状态；确认后必须用当轮快照， 否则用户改了棋盘再看历史，会看到与凭证不一致的画面。 */
const viewState = computed<ClassState | null>(() =>
  preview.value ? classState.value : (latestSession.value?.snapshot ?? classState.value),
);
const activeCredential = computed(
  () => credential.value ?? latestSession.value?.credential ?? null,
);

const assignmentMap = computed(() => {
  const map = new Map<
    string,
    { name: string; studentNo: string; seatScore: number; badge?: string }
  >();
  const constrained = new Set((viewState.value?.constraints ?? []).map((item) => item.studentId));
  const degraded = new Set((plan.value?.warnings ?? []).map((item) => item.studentId));

  for (const item of plan.value?.assignments ?? []) {
    // 结果页要能一眼认出「谁带着特殊限制」「谁是被降级照顾的」
    const badge = degraded.has(item.studentId)
      ? "补偿"
      : constrained.has(item.studentId)
        ? "限制"
        : undefined;

    map.set(item.seatId, {
      name: item.name,
      studentNo: item.studentNo,
      seatScore: item.seatScore,
      badge,
    });
  }

  return map;
});

function runPreview(): void {
  try {
    store.runPreview();
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : "排座失败", { duration: 8000 });
  }
}

async function confirm(): Promise<void> {
  busy.value = true;

  try {
    const issued = await store.confirmPlan();
    const degraded = issued.authority === "local" && workerEndpoint.value.trim().length > 0;

    // 配了 Worker 却降级成本地时间，必须明确告诉老师，而不是静默降级
    if (degraded) {
      toast.warning("签章服务不可达，已降级为本地时间签发（仍可校验防篡改）", { duration: 8000 });
    } else {
      toast.success(
        issued.authority === "worker"
          ? "已采纳本轮结果，并取得 Worker 权威签章"
          : "已采纳本轮结果（离线：本地时间签发）",
      );
    }
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : "确认失败");
  } finally {
    busy.value = false;
  }
}

async function exportXlsx(): Promise<void> {
  if (!viewState.value || !plan.value) return;

  try {
    await exportSeatSheetXlsx({
      config: viewState.value.config,
      board: viewState.value.board,
      plan: plan.value,
      credential: activeCredential.value,
    });
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : "导出 Excel 失败");
  }
}

async function exportPackage(): Promise<void> {
  if (!classState.value) return;

  try {
    const text = store.exportPackage();
    // 数据包文件名带上最后一轮次；还没排过就用下一轮
    const round = latestSession.value?.round ?? classState.value.config.currentRound + 1;
    const name = sanitizeFileName(`${classState.value.config.name}-第${round}轮`);

    downloadText(text, `${name}.seatpkg`);
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : "导出数据包失败");
  }
}

function saveEndpoint(): void {
  try {
    store.setWorkerEndpoint(endpointDraft.value);
    toast.success(endpointDraft.value.trim() ? "签章服务地址已保存" : "已切换为本地时间签发");
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : "签章服务地址不合法");
  }
}
</script>

<template>
  <div v-if="classState" class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
    <Card>
      <CardHeader class="flex-row items-center justify-between gap-2">
        <div class="grid gap-1">
          <CardTitle class="text-base">
            {{
              plan
                ? preview
                  ? `第 ${plan.round} 轮座位预览`
                  : `第 ${plan.round} 轮已确认`
                : "准备排座"
            }}
          </CardTitle>
          <CardDescription>
            在班 {{ activeStudents.length }} 人 · 可用座位 {{ availableSeatCount }} 个
            <span v-if="plan" class="ml-2">生成于 {{ formatDateTime(plan.generatedAt) }}</span>
          </CardDescription>
        </div>
        <div class="flex flex-wrap gap-2">
          <Button v-if="!preview" :disabled="busy" @click="runPreview">
            <Sparkles />
            开始排座
          </Button>
          <template v-else>
            <Button variant="outline" :disabled="busy" @click="runPreview">
              <RotateCcw />
              重新随机
            </Button>
            <Button :disabled="busy" @click="confirm">确认采纳</Button>
          </template>
        </div>
      </CardHeader>
      <CardContent class="grid gap-4">
        <BoardGrid v-if="plan && viewState" :board="viewState.board" :assignments="assignmentMap" />
        <div
          v-else
          class="grid place-items-center gap-2 rounded-lg border border-dashed p-16 text-center"
        >
          <Sparkles class="size-8 text-muted-foreground" />
          <p class="text-sm text-muted-foreground">
            点击「开始排座」生成预览；确认采纳后会写入累计分并生成防篡改凭证。
          </p>
        </div>

        <div v-if="plan?.warnings.length" class="grid gap-2">
          <div class="flex items-center gap-2 text-sm font-medium text-amber-800">
            <AlertTriangle class="size-4" />
            资源不足，以下学生本轮降级排座
          </div>
          <div
            v-for="warning in plan.warnings"
            :key="warning.studentId"
            class="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
          >
            {{ warning.message }}
          </div>
        </div>
      </CardContent>
    </Card>

    <div class="grid content-start gap-4">
      <Card v-if="activeCredential && !preview">
        <CredentialCard :credential="activeCredential" />

        <CardContent class="grid gap-2 pt-0">
          <div class="grid grid-cols-2 gap-2">
            <Button variant="outline" size="sm" @click="exportXlsx">
              <FileSpreadsheet />
              打印版 Excel
            </Button>
            <Button variant="outline" size="sm" @click="exportPackage">
              <PackageOpen />
              导出 .seatpkg
            </Button>
          </div>
          <p class="text-xs text-muted-foreground">
            数据包包含班级配置、阈值、名单及结算后累计分、棋盘、本轮结果与凭证，可在另一台设备继续排座。
          </p>
        </CardContent>
      </Card>

      <Card v-else-if="preview">
        <CardHeader class="gap-1">
          <CardTitle class="text-base">确认前请核对</CardTitle>
        </CardHeader>
        <CardContent class="grid gap-2 text-sm text-muted-foreground">
          <p>· 确认后本轮座位分会累加到学生累计幸运分。</p>
          <p>· 有个性化限制且勾选「本轮不累计」的学生保持原分。</p>
          <p>· 确认后生成本轮凭证，可在历史中回看、重导出或撤销。</p>
          <p v-if="plan" class="text-foreground">
            本轮 {{ plan.assignments.length }} 人已全部安排座位。
          </p>
        </CardContent>
      </Card>

      <Card v-if="plan && !preview && !activeCredential">
        <CardContent class="flex flex-wrap gap-2 pt-6">
          <Button variant="outline" size="sm" @click="exportXlsx">
            <FileSpreadsheet />
            打印版 Excel
          </Button>
          <Button variant="outline" size="sm" @click="exportPackage">
            <Download />
            导出数据包
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader class="gap-1">
          <CardTitle class="text-base">权威时间签章（可选）</CardTitle>
          <CardDescription>
            留空则用本地时间签发，防篡改仍然成立；部署 Cloudflare Worker 后可取得权威 UTC + Ed25519
            签名。
          </CardDescription>
        </CardHeader>
        <CardContent class="grid gap-2">
          <Label class="text-xs">Worker 地址</Label>
          <Input
            v-model="endpointDraft"
            placeholder="https://timestamp-signer.example.workers.dev"
          />
          <Button size="sm" variant="outline" @click="saveEndpoint">保存地址</Button>
          <p class="text-xs text-muted-foreground">只会上传 64 位 hash，不会发送任何学生信息。</p>
        </CardContent>
      </Card>
    </div>
  </div>
</template>
