import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

test('local HTTP MCP requires authentication and supports session discovery and reconnect',async()=>{
 const token='test_local_mcp_token_for_protocol_check';
 const child=spawn(process.execPath,['src/server-http.mjs'],{
  cwd:new URL('..',import.meta.url),windowsHide:true,
  env:{...process.env,DD_MCP_HTTP_PORT:'0',DD_MCP_HTTP_TOKEN:token,DD_MCP_NO_MONITOR:'1'},
  stdio:['ignore','pipe','pipe']
 });
 let stderr='';
 child.stderr.on('data',chunk=>{stderr+=chunk;});
 let timer;
 try{
  const url=await new Promise((resolve,reject)=>{
   timer=setTimeout(()=>reject(Error('HTTP startup timeout: '+stderr)),10000);
   child.once('error',reject);
   child.once('exit',code=>reject(Error('HTTP server exited '+code+': '+stderr)));
   let stdout='';
   child.stdout.on('data',chunk=>{
    stdout+=chunk;
    const match=stdout.match(/http:\/\/127\.0\.0\.1:\d+\/mcp/);
    if(match){clearTimeout(timer);resolve(match[0]);}
   });
  });
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
  const initialize={jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'http-test',version:'1'}}};
  const post=(message,extra={})=>fetch(url,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(message)});
  assert.equal((await post(initialize,{Authorization:''})).status,401);
  assert.equal((await post(initialize,{Origin:'https://example.invalid'})).status,403);
  const ready=await post(initialize);
  assert.equal(ready.status,200);
  assert.equal((await ready.json()).result.protocolVersion,'2025-06-18');
  const sessionId=ready.headers.get('mcp-session-id');
  assert.ok(sessionId);
  const session={'Mcp-Session-Id':sessionId,'MCP-Protocol-Version':'2025-06-18'};
  const listing={jsonrpc:'2.0',id:2,method:'tools/list'};
  assert.equal((await post(listing)).status,400);
  assert.equal((await post({jsonrpc:'2.0',method:'notifications/initialized'},session)).status,202);
  const listed=await post(listing,session);
  assert.ok((await listed.json()).result.tools.some(tool=>tool.name==='dd_get_state'));
  assert.equal((await fetch(url,{headers:{...headers,...session}})).status,405);
  assert.equal((await fetch(url,{method:'DELETE',headers:{...headers,...session}})).status,204);
  assert.equal((await post(listing,session)).status,404);
  const reconnected=await post(initialize);
  assert.equal(reconnected.status,200);
  assert.notEqual(reconnected.headers.get('mcp-session-id'),sessionId);
 }finally{
  clearTimeout(timer);
  if(child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill();await exited;}
 }
});
