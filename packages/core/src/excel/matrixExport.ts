import { compareSeatIds } from "../seat-order.js";
import { SEAT_SCORE_VALUES } from "../types.js";
import type {
  ClassConfig,
  ClassroomBoard,
  SeatingCredential,
  SeatingPlan,
  SeatScore,
} from "../types.js";

/**
 * 打印版座位表的「内容模型」。
 *
 * 只决定每一格写什么、讲台在哪一侧，不依赖具体 Excel 库：
 *
 * - Electron/浏览器端用 `write-excel-file` 渲染成带颜色的 xlsx；
 * - 测试可以直接断言模型，不需要解析二进制。
 */

export interface PrintableSeatCell {
  /** 多行文本：姓名\n学号\n分值；过道为空串 */
  text: string;
  kind: "seat" | "aisle";
  score: SeatScore | null;
}

export interface PrintableSeatSheet {
  title: string;
  className: string;
  round: number;
  timestampIso: string;
  podiumPosition: "top" | "bottom";
  podiumLabel: string;
  /** 不包含讲台横幅，按第 1 行到最后一排排列 */
  rows: PrintableSeatCell[][];
  proofHash: string | null;
  shortCode: string | null;
  legend: string;
}

export interface BuildPrintableSheetInput {
  config: ClassConfig;
  board: ClassroomBoard;
  plan: SeatingPlan;
  credential?: SeatingCredential | null;
}

export function formatSeatScore(score: number): string {
  return score > 0 ? `+${score}` : String(score);
}

export function buildPrintableSeatSheet(input: BuildPrintableSheetInput): PrintableSeatSheet {
  const { config, board, plan, credential } = input;
  const assignmentBySeat = new Map(
    plan.assignments.map((assignment) => [assignment.seatId, assignment]),
  );
  const rows: PrintableSeatCell[][] = [];

  for (let row = 1; row <= board.rows; row++) {
    const cells: PrintableSeatCell[] = [];

    for (let col = 1; col <= board.cols; col++) {
      const cell = board.cells.find((item) => item.row === row && item.col === col);

      if (!cell?.isSeat) {
        cells.push({ text: "", kind: "aisle", score: null });
        continue;
      }

      const assignment = assignmentBySeat.get(`r${row}c${col}`);
      const scoreText = formatSeatScore(cell.score);

      cells.push({
        kind: "seat",
        score: cell.score,
        text: assignment
          ? `${assignment.name}\n${assignment.studentNo}\n${scoreText}`
          : `空\n${scoreText}`,
      });
    }

    rows.push(cells);
  }

  return {
    title: `${config.name} · 第 ${plan.round} 轮座位表`,
    className: config.name,
    round: plan.round,
    timestampIso: plan.generatedAt,
    podiumPosition: config.podium,
    podiumLabel: "讲 台",
    rows,
    proofHash: credential?.proofHash ?? null,
    shortCode: credential?.shortCode ?? null,
    legend: `分值图例：${SEAT_SCORE_VALUES.map((score) => formatSeatScore(score)).join(" / ")}；空白格为过道`,
  };
}

/** 按「先行后列」排序的座位号，UI 展示与 Excel 行序都用它 */
export function sortedSeatIds(plan: SeatingPlan): string[] {
  return plan.assignments.map((assignment) => assignment.seatId).sort(compareSeatIds);
}
