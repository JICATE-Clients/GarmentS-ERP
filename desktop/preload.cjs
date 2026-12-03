// The ONE thing the Garment ERP web app may ask of the desktop shell: put a count
// on the taskbar icon. Nothing else crosses — no Node, no file system.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("raagamDesktop", {
  /** `png` is a data:image/png URL of the red circle; null clears it. */
  setBadge: (count, png) => ipcRenderer.send("raagam:badge", { count, png }),
  /** `png` is the WHOLE app icon with the count on its top-right; null restores it. */
  setIcon: (count, png) => ipcRenderer.send("raagam:icon", { count, png }),
});
