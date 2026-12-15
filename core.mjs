import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {SSEClientTransport} from '@modelcontextprotocol/sdk/client/sse.js'
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {Server} from '@modelcontextprotocol/sdk/server/index.js'
import {ListToolsRequestSchema,CallToolRequestSchema} from '@modelcontextprotocol/sdk/types.js'
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js'
import Ajv from 'ajv'

export const identity={name:'gaoyang-webgpt-local-mcp',version:'2.1.0'}
const ajv=new Ajv({formats:{uuid:/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i},strict:false,addUsedSchema:false,ownProperties:true})
export function transport(s){
 if(s.type==='stdio')return new StdioClientTransport({command:s.command,args:s.args,stderr:'ignore',env:{PYTHONUTF8:'1',...(s.embedded?{ELECTRON_RUN_AS_NODE:'1'}:{})}})
 const url=new URL(s.url)
 if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.protocol!=='http:')throw Error('只允许本机 MCP')
 const headers=s.headers||{}
 if(s.type==='sse')return new SSEClientTransport(url,{requestInit:{headers,redirect:'error'},eventSourceInit:{fetch:(u,i)=>fetch(u,{...i,redirect:'error',headers:{...Object.fromEntries(new Headers(i.headers)),...headers}})}})
 if(s.type==='http')return new StreamableHTTPClientTransport(url,{requestInit:{headers,redirect:'error'}})
 throw Error('未知协议')
}
export class Hub{
 routes=new Map()
 constructor(config,approval,audit){
  this.services=config.map(s=>({config:s,state:'连接中',names:[]}))
  this.approval=approval; this.audit=audit
 }
 async connect(s){
  if(s.busy||s.client||s.config.enabled===false){if(s.config.enabled===false)s.state='已禁用';return}
  s.busy=true;s.state='连接中'
  const cfg=s.config,client=new Client(identity)
  let timer
  const offline=()=>{
   if(s.client!==client)return
   s.client=null;s.state='离线';s.names=[]
   for(const [key,r] of this.routes)if(r.client===client)this.routes.delete(key)
  }
  try{
   s.client=client
   client.onclose=offline
   const discover=async()=>{
    if(typeof cfg.factory==='function'){
     const [a,b]=InMemoryTransport.createLinkedPair()
     await cfg.factory().connect(b)
     await client.connect(a)
    }else await client.connect(transport(cfg))
    let cursor,tools=[]
    do{
     let page=await client.listTools({cursor})
     tools.push(...page.tools);cursor=page.nextCursor
    }while(cursor&&tools.length<1000)
    return tools
   }
   const tools=await Promise.race([discover(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),12000)})])
   if(client!==s.client)return
   s.available=tools.map(t=>t.name)
   for(const t of tools){
    const gate=cfg.approve.includes(t.name)
    if(!gate&&!cfg.read.includes(t.name))continue
    const name=(cfg.prefix??cfg.id+'_')+t.name
    if(this.routes.has(name)||name==='gateway_status'||!/^[-_a-zA-Z0-9]{1,64}$/.test(name))throw Error('工具名冲突')
    const spec={name,description:(gate?'需在本地控制台批准。':'')+(t.description||t.name),inputSchema:t.inputSchema,annotations:{readOnlyHint:!gate,destructiveHint:gate,openWorldHint:gate}}
    this.routes.set(name,{client,original:t.name,spec,gate,validate:ajv.compile(t.inputSchema)})
    s.names.push(name)
   }
   s.state='在线'
  }catch{offline();await client.close().catch(()=>{})}
  finally{clearTimeout(timer);s.busy=false}
 }
 async replace(config){
  const keep=new Map(this.services.map(s=>[s.config.id,s]))
  const next=config.map(c=>{
   const s=keep.get(c.id)
   if(s&&JSON.stringify(c)===JSON.stringify(s.config)){keep.delete(c.id);return s}
   return {config:c,state:'连接中',names:[]}
  })
  this.services=next
  for(const s of keep.values()){
   const client=s.client
   s.client=null
   if(!client)continue
   for(const [key,r] of this.routes)if(r.client===client)this.routes.delete(key)
   await client.close().catch(()=>{})
  }
  return this.refresh()
 }
 refresh(){return Promise.all(this.services.map(s=>this.connect(s)))}
 summary(){return this.services.map(({config:c,state,names})=>({id:c.id,label:c.label,type:c.type,state,names}))}
 tools(){return [{name:'gateway_status',description:'查看网关在线服务及授权工具',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},...[...this.routes.values()].map(r=>r.spec)]}
 server(source,connection){
  const server=new Server(identity,{capabilities:{tools:{}}})
  server.setRequestHandler(ListToolsRequestSchema,async()=>{
   if(this.initialDiscovery)await this.initialDiscovery
   return {tools:this.tools()}
  })
  server.setRequestHandler(CallToolRequestSchema,async({params:{name,arguments:args={}}},{signal})=>{
   if(connection)signal=AbortSignal.any([signal,connection])
   let status='失败',start=Date.now()
   try{
    if(name==='gateway_status'){status='成功';return {content:[{type:'text',text:JSON.stringify(this.summary())}]}}
    const route=this.routes.get(name)
    if(!route||!route.validate(args))throw Error()
    if(route.gate&&!await this.approval({source,name,args},signal)){status='拒绝';throw Error()}
    if(signal.aborted||this.routes.get(name)!==route)throw Error()
    const result=await route.client.callTool({name:route.original,arguments:args},undefined,{timeout:120000,signal})
    if(!result.isError)status='成功'
    return result
   }catch{return {isError:true,content:[{type:'text',text:status==='拒绝'?'本地拒绝或审批超时，未执行':'工具不可用、参数错误或调用失败，请检查本地网关。'}]}}
   finally{this.audit({source,name:this.routes.has(name)||name==='gateway_status'?name:'unknown',status,ms:Date.now()-start})}
  })
  return server
 }
}
