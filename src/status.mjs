const betterWhenPositive=new Set(['damage_low','damage_high','defense_rating','protection_rating','speed_rating','attack_rating','crit_chance','max_hp']);
const activeBuff=b=>b.rule===0?(b.is_false_rule?false:true):null;
export function classifyBuff(b) {
  if(b.amount===0)return 'neutral';
  if(['hp_dot_poison','hp_dot_bleed','stress_dot'].includes(b.stat_name))return 'harmful';
  if(b.stat_name==='hp_dot_heal')return 'beneficial';
  if(([2,3].includes(b.stat_type)&&betterWhenPositive.has(b.stat_sub_type))||b.stat_type===11)return b.amount>0?'beneficial':'harmful';
  if(b.stat_type===30)return b.amount>0?'harmful':'beneficial';
  return 'unclassified';
}
export function dotEntries(raw={}) {
  return Object.entries(raw).map(([key,data])=>{
    const labels=[key,data?.type,data?.dot_type,data?.damage_type,data?.id].filter(x=>typeof x==='string').join(' ').toLowerCase();
    const kind=/bleed/.test(labels)?'bleed':/poison|blight/.test(labels)?'blight':/horror|stress/.test(labels)?'horror':'unknown';
    return {key,kind,raw:data};
  });
}
export function normalizeStatuses(s) {
  const battle=s.raw?.['persist.raid.json']?.battle;
  s.surprise={party:battle?.party_surprised??null,enemies:battle?.monsters_surprised??null,source:'save',live:false};
  for(const u of [...s.allies??[],...s.enemies??[]]) {
    const buffs=u.live_buffs??Object.values(u.status?.buff_group??{});
    const entries=buffs.map(b=>({...b,classification:classifyBuff(b),active:activeBuff(b)}));
    const isLive=Array.isArray(u.live_buffs);
    const names={hp_dot_poison:'blight',hp_dot_bleed:'bleed',stress_dot:'horror',hp_dot_heal:'restoration',shuffle_dot:'shuffle'};
    const dots=isLive?buffs.filter(b=>names[b.stat_name]).map(b=>({guid:b.guid,kind:names[b.stat_name],amount_per_tick:b.amount,remaining_duration:b.duration,duration_type_raw:b.duration_type_raw,active:activeBuff(b),source:'memory',raw:b})):dotEntries(u.status?.actor_dot);
    u.status_effects={
      modifiers:{source:u.live_buffs?'memory':'save',entries,beneficial:entries.filter(b=>b.classification==='beneficial'),harmful:entries.filter(b=>b.classification==='harmful'),unclassified:entries.filter(b=>b.classification==='unclassified')},
      stun:u.live_stun??{value:typeof u.status?.stunned==='number'?u.status.stunned!==0:null,raw:u.status?.stunned??null,source:'save',live:false},
      dot:{entries:dots,source:isLive?'memory':'save',live:isLive},
      horror:{value:dots.some(d=>d.kind==='horror'&&d.active!==false)?(dots.some(d=>d.kind==='horror'&&d.active===true)?true:null):dots.some(d=>d.kind==='unknown')?null:false,source:isLive?'memory':'save',live:isLive},
      affliction:u.live_affliction??{id:u.affliction??null,virtue:u.virtue??null,source:'save',live:false}
    };
  }
  return s;
}
