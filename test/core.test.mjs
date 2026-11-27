import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hash,decodeDson} from '../src/dson.mjs';
import {parseDarkest,Catalog} from '../src/catalog.mjs';
import {Engine,put} from '../src/engine.mjs';
import {initiative,statValue} from '../src/win64.mjs';
import {enemyResistances,compactState,skillTargets} from '../src/rules.mjs';
import {validate,tools} from '../src/tools.mjs';
function fixture(){
 const parts=[Buffer.from('base_root\0'),Buffer.from('current_hp\0\0\0\0'),Buffer.alloc(4),Buffer.from('alive\0'),Buffer.from([1])];
 parts[2].writeFloatLE(23.5);const data=Buffer.concat(parts),b=Buffer.alloc(64+16+36+data.length);
 b.writeUInt32LE(0xb101);b.writeUInt32LE(64,8);b.writeUInt32LE(16,16);b.writeUInt32LE(1,20);b.writeUInt32LE(64,24);b.writeUInt32LE(3,44);b.writeUInt32LE(80,48);b.writeUInt32LE(data.length,56);b.writeUInt32LE(116,60);b.writeInt32LE(-1,64);b.writeUInt32LE(2,72);b.writeUInt32LE(2,76);
 for(const[i,name,off,obj]of [[0,'base_root',0,true],[1,'current_hp',10,false],[2,'alive',28,false]]){b.writeInt32LE(hash(name),80+i*12);b.writeUInt32LE(off,84+i*12);b.writeUInt32LE(((name.length+1)<<2)|(obj?1:0),88+i*12);}data.copy(b,116);return b;
}
test('binary DSON hierarchy, float, boolean and corrupt input',()=>{
 const b=fixture(),r=decodeDson(b);assert.equal(r.base_root.current_hp,23.5);assert.equal(r.base_root.alive,true);
 assert.throws(()=>decodeDson(b.subarray(0,b.length-1)),/Truncated/);b[116]=0;assert.throws(()=>decodeDson(b),/hash/);
});
test('Darkest parser preserves quoted multi-word effect and multi-target ranks',()=>{
 const [r]=parseDarkest('combat_skill: .id "ballad" .level 4 .target @~1234 .effect "Embolden Team 5" "Finale Song"');
 assert.deepEqual(r.fields.effect,['Embolden Team 5','Finale Song']);assert.deepEqual(r.fields.target,['@~1234']);
});
test('skill purchase code is zero-based; selection order is preserved',()=>{
 const c=new Catalog('.');c.records=()=>['first','second'].flatMap(id=>[0,1,2,3,4].map(level=>({kind:'combat_skill',raw:id,fields:{id:[id],level:[String(level)]},file:'fixture'})));c.effects=()=>[];
 const purchases=[{is_purchased:true,instance_number:7,tree_id:hash('hero.second'),requirement_code:'4'}];
 const skills=c.selectedSkills('hero',{second:0,first:0},7,purchases);assert.deepEqual(skills.map(s=>[s.id,s.level]),[['second',4],['first',0]]);
});
test('empty self-target field does not swallow next property; self target is explicit',()=>{
 const [r]=parseDarkest('combat_skill: .id "sway" .launch 321 .target  .is_crit_valid True .effect "Aegis"');
 assert.deepEqual(r.fields.target,[]);assert.deepEqual(r.fields.is_crit_valid,['True']);
 const u={id:'1'};assert.equal(skillTargets(u,{parameters:r.fields},[u],[]).requires_target,true);
});
test('stat contributions include additive, multiplicative, clamp',()=>{
 const vec=a=>{const b=Buffer.alloc(a.length*4);a.forEach((x,i)=>b.writeFloatLE(x,i*4));return b;};
 assert.equal(statValue(vec([6,9,4]),vec([0]),-20,999),19);
 assert.equal(statValue(vec([0.5,0.4]),vec([0.5]),0,0.8),0.8);
});
test('initiative sorts IEEE floats, not integer ids; bonus entries preserved',()=>{
 const f=n=>{const b=Buffer.alloc(4);b.writeFloatLE(n);return b.readInt32LE();};
 const q=initiative({initiative:{heroes:{0:{roster_guid:4,initiative:f(7)},1:{roster_guid:4,initiative:f(9),is_bonus:true}},monsters:{0:{battle_guid:8,initiative:f(8)}}}});
 assert.deepEqual(q.map(x=>x.id),['4','8','4']);assert.equal(q[0].is_bonus,true);
});
test('resistance conditional rule stays unknown',()=>{
 const u={base_stats:[{kind:'stats',parameters:{stun_resist:['50%']}}],status:{buff_group:{0:{stat_type:11,stat_sub_type:'stun',rule:0,amount:0.2}}}};
 assert.equal(enemyResistances(u).stun.value,0.7);u.status.buff_group[0].rule=5;assert.equal(enemyResistances(u).stun.value,null);
});
test('binding path blocks prototype pollution',()=>{assert.throws(()=>put({},'__proto__.polluted',1));const s={};put(s,'allies.0.hp',12);assert.equal(s.allies[0].hp,12);});
test('tool argument checks reject invalid types and unexpected keys',()=>{
 const s=tools.find(t=>t.name==='dd_act').inputSchema;assert.throws(()=>validate({turn_token:123},s));assert.throws(()=>validate({unknown:true},tools[0].inputSchema));
});
function actionEngine() {
 let state={can_act:true,turn_token:'t',turn_sequence:1,actor_id:'1',process:{pid:123,sha256:'abc'},allies:[{id:'1',actions_remaining:1,skills:[{id:'hit',usable:true,valid_target_ids:['2']}]}],enemies:[{id:'2'}],inventory:[]};
 const sent=[];
 const native={call:async(command,a)=>{if(command==='info')return {window:{foreground:true,width:100,height:100}};sent.push(a);if(sent.length===2)state={...state,can_act:false,turn_token:null,turn_sequence:2,allies:state.allies.map(u=>({...u,actions_remaining:0}))};return {sent:true};}};
 const e=new Engine({game_root:'.',input:{exe_sha256:'abc',width:100,height:100,click_delay_ms:0,actors:{1:{skills:{hit:[0.2,0.8]}}},targets:{2:[0.8,0.5]}}},native);
 e.snapshot=async()=>structuredClone(state);return {e,sent};
}
const action={turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'};
test('stale or wrong actor never sends input',async()=>{const{e,sent}=actionEngine();assert.equal((await e.act({...action,turn_token:'old'})).reason.code,'STALE_TURN_TOKEN');assert.equal((await e.act({...action,actor_id:'9'})).reason.code,'WRONG_ACTOR');assert.equal(sent.length,0);});
test('one skill dispatch is confirmed and its token cannot be replayed',async()=>{
 const{e,sent}=actionEngine();const result=await e.act(action);assert.equal(result.status,'confirmed');assert.equal(sent.length,2);assert(e.consumed.has('t'));assert.equal((await e.act(action)).status,'rejected');assert.equal(sent.length,2);
});
test('unknown dispatch outcome stops without retry',async()=>{
 const{e,sent}=actionEngine();e.native.call=async(command)=>{if(command==='info')return {window:{foreground:true,width:100,height:100}};sent.push(command);throw Error('injected transport failure');};
 const result=await e.act(action);assert.equal(result.status,'interrupted');assert.equal(result.do_not_retry,true);assert.equal(sent.length,1);
});
test('wrong selected skill withholds target click and prevents replay',async()=>{
 const {e,sent}=actionEngine();e.config.input.verify_selected_skill=true;
 const result=await e.act(action);assert.equal(result.status,'interrupted');assert.match(result.error,/INPUT_SKILL_MISMATCH/);assert.equal(sent.length,1);assert(e.consumed.has('t'));
});
test('large enemies occupy every covered target rank and use its center point',()=>{
 const e=new Engine({game_root:'.',input:{skill_points:[[0.1,0.8]],enemy_points:[[0.6,0.5],[0.7,0.5],[0.8,0.5]]}});
 e.catalog.records=()=>[{kind:'display',fields:{size:['2']}}];
 const allies=[{id:'1',skills:[{id:'hit'}]}],enemies=[{id:'2',class_id:'big',rank:1,size:2}];
 assert.deepEqual(e.inputLayout({allies,enemies}).targets['2'],[0.6499999999999999,0.5]);
 assert.deepEqual(skillTargets(allies[0],{parameters:{launch:['1'],target:['2']}},allies,enemies).valid_target_ids,['2']);
});
test('background desktop is rejected before token consumption',async()=>{
 const{e,sent}=actionEngine();e.native.call=async()=>({window:{foreground:false}});assert.equal((await e.act(action)).reason.code,'GAME_NOT_FOREGROUND');assert.equal(sent.length,0);assert(!e.consumed.has('t'));
});
test('compact state removes entire roster raw data',()=>{const s=compactState({raw:{secret:'large'},allies:[{id:'1',raw:{x:1}}],enemies:[]});assert(!('raw'in s));assert(!('raw'in s.allies[0]));});
test('supply live buff confirmation permits skill despite stale disk count',async()=>{
 let state={can_act:true,turn_token:'t',turn_sequence:1,actor_id:'1',process:{pid:1,sha256:'abc',started_at:'now'},raw:{'persist.raid.json':{battle:{seed:5}}},allies:[{id:'1',actions_remaining:1,buff_revision:'before',skills:[{id:'hit',usable:true,valid_target_ids:['2']}]}],enemies:[{id:'2'}],inventory:[{slot:0,id:'holy_water',amount:6,usable:true,valid_target_ids:['1']}]};
 let leftClicks=0;const calls=[];
 const native={call:async(command,a)=>{if(command==='info')return {window:{foreground:true,width:100,height:100}};calls.push(a.button);if(a.button==='right')state.allies[0].buff_revision='after';else if(++leftClicks===2){state.turn_sequence=2;state.can_act=false;state.allies[0].actions_remaining=0;}return {sent:true};}};
 const e=new Engine({game_root:'.',input:{exe_sha256:'abc',width:100,height:100,click_delay_ms:0,supply_mode:'right_click',inventory:{0:[0.5,0.8]},actors:{1:{skills:{hit:[0.2,0.8]}}},targets:{1:[0.1,0.4],2:[0.8,0.5]}}},native);e.snapshot=async()=>structuredClone(state);
 const result=await e.act({...action,supply:{slot:0,target_id:'1'}});assert.equal(result.status,'confirmed');assert.deepEqual(calls,['right','left','left']);assert.equal(e.inventoryCorrections.get(0).amount,5);
});
