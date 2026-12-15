import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {Queue} from './tasks.mjs'
import {fileServer} from './files.mjs'
import {Hub} from './core.mjs'
import {randomUUID} from 'node:crypto'

function requireValue(ok,message){if(!ok)throw Error(message)}
export function saveJSON(file,data){
 const tmp=file+'.'+randomUUID()
 fs.writeFileSync(tmp,JSON.stringify(data,null,2),{mode:0o600})
 fs.renameSync(tmp,file)
}
const validId=/^[a-zA-Z][a-zA-Z0-9_-]{0,30}$/
const isExe=v=>typeof v==='string'&&path.isAbsolute(v)&&fs.statSync(v,{throwIfNoEntry:false})?.isFile()
const toolNames=a=>Array.isArray(a)&&a.length<=500&&a.every(n=>typeof n==='string'&&/^[-a-zA-Z0-9_]{1,64}$/.test(n))
export function service(data,prev){
 const {id,label,type,command,args=[],url,read,approve,enabled}=data
 requireValue(validId.test(id)&&!['files','codex','gateway'].includes(id),'服务 ID 以英文字母开头，不能使用保留名称')
 requireValue(typeof label==='string'&&label.trim()&&label.length<=80,'请输入服务名称')
 requireValue(toolNames(read)&&toolNames(approve)&&!read.some(x=>approve.includes(x)),'工具名无效或权限重复')
 const out={id,label,type,enabled:enabled!==false,read,approve}
 if(prev?.prefix!==undefined)out.prefix=prev.prefix
 if(type==='stdio'){
  requireValue(isExe(command)&&Array.isArray(args)&&args.every(v=>typeof v==='string'&&v.length<4096),'请选择本机可执行文件，每个参数占一行')
  return {...out,command,args}
 }
 requireValue(['sse','http'].includes(type),'未知 MCP 协议')
 const u=new URL(url)
 requireValue(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&!u.username&&!u.password&&!u.search&&!u.hash,'仅接受不含密钥和查询参数的本机 HTTP URL')
 if(prev?.headers){
  requireValue(prev.url===url,'已有自定义请求头。请新建服务以更改地址')
  out.headers=prev.headers
 }
 return {...out,url}
}
function directory(root){
 requireValue(typeof root==='string'&&path.isAbsolute(root),'请选择绝对路径')
 const resolved=fs.realpathSync(root)
 requireValue(fs.lstatSync(root).isDirectory()&&resolved!==path.parse(resolved).root&&resolved!==os.homedir(),'请选择具体项目目录，不允许根目录、用户主目录和链接')
 return resolved
}
export function manager(home,config,approval,audit){
 const queue=new Queue()
 const settings=path.join(home,'access.json')
 const snapshot=path.join(home,'servers.json')
 const shared=process.env.XT_FILES
 if(shared)fs.mkdirSync(shared,{recursive:true,mode:0o700})
 let access=fs.existsSync(settings)?JSON.parse(fs.readFileSync(settings)):{files:shared?{root:shared,mode:'create'}:{mode:'off'},codex:{enabled:false}}
 let list=JSON.parse(fs.readFileSync(fs.existsSync(snapshot)?snapshot:config,'utf8').replace(/^\uFEFF/,''))
 queue.configure(access.codex)
 function expanded(){
  const out=[...list]
  const f=access.files
  if(f.mode!=='off')out.push({id:'files',label:'本地文件',type:'internal',root:f.root,read:['list','read'],approve:f.mode==='create'?['create']:[],factory:()=>fileServer(f.root,f.mode==='create')})
  if(access.codex.enabled&&access.codex.remote)out.push({id:'codex',type:'internal',label:'Codex 任务',read:[],approve:['submit','status','cancel'],factory:()=>queue.server()})
  return out
 }
 const hub=new Hub(expanded(),approval,audit)
 let changing=false
 async function manage(cmd,data={}){
  if(cmd==='snapshot')return {services:list.map(({headers,...s})=>({...s,available:hub.services.find(t=>t.config.id===s.id)?.available||[]})),access,jobs:queue.jobs}
  if(cmd==='submit')return {id:queue.submit(data.prompt)}
  if(cmd==='cancel'){queue.cancel(data.id);return {}}
  requireValue(!changing,'正在保存配置，请稍后重试')
  changing=true
  try{
   if(['save','remove'].includes(cmd)){
    const prev=list.find(s=>s.id===data.id)
    requireValue(data.edit?!!prev:!prev,'服务 ID 重复或目标已不存在')
    const next=list.filter(s=>s.id!==data.id)
    if(cmd==='save')next.push(service(data,prev))
    saveJSON(snapshot,next);list=next
   }else if(cmd==='files'){
    requireValue(['off','read','create'].includes(data.mode),'请确认权限范围')
    const files=data.mode==='off'?{mode:'off'}:{root:directory(data.root),mode:data.mode}
    saveJSON(settings,{...access,files});access={...access,files}
   }else if(cmd==='codex'){
    if(data.proxy)requireValue(/^https?:\/\/(localhost|127\.0\.0\.1):\d{1,5}$/.test(data.proxy),'请使用本机代理地址')
    const codex=data.enabled?{enabled:true,root:directory(data.root),exe:data.exe,proxy:data.proxy||'',remote:!!data.remote}:{enabled:false}
    if(codex.enabled)requireValue(isExe(codex.exe)&&/^codex(?:\.exe)?$/i.test(path.basename(codex.exe)),'请选择 Codex CLI 可执行文件')
    if(queue.active||queue.jobs.some(j=>j.state==='等待中'))throw Error('请先结束队列中的任务')
    saveJSON(settings,{...access,codex});access={...access,codex};queue.configure(codex)
   }else throw Error('操作不存在')
   await hub.replace(expanded())
   audit({name:'config_'+cmd,source:'本机',status:'成功',ms:0})
   return {}
  }finally{changing=false}
 }
 return {hub,manage,queue}
}
