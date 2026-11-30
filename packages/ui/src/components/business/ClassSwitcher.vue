<script setup lang="ts">
import { storeToRefs } from "pinia";
import { computed, ref } from "vue";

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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSeatStore } from "@/stores/seat";
import { Pencil, Plus, Trash2 } from "@lucide/vue";

const props = withDefaults(defineProps<{ disabled?: boolean }>(), { disabled: false });

const store = useSeatStore();
const { classes, classState } = storeToRefs(store);

const createOpen = ref(false);
const renameOpen = ref(false);
const deleteOpen = ref(false);
const draft = ref("");
const error = ref("");

const activeId = computed(() => classState.value?.config.id ?? "");

async function selectClass(value: unknown): Promise<void> {
  if (typeof value !== "string" || value.length === 0 || value === activeId.value) return;

  await store.selectClass(value);
}

function openCreate(): void {
  draft.value = "";
  error.value = "";
  createOpen.value = true;
}

function openRename(): void {
  draft.value = classState.value?.config.name ?? "";
  error.value = "";
  renameOpen.value = true;
}

async function submitCreate(): Promise<void> {
  error.value = "";

  try {
    await store.createClass(draft.value.trim() || "新班级");
    createOpen.value = false;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "创建失败";
  }
}

async function submitRename(): Promise<void> {
  error.value = "";

  try {
    await store.renameClass(draft.value);
    renameOpen.value = false;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "重命名失败";
  }
}

async function submitDelete(): Promise<void> {
  if (!classState.value) return;

  await store.deleteClass(classState.value.config.id);
  deleteOpen.value = false;
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <Select :model-value="activeId" :disabled="props.disabled" @update:model-value="selectClass">
      <SelectTrigger class="w-52" aria-label="切换班级">
        <SelectValue placeholder="选择班级" />
      </SelectTrigger>
      <SelectContent>
        <!-- key 带上名称：Reka 的 SelectValue 在挂载时缓存选项文本，改名后必须重挂载才会刷新 -->
        <SelectItem v-for="item in classes" :key="`${item.id}:${item.name}`" :value="item.id">
          {{ item.name }}
        </SelectItem>
      </SelectContent>
    </Select>

    <Button
      variant="outline"
      size="icon"
      aria-label="新建班级"
      :disabled="props.disabled"
      @click="openCreate"
    >
      <Plus />
    </Button>
    <Button
      variant="outline"
      size="icon"
      aria-label="重命名班级"
      :disabled="props.disabled"
      @click="openRename"
    >
      <Pencil />
    </Button>
    <Button
      variant="outline"
      size="icon"
      aria-label="删除班级"
      :disabled="props.disabled"
      @click="deleteOpen = true"
    >
      <Trash2 />
    </Button>

    <Dialog v-model:open="createOpen">
      <DialogContent>
        <DialogHeader>
          <DialogTitle>新建班级</DialogTitle>
          <DialogDescription>新班级从空白名单开始，棋盘默认 6 行 × 8 列。</DialogDescription>
        </DialogHeader>
        <div class="grid gap-2">
          <Label for="class-name">班级名称</Label>
          <Input
            id="class-name"
            v-model="draft"
            placeholder="例如：高一 (3) 班"
            @keyup.enter="submitCreate"
          />
          <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
        </div>
        <DialogFooter>
          <Button variant="outline" @click="createOpen = false">取消</Button>
          <Button @click="submitCreate">创建</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog v-model:open="renameOpen">
      <DialogContent>
        <DialogHeader>
          <DialogTitle>重命名班级</DialogTitle>
          <DialogDescription>只改名称，名单、棋盘、历史与累计分都不受影响。</DialogDescription>
        </DialogHeader>
        <div class="grid gap-2">
          <Label for="class-rename">班级名称</Label>
          <Input id="class-rename" v-model="draft" @keyup.enter="submitRename" />
          <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
        </div>
        <DialogFooter>
          <Button variant="outline" @click="renameOpen = false">取消</Button>
          <Button @click="submitRename">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <AlertDialog v-model:open="deleteOpen">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>删除「{{ classState?.config.name }}」？</AlertDialogTitle>
          <AlertDialogDescription>
            该班级的名单、棋盘、累计分与全部历史记录都会被删除，且无法恢复。建议先导出 .seatpkg
            数据包。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            class="bg-destructive text-white hover:bg-destructive/90"
            @click="submitDelete"
          >
            仍要删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
</template>
