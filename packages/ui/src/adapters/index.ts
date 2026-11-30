import { ElectronAdapter } from "./electron.js";
import { IndexedDbAdapter } from "./indexeddb.js";
import type { StorageAdapter } from "./types.js";

export type { ClassSummary, SessionRecord, StorageAdapter } from "./types.js";

/** Electron preload 注入 `window.seatApi`；没有则退回浏览器 IndexedDB */
export function createStorageAdapter(): StorageAdapter {
  if (globalThis.window?.seatApi) {
    return new ElectronAdapter(globalThis.window.seatApi);
  }

  return new IndexedDbAdapter();
}
