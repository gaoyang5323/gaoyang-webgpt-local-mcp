const {app,BrowserWindow,Menu,dialog,shell}=require('electron')
const path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),os=require('node:os')
const url='http://127.0.0.1:'+(Number(process.env.XT_PORT||18744))+'/', mac=process.platform==='darwin', preview=process.argv.includes('--verify-ui')
const dir=process.env.XT_HOME||path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'Library','Application Support'),'XiaotongGateway')
const portable=mac||fs.existsSync(path.join(__dirname,'portable.flag'))
const cfg=portable?path.join(dir,'services.json'):path.join(__dirname,'services.json')
let win,child
app.setName('WebGPT to Local MCP by Gaoyang')
app.setPath('userData',path.join(app.getPath('appData'),preview?'XiaotongPreview':'XiaotongWindow'))
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function running(){
 try{const r=await fetch(url+'state',{signal:AbortSignal.timeout(1200)});return (await r.json()).tools.some(t=>t[0]==='gateway_status')}catch{return false}
}
async function boot(){
 fs.mkdirSync(dir,{recursive:true,mode:0o700})
 if(portable&&!fs.existsSync(cfg))fs.copyFileSync(path.join(__dirname,'services.json'),cfg)
 if(!await running()){
  const log=fs.openSync(path.join(dir,'desktop.log'),'a',0o600)
  child=spawn(process.execPath,[path.join(__dirname,'gateway.mjs')],{cwd:__dirname,windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:'1',XT_CONFIG:cfg,...(portable?{XT_PORTABLE:'1'}:{})},stdio:['ignore',log,log]})
  fs.closeSync(log)
  for(let n=0;n<55&&!await running();n++)await wait(250)
  if(!await running())throw Error('无法连接本机网关，请查看 '+dir+'/desktop.log')
 }
 const icon=path.join(__dirname,'logo.png')
 if(mac)app.dock.setIcon(icon)
 win=new BrowserWindow({width:1200,height:824,minWidth:900,minHeight:650,show:false,backgroundColor:'#f6f7fb',icon,title:'WebGPT to Local MCP by Gaoyang',autoHideMenuBar:!mac,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,devTools:false}})
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 win.webContents.on('will-navigate',(e,u)=>{if(u!==url)e.preventDefault()})
 win.webContents.session.setPermissionRequestHandler((wc,perm,cb)=>cb(false))
 const menu=[{label:'WebGPT to Local MCP by Gaoyang',submenu:[{label:'打开服务配置目录',click:()=>shell.showItemInFolder(cfg)},{label:'打开日志目录',click:()=>shell.openPath(dir)},...(portable?[{label:'打开文件工作区',click:()=>shell.openPath(path.join(os.homedir(),'XiaotongFiles'))}]:[]),{role:'quit',label:'退出窗口'}]},{role:'editMenu',label:'编辑'},{role:'viewMenu',label:'视图'}]
 Menu.setApplicationMenu(Menu.buildFromTemplate(menu))
 await win.loadURL(url)
 if(preview){
  await wait(1500)
  const stat=await win.webContents.executeJavaScript("document.querySelector('#metrics').innerText")
  fs.writeFileSync(path.join(__dirname,'window-test.txt'),stat)
  fs.writeFileSync(path.join(__dirname,'window.png'),(await win.webContents.capturePage()).resize({width:920}).toPNG())
  app.quit()
 }else win.show()
}
if(!app.requestSingleInstanceLock())app.quit()
else{
 app.on('second-instance',()=>{if(win){win.restore();win.show();win.focus()}})
 app.on('window-all-closed',()=>app.quit())
 app.on('before-quit',()=>{child?.kill()})
 app.whenReady().then(boot).catch(e=>{if(!preview)dialog.showErrorBox('启动失败',e.message);else fs.writeFileSync(path.join(__dirname,'window-test.txt'),String(e));app.quit()})
}
