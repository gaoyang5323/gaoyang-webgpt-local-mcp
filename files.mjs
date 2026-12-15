import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {z} from 'zod'
const root=process.argv[2]||path.join(os.homedir(),'XiaotongFiles')
fs.mkdirSync(root,{recursive:true,mode:0o700})
const original=fs.lstatSync(root)
function safeRoot(){
 const current=fs.lstatSync(root)
 if(!current.isDirectory()||current.isSymbolicLink()||current.dev!==original.dev||current.ino!==original.ino)throw Error('Invalid folder')
 return root
}
safeRoot()
const name=z.string().max(120).regex(/^[\p{L}\p{N}_-][\p{L}\p{N} _.-]*\.(md|txt|js|java|ts|css|html|json)$/iu)
  .refine(n=>!(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\s*\./i.test(n)))
const server=new McpServer({name:'files',version:'1.0.0'})
const result=text=>({content:[{type:'text',text}]})
server.tool('list','List top-level text files in ~/XiaotongFiles',{},async()=>result(JSON.stringify(fs.readdirSync(safeRoot(),{withFileTypes:true}).filter(d=>d.isFile()&&name.safeParse(d.name).success).slice(0,200).map(d=>d.name))))
server.tool('read','Read a text file from ~/XiaotongFiles',{name},async({name:n})=>{
 const p=path.join(safeRoot(),n),s=fs.lstatSync(p)
 if(!s.isFile()||s.nlink!==1||s.size>100000)throw Error('Forbidden')
 const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
 try{
  const v=fs.fstatSync(fd)
  if(v.dev!==s.dev||v.ino!==s.ino||v.nlink!==1||!v.isFile())throw Error('File changed')
  const data=Buffer.alloc(100001)
  const size=fs.readSync(fd,data,0,data.length,0)
  if(size>100000)throw Error('File too large')
  return result(data.toString('utf8',0,size))
 }finally{fs.closeSync(fd)}
})
server.tool('create','Create a new text file in ~/XiaotongFiles without overwriting',{name,text:z.string().max(20000)},async({name:n,text})=>{
 fs.writeFileSync(path.join(safeRoot(),n),text,{flag:'wx',mode:0o600})
 return result('Created')
})
await server.connect(new StdioServerTransport())
