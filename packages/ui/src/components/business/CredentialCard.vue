<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { toast } from "vue-sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { encodeCompactCredentialString, encodeCredentialString } from "@/lib/credential-string";
import { formatDateTime } from "@/lib/format";
import { CheckCircle2, ClipboardCopy, ShieldAlert, ShieldCheck } from "@lucide/vue";
import type { SeatingCredential } from "@seat/core";

const props = defineProps<{ credential: SeatingCredential }>();

const copied = ref("");

const isWorker = computed(() => props.credential.authority === "worker");

const qrDialogOpen = ref(false);
const qrDataUrl = ref("");
const qrPending = ref(false);
const qrError = ref("");
const qrTooLarge = ref(false);
const qrTextLength = ref(0);

/** 每个二维码模块显示 3px、四周留 4 个模块静区；超过 720px 就认为单幅放不下 */
const QR_MODULE_PX = 3;
const QR_MARGIN_MODULES = 4;
const QR_MAX_CANVAS = 720;

let qrRequestId = 0;

/** 二维码里放压缩后的凭证串（gzip + base64url），比原始 Base64 小一个数量级 */
watch(
  () => props.credential,
  async (credential) => {
    const requestId = ++qrRequestId;

    qrDataUrl.value = "";
    qrError.value = "";
    qrTooLarge.value = false;
    qrPending.value = true;

    try {
      const text = await encodeCompactCredentialString(credential);

      // 快速切换轮次时，旧请求的结果不能覆盖新凭证
      if (requestId !== qrRequestId) return;

      qrTextLength.value = text.length;

      const { default: QRCode } = await import("qrcode");
      const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
      const width = (qr.modules.size + QR_MARGIN_MODULES * 2) * QR_MODULE_PX;

      if (width > QR_MAX_CANVAS) {
        qrTooLarge.value = true;
        return;
      }

      const dataUrl = await QRCode.toDataURL(text, {
        errorCorrectionLevel: "M",
        margin: QR_MARGIN_MODULES,
        width,
      });

      if (requestId === qrRequestId) qrDataUrl.value = dataUrl;
    } catch (cause) {
      if (requestId === qrRequestId)
        qrError.value = cause instanceof Error ? cause.message : "未知错误";
    } finally {
      if (requestId === qrRequestId) qrPending.value = false;
    }
  },
  { immediate: true },
);

/** 兜底文本的 60 秒清理定时器与清理函数：卸载或再次复制时必须回收上一份 */
let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
let cleanupFallback: (() => void) | undefined; // oxlint-disable-line one-var -- 两个独立状态，合并反而难读

onBeforeUnmount(() => {
  cleanupFallback?.();
});

async function copy(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    copied.value = label;
    toast.success(`已复制${label}`);
    setTimeout(() => {
      copied.value = "";
    }, 1500);
  } catch {
    // 连续两次复制失败时，先回收上一份兜底文本，避免它的定时器/节点残留
    cleanupFallback?.();

    // 剪贴板被浏览器策略或桌面权限挡住时，退化成「帮老师选中一段可复制的文本」
    const textarea = document.createElement("textarea");

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // 放进按钮所在的对话框/抽屉里，避免被焦点陷阱拉回原按钮
    const container =
      previousFocus?.closest('[role="dialog"]') ??
      document.querySelector('[role="dialog"]') ??
      document.body;

    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    container.append(textarea);
    textarea.focus();
    textarea.select();

    const selected = document.activeElement === textarea;
    const restoreFocus = (): void => {
      if (previousFocus?.isConnected === true) previousFocus.focus();
    };
    const cleanup = (): void => {
      if (fallbackTimer !== undefined) {
        clearTimeout(fallbackTimer);
        fallbackTimer = undefined;
      }

      textarea.remove();

      if (cleanupFallback === cleanup) cleanupFallback = undefined;
    };

    cleanupFallback = cleanup;

    // 保留在页面里，等老师按 ⌘C 后再清理，否则选区会随节点一起消失
    textarea.addEventListener("copy", () => {
      setTimeout(() => {
        cleanup();
        restoreFocus();
      }, 0);
    });
    fallbackTimer = setTimeout(() => {
      // 60 秒兜底：只有还停在兜底文本上时才抢回焦点，避免打断老师正在输入
      const shouldRestore = textarea.isConnected && document.activeElement === textarea;

      cleanup();

      if (shouldRestore) restoreFocus();
    }, 60_000);

    toast.error(
      selected
        ? `无法写入剪贴板，已选中${label}，请按 ⌘C / Ctrl+C 复制`
        : "复制失败，请手动选择文本复制",
    );
  }
}
</script>

<template>
  <Card>
    <CardHeader class="gap-1">
      <CardTitle class="flex items-center gap-2 text-base">
        <ShieldCheck class="size-4 text-emerald-600" />
        排座凭证
      </CardTitle>
      <CardDescription>
        凭证覆盖班级、轮次、全部座位与名单，任何一处被改动都会导致校验失败。
      </CardDescription>
    </CardHeader>
    <CardContent class="grid gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <Badge :variant="isWorker ? 'default' : 'secondary'">
          {{ isWorker ? "Worker 权威签章" : "本地时间签发" }}
        </Badge>
        <Badge variant="outline">第 {{ credential.payload.round }} 轮</Badge>
        <Badge variant="outline">{{ credential.payload.className }}</Badge>
        <Badge v-if="isWorker" variant="outline" class="gap-1">
          <CheckCircle2 class="size-3" />
          Ed25519 已签名
        </Badge>
        <Badge v-else variant="outline" class="gap-1 text-amber-700">
          <ShieldAlert class="size-3" />
          离线降级
        </Badge>
      </div>

      <div class="grid gap-2 text-sm">
        <div class="flex items-center justify-between gap-2 rounded-md border p-3">
          <span class="text-muted-foreground">权威时间</span>
          <span class="font-mono text-xs">{{ formatDateTime(credential.authorityTimeIso) }}</span>
        </div>
        <div class="flex items-center justify-between gap-2 rounded-md border p-3">
          <span class="text-muted-foreground">短校验码</span>
          <span class="font-mono text-lg font-semibold tracking-[0.2em]">
            {{ credential.shortCode }}
          </span>
        </div>
        <div class="flex items-start gap-3 rounded-md border p-3">
          <button
            v-if="qrDataUrl"
            type="button"
            class="shrink-0 rounded border bg-white p-1"
            aria-label="放大凭证二维码"
            @click="qrDialogOpen = true"
          >
            <img
              :src="qrDataUrl"
              alt="凭证校验二维码"
              class="size-24 [image-rendering:pixelated]"
            />
          </button>
          <div class="grid gap-1 text-xs">
            <span class="text-muted-foreground">自包含校验二维码（压缩凭证串）</span>
            <span v-if="qrPending">正在生成二维码…</span>
            <span v-else-if="qrDataUrl">
              点二维码放大后用手机扫描，再把扫出的文本粘进「凭证真伪校验」即可离线核对。
            </span>
            <span v-else-if="qrTooLarge">
              这份凭证压缩后仍需
              {{ qrTextLength }} 个字符，单幅二维码放不下，请改用「复制凭证串」或校验 .seatpkg。
            </span>
            <span v-else>
              二维码生成失败{{ qrError ? `：${qrError}` : "" }}，请使用「复制凭证串」。
            </span>
          </div>
        </div>
        <div class="grid gap-1 rounded-md border p-3">
          <span class="text-muted-foreground">SHA-256</span>
          <div class="flex items-start gap-2">
            <code class="break-all font-mono text-[11px] leading-relaxed">{{
              credential.proofHash
            }}</code>
            <Button
              size="icon"
              variant="ghost"
              aria-label="复制 SHA-256"
              @click="copy(credential.proofHash, ' SHA-256')"
            >
              <ClipboardCopy />
            </Button>
          </div>
        </div>
        <div v-if="credential.signature" class="grid gap-1 rounded-md border p-3">
          <span class="text-muted-foreground">Ed25519 签名</span>
          <code class="break-all font-mono text-[11px] leading-relaxed">{{
            credential.signature
          }}</code>
        </div>
      </div>

      <div class="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" @click="copy(credential.shortCode, '校验码')">
          <ClipboardCopy />
          复制校验码
        </Button>
        <Button
          variant="outline"
          size="sm"
          @click="copy(encodeCredentialString(credential), 'Base64 凭证串')"
        >
          <ClipboardCopy />
          复制凭证串
        </Button>
        <Button
          variant="outline"
          size="sm"
          @click="copy(JSON.stringify(credential), '完整凭证 JSON')"
        >
          <ClipboardCopy />
          复制完整凭证
        </Button>
        <span v-if="copied" class="self-center text-xs text-muted-foreground"
          >已复制{{ copied }}</span
        >
      </div>
    </CardContent>

    <Dialog v-model:open="qrDialogOpen">
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>凭证校验二维码</DialogTitle>
          <DialogDescription>
            二维码里是压缩后的完整凭证，手机扫码后把文本粘进「凭证真伪校验」即可离线核对。
          </DialogDescription>
        </DialogHeader>
        <img
          v-if="qrDataUrl"
          :src="qrDataUrl"
          alt="凭证校验二维码大图"
          class="mx-auto w-full max-w-[480px] [image-rendering:pixelated]"
        />
      </DialogContent>
    </Dialog>
  </Card>
</template>
