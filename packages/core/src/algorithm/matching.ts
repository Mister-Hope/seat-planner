/**
 * 二分图最大匹配（Kuhn 增广路）。
 *
 * 用途：排座前的可行性预检——硬约束（固定座位/行列/分值/幸运度候选）下 是否还存在完美匹配。20~100 人、400 座位的规模，O(V·E) 完全够用，
 * 而且比最大流更容易在失败时提取「到底是哪几名学生挤在一起」。
 */
export interface BipartiteGraph {
  /** 左侧节点数（学生） */
  leftCount: number;
  /** 右侧节点数（座位） */
  rightCount: number;
  /** Adjacency[i] = 第 i 名学生允许的座位下标（不能有重复） */
  adjacency: readonly (readonly number[])[];
}

export interface MatchingResult {
  /** 每名学生匹配到的座位下标；-1 表示未匹配 */
  matchedSeat: number[];
  /** 每个座位匹配到的学生下标；-1 表示空置 */
  matchedStudent: number[];
  matchedCount: number;
  unmatchedStudents: number[];
}

export function maximumMatching(graph: BipartiteGraph): MatchingResult {
  const matchedSeat = Array.from<number>({ length: graph.leftCount }).fill(-1);
  const matchedStudent = Array.from<number>({ length: graph.rightCount }).fill(-1);
  let matchedCount = 0;

  for (let student = 0; student < graph.leftCount; student++) {
    const visited = new Uint8Array(graph.rightCount);

    if (tryKuhn(graph, student, visited, matchedSeat, matchedStudent)) matchedCount++;
  }

  const unmatchedStudents: number[] = [];

  for (let student = 0; student < graph.leftCount; student++) {
    if (matchedSeat[student] === -1) unmatchedStudents.push(student);
  }

  return { matchedSeat, matchedStudent, matchedCount, unmatchedStudents };
}

function tryKuhn(
  graph: BipartiteGraph,
  student: number,
  visited: Uint8Array,
  matchedSeat: number[],
  matchedStudent: number[],
): boolean {
  for (const seat of graph.adjacency[student] ?? []) {
    if (visited[seat] === 1) continue;

    visited[seat] = 1;

    const occupant = matchedStudent[seat] ?? -1;

    if (occupant === -1 || tryKuhn(graph, occupant, visited, matchedSeat, matchedStudent)) {
      matchedSeat[student] = seat;
      matchedStudent[seat] = student;

      return true;
    }
  }

  return false;
}

/**
 * 用交替可达集提取 Hall 反例（阻塞集）： 从所有未匹配学生出发，沿「未匹配边 → 匹配边」交替走， 到达的左侧集合 S 满足 |N(S)| = |S| - 未匹配数 <
 * |S|——这正是一组互相挤占的学生。
 */
export function findBlockingSet(
  graph: BipartiteGraph,
  matching: MatchingResult,
): { studentIndices: number[]; seatIndices: number[] } {
  const reachedSeat = new Uint8Array(graph.rightCount);
  const reachedStudent = new Uint8Array(graph.leftCount);
  const queue: number[] = [];

  for (const student of matching.unmatchedStudents) {
    reachedStudent[student] = 1;
    queue.push(student);
  }

  while (queue.length > 0) {
    const student = queue.pop()!;

    for (const seat of graph.adjacency[student] ?? []) {
      if (reachedSeat[seat] === 1) continue;

      reachedSeat[seat] = 1;

      const occupant = matching.matchedStudent[seat] ?? -1;

      if (occupant !== -1 && reachedStudent[occupant] === 0) {
        reachedStudent[occupant] = 1;
        queue.push(occupant);
      }
    }
  }

  const studentIndices: number[] = [];
  const seatIndices: number[] = [];

  for (let i = 0; i < graph.leftCount; i++) if (reachedStudent[i] === 1) studentIndices.push(i);

  for (let i = 0; i < graph.rightCount; i++) if (reachedSeat[i] === 1) seatIndices.push(i);

  return { studentIndices, seatIndices };
}
