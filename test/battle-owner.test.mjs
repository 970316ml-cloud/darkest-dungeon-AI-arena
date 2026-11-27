import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveBattleOwner} from '../src/battle-owner.mjs';
import {ControlState} from '../src/control-state.mjs';
const units=()=>[{id:'52',side:'ally',memory_address:'0x20000',input_ready:false},{id:'45',side:'ally',memory_address:'0x30000',input_ready:false},{id:'151',side:'enemy',memory_address:'0x40000',input_ready:false}];
const queue=[{id:'52',side:'ally'},{id:'45',side:'ally'},{id:'151',side:'enemy'}];
const observation=()=>({selected_hero:'0x30008',battle_actor:'0x30008',phase:30});
const resolve=(o=observation(),u=units(),cursor=1)=>resolveBattleOwner(u,o,queue,cursor);

test('captured all-zero legacy flags resolve real houndmaster in target selection, not enemy pod',()=>{
 const r=resolve();assert.equal(r.actor_id,'45');assert.equal(r.side,'ally');assert.equal(r.cursor,1);assert.equal(r.ready,true);assert.equal(r.legacy_input_ready,false);
});
test('ordinary legacy-ready player uses same owner identity and queue index',()=>{
 const u=units();u[1].input_ready=true;const r=resolve({...observation(),phase:29},u);assert.equal(r.ready,true);assert.equal(r.actor_id,'45');assert.equal(r.cursor,1);
});
test('clicking another hero panel does not grant that hero the battle turn',()=>{
 const r=resolve({...observation(),selected_hero:'0x20008'});assert.equal(r.actor_id,'45');assert.equal(r.ready,false);assert.equal(r.reason,'SELECTED_HERO_NOT_BATTLE_ACTOR');
});
test('pointer outside current validated roster is never guessed from initiative',()=>{
 const r=resolve({...observation(),battle_actor:'0x88888'});assert.equal(r.ready,false);assert.equal(r.actor_id,null);assert.equal(r.reason,'BATTLE_OWNER_UNRESOLVED');
});
test('enemy pod owner is reported as enemy and never gets player permission',()=>{
 const r=resolve({selected_hero:'0x40008',battle_actor:'0x40008',phase:30});assert.equal(r.actor_id,'151');assert.equal(r.ready,false);assert.equal(r.reason,'ENEMY_TURN');
});
test('actor already behind saved cursor cannot receive another turn',()=>{
 const r=resolve(observation(),units(),2);assert.equal(r.ready,false);assert.equal(r.reason,'BATTLE_OWNER_NOT_IN_REMAINING_QUEUE');
});
test('legacy flag pointing to different hero is a conflict, not a fallback',()=>{
 const u=units();u[0].input_ready=true;const r=resolve(observation(),u);assert.equal(r.ready,false);assert.equal(r.reason,'INPUT_OWNER_CONFLICT');
});
for(const phase of [0,20,31,32,34])test(`owner pointer at resolving phase ${phase} never grants input`,()=>{assert.equal(resolve({...observation(),phase}).ready,false);});
function control(phase=30){
 const s={live:true,process:{pid:1,started_at:'p'},battle_id:'b',actor_id:'45',can_act:true,turn_token:'t',allies:[{id:'45',rank:1,live_rank:{valid:true,rank:1}}],battle_owner:{...resolve(),phase}};
 const journal={phasePid:1,phase:'bs_turn_select_targets',ranksFor(){return null;}};return {s,journal};
}
test('control requires memory/log phase agreement',()=>{
 const {s,journal}=control(29);new ControlState().apply(s,journal);assert.equal(s.can_act,false);assert.equal(s.turn_token,null);assert.equal(s.control_state.reason,'BATTLE_PHASE_MISMATCH');
});
test('active HeroActOut still overrides valid pointer ownership',()=>{
 const {s,journal}=control();journal.actOutActive=true;new ControlState().apply(s,journal);assert.equal(s.can_act,false);assert.equal(s.control_state.reason,'HERO_ACT_OUT_IN_PROGRESS');
});
