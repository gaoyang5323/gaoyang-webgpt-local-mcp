const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('desk',{invoke:(name,data={})=>ipcRenderer.invoke('gateway',name,data)})
