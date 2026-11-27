import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chooseBossAction,recordBossAction,FORMATION} from '../src/boss-policy.mjs';
import {SessionUsage} from '../src/usage.mjs';
const ids=['bolster','command','retribution','defender','battle_ballad','inspiring_tune','divine_grace','gods_comfort','anticipation','feint','coup_de_grace'];
function state(cls){const allies=FORMATION.map((class_id,i)=>({class_id,id:String(i),rank:i+1,hp:100,stress:0,effective_stats:{max_hp:100},live_mode:'stance_defensive',move:{valid_to_ranks:[1,2,3,4]},skills:ids.map(id=>({id,usable:true,valid_target_ids:['0','1','2','3','boss']}))}));return {allies,actor_id:allies.find(u=>u.class_id===cls).id,inventory:[{id:'spice',slot:10,amount:6,usable:true}]};}
test('healing and stress priorities use strict thresholds and worst recipient',()=>{
 let s=state('vestal');assert.equal(chooseBossAction(s,{}).skill_id,'gods_comfort');s.allies[0].hp=40;assert.equal(chooseBossAction(s,{}).skill_id,'gods_comfort');s.allies[0].hp=39;assert.equal(chooseBossAction(s,{}).target_id,'0');s.allies[2].hp=10;assert.equal(chooseBossAction(s,{}).target_id,'2');
 s=state('jester');s.allies[0].stress=60;assert.equal(chooseBossAction(s,{}).skill_id,'battle_ballad');s.allies[1].stress=61;assert.equal(chooseBossAction(s,{}).target_id,'1');
});
test('MAA first bolster, then one dust per bolster, then command/retribution; no guard',()=>{
 const s=state('man_at_arms'),memo={};let p=chooseBossAction(s,memo);assert.equal(p.skill_id,'bolster');assert(!p.supply);recordBossAction(memo,p,{status:'confirmed'});
 p=chooseBossAction(s,memo);assert.equal(p.supply.slot,10);assert.equal(p.skill_id,'bolster');
 s.inventory[0].amount=0;p=chooseBossAction(s,memo);assert.equal(p.skill_id,'command');recordBossAction(memo,p,{status:'confirmed'});
 p=chooseBossAction(s,memo);assert.equal(p.skill_id,'retribution');recordBossAction(memo,p,{status:'confirmed'});
 recordBossAction(memo,chooseBossAction(s,memo),{status:'confirmed'});assert.equal(chooseBossAction(s,memo).skill_id,'retribution');
});
test('transform test cannot switch back twice in same turn; feint resumes in defensive stance',()=>{
 const s=state('duelist'),memo={};let p=chooseBossAction(s,memo);assert.equal(p.skill_id,'anticipation');recordBossAction(memo,p,{status:'confirmed'});
 const u=s.allies[1];u.live_mode='stance_aggressive';u.skills.find(k=>k.id==='anticipation').usable=false;assert.equal(chooseBossAction(s,memo).skill_id,'coup_de_grace');
 u.skills.find(k=>k.id==='anticipation').usable=true;assert.equal(chooseBossAction(s,memo).skill_id,'anticipation');u.live_mode='stance_defensive';assert.equal(chooseBossAction(s,memo).skill_id,'feint');
});
test('formation compacts after sacrifices and only authorized heroes are chosen',()=>{
 const s=state('man_at_arms');s.interaction={can_select:true,choice_token:'c',candidates:s.allies.map(u=>({hero_id:u.id,class_id:u.class_id}))};assert.equal(chooseBossAction(s,{}).hero_id,'2');s.interaction.candidates=s.interaction.candidates.filter(u=>u.hero_id!=='2');assert.equal(chooseBossAction(s,{}).hero_id,'3');s.interaction.candidates=s.interaction.candidates.filter(u=>u.hero_id!=='3');assert.equal(chooseBossAction(s,{}).kind,'stop');
});
test('session usage only starts before first hero action; refresh resets battle uses, not turn uses',()=>{
 const ledger=new SessionUsage(),s={round:1,turn_cursor:1,turn_sequence:'1:1:1',turn_order:[{side:'enemy'},{side:'ally'}],process:{started_at:'p'}};
 ledger.begin(s);const u={id:'1'},k={id:'limited',parameters:{per_battle_limit:['1'],per_turn_limit:['1']}};
 assert.equal(ledger.available(s,u,k).per_battle_limit.value,1);ledger.record(s,'1','limited');assert.equal(ledger.available(s,u,k).per_battle_limit.value,0);ledger.refresh(s,'1');assert.equal(ledger.available(s,u,k).per_battle_limit.value,1);assert.equal(ledger.available(s,u,k).per_turn_limit.value,0);
 assert.throws(()=>new SessionUsage().begin({...s,turn_cursor:2}));assert.equal(ledger.available({...s,process:{started_at:'new'}},u,k),null);
});
