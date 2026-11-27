// Ownership is a stable GameRoot tuple, not the legacy per-unit byte alone.
export function resolveBattleOwner(units,observation,queue,savedCursor){
 const actor=units.find(u=>BigInt(u.memory_address)+8n===BigInt(observation.battle_actor));
 const selected=observation.selected_hero===observation.battle_actor;
 const ready=units.filter(u=>u.side==='ally'&&u.input_ready);
 const phaseReady=observation.phase===29||observation.phase===30;
 const cursor=actor?queue.findIndex((u,i)=>i>=savedCursor&&u.id===actor.id&&u.side===actor.side):-1;
 const conflict=ready.some(u=>u.id!==actor?.id);
 const allowed=!!actor&&actor.side==='ally'&&selected&&phaseReady&&cursor>=0&&!conflict;
 return {actor_id:actor?.id??null,side:actor?.side??null,cursor,selected_matches:selected,phase:observation.phase,ready:allowed,legacy_input_ready:actor?.input_ready??false,source:'memory battle_actor + selected_hero + phase + remaining initiative',reason:!actor?'BATTLE_OWNER_UNRESOLVED':actor.side!=='ally'?'ENEMY_TURN':!phaseReady?'GAME_RESOLVING_ACTIONS':!selected?'SELECTED_HERO_NOT_BATTLE_ACTOR':cursor<0?'BATTLE_OWNER_NOT_IN_REMAINING_QUEUE':conflict?'INPUT_OWNER_CONFLICT':null};
}
