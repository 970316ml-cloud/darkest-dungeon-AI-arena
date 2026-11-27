import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {Engine,loadConfig} from './engine.mjs';
import {chooseBossAction,recordBossAction,FORMATION} from './boss-policy.mjs';
import {SessionUsage} from './usage.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dir=path.join(root,'state');fs.mkdirSync(dir,{recursive:true});
const runId=new Date().toISOString().replace(/[:.]/g,'-');
const logFile=path.join(dir,'boss-'+runId+'.jsonl'),statusFile=path.join(dir,'boss-status.json'),stopFile=path.join(dir,'boss-stop');
const e=new Engine(loadConfig(process.env.DD_MCP_CONFIG??path.join(root,'config.json'))),memo={};
const checkpoint=path.join(dir,'boss-checkpoint.json');
const saveCheckpoint=pending=>fs.writeFileSync(checkpoint,JSON.stringify({memo,actions,usage:e.usage.dump(),consumed:[...e.consumed],inventoryCorrections:[...e.inventoryCorrections],continuationEpoch:[...e.continuationEpoch??[]],pending},null,2));
let stop=false,actions=0;
process.on('SIGINT',()=>{stop=true});process.on('SIGTERM',()=>{stop=true});
const report=data=>{const line={at:new Date().toISOString(),...data};fs.appendFileSync(logFile,JSON.stringify(line)+'\n');fs.writeFileSync(statusFile,JSON.stringify({run_id:runId,log_file:logFile,actions,memo,...line},null,2));console.log(JSON.stringify(line));};
const brief=s=>({round:s.round,actor:s.actor_id,phase:e.journal.phase,diagnostics:s.diagnostics,interaction:s.interaction,units:s.allies.map(u=>({id:u.id,class:u.class_id,rank:u.rank,hp:u.hp,max_hp:u.effective_stats?.max_hp,stress:u.stress,mode:u.live_mode})),enemies:s.enemies.map(u=>({id:u.id,class:u.class_id,hp:u.hp})),dust:s.inventory.filter(i=>i.id==='spice').map(i=>({slot:i.slot,amount:i.amount}))});
try{
  if(fs.existsSync(stopFile))throw Error('STOP_FILE_PRESENT: remove state/boss-stop before starting a new run');
  let s=await e.snapshot('memory');
  if(!s.inbattle||s.allies.some(u=>!FORMATION.includes(u.class_id)))throw Error('TEAM_MISMATCH');
  if(process.argv.includes('--resume')){
    const data=JSON.parse(fs.readFileSync(checkpoint,'utf8'));if(data.pending)throw Error('UNRESOLVED_PREVIOUS_ACTION: inspect game and reconcile checkpoint before resuming');
    e.usage=new SessionUsage();e.usage.restore(data.usage,s);e.consumed=new Set(data.consumed);e.inventoryCorrections=new Map(data.inventoryCorrections??[]);e.continuationEpoch=new Map(data.continuationEpoch);Object.assign(memo,data.memo);actions=data.actions;
  }else{if(s.allies.length!==4||FORMATION.some(c=>!s.allies.some(u=>u.class_id===c)))throw Error('TEAM_MISMATCH');e.beginEncounterTracking(s);}
  saveCheckpoint(null);report({event:'started',state:brief(s),policy:'user boss strategy; sacrifices jester then vestal'});
  e.startMonitoring();const deadline=Date.now()+90*60*1000;let lastDecision=Date.now();
  while(!stop&&actions<600&&Date.now()<deadline&&!fs.existsSync(stopFile)){
    s=await e.snapshot('memory');
    if(!s.inbattle){report({event:'battle_ended',state:brief(s)});break;}
    if(!s.can_act&&!s.interaction){if(Date.now()-lastDecision>120000){report({event:'stopped',reason:'No actionable input observed for 120 seconds',state:brief(s),monitoring_error:e.journal.lastError});break;}await sleep(300);continue;}
    const plan=chooseBossAction(s,memo);
    if(plan.kind==='wait'){await sleep(300);continue;}
    if(plan.kind==='stop'){report({event:'stopped',...plan,state:brief(s)});break;}
    report({event:'decision',plan,state:brief(s)});
    lastDecision=Date.now();
    saveCheckpoint({plan,turn_token:s.turn_token,actor_id:s.actor_id,turn_sequence:s.turn_sequence});
    const args={turn_token:s.turn_token,actor_id:s.actor_id,...plan};delete args.kind;
    const result=plan.kind==='sacrifice'?await e.chooseSacrifice(args):plan.kind==='move'?await e.move(args):await e.act(args);
    actions++;recordBossAction(memo,plan,result);
    saveCheckpoint(result.status==='confirmed'||result.dispatched===false?null:{plan,result_status:result.status,reason:result.reason,turn_token:s.turn_token});
    report({event:'result',plan,status:result.status,reason:result.reason,evidence:result.evidence,continues_turn:result.continues_turn,sacrificed_hero:result.sacrificed_hero,state:result.state?brief(result.state):undefined});
    if(result.status!=='confirmed'){report({event:'stopped',reason:'Action not confirmed; no automatic retry',dispatched:result.dispatched});break;}
    await sleep(350);
  }
  if(stop||fs.existsSync(stopFile))report({event:'stopped',reason:'Stop requested'});
  if(actions>=600||Date.now()>=deadline)report({event:'stopped',reason:'Run bound reached'});
}catch(error){report({event:'error',error:error.message});process.exitCode=1;}finally{e.close();}
