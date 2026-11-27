import crypto from 'node:crypto';
import {battleIdentity} from './identity.mjs';
export const SACRIFICE_WARNING='到造物主身边来：必须选择一名英雄牺牲。点击会执行致死效果；不要作为普通攻击、治疗或移动目标处理。';
export class SacrificeGate {
  constructor(){this.active=null;this.sequence=0;}
  observe(s,phase,catalog){
    if(!s.live)return null;
    const boss=s.enemies?.find(u=>u.class_id==='ancestor_heart_D'&&u.selected_skill==='kill_pill');
    const selecting=phase==='bs_turn_select_targets';
    const uncertainPhase=phase===null||phase==='bs_turn_wait_to_do_skill'||phase==='bs_turn_select_skill';
    if(!boss||!s.inbattle||!selecting&&!uncertainPhase||s.turn_actor_side==='ally'){this.active=null;return null;}
    const definition=catalog.records(boss.class_id,'monster').find(r=>r.kind==='skill'&&r.fields.id?.[0]==='kill_pill');
    const effects=catalog.effects(definition?.fields.effect??[]);
    const verifiedDefinition=definition?.fields.is_user_selected_targets?.[0]?.toLowerCase()==='true'&&effects.some(e=>Number(e.parameters?.kill?.[0])===1);
    const liveSelection=boss.input_ready===true&&(s.allies??[]).every(u=>!u.input_ready);
    const confirmed=selecting&&verifiedDefinition&&liveSelection;
    const ranks=(definition?.fields.target??[]).join('');
    const candidates=(s.allies??[]).filter((u,i)=>ranks.includes(String(u.rank??i+1)));
    const context=JSON.stringify([s.process?.started_at,battleIdentity(s),s.round,boss.id]);
    if(!selecting)this.active=null;
    else if(!this.active||this.active.context!==context)this.active={context,token:crypto.randomUUID(),sequence:++this.sequence};
    return {type:'hero_sacrifice',status:confirmed?'awaiting_selection':'unverified',severity:'critical',irreversible:true,warning:SACRIFICE_WARNING,
      boss_id:boss.id,skill_id:'kill_pill',can_select:Boolean(confirmed&&candidates.length),choice_token:confirmed?this.active.token:null,
      candidates:candidates.map(u=>({hero_id:u.id,name:u.name,class_id:u.class_id,rank:u.rank,hp:u.hp,stress:u.stress})),
      required_tool:'dd_choose_sacrifice',detection:{source:'boss live input_ready + selected skill + observed game phase + content kill effect',phase,enemy_turn_verified:confirmed,live_boss_encounter_tested:true,validated_build:'4d78fbfaa65b7d002d2208d02da809200f4a5723119521180e30100d6f1a75f2'}};
  }
}
