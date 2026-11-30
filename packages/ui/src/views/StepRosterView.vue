<script setup lang="ts">
import { storeToRefs } from "pinia";
import { computed, ref, watch } from "vue";
import { toast } from "vue-sonner";

import type { ClassSummary } from "@/adapters";
import RosterTable from "@/components/business/RosterTable.vue";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { downloadBlob, readFileAsText } from "@/lib/download";
import { useSeatStore } from "@/stores/seat";
import { Download, FileSpreadsheet, PackageOpen, Upload } from "@lucide/vue";
import type { FieldMapping, ImportField, ParsedStudentWorkbook, SeatPackage } from "@seat/core";
import {
  IMPORT_FIELDS,
  analyzeStudentWorkbook,
  buildStudentTemplateArrayBuffer,
  extractStudentRows,
  fieldLabel,
  parseSeatPackage,
} from "@seat/core";

const store = useSeatStore();
const {
  classState,
  roster,
  activeStudents,
  constraintByStudent,
  availableSeatCount,
  packageImportRequest,
} = storeToRefs(store);

const fileInput = ref<HTMLInputElement | null>(null);
const packageInput = ref<HTMLInputElement | null>(null);
const importOpen = ref(false);
const parsed = ref<ParsedStudentWorkbook | null>(null);
const mapping = ref<FieldMapping>({
  name: null,
  studentNo: null,
  gender: null,
  note: null,
  cumulativeScore: null,
});
const strategy = ref<"merge" | "replace">("merge");
const matchKey = ref<"studentNo" | "name">("studentNo");
const importedPackage = ref<SeatPackage | null>(null);
const packageConflict = ref<ClassSummary | null>(null);
const packageHistory = ref(0);
const packageOpen = ref(false);
const dragging = ref(false);
const busy = ref(false);

const hasStudents = computed(() => (classState.value?.students.length ?? 0) > 0);

const previewRows = computed(() => {
  if (!parsed.value)
    return {
      students: [] as ReturnType<typeof extractStudentRows>["students"],
      warnings: [] as string[],
      skippedRows: 0,
    };

  try {
    return extractStudentRows(parsed.value, mapping.value);
  } catch {
    return { students: [], warnings: ["请先选择「姓名」列"], skippedRows: 0 };
  }
});

const constrainedIds = computed(() => new Set(constraintByStudent.value.keys()));

function openFilePicker(): void {
  fileInput.value?.click();
}

async function handleFiles(files: FileList | null): Promise<void> {
  const file = files?.[0];

  if (!file) return;

  try {
    const buffer = await file.arrayBuffer();
    const result = analyzeStudentWorkbook(buffer);

    parsed.value = result;
    mapping.value = { ...result.mapping };
    matchKey.value = result.mapping.studentNo == null ? "name" : "studentNo";
    strategy.value = hasStudents.value ? "merge" : "replace";
    importOpen.value = true;
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : "读取 Excel 失败");
  }
}

function onDrop(event: DragEvent): void {
  dragging.value = false;
  void handleFiles(event.dataTransfer?.files ?? null);
}

function downloadTemplate(): void {
  const buffer = buildStudentTemplateArrayBuffer();

  downloadBlob(
    new Blob([buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
    "学生名单模板.xlsx",
  );
}

async function confirmImport(): Promise<void> {
  if (!parsed.value) return;

  try {
    const result = extractStudentRows(parsed.value, mapping.value);

    if (result.students.length === 0) {
      toast.error("没有解析到任何学生，请检查表头映射。");
      return;
    }

    busy.value = true;

    const summary = await store.importStudents(result.students, strategy.value, matchKey.value);

    toast.success(
      `导入完成：新增 ${summary.added} 人，更新 ${summary.updated} 人，转出 ${summary.deactivated} 人`,
    );

    if (result.warnings.length > 0) toast.warning(result.warnings.slice(0, 3).join("；"));

    importOpen.value = false;
    parsed.value = null;
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : "导入失败");
  } finally {
    busy.value = false;
  }
}

async function openPackagePicker(): Promise<void> {
  packageInput.value?.click();
}

// 顶部导航的「导入数据包」入口会把用户送到第一步并触发同一个文件选择器
watch(packageImportRequest, () => {
  packageInput.value?.click();
});

async function handlePackageFile(files: FileList | null): Promise<void> {
  const file = files?.[0];

  if (!file) return;

  try {
    const seatPackage = parseSeatPackage(await readFileAsText(file));
    const conflict = store.findPackageConflict(seatPackage);

    importedPackage.value = seatPackage;

    // 本地没有对应班级时直接作为新班级导入；有冲突才需要用户明确选择
    if (!conflict) {
      await runPackageImport(seatPackage, "copy");
      return;
    }

    packageConflict.value = conflict;
    packageHistory.value = await store.countSessions(conflict.id);
    packageOpen.value = true;
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : "数据包格式不正确");
  } finally {
    if (packageInput.value) packageInput.value.value = "";
  }
}

async function runPackageImport(
  seatPackage: SeatPackage,
  mode: "overwrite" | "copy",
): Promise<void> {
  busy.value = true;

  try {
    await store.importPackage(
      seatPackage,
      mode,
      mode === "overwrite" ? (packageConflict.value?.id ?? undefined) : undefined,
    );
    toast.success(mode === "copy" ? "已导入为新班级" : "已覆盖该班级数据");
    packageOpen.value = false;
    importedPackage.value = null;
    packageConflict.value = null;
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : "导入数据包失败", { duration: 8000 });
  } finally {
    busy.value = false;
  }
}

function columnLabel(index: number | null, headers: string[]): string {
  if (index == null) return "不导入";

  return headers[index] || `第 ${index + 1} 列`;
}

function setMapping(field: ImportField, value: string): void {
  mapping.value[field] = value === "none" ? null : Number(value);
}
</script>

<template>
  <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
    <div class="grid gap-4">
      <Card>
        <CardHeader class="gap-1">
          <CardTitle class="flex items-center gap-2 text-base">
            <FileSpreadsheet class="size-4" />
            导入学生名单
          </CardTitle>
          <CardDescription>
            支持 .xlsx / .xls / .csv；自动跳过合并大标题，在前 10 行里识别表头。
          </CardDescription>
        </CardHeader>
        <CardContent class="grid gap-3">
          <button
            type="button"
            class="flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-8 text-sm transition-colors"
            :class="
              dragging ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/60'
            "
            @click="openFilePicker"
            @dragover.prevent="dragging = true"
            @dragleave.prevent="dragging = false"
            @drop.prevent="onDrop"
          >
            <Upload class="size-6 text-muted-foreground" />
            <span class="font-medium">拖入 Excel 文件，或点击选择</span>
            <span class="text-xs text-muted-foreground">姓名列必填，学号/性别/备注/幸运分可选</span>
          </button>
          <div class="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" @click="downloadTemplate">
              <Download />
              下载模板
            </Button>
            <Button variant="outline" size="sm" @click="openPackagePicker">
              <PackageOpen />
              导入 .seatpkg 数据包
            </Button>
          </div>
          <input
            ref="fileInput"
            type="file"
            class="hidden"
            accept=".xlsx,.xls,.csv"
            @change="(event) => handleFiles((event.target as HTMLInputElement).files)"
          />
          <input
            ref="packageInput"
            type="file"
            class="hidden"
            accept=".seatpkg,.json"
            @change="(event) => handlePackageFile((event.target as HTMLInputElement).files)"
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader class="flex-row items-center justify-between gap-2">
          <div class="grid gap-1">
            <CardTitle class="text-base">学生名单</CardTitle>
            <CardDescription>
              在班 {{ activeStudents.length }} 人 · 可用座位 {{ availableSeatCount }} 个
            </CardDescription>
          </div>
          <Badge v-if="activeStudents.length > availableSeatCount" variant="destructive">
            座位不足
          </Badge>
        </CardHeader>
        <CardContent>
          <RosterTable
            :students="roster"
            :constrained-ids="constrainedIds"
            @toggle="store.toggleStudentActive"
          />
        </CardContent>
      </Card>
    </div>

    <Card class="h-fit">
      <CardHeader>
        <CardTitle class="text-base">名单规则</CardTitle>
      </CardHeader>
      <CardContent class="grid gap-3 text-sm text-muted-foreground">
        <p>· 老生按学号（无学号时按姓名）保留累计幸运分，新面孔从 0 开始。</p>
        <p>· 名单里没有的老生会标记为「转出」，历史记录仍然保留。</p>
        <p>· 选择「清空重置」会把当前名单全部重建，累计分以表格为准。</p>
        <p>· 导入后仍可在第 3 步为个别学生设置固定座位、行/列区间或分值区间。</p>
      </CardContent>
    </Card>

    <Dialog v-model:open="importOpen">
      <DialogContent class="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>确认导入</DialogTitle>
          <DialogDescription>
            工作表「{{ parsed?.sheetName }}」，共解析 {{ previewRows.students.length }} 行。
          </DialogDescription>
        </DialogHeader>

        <div class="grid max-h-[60vh] gap-4 overflow-y-auto pr-1">
          <div class="grid grid-cols-2 gap-3 md:grid-cols-3">
            <div v-for="field in IMPORT_FIELDS" :key="field" class="grid gap-1.5">
              <Label class="text-xs">{{ fieldLabel(field) }}</Label>
              <select
                class="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
                :value="mapping[field] == null ? 'none' : String(mapping[field])"
                @change="(event) => setMapping(field, (event.target as HTMLSelectElement).value)"
              >
                <option value="none">不导入</option>
                <option
                  v-for="(_, index) in parsed?.headers ?? []"
                  :key="index"
                  :value="String(index)"
                >
                  {{ columnLabel(index, parsed?.headers ?? []) }}
                </option>
              </select>
            </div>
          </div>

          <div class="grid gap-2">
            <Label class="text-xs">预览（前 5 行）</Label>
            <div class="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead
                      v-for="field in IMPORT_FIELDS"
                      :key="field"
                      class="whitespace-nowrap text-xs"
                    >
                      {{ fieldLabel(field) }}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow
                    v-for="(student, index) in previewRows.students.slice(0, 5)"
                    :key="index"
                  >
                    <TableCell class="text-xs">{{ student.name }}</TableCell>
                    <TableCell class="text-xs">{{ student.studentNo || "—" }}</TableCell>
                    <TableCell class="text-xs">{{ student.gender || "—" }}</TableCell>
                    <TableCell class="max-w-48 truncate text-xs">{{
                      student.note || "—"
                    }}</TableCell>
                    <TableCell class="text-xs">{{ student.cumulativeScore }}</TableCell>
                  </TableRow>
                  <TableRow v-if="previewRows.students.length === 0">
                    <TableCell
                      :colspan="IMPORT_FIELDS.length"
                      class="text-center text-xs text-muted-foreground"
                    >
                      {{ previewRows.warnings[0] ?? "没有可导入的数据行" }}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
            <p v-if="previewRows.warnings.length > 0" class="text-xs text-amber-700">
              {{ previewRows.warnings.join("；") }}
            </p>
            <p class="text-xs text-muted-foreground">
              跳过了 {{ previewRows.skippedRows }} 行空白数据。
            </p>
          </div>

          <div class="grid gap-3 md:grid-cols-2">
            <div class="grid gap-1.5">
              <Label class="text-xs">
                与已有名单（{{ classState?.students.length ?? 0 }} 人）
              </Label>
              <select
                class="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
                :value="strategy"
                @change="
                  (event) =>
                    (strategy = (event.target as HTMLSelectElement).value as 'merge' | 'replace')
                "
              >
                <option value="merge">增量合并（保留老生累计分）</option>
                <option value="replace">清空重置（累计分以表格为准）</option>
              </select>
            </div>
            <div class="grid gap-1.5">
              <Label class="text-xs">匹配依据</Label>
              <select
                class="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
                :value="matchKey"
                :disabled="strategy === 'replace'"
                @change="
                  (event) =>
                    (matchKey = (event.target as HTMLSelectElement).value as 'studentNo' | 'name')
                "
              >
                <option value="studentNo">按学号（缺学号的学生按姓名）</option>
                <option value="name">按姓名</option>
              </select>
            </div>
          </div>

          <p v-if="strategy === 'merge' && matchKey === 'name'" class="text-xs text-amber-700">
            按姓名匹配时重名学生会串号，请尽量使用学号。
          </p>
          <p v-if="strategy === 'replace'" class="text-xs text-destructive">
            清空重置会删除当前名单与个性化限制，历史排座记录仍保留。
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" @click="importOpen = false">取消</Button>
          <Button :disabled="busy" @click="confirmImport">
            {{ strategy === "merge" ? "合并导入" : "清空并导入" }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <AlertDialog v-model:open="packageOpen">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>导入 .seatpkg 数据包</AlertDialogTitle>
          <AlertDialogDescription>
            数据包：{{ importedPackage?.class.config.name }} · 第
            {{ importedPackage?.class.config.currentRound ?? 0 }} 轮 · 学生
            {{ importedPackage?.class.students.length ?? 0 }} 人
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div class="grid gap-2 text-sm">
          <p class="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">
            本地已有班级「{{ packageConflict?.name }}」，共 {{ packageHistory }} 轮历史。
            覆盖会替换它的名单、棋盘、阈值与历史；作为新班级导入不影响现有数据。
          </p>
        </div>
        <AlertDialogFooter class="gap-2 sm:gap-0">
          <AlertDialogCancel :disabled="busy">取消</AlertDialogCancel>
          <Button
            variant="outline"
            :disabled="busy"
            @click="importedPackage && runPackageImport(importedPackage, 'copy')"
          >
            作为新班级导入
          </Button>
          <Button
            class="bg-destructive text-white hover:bg-destructive/90"
            :disabled="busy"
            @click="importedPackage && runPackageImport(importedPackage, 'overwrite')"
          >
            覆盖「{{ packageConflict?.name }}」
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
</template>
