const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('ccAPI', {
  moveWindow: (x, y) => ipcRenderer.send('move-window', { x, y }),
  openDashboard: () => ipcRenderer.send('open-dashboard'),
  getWindowPos: () => ipcRenderer.invoke('get-window-pos'),
  onNotification: (cb) => ipcRenderer.on('notification', (_e, data) => cb(data)),
  onPetState: (cb) => ipcRenderer.on('pet_state', (_e, state) => cb(state)),
})
