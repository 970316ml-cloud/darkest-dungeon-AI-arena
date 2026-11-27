export const FORMATION=['man_at_arms','duelist','jester','vestal'];
export function chooseBossAction(s,memo){
  const actor=s.allies.find(u=>u.id===s.actor_id);
  if(s.interaction){
    if(!s.interaction.can_select)return {kind:'stop',reason:'牺牲选择阶段尚未确认'};
    const hero=['jester','vestal'].map(c=>s.interaction.candidates.find(u=>u.class_id===c)).find(Boolean);
    return hero?{kind:'sacrifice',choice_token:s.interaction.choice_token,hero_id:hero.hero_id}:{kind:'stop',reason:'没有获授权的牺牲候选；只允许小丑和修女'};
  }
  if(!actor)return {kind:'wait'};
  const desired=s.allies.slice().sort((a,b)=>FORMATION.indexOf(a.class_id)-FORMATION.indexOf(b.class_id));
  const desiredRank=desired.findIndex(u=>u.id===actor.id)+1;
  if(actor.rank!==desiredRank){
    const destinations=actor.move?.valid_to_ranks??[];
    const best=destinations.sort((a,b)=>Math.abs(a-desiredRank)-Math.abs(b-desiredRank))[0];
    if(best&&Math.abs(best-desiredRank)<Math.abs(actor.rank-desiredRank))return {kind:'move',to_rank:best};
  }
  const cast=(id,target,supply)=>{
    const k=actor.skills.find(k=>k.id===id);
    const refresh=supply&&k?.rejection_reasons?.every(r=>r.condition==='per_battle_limit');
    if(!k||!k.usable&&!refresh)return {kind:'stop',reason:'技能不可用: '+id,details:k?.rejection_reasons};
    const targetId=target??k.valid_target_ids[0];
    if(!k.valid_target_ids.includes(targetId))return {kind:'stop',reason:'目标不可用: '+id,details:k.target_rejections?.[targetId]};
    return {kind:'skill',skill_id:id,target_id:targetId,...(supply?{supply}:{} )};
  };
  if(actor.class_id==='vestal'){
    const low=s.allies.filter(u=>u.effective_stats?.max_hp>0&&u.hp/u.effective_stats.max_hp<0.4).sort((a,b)=>a.hp/a.effective_stats.max_hp-b.hp/b.effective_stats.max_hp)[0];
    return low?cast('divine_grace',low.id):cast('gods_comfort');
  }
  if(actor.class_id==='jester'){
    const stressed=s.allies.filter(u=>u.stress>60).sort((a,b)=>b.stress-a.stress)[0];
    return stressed?cast('inspiring_tune',stressed.id):cast('battle_ballad');
  }
  if(actor.class_id==='duelist'){
    if(!memo.transformTestStarted)return cast('anticipation',actor.id);
    if(actor.live_mode==='stance_aggressive'){
      const anticipation=actor.skills.find(k=>k.id==='anticipation');
      if(anticipation?.usable)return cast('anticipation',actor.id);
      return cast('coup_de_grace'); // One aggressive-stance action for the requested transform test.
    }
    return cast('feint');
  }
  if(actor.class_id==='man_at_arms'){
    if(memo.pendingBolsterAfterSupply)return cast('bolster');
    if(!memo.bolsterCasts)return cast('bolster');
    const dust=s.inventory.find(i=>i.id==='spice'&&i.amount>0&&i.usable);
    if(dust)return cast('bolster',undefined,{slot:dust.slot,target_id:actor.id});
    if((memo.postDustActions??0)%2===0)return cast('command');
    return cast('retribution');
  }
  return {kind:'stop',reason:'未知职业: '+actor.class_id};
}
export function recordBossAction(memo,plan,result){
  if(result.status!=='confirmed')return;
  if(plan.skill_id==='anticipation')memo.transformTestStarted=true;
  if(plan.skill_id==='bolster')memo.bolsterCasts=(memo.bolsterCasts??0)+1;
  if(plan.skill_id==='bolster')delete memo.pendingBolsterAfterSupply;
  if(['command','retribution'].includes(plan.skill_id))memo.postDustActions=(memo.postDustActions??0)+1;
}
