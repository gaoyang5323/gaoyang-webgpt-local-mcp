(()=>{
let flashTimer
function toast(msg){
 const t=$('toast')
 t.textContent=msg;t.hidden=false
 clearTimeout(flashTimer);flashTimer=setTimeout(()=>t.hidden=true,4200)
}
window.addEventListener('unhandledrejection',e=>{e.preventDefault();toast(e.reason?.message||'操作未完成')})
// The desktop can manage services. The loopback page can only decide pending calls.
let catalog=[],loadingCatalog=false,changingTool=false
const deciding=new Set()
const toolName=(s,n)=>(s.prefix??s.id+'_')+n
const permission=(s,n)=>s.approve.includes(n)?'需审批':s.read.includes(n)?'只读':'未开放'
async function loadCatalog(){
 if(!desktop||loadingCatalog||page!==3)return
 loadingCatalog=true
 try{
  const data=await invoke('snapshot')
  catalog=data.services
  $('catalogError').hidden=true
 }catch{
  catalog=[]
  $('catalogError').hidden=false
 }finally{loadingCatalog=false;if(page===3)tools()}
}
function drawTools(){
 if(!state)return
 const rows=new Map(state.tools.map(([name,ro,desc])=>[name,{name,ro,desc,mode:ro?'只读':'需审批'}]))
 const owners=new Map()
 for(const service of state.services)for(const name of service.names)owners.set(name,service.id)
 for(const s of catalog){
  const connected=state.services.some(x=>x.id===s.id&&x.state==='在线')
  if(!connected)continue
  for(const n of s.available){
   const name=toolName(s,n),mode=permission(s,n)
   if(mode==='未开放'&&!rows.has(name))rows.set(name,{name,mode,desc:s.label+' · '+n,service:s.id,original:n})
   else if(owners.get(name)===s.id&&rows.has(name)&&mode!=='未开放')Object.assign(rows.get(name),{mode,service:s.id,original:n})
  }
 }
 const term=$('query').value.trim().toLowerCase(),filter=$('filter').selectedIndex
 const list=[...rows.values()].filter(r=>[true,r.ro,r.ro===false,r.mode==='未开放' ][filter]&&
  (r.name+' '+r.desc+' '+(r.service||'')).toLowerCase().includes(term))
 fill('tools',list.map(r=>{
  const off=r.mode==='未开放',id=esc(r.name)
  const label=off?'开启权限':r.mode==='需审批'?'关闭权限':'管理'
  const button=r.service?'<button class="'+(off?'primary':'')+'" data-service="'+esc(r.service)+'" data-original="'+esc(r.original)+'" data-mode="'+r.mode+'" aria-label="'+label+' '+id+'"'+(changingTool?' disabled':'')+'>'+label+'</button>':''
  return '<div class="line tool"><div class="toolText"><code>'+id+'</code><p>'+esc(r.desc)+'</p></div><div class="flex toolActions">'+pill(!!r.ro,r.mode)+button+'</div></div>'
 }).join('')||empty('未找到匹配工具'))
}
function renderRequests(){
 const requests=state.pending.filter(r=>/^[a-f0-9]{64}$/.test(r.id)&&r.until>Date.now())
 if(page!==3&&page!==4)return
 $('requestEmpty').hidden=page!==4||requests.length>0
 $('approvals').hidden=!requests.length
 const list=$('approvalList')
 // Keep request IDs bound to their buttons even when another request expires.
 for(const card of [...list.children])if(!requests.some(r=>r.id===card.dataset.request))card.remove()
 for(const r of requests){
  let card=list.querySelector('[data-request="'+r.id+'"]')
  if(!card){
   card=document.createElement('article')
   card.dataset.request=r.id
   card.innerHTML='<div class="head"><code>'+esc(r.name)+'</code><span class="remaining"></span></div><p>来源 · '+esc(r.source)+'</p><pre tabindex="0">'+esc(JSON.stringify(r.args??{},null,2))+'</pre><div class="flex"><button class="danger" data-decision="no">拒绝本次</button><button class="primary" data-decision="yes">批准本次</button></div>'
   list.append(card)
  }
  card.querySelector('.remaining').textContent='剩余 '+Math.ceil((r.until-Date.now())/1000)+' 秒'
  for(const b of card.querySelectorAll('button'))b.disabled=deciding.has(r.id)||state.paused
 }
}
$('approvalList').onclick=async e=>{
 const choice=e.target.dataset.decision
 if(!['yes','no'].includes(choice))return
 const id=e.target.closest('[data-request]').dataset.request
 if(deciding.has(id)||state.paused)return
 if(!state.pending.some(r=>r.id===id&&r.until>Date.now())){renderRequests();return toast('请求已过期')}
 deciding.add(id);renderRequests()
 try{
  const path=choice+'/'+id
  if(desktop)await invoke('action',{path,csrf:state.csrf})
  else{
   const response=await fetch('/'+path,{method:'POST',headers:{'X-CSRF':state.csrf},redirect:'error'})
   if(!response.ok)throw Error('请求已过期或已处理')
  }
  state.pending=state.pending.filter(r=>r.id!==id)
  toast(choice==='yes'?'已批准本次请求，执行结果见调用记录':'已拒绝本次请求')
 }catch(err){toast(err.message)}
 finally{await update();deciding.delete(id);renderRequests()}
}
$('tools').onclick=async e=>{
 const {service:id,original:n,mode}=e.target.dataset
 if(!desktop||!id||!n||changingTool)return
 if(!['未开放','需审批'].includes(mode))return edit(id)
 const enable=mode==='未开放'
 const s=catalog.find(x=>x.id===id)
 if(!s)return
 const dlg=$('toolConfirm')
 $('grantTitle').textContent=enable?'开启权限':'关闭权限'
 $('grantName').textContent=s.label+' · '+toolName(s,n)
 $('grantInfo').textContent=enable?'开启后，每次调用都需要你在工具目录或审批中心批准。保存后请在 ChatGPT 插件设置中刷新工具。':'关闭后，新的请求将无法调用此工具。保存后请在 ChatGPT 插件设置中刷新工具。'
 $('grantApply').textContent=enable?'确认开启':'确认关闭'
 $('grantCancel').onclick=()=>dlg.close()
 $('grantApply').onclick=async()=>{
  dlg.close()
  if(changingTool)return
  changingTool=true;tools()
  try{
   const latest=(await snapshot()).services.find(x=>x.id===id)
   if(!latest||!latest.available.includes(n)||permission(latest,n)!==mode||
    ['type','url','command','args','prefix'].some(k=>JSON.stringify(latest[k])!==JSON.stringify(s[k])))throw Error('服务配置已变化，请重新选择')
   const current=await invoke('state')
   const service=current.services.find(x=>x.id===id)
   if(current.services.some(x=>x.id!==id&&x.names.includes(toolName(latest,n))))throw Error('同名工具已由其他服务使用')
   if(!service||service.state!=='在线'||current.pending.some(r=>service.names.includes(r.name)))throw Error('请确认服务在线并先处理该服务的待审批请求')
   const {available,...config}=latest
   config.approve=enable?[...config.approve,n]:config.approve.filter(x=>x!==n)
   await invoke('save',{...config,edit:true})
   await update()
   const live=state.services.find(x=>x.id===id)
   if(live?.state!=='在线'||live.names.includes(toolName(s,n))!==enable)throw Error('已保存，请在 MCP 服务中检查连接状态')
   toast((enable?'已开启，调用时需审批':'已关闭')+'。请在 ChatGPT 刷新工具列表')
  }catch(err){toast(err.message)}
  finally{changingTool=false;await loadCatalog();tools()}
 }
 dlg.showModal()
}
window.toolDirectory={drawTools,renderRequests}
if(!desktop){
 $('filter').options[3].hidden=true
 for(const id of ['tunnelForm','folder','jobs','settings'])$(id).innerHTML='<section class="notice">请在 WebGPT MCP 桌面窗口中管理此项。本地浏览器仅提供概览、审批和连接状态。</section>'
 $('add').hidden=true
 return
}
const input=(id,label,value='',hint='',type='text')=>'<label>'+label+'<input id="'+id+'" autocomplete="off" type="'+type+'" placeholder="'+esc(hint)+'" value="'+esc(value||'')+'"></label>'
const check=(id,label,on)=>'<label class="check"><input type="checkbox" id="'+id+'" '+(on?'checked':'')+'>'+label+'</label>'
const picker=(id,label,value='',folder=false)=>'<label>'+label+'<div class="pick"><input id="'+id+'" value="'+esc(value||'')+'" placeholder="选择本机'+(folder?'目录':'可执行文件')+'"><button data-pick="'+id+'" data-dir="'+(folder?'1':'0')+'">浏览…</button></div></label>'
const button=(id,label,cls='')=>'<button id="'+id+'" class="'+cls+'">'+label+'</button>'
const hint=s=>'<div class="notice">'+s+'</div>'
const v=id=>$(id).value.trim()
const split=id=>v(id).split(/[\s,，]+/).filter(Boolean)
function bind(id,fn){
 $(id).onclick=async e=>{
  const b=e.currentTarget;b.disabled=true
  try{await fn()}catch(err){if($('editor').open)$('editError').textContent=err.message;else toast(err.message)}
  finally{b.disabled=false}
 }
}
document.addEventListener('click',async e=>{
 const {pick,dir}=e.target.dataset
 if(pick){e.preventDefault();const result=await invoke('pick',{directory:dir==='1'});if(result)$(pick).value=result}
})
const snapshot=()=>invoke('snapshot')
const prefs=()=>invoke('prefs')
const editor=$('editor')
async function edit(id){
 const s=id?(await snapshot()).services.find(x=>x.id===id):{type:'sse',read:[],approve:[],args:[]}
 if(!s)return toast('服务已移除，请刷新')
 const known=[...new Set([...(s.available||[]),...s.read,...s.approve])]
 editor.innerHTML='<div class="head"><h2>'+(id?'编辑服务':'添加 MCP 服务')+'</h2>'+button('exit','关闭','link')+'</div><div class="formbox"><div class="two">'+input('sid','服务 ID',s.id,'例如 idea')+input('label','显示名称',s.label,'例如 IntelliJ IDEA')+'</div><label>连接协议<select id="protocol"><option value="sse">SSE</option><option value="http">Streamable HTTP</option><option value="stdio">Stdio · 本机进程</option></select></label><div id="address">'+input('endpoint','本机地址',s.url,'http://127.0.0.1:64342/sse')+'</div><div id="stdio">'+picker('cmd','启动程序',s.command)+'<label>启动参数 · 每行一个<textarea id="args">'+esc((s.args||[]).join('\n'))+'</textarea></label>'+hint('保存后会在本机启动程序。请仅选择受信任的程序，不要填写明文密钥。')+'</div>'+check('enabled','启用此服务',s.enabled!==false)+hint('首次保存可以留空工具列表。连接后再编辑，按工具选择权限。只读工具将直接执行。')+
 (known.length?'<div id="toolRows">'+known.map((name,i)=>'<div class="line"><code>'+esc(name)+'</code><select id="t'+i+'"><option>不开放</option><option>只读</option><option>需审批</option></select></div>').join('')+'</div>':'<div class="two">'+input('read','只读工具 · 逗号分隔')+input('approve','需审批工具 · 逗号分隔')+'</div>')+'</div><p class="error" id="editError"></p><div class="head">'+(id?button('remove','删除服务','danger'):'<span></span>')+button('save','保存并应用','primary')+'</div>'
 $('sid').disabled=!!id
 $('protocol').value=s.type
 const mode=()=>{$('address').hidden=v('protocol')==='stdio';$('stdio').hidden=!$('address').hidden}
 $('protocol').onchange=mode;mode()
 known.forEach((n,i)=>$('t'+i).selectedIndex=s.approve.includes(n)?2:s.read.includes(n)?1:0)
 $('exit').onclick=()=>editor.close()
 if(id)bind('remove',async()=>{await invoke('remove',{id,edit:true});editor.close();await update();toast('服务已移除')})
 bind('save',async()=>{
  const args=$('args').value.split('\n').filter(Boolean)
  const rules=idx=>known.filter((n,i)=>$('t'+i).selectedIndex===idx)
  await invoke('save',{id:v('sid'),edit:!!id,label:v('label'),type:v('protocol'),url:v('endpoint'),command:v('cmd'),args,read:known.length?rules(1):split('read'),approve:known.length?rules(2):split('approve'),enabled:$('enabled').checked})
  editor.close();await update();show(2);toast('已保存。更改工具后，请在 ChatGPT 刷新工具列表。')
 })
 editor.showModal()
}
$('add').onclick=()=>edit()
$('services').onclick=e=>{if(e.target.dataset.edit)edit(e.target.dataset.edit)}
async function tunnel(){
 const p=await prefs(),t=p.tunnel||{}
 $('tunnelForm').innerHTML='<section><div class="head"><h2>OpenAI 隧道配置</h2><small id="connection"></small></div>'+hint('电脑主动通过 HTTPS 连接 OpenAI。已有外部客户端在线时，本应用不会接管或关闭它。')+'<div class="formbox">'+picker('client','tunnel-client 路径',t.exe)+'<div class="two">'+input('tid','Tunnel ID',t.id,'tunnel_…')+input('api','运行密钥','',p.tunnel?'已加密保存，留空沿用':'仅保存在系统加密存储中','password')+'</div>'+input('proxy','本机代理（可选）',t.proxy,'http://127.0.0.1:7897')+check('autoTunnel','随窗口应用启动时连接',t.auto)+'</div><div class="head"><div class="flex">'+button('saveTunnel','校验并保存','primary')+button('connect','连接')+button('disconnect','断开')+'</div>'+button('forget','移除配置','danger')+'</div><p>隧道状态来自本地健康检查。请在 ChatGPT 调用 gateway_status 验证端到端连接。</p></section>'
 const paint=p=>{
  $('connection').textContent=p.status||(state?.ready?'已有外部隧道在线':'等待配置')
  $('disconnect').hidden=!p.managed;$('connect').hidden=p.managed||!p.tunnel
  $('forget').hidden=!p.tunnel
 }
 paint(p)
 bind('saveTunnel',async()=>{await invoke('tunnel-save',{exe:v('client'),id:v('tid'),key:v('api'),proxy:v('proxy'),auto:$('autoTunnel').checked});$('api').value='';await tunnel();toast('官方 doctor 校验通过，配置已保存')})
 bind('connect',async()=>{$('connection').textContent='正在连接…';await invoke('tunnel-start');paint(await prefs())})
 bind('disconnect',async()=>{await invoke('tunnel-stop');paint(await prefs())})
 bind('forget',async()=>{if(confirm('移除保存的配置并断开由本应用启动的隧道？')){await invoke('forget');await tunnel()}})
}
async function folders(){
 const f=(await snapshot()).access.files
 $('folder').innerHTML='<section><h2>授权目录</h2><div class="formbox">'+picker('root','文件夹',f.root,true)+'<label>访问方式<select id="access"><option value="off">关闭文件服务</option><option value="read">只读 · 列出和读取</option><option value="create">只读 + 审批后新建</option></select></label>'+hint('仅开放所选目录第一层的普通文本文件。拒绝隐藏文件、链接和大于 100 KB 的内容。新建文件不能覆盖同名文件。此设置只影响内置文件服务，其他 MCP 的权限由各自配置决定。')+'</div>'+button('saveAccess','保存目录权限','primary')+'</section>'
 $('access').value=f.mode
 bind('saveAccess',async()=>{await invoke('files',{root:v('root'),mode:v('access')});toast('权限已更新');await update()})
}
async function jobs(){
 const data=await snapshot(),c=data.access.codex
 $('jobs').innerHTML='<section><div class="head"><h2>只读任务队列</h2>'+pill(c.enabled,c.enabled?'已配置':'未启用')+'</div><details '+(c.enabled?'':'open')+'><summary>执行设置</summary><div class="formbox">'+picker('cli','Codex CLI',c.exe)+picker('project','工作目录',c.root,true)+input('taskProxy','本机代理（可选）',c.proxy,'http://127.0.0.1:7897')+check('useCodex','启用本机任务队列',c.enabled)+check('remote','向 MCP 开放提交、查询和取消，每次都需要本机审批',c.remote)+hint('使用本机 Codex 登录和额度，按顺序一次执行一个任务。只读模式，最长 15 分钟。任务仅保留在内存中，重新配置后清空。')+'<div>'+button('taskConfig','保存执行设置')+'</div></div></details><div class="formbox"><label>任务内容<textarea id="prompt" maxlength="8000" placeholder="例如：查看项目目录，说明主要模块及测试入口"></textarea></label></div>'+button('submit','加入队列','primary')+'</section><section><h2>执行记录</h2><div id="history"></div></section>'
 $('submit').disabled=!c.enabled
 bind('taskConfig',async()=>{await invoke('codex',{enabled:$('useCodex').checked,exe:v('cli'),proxy:v('taskProxy'),root:v('project'),remote:$('remote').checked});await jobs();toast('任务设置已更新')})
 bind('submit',async()=>{await invoke('submit',{prompt:v('prompt')});$('prompt').value='';sync()})
 $('history').onclick=async e=>{if(e.target.dataset.cancel){await invoke('cancel',{id:e.target.dataset.cancel});sync()}}
 renderJobs(data.jobs)
}
function renderJobs(rows){
 if(!$('history'))return
 fill('history',rows.map(j=>'<div class="job"><div class="head"><b>'+esc(j.prompt.slice(0,95))+'</b>'+pill(j.state==='完成',j.state)+'</div><p>'+esc(j.source)+' · '+new Date(j.at).toLocaleTimeString()+' · '+esc(j.step)+'</p>'+(j.result?'<pre>'+esc(j.result)+'</pre>':'')+(['运行中','等待中'].includes(j.state)?'<button data-cancel="'+esc(j.id)+'">取消任务</button>':'')+'</div>').join('')||empty('暂无任务'))
}
async function settings(){
 const p=await prefs()
 $('settings').innerHTML='<section><div class="head"><h2>系统与托盘</h2>'+pill(true,'已启用托盘')+'</div><div class="formbox">'+check('login','登录系统时自动启动',p.autostart)+hint('关闭窗口后保留托盘。隐藏 60 秒后释放界面进程，点击托盘图标即可恢复。退出应用会停止它自己启动的网关和隧道，已有的独立服务继续运行。')+'</div></section><section><div class="head"><h2>GitHub 版本更新</h2><code>v'+esc(p.version)+'</code></div><p id="versionInfo"></p><div class="formbox">'+check('autoUpdate','每天自动检查新版本，不会自动安装',p.autoUpdate)+check('useGit','未填写令牌时，使用本机 Git 保存的 github.com 登录信息',p.useGit)+input('token','私有仓库只读令牌（可选）','',p.hasToken?'已保存，留空沿用':'仅需此仓库 Contents 读取权限','password')+(p.hasToken?check('clear','移除已保存的令牌',false):'')+'</div><div class="flex">'+button('savePrefs','保存设置','primary')+button('refreshVersion','检查更新')+button('release','打开发布页 ↗','link')+'</div></section>'
 $('versionInfo').textContent=p.error||(p.latest?((p.available?'发现新版 v':'仓库最新版本 v')+p.latest+' · '+new Date(p.checked).toLocaleString()):'尚未完成检查')
 $('login').onchange=async()=>{try{await invoke('startup',{enabled:$('login').checked});toast('自启设置已更新')}catch(e){$('login').checked=!$('login').checked;toast(e.message)}}
 bind('savePrefs',async()=>{await invoke('updates',{auto:$('autoUpdate').checked,useGit:$('useGit').checked,token:v('token'),clear:$('clear')?.checked});await settings();toast('设置已保存')})
 bind('refreshVersion',async()=>{if(v('token'))return toast('请先保存令牌');$('versionInfo').textContent='正在查询 GitHub…';await invoke('update');await settings()})
 bind('release',()=>invoke('releases'))
}
async function sync(){
 if(page===3&&!document.hidden&&!changingTool)loadCatalog()
 if(page===7&&!document.hidden)renderJobs((await snapshot()).jobs)
 if(page===1&&$('connection')&&!document.hidden){
  const p=await prefs()
  if($('connection')){$('connection').textContent=p.status||(state?.ready?'已有外部隧道在线':'等待配置');$('disconnect').hidden=!p.managed;$('connect').hidden=p.managed||!p.tunnel}
 }
}
window.panel={enter(i){
 if(i===3)loadCatalog()
 if(i!==1&&$('api'))$('api').value=''
 if(i!==8&&$('token'))$('token').value=''
 if(i!==7)$('jobs').innerHTML=''
 ;({1:tunnel,6:folders,7:jobs,8:settings})[i]?.()
},sync}
})()
