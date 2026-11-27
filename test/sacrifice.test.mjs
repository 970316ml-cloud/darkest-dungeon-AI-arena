import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SacrificeGate} from '../src/sacrifice.mjs';
import {Engine} from '../src/engine.mjs';
const catalog={records:()=>[{kind:'skill',fields:{id:['kill_pill'],target:['1234'],effect:['kill_target'],is_user_selected_targets:['true']}}],effects:()=>[{parameters:{kill:['1']}}]};
const state=()=>({live:true,inbattle:true,can_act:false,round:3,process:{pid:1,started_at:'process',sha256:'hash'},turn_actor_id:'boss',turn_actor_side:'enemy',enemies:[{id:'boss',class_id:'ancestor_heart_D',selected_skill:'kill_pill',input_ready:true}],allies:[{id:'1',name:'chosen',rank:1,hp:25},{id:'2',name:'survivor',rank:2,hp:20}]});

test('wait returns an observed sacrifice before ordinary owner diagnostics',async()=>{
 const e=new Engine({game_root:'.',backend:'win64-save-memory'},{});
 e.observeSnapshot=async()=>({interaction:{type:'hero_sacrifice',can_select:false},battle_owner:{ready:false,side:'ally',phase:30,reason:'BATTLE_OWNER_NOT_IN_REMAINING_QUEUE'}});
 const r=await e.waitTurn(undefined,1);
 assert.equal(r.kind,'hero_sacrifice');assert.equal(r.ready,false);
});
test('sacrifice requires live boss skill, selection phase, enemy owner and kill definition',()=>{
 const gate=new SacrificeGate(),s=state();let x=gate.observe(s,'bs_turn_select_targets',catalog);
 assert.equal(x.type,'hero_sacrifice');assert.equal(x.can_select,true);assert.equal(x.irreversible,true);assert.equal(x.candidates.length,2);
 assert.equal(gate.observe(s,'bs_turn_select_targets',catalog).choice_token,x.choice_token);
 assert.equal(gate.observe({...s,turn_actor_side:'ally'},'bs_turn_select_targets',catalog),null);
 assert.equal(gate.observe(s,'bs_turn_do_skill',catalog),null);
 assert.equal(gate.observe({...s,live:false},'bs_turn_select_targets',catalog),null);
 assert.equal(gate.observe(s,null,catalog).status,'unverified');assert.equal(gate.observe(s,null,catalog).choice_token,null);
 assert.equal(gate.observe(s,'bs_turn_select_targets',{...catalog,effects:()=>[]}).can_select,false);
 assert.equal(gate.observe({...s,turn_actor_id:null,turn_actor_side:null},'bs_turn_select_targets',catalog).can_select,true);
 assert.equal(gate.observe({...s,enemies:s.enemies.map(u=>({...u,input_ready:false}))},'bs_turn_select_targets',catalog).can_select,false);
 gate.observe(s,'bs_save',catalog);assert.notEqual(gate.observe(s,'bs_turn_select_targets',catalog).choice_token,x.choice_token);
});
function harness({fail=false}={}){
 const s=state(),gate=new SacrificeGate();s.interaction=gate.observe(s,'bs_turn_select_targets',catalog);
 const calls=[];let clicked=false;
 const native={call:async(command,args)=>{if(command==='info')return {window:{foreground:true,width:100,height:100}};calls.push({command,args});clicked=true;if(fail)throw Error('input transport lost');}};
 const e=new Engine({game_root:'.',input:{exe_sha256:'hash',width:100,height:100,sacrifice_points:{2:[[0.4,0.5],[0.2,0.5]]},targets:{1:[0.9,0.5]}}},native);
 e.snapshot=async()=>clicked?{...s,interaction:null,allies:s.allies.filter(u=>u.id!=='1')}:structuredClone(s);
 return {e,s,calls};
}
test('ordinary skills and movement refuse sacrifice interaction',async()=>{
 const {e,calls}=harness();const r=await e.act({turn_token:'x',actor_id:'1',skill_id:'hit',target_id:'boss'});
 assert.equal(r.reason.code,'SACRIFICE_SELECTION_REQUIRED');assert.equal(calls.length,0);
 assert.equal((await e.move({turn_token:'x',actor_id:'1',to_rank:2})).reason.code,'SACRIFICE_SELECTION_REQUIRED');
});
test('wait returns explicit attention even without a normal player turn',async()=>{
 const {e}=harness();e.config.backend='win64-save-memory';const r=await e.waitTurn(null,1);assert.equal(r.kind,'hero_sacrifice');assert.equal(r.requires_attention,true);assert.equal(r.ready,true);
});
test('wrong choice token or hero rejects without input',async()=>{
 const {e,s,calls}=harness();assert.equal((await e.chooseSacrifice({choice_token:'old',hero_id:'1'})).reason.code,'STALE_CHOICE_TOKEN');
 assert.equal((await e.chooseSacrifice({choice_token:s.interaction.choice_token,hero_id:'absent'})).reason.code,'INVALID_SACRIFICE_HERO');assert.equal(calls.length,0);
});
test('ordinary battle coordinates are never reused for uncalibrated sacrifice camera',async()=>{
 const {e,s,calls}=harness();delete e.config.input.sacrifice_points;
 const r=await e.chooseSacrifice({choice_token:s.interaction.choice_token,hero_id:'1'});assert.equal(r.reason.code,'SACRIFICE_INPUT_NOT_CALIBRATED');assert.equal(calls.length,0);assert.equal(e.consumed.size,0);
});
test('sacrifice sends one click and returns a separate result with evidence and warning',async()=>{
 const {e,s,calls}=harness(),token=s.interaction.choice_token;
 const r=await e.chooseSacrifice({choice_token:token,hero_id:'1'});assert.equal(r.status,'confirmed');assert.equal(r.action,'hero_sacrifice');assert.equal(r.evidence.hero_removed_from_battle,true);assert.equal(r.do_not_retry,true);assert.equal(calls.length,1);assert.equal(calls[0].command,'click');assert(e.consumed.has(token));
 assert.equal(e.journal.view().steps.at(-1).kind,'sacrifice_result');assert.equal(calls[0].args.x,0.4);
 const retry=await e.chooseSacrifice({choice_token:token,hero_id:'1'});assert.equal(retry.status,'rejected');assert.equal(calls.length,1);
});
test('transport failure after dispatch prohibits retry and records uncertain result',async()=>{
 const {e,s,calls}=harness({fail:true});const r=await e.chooseSacrifice({choice_token:s.interaction.choice_token,hero_id:'1'});
 assert.equal(r.status,'interrupted');assert.equal(r.dispatched,true);assert.equal(r.do_not_retry,true);assert.equal(calls.length,1);assert.equal(e.journal.view().steps.at(-1).outcome,'interrupted');
});
