import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import {EventEmitter} from 'node:events'
import {PassThrough} from 'node:stream'
import {manager,service} from './manage.mjs'
import {Queue} from './tasks.mjs'
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'

function setup(t){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'gaoyang-test-')),config=path.join(home,'services.json')
 fs.writeFileSync(config,'[]')
 const m=manager(home,config,()=>true,()=>{})
 t.after(async()=>{await m.hub.replace([]);fs.rmSync(home,{recursive:true,force:true})})
 return {...m,home,config}
}
test('service lifecycle, persisted permissions and disable',async t=>{
 const {home,config,manage,hub}=setup(t)
 const s={id:'demo',label:'test',type:'stdio',command:process.execPath,args:['files.mjs',path.join(home,'docs')],read:[],approve:[]}
 await manage('save',s)
 assert.equal(hub.routes.size,0)
 assert.deepEqual((await manage('snapshot')).services[0].available,['list','read','create'])
 await manage('save',{...s,edit:true,read:['list'],approve:['create']})
 assert.equal(hub.routes.get('demo_create').gate,true)
 assert.equal(hub.routes.get('demo_list').gate,false)
 assert(!hub.routes.has('demo_read'))
 const next=manager(home,config,()=>true,()=>{})
 assert.deepEqual((await next.manage('snapshot')).services[0].read,['list'])
 await manage('save',{...s,edit:true,enabled:false})
 assert.equal(hub.routes.size,0)
 await manage('remove',{edit:true,id:'demo'})
 assert.equal(hub.services.length,0)
})
test('reject remote, duplicate permissions and reserved service identifiers',()=>{
 const s={type:'http',id:'a',label:'Demo',read:['list'],approve:[],url:'http://localhost:3999/mcp'}
 assert.equal(service(s).type,'http')
 for(const invalid of [{url:'https://example.org'},{url:'http://127.0.0.1/?token=test'},{id:'codex'},{approve:['list']}]){
  assert.throws(()=>service({...s,...invalid}))
 }
})
test('change file permissions and revoke immediately',async t=>{
 const {home,hub,manage}=setup(t)
 const root=path.join(home,'docs')
 fs.mkdirSync(root)
 await manage('files',{root,mode:'read'})
 assert(hub.routes.has('files_read'));assert(!hub.routes.has('files_create'))
 await manage('files',{root,mode:'create'})
 assert(hub.routes.get('files_create').gate)
 await manage('files',{mode:'off'})
 assert(!hub.routes.has('files_read'))
 await assert.rejects(manage('files',{root:os.homedir(),mode:'read'}))
})
test('queue runs in order without shell, cancels and returns final message',async()=>{
 const spawned=[]
 const q=new Queue((exe,args,opts)=>{
  assert.equal(opts.shell,false)
  assert(args.includes('read-only')&&args.includes('--ephemeral')&&args.includes('--ignore-user-config'))
  const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),stdin:new PassThrough()})
  child.kill=()=>child.emit('close',1)
  spawned.push(child);return child
 })
 assert.throws(()=>q.submit('disabled'))
 q.configure({enabled:true,root:process.cwd(),exe:'codex'})
 const a=q.submit('first'),b=q.submit('second'),c=q.submit('third')
 assert.equal(spawned.length,1)
 assert.throws(()=>q.configure({enabled:false}))
 q.cancel(c)
 spawned[0].stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'OK'}})+'\n')
 spawned[0].emit('close',0)
 assert.equal(q.jobs.find(j=>j.id===a).result,'OK')
 assert.equal(spawned.length,2)
 q.cancel(b)
 assert.equal(q.active,null)
})
test('remote Codex routes require separate opt-in and approval',async t=>{
 const {home,hub,manage}=setup(t)
 const exe=path.join(home,'codex')
 fs.writeFileSync(exe,'')
 await manage('codex',{root:home,exe,enabled:true})
 assert(!hub.routes.has('codex_submit'))
 await manage('codex',{root:home,exe,enabled:true,remote:true})
 assert.deepEqual([...hub.routes.keys()],['codex_submit','codex_status','codex_cancel'])
 assert([...hub.routes.values()].every(x=>x.gate))
 hub.approval=()=>false
 const [a,b]=InMemoryTransport.createLinkedPair(),client=new Client({name:'check',version:'1'})
 const server=hub.server('test')
 await server.connect(a);await client.connect(b)
 assert((await client.callTool({name:'codex_submit',arguments:{prompt:'test'}})).isError)
 assert.equal((await manage('snapshot')).jobs.length,0)
 await client.close()
})
test('interface and tool labels carry the current brand',()=>{
 const old=String.fromCodePoint(23567,24420)
 for(const name of ['core.mjs','index.html','panel.js','desktop.cjs','pack.py','native.cjs','files.mjs'])assert(!fs.readFileSync(name,'utf8').includes(old))
})
