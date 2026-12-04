const { app, BrowserWindow, Menu, dialog, protocol, session } = require("electron");
const { readFile } = require("node:fs/promises");
const path = require("node:path");

const scheme = "hotwire";
const appUrl = `${scheme}://cam/index.html`;
const assetRoot = path.join(__dirname, "..");
const scripts = [
  "app.js", "geometry.js", "planner.js", "presets.js", "preview.js", "worker.js"
];
const assets = new Map([
  ["/index.html", "text/html"],
  ["/style.css", "text/css"],
  ...scripts.map(name => [`/${name}`, "text/javascript"])
]);
const contentPolicy = "default-src 'none'; script-src 'self'; style-src 'self'; worker-src 'self'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

protocol.registerSchemesAsPrivileged([
  { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } }
]);

async function serveAsset(request) {
  const { host, pathname, username, password } = new URL(request.url);
  const contentType = assets.get(pathname);
  if (request.method !== "GET" || host !== "cam" || username || password || !contentType) {
    return new Response("Asset not found.", { status: 404 });
  }

  const contents = await readFile(path.join(assetRoot, pathname.slice(1)));
  return new Response(contents, { headers: {
    "Content-Type": `${contentType}; charset=utf-8`,
    "Content-Security-Policy": contentPolicy,
    "X-Content-Type-Options": "nosniff"
  } });
}

function configureSession() {
  const desktop = session.defaultSession;
  desktop.setPermissionCheckHandler(() => false);
  desktop.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  desktop.on("will-download", (event, item, contents) => {
    const filename = item.getFilename();
    const extension = path.extname(filename);
    if (contents.getURL() !== appUrl || !item.getURL().startsWith("blob:") ||
        ![".nc", ".json"].includes(extension)) {
      event.preventDefault();
      return;
    }

    item.setSaveDialogOptions({
      title: extension === ".nc" ? "Save G-code" : "Save JSON",
      defaultPath: path.join(app.getPath("documents"), path.basename(filename)),
      filters: extension === ".nc" ? [{ name: "G-code", extensions: ["nc"] }] :
        [{ name: "JSON", extensions: ["json"] }]
    });
    item.once("done", (_event, status) => {
      const window = BrowserWindow.fromWebContents(contents);
      if (status === "interrupted" && window) {
        void dialog.showMessageBox(window, {
          type: "error",
          message: "The file could not be saved.",
          detail: "Try saving to a writable folder."
        });
      }
    });
  });
}

function createWindow() {
  const window = new BrowserWindow({
    title: "Hotwire CAM",
    width: 1360,
    height: 960,
    minWidth: 760,
    minHeight: 580,
    backgroundColor: "#101719",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  window.webContents.on("will-navigate", event => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void window.loadURL(appUrl).catch(error => {
    dialog.showErrorBox("Hotwire CAM could not start", error.message);
    app.quit();
  });
}

app.whenReady().then(() => {
  protocol.handle(scheme, serveAsset);
  configureSession();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === "darwin" ? [{ role: "appMenu" }] : [{ role: "fileMenu" }]),
    { role: "editMenu" },
    { label: "View", submenu: [
      { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" },
      { type: "separator" }, { role: "togglefullscreen" }
    ] }
  ]));
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch(error => {
  dialog.showErrorBox("Hotwire CAM could not start", error.message);
  app.quit();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
