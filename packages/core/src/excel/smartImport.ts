import * as XLSX from "xlsx";

/**
 * Excel 智能导入：
 *
 * - 支持 .xlsx / .xls / .csv（SheetJS 统一按 array 读取）
 * - 自动跳过合并大标题，在前 10 行里找表头
 * - 中英文同义词模糊匹配：姓名（必填）/学号/性别/备注/幸运分
 * - 返回原始矩阵 + 建议映射，UI 可让老师手动纠正后再解析
 */

export type ImportField = "name" | "studentNo" | "gender" | "note" | "cumulativeScore";

export type FieldMapping = Record<ImportField, number | null>;

export interface ParsedStudentWorkbook {
  sheetName: string;
  /** 原始单元格文本（已 trim），包含表头之前的大标题行 */
  matrix: string[][];
  headerRowIndex: number;
  headers: string[];
  mapping: FieldMapping;
  warnings: string[];
}

export interface ImportedStudentRow {
  studentNo: string;
  name: string;
  gender: string;
  note: string;
  cumulativeScore: number;
}

export interface ExtractResult {
  students: ImportedStudentRow[];
  warnings: string[];
  skippedRows: number;
}

const SYNONYMS: Record<ImportField, readonly string[]> = {
  name: ["姓名", "学生姓名", "名字", "学生", "考生姓名", "name", "studentname", "student"],
  studentNo: [
    "学号",
    "考号",
    "学籍号",
    "学生编号",
    "编号",
    "序号",
    "studentno",
    "studentid",
    "no",
    "id",
  ],
  gender: ["性别", "sex", "gender"],
  note: ["备注", "说明", "备注信息", "特殊说明", "remark", "remarks", "note", "memo"],
  cumulativeScore: [
    "幸运分",
    "累计分",
    "累计幸运分",
    "幸运度",
    "积分",
    "当前积分",
    "分数",
    "score",
    "luckyscore",
    "cumulativescore",
  ],
};

const FIELD_LABELS: Record<ImportField, string> = {
  name: "姓名",
  studentNo: "学号",
  gender: "性别",
  note: "备注",
  cumulativeScore: "幸运分",
};

function normalizeHeader(value: string): string {
  return value.replaceAll(/[\s\u3000:：()（）【】[\]_\-/\\]/g, "").toLowerCase();
}

function normalizeCell(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);

  return "";
}

/**
 * 「序号」「编号」「no」「id」这类表头在真实名单里常常是行号而不是学号。 把它们认成学号会让「按学号增量合并」按行号错位匹配，所以直接不参与学号映射， 由 analyze
 * 阶段提示「未识别到学号列，将回退按姓名匹配」。
 */
const WEAK_STUDENT_NO_SYNONYMS = new Set(["序号", "编号", "no", "id"]);

function matchField(header: string): { field: ImportField; score: number } | null {
  const normalized = normalizeHeader(header);

  if (normalized.length === 0) return null;

  let best: { field: ImportField; score: number } | null = null;

  for (const field of Object.keys(SYNONYMS) as ImportField[]) {
    for (const synonym of SYNONYMS[field]) {
      const target = normalizeHeader(synonym);

      if (target.length === 0) continue;

      let score = 0;

      if (normalized === target) score = 100 + target.length;
      else if (target.length >= 2 && normalized.includes(target)) score = target.length;
      else if (normalized.length >= 2 && target.includes(normalized)) score = normalized.length;

      if (score > 0 && WEAK_STUDENT_NO_SYNONYMS.has(synonym)) continue;

      if (score > 0 && (!best || score > best.score)) best = { field, score };
    }
  }

  return best;
}

function buildMapping(headers: string[]): FieldMapping {
  const mapping: FieldMapping = {
    name: null,
    studentNo: null,
    gender: null,
    note: null,
    cumulativeScore: null,
  };
  const usedColumns = new Set<number>();
  const candidates: { field: ImportField; column: number; score: number }[] = [];

  headers.forEach((header, column) => {
    const matched = matchField(header);

    if (matched) candidates.push({ field: matched.field, column, score: matched.score });
  });

  // 高分优先，同一列不能同时当两个字段
  candidates.sort((left, right) => right.score - left.score);

  for (const candidate of candidates) {
    if (mapping[candidate.field] != null || usedColumns.has(candidate.column)) continue;

    mapping[candidate.field] = candidate.column;
    usedColumns.add(candidate.column);
  }

  return mapping;
}

/** 表头打分用「映射得分之和」而不是「命中字段数」： 否则单列名单里的大标题「学生名单」（子串命中「学生」，得 1 分）会和真正的表头「姓名」 （精确命中，100+ 分）打平，导致大标题被当成表头。 */
function mappingScore(mapping: FieldMapping, headers: string[]): number {
  let total = 0;

  for (const [field, column] of Object.entries(mapping)) {
    if (column == null) continue;

    const matched = matchField(headers[column] ?? "");

    if (matched && matched.field === field) total += matched.score;
  }

  return total;
}

function readWorkbook(data: ArrayBuffer | Uint8Array): XLSX.WorkBook {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf;

  // .csv 不是压缩包，直接按文本交给 SheetJS；中文 CSV 常见 UTF-8 与 GBK 两种编码
  if (!isZip && !isOle) {
    const utf8 = new TextDecoder("utf-8").decode(bytes);

    if (!utf8.includes("\uFFFD")) return XLSX.read(utf8, { type: "string" });

    try {
      return XLSX.read(new TextDecoder("gbk").decode(bytes), { type: "string" });
    } catch {
      return XLSX.read(utf8, { type: "string" });
    }
  }

  return XLSX.read(bytes, { type: "array" });
}

export function analyzeStudentWorkbook(data: ArrayBuffer | Uint8Array): ParsedStudentWorkbook {
  const workbook = readWorkbook(data);
  const sheetName = workbook.SheetNames[0];

  if (!sheetName) throw new Error("Excel 里没有任何工作表");

  const sheet = workbook.Sheets[sheetName]!;
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: "",
    blankrows: false,
  });
  const matrix = rawRows.map((row) => row.map((cell) => normalizeCell(cell)));
  const warnings: string[] = [];
  const scanLimit = Math.min(10, matrix.length);
  let headerRowIndex = -1;
  let bestScore = 0;
  let headers: string[] = [];

  for (let rowIndex = 0; rowIndex < scanLimit; rowIndex++) {
    const row = matrix[rowIndex] ?? [];
    const mapping = buildMapping(row);
    const score = mapping.name == null ? 0 : mappingScore(mapping, row);

    if (score > bestScore) {
      bestScore = score;
      headerRowIndex = rowIndex;
      headers = row;
    }
  }

  if (headerRowIndex === -1 || bestScore === 0) {
    throw new Error("未能识别表头：请确保表格中包含「姓名」列（学号/性别/备注/幸运分可选）");
  }

  const mapping = buildMapping(headers);

  if (mapping.studentNo == null) {
    warnings.push("未识别到学号列：后续「按学号合并」不可用，将回退为按姓名匹配");
  }

  return { sheetName, matrix, headerRowIndex, headers, mapping, warnings };
}

/** 表头行之后的所有非空数据行 */
export function extractStudentRows(
  parsed: ParsedStudentWorkbook,
  mapping: FieldMapping = parsed.mapping,
): ExtractResult {
  if (mapping.name == null) throw new Error("必须指定「姓名」列");

  const students: ImportedStudentRow[] = [];
  const warnings: string[] = [];
  const seenStudentNo = new Set<string>();
  const seenName = new Set<string>();
  let skippedRows = 0;

  for (let rowIndex = parsed.headerRowIndex + 1; rowIndex < parsed.matrix.length; rowIndex++) {
    const row = parsed.matrix[rowIndex] ?? [];
    const name = cellAt(row, mapping.name);

    if (name.length === 0) {
      skippedRows++;
      continue;
    }

    const studentNo = cellAt(row, mapping.studentNo);
    const gender = normalizeGender(cellAt(row, mapping.gender));
    const note = cellAt(row, mapping.note);
    const scoreText = cellAt(row, mapping.cumulativeScore);
    let cumulativeScore = 0;

    if (scoreText.length > 0) {
      const parsedScore = Number(scoreText);

      if (Number.isFinite(parsedScore)) cumulativeScore = Math.round(parsedScore);
      else
        warnings.push(
          `第 ${rowIndex + 1} 行「${name}」的幸运分「${scoreText}」不是数字，按 0 处理`,
        );
    }

    if (studentNo.length === 0) {
      warnings.push(`第 ${rowIndex + 1} 行「${name}」没有学号`);
    } else if (seenStudentNo.has(studentNo)) {
      warnings.push(`学号 ${studentNo} 重复，仅保留第一行（${name}）`);
      continue;
    } else {
      seenStudentNo.add(studentNo);
    }

    if (seenName.has(name)) warnings.push(`姓名「${name}」出现多次，请确认是否重名`);

    seenName.add(name);
    students.push({ studentNo, name, gender, note, cumulativeScore });
  }

  return { students, warnings, skippedRows };
}

function cellAt(row: string[], column: number | null): string {
  if (column == null) return "";

  return row[column] ?? "";
}

export function normalizeGender(value: string): string {
  const normalized = value.trim().toLowerCase();

  if (["男", "男生", "m", "male", "1"].includes(normalized)) return "男";
  if (["女", "女生", "f", "female", "0"].includes(normalized)) return "女";

  return value.trim();
}

export function fieldLabel(field: ImportField): string {
  return FIELD_LABELS[field];
}

export const IMPORT_FIELDS: readonly ImportField[] = [
  "name",
  "studentNo",
  "gender",
  "note",
  "cumulativeScore",
];

/** 下载的导入模板：一行表头 + 一行示例 */
export function buildStudentTemplateArrayBuffer(): ArrayBuffer {
  const worksheet = XLSX.utils.aoa_to_sheet([
    ["姓名", "学号", "性别", "备注", "幸运分"],
    ["张三", "20260101", "男", "", 0],
    ["李四", "20260102", "女", "视力不好，尽量前排", 2],
  ]);

  worksheet["!cols"] = [{ wch: 12 }, { wch: 14 }, { wch: 8 }, { wch: 28 }, { wch: 10 }];

  const workbook = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(workbook, worksheet, "学生名单");

  return XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}
