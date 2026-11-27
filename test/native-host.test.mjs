import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough,Writable} from 'node:stream';
import {Native} from '../src/native.mjs';

function fixture(){
 const launches=[];
 const spawnImpl=(file,args,options)=>{
  const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.requests=[];
  child.stdin=new Writable({write(chunk,encoding,done){child.requests.push(JSON.parse(chunk.toString()));done();}});
  child.kill=()=>{child.killed=true;return true;};
  launches.push({file,args,options,child});return child;
 };
 return {launches,spawnImpl};
}
const reply=(child,result)=>child.stdout.write(JSON.stringify({ok:true,result})+'\n');

test('timeout rejects queued commands and never replays a possibly dispatched input',async()=>{
 const f=fixture(),n=new Native('helper.dll',{spawnImpl:f.spawnImpl,timeoutMs:20});
 const a=n.call('click'),b=n.call('read');
 await Promise.all([assert.rejects(a,/NATIVE_TIMEOUT/),assert.rejects(b,/NATIVE_TIMEOUT/)]);
 assert.equal(f.launches[0].child.killed,true);assert.equal(f.launches.length,1);
 const next=n.call('info');reply(f.launches[1].child,{pid:42});await next;
 assert.deepEqual(f.launches[1].child.requests,[{command:'info'}]);n.close();
});

test('DLL host and paths with spaces are separate arguments; environment is inherited',async()=>{
 const f=fixture(),n=new Native('C:/helper folder/DDNative.DLL',{host:'C:/Program Files/dotnet/dotnet.exe',spawnImpl:f.spawnImpl});
 const p=n.call('info',{pid:42});const launch=f.launches[0];
 assert.equal(launch.file,'C:/Program Files/dotnet/dotnet.exe');assert.deepEqual(launch.args,['C:/helper folder/DDNative.DLL']);assert.equal(launch.options.env,undefined);assert.equal(launch.options.shell,undefined);assert.equal(launch.options.windowsHide,true);
 reply(launch.child,{pid:42});assert.deepEqual(await p,{pid:42});n.close();
});

test('explicit EXE override keeps direct apphost launch',async()=>{
 const f=fixture(),n=new Native('C:/helper/DDNative.exe',{host:'unused',spawnImpl:f.spawnImpl});
 const p=n.call('processes');assert.equal(f.launches[0].file,'C:/helper/DDNative.exe');assert.deepEqual(f.launches[0].args,[]);
 reply(f.launches[0].child,[]);assert.deepEqual(await p,[]);n.close();
});

test('default DLL and explicit environment host are resolved at construction',()=>{
 const oldExe=process.env.DD_NATIVE_EXE,oldHost=process.env.DD_NATIVE_HOST;
 try{
  delete process.env.DD_NATIVE_EXE;process.env.DD_NATIVE_HOST='C:/custom host/dotnet.exe';
  const n=new Native();assert.match(n.exe,/native[\\/]bin-v11[\\/]DDNative\.dll$/);assert.equal(n.host,'C:/custom host/dotnet.exe');
  process.env.DD_NATIVE_EXE='C:/explicit/helper.dll';assert.equal(new Native().exe,'C:/explicit/helper.dll');
 }finally{
  oldExe===undefined?delete process.env.DD_NATIVE_EXE:process.env.DD_NATIVE_EXE=oldExe;
  oldHost===undefined?delete process.env.DD_NATIVE_HOST:process.env.DD_NATIVE_HOST=oldHost;
 }
});

test('FIFO JSON lines survive command errors and split response bytes',async()=>{
 const f=fixture(),n=new Native('helper.dll',{spawnImpl:f.spawnImpl});
 const a=n.call('info'),b=n.call('read'),c=n.call('region');const child=f.launches[0].child;
 const rejected=assert.rejects(b,/ReadProcessMemory/);
 child.stdout.write('{"ok":true,"res');child.stdout.write('ult":{"pid":42}}\n{"ok":false,"error":"ReadProcessMemory failed"}\n');reply(child,{size:4096});
 assert.deepEqual(await a,{pid:42});await rejected;assert.deepEqual(await c,{size:4096});assert.equal(f.launches.length,1);n.close();
});

test('close rejects outstanding requests immediately and prevents future launch',async()=>{
 const f=fixture(),n=new Native('helper.dll',{spawnImpl:f.spawnImpl});
 const p=n.call('read'),rejected=assert.rejects(p,/closed/);n.close();await rejected;assert.equal(f.launches[0].child.killed,true);
 await assert.rejects(n.call('info'),/closed/);assert.equal(f.launches.length,1);
});

test('late close from failed child cannot reject new child requests; no replay',async()=>{
 const f=fixture(),n=new Native('helper.dll',{spawnImpl:f.spawnImpl});
 const first=n.call('read'),rejected=assert.rejects(first,/broken pipe/);const old=f.launches[0].child;
 old.stdin.emit('error',Error('broken pipe'));await rejected;
 const next=n.call('info'),fresh=f.launches[1].child;old.emit('close',1,null);reply(fresh,{pid:42});
 assert.deepEqual(await next,{pid:42});assert.deepEqual(fresh.requests,[{command:'info'}]);n.close();
});

test('malformed stdout rejects all queued requests without replay or misalignment',async()=>{
 const f=fixture(),n=new Native('helper.dll',{spawnImpl:f.spawnImpl});
 const a=n.call('info'),b=n.call('read');const ra=assert.rejects(a,/protocol error/),rb=assert.rejects(b,/protocol error/);
 f.launches[0].child.stdout.write('unexpected host banner\n');await Promise.all([ra,rb]);assert.equal(f.launches[0].child.killed,true);assert.equal(f.launches.length,1);n.close();
});

test('final stdout response is delivered before EOF rejects incomplete request',async()=>{
 const f=fixture(),n=new Native('helper.dll',{spawnImpl:f.spawnImpl});
 const a=n.call('info'),b=n.call('read'),rb=assert.rejects(b,/stdout closed/);
 f.launches[0].child.stdout.end('{"ok":true,"result":{"pid":42}}\n');
 assert.deepEqual(await a,{pid:42});await rb;n.close();
});

test('stdout stream failure rejects requests without an unhandled readline error',async()=>{
 const f=fixture(),n=new Native('helper.dll',{spawnImpl:f.spawnImpl});
 const p=n.call('read'),rejected=assert.rejects(p,/output failed/);
 f.launches[0].child.stdout.emit('error',Error('output failed'));await rejected;assert.equal(f.launches[0].child.killed,true);n.close();
});
