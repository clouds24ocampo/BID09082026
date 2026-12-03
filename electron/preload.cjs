'use strict';
// Minimal, read-only bridge. The renderer gets no Node access; it only learns it runs in the desktop shell.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bidocsDesktop', Object.freeze({
  platform: process.platform,
  isDesktop: true,
}));

// Mail bridge: one allow-listed call. The main process checks the caller and the method.
contextBridge.exposeInMainWorld('bidocsMail', Object.freeze({
  invoke: (method, args) => ipcRenderer.invoke('bidocs:mail', String(method), args),
}));

window.addEventListener('DOMContentLoaded', () => {
  document.documentElement.classList.add('is-desktop-app');
});
