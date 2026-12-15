const {app,BrowserWindow,Menu,dialog,Tray,nativeImage,ipcMain,Notification}=require('electron')
const path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process'),os=require('node:os')
const {pathToFileURL}=require('node:url')
const {native}=require('./native.cjs')
const port=Number(process.env.XT_PORT||18744)
const origin='http://127.0.0.1:'+port, mac=process.platform==='darwin', preview=process.argv.includes('--verify-ui')
const dir=process.env.XT_HOME||path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'Library','Application Support'),'XiaotongGateway')
const cfg=path.join(dir,'services.json')
const doc=path.join(__dirname,'index.html'),title='WebGPT to Local MCP by Gaoyang'
let win,child,tray,quitting=false,hiddenTimer,settings,opening
let lastRequest,balloon
function notify(body){
 if(!Notification.isSupported()||preview||quitting)return
 balloon=new Notification({title:'WebGPT MCP · Gaoyang',body,silent:true})
 balloon.on('click',()=>reveal())
 balloon.show()
}
async function monitor(){
 if(quitting||preview)return
 try{
  const s=await state(), id=s.pending.at(-1)?.id
  tray?.setToolTip(title+(s.paused?' · 已暂停':s.pending.length?' · '+s.pending.length+' 项待审批':''))
  if(id&&lastRequest!==id&&!win?.isFocused())notify('有新的操作等待审批，点击打开控制台。')
  lastRequest=id
 }catch{}
}
app.setName(title)
app.setPath('userData',path.join(app.getPath('appData'),preview?'GaoyangPreview':'GaoyangWebGPT'))
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function state(){
 const r=await fetch(origin+'/state',{redirect:'error',signal:AbortSignal.timeout(2000)})
 if(!r.ok)throw Error('无法连接本机网关')
 return r.json()
}
async function running(){
 try{return (await state()).tools.some(t=>t[0]==='gateway_status')}catch{return false}
}
const iconPath=path.join(__dirname,'logo.png')
async function invoke(e,cmd,data){
 if(!win||e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame||e.senderFrame.url!==pathToFileURL(doc).href)throw Error('窗口身份不匹配')
 if(cmd==='state')return state()
 if(cmd==='action'){
  if(!/^(pause|retry|enable|disable|(yes|no)\/[a-f0-9]{64})$/.test(data.path))throw Error('无效操作')
  const r=await fetch(origin+'/'+data.path,{method:'POST',redirect:'error',headers:{Origin:origin,'X-CSRF':data.csrf}})
  if(!r.ok)throw Error('操作失败或请求已过期')
  return r.json()
 }
 if(cmd==='pick'){
  const {filePaths}=await dialog.showOpenDialog(win,{properties:[data.directory?'openDirectory':'openFile']})
  return filePaths[0]||''
 }
 if(['snapshot','submit','cancel','save','remove','files','codex'].includes(cmd)){
  if(cmd==='save'&&data.type==='stdio'||cmd==='remove'||cmd==='codex'&&data.enabled||cmd==='files'&&data.mode!=='off'){
   const msg=cmd==='remove'?'移除 '+data.id+'？':cmd==='save'?'信任并启动此本地 MCP 程序？':cmd==='codex'?'允许 Codex 在指定目录执行只读任务？':'授权文件服务访问此目录？'
   const detail=cmd==='save'?[data.command,...data.args].join('\n'):cmd==='remove'?'移除配置并断开连接。':cmd==='codex'?data.exe+'\n'+data.root+'\n任务会使用本机 Codex 账号。':data.root+'\n'+(data.mode==='read'?'只读':'允许读取，创建新文件需审批')
   if((await dialog.showMessageBox(win,{type:'question',message:msg,detail,buttons:['取消','确认'],cancelId:0,defaultId:0})).response!==1)throw Error('已取消')
  }
  const key=fs.readFileSync(path.join(dir,'manage.key'),'utf8')
  const r=await fetch(origin+'/manage',{method:'POST',redirect:'error',headers:{'X-Local':key},body:JSON.stringify({cmd,data}),signal:AbortSignal.timeout(22000)})
  if(r.status===403)throw Error('管理会话已更改，请重新打开网关')
  const result=await r.json()
  if(!r.ok)throw Error(result.error||'请求失败')
  return result
 }
 return settings.invoke(cmd,data)
}
async function create(){
 win=new BrowserWindow({width:1200,height:836,minWidth:930,minHeight:680,show:false,backgroundColor:'#f5f7fb',icon:iconPath,title,autoHideMenuBar:!mac,webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,nodeIntegration:false,contextIsolation:true,devTools:false}})
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 win.webContents.on('will-navigate',e=>e.preventDefault())
 win.webContents.session.setPermissionRequestHandler((wc,perm,cb)=>cb(false))
 win.on('close',e=>{
  if(!quitting&&!preview&&tray){
   e.preventDefault();win.hide()
   clearTimeout(hiddenTimer)
   hiddenTimer=setTimeout(()=>{if(win&&!win.isVisible())win.destroy()},60000)
  }
 })
 win.on('closed',()=>{win=null})
 await win.loadFile(doc)
 if(preview){
  await wait(1800)
  const stats=await win.webContents.executeJavaScript("document.querySelector('#metrics').innerText")
  const output=process.env.XT_PREVIEW_DIR||dir
  fs.writeFileSync(path.join(output,'window-test.txt'),stats)
  fs.writeFileSync(path.join(output,'window.png'),(await win.webContents.capturePage()).resize({width:920}).toPNG())
  const report=await win.webContents.executeJavaScript("(async()=>{const out=[];for(let i=0;i<9;i++){show(i);await new Promise(r=>setTimeout(r,200));out.push([document.querySelector('h1').textContent,document.body.innerText.includes('操作失败'),document.documentElement.scrollWidth>innerWidth])}return out})()")
  fs.writeFileSync(path.join(output,'ui-report.json'),JSON.stringify(report))
  await wait(800)
  fs.writeFileSync(path.join(output,'settings.png'),(await win.webContents.capturePage()).resize({width:920}).toPNG())
  app.quit()
 }else win.show()
}
function reveal(){
 clearTimeout(hiddenTimer)
 if(win){if(win.isMinimized())win.restore();win.show();win.focus();return}
 if(!opening)opening=create().finally(()=>{opening=null})
 return opening
}
async function boot(){
 fs.mkdirSync(dir,{recursive:true,mode:0o700})
 if(!fs.existsSync(cfg))fs.copyFileSync(path.join(__dirname,'services.json'),cfg)
 if(!await running()){
  const log=fs.openSync(path.join(dir,'desktop.log'),'a',0o600)
  child=spawn(process.execPath,[path.join(__dirname,'gateway.mjs')],{cwd:__dirname,windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:'1',XT_CONFIG:cfg,XT_PARENT:'1'},stdio:['pipe',log,log]})
  fs.closeSync(log)
  for(let n=0;n<55&&!await running();n++)await wait(250)
  if(!await running())throw Error('网关启动失败，请检查端口 18744 与 18745')
 }
 settings=native(dir,preview,notify)
 ipcMain.handle('gateway',async(...args)=>{try{return await invoke(...args)}catch(err){return {errorMessage:err.code?'本机操作失败，请核对路径与权限':err.message}}})
 if(mac)app.dock.setIcon(iconPath)
 Menu.setApplicationMenu(mac?Menu.buildFromTemplate([{label:title,submenu:[{role:'quit',label:'退出'}]},{role:'editMenu',label:'编辑'},{role:'viewMenu',label:'视图'}]):null)
 const img=nativeImage.createFromPath(iconPath).resize({width:mac?18:24})
 tray=new Tray(img);tray.setToolTip(title)
 tray.setContextMenu(Menu.buildFromTemplate([{label:'打开 WebGPT MCP',click:reveal},{type:'separator'},{label:'退出窗口应用',click:()=>app.quit()}]))
 tray.on('click',reveal)
 if(!preview){setInterval(monitor,5000);void monitor()}
 settings.auto()
 if(!preview&&!settings.hasProfile&&!process.argv.includes('--local-only')&&fs.existsSync(path.join(__dirname,'window-connect.ps1'))){
  const ps=path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe')
  const p=spawn(fs.existsSync(ps)?ps:'pwsh.exe',['-NoProfile','-File',path.join(__dirname,'window-connect.ps1')],{cwd:__dirname,windowsHide:true,stdio:'ignore'})
  p.on('error',()=>{});p.unref()
 }
 if(preview||!process.argv.includes('--background'))await reveal()
}
if(!app.requestSingleInstanceLock())app.quit()
else{
 app.on('second-instance',()=>{if(settings)reveal()})
 app.on('activate',()=>{if(settings)reveal()})
 app.on('window-all-closed',()=>{})
 app.on('before-quit',()=>{quitting=true;clearTimeout(hiddenTimer);settings?.stop();tray?.destroy();child?.stdin.end()})
 app.whenReady().then(boot).catch(e=>{if(!preview)dialog.showErrorBox('启动失败',e.message);else fs.writeFileSync(path.join(dir,'window-test.txt'),String(e));app.quit()})
}
