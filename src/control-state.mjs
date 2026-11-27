import crypto from 'node:crypto';
import {battleIdentity} from './identity.mjs';
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
export class ControlState {
  constructor(){this.previous=null;}
  apply(s,journal){
    if(!s.live)return;
    const ranks=journal.ranksFor(s),pidMatches=journal.phasePid===s.process?.pid;
    let formationPending=false,source='save';
    const memoryExpected=s.allies.some(u=>u.live_rank);
    if(memoryExpected){
      const valid=s.allies.every(u=>u.live_rank?.valid&&Number.isInteger(u.live_rank.rank))&&new Set(s.allies.map(u=>u.live_rank.rank)).size===s.allies.length;
      if(valid){
        for(const u of s.allies){u.rank=u.live_rank.rank;u.rank_source='memory';}
        s.allies.sort((a,b)=>a.rank-b.rank);source='memory';
      }else formationPending=true;
    }else if(ranks){
      const records=s.allies.map(u=>ranks.get(u.id)).filter(Boolean);
      if(records.length===s.allies.length&&records.every(r=>Number.isInteger(r.rank)&&r.rank>=1&&r.rank<=4)&&new Set(records.map(r=>r.rank)).size===records.length){
        for(const u of s.allies){u.rank=ranks.get(u.id).rank;u.rank_source='runtime_log';}
        s.allies.sort((a,b)=>a.rank-b.rank);source='runtime_log';
      }else if(records.length)formationPending=true;
    }
    const active=s.allies.find(u=>u.id===s.actor_id);
    const afflictionUnverified=(active?.live_affliction?.value??Boolean(active?.affliction))&&!['memory','runtime_log'].includes(source);
    const formation=s.allies.map(u=>({id:u.id,rank:u.rank}));
    const context=JSON.stringify([s.process?.started_at,battleIdentity(s)]);
    const signature=digest([context,formation,s.allies.map(u=>[u.id,u.live_affliction?.id_hash??u.affliction,u.live_affliction?.virtue_hash??u.virtue,u.live_affliction?.severity]),journal.controlEpoch??0]);
    const changed=this.previous?.context===context&&this.previous.signature!==signature;
    const actOutActive=pidMatches&&journal.actOutActive===true;
    const phaseReady=pidMatches&&!actOutActive&&['bs_turn_select_skill','bs_turn_select_targets'].includes(journal.phase);
    const ownerBlocked=!!s.battle_owner&&!s.battle_owner.ready;
    const phaseMismatch=!!s.battle_owner&&phaseReady&&s.battle_owner.phase!==(journal.phase==='bs_turn_select_skill'?29:30);
    s.control_revision=signature;s.formation={source,units:formation,pending:formationPending};
    s.control_state={ready:phaseReady&&!ownerBlocked&&!phaseMismatch&&!formationPending&&!changed&&!afflictionUnverified,requires_refresh:Boolean(actOutActive||changed||formationPending||afflictionUnverified||ownerBlocked||phaseMismatch),reason:actOutActive?'HERO_ACT_OUT_IN_PROGRESS':phaseMismatch?'BATTLE_PHASE_MISMATCH':ownerBlocked?s.battle_owner.reason:afflictionUnverified?'AFFLICTION_FORMATION_UNVERIFIED':formationPending?'FORMATION_TRANSITION':changed?'CONTROL_STATE_CHANGED':!phaseReady?'GAME_RESOLVING_ACTIONS':null};
    if(!s.control_state.ready){s.can_act=false;s.turn_token=null;}
    else if(s.turn_token)s.turn_token=digest([s.turn_token,signature]);
    if(changed)s.alerts=[...(s.alerts??[]),{code:'CONTROL_STATE_CHANGED',severity:'notice',message:'观察到行动或站位变化，旧计划/token已失效；重新读取后按最新站位规划。'}];
    if(afflictionUnverified)s.alerts=[...(s.alerts??[]),{code:'AFFLICTION_FORMATION_UNVERIFIED',severity:'warning',message:'当前折磨英雄缺少可靠的运行时站位观测，不能依据旧存档站位点击。'}];
    this.previous={context,signature};
  }
}
