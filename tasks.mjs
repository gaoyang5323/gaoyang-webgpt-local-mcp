import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {createInterface} from 'node:readline'
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js'
import {z} from 'zod'

export class Queue {
 constructor(launch=spawn){this.launch=launch; this.jobs=[]}
 configure(settings){
  if(this.jobs.some(j=>['运行中','等待中'].includes(j.state)))throw Error('请先结束队列中的任务')
  this.settings=settings
  this.jobs=[]
 }
 submit(prompt,source='本机'){
  if(!this.settings?.enabled)throw Error('请先配置 Codex')
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>8000)throw Error('请输入 1 至 8000 字的任务')
  if(this.jobs.filter(j=>j.state==='等待中').length>=8)throw Error('队列已满')
  const job={id:randomUUID(),prompt,source,state:'等待中',at:Date.now(),result:'',step:'已加入队列'}
  this.jobs.unshift(job); this.jobs.splice(32)
  this.next()
  return job.id
 }
 cancel(id){
  const j=this.jobs.find(x=>x.id===id)
  if(!j||!['运行中','等待中'].includes(j.state))throw Error('任务已结束')
  j.state='已取消';j.step='已取消'
  if(this.active?.id===id)this.active.child.kill()
 }
 next(){
  if(this.active)return
  const j=this.jobs.findLast(t=>t.state==='等待中')
  if(!j)return
  const {exe,root,proxy}=this.settings
  const args=['exec','--sandbox','read-only','--ephemeral','--ignore-user-config','--skip-git-repo-check','--json','--cd',root,'-']
  j.state='运行中';j.step='正在启动 Codex'
  const child=this.launch(exe,args,{windowsHide:true,shell:false,cwd:root,stdio:['pipe','pipe','pipe'],env:{...process.env,...(proxy?{HTTPS_PROXY:proxy,HTTP_PROXY:proxy,NO_PROXY:'localhost,127.0.0.1'}:{}),ELECTRON_RUN_AS_NODE:'',CONTROL_PLANE_API_KEY:''}})
  this.active={id:j.id,child}
  const timeout=setTimeout(()=>{j.step='运行超时';child.kill()},15*60*1000)
  child.stdin.on('error',()=>{})
  child.stderr.resume()
  createInterface({input:child.stdout}).on('line',line=>{
   if(j.state!=='运行中')return
   try{
    const ev=JSON.parse(line)
    if(ev.type==='turn.started')j.step='正在分析'
    if(ev.type==='item.started')j.step='正在执行 '+(ev.item?.type||'')
    if(ev.type==='item.completed'&&ev.item?.type==='agent_message')j.result=String(ev.item.text).slice(0,32000)
    if(ev.type==='error')j.step='连接异常，正在等待 Codex 重试'
    if(ev.type==='turn.failed')j.step='请求失败，请检查账号或网络'
   }catch{}
  })
  const done=code=>{
   if(this.active?.id!==j.id)return
   clearTimeout(timeout)
   if(j.state==='运行中'){
    j.state=code===0&&j.result?'完成':'失败'
    if(j.state==='完成')j.step='已完成'
    else if(!/失败|超时/.test(j.step))j.step='检查 Codex 路径、登录状态与工作目录'
   }
   this.active=null;this.next()
  }
  child.on('error',()=>done(-1));child.on('close',done)
  child.stdin.end(j.prompt)
 }
 server(){
  const server=new McpServer({name:'codex',version:'1.0.0'})
  const result=data=>({content:[{type:'text',text:JSON.stringify(data)}]})
  const id=z.string().uuid()
  server.tool('submit','Queue a read-only Codex task in the authorized workspace',{prompt:z.string().min(1).max(8000)},async({prompt})=>result({id:this.submit(prompt,'MCP')}))
  server.tool('status','Retrieve one remote Codex result by task ID',{id},async({id})=>{
   const j=this.jobs.find(j=>j.id===id&&j.source==='MCP')
   return result(j?{id,state:j.state,step:j.step,result:j.result}:{error:'Unknown task'})
  })
  server.tool('cancel','Cancel one pending or running remote task',{id},async({id})=>{
   if(!this.jobs.some(j=>j.id===id&&j.source==='MCP'))throw Error('Unknown task')
   this.cancel(id);return result({id,cancelled:true})
  })
  return server
 }
}
