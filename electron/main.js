const { app, BrowserWindow, ipcMain, dialog } = require('electron')
const path = require('path')

const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged

// ─── Janela Principal (100% conectada à API na nuvem — sem banco local Turso/SQLite) ──
let mainWindow
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    frame: false,
    backgroundColor: '#0f1117',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
    icon: path.join(__dirname, '../public/icon.png'),
  })

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173')
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }
}

app.whenReady().then(() => {
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  if (app.isPackaged) {
    const { autoUpdater } = require('electron-updater')
    autoUpdater.autoDownload = true
    autoUpdater.checkForUpdates().catch(() => {})

    autoUpdater.on('update-available', (info) => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: 'Atualização Disponível',
        message: `Nova versão ${info.version} disponível! Baixando em segundo plano...`,
        buttons: ['OK'],
      })
    })

    autoUpdater.on('update-downloaded', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      dialog
        .showMessageBox(mainWindow, {
          type: 'info',
          title: 'Atualização Pronta',
          message: 'A atualização foi baixada. O aplicativo será reiniciado para instalar.',
          buttons: ['Reiniciar Agora', 'Depois'],
        })
        .then((result) => {
          if (result.response === 0) autoUpdater.quitAndInstall()
        })
    })
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

ipcMain.on('window-minimize', () => mainWindow?.minimize())
ipcMain.on('window-maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.restore()
  } else {
    mainWindow?.maximize()
  }
})
ipcMain.on('window-close', () => mainWindow?.close())

ipcMain.handle('print-get-printers', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return []
  return await mainWindow.webContents.getPrintersAsync()
})

ipcMain.handle('print-html-silent', async (_event, { html, deviceName } = {}) => {
  if (!html) throw new Error('HTML da etiqueta vazio.')
  const printWin = new BrowserWindow({
    show: false,
    width: 420,
    height: 300,
    webPreferences: {
      sandbox: false,
      contextIsolation: true,
    },
  })
  try {
    await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(String(html))}`)
    await new Promise((r) => setTimeout(r, 150))
    return await new Promise((resolve) => {
      printWin.webContents.print(
        {
          silent: true,
          printBackground: true,
          ...(deviceName ? { deviceName: String(deviceName) } : {}),
          margins: { marginType: 'none' },
          pageSize: { width: 100000, height: 70000 },
        },
        (success, failureReason) => {
          resolve({ success: Boolean(success), error: failureReason || null })
        },
      )
    })
  } finally {
    if (!printWin.isDestroyed()) printWin.destroy()
  }
})
