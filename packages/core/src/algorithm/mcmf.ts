import { MinHeap } from "./min-heap.js";

/**
 * 最小费用最大流（Dijkstra + 势能），用于带随机扰动的最优排座。
 *
 * 图结构：源点 → 每名学生（容量 1，费用 0）→ 候选座位（容量 1，费用 = 惩罚项） → 汇点（容量 1，费用 0）。流量 = 学生数，即每人恰好一个座位。 所有费用非负，因此初始势能为
 * 0 时 Dijkstra 合法。
 */

interface FlowEdge {
  to: number;
  /** 反向边在 graph[to] 中的下标 */
  rev: number;
  capacity: number;
  cost: number;
}

export class MinCostFlow {
  private readonly graph: FlowEdge[][];

  private readonly potential: number[];

  constructor(nodeCount: number) {
    this.graph = Array.from({ length: nodeCount }, () => []);
    this.potential = Array.from<number>({ length: nodeCount }).fill(0);
  }

  addEdge(from: number, to: number, capacity: number, cost: number): void {
    const forward: FlowEdge = { to, rev: this.graph[to]!.length, capacity, cost };
    const backward: FlowEdge = {
      to: from,
      rev: this.graph[from]!.length,
      capacity: 0,
      cost: -cost,
    };

    this.graph[from]!.push(forward);
    this.graph[to]!.push(backward);
  }

  /** 返回实际流量与总费用；`required` 到达后立即停止 */
  run(source: number, sink: number, required: number): { flow: number; cost: number } {
    const nodeCount = this.graph.length;
    const distance = Array.from<number>({ length: nodeCount }).fill(0);
    const previousNode = Array.from<number>({ length: nodeCount }).fill(-1);
    const previousEdge = Array.from<number>({ length: nodeCount }).fill(-1);
    let flow = 0;
    let cost = 0;

    while (flow < required) {
      distance.fill(Number.POSITIVE_INFINITY);
      distance[source] = 0;

      const heap = new MinHeap();
      heap.push({ node: source, distance: 0 });

      while (heap.size > 0) {
        const current = heap.pop()!;

        if (current.distance > distance[current.node]!) continue;

        const edges = this.graph[current.node]!;

        for (let index = 0; index < edges.length; index++) {
          const edge = edges[index]!;

          if (edge.capacity <= 0) continue;

          const nextDistance =
            current.distance + edge.cost + this.potential[current.node]! - this.potential[edge.to]!;

          if (nextDistance < distance[edge.to]!) {
            distance[edge.to] = nextDistance;
            previousNode[edge.to] = current.node;
            previousEdge[edge.to] = index;
            heap.push({ node: edge.to, distance: nextDistance });
          }
        }
      }

      // 汇点不可达：剩余需求无解（预检通过时不应发生）
      if (distance[sink] === Number.POSITIVE_INFINITY) break;

      for (let node = 0; node < nodeCount; node++) {
        if (distance[node]! < Number.POSITIVE_INFINITY) this.potential[node]! += distance[node]!;
      }

      // 增广（所有容量为 1，路径上最多 1 单位）
      let node = sink;

      while (node !== source) {
        const parent = previousNode[node]!;

        if (parent === -1) throw new Error("最小费用流路径断裂，请报告为 bug");

        const edge = this.graph[parent]![previousEdge[node]!]!;

        edge.capacity -= 1;
        this.graph[node]![edge.rev]!.capacity += 1;
        node = parent;
      }

      flow += 1;
      cost += this.potential[sink]! - this.potential[source]!;
    }

    return { flow, cost };
  }

  /** 读取「学生 → 座位」的流向，用于还原分配结果 */
  usedTargets(from: number): number[] {
    const targets: number[] = [];

    for (const edge of this.graph[from]!) {
      // 反向边容量 > 0 代表正向边流出了 1 单位（容量减到 0）
      if (edge.capacity === 0 && edge.rev >= 0) targets.push(edge.to);
    }

    return targets;
  }
}
