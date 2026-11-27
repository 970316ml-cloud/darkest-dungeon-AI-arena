import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {normalizeStatuses} from '../src/status.mjs';
import {BattleJournal} from '../src/journal.mjs';
const state=(hp=30,buffs=[])=>normalizeStatuses({live:true,observed_at:'now',process:{started_at:'process'},round:1,inbattle:true,turn_actor_id:'1',turn_actor_side:'ally',allies:[{id:'1',name:'hero',hp:30,rank:1,selected_skill:'strike',live_buffs:[],status:{stunned:0}}],enemies:[{id:'2',name:'enemy',hp,rank:1,live_buffs:buffs,status:{stunned:0}}]});

test('terminal action is retained without observing an intermediate combat snapshot',()=>{
 const j=new BattleJournal();j.observe(state());
 j.intent({actor_id:'1',skill_id:'strike',target_id:'2',dispatch_stage:'target_sent'});
 j.line('[General] Battle: state change to bs_turn_do_skill, (from bs_turn_select_targets)');
 j.line('[General] Actor with GUID 2 and name enemy death finish');
 j.line('[General] Battle: state change to bs_none, (from bs_prepare_next_turn)');
 j.observeBattleEnd({inbattle:false,process:{started_at:'another-process'}});
 assert.equal(j.view().pending,true);
 j.observeBattleEnd({inbattle:false,process:{started_at:'process'},allies:[{id:'1',hp:100}]});
 const step=j.view().steps.at(-1);
 assert.equal(j.view().pending,false);assert.equal(step.skill_id,'strike');
 assert.equal(step.origin,'mcp_input_pending_confirmation');assert.equal(step.incomplete,false);
 assert.deepEqual(step.effects,[]);assert.equal(step.hit,null);
 assert.ok(step.evidence.some(e=>e.type==='battle_ended'));
});

test('nonbattle save alone does not confirm a pending attack',()=>{
 const j=new BattleJournal();j.observe(state());
 j.line('[General] Battle: state change to bs_turn_do_skill, (from bs_turn_select_targets)');
 j.observeBattleEnd({inbattle:false,process:{started_at:'process'}});
 assert.equal(j.view().pending,true);assert.equal(j.view().steps.length,0);
});
test('live DOT names, magnitudes and conditions; stun retains save provenance',()=>{
 const s=state(30,[{guid:1,stat_type:4,stat_name:'hp_dot_poison',amount:5,duration:3,rule:0},{guid:2,stat_name:'stress_dot',amount:2,duration:2,rule:9}]);
 const e=s.enemies[0].status_effects;
 assert.equal(e.dot.entries[0].kind,'blight');assert.equal(e.dot.entries[0].amount_per_tick,5);assert.equal(e.dot.entries[0].remaining_duration,3);
 assert.equal(e.dot.live,true);assert.equal(e.horror.value,null);assert.equal(e.stun.live,false);assert.equal(e.stun.source,'save');
 const reversed=state(30,[{stat_name:'stress_dot',amount:1,rule:0,is_false_rule:true}]).enemies[0].status_effects;
 assert.equal(reversed.horror.value,false);
});
test('journal records enemy and player skill effects, never guesses a hit from RNG',()=>{
 const j=new BattleJournal();j.observe(state());j.line('[General] Battle: state change to bs_turn_do_skill, (from bs_turn_start)');
 j.line('[General] Chance to hit: 0.95');j.line('[General] Roll to hit: 0.1');j.observe(state());
 j.line('[General] Battle: state change to bs_save, (from bs_turn_do_skill)');j.observe(state(20));
 let step=j.view().steps[0];assert.equal(step.skill_id,'strike');assert.equal(step.hit,null);assert.equal(step.critical,null);assert.equal(step.effects.find(x=>x.type==='hp_change').delta,-10);
 const enemy=state(20);enemy.turn_actor_id='2';enemy.turn_actor_side='enemy';enemy.enemies[0].selected_skill='enemy_shot';j.observe(enemy);
 j.line('[General] Battle: state change to bs_turn_do_skill, (from bs_turn_start)');j.line("[General] 'enemy' landed a crit");j.observe(enemy);
 j.line('[General] Battle: state change to bs_save, (from bs_turn_do_skill)');j.observe(enemy);
 step=j.view().steps.at(-1);assert.equal(step.actor.side,'enemy');assert.equal(step.skill_id,'enemy_shot');assert.equal(step.critical,true);
 for(let i=0;i<9;i++)j.add({kind:'fixture'});assert.equal(j.view().steps.length,6);assert.equal(j.view(2).steps.length,2);
});
test('between-skill HP changes are unattributed, not assigned to next attacker',()=>{
 const j=new BattleJournal();j.observe(state());j.observe(state(25));const step=j.view().steps[0];assert.equal(step.kind,'state_change');assert.equal(step.actor,null);assert.equal(step.effects[0].delta,-5);
});
test('move selection to after-turn phase records movement without a skill phase',()=>{
 const j=new BattleJournal(),before=state();before.allies[0].selected_skill='move';j.observe(before);
 j.line('[General] Battle: state change to bs_after_turn, (from bs_turn_select_targets)');
 const after=state();after.allies[0].rank=2;j.line('[General] Battle: state change to bs_save, (from bs_after_turn_tutorial)');j.observe(after);
 const step=j.view().steps[0];assert.equal(step.skill_id,'move');assert.equal(step.effects.find(x=>x.type==='movement').delta,1);
});
test('log tail starts at EOF and preserves split UTF-8',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dd-journal-')),file=path.join(dir,'app.log');
 try{await fs.writeFile(file,'old\n');const j=new BattleJournal(file),lines=[];j.line=x=>lines.push(x);await j.pollLog();
 const bytes=Buffer.from('敌人行动\n');await fs.appendFile(file,bytes.subarray(0,2));await j.pollLog();assert.equal(lines.length,0);
 await fs.appendFile(file,bytes.subarray(2));await j.pollLog();assert.deepEqual(lines,['敌人行动']);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('return from presentation to same turn closes pending action without claiming success or cause',()=>{
 const j=new BattleJournal();j.observe(state());
 j.intent({actor_id:'1',skill_id:'strike',target_id:'2',dispatch_stage:'target_sent'});
 j.line('[General] Battle: state change to bs_turn_do_skill, (from bs_turn_wait_to_do_skill)');j.observe(state());
 j.line('[General] Battle: state change to bs_turn_presentation, (from bs_turn_do_skill)');
 j.line('[General] Battle: state change to bs_turn_start, (from bs_turn_presentation)');
 j.line('[General] Battle: state change to bs_turn_select_skill, (from bs_turn_start)');j.observe(state());
 const step=j.view().steps.at(-1);assert.equal(j.view().pending,false);assert.equal(step.outcome,'returned_to_selection');assert.equal(step.origin,'mcp_input_pending_confirmation');assert.equal(step.evidence.at(-1).cause,'unverified');assert.equal(step.hit,null);assert.equal(step.effects.length,0);
});
