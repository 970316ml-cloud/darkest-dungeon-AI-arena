import {BUFF_STRIDE,decodeBuffVector} from './live-buffs.mjs';
import {resolveBattleOwner} from './battle-owner.mjs';
// Exact executable layout, not universal offsets. New control fields were
// derived offline from this build; see research/MEMORY-CONTROL.md.
import crypto from 'node:crypto';
import {saveSnapshot} from './saves.mjs';
import {enemyResistances,skillTargets} from './rules.mjs';
import {setTimeout as sleep} from 'node:timers/promises';
import {hash} from './dson.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {CONTROL_OFFSETS,traitIndex,decodeLiveControl} from './live-control.mjs';
export const EXE_HASH='f9d914ca1d7d9ad3ff4f151a46e4853e532ce1f5f109f700b0c1381a3f7e0d12';
const statNames=['damage_low','damage_high','defense_rating','protection_rating','speed_rating','attack_rating','crit_chance','max_hp'];
const addr=n=>'0x'+n.toString(16);
const digest=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
export const actorCacheKey=(process,units)=>process.started_at+':'+units.map(u=>u.side+':'+u.id).sort().join(',');
export function reuseRemainingActors(cache,process,units){
  if(!cache?.key.startsWith(process.started_at+':'))return null;
  const remaining=units.map(u=>cache.units.find(r=>r.side===u.side&&r.id===u.id&&r.name===u.name));
  return remaining.every(Boolean)?{key:actorCacheKey(process,units),units:remaining}:null;
}
export function initiative(battle) {
  const float=i=>{const b=Buffer.alloc(4);b.writeInt32LE(i);return b.readFloatLE();};
  return [...Object.values(battle?.initiative?.heroes??{}).map(x=>({...x,side:'ally',id:String(x.roster_guid)})),
    ...Object.values(battle?.initiative?.monsters??{}).map(x=>({...x,side:'enemy',id:String(x.battle_guid)}))]
    .map(x=>({...x,roll:float(x.initiative)})).sort((a,b)=>b.roll-a.roll);
}
export function statValue(a,m,lo,hi) {
  const sum=b=>{let n=0;for(let i=0;i<b.length;i+=4)n+=b.readFloatLE(i);return n;};
  return Math.min(hi,Math.max(lo,sum(a)*(1+sum(m))));
}
export class Win64 {
  constructor(engine){this.engine=engine;this.cache=null;}
  async read(bindings){return this.engine.native.call('read',{...this.engine.args(),expected_sha256:EXE_HASH,pointer_size:8,bindings});}
  saveHint(process){
    const file=this.engine.config.actor_cache_file;if(!file||!this.cache)return;
    try{fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=file+'.'+globalThis.process.pid+'.tmp';fs.writeFileSync(tmp,JSON.stringify({started_at:process.started_at,module_base:process.module_base,cache:this.cache}));fs.renameSync(tmp,file);}catch{}
  }
  async restoreHint(state,process){
    const file=this.engine.config.actor_cache_file;if(!file)return false;
    try{
      const hint=JSON.parse(fs.readFileSync(file,'utf8'));
      if(hint.started_at!==process.started_at||hint.module_base!==process.module_base)return false;
      const units=[...state.allies.map(u=>({...u,side:'ally'})),...state.enemies.map(u=>({...u,side:'enemy'}))];
      const candidate=reuseRemainingActors(hint.cache,process,units);if(!candidate)return false;
      const data=await this.read(candidate.units.map((u,i)=>({path:String(i),address:u.base,type:'bytes',length:0x1400})));
      const progress=[];
      for(const[i,u]of candidate.units.entries()){
        const b=Buffer.from(data.values[i],'hex'),vtable=BigInt(process.module_base)+(u.side==='ally'?0xe8a288n:0xea9480n);
        if(b.readBigUInt64LE(8)!==vtable||String(b.readInt32LE(u.side==='ally'?0:0x1328))!==u.id||b.subarray(16,80).toString('utf8').split('\0')[0]!==u.name||b.toString('utf8',0x498,0x4a2)!=='damage_low')return false;
        progress.push(b.readFloatLE(0xb0));
      }
      // Old heap copies can retain identical IDs. Require rendered progress,
      // just as the full locator does when disambiguating stale actors.
      await sleep(300);
      const sample=await this.read(candidate.units.map((u,i)=>({path:String(i),address:addr(BigInt(u.base)+0xb0n),type:'f32'})));
      if(candidate.units.some((u,i)=>!Number.isFinite(progress[i])||!Number.isFinite(sample.values[i])||progress[i]===Math.fround(sample.values[i])))return false;
      this.cache=candidate;this.hintHit=true;return true;
    }catch{return false;}
  }
  async locate(state,process) {
    const locateStarted=Date.now();
    const module=BigInt(process.module_base);
    const units=[...state.allies.map(u=>({...u,side:'ally'})),...state.enemies.map(u=>({...u,side:'enemy'}))];
    const result=[];
    for(const [side,rva]of [['ally',0xe8a288n],['enemy',0xea9480n]]) {
      if(!units.some(u=>u.side===side))continue;
      const needle=Buffer.alloc(8);needle.writeBigUInt64LE(module+rva);
      const scan=await this.engine.native.call('scan',{...this.engine.args(),expected_sha256:EXE_HASH,type:'hex',value:needle.toString('hex'),limit:10000});
      if(scan.truncated)throw Error('ACTOR_SCAN_TRUNCATED');
      const candidates=scan.hits.filter(x=>BigInt(x)%8n===0n).map(x=>BigInt(x)-8n);
      if(!candidates.length)throw Error('ACTOR_LAYOUT_NOT_FOUND');
      const read=await this.read(candidates.map((base,i)=>({path:String(i),address:addr(base),type:'bytes',length:0x1400})));
      for(let i=0;i<candidates.length;i++) {
        const b=Buffer.from(read.values[i],'hex');
        const id=String(b.readInt32LE(side==='ally'?0:0x1328)),name=b.subarray(16,80).toString('utf8').split('\0')[0];
        const unit=units.find(u=>u.side===side&&u.id===id&&u.name===name);
        if(unit&&b.toString('utf8',0x498,0x4a2)==='damage_low')result.push({id,side,name,base:addr(candidates[i]),progress:b.readFloatLE(0xb0)});
      }
    }
    // Reloads retain byte-identical stale objects in committed heap pages.
    // On this build only the rendered actors advance the 0xb0 animation phase.
    // Require a unique moving candidate; a paused/ambiguous scene fails closed.
    if(units.some(u=>result.filter(x=>x.side===u.side&&x.id===u.id).length>1)) {
      await sleep(300);
      const sample=await this.read(result.map((x,i)=>({path:String(i),address:addr(BigInt(x.base)+0xb0n),type:'f32'})));
      result.forEach((x,i)=>x.rendered=Number.isFinite(x.progress)&&Number.isFinite(sample.values[i])&&x.progress!==Math.fround(sample.values[i]));
    }
    const chosen=[];
    for(const u of units){let matches=result.filter(x=>x.side===u.side&&x.id===u.id);
      if(matches.length>1)matches=matches.filter(x=>x.rendered);
      if(matches.length!==1)throw Error('ACTOR_ID_AMBIGUOUS_OR_MISSING: '+u.id+' ('+matches.length+' candidates)');chosen.push(matches[0]);
    }
    this.locateCount=(this.locateCount??0)+1;this.lastLocateMs=Date.now()-locateStarted;
    this.cache={key:actorCacheKey(process,units),units:chosen};
    this.saveHint(process);
  }
  async snapshot() {
    const timings={};let mark=Date.now();const stamp=name=>{timings[name]=Date.now()-mark;mark=Date.now();};
    const e=this.engine,s=await saveSnapshot(e.config.save_dir,e.catalog);
    stamp('save_read_ms');
    const p=await e.native.call('info',{...e.args(),expected_sha256:EXE_HASH});
    stamp('process_info_ms');
    if(p.sha256!==EXE_HASH)throw Error('EXE_HASH_MISMATCH: built-in layout only supports measured win64 build');
    if(this.enumProcess!==p.started_at){
      const table=await this.read([{path:'buff_types',module:'Darkest.exe',rva:'0x2ab84d0',type:'bytes',length:88*64}]);
      const bytes=Buffer.from(table.values.buff_types,'hex');
      this.buffTypes=Array.from({length:64},(_,i)=>bytes.subarray(i*88,i*88+64).toString('utf8').split('\0')[0]);
      if(this.buffTypes[2]!=='combat_stat_add'||this.buffTypes[4]!=='hp_dot_poison'||this.buffTypes[34]!=='stress_dot')throw Error('BUFF_ENUM_LAYOUT_MISMATCH');
      this.enumProcess=p.started_at;
    }
    if(!s.inbattle){s.process=p;this.lastTimings=timings;return s;}
    const units=[...s.allies.map(u=>({...u,side:'ally'})),...s.enemies.map(u=>({...u,side:'enemy'}))];
    const key=actorCacheKey(p,units);
    if(this.cache?.key!==key){this.cache=reuseRemainingActors(this.cache,p,units);if(!this.cache&&!await this.restoreHint(s,p))await this.locate(s,p);}
    stamp('locate_ms');
    const rootBinding={path:'owner.root',address:addr(BigInt(p.module_base)+0x118e2c8n),type:'bytes',length:8};
    const rootSample=await this.read([rootBinding]);
    const root=Buffer.from(rootSample.values['owner.root'],'hex').readBigUInt64LE();
    if(root<0x10000n)throw Error('BATTLE_ROOT_UNAVAILABLE');
    const ownerBindings=[rootBinding,{path:'owner.selected',address:addr(root+0x438n),type:'bytes',length:8},{path:'owner.actor',address:addr(root+0x4968n),type:'bytes',length:8},{path:'owner.phase',address:addr(root+0x4b20n),type:'u32'}];
    const ownerSample=await this.read(ownerBindings);
    if(ownerSample.values['owner.root']!==rootSample.values['owner.root'])throw Error('MEMORY_BUSY: battle root changed');
    const headers=await this.read(this.cache.units.map((u,i)=>({path:String(i),address:u.base,type:'bytes',length:0x1400})));
    stamp('actor_headers_ms');
    const terms=[];const decoded=[];
    for(let i=0;i<this.cache.units.length;i++) {
      const ref=this.cache.units[i],b=Buffer.from(headers.values[i],'hex');
      if(b.readBigUInt64LE(8)!==BigInt(p.module_base)+(ref.side==='ally'?0xe8a288n:0xea9480n))throw Error('ACTOR_ID_CHANGED');
      const id=String(b.readInt32LE(ref.side==='ally'?0:0x1328));
      if(id!==ref.id||b.subarray(16,80).toString('utf8').split('\0')[0]!==ref.name){this.cache=null;throw Error('ACTOR_ID_CHANGED');}
      const u=units.find(u=>u.side===ref.side&&u.id===ref.id);
      u.memory_address=ref.base;u.hp=b.readFloatLE(0x88);u.input_ready=b[0x9d]===1;
      if(ref.side==='ally'){
        this.traitIndex??=traitIndex(e.catalog.roots);
        Object.assign(u,decodeLiveControl(b,this.traitIndex));
        u.saved_affliction=u.affliction;u.saved_virtue=u.virtue;
        u.affliction=u.live_affliction.id;u.virtue=u.live_affliction.virtue;
        const modeHash=b.readInt32LE(0xb44),mirror=b.readInt32LE(0x1250);
        const modes=e.catalog.records(u.class_id).filter(r=>r.kind==='mode').map(r=>r.fields.id?.[0]);
        u.live_mode=modes.find(name=>hash(name)===modeHash&&modeHash===mirror)??null;
        u.mode_observation={primary_hash:modeHash,mirror_hash:mirror,source:'memory paired mode fields'};
      }
      u.buff_group_next_guid=b.readInt32LE(0x480);
      const buffsBegin=b.readBigUInt64LE(0x468),buffsEnd=b.readBigUInt64LE(0x470),buffLength=Number(buffsEnd-buffsBegin);
      if(buffLength<0||buffLength>1048576||buffLength%BUFF_STRIDE!==0)throw Error('BUFF_VECTOR_LAYOUT_MISMATCH');
      if(buffLength)terms.push({path:i+'.buffs',address:addr(buffsBegin),type:'bytes',length:buffLength});
      u.live_buffs=[];
      const skillPointer=b.readBigUInt64LE(0x8e8);
      if(skillPointer>=0x10000n)terms.push({path:i+'.skill',address:addr(skillPointer+8n),type:'utf8',length:64});
      if(ref.side==='ally')u.stress=b.readFloatLE(0x1304);
      u.effective_stats={};
      for(let j=0;j<statNames.length;j++) {
        const off=0x498+j*104;
        if(b.toString('utf8',off,off+statNames[j].length)!==statNames[j])throw Error('STAT_LAYOUT_MISMATCH');
        for(const[k,v]of [['add',48],['mul',72]]) {
          const a=b.readBigUInt64LE(off+v),z=b.readBigUInt64LE(off+v+8);
          if(z-a!==36n)throw Error('STAT_VECTOR_LAYOUT_MISMATCH');
          terms.push({path:i+'.'+j+'.'+k,address:addr(a),type:'bytes',length:36});
        }
      }
      decoded.push({u,b});
    }
    const data=await this.read(terms);
    stamp('contributions_ms');
    for(let i=0;i<decoded.length;i++) {
      const selected=data.values[i+'.skill'];decoded[i].u.selected_skill=typeof selected==='string'&&/^[A-Za-z0-9_-]{1,63}$/.test(selected)?selected:null;
      const {u}=decoded[i],hex=data.values[i+'.buffs'];if(!hex)continue;
      const bytes=Buffer.from(hex,'hex');
      u.live_buffs=decodeBuffVector(bytes,this.buffTypes);
      u.buff_revision=digest(u.live_buffs);
    }
    for(let i=0;i<decoded.length;i++)for(let j=0;j<statNames.length;j++) {
      const {u,b}=decoded[i],off=0x498+j*104;
      u.effective_stats[statNames[j]]=statValue(Buffer.from(data.values[i+'.'+j+'.add'],'hex'),Buffer.from(data.values[i+'.'+j+'.mul'],'hex'),b.readFloatLE(off+96),b.readFloatLE(off+100));
    }
    // Resistances are serialized buffs plus base definitions until their live
    // sub-stat map has been calibrated. Never relabel base values as effective.
    const verifyBindings=this.cache.units.map((u,i)=>({path:String(i),address:addr(BigInt(u.base)+0x9dn),type:'bool'}));
    for(const[i,ref]of this.cache.units.entries())if(ref.side==='ally'){
      verifyBindings.push({path:i+'.rank',address:addr(BigInt(ref.base)+BigInt(CONTROL_OFFSETS.rank)),type:'bytes',length:4});
      verifyBindings.push({path:i+'.traits',address:addr(BigInt(ref.base)+BigInt(CONTROL_OFFSETS.traits)),type:'bytes',length:12});
    }
    const check=await this.read([...verifyBindings,...ownerBindings]);
    if(ownerBindings.some(b=>check.values[b.path]!==ownerSample.values[b.path]))throw Error('MEMORY_BUSY: battle owner or phase changed');
    stamp('verify_owner_ms');this.lastTimings=timings;
    if(this.cache.units.some((_,i)=>check.values[i]!==decoded[i].u.input_ready))throw Error('MEMORY_BUSY: input owner changed');
    for(const[i,{u,b}]of decoded.entries())if(u.side==='ally'){
      if(check.values[i+'.rank']!==b.subarray(CONTROL_OFFSETS.rank,CONTROL_OFFSETS.rank+4).toString('hex')||check.values[i+'.traits']!==b.subarray(CONTROL_OFFSETS.traits,CONTROL_OFFSETS.traits+12).toString('hex'))throw Error('MEMORY_BUSY: formation or overstress state changed');
    }
    s.allies=units.filter(u=>u.side==='ally');s.enemies=units.filter(u=>u.side==='enemy');
    const battle=s.raw['persist.raid.json'].battle;
    const queue=initiative(battle),savedCursor=battle.currentturn+(battle.before_turn_save?0:1);
    const observation={selected_hero:addr(Buffer.from(check.values['owner.selected'],'hex').readBigUInt64LE()),battle_actor:addr(Buffer.from(check.values['owner.actor'],'hex').readBigUInt64LE()),phase:check.values['owner.phase']};
    const owner=resolveBattleOwner(units,observation,queue,savedCursor);
    const cursor=owner.ready?owner.cursor:-1;
    const effectiveCursor=owner.cursor>=0?owner.cursor:savedCursor;
    s.battle_owner=owner;s.turn_order=queue;s.turn_cursor=cursor;
    s.actor_id=owner.side==='ally'?owner.actor_id:null;
    s.turn_actor_id=owner.actor_id;s.turn_actor_side=owner.side;
    s.player_input=owner.ready;s.can_act=owner.ready;
    for(const u of units)u.actions_remaining=effectiveCursor>=0&&effectiveCursor<queue.length?queue.slice(effectiveCursor).filter(x=>x.side===u.side&&x.id===u.id).length:null;
    for(const [i,u]of s.allies.entries()){
      u.saved_rank=i+1;u.rank=u.live_rank.valid?u.live_rank.rank:null;
      u.rank_source=u.live_rank.valid?'memory':'memory_unverified';
    }
    let enemyRank=1;for(const u of s.enemies){u.rank=enemyRank;u.size=Number(e.catalog.records(u.class_id,'monster').find(r=>r.kind==='display')?.fields.size?.[0]??1);enemyRank+=u.size;}
    s.turn_sequence=[s.battle_id,battle.round,cursor].join(':');
    s.turn_token=s.can_act?digest([p.started_at,s.turn_sequence,s.actor_id]):null;
    for(const u of s.allies)u.skills=u.skills.map(skill=>({...skill,...skillTargets(u,skill,s.allies,s.enemies)}));
    for(const u of s.enemies)u.resistances=enemyResistances({...u,status:{buff_group:u.live_buffs}});
    for(const item of s.inventory) {
      item.usable=item.type==='supply'&&['holy_water','bandage','antivenom','medicinal_herbs','laudanum','dog_treats','spice'].includes(item.id);
      item.valid_target_ids=item.usable&&s.actor_id?[s.actor_id]:[];
    }
    s.source='save+memory';s.live=true;s.process=p;
    s.provenance={hp:'memory',stress:'memory',effective_stats:'memory contribution vectors',live_buffs:'memory',input_ready:'legacy memory byte; diagnostic only',input_owner:'repeated memory battle_actor + selected_hero + phase, reconciled with remaining initiative',turn_order:'save initiative, reconciled with live battle owner',actions_remaining:'remaining saved initiative entries',inventory:'save',status:'save',resistances:'content+live_buffs; unresolved conditional rules return null'};
    s.provenance.ally_rank='memory rank mask; repeated read';s.provenance.affliction='memory trait hashes and severity; content trait IDs';
    s.warnings=['status中的部分状态和背包来自最近稳定存档；实时增益见live_buffs。抗性值由内容定义与实时增益计算，条件规则未解析时返回null。','动作合法性还受游戏内部限制；未确认的派发禁止重试。'];
    s.revision=digest([s.revision,units.map(u=>[u.id,u.hp,u.stress,u.input_ready,u.live_rank,u.live_affliction,u.effective_stats])]);
    for(const [key,correction]of e.inventoryCorrections) {
      if(correction.process!==p.started_at||correction.battle_id!==s.battle_id){e.inventoryCorrections.delete(key);continue;}
      const item=s.inventory.find(x=>x.slot===correction.slot&&x.id===correction.id);
      if(!item||item.amount===correction.amount){e.inventoryCorrections.delete(key);continue;}
      if(item.amount===correction.saved_amount){item.amount=correction.amount;item.source='confirmed_supply_overlay';}
      else {e.inventoryCorrections.delete(key);s.warnings.push('背包变化无法与已确认补给操作对应，已放弃本地数量覆盖。');}
    }
    return s;
  }
}
