import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
const port=26000+Math.floor(Math.random()*9000)
const admin='http://127.0.0.1:'+port
const home=fs.mkdtempSync(path.join(os.tmpdir(),'xt-mcp-'))
const files=path.join(home,'files'),config=path.join(home,'services.json')
const env={XT_PORT:String(port),XT_HOME:home,XT_CONFIG:config,XT_FILES:files}
const state=()=>fetch(admin+'/state').then(r=>r.json())
async function until(fn){
 for(let n=0;n<100;n++){
  const v=await fn().catch(()=>false)
  if(v)return v
  await wait(50)
 }
 throw Error('timeout')
}
test('isolated gateway',async t=>{
 fs.writeFileSync(config,JSON.stringify([{id:'slow',type:'stdio',command:process.execPath,args:['-e','setTimeout(()=>{},16000)'],read:[],approve:[]}]))
 fs.writeFileSync(path.join(home,'audit.jsonl'),'{"at":"2026-01-01","name":"prior"}\n{broken')
 const start=Date.now()
 const proc=spawn(process.execPath,['gateway.mjs'],{env:{...process.env,...env},stdio:'inherit'})
 const a=new Client({name:'relay',version:'1'}),b=new Client({name:'custom',version:'1'})
 t.after(async()=>{
  await Promise.allSettled([a.close(),b.close()])
  if(proc.exitCode===null){const exit=once(proc,'exit');proc.kill();await exit}
  fs.rmSync(home,{recursive:true,force:true,maxRetries:4})
 })
 await until(async()=>fs.existsSync(path.join(home,'relay.key'))&&(await fetch('http://127.0.0.1:'+(port+1)+'/mcp')).status===401)
 const ms=Date.now()-start
 console.log('MCP listener ready in',ms,'ms')
 assert(ms<5000)
 const {csrf,logs}=await state()
 assert.equal(logs[0].name,'prior')
 const post=action=>fetch(admin+'/'+action,{method:'POST',headers:{Origin:admin,'X-CSRF':csrf}})
 const call=(name,args={})=>a.callTool({name,arguments:args})
 await until(async()=>(await state()).tools.some(t=>t[0]==='files_list'))
 await a.connect(new StdioClientTransport({command:process.execPath,args:['relay.mjs'],env}))
 await t.test('slow service does not block ready tools',async()=>{
  assert.equal((await a.listTools()).tools.length,4)
  assert(!(await call('files_list')).isError)
 })
 await t.test('admin rejects missing CSRF and cross-origin requests',async()=>{
  assert.equal((await fetch(admin+'/pause',{method:'POST'})).status,403)
  assert.equal((await fetch(admin+'/state',{headers:{Origin:'https://example.org'}})).status,403)
  assert.equal((await post('pause/extra')).status,400)
 })
 await t.test('desktop management requires a local capability and rejects browser origins',async()=>{
  const request=headers=>fetch(admin+'/manage',{method:'POST',headers,body:JSON.stringify({cmd:'snapshot'})})
  assert.equal((await request({})).status,403)
  const key=fs.readFileSync(path.join(home,'manage.key'),'utf8')
  assert.equal((await request({'X-Local':key,Origin:admin})).status,403)
  assert.equal((await request({'X-Local':key})).status,200)
 })
 await t.test('file limits, hidden files and invalid paths',async()=>{
  fs.writeFileSync(path.join(files,'big.txt'),'a'.repeat(100001))
  for(const name of ['../text.md','.env','big.txt','aux.txt'])assert((await call('files_read',{name})).isError)
 })
 const pending=()=>until(async()=>(await state()).pending[0])
 const create=()=>call('files_create',{name:'test.md',text:'approved-only'})
 await t.test('disconnect cancels pending approval',async()=>{
  const ac=new AbortController()
  const job=a.callTool({name:'files_create',arguments:{name:'cancel.md',text:'cancel'}},undefined,{signal:ac.signal}).catch(()=>null)
  await pending()
  ac.abort()
  await job
  await until(async()=>(await state()).pending.length===0)
  assert(!fs.existsSync(path.join(files,'cancel.md')))
 })
 await t.test('reject and replay protection',async()=>{
  const job=create(),p=await pending()
  assert.equal((await post('no/'+p.id)).status,200)
  assert((await job).isError)
  assert.equal((await post('yes/'+p.id)).status,409)
  assert(!fs.existsSync(path.join(files,'test.md')))
 })
 await t.test('approve, read and refuse overwrite',async()=>{
  for(const again of [false,true]){
   const job=create()
   await post('yes/'+(await pending()).id)
   assert.equal(Boolean((await job).isError),again)
  }
  assert.equal((await call('files_read',{name:'test.md'})).content[0].text,'approved-only')
 })
 await t.test('pause rejects pending operations and resume works',async()=>{
  const job=create();await pending();await post('pause')
  assert.equal(JSON.parse(fs.readFileSync(path.join(home,'paused.json'))),true)
  assert((await job).isError)
  assert.equal((await state()).pending.length,0)
  await post('pause');assert(!(await call('gateway_status')).isError)
  assert.equal(JSON.parse(fs.readFileSync(path.join(home,'paused.json'))),false)
 })
 await t.test('custom transport authentication and revocation',async()=>{
  const {key}=await (await post('enable')).json()
  const url=new URL('http://127.0.0.1:'+(port+2)+'/mcp')
  assert.equal((await fetch(url)).status,401)
  const headers={Authorization:'Bearer '+key}
  await b.connect(new StreamableHTTPClientTransport(url,{requestInit:{headers}}))
  assert.equal((await b.listTools()).tools.length,4)
  await post('disable');await post('enable')
  assert.equal((await fetch(url,{headers})).status,401)
  await post('disable')
 })
 await t.test('audit contains no file contents',()=>{
  assert(!fs.readFileSync(path.join(home,'audit.jsonl'),'utf8').includes('approved-only'))
 })
})
