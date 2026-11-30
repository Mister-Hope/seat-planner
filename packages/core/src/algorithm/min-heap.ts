export interface HeapItem {
  node: number;
  distance: number;
}

/** 最小堆：MCMF 的 Dijkstra 用它取当前最近节点 */
export class MinHeap {
  private readonly items: HeapItem[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: HeapItem): void {
    this.items.push(item);
    this.bubbleUp(this.items.length - 1);
  }

  pop(): HeapItem | undefined {
    const top = this.items[0];
    const last = this.items.pop();

    if (!top || !last) return top;

    if (this.items.length > 0) {
      this.items[0] = last;
      this.sinkDown(0);
    }

    return top;
  }

  private bubbleUp(start: number): void {
    let index = start;

    while (index > 0) {
      const parent = (index - 1) >> 1;
      const current = this.items[index]!;
      const parentItem = this.items[parent]!;

      if (parentItem.distance <= current.distance) break;

      this.items[index] = parentItem;
      this.items[parent] = current;
      index = parent;
    }
  }

  private sinkDown(start: number): void {
    let index = start;

    for (;;) {
      const left = index * 2 + 1;
      const right = left + 1;
      let smallest = index;

      if (left < this.items.length && this.items[left]!.distance < this.items[smallest]!.distance) {
        smallest = left;
      }

      if (
        right < this.items.length &&
        this.items[right]!.distance < this.items[smallest]!.distance
      ) {
        smallest = right;
      }

      if (smallest === index) break;

      const swap = this.items[index]!;

      this.items[index] = this.items[smallest]!;
      this.items[smallest] = swap;
      index = smallest;
    }
  }
}
