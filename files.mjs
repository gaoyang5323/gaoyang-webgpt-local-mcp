import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {z} from 'zod'
const root=path.join(os.homedir(),'XiaotongFiles')
fs.mkdirSync(root,{recursive:true,mode:0o700})
if(fs.lstatSync(root).isSymbolicLink()||!fs.statSync(root).isDirectory())throw Error('Invalid folder')
const name=z.string().max(120).regex(/^[\p{L}\p{N}_-][\p{L}\p{N} _.-]*\.(md|txt|js|java|ts|css|html|json)$/iu)
const server=new McpServer({name:'files',version:'1.0.0'})
const result=text=>({content:[{type:'text',text}]})
server.tool('list','List top-level text files in ~/XiaotongFiles',{},async()=>result(JSON.stringify(fs.readdirSync(root,{withFileTypes:true}).filter(d=>d.isFile()&&name.safeParse(d.name).success).slice(0,200).map(d=>d.name))))
server.tool('read','Read a text file from ~/XiaotongFiles',{name},async({name:n})=>{
 const p=path.join(root,n),s=fs.lstatSync(p)
 if(!s.isFile()||s.nlink!==1||s.size>100000)throw Error('Forbidden')
 return result(fs.readFileSync(p,'utf8'))
})
server.tool('create','Create a new text file in ~/XiaotongFiles without overwriting',{name,text:z.string().max(20000)},async({name:n,text})=>{
 fs.writeFileSync(path.join(root,n),text,{flag:'wx',mode:0o600})
 return result('Created')
})
await server.connect(new StdioServerTransport())
