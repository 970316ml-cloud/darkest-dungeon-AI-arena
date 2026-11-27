import {createServer} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {createEngine,createRpcSession,maxMessageBytes,rpcError} from './rpc.mjs';

const address='127.0.0.1';
const port=Number(process.env.DD_MCP_HTTP_PORT??17654);
if(!Number.isInteger(port)||port<0||port>65535)throw Error('DD_MCP_HTTP_PORT must be a valid port');
const token=process.env.DD_MCP_HTTP_TOKEN??randomBytes(32).toString('base64url');
if(!/^[A-Za-z0-9_-]{32,128}$/.test(token))throw Error('DD_MCP_HTTP_TOKEN must contain 32–128 URL-safe characters');
const authorization=Buffer.from('Bearer '+token);
const engine=createEngine();
const sessions=new Map();
const idleLimit=60*60*1000;
let host,origin;

function reply(res,status,data){
 res.statusCode=status;
 res.setHeader('Cache-Control','no-store');
 if(data===undefined){res.end();return;}
 res.setHeader('Content-Type','application/json; charset=utf-8');
 res.end(JSON.stringify(data));
}

async function handle(req,res){
 if(req.headers.host!==host||(req.headers.origin!==undefined&&req.headers.origin!==origin)){
  reply(res,403,{error:'LOCAL_ORIGIN_REQUIRED'});return;
 }
 if(req.url!=='/mcp'){reply(res,404);return;}
 const provided=Buffer.from(req.headers.authorization??'');
 if(provided.length!==authorization.length||!timingSafeEqual(provided,authorization)){
  res.setHeader('WWW-Authenticate','Bearer');reply(res,401,{error:'MCP_TOKEN_REQUIRED'});return;
 }
 const id=req.headers['mcp-session-id'];
 const entry=sessions.get(id);
 if(id!==undefined&&!entry){reply(res,404,{error:'MCP_SESSION_EXPIRED'});return;}
 if(entry&&req.headers['mcp-protocol-version']!==undefined&&req.headers['mcp-protocol-version']!==entry.rpc.protocolVersion){
  reply(res,400,{error:'MCP_PROTOCOL_VERSION_MISMATCH'});return;
 }
 if(req.method==='GET'){
  res.setHeader('Allow','POST, DELETE');reply(res,405);return;
 }
 if(req.method==='DELETE'){
  if(!entry){reply(res,400,{error:'MCP_SESSION_REQUIRED'});return;}
  if(entry.rpc.busy){reply(res,409,{error:'MCP_SESSION_BUSY'});return;}
  sessions.delete(id);reply(res,204);return;
 }
 if(req.method!=='POST'){
  res.setHeader('Allow','POST, DELETE');reply(res,405);return;
 }
 if(req.headers['content-type']?.split(';')[0].trim().toLowerCase()!=='application/json'){
  reply(res,415,{error:'APPLICATION_JSON_REQUIRED'});return;
 }
 const chunks=[];
 let bytes=0;
 for await(const chunk of req.iterator({destroyOnReturn:false})){
  bytes+=chunk.length;
  if(bytes>maxMessageBytes){req.resume();reply(res,413,rpcError(null,-32600,'Request too large'));return;}
  chunks.push(chunk);
 }
 let request;
 try{request=JSON.parse(Buffer.concat(chunks).toString('utf8'));}
 catch{reply(res,400,rpcError(null,-32700,'Parse error'));return;}
 if(!entry){
  if(request?.method!=='initialize'||request.id===undefined){reply(res,400,{error:'MCP_SESSION_REQUIRED'});return;}
  const now=Date.now();
  for(const [key,session] of sessions)if(!session.rpc.busy&&now-session.lastUsed>idleLimit)sessions.delete(key);
  if(sessions.size>=16){reply(res,503,{error:'MCP_SESSION_LIMIT'});return;}
  const rpc=createRpcSession(engine,{versions:['2025-03-26','2025-06-18']});
  const response=await rpc.handle(request);
  if(!response?.result){reply(res,400,response);return;}
  const sessionId=randomBytes(24).toString('base64url');
  sessions.set(sessionId,{rpc,lastUsed:now});res.setHeader('Mcp-Session-Id',sessionId);
  reply(res,200,response);return;
 }
 if(sessions.get(id)!==entry){reply(res,404,{error:'MCP_SESSION_EXPIRED'});return;}
 if(request?.method==='initialize'){reply(res,400,{error:'MCP_SESSION_ALREADY_INITIALIZED'});return;}
 entry.lastUsed=Date.now();
 const response=await entry.rpc.handle(request);
 reply(res,response===undefined?202:200,response);
}

const server=createServer((req,res)=>{
 void handle(req,res).catch(error=>{
  if(!res.headersSent)reply(res,500,rpcError(null,-32603,error.message));
  else res.destroy();
 });
});
server.on('error',error=>{
 console.error('DD MCP HTTP: '+error.message);engine.close();process.exitCode=1;
});
server.listen(port,address,()=>{
 host=address+':'+server.address().port;
 origin='http://'+host;
 console.log('DD MCP HTTP is ready. Copy the configuration below into Antigravity.');
 console.log(JSON.stringify({mcpServers:{'darkest-dungeon':{serverUrl:origin+'/mcp',headers:{Authorization:'Bearer '+token}}}},null,2));
});
function shutdown(){
 for(const {rpc} of sessions.values())rpc.cancel();
 engine.close();server.closeAllConnections();server.close();
}
process.once('SIGINT',shutdown);
process.once('SIGTERM',shutdown);
