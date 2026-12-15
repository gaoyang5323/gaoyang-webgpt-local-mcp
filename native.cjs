const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process')
const {safeStorage,net,app,shell}=require('electron')
const version='2.1.0',repo='gaoyang5323/gaoyang-webgpt-local-mcp'
const release='https://github.com/'+repo+'/releases/latest'
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function protect(s){
 if(!s)return ''
 if(!safeStorage.isEncryptionAvailable())throw Error('系统加密存储不可用')
 return safeStorage.encryptString(s).toString('base64')
}
function decrypt(s){return safeStorage.decryptString(Buffer.from(s,'base64'))}
function newer(a,b){
 for(let i=0;i<3;i++){const delta=Number(a.split('.')[i])-Number(b.split('.')[i]);if(delta)return delta>0}
 return false
}
function native(dir,preview,notify=()=>{}){
 const file=path.join(dir,'desktop-settings.json')
 let opt=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{}
 const save=patch=>{
  const next={...opt,...patch}
  fs.writeFileSync(file+'.tmp',JSON.stringify(next),{mode:0o600})
  fs.renameSync(file+'.tmp',file)
  opt=next
 }
 let managed=null, status='', updating=false, connecting=false
 const mac=process.platform==='darwin'
 const legacy=fs.existsSync(path.join(__dirname,'official.ps1'))&&fs.existsSync(path.join(dir,'gateway.yaml'))
 const startup={name:'GaoyangWebGPT',path:process.execPath,args:['--background']}
 const agent=path.join(app.getPath('home'),'Library/LaunchAgents/com.gaoyang.webgptmcp.plist')
 const autostart=()=>!preview&&(mac?fs.existsSync(agent):app.getLoginItemSettings(startup).openAtLogin)
 function loginItem(enabled){
  if(!mac)return app.setLoginItemSettings({...startup,openAtLogin:enabled})
  if(!enabled){fs.rmSync(agent,{force:true});return}
  const exe=path.resolve(__dirname,'../../MacOS/GaoyangMCP')
  if(!fs.existsSync(exe))throw Error('请先将 GaoyangMCP.app 安装到应用程序目录')
  fs.mkdirSync(path.dirname(agent),{recursive:true})
  const value=exe.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  fs.writeFileSync(agent,'<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Label</key><string>com.gaoyang.webgptmcp</string><key>ProgramArguments</key><array><string>'+value+'</string><string>--background</string></array><key>RunAtLoad</key><true/></dict></plist>',{mode:0o600})
 }
 function gitToken(){
  return new Promise(resolve=>{
   const p=spawn('git',['credential','fill'],{cwd:dir,windowsHide:true,env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never'},stdio:['pipe','pipe','ignore']})
   const timer=setTimeout(()=>p.kill(),8000)
   let buffer=''
   p.stdout.on('data',c=>{buffer+=c})
   p.stdin.on('error',()=>{})
   p.stdin.end('protocol=https\nhost=github.com\n\n')
   p.on('error',()=>resolve(''))
   p.on('close',code=>{clearTimeout(timer);resolve(code===0?buffer.match(/^password=([^\r\n]+)/m)?.[1]||'':'')})
  })
 }
 async function update(){
  if(updating)return
  updating=true
  try{
   const headers={'User-Agent':'Gaoyang-WebGPT',Accept:'application/vnd.github+json'}
   const token=opt.github?decrypt(opt.github):opt.useGit?await gitToken():''
   if(token)headers.Authorization='Bearer '+token
   const r=await net.fetch('https://api.github.com/repos/'+repo+'/releases/latest',{headers,redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(18000)})
   if(!r.ok)throw Error([401,403,404].includes(r.status)?'请核对私有仓库读取权限或令牌':'GitHub 返回 '+r.status)
   const tag=(await r.json()).tag_name.replace(/^v/,'')
   if(!/^\d+\.\d+\.\d+$/.test(tag))throw Error('版本格式无效')
   if(tag!==opt.latest&&newer(tag,version))notify('发现新版 v'+tag+'，可在偏好设置打开 GitHub 发布页。')
   save({checked:Date.now(),latest:tag,error:''})
  }catch(e){save({checked:Date.now(),error:/^请核对|^GitHub|^版本/.test(e.message)?e.message:'无法连接 GitHub，请检查网络后重试'})}
  finally{updating=false}
 }
 const scheduled=()=>{if(!preview&&opt.autoUpdate!==false&&Date.now()-(opt.checked||0)>86400000)void update().catch(()=>{})}
 if(!preview){setTimeout(scheduled,10000);setInterval(scheduled,3600000)}
 async function ready(){
  try{return (await fetch('http://127.0.0.1:18743/readyz',{signal:AbortSignal.timeout(900)})).ok}catch{return false}
 }
 function config(data){
  if(!path.isAbsolute(data.exe)||!/^tunnel-client(?:\.exe)?$/i.test(path.basename(data.exe))||!fs.statSync(data.exe,{throwIfNoEntry:false})?.isFile())throw Error('请选择官方 tunnel-client 可执行文件')
  if(!/^tunnel_[a-zA-Z0-9_-]{5,120}$/.test(data.id))throw Error('请填写有效的 Tunnel ID')
  if(data.proxy&&!/^https?:\/\/(localhost|127\.0\.0\.1):\d{1,5}$/.test(data.proxy))throw Error('代理仅支持本机 HTTP 地址')
  const same=opt.tunnel?.exe===data.exe&&opt.tunnel?.id===data.id
  const key=data.key?protect(data.key.trim()):same?opt.tunnel.key:null
  if(!key)throw Error('首次配置或更换客户端、隧道时需要输入运行密钥')
  return {id:data.id,exe:data.exe,key,proxy:data.proxy,auto:!!data.auto}
 }
 function spawnTunnel(t,doctor){
  const env={...process.env,PATH:path.dirname(process.execPath)+path.delimiter+process.env.PATH,ELECTRON_RUN_AS_NODE:'1',CONTROL_PLANE_API_KEY:decrypt(t.key),CONTROL_PLANE_TUNNEL_ID:t.id}
  if(process.platform==='win32')delete env.Path
  for(const k in env)if(/^MCP_|^TUNNEL_CLIENT_|^CONTROL_PLANE_(?!API_KEY$|TUNNEL_ID$)/i.test(k))delete env[k]
  if(t.proxy)env.HTTPS_PROXY=t.proxy
  const args=[doctor?'doctor':'run','--control-plane.base-url','https://api.openai.com','--mcp.command','command='+path.basename(process.execPath)+' relay.mjs,channel=main','--health.listen-addr','127.0.0.1:'+(doctor?'0':'18743')]
  return spawn(t.exe,args,{cwd:__dirname,env,windowsHide:true,stdio:'ignore'})
 }
 async function check(t){
  return new Promise((resolve,reject)=>{
   const p=spawnTunnel(t,true)
   const timer=setTimeout(()=>p.kill(),20000)
   p.on('error',()=>{clearTimeout(timer);reject(Error('无法执行隧道客户端'))})
   p.on('close',code=>{clearTimeout(timer);code===0?resolve():reject(Error('官方 doctor 校验未通过，请检查客户端与配置'))})
  })
 }
 async function start(){
  if(connecting||managed)return
  connecting=true
  try{
   if(await ready()){status='已有外部隧道在线，未替换';return}
   if(!opt.tunnel)throw Error('请先保存隧道配置')
   await check(opt.tunnel)
   status='连接中'
   const p=managed=spawnTunnel(opt.tunnel,false)
   p.on('error',()=>{status='启动失败'})
   p.on('close',()=>{if(managed===p){managed=null;status='连接已结束，请检查凭据或代理'}})
   for(let i=0;i<25&&managed===p;i++){
    await wait(800)
    if(await ready()&&managed===p){status='已连接';return}
   }
   if(managed===p)status='客户端运行中，等待就绪'
  }finally{connecting=false}
 }
 function stop(){const p=managed;managed=null;if(p)p.kill();status='已断开'}
 async function invoke(cmd,data){
  if(cmd==='prefs'){
   const t=opt.tunnel
   return {version,useGit:!!opt.useGit,autoUpdate:opt.autoUpdate!==false,updating,checked:opt.checked,latest:opt.latest,available:!!opt.latest&&newer(opt.latest,version),error:opt.error,hasToken:!!opt.github,autostart:autostart(),managed:!!managed,status,legacy,tunnel:t?{exe:t.exe,id:t.id,proxy:t.proxy,auto:t.auto}:null}
  }
  if(cmd==='startup'){
   if(preview)throw Error('测试模式不修改登录项')
   loginItem(!!data.enabled)
   if(autostart()!==!!data.enabled)throw Error('请在系统登录项中确认开关')
  }else if(cmd==='updates'){
   save({useGit:!!data.useGit,autoUpdate:!!data.auto,github:data.clear?'':data.token?protect(data.token.trim()):opt.github})
  }else if(cmd==='update'){await update()}
  else if(cmd==='releases'){await shell.openExternal(release)}
  else if(cmd==='tunnel-save'){
   const t=config(data);await check(t);save({tunnel:t});status='配置通过检查，重新连接后生效'
  }else if(cmd==='tunnel-start')await start()
  else if(cmd==='tunnel-stop')stop()
  else if(cmd==='forget'){stop();save({tunnel:null});status='已移除本应用保存的配置'}
  else throw Error('未知操作')
  return {}
 }
 return {invoke,stop,auto:()=>{if(!preview&&opt.tunnel?.auto)start().catch(e=>{status=e.message})},hasProfile:!!opt.tunnel}
}
module.exports={native,newer}
