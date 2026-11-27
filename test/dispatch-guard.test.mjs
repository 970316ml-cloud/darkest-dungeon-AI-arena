import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DispatchGuard} from '../src/dispatch-guard.mjs';
import {Engine} from '../src/engine.mjs';
import {isActionFailure} from '../src/tools.mjs';
const state=()=>({can_act:true,turn_token:'t',turn_sequence:'turn',actor_id:'1',process:{pid:1,started_at:'p',sha256:'h'},allies:[{id:'1',rank:1,actions_remaining:1,selected_skill:'hit',skills:[{id:'hit',usable:true,valid_target_ids:['2']}]}],enemies:[{id:'2',rank:1}],inventory:[]});
const action={turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'};
function engine(s,dir){const inputs=[];const e=new Engine({game_root:'.',dispatch_guard_dir:dir,input:{width:100,height:100,exe_sha256:'h',click_delay_ms:0,actors:{1:{skills:{hit:[0.3,0.8]}}},targets:{2:[0.7,0.5]}}},{call:async(cmd)=>{if(cmd==='info')return {window:{foreground:true,width:100,height:100}};inputs.push(cmd);throw Error('injected input failure');}});e.snapshot=async()=>structuredClone(s);return {e,inputs};}
test('dispatch persists across two independent Engine instances and blocks transport-failure replay',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dd-dispatch-'));
 try{const one=engine(state(),dir);assert.equal((await one.e.act(action)).status,'interrupted');assert.equal(one.inputs.length,1);
 const two=engine(state(),dir),r=await two.e.act(action);assert.equal(r.reason.code,'DUPLICATE_ACTION_PERSISTED');assert.equal(r.dispatched,false);assert.equal(two.inputs.length,0);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('sacrifice claim survives regenerated choice tokens but permits next party size',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dd-sacrifice-'));
 try{const s={...state(),round:4,interaction:{boss_id:'boss'}};new DispatchGuard(dir).claim(s,'choice-one',{},'sacrifice');assert.throws(()=>new DispatchGuard(dir).claim(s,'choice-two',{},'sacrifice'),/DUPLICATE_ACTION_PERSISTED/);s.allies.push({id:'3'});new DispatchGuard(dir).claim(s,'choice-three',{},'sacrifice');}finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('repeating an invalid-rank request never sends input, even if cached usable flag is wrong',async()=>{
 const s=state();s.allies[0].rank=4;s.allies[0].skills[0].parameters={launch:['12'],target:['1234']};const {e,inputs}=engine(s);
 for(let i=0;i<20;i++){const r=await e.act(action);assert.equal(r.reason.code,'ACTOR_RANK_INVALID');assert.equal(r.dispatched,false);}
 assert.equal(inputs.length,0);assert.equal(e.consumed.size,0);
});
test('input-ready flag during round-start animation never authorizes selection',async()=>{
 const {e,inputs}=engine(state());e.config.input.verify_target_phase=true;e.journal.phasePid=1;e.journal.phase='bs_before_start_round_stall';
 assert.equal((await e.act(action)).reason.code,'INPUT_PHASE_NOT_READY');assert.equal(inputs.length,0);
});
test('MCP failures are errors; ordinary wait timeouts are not',()=>{
 for(const status of ['rejected','unconfirmed','interrupted'])assert.equal(isActionFailure({status}),true);
 assert.equal(isActionFailure({status:'confirmed'}),false);assert.equal(isActionFailure({ready:false,timeout:true}),false);
});
test('observers share an in-progress read rather than adding full reads to the queue',async()=>{
 const e=new Engine({game_root:'.',backend:'win64-save-memory'},{close(){}});let reads=0,release;
 e.journal.pollLog=async()=>{};e.rawSnapshot=async()=>{reads++;await new Promise(r=>release=r);return {live:false,allies:[],enemies:[]};};
 const first=e.snapshot('memory');await new Promise(r=>setImmediate(r));const other=e.observeSnapshot('auto');release();await Promise.all([first,other]);assert.equal(reads,1);
});

test('read-only state and wait report existing dispatch claim without issuing another token or modifying claim',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dd-dispatch-state-'));
 try{
  const s={...state(),live:true,inbattle:true};const guard=new DispatchGuard(dir);const key=guard.claim(s,'t',action);const before=fs.readFileSync(path.join(dir,key+'.json'),'utf8');
  const e=new Engine({game_root:'.',backend:'win64-save-memory',dispatch_guard_dir:dir},{call(){throw Error('unexpected input');}});
  e.journal.pollLog=async()=>{};e.rawSnapshot=async()=>structuredClone(s);e.catalog.records=()=>[];
  const observed=await e.snapshot('memory');assert.equal(observed.can_act,false);assert.equal(observed.turn_token,null);assert.equal(observed.dispatch_state.action.skill_id,'hit');
  const wait=await e.waitTurn(null,100);assert.equal(wait.ready,false);assert.equal(wait.requires_attention,true);assert.equal(wait.reason,'DUPLICATE_ACTION_PERSISTED');
  assert.equal(fs.readFileSync(path.join(dir,key+'.json'),'utf8'),before);
  s.turn_sequence='next';const next=await e.snapshot('memory');assert.equal(next.can_act,true);assert.equal(next.dispatch_state.blocked,false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
