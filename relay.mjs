import fs from 'node:fs'
import path from 'node:path'
import {createInterface} from 'node:readline'
delete process.env.CONTROL_PLANE_API_KEY
import os from 'node:os'
const keyFile=path.join(process.env.XT_HOME||path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'Library','Application Support'),'XiaotongGateway'),'relay.key')
const jobs=new Map()
async function handle(line){
 let msg
 try{
  msg=JSON.parse(line)
  if(msg.method==='notifications/cancelled'){jobs.get(msg.params.requestId)?.abort();return}
  if(msg.id===undefined)return
  const controller=new AbortController()
  jobs.set(msg.id,controller)
  const response=await fetch('http://127.0.0.1:'+(Number(process.env.XT_PORT||18744)+1)+'/mcp',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',Authorization:'Bearer '+fs.readFileSync(keyFile,'utf8')},body:line,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(175000)])})
  if(!response.ok)throw Error()
  console.log(JSON.stringify(await response.json()))
 }catch{console.log(JSON.stringify({jsonrpc:'2.0',id:msg?.id??null,error:{code:-32603,message:'Local gateway unavailable or paused'}}))}
 finally{jobs.delete(msg?.id)}
}
createInterface({input:process.stdin}).on('line',handle).on('close',()=>{for(const c of jobs.values())c.abort()})
