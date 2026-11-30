import type { LuckDirection, SeatScore } from "@seat/core";

export const SEAT_SCORE_OPTIONS: readonly SeatScore[] = [-2, -1, 0, 1, 2];

export function formatScore(score: number): string {
  return score > 0 ? `+${score}` : String(score);
}

/** 累计分 Badge：正分红色（容易被盯上）、负分蓝色（被照顾）、0 灰 */
export function cumulativeScoreClass(score: number): string {
  if (score > 0) return "border-rose-200 bg-rose-50 text-rose-700";
  if (score < 0) return "border-sky-200 bg-sky-50 text-sky-700";

  return "border-border bg-muted text-muted-foreground";
}

export function seatScoreClass(score: SeatScore | null): string {
  switch (score) {
    case 2: {
      return "bg-emerald-100 text-emerald-900 border-emerald-300";
    }

    case 1: {
      return "bg-emerald-50 text-emerald-800 border-emerald-200";
    }

    case -1: {
      return "bg-amber-50 text-amber-800 border-amber-200";
    }

    case -2: {
      return "bg-rose-100 text-rose-900 border-rose-300";
    }

    default: {
      return "bg-background text-foreground border-border";
    }
  }
}

export function luckDirectionLabel(direction: LuckDirection): string {
  switch (direction) {
    case "FORCE_POSITIVE": {
      return "必须坐正分座";
    }

    case "FORCE_NEGATIVE": {
      return "必须坐负分座";
    }

    default: {
      return "无限制";
    }
  }
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) return iso;

  return date.toLocaleString("zh-CN", { hour12: false });
}
