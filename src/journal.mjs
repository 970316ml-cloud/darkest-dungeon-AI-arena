import fs from 'node:fs/promises';
const copy=x=>structuredClone(x);
const actors=s=>[...s?.allies??[],...s?.enemies??[]];
const key=u=>(u.side??(u.class_id?'unit':''))+':'+u.id;
function mini(s){
  if(!s)return null;
  const b=s.raw?.['persist.raid.json']?.battle;
  return {observed_at:s.observed_at,process:s.process?.started_at,round:s.round,turn_sequence:s.turn_sequence,inbattle:s.inbattle,battle_id:s.battle_id??[s.raw?.['persist.raid.json']?.in_area,b?.seed].join(':'),turn_actor_id:s.turn_actor_id??s.actor_id,turn_actor_side:s.turn_actor_side??'ally',turn_order:s.turn_order,units:actors(s).map(u=>({id:u.id,side:u.side??(s.allies?.some(a=>a.id===u.id)?'ally':'enemy'),name:u.name,class_id:u.class_id,hp:u.hp,stress:u.stress,rank:u.rank??u.party_index,selected_skill:u.selected_skill??null,buffs:copy(u.live_buffs??Object.values(u.status?.buff_group??{})),status_effects:copy(u.status_effects),affliction:u.affliction,virtue:u.virtue}))};
}
export function stateEffects(before,after) {
  const changes=[];if(!before||!after)return changes;
  const next=new Map(after.units.map(u=>[key(u),u]));
  for(const u of before.units){const v=next.get(key(u));
    if(!v){changes.push({unit_id:u.id,side:u.side,name:u.name,type:'unit_removed',meaning:'removed from observed roster; death/despawn not distinguished'});continue;}
    const base={unit_id:u.id,side:u.side,name:u.name};
    for(const[field,type]of [['hp','hp_change'],['stress','stress_change'],['rank','movement']])if(typeof u[field]==='number'&&typeof v[field]==='number'&&Math.abs(v[field]-u[field])>0.0001)changes.push({...base,type,before:u[field],after:v[field],delta:v[field]-u[field],source:'state_difference'});
    const a=new Map(u.buffs.map(b=>[b.guid??JSON.stringify([b.id,b.stat_type,b.stat_sub_type]),b])),b=new Map(v.buffs.map(b=>[b.guid??JSON.stringify([b.id,b.stat_type,b.stat_sub_type]),b]));
    for(const[id,buff]of b)if(!a.has(id))changes.push({...base,type:'modifier_added',modifier:buff,source:'state_difference'});
    else if(JSON.stringify(a.get(id))!==JSON.stringify(buff))changes.push({...base,type:'modifier_changed',before:a.get(id),after:buff,source:'state_difference'});
    for(const[id,buff]of a)if(!b.has(id))changes.push({...base,type:'modifier_removed',modifier:buff,source:'state_difference'});
    for(const field of ['stun','dot','horror','affliction']){
      const old=u.status_effects?.[field],value=v.status_effects?.[field];
      if(JSON.stringify(old)!==JSON.stringify(value))changes.push({...base,type:field+'_change',before:old??null,after:value??null,source:value?.source??'state_difference'});
    }
  }
  const old=new Set(before.units.map(key));for(const u of after.units)if(!old.has(key(u)))changes.push({type:'unit_added',unit_id:u.id,side:u.side,name:u.name,source:'state_difference'});
  return changes;
}
export class BattleJournal {
  constructor(logFile){this.logFile=logFile;this.offset=null;this.partial='';this.recent=[];this.seq=0;this.last=null;this.pending=null;this.phase=null;this.lastError=null;this.startedAt=new Date().toISOString();this.resetActors=false;this.gaps=0;this.controlEpoch=0;this.rankObservations=new Map();}
  view(limit=6){return {steps:copy(this.recent.slice(-limit)),capacity:6,started_at:this.startedAt,monitoring_error:this.lastError,gaps:this.gaps,coverage:'observed_since_service_start',pending:Boolean(this.pending),limitations:['hit/critical are null unless explicitly observed; RNG rolls alone are not outcomes','effect deltas do not prove causality; fast or unobserved actions may be incomplete','no historical HP/effect reconstruction before observation began']};}
  intent(a){this.intentValue=copy(a);}
  inputStage(stage){if(this.intentValue)this.intentValue.dispatch_stage=stage;}
  ranksFor(s){
    if(this.phasePid!==s.process?.pid)return null;
    const ranks=new Map();for(const u of s.allies??[]){const r=this.rankObservations.get(u.id);if(r&&r.pid===s.process?.pid&&r.class_id===u.class_id)ranks.set(u.id,r);}
    return ranks.size?ranks:null;
  }
  add(step){this.recent.push({...step,sequence:++this.seq});this.recent=this.recent.slice(-6);}
  line(line) {
    const message=line.replace(/^.*?\[General\]\s*/,''),phase=message.match(/Battle: state change to (\w+), \(from (\w+)\)/);
    const actOut=message.match(/^HeroActOut(Start|Finish)Event\s+(\d+)\s*$/);
    if(actOut&&Number(actOut[2])===this.phasePid){
      this.actOutActive=actOut[1]==='Start';this.controlEpoch++;
      if(this.actOutActive){this.intentValue=null;if(this.pending?.actor?.side==='ally')this.pending.origin='game_hero_act_out';}
      this.add({kind:'hero_act_out',stage:actOut[1].toLowerCase(),origin:'game_hero_act_out',actor:null,requires_replan:true,raw:message,attribution:'game HeroActOut event; affliction/quirk cause not distinguished'});
    }
    if(phase){const pid=Number(line.match(/\.\s*(\d+)\s*$/)?.[1])||null;
      if(pid&&this.phasePid&&pid!==this.phasePid){this.rankObservations.clear();this.actOutActive=false;}
      this.phase=phase[1];this.phasePid=pid;
      if(['bs_turn_do_skill','bs_before_turn_action'].includes(phase[1])||phase[1]==='bs_after_turn'&&phase[2]==='bs_turn_select_targets')this.controlEpoch++;
      if(phase[1]==='bs_none'||phase[2]==='bs_none'){this.rankObservations.clear();this.actOutActive=false;this.controlEpoch++;this.resetActors=true;if(this.pending){this.pending.finish=true;this.pending.battle_ended=phase[1]==='bs_none';} }
      const moving=phase[1]==='bs_after_turn'&&phase[2]==='bs_turn_select_targets'&&this.last?.units.find(u=>u.id===this.last.turn_actor_id&&u.side===this.last.turn_actor_side)?.selected_skill==='move';
      if(phase[1]==='bs_turn_do_skill'||moving) {
        if(this.pending){this.pending.incomplete=true;this.flush(this.last);this.gaps++;}
        const actor=this.last?.units.find(u=>u.id===this.last.turn_actor_id&&u.side===this.last.turn_actor_side);
        this.pending={kind:'action',started_at:line.match(/^\[([^\]]+)\]/)?.[1]??new Date().toISOString(),actor:actor?{id:actor.id,side:actor.side,name:actor.name}:null,skill_id:null,skill_source:null,requested_action:this.intentValue??null,hit:null,critical:null,hit_rolls:[],evidence:[],before:copy(this.last),finish:false,incomplete:!this.last};this.intentValue=null;
        this.pending.origin=actor?.side==='ally'?(this.actOutActive?'game_hero_act_out':this.pending.requested_action?.dispatch_stage==='target_sent'?'mcp_input_pending_confirmation':'unrequested_or_unconfirmed_ally_action'):'game_or_external';
        this.pending.turn_sequence=this.last?.turn_sequence??null;
        if(actor?.selected_skill){this.pending.skill_id=actor.selected_skill;this.pending.skill_source='memory_selected_skill_before_action';}
        if(moving){this.pending.skill_id='move';this.pending.skill_source='memory_selected_move_and_game_phase';}
      }
      if(this.pending&&phase[1]==='bs_turn_start'&&phase[2]==='bs_turn_presentation'){
        this.pending.outcome='returned_to_selection';this.pending.finish=true;
        this.pending.evidence.push({type:'returned_to_selection',raw:message,cause:'unverified'});
      }
      if(phase[1]==='bs_save'&&this.pending)this.pending.finish=true;
    }
    const rank=message.match(/RERANK-POS guid=(\d+)\s+\(([^)]+)\).*pos=(\d+)/);
    if(rank&&this.phasePid){
      const previous=this.rankObservations.get(rank[1]),value={id:rank[1],class_id:rank[2],rank:Number(rank[3]),pid:this.phasePid};
      if(previous&&previous.rank!==value.rank)this.controlEpoch++;
      this.rankObservations.set(rank[1],value);
    }
    if(!this.pending)return;
    let m;
    if((m=message.match(/Chance to hit:\s*([\d.eE+-]+)/)))this.pending.hit_rolls.push({chance:Number(m[1]),roll:null});
    if((m=message.match(/Roll to hit:\s*([\d.eE+-]+)/))){const roll=this.pending.hit_rolls.findLast(x=>x.roll===null);if(roll)roll.roll=Number(m[1]);}
    if((m=message.match(/^'(.+)' landed a crit/))){this.pending.critical=true;this.pending.hit=true;this.pending.evidence.push({type:'critical',actor_name:m[1],raw:message});}
    if(/\b(missed|dodged)\b/i.test(message)){this.pending.evidence.push({type:'miss_or_dodge',raw:message});}
    if(/death start|death finish/.test(message))this.pending.evidence.push({type:'death',raw:message});
    if((m=message.match(/RERANK-POS guid=(\d+).*pos=(\d+)/)))this.pending.evidence.push({type:'rank',unit_id:m[1],rank:Number(m[2]),raw:message});
  }
  flush(after) {
    const p=this.pending;if(!p)return;
    const result={...p,ended_at:after?.observed_at??new Date().toISOString(),effects:stateEffects(p.before,after),incomplete:Boolean(p.incomplete)};
    delete result.before;delete result.finish;
    if(result.evidence.length>64)result.evidence=result.evidence.slice(-64);
    this.add(result);this.pending=null;
  }
  observe(state){
    const s=mini(state);if(!s)return;
    if(this.pending){
      const actor=s.units.find(u=>u.id===this.pending.actor?.id&&u.side===this.pending.actor?.side);
      if(!this.pending.skill_id&&actor?.selected_skill){this.pending.skill_id=actor.selected_skill;this.pending.skill_source='memory_selected_skill_during_action';}
      if(this.pending.finish)this.flush(s);
    }else if(this.last&&this.last.process===s.process&&this.last.battle_id===s.battle_id){
      const effects=stateEffects(this.last,s);
      if(effects.length)this.add({kind:'state_change',origin:'unrequested_state_change',requires_replan:effects.some(e=>['movement','unit_removed','unit_added'].includes(e.type)),actor:null,skill_id:null,hit:null,critical:null,ended_at:s.observed_at,effects,attribution:'between observed skills; may include DOT ticks, supplies, affliction or external/manual actions; cause is not proven',incomplete:true});
    }
    this.last=s;this.lastError=null;
  }
  observeBattleEnd(state){
    // A post-raid roster is not a battle snapshot: never diff it against combat units.
    if(state.inbattle!==false||!state.process?.started_at||state.process.started_at!==this.last?.process)return;
    if(this.pending?.battle_ended&&this.pending.finish){
      this.pending.evidence.push({type:'battle_ended',source:'game_phase_and_same_process_snapshot'});
      this.flush(null);
    }
  }
  async pollLog(){
    if(!this.logFile)return;
    const stat=await fs.stat(this.logFile);
    if(this.offset===null){
      // Recover only the current phase, never historical action effects. PID is
      // checked against the live process before enabling special interactions.
      const h=await fs.open(this.logFile,'r');
      try{const tail=Buffer.alloc(Math.min(stat.size,262144));const r=await h.read(tail,0,tail.length,stat.size-tail.length);
        const lines=tail.subarray(0,r.bytesRead).toString('utf8').split('\n');
        for(let i=lines.length-1;i>=0;i--){const m=lines[i].match(/Battle: state change to (\w+), \(from \w+\).*\.\s*(\d+)\s*$/);if(m){this.phase=m[1];this.phasePid=Number(m[2]);break;}}
        for(let i=lines.length-1;i>=0;i--){const m=lines[i].match(/HeroActOut(Start|Finish)Event\s+(\d+)\s*$/);if(m&&Number(m[2])===this.phasePid){this.actOutActive=m[1]==='Start';break;}}
      }finally{await h.close();}
      this.offset=stat.size;return;
    }
    if(stat.size<this.offset){this.offset=0;this.partial='';this.gaps++;this.resetActors=true;this.rankObservations.clear();this.actOutActive=false;this.controlEpoch++;}
    if(stat.size===this.offset)return;
    if(stat.size-this.offset>8*1024*1024){this.offset=stat.size;this.partial='';this.gaps++;this.rankObservations.clear();this.actOutActive=false;this.controlEpoch++;this.phase=null;this.phasePid=null;return;}
    const handle=await fs.open(this.logFile,'r');let bytes;
    try{bytes=Buffer.alloc(stat.size-this.offset);const read=await handle.read(bytes,0,bytes.length,this.offset);bytes=bytes.subarray(0,read.bytesRead);this.offset+=read.bytesRead;}finally{await handle.close();}
    // Buffer incomplete UTF-8 sequences as bytes, not decoded partial strings.
    const buffer=Buffer.concat([Buffer.isBuffer(this.partial)?this.partial:Buffer.from(this.partial),bytes]);let start=0;
    for(let i=0;i<buffer.length;i++)if(buffer[i]===10){this.line(buffer.toString('utf8',start,i).replace(/\r$/,''));start=i+1;}
    this.partial=buffer.subarray(start);
  }
}
