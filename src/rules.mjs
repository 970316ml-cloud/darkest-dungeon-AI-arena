export function enemyResistances(unit) {
  const base=unit.base_stats.find(r=>r.kind==='stats')?.parameters??{};
  const output={};
  for(const name of ['stun','poison','bleed','debuff','move','disease','death_blow']) {
    const field=base[name+'_resist']?.[0];if(field===undefined)continue;
    const number=parseFloat(field)/(field.endsWith('%')?100:1);
    let delta=0,unresolved=false;
    for(const b of Object.values(unit.status?.buff_group??{})) {
      if(b.stat_type!==11||b.stat_sub_type!==name)continue;
      if(b.rule===0&&b.is_false_rule)continue;
      if(b.rule!==0||typeof b.amount!=='number'){unresolved=true;continue;}
      delta+=b.amount;
    }
    output[name]={base:number,buff_delta:delta,value:unresolved?null:number+delta,source:unit.live_buffs?'content+live_buffs':'content+saved_buffs',conditional_rules_unresolved:unresolved};
  }
  return output;
}
const yes=v=>String(v).toLowerCase()==='true';
const reason=(code,message,details={})=>({code,message,...details});
// null means the buff's condition has not been evaluated; never assume it is absent.
export function buffFlag(unit,name,type) {
  const buffs=unit.live_buffs??Object.values(unit.status?.buff_group??{});
  // Guard records observed in game have amount=0: their presence carries the state.
  const matches=buffs.filter(b=>(b.stat_name===name||b.stat_type===type)&&(type===27||b.amount>0)&&!(b.rule===0&&b.is_false_rule));
  return matches.some(b=>b.rule===0)?true:matches.length?null:false;
}
export function skillTargets(unit,skill,allies,enemies) {
  const p=skill.parameters??{},launch=(p.launch??[]).join(''),target=(p.target??[]).join('');
  const rank=unit.live_rank?unit.live_rank.rank:unit.rank??allies.findIndex(x=>x.id===unit.id)+1,reasons=[];
  if(!Number.isInteger(rank))reasons.push(reason('ACTOR_RANK_UNVERIFIED','尚未确认实时站位，不能使用技能'));
  else if(!launch.includes(String(rank)))reasons.push(reason('ACTOR_RANK_INVALID','当前站位不能使用该技能',{rank,allowed_ranks:launch}));
  if(unit.status_effects?.stun?.value===true)reasons.push(reason('ACTOR_STUNNED','角色处于眩晕状态',{source:unit.status_effects.stun.source}));
  const hpRange=p.required_performer_hp_range;
  if(hpRange){const max=unit.effective_stats?.max_hp;
    if(!(max>0)&&typeof unit.hp==='number')reasons.push(reason('CONDITION_UNVERIFIED','无法核对技能所需血量比例'));
    else if(!Number.isFinite(unit.hp)||!Number.isFinite(max))reasons.push(reason('CONDITION_UNVERIFIED','缺少实时血量'));
    else if(unit.hp/max<Number(hpRange[0])||unit.hp/max>Number(hpRange[1]))reasons.push(reason('HP_REQUIREMENT_NOT_MET','不满足技能血量条件',{hp_ratio:unit.hp/max,required_range:hpRange.map(Number)}));
  }
  if(p.valid_modes?.length){
    if(!unit.live_mode)reasons.push(reason('CONDITION_UNVERIFIED','尚未读取实时形态，不能确认此技能可用',{condition:'valid_modes'}));
    else if(!p.valid_modes.includes(unit.live_mode))reasons.push(reason('MODE_INVALID','当前形态不能使用该技能',{mode:unit.live_mode,allowed_modes:p.valid_modes}));
  }
  for(const field of ['per_battle_limit','per_turn_limit','starting_cooldown'])if(Number(p[field]?.[0])>0){
    const value=skill.live_conditions?.[field]??skill.condition_status?.[field]?.value;
    if(typeof value!=='number')reasons.push(reason('CONDITION_UNVERIFIED','尚未读取技能次数或冷却状态',{condition:field,configured_value:Number(p[field][0])}));
    else if(field==='starting_cooldown'?value>0:value<=0)reasons.push(reason(field==='starting_cooldown'?'SKILL_ON_COOLDOWN':'SKILL_USES_EXHAUSTED','技能冷却中或可用次数已耗尽',{condition:field,value}));
  }
  if(buffFlag(unit,'disable_combat_skill_attribute',33)!==false)reasons.push(reason('CONDITION_UNVERIFIED','存在技能禁用效果，尚不能完整解析其属性条件'));
  const friends=target.includes('@'),self=!target,pool=self?[unit]:friends?allies:enemies;
  const partyAuto=friends&&target.includes('~')&&[1,2,3,4].every(n=>target.includes(String(n)))&&String(p.self_target_valid?.[0]).toLowerCase()!=='false';
  const rejection={};
  for(const u of [...allies,...enemies]){
    const why=[];
    if(!pool.includes(u)&&!(self&&u.id===unit.id))why.push(reason('TARGET_SIDE_INVALID',self?'该技能只能以自己为目标':friends?'该技能只能选择我方单位':'该技能只能选择敌方单位'));
    else if(!self){
      const r=u.live_rank?u.live_rank.rank:u.rank??pool.indexOf(u)+1;
      if(!Number.isInteger(r))why.push(reason('TARGET_RANK_UNVERIFIED','尚未确认目标的实时站位'));
      else if(!Array.from({length:friends?1:(u.size??1)},(_,j)=>r+j).some(n=>target.includes(String(n))))why.push(reason('TARGET_RANK_INVALID','目标站位不在技能范围内',{rank:r,size:u.size??1,allowed_ranks:target}));
      if(u.id===unit.id&&String(p.self_target_valid?.[0]).toLowerCase()==='false')why.push(reason('SELF_TARGET_FORBIDDEN','该技能不能选择自己'));
      if(!friends){
        const stealth=buffFlag(u,'stealth',43),ignore=buffFlag(unit,'ignore_stealth',-100);
        if(!yes(p.ignore_stealth?.[0])&&!target.includes('~')&&ignore!==true&&stealth!==false)why.push(reason(stealth===true&&ignore===false?'TARGET_STEALTHED':'CONDITION_UNVERIFIED',stealth===true?'目标有潜行，此技能不能直接选择它':'目标潜行条件尚未解析'));
        const guard=buffFlag(u,'guarded',27);
        if(guard!==false&&!yes(p.ignore_guard?.[0])&&!target.includes('~'))why.push(reason(guard===true?'TARGET_GUARDED':'CONDITION_UNVERIFIED','目标受到守护，无法保证技能作用于指定目标'));
      }
    }
    if(why.length)rejection[u.id]=why;
  }
  const targets=pool.filter(u=>!rejection[u.id]).map(u=>u.id);
  return {usable:reasons.length===0&&targets.length>0,rejection_reasons:reasons,target_rejections:rejection,valid_target_ids:targets,requires_target:true,activation:partyAuto?'select_then_self':'select_then_target',targeting_mode:partyAuto?'whole_party':self?'self':'unit',target_side:self?'self':friends?'ally':'enemy',legality_source:'content rank/HP/mode/usage conditions + observed statuses; unverified restrictions deny dispatch'};
}
export function moveOptions(unit,definition,allies) {
  const p=definition?.fields??definition?.parameters,reasons=[],rank=unit.live_rank?unit.live_rank.rank:unit.rank??allies.findIndex(u=>u.id===unit.id)+1;
  if(!Number.isInteger(rank))reasons.push(reason('ACTOR_RANK_UNVERIFIED','尚未确认实时站位，不能移动'));
  if(!p)reasons.push(reason('MOVE_NOT_AVAILABLE','此角色没有可读取的战斗移动定义'));
  else if(!(p.launch??[]).join('').includes(String(rank)))reasons.push(reason('ACTOR_RANK_INVALID','当前站位不能使用移动'));
  if(unit.status_effects?.stun?.value===true)reasons.push(reason('ACTOR_STUNNED','角色处于眩晕状态'));
  if(unit.live_immobilized===true)reasons.push(reason('ACTOR_IMMOBILIZED','角色被定身'));
  // Immobilization's internal status field has not been calibrated. Keep this explicit.
  const backward=Number(p?.move?.[0]??0),forward=Number(p?.move?.[1]??0);
  const valid=allies.map((u,i)=>u.rank??i+1).filter(r=>r!==rank&&r>=rank-forward&&r<=rank+backward);
  return {id:'move',parameters:p??{},from_rank:rank,backward,forward,valid_to_ranks:reasons.length?[]:valid,rejection_reasons:reasons,usable:reasons.length===0&&valid.length>0,requires_target:true,unverified_conditions:unit.live_immobilized===undefined?['immobilization']:[]};
}
export function compactState(s,includeRaw=false) {
  if(includeRaw)return s;
  const copy={...s};delete copy.raw;
  for(const side of ['allies','enemies'])if(copy[side])copy[side]=copy[side].map(({raw,...u})=>u);
  return copy;
}
export function agentState(s){
  const out=structuredClone(compactState(s));out.view='agent';
  delete out.files;delete out.provenance;
  const effect=e=>{const {description,source,...rest}=e;return rest;};
  for(const side of ['allies','enemies'])for(const u of out[side]??[]){
    delete u.memory_address;delete u.base_stats;delete u.buff_revision;delete u.buff_group_next_guid;delete u.skill_definitions;
    // The normalized entries contain all observed modifiers once, with their
    // direction/conditions. Raw/grouped copies remain available in full view.
    if(u.status_effects?.modifiers?.entries){delete u.live_buffs;for(const key of ['beneficial','harmful','unclassified'])delete u.status_effects.modifiers[key];}
    if(u.status){delete u.status.buff_group;delete u.status.actor_dot;}
    for(const k of u.skills??[]){delete k.description;delete k.source;if(k.effects)k.effects=k.effects.map(effect);}
    for(const dot of u.status_effects?.dot?.entries??[])delete dot.raw;
  }
  if(out.process){delete out.process.path;delete out.process.module_base;}
  return out;
}
