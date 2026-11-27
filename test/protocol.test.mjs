import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
test('stdio MCP handshake, discovery, ping and tool errors',async()=>{
 const child=spawn(process.execPath,['src/server.mjs'],{cwd:new URL('..',import.meta.url),env:{...process.env,DD_MCP_NO_MONITOR:'1'},stdio:['pipe','pipe','pipe'],windowsHide:true});
 const pending=new Map();let id=0;const errors=[];child.stderr.on('data',x=>errors.push(String(x)));
 createInterface({input:child.stdout}).on('line',line=>{const r=JSON.parse(line);pending.get(r.id)?.(r);pending.delete(r.id);});
 const request=(method,params)=>new Promise((resolve,reject)=>{const key=++id;const timer=setTimeout(()=>reject(Error('MCP timeout: '+errors.join(''))),10000);pending.set(key,r=>{clearTimeout(timer);resolve(r);});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:key,method,params})+'\n');});
 try{
  let r=await request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}});assert.equal(r.result.protocolVersion,'2025-06-18');
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
  r=await request('tools/list');for(const name of ['dd_begin_encounter','dd_act','dd_bridge_attach','dd_bridge_status','dd_bridge_detach'])assert(r.result.tools.some(t=>t.name===name));
  assert.deepEqual((await request('ping')).result,{});
  r=await request('tools/call',{name:'dd_scan_value',arguments:{type:'f32',value:'wrong'}});assert.equal(r.result.isError,true);
  r=await request('does/not/exist');assert.equal(r.error.code,-32601);
 }finally{child.stdin.end();child.kill();}
});
