import http from 'node:http'
import {randomBytes,timingSafeEqual} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {manager,saveJSON} from './manage.mjs'
process.chdir(import.meta.dirname)
process.umask(0o077)
const port=Number(process.env.XT_PORT||18744)
if(!Number.isInteger(port)||port<1025||port>65533)throw Error('Invalid port')
const home=process.env.XT_HOME||path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'Library','Application Support'),'XiaotongGateway')
fs.mkdirSync(home,{recursive:true,mode:0o700})
const secret=()=>randomBytes(32).toString('hex')
const csrf=secret(),key=secret(),pending=new Map(),logfile=path.join(home,'audit.jsonl')
const logs=[]
const logo=fs.readFileSync('logo.png')
if(fs.existsSync(logfile)){
 for(const line of fs.readFileSync(logfile,'utf8').trim().split('\n').slice(-80).reverse()){
  try{const row=JSON.parse(line);if(row?.at&&row.name)logs.push(row)}catch{}
 }
}
const pauseFile=path.join(home,'paused.json')
let paused=fs.existsSync(pauseFile)?JSON.parse(fs.readFileSync(pauseFile)):false,custom=null,customKey=null
function audit(row){
 const event={at:new Date().toISOString(),...row}
 logs.unshift(event);logs.splice(80)
 try{
  if(fs.existsSync(logfile)&&fs.statSync(logfile).size>2000000)fs.renameSync(logfile,logfile+'.old')
  fs.appendFileSync(logfile,JSON.stringify(event)+'\n')
 }catch{console.error('audit write failed')}
}
function approval(row,signal){
 if(pending.size>=8||signal.aborted)return false
 return new Promise(resolve=>{
  const id=secret(),until=Date.now()+45000
  const abort=()=>finish(false)
  const finish=ok=>{
   clearTimeout(timer)
   signal.removeEventListener('abort',abort)
   pending.delete(id)
   resolve(ok && !signal.aborted && Date.now()<until)
  }
  const timer=setTimeout(()=>finish(false),45000)
  signal.addEventListener('abort',abort,{once:true})
  pending.set(id,{id,...row,until,finish})
 })
}
const config=process.env.XT_CONFIG||'services.json'
const {hub,manage,queue}=manager(home,config,approval,audit)
const management=secret()
function shutdown(){queue.active?.child.kill();process.exit()}
process.on('SIGTERM',shutdown)
if(process.env.XT_PARENT==='1'){process.stdin.once('end',shutdown);process.stdin.resume()}
function deny(res,code){res.writeHead(code);res.end()}
function listen(port,handler){
 return new Promise((resolve,reject)=>{
  const server=http.createServer((req,res)=>{
   res.setHeader('Cache-Control','no-store')
   res.setHeader('X-Content-Type-Options','nosniff')
   Promise.resolve(handler(req,res)).catch(()=>{if(!res.headersSent)deny(res,500);else res.end()})
  })
  server.once('error',reject)
  server.listen(port,'127.0.0.1',()=>resolve(server))
 })
}
function endpoint(port,token,source){
 return listen(port,async(req,res)=>{
  if(req.url!='/mcp'||req.headers.origin)return deny(res,403)
  const header=Buffer.from(req.headers.authorization||''),expected=Buffer.from('Bearer '+token)
  if(header.length!==expected.length||!timingSafeEqual(header,expected))return deny(res,401)
  if(paused||source==='自建穿透'&&token!==customKey)return deny(res,503)
  if(req.method!=='POST')return deny(res,405)
  const tr=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})
  const cancel=new AbortController()
  const server=hub.server(source,cancel.signal)
  res.once('close',()=>{cancel.abort();server.close().catch(()=>{})})
  await server.connect(tr)
  await tr.handleRequest(req,res)
 })
}
let ready=false
async function check(){
 try{ready=(await fetch('http://127.0.0.1:18743/readyz',{signal:AbortSignal.timeout(1500)})).ok}catch{ready=false}
}
const admin='127.0.0.1:'+port
const html=fs.readFileSync('index.html')
await listen(port,async(req,res)=>{
 if(req.headers.host!==admin||req.headers['x-forwarded-for']||req.headers.forwarded||req.headers.origin&&req.headers.origin!=='http://'+admin)return deny(res,403)
 res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; base-uri 'none'")
 if(req.url==='/'&&req.method==='GET'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(html)}
 if(req.url==='/logo.png'){res.setHeader('Content-Type','image/png');return res.end(logo)}
 if(req.url==='/panel.js'){res.setHeader('Content-Type','application/javascript');return res.end(fs.readFileSync('panel.js'))}
 if(req.url==='/panel.css'){res.setHeader('Content-Type','text/css');return res.end(fs.readFileSync('panel.css'))}
 res.setHeader('Content-Type','application/json')
 if(req.url==='/manage'){
  if(req.method!=='POST'||req.headers.origin||req.headers['x-local']!==management)return deny(res,403)
  req.setEncoding('utf8')
  let body=''
  for await (const chunk of req){body+=chunk.toString();if(body.length>128000)return deny(res,413)}
  try{
   const {cmd,data}=JSON.parse(body)
   return res.end(JSON.stringify(await manage(cmd,data)))
  }catch(e){
   res.statusCode=400
   return res.end(JSON.stringify({error:e.code?'文件路径无效或无权访问':e.message}))
  }
 }
 if(req.url==='/state'&&req.method==='GET')return res.end(JSON.stringify({csrf,ready,paused,custom:!!custom,services:hub.summary(),tools:hub.tools().map(t=>[t.name,t.annotations.readOnlyHint,t.description]),logs,pending:[...pending.values()]}))
 if(req.method!=='POST'||req.headers.origin!=='http://'+admin||req.headers['x-csrf']!==csrf)return deny(res,403)
 if(!/^\/(?:pause|retry|enable|disable|(?:yes|no)\/[a-f0-9]{64})$/.test(req.url))return deny(res,400)
 const [,action,id]=req.url.split('/')
 if(action==='pause'){saveJSON(pauseFile,!paused);paused=!paused;if(paused)for(const p of pending.values())p.finish(false)}
 else if(action==='yes'||action==='no'){if(!pending.has(id))return deny(res,409);pending.get(id).finish(action==='yes'&&!paused)}
 else if(action==='retry')void hub.refresh().catch(console.error)
 else if(action==='enable'&&!custom){
  const k=secret()
  custom=await endpoint(port+2,k,'自建穿透');customKey=k
  return res.end(JSON.stringify({key:k}))
 }else if(action==='disable'&&custom){
  customKey=null;custom.close();custom.closeAllConnections();custom=null
  for(const p of pending.values())if(p.source==='自建穿透')p.finish(false)
 }else return deny(res,400)
 res.end('{}')
})
hub.initialDiscovery=Promise.race([hub.refresh().catch(console.error),new Promise(resolve=>setTimeout(resolve,1200))])
await endpoint(port+1,key,'OpenAI')
fs.writeFileSync(path.join(home,'manage.key'),management,{mode:0o600})
fs.writeFileSync(path.join(home,'relay.key'),key)
fs.writeFileSync(path.join(home,'gateway.pid'),String(process.pid))
void check()
setInterval(check,5000)
setInterval(()=>hub.refresh(),30000)
console.log('http://'+admin)
