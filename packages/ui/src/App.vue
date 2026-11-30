<script setup lang="ts">
import { Button } from "@/components/ui/button";
import { Sparkles } from "@lucide/vue";
</script>

<template>
  <main class="flex min-h-screen flex-col items-center justify-center gap-6 p-8">
    <h1 class="text-2xl font-semibold">公平排座</h1>
    <p class="text-muted-foreground">幸运座位系统初始化中…</p>
    <Button>
      <Sparkles />
      开始使用
    </Button>
  </main>
</template>
