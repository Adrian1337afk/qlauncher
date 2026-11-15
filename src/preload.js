// Bridge between the sandboxed UI and the main process. Only `invoke` and event listeners
// are exposed; the renderer never gets Node access.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('q', {
  async call(channel, ...args) {
    const r = await ipcRenderer.invoke(channel, ...args);
    if (!r.ok) throw new Error(r.error);
    return r.value;
  },
  on(channel, cb) {
    if (!['log', 'progress', 'state', 'ms-code', 'update'].includes(channel)) return () => {};
    const fn = (_e, payload) => cb(payload);
    ipcRenderer.on(channel, fn);
    return () => ipcRenderer.removeListener(channel, fn);
  },
});
