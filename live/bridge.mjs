// Local HTTP bridge over the same Engine/tool layer used by src/server.mjs.
// One long-lived process keeps the native address cache, journal and usage ledger alive.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Engine,loadConfig} from '../src/engine.mjs';
import {SessionUsage} from '../src/usage.mjs';
import {callTool} from '../src/tools.mjs';

const dir=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(dir,'..');
const config=loadConfig(path.join(root,'config.json'));
const engine=new Engine(config);
engine.startMonitoring();

const outDir=path.join(root,'state','live');
fs.mkdirSync(outDir,{recursive:true});

const r1=x=>typeof x==='number'?Math.round(x*10)/10:x;
const r2=x=>typeof x==='number'?Math.round(x*100)/100:x;

function buffLine(b){
  const name=b.stat_name??b.id??'?';
  const amt=typeof b.amount==='number'?r2(b.amount):b.amount;
  const dur=b.duration===undefined?null:b.duration;
  const flags=[];
  if(b.active===false)flags.push('inactive');
  if(b.rule!==0&&b.rule!==undefined)flags.push('rule'+b.rule);
  return `${name}:${amt}${dur!==null&&dur!==undefined?('@'+dur):''}${flags.length?('('+flags.join(',')+')'):''}`;
}
function unitDigest(u,side){
  const st=u.status_effects??{};
  const mods=(st.modifiers?.entries??[]).filter(b=>b.amount!==0||b.stat_type===11||b.stat_name==='guarded'||b.stat_name==='stealth'||b.stat_name==='riposte');
  const dots=(st.dot?.entries??[]).filter(d=>d.active!==false);
  const d={
    id:String(u.id),
    name:u.name,
    class_id:u.class_id,
    rank:u.rank,
    hp:r1(u.hp),
    max_hp:r1(u.effective_stats?.max_hp),
    stress:u.stress===undefined?undefined:r1(u.stress),
    actions_remaining:u.actions_remaining,
    live_mode:u.live_mode,
    selected_skill:u.selected_skill??null,
    stun:st.stun?.value??null,
    virtue:st.affliction?.virtue??u.virtue??null,
    affliction:st.affliction?.id??u.affliction??null,
    buffs:mods.map(buffLine),
    dots:dots.map(dt=>`${dt.kind}:${r2(dt.amount_per_tick)}/${dt.remaining_duration??'?'}`),
  };
  if(side==='enemy'){
    d.size=u.size??1;
    const res=u.resistances??u.base_resistances;
    if(res)d.resist=Object.fromEntries(Object.entries(res).map(([k,v])=>[k,v&&typeof v==='object'?(v.value??v.base):v]));
  }
  if(side==='ally'&&Array.isArray(u.skills)){
    d.skills=u.skills.map(k=>{
      const reasons=(k.rejection_reasons??[]).map(x=>x.code);
      const targets=(k.valid_target_ids??[]).map(String);
      return `${k.id}${k.name?('('+k.name+')'):''} usable=${k.usable===true}${k.requires_target===false?' self':''}${targets.length?(' ->'+targets.join(',')):''}${reasons.length?(' X:'+[...new Set(reasons)].join(',')):''}`;
    });
    const mv=u.move;
    if(mv)d.move=`from=${mv.from_rank} valid=${(mv.valid_to_ranks??[]).join(',')||'-'}${(mv.rejection_reasons??[]).length?(' X:'+mv.rejection_reasons.map(x=>x.code).join(',')):''}`;
    if(u.trinkets)d.trinkets=u.trinkets;
  }
  return d;
}
function stateDigest(s){
  if(!s||typeof s!=='object')return s;
  const out={
    pid:s.process?.pid,
    observed_at:s.observed_at,
    round:s.round,
    inbattle:s.inbattle,
    can_act:s.can_act,
    actor_id:s.actor_id===undefined?null:String(s.actor_id),
    turn_sequence:s.turn_sequence,
    turn_cursor:s.turn_cursor,
    turn_token:s.turn_token,
    interaction:s.interaction?{
      type:s.interaction.type,
      can_select:s.interaction.can_select,
      choice_token:s.interaction.choice_token,
      candidates:(s.interaction.candidates??[]).map(c=>({hero_id:String(c.hero_id),name:c.name,hp:r1(c.hp)})),
    }:null,
    allies:(s.allies??[]).map(u=>unitDigest(u,'ally')),
    enemies:(s.enemies??[]).map(u=>unitDigest(u,'enemy')),
    inventory:(s.inventory??[]).map(i=>`${i.slot}:${i.id}(${i.name}) x${i.amount} usable=${i.usable===true}${(i.valid_target_ids??[]).length?(' ->'+i.valid_target_ids.map(String).join(',')):''}${i.description?(' ::'+String(i.description).slice(0,160)):''}`),
    diagnostics:s.diagnostics,
    alerts:s.alerts,
  };
  if(s.combat_log?.steps)out.log=s.combat_log.steps.slice(-4).map(stepDigest);
  return out;
}
function stepDigest(st){
  const parts=[st.kind??'?'];
  if(st.actor)parts.push(st.actor.name+'#'+st.actor.id);
  if(st.skill_id)parts.push('skill='+st.skill_id);
  if(st.hit!==null&&st.hit!==undefined)parts.push('hit='+st.hit);
  if(st.critical===true)parts.push('CRIT');
  if(st.outcome)parts.push('outcome='+st.outcome);
  const fx=(st.effects??[]).map(e=>{
    if(e.type==='hp_change')return `${e.name}:${e.before}->${e.after}`;
    if(e.type==='stress_change')return `stress ${e.name}:${e.before}->${e.after}`;
    if(e.type==='unit_removed')return `removed ${e.name}`;
    if(e.type==='unit_added')return `added ${e.name}`;
    if(e.type==='movement')return `move ${e.name}:${e.before}->${e.after}`;
    if(e.type==='modifier_added')return `+${e.name}:${buffLine(e.modifier??{})}`;
    if(e.type==='modifier_removed')return `-${e.name}:${buffLine(e.modifier??{})}`;
    if(e.type==='modifier_changed')return `~${e.name}:${buffLine(e.after??{})}`;
    if(e.type==='stun_change')return `stun ${e.name}:${e.after?.value}`;
    if(e.type==='dot_change'||e.type==='horror_change')return `${e.type.slice(0,3)} ${e.name}`;
    return e.type;
  });
  if(fx.length)parts.push('['+fx.join(' | ')+']');
  return parts.join(' ');
}
function digestResult(name,r){
  if(!r||typeof r!=='object')return r;
  if(Array.isArray(r.allies)&&Array.isArray(r.enemies))return stateDigest(r);
  const d={...r};
  if(d.state)d.state=stateDigest(d.state);
  if(d.sacrificed_hero)d.sacrificed_hero={hero_id:String(d.sacrificed_hero.hero_id),name:d.sacrificed_hero.name};
  for(const k of ['state','sacrificed_hero','chosen_hero'])if(d[k]&&k!=='state')d[k]=d[k]?.name?{hero_id:String(d[k].hero_id),name:d[k].name}:d[k];
  if(d.steps)d.steps=d.steps.map(stepDigest);
  return d;
}

let chain=Promise.resolve();
let counter=0;
const server=http.createServer((req,res)=>{
  const reply=(code,obj)=>{res.writeHead(code,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj));};
  if(req.method==='GET'){return reply(200,{ok:true,monitoring:engine.monitoring,pid:config.pid??null});}
  let body='';
  req.setEncoding('utf8');
  req.on('data',c=>{body+=c;});
  req.on('end',()=>{
    chain=chain.then(async()=>{
      let payload;
      try{payload=JSON.parse(body||'{}');}catch(e){return reply(400,{ok:false,error:'BAD_JSON: '+e.message});}
      const name=payload.name;
      const args=payload.arguments??{};
      const mode=payload.mode??'digest';
      try{
        if(name==='dd_unstick'){
          // Recovery only: forget dispatched-but-never-executed tokens so the pending turn can be re-issued.
          const before=engine.consumed.size;engine.consumed.clear();
          const s=await engine.snapshot('memory');
          const out={ok:true,seq:++counter,tool:name,cleared:before,result:{can_act:s.can_act,actor_id:s.actor_id===undefined?null:String(s.actor_id),turn_token:s.turn_token,round:s.round}};
          return reply(200,out);
        }
        if(name==='dd_usage_seed'){
          const s=await engine.snapshot('memory');
          if(!engine.usage)engine.usage=new SessionUsage();
          engine.usage.anchor=engine.usage.key(s);
          engine.usage.battle=new Map(Object.entries(args.battle??{}).map(([k,v])=>[k,Number(v)]));
          engine.usage.turn=new Map();
          return reply(200,{ok:true,seq:++counter,tool:name,result:{anchor:engine.usage.anchor,battle:[...engine.usage.battle]}});
        }
        const r=await callTool(engine,name,args);
        counter++;
        const file=path.join(outDir,`${String(counter).padStart(4,'0')}-${name}.json`);
        fs.writeFileSync(file,JSON.stringify(r,null,1));
        const out={ok:true,seq:counter,file,bytes:Buffer.byteLength(JSON.stringify(r)),tool:name};
        if(mode!=='raw')out.result=digestResult(name,r);
        return reply(200,out);
      }catch(e){
        return reply(200,{ok:false,tool:name,error:e.message});
      }
    }).catch(e=>{try{reply(500,{ok:false,error:'BRIDGE: '+e.message});}catch{}});
  });
});
const port=Number(process.env.DD_BRIDGE_PORT??47811);
server.listen(port,'127.0.0.1',()=>console.log('dd-bridge listening on 127.0.0.1:'+port));
process.on('SIGINT',()=>{engine.close();process.exit(0);});
process.on('SIGTERM',()=>{engine.close();process.exit(0);});
