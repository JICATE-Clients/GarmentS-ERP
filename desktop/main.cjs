/**
 * GARMENT ERP — WINDOWS DESKTOP SHELL (user 2026-11-19: "Build desktop app").
 *
 * WHY THIS EXISTS. In a browser-installed app, Chrome draws the taskbar count
 * itself (dark circle) and no web page can change it. A desktop app draws the
 * count picture ITSELF, so it can be red with white text. Windows still decides
 * WHERE it goes: every taskbar count is an "overlay icon" at the bottom-right.
 *
 * What it does, and nothing more:
 *   - opens the live Garment ERP site (site.config.json "url", or GARMENT_URL) in
 *     one window, with its own saved login;
 *   - shows the red count the web app sends (components/pwa/app-badge.tsx
 *     draws it and calls window.raagamDesktop.setBadge);
 *   - opens any link to another site in the normal browser;
 *   - one copy at a time: starting it again brings the open window forward.
 *
 * LIMIT: web push does not reach an Electron window, so the count updates while
 * the app is open (Realtime + a one-minute re-read), not while it is closed.
 */
const { app, BrowserWindow, ipcMain, nativeImage, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

function readUrl() {
  if (process.env.GARMENT_URL) return process.env.GARMENT_URL;
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "site.config.json"), "utf8"));
    return typeof cfg.url === "string" ? cfg.url.trim() : "";
  } catch {
    return "";
  }
}

const START_URL = readUrl();
let win = null;
let plainIcon = null; // the icon with no count, to go back to at 0

app.setAppUserModelId("in.garment.erp.desktop");

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    const iconPath = app.isPackaged
      ? path.join(process.resourcesPath, "icon.png")
      : path.join(__dirname, "..", "public", "icons", "icon-512x512.png");
    plainIcon = nativeImage.createFromPath(iconPath);

    win = new BrowserWindow({
      width: 1366,
      height: 860,
      minWidth: 360,
      minHeight: 500,
      title: "Garment ERP",
      icon: iconPath,
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    if (!START_URL) {
      win.loadURL(
        "data:text/html;charset=utf-8," +
          encodeURIComponent(
            "<body style='font-family:system-ui;padding:40px'><h2>Garment ERP</h2>" +
              "<p>No site address is set. Put the live Garment ERP URL in <b>site.config.json</b> (\"url\") and build again.</p></body>",
          ),
      );
      return;
    }

    const origin = new URL(START_URL).origin;
    win.loadURL(START_URL);

    // Garment ERP pages stay in the window; anything else opens in the browser.
    const isOwn = (url) => {
      try {
        return new URL(url).origin === origin;
      } catch {
        return false;
      }
    };
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (isOwn(url)) return { action: "allow" };
      if (/^https?:/i.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    win.webContents.on("will-navigate", (e, url) => {
      if (isOwn(url)) return;
      e.preventDefault();
      if (/^https?:/i.test(url)) void shell.openExternal(url);
    });

    win.on("closed", () => {
      win = null;
    });
  });

  // The red count. Only the Garment ERP page may set it.
  ipcMain.on("raagam:badge", (e, msg) => {
    if (!win || e.sender !== win.webContents) return;
    const count = Number(msg && msg.count) || 0;
    if (count <= 0 || !msg.png) {
      win.setOverlayIcon(null, "");
      return;
    }
    const img = nativeImage.createFromDataURL(String(msg.png));
    if (img.isEmpty()) return;
    win.setOverlayIcon(img, `${count} unread mention${count === 1 ? "" : "s"}`);
  });

  // The count ON TOP of the icon (user 2026-11-19). Windows fixes an overlay at
  // the bottom-right, so the page sends the whole icon with the red count drawn
  // on its top-right corner and the window's own icon is swapped for it.
  ipcMain.on("raagam:icon", (e, msg) => {
    if (!win || e.sender !== win.webContents) return;
    win.setOverlayIcon(null, "");
    const count = Number(msg && msg.count) || 0;
    const img = count > 0 && msg.png ? nativeImage.createFromDataURL(String(msg.png)) : null;
    win.setIcon(img && !img.isEmpty() ? img : plainIcon);
  });

  app.on("window-all-closed", () => app.quit());
}
