import test from 'node:test'
import assert from 'node:assert/strict'
import {Hub,transport} from './core.mjs'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
test('stdio recovery restores only allowed tools without duplicate entries',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'xt-reconnect-'))
 const hub=new Hub([{id:'local',label:'local',type:'stdio',embedded:true,command:process.execPath,args:['files.mjs',folder],read:['list'],approve:[]}],()=>false,()=>{})
 const s=hub.services[0]
 try{
  await hub.refresh()
  assert.deepEqual(s.names,['local_list'])
  await s.client.close()
  assert.equal(hub.routes.size,0)
  await Promise.all([hub.refresh(),hub.refresh()])
  assert.deepEqual(s.names,['local_list'])
  assert.equal(hub.routes.size,1)
 }finally{await s.client?.close();fs.rmdirSync(folder)}
})
test('only approved routes, safe defaults and no remote MCP endpoints',async()=>{
 const hub=new Hub([],()=>false,()=>{})
 assert.throws(()=>transport({url:'https://example.org/mcp',type:'http'}))
 const [a,b]=InMemoryTransport.createLinkedPair()
 const client=new Client({name:'test',version:'1'})
 const server=hub.server('test')
 await server.connect(b)
 await client.connect(a)
 try {
  assert.deepEqual((await client.listTools()).tools.map(t=>t.name),['gateway_status'])
  assert.equal((await client.callTool({name:'unknown'})).isError,true)
  assert.equal((await client.callTool({name:'gateway_status'})).content[0].text,'[]')
 }finally{await client.close();await server.close()}
})
