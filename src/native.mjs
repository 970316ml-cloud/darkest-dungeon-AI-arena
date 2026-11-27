import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const defaultHelper=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../native/bin-v11/DDNative.dll');
export class Native {
  constructor(exe=process.env.DD_NATIVE_EXE||defaultHelper,{host=process.env.DD_NATIVE_HOST||'dotnet',spawnImpl=spawn,timeoutMs=45000}={}) {
    if(!Number.isFinite(timeoutMs)||timeoutMs<=0)throw Error('Invalid native timeout');
    this.exe=exe;this.host=host;this.spawnImpl=spawnImpl;this.timeoutMs=timeoutMs;
  }
  start() {
    if(this.closed)throw Error('Native helper is closed');
    if(this.session)return this.session;
    // DLL hosting is verified on this machine. The cause of apphost access
    // failures has not been established; do not infer a signing-policy rule.
    const asDll=/\.dll$/i.test(this.exe);
    const child=this.spawnImpl(asDll?this.host:this.exe,asDll?[this.exe]:[],{stdio:['pipe','pipe','pipe'],windowsHide:true});
    const session={child,pending:[],failed:false};this.session=session;this.child=child;
    const fail=(error,kill=true)=>{
      if(session.failed)return;
      session.failed=true;
      if(this.session===session){this.session=null;this.child=null;}
      for(const request of session.pending.splice(0)){clearTimeout(request.timer);request.reject(error);}
      session.reader?.close();
      if(kill&&!child.killed)child.kill();
    };
    session.fail=fail;
    child.stderr.on('data',b=>process.stderr.write(b));
    const reader=session.reader=createInterface({input:child.stdout});
    reader.on('error',error=>fail(error));
    reader.on('line',line=>{
      if(session.failed)return;
      let response;
      try{
        response=JSON.parse(line);
        if(!response||typeof response.ok!=='boolean'||!session.pending.length)throw Error('unexpected Native response');
      }catch(error){fail(Error('Native helper protocol error: '+error.message+'; no command replay'));return;}
      const next=session.pending.shift();
      clearTimeout(next.timer);
      response.ok?next.resolve(response.result):next.reject(Error(response.error??'Native command failed'));
    });
    // close follows the final stdout bytes; exit alone can arrive before them.
    child.once('error',error=>fail(error));
    child.once('close',(code,signal)=>fail(Error(`Native helper exited (code=${code}, signal=${signal??'none'}); no command replay`),false));
    child.stdin.on('error',error=>fail(Error('Native helper stdin failed: '+error.message+'; no command replay')));
    child.stdout.on('error',error=>fail(error));
    reader.once('close',()=>{if(!session.failed)fail(Error('Native helper stdout closed; no command replay'));});
    return session;
  }
  async call(command,args={}) {
    const line=JSON.stringify({...args,command})+'\n';
    const session=this.start();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>session.fail(Error('NATIVE_TIMEOUT: '+command+' exceeded deadline; outcome unknown; no command replay')),this.timeoutMs);
      session.pending.push({resolve,reject,timer});
      try{session.child.stdin.write(line,error=>{if(error)session.fail(Error('Native helper write failed: '+error.message+'; no command replay'));});}
      catch(error){session.fail(error);}
    });
  }
  close(){this.closed=true;this.session?.fail(Error('Native helper is closed; no command replay'));}
}
