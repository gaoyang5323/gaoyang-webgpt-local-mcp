import test from 'node:test'
import assert from 'node:assert/strict'
import {Hub,transport} from './core.mjs'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js'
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
