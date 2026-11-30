import { parseSeatId } from "./board.js";

/** 座位的人类阅读顺序：先行后列，数字按大小比较。 注意凭证规范化用的是**字典序**（`seatId` 字符串直接排序），两者不要混用。 */
export function compareSeatIds(left: string, right: string): number {
  const a = parseSeatId(left);
  const b = parseSeatId(right);

  if (a && b) return a.row - b.row || a.col - b.col;

  return left < right ? -1 : left > right ? 1 : 0;
}
