import writeXlsxFile from "write-excel-file/browser";
import type { Row } from "write-excel-file/browser";

import type {
  ClassConfig,
  ClassroomBoard,
  SeatingCredential,
  SeatingPlan,
  SeatScore,
} from "@seat/core";
import { buildPrintableSeatSheet } from "@seat/core";

import { sanitizeFileName } from "./download";

const GRID_BACKGROUND: Record<SeatScore, string> = {
  "2": "#a7f3d0",
  "1": "#d1fae5",
  "0": "#ffffff",
  "-1": "#fde68a",
  "-2": "#fecaca",
};

const BORDER = { borderColor: "#94a3b8", borderStyle: "thin" as const };

function blankRow(count: number): Row {
  return Array.from({ length: count }, () => null);
}

function seatCellRow(cells: ReturnType<typeof buildPrintableSeatSheet>["rows"][number]): Row {
  return Array.from(cells, (cell) => {
    if (cell.kind === "aisle") {
      return {
        value: "",
        backgroundColor: "#f1f5f9",
        height: 46,
        ...BORDER,
      };
    }

    const score = cell.score ?? 0;

    return {
      value: cell.text,
      backgroundColor: GRID_BACKGROUND[score],
      textColor: score > 0 ? "#065f46" : score < 0 ? "#991b1b" : "#0f172a",
      fontSize: 10,
      align: "center",
      alignVertical: "center",
      wrap: true,
      height: 46,
      ...BORDER,
    };
  });
}

export interface PrintExportInput {
  config: ClassConfig;
  board: ClassroomBoard;
  plan: SeatingPlan;
  credential: SeatingCredential | null;
}

/** 打印版座位表：讲台方向、颜色、排座时间与校验码都写进 xlsx */
export async function exportSeatSheetXlsx(input: PrintExportInput): Promise<void> {
  const sheet = buildPrintableSeatSheet(input);
  const columnCount = Math.max(1, sheet.rows[0]?.length ?? 1);
  const rows: Row[] = [
    [
      {
        value: sheet.title,
        fontWeight: "bold" as const,
        fontSize: 16,
        align: "center" as const,
        alignVertical: "center" as const,
        height: 30,
        columnSpan: columnCount,
      },
    ],
  ];

  const meta = [
    `班级：${sheet.className}`,
    `轮次：第 ${sheet.round} 轮`,
    `排座时间：${sheet.timestampIso}`,
    sheet.shortCode ? `校验码：${sheet.shortCode}` : "",
  ]
    .filter(Boolean)
    .join("　");

  rows.push([{ value: meta, fontSize: 10, align: "center" as const, columnSpan: columnCount }]);
  rows.push(blankRow(columnCount));

  const podiumRow = (): Row => {
    const cells = blankRow(columnCount);
    const middle = Math.max(0, Math.floor(columnCount / 2) - 1);

    cells[middle] = {
      value: sheet.podiumLabel,
      fontWeight: "bold" as const,
      align: "center" as const,
      alignVertical: "center" as const,
      backgroundColor: "#e2e8f0",
      height: 24,
      ...BORDER,
      columnSpan: 2,
    };

    return cells;
  };

  if (sheet.podiumPosition === "top") rows.push(podiumRow());

  for (const cells of sheet.rows) rows.push(seatCellRow(cells));

  if (sheet.podiumPosition === "bottom") rows.push(podiumRow());

  rows.push([{ value: sheet.legend, fontSize: 9, textColor: "#475569", columnSpan: columnCount }]);

  if (sheet.proofHash) {
    rows.push([
      {
        value: `SHA-256：${sheet.proofHash}`,
        fontSize: 8,
        textColor: "#64748b",
        columnSpan: columnCount,
      },
    ]);
  }

  const file = writeXlsxFile(rows, {
    sheet: "座位表",
    columns: Array.from({ length: columnCount }, () => ({ width: 16 })),
  });

  await file.toFile(sanitizeFileName(`${sheet.className}-第${sheet.round}轮座位表.xlsx`));
}
