import {test} from 'node:test';
import assert from 'node:assert/strict';
import {skillTargets,moveOptions} from '../src/rules.mjs';
import {Engine} from '../src/engine.mjs';
import {parseDarkest} from '../src/catalog.mjs';
const hero=(id='1',rank=1)=>({id,rank,hp:50,effective_stats:{max_hp:100},live_buffs:[]});
const enemy=(id='2',rank=1)=>({id,rank,size:1,live_buffs:[]});
const skill=(p={})=>({id:'hit',parameters:{launch:['12'],target:['123'],...p}});
const flag=(stat_type,rule=0)=>({stat_type,rule,amount:1,is_false_rule:false});
test('launch rank, target rank, side and self rejection reasons are distinct',()=>{
 const h=hero(),e=enemy(),ally=hero('3',2);
 let r=skillTargets({...h,rank:4},skill(),[h,ally],[e]);assert.equal(r.rejection_reasons[0].code,'ACTOR_RANK_INVALID');assert.equal(r.usable,false);
 r=skillTargets(h,skill(),[h,ally],[{...e,rank:4}]);assert.equal(r.target_rejections['2'][0].code,'TARGET_RANK_INVALID');assert.equal(r.target_rejections['3'][0].code,'TARGET_SIDE_INVALID');
 r=skillTargets(h,skill({target:['@1234'],self_target_valid:['false']}),[h,ally],[e]);assert.equal(r.target_rejections['1'][0].code,'SELF_TARGET_FORBIDDEN');assert.deepEqual(r.valid_target_ids,['3']);
});
test('stealth blocks single target; ignore-stealth and area skills can select it',()=>{
 const h=hero(),e={...enemy(),live_buffs:[flag(43)]};
 assert.equal(skillTargets(h,skill(),[h],[e]).target_rejections['2'][0].code,'TARGET_STEALTHED');
 assert.deepEqual(skillTargets(h,skill({ignore_stealth:['True']}),[h],[e]).valid_target_ids,['2']);
 assert.deepEqual(skillTargets(h,skill({target:['~123']}),[h],[e]).valid_target_ids,['2']);
 e.live_buffs[0].rule=10;assert.equal(skillTargets(h,skill(),[h],[e]).target_rejections['2'][0].code,'CONDITION_UNVERIFIED');
 e.live_buffs=[{...flag(43),is_false_rule:true}];assert.deepEqual(skillTargets(h,skill(),[h],[e]).valid_target_ids,['2']);
});
test('guard redirects are refused unless skill bypasses guard',()=>{
 const h=hero(),e={...enemy(),live_buffs:[{...flag(27),amount:0}]};
 assert.equal(skillTargets(h,skill(),[h],[e]).target_rejections['2'][0].code,'TARGET_GUARDED');
 assert.deepEqual(skillTargets(h,skill({ignore_guard:['true']}),[h],[e]).valid_target_ids,['2']);
});
test('HP conditions parse even when adjacent to previous percentage',()=>{
 const [r]=parseDarkest('combat_skill: .id hit .crit 3%.required_performer_hp_range 0 0.40 .launch 12 .target 12');
 assert.deepEqual(r.fields.crit,['3%']);assert.deepEqual(r.fields.required_performer_hp_range,['0','0.40']);
 const h=hero();assert.equal(skillTargets(h,{parameters:r.fields},[h],[enemy()]).rejection_reasons[0].code,'HP_REQUIREMENT_NOT_MET');
 h.hp=40;assert.equal(skillTargets(h,{parameters:r.fields},[h],[enemy()]).usable,true);
});
test('unread usage, cooldown or mode deny rather than guess availability',()=>{
 const h=hero();for(const p of [{per_battle_limit:['1']},{per_turn_limit:['1']},{starting_cooldown:['2']},{valid_modes:['beast']}])assert.equal(skillTargets(h,skill(p),[h],[enemy()]).rejection_reasons[0].code,'CONDITION_UNVERIFIED');
 assert.equal(skillTargets({...h,live_mode:'human'},skill({valid_modes:['beast']}),[h],[enemy()]).rejection_reasons[0].code,'MODE_INVALID');
 const s={...skill({per_battle_limit:['1']}),live_conditions:{per_battle_limit:0}};assert.equal(skillTargets(h,s,[h],[enemy()]).rejection_reasons[0].code,'SKILL_USES_EXHAUSTED');
});
test('movement uses backward/forward distance, party edges, immobilization',()=>{
 const allies=[1,2,3,4].map((rank)=>hero(String(rank),rank)),definition={fields:{move:['2','1'],launch:['1234']}};
 assert.deepEqual(moveOptions(allies[1],definition,allies).valid_to_ranks,[1,3,4]);
 assert.deepEqual(moveOptions(allies[0],definition,allies).valid_to_ranks,[2,3]);
 assert.equal(moveOptions({...allies[0],live_immobilized:true},definition,allies).rejection_reasons[0].code,'ACTOR_IMMOBILIZED');
});
function engineHarness({keyboard=false,fallback=false,mismatch=false,moving=false,phase=true}={}){
 const h={...hero(),actions_remaining:1,selected_skill:null,skills:[{id:'hit',usable:true,valid_target_ids:['2'],requires_target:true}],move:{...moveOptions(hero(),{fields:{move:['2','2'],launch:['1234']}},[hero(),hero('3',2)]),requires_target:true}};
 const s={can_act:true,turn_token:'t',turn_sequence:1,actor_id:'1',process:{pid:1,sha256:'abc'},allies:[h,hero('3',2)],enemies:[enemy()],inventory:[]};
 const calls=[];
 const e=new Engine({game_root:'.',input:{exe_sha256:'abc',width:100,height:100,click_delay_ms:0,verify_selected_skill:true,verify_target_phase:true,selection_mode:keyboard?'keyboard_verified':'mouse',skill_keys:['1'],move_key:'5',selection_click_fallback:fallback,actors:{1:{skills:{hit:[0.2,0.8],move:[0.4,0.8]}}},targets:{2:[0.8,0.5],3:[0.5,0.5]}}},{call:async(command,a)=>{
  if(command==='info')return {window:{foreground:true,width:100,height:100}};
  calls.push({command,...a});
  if(command==='key'&&!mismatch||command==='click'&&a.y===0.8){h.selected_skill=moving?'move':'hit';e.journal.phase=phase?'bs_turn_select_targets':'bs_turn_select_skill';}
  if(command==='click'&&a.y===0.5){s.turn_sequence++;s.can_act=false;h.actions_remaining=0;if(moving)h.rank=2;}
 }});e.snapshot=async()=>structuredClone(s);e.journal.phase='bs_turn_select_skill';e.journal.phasePid=1;return {e,s,calls};
}
const act={turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'};
test('verified keyboard selects skill then only clicks target',async()=>{
 const {e,calls}=engineHarness({keyboard:true});assert.equal((await e.act(act)).status,'confirmed');assert.deepEqual(calls.map(x=>x.command),['key','click']);
});
test('failed keyboard selection falls back once before target',async()=>{
 const {e,calls}=engineHarness({keyboard:true,fallback:true,mismatch:true});assert.equal((await e.act(act)).status,'confirmed');assert.deepEqual(calls.map(x=>x.command),['key','click','click']);
});
test('correct skill ID without target-selection phase withholds target',async()=>{
 const {e,calls}=engineHarness({keyboard:true,phase:false});const result=await e.act(act);assert.equal(result.reason.code,'TARGET_SELECTION_NOT_READY');assert.equal(calls.length,1);
});
test('target stealth or invalid movement rejected before any input/token consumption',async()=>{
 const {e,s,calls}=engineHarness();s.allies[0].skills[0].target_rejections={'2':[{code:'TARGET_STEALTHED',message:'目标有潜行'}]};
 assert.equal((await e.act(act)).reason.code,'TARGET_STEALTHED');assert.equal((await e.move({turn_token:'t',actor_id:'1',to_rank:4})).reason.code,'MOVE_RANGE_INVALID');assert.equal(calls.length,0);assert.equal(e.consumed.size,0);
});
test('movement confirms destination rank and consumes action once',async()=>{
 const {e,calls}=engineHarness({keyboard:true,moving:true});const result=await e.move({turn_token:'t',actor_id:'1',to_rank:2});assert.equal(result.status,'confirmed');assert.equal(result.state.allies[0].rank,2);assert.deepEqual(calls.map(x=>x.command),['key','click']);assert(e.consumed.has('t'));
});
test('changed target conditions during selection stop before target click',async()=>{
 const {e,s,calls}=engineHarness();const snap=e.snapshot;let reads=0;e.snapshot=async()=>{if(++reads===4)s.allies[0].skills[0].target_rejections={'2':[{code:'TARGET_STEALTHED',message:'目标刚进入潜行'}]};return snap();};
 assert.equal((await e.act(act)).reason.code,'TARGET_STEALTHED');assert.equal(calls.length,1);
});
