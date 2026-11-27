// Deliberately opt-in: initialize only while no hero has acted in round one.
import {battleIdentity} from './identity.mjs';
export class SessionUsage {
  constructor(){this.anchor=null;this.battle=new Map();this.turn=new Map();this.uncertainBattle=new Set();this.uncertainTurn=new Map();}
  key(s){return JSON.stringify([s.process?.started_at,battleIdentity(s)]);}
  begin(s){
    if(s.round!==1||!Number.isInteger(s.turn_cursor)||s.turn_cursor<0||!s.turn_order||s.turn_order.slice(0,s.turn_cursor).some(u=>u.side==='ally'))throw Error('USAGE_BASELINE_UNVERIFIED: must start before the first hero action of round one');
    this.anchor=this.key(s);this.battle.clear();this.turn.clear();this.uncertainBattle.clear();this.uncertainTurn.clear();
  }
  available(s,u,k){
    if(this.anchor!==this.key(s))return null;
    const out={},id=u.id+':'+k.id,turnKey=id+':'+s.turn_sequence;
    for(const f of ['per_battle_limit','per_turn_limit'])if(Number(k.parameters?.[f]?.[0])>0){
      if(f==='per_battle_limit'?this.uncertainBattle.has(u.id):this.uncertainTurn.get(u.id)===s.turn_sequence)continue;
      out[f]={value:Number(k.parameters[f][0])-(f==='per_battle_limit'?this.battle.get(id)??0:this.turn.get(turnKey)??0),source:'session observed actions from verified first-hero-turn baseline'};
    }
    return out;
  }
  record(s,actorId,skillId){if(this.anchor!==this.key(s))return;const id=actorId+':'+skillId,t=id+':'+s.turn_sequence;this.battle.set(id,(this.battle.get(id)??0)+1);this.turn.set(t,(this.turn.get(t)??0)+1);}
  invalidateActor(s,actorId){if(this.anchor!==this.key(s))return;this.uncertainBattle.add(actorId);this.uncertainTurn.set(actorId,s.turn_sequence);}
  refresh(s,actorId){if(this.anchor!==this.key(s))return;this.uncertainBattle.delete(actorId);for(const k of this.battle.keys())if(k.startsWith(actorId+':'))this.battle.set(k,0);}
  dump(){return {anchor:this.anchor,battle:[...this.battle],turn:[...this.turn],uncertainBattle:[...this.uncertainBattle],uncertainTurn:[...this.uncertainTurn]};}
  restore(data,s){if(data.anchor!==this.key(s))throw Error('RESUME_PROCESS_OR_BATTLE_CHANGED');this.anchor=data.anchor;this.battle=new Map(data.battle);this.turn=new Map(data.turn);this.uncertainBattle=new Set(data.uncertainBattle??[]);this.uncertainTurn=new Map(data.uncertainTurn??[]);}
}
