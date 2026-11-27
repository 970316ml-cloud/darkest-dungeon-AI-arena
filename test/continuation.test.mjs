import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Engine} from '../src/engine.mjs';
import {battleIdentity} from '../src/identity.mjs';
test('RNG advances do not change encounter identity or invalidate supplies',()=>{
 const raw={'persist.raid.json':{raid_instance:{id:'boss'},start_elapsed_time:50,in_area:10,areatile:1,battle:{seed:10}}};
 const before=battleIdentity({raw});raw['persist.raid.json'].battle.seed=999;assert.equal(battleIdentity({raw}),before);raw['persist.raid.json'].in_area=11;assert.notEqual(battleIdentity({raw}),before);
});
function harness(){
 const actor={id:'1',class_id:'duelist',rank:1,hp:37,live_mode:'stance_defensive',live_buffs:[],actions_remaining:1,skills:[{id:'anticipation',parameters:{launch:['1234'],target:[],is_continue_turn:['true'],valid_modes:['stance_defensive','stance_aggressive'],per_turn_limit:['1']}}]};
 const state={live:true,inbattle:true,can_act:true,turn_token:'t',turn_sequence:'turn',actor_id:'1',turn_actor_id:'1',turn_actor_side:'ally',turn_cursor:0,round:1,turn_order:[{side:'ally',id:'1'}],process:{pid:1,started_at:'p',sha256:'h'},allies:[actor],enemies:[],inventory:[]};
 const calls=[];let engine;
 const native={call:async(command,args)=>{if(command==='info')return {window:{foreground:true,width:100,height:100}};calls.push(command);
   if(command==='key'){actor.selected_skill='anticipation';engine.journal.phase='bs_turn_select_targets';}
   if(command==='click'){actor.live_mode='stance_aggressive';engine.journal.phase='bs_turn_select_skill';}
 }};
 engine=new Engine({game_root:'.',input:{width:100,height:100,exe_sha256:'h',click_delay_ms:0,selection_mode:'keyboard_verified',verify_selected_skill:true,skill_keys:['1'],actors:{1:{skills:{anticipation:[0.3,0.7]}}},targets:{1:[0.4,0.5]}}},native);
 engine.rawSnapshot=async()=>structuredClone(state);engine.catalog.records=()=>[];engine.journal.pollLog=async()=>{};
 engine.beginEncounterTracking(state);return {engine,state,actor,calls};
}
test('self-target stance change keeps action, records per-turn use, renews token',async()=>{
 const {engine,calls}=harness();const s=await engine.snapshot();const r=await engine.act({turn_token:s.turn_token,actor_id:'1',skill_id:'anticipation',target_id:'1'});
 assert.equal(r.status,'confirmed');assert.equal(r.continues_turn,true);assert.equal(r.turn_consumed,false);assert.equal(r.state.actor_id,'1');assert.equal(r.state.allies[0].actions_remaining,1);assert.notEqual(r.state.turn_token,s.turn_token);
 assert.equal(r.state.allies[0].skills[0].condition_status.per_turn_limit.value,0);assert.equal(r.state.allies[0].skills[0].usable,false);assert.deepEqual(calls,['key','click']);
});
test('action observed before target confirmation is not falsely attributed and never receives another click',async()=>{
 const {engine,state,actor,calls}=harness();actor.class_id='vestal';actor.skills=[{id:'gods_comfort',parameters:{launch:['1234'],target:['@~1234']}}];engine.config.input.actors[1].skills={gods_comfort:[0.3,0.7]};
 engine.native.call=async(command)=>{if(command==='info')return {window:{foreground:true,width:100,height:100}};calls.push(command);actor.selected_skill='gods_comfort';state.can_act=true;state.turn_sequence='next';state.actor_id='2';engine.journal.add({kind:'action',actor:{id:'1'},skill_id:'gods_comfort'});};
 const s=await engine.snapshot();const r=await engine.act({turn_token:s.turn_token,actor_id:'1',skill_id:'gods_comfort',target_id:'1'});assert.equal(r.status,'interrupted');assert.equal(r.reason.code,'UNREQUESTED_ACTION_OBSERVED');assert.deepEqual(calls,['key']);
});

test('observed presentation return is interrupted without claiming turn completion or retrying',async()=>{
 const {engine,state,actor,calls}=harness();actor.class_id='arbalest';actor.skills=[{id:'bandage',parameters:{launch:['1234'],target:['@1234']}}];engine.config.input.actors[1].skills={bandage:[0.3,0.7]};
 engine.native.call=async(command)=>{
  if(command==='info')return {window:{foreground:true,width:100,height:100}};
  calls.push(command);
  if(command==='key'){actor.selected_skill='bandage';engine.journal.phase='bs_turn_select_targets';}
  if(command==='click'){actor.selected_skill=null;engine.journal.phase='bs_turn_select_skill';engine.journal.add({kind:'action',actor:{id:'1'},skill_id:'bandage',outcome:'returned_to_selection',origin:'mcp_input_pending_confirmation',requested_action:{skill_id:'bandage'}});}
 };
 const s=await engine.snapshot();const r=await engine.act({turn_token:s.turn_token,actor_id:'1',skill_id:'bandage',target_id:'1'});
 assert.equal(r.status,'interrupted');assert.equal(r.reason.code,'ACTION_RETURNED_TO_SELECTION');assert.equal(r.turn_consumed,false);assert.equal(r.do_not_retry,true);assert.deepEqual(calls,['key','click']);
});
