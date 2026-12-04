const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('wmsAPI', {
  isDesktop: true,
  window: {
    minimize: () => ipcRenderer.send('window-minimize'),
    maximize: () => ipcRenderer.send('window-maximize'),
    close: () => ipcRenderer.send('window-close'),
  },
  // Impressão silenciosa nativa para etiquetas 100x70mm no app desktop
  printer: {
    list: () => ipcRenderer.invoke('print-get-printers'),
    printHtmlSilent: (opts) => ipcRenderer.invoke('print-html-silent', opts),
  },
})
