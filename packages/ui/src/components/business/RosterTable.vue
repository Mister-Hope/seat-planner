<script setup lang="ts">
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cumulativeScoreClass, formatScore } from "@/lib/format";
import type { Student } from "@seat/core";

defineProps<{
  students: Student[];
  constrainedIds: Set<string>;
}>();

const emit = defineEmits<{
  toggle: [studentId: string];
}>();

function toggle(student: Student): void {
  emit("toggle", student.id);
}
</script>

<template>
  <div class="rounded-lg border">
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead class="w-24">学号</TableHead>
          <TableHead class="w-36">姓名</TableHead>
          <TableHead class="w-20">性别</TableHead>
          <TableHead class="w-28">累计幸运分</TableHead>
          <TableHead>备注</TableHead>
          <TableHead class="w-24">在班</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow
          v-for="student in students"
          :key="student.id"
          :class="student.isActive ? '' : 'opacity-50'"
        >
          <TableCell class="font-mono text-xs">{{ student.studentNo || "—" }}</TableCell>
          <TableCell class="font-medium">
            {{ student.name }}
            <Badge v-if="constrainedIds.has(student.id)" variant="secondary" class="ml-1"
              >限制</Badge
            >
          </TableCell>
          <TableCell>{{ student.gender || "—" }}</TableCell>
          <TableCell>
            <Badge variant="outline" :class="cumulativeScoreClass(student.cumulativeScore)">
              {{ formatScore(student.cumulativeScore) }}
            </Badge>
          </TableCell>
          <TableCell class="max-w-64 truncate text-sm text-muted-foreground">
            {{ student.note || "—" }}
          </TableCell>
          <TableCell>
            <Switch
              :model-value="student.isActive"
              :aria-label="`${student.name} 是否在班`"
              @update:model-value="toggle(student)"
            />
          </TableCell>
        </TableRow>
        <TableRow v-if="students.length === 0">
          <TableCell colspan="6" class="py-10 text-center text-muted-foreground">
            还没有学生，先导入 Excel 或下载模板填写后上传。
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </div>
</template>
