import {createInterface} from 'node:readline';
import {createEngine,createRpcSession,maxMessageBytes,rpcError} from './rpc.mjs';
let engine;
try {engine=createEngine();}catch(e){console.error('DD MCP configuration error: '+e.message);process.exit(1);}
const session=createRpcSession(engine);
const send=message=>process.stdout.write(JSON.stringify(message)+'\n');
const input=createInterface({input:process.stdin,crlfDelay:Infinity});
input.on('line',async line=>{
 if(Buffer.byteLength(line)>maxMessageBytes){send(rpcError(null,-32600,'Request too large'));return;}
 let request;
 try{request=JSON.parse(line);}catch{send(rpcError(null,-32700,'Parse error'));return;}
 const response=await session.handle(request);
 if(response)send(response);
});
input.on('close',()=>{session.cancel();engine.close();});
process.on('SIGINT',()=>{session.cancel();engine.close();process.exit(0);});
