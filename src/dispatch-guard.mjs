import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {battleIdentity} from './identity.mjs';
export class DispatchGuard {
  constructor(dir){this.dir=dir;}
  identity(state,kind='skill'){
    const identity=kind==='sacrifice'?[state.process?.started_at,battleIdentity(state),state.round,state.interaction?.boss_id,state.allies.map(u=>u.id).sort()]:[state.process?.started_at,battleIdentity(state),state.turn_sequence,state.actor_id,state.continuation_index??0];
    return identity;
  }
  status(state,kind='skill'){
    const key=crypto.createHash('sha256').update(JSON.stringify(this.identity(state,kind))).digest('hex');
    try{const claim=JSON.parse(fs.readFileSync(path.join(this.dir,key+'.json'),'utf8'));return {blocked:true,reason:'DUPLICATE_ACTION_PERSISTED',claimed_at:claim.claimed_at,action:{actor_id:claim.action?.actor_id,skill_id:claim.action?.skill_id,target_id:claim.action?.target_id},requires_attention:true};}
    catch(error){if(error.code==='ENOENT')return {blocked:false};throw error;}
  }
  claim(state,token,action,kind='skill'){
    const identity=this.identity(state,kind);
    const key=crypto.createHash('sha256').update(JSON.stringify(identity)).digest('hex');
    fs.mkdirSync(this.dir,{recursive:true});
    try{fs.writeFileSync(path.join(this.dir,key+'.json'),JSON.stringify({claimed_at:new Date().toISOString(),owner_pid:process.pid,identity,kind,action}),{flag:'wx'});}
    catch(error){if(error.code==='EEXIST')throw Error('DUPLICATE_ACTION_PERSISTED: 此操作已被服务派发或保留，跨进程/重启也禁止重放');throw error;}
    return key;
  }
}
