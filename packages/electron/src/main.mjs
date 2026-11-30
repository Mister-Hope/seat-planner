/**
 * 「公平排座」桌面版主进程。
 *
 * 为什么不用 `file://` 直接 loadFile：Chromium 把 `file://` 当成不透明来源，Vite 产物里的 ES module Web Worker
 * 会被拦（`Failed to construct 'Worker'`）。这里注册特权自定义协议 `app://bundle/…`，用 `protocol.handle` 从磁盘读文件，让页面与
 * worker 都跑在同一个安全来源下。
 *
 * 数据落在 `userData/seat-planner.sqlite`（sql.js 数据库文件），历史轮次由 seating_sessions 归档。
 */
import { existsSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { BrowserWindow, Menu, app, ipcMain, protocol, session, shell } from "electron";

import { openClassDatabase } from "./db.mjs";
import { registerSeatIpc } from "./ipc.mjs";

const APP_DIR = path.resolve(import.meta.dirname, "..");
const log = (message) => process.stdout.write(`${message}\n`);
const logError = (message) => process.stderr.write(`${message}\n`);

/** 打包后：`resources/web`；开发时：`packages/electron/web-dist`（由 `pnpm prepare-web` 生成）。 */
const WEB_ROOT = app.isPackaged
  ? path.join(process.resourcesPath, "web")
  : path.join(APP_DIR, "web-dist");

const SCHEME = "app";
const HOST = "bundle";
const ENTRY_URL = `${SCHEME}://${HOST}/index.html`;
const WINDOW_TITLE = "公平排座";

/** 自定义协议必须在 app ready 之前登记特权，才能当成「安全 + 标准」来源（Worker / fetch 都依赖它）。 */
protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      codeCache: true,
    },
  },
]);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};

function mimeType(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

/**
 * `app://` 响应的 CSP。
 *
 * - `script-src 'self'`：只用打包产物里的脚本，不允许内联 / 远程脚本；
 * - `style-src 'self' 'unsafe-inline'`：Vue / Tailwind 运行时会写内联 style；
 * - `img-src 'self' data: blob:`：导出预览与图标会用到 data:/blob:；
 * - `worker-src 'self' blob:`：为未来的 Web Worker 预留，当前求解在渲染线程同步执行；
 * - `connect-src 'self' https: http://localhost:* http://127.0.0.1:*`：凭证签章 POST 到用户自建的 Worker；
 *   本地联调允许明文 localhost（store.setWorkerEndpoint 也只放行这两种主机）。
 */
export const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ");

const APP_RESPONSE_HEADERS = {
  "cache-control": "no-cache",
  "content-security-policy": APP_CSP,
};

/** 把 `app://bundle/<相对路径>` 映射到 `WEB_ROOT` 下的文件，越界一律 403。 */
async function handleAppRequest(request) {
  const url = new URL(request.url);
  if (url.host !== HOST) return new Response("Not Found", { status: 404 });

  const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
  const filePath = path.resolve(WEB_ROOT, relative);
  if (filePath !== WEB_ROOT && !filePath.startsWith(`${WEB_ROOT}${path.sep}`)) {
    return new Response("Forbidden", { status: 403 });
  }

  try {
    const body = await readFile(filePath);
    return new Response(body, {
      status: 200,
      headers: { ...APP_RESPONSE_HEADERS, "content-type": mimeType(filePath) },
    });
  } catch {
    if (path.extname(filePath) === "") {
      const fallback = await readFile(path.join(WEB_ROOT, "index.html"));
      return new Response(fallback, {
        status: 200,
        headers: { ...APP_RESPONSE_HEADERS, "content-type": MIME_TYPES[".html"] },
      });
    }
    return new Response("Not Found", { status: 404 });
  }
}

/** 把渲染进程的 console 原样转出来，便于本地/CI 抓 worker、协议类报错。 */
function forwardConsole(window) {
  window.webContents.on("console-message", (...args) => {
    const [, details] = args;
    if (details && typeof details === "object" && "message" in details) {
      log(
        `[renderer:${String(details.level)}] ${String(details.message)} (${details.sourceId ?? "?"}:${details.lineNumber ?? 0})`,
      );
      return;
    }
    log(`[renderer:${String(args[1])}] ${String(args[2])} (${String(args[4])}:${String(args[3])})`);
  });
  window.webContents.on("did-fail-load", (_event, code, description, url) => {
    logError(`[seat] 页面加载失败 ${code} ${description} ${url}`);
  });
  window.webContents.on("render-process-gone", (_event, gone) => {
    logError(`[seat] 渲染进程退出：${gone.reason}`);
  });
}

/** 导出 xlsx / .seatpkg 时不弹「另存为」，直接落到下载目录。 */
function configureDownloads() {
  const dir = app.getPath("downloads");
  mkdirSync(dir, { recursive: true });
  session.defaultSession.on("will-download", (_event, item) => {
    item.setSavePath(path.join(dir, item.getFilename()));
    item.once("done", (_event, state) => log(`[download] ${state} ${item.getSavePath()}`));
  });
}

/**
 * 权限默认全部拒绝：本应用不需要摄像头/麦克风/地理位置，也不允许挂 webview。 唯一放行的是剪贴板——凭证校验要支持「从剪贴板粘贴」，而且只对自家 `app://bundle/`
 * 页面放行。
 */
const ALLOWED_PERMISSIONS = new Set(["clipboard-read", "clipboard-sanitized-write"]);

/** @param {string} url */
function isTrustedPage(url) {
  return url.startsWith(`${SCHEME}://${HOST}/`);
}

function configureSecurity() {
  // Electron 的权限 API 是回调式，这里只有同步判定，无法改成 await
  /* oxlint-disable promise/prefer-await-to-callbacks */
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission) && isTrustedPage(webContents?.getURL() ?? ""));
  });
  session.defaultSession.setPermissionCheckHandler(
    (webContents, permission) =>
      ALLOWED_PERMISSIONS.has(permission) && isTrustedPage(webContents?.getURL() ?? ""),
  );
  /* oxlint-enable promise/prefer-await-to-callbacks */

  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => {
      event.preventDefault();
      logError("[seat] 已拦截 webview 挂载");
    });
  });
}

async function createWindow() {
  const window = new BrowserWindow({
    width: 1380,
    height: 920,
    minWidth: 1024,
    minHeight: 720,
    title: WINDOW_TITLE,
    backgroundColor: "#f8fafc",
    show: false,
    webPreferences: {
      // preload 是单文件 CommonJS（通道名内联，不能 require 本地文件），因此可以在沙箱下运行
      preload: path.join(import.meta.dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  window.on("page-title-updated", (event) => {
    event.preventDefault();
    window.setTitle(WINDOW_TITLE);
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://") || url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(`${SCHEME}://${HOST}/`)) return;
    event.preventDefault();
    logError(`[seat] 已拦截窗口内导航：${url}`);
  });

  // preload 加载失败会让 window.seatApi 缺失、UI 退回浏览器存储：必须留下明确日志
  window.webContents.on("preload-error", (_event, preloadPath, error) => {
    logError(`[seat] preload 加载失败（${preloadPath}）：${error.message}`);
  });

  forwardConsole(window);
  window.once("ready-to-show", () => window.show());

  if (!existsSync(path.join(WEB_ROOT, "index.html"))) {
    logError(
      `[seat] 找不到网页产物：${WEB_ROOT}/index.html。先跑 \`pnpm --filter @seat/ui build\`。`,
    );
  }

  log(`[seat] 加载 ${ENTRY_URL}（web root: ${WEB_ROOT}）`);
  await window.loadURL(ENTRY_URL);
}

async function setupWindow() {
  try {
    log("[seat] app ready");

    if (process.platform === "darwin" && !app.isPackaged) {
      const devIcon = path.join(APP_DIR, "build/icon.png");
      if (existsSync(devIcon)) app.dock?.setIcon(devIcon);
    }

    configureSecurity();

    // 数据库与 IPC 必须在窗口创建前就绪，否则渲染进程首帧的 listClasses 会打到未注册通道
    const databasePath = path.join(app.getPath("userData"), "seat-planner.sqlite");
    const store = await openClassDatabase({ filePath: databasePath });
    registerSeatIpc(ipcMain, store);
    log(`[seat] SQLite 已就绪：${databasePath}`);

    protocol.handle(SCHEME, handleAppRequest);
    configureDownloads();
    if (process.platform !== "darwin") Menu.setApplicationMenu(null);
    await createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) void createWindow();
    });
  } catch (error) {
    logError(`[seat] 启动失败：${error instanceof Error ? error.stack : String(error)}`);
    app.exit(1);
  }
}

/** 启动入口。不要在顶层 `await app.whenReady()`（ESM main 会与 ready 互相等待）。 */
function boot() {
  const isPrimaryInstance = app.requestSingleInstanceLock();
  if (!isPrimaryInstance) {
    app.quit();
    return;
  }

  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  if (app.isReady()) void setupWindow();
  else app.once("ready", () => void setupWindow());
}

boot();
