import test from 'node:test';
import assert from 'node:assert/strict';
import {Engine} from '../src/engine.mjs';

test('uncalibrated bridge rejects an action before reads, input, or turn claim',async()=>{
  const calls=[];
  const native={call:async(...args)=>{calls.push(args);throw Error('unexpected native call');}};
  const engine=new Engine({game_root:'.',input:{execution_backend:'sdl_bridge',bridge_verified:false}},native);
  const result=await engine.act({turn_token:'old-plan',actor_id:'1',skill_id:'attack',target_id:'2'});
  assert.equal(result.status,'rejected');assert.equal(result.dispatched,false);
  assert.equal(result.reason.code,'BRIDGE_INPUT_NOT_VERIFIED');
  assert.equal(engine.consumed.size,0);assert.deepEqual(calls,[]);
});

test('bridge unavailable never falls back to system input',async()=>{
  const calls=[];
  const native={call:async(command)=>{calls.push(command);return {ready:false,hook_active:false};}};
  const input={execution_backend:'sdl_bridge',bridge_verified:true};
  const engine=new Engine({game_root:'.',input},native);
  await assert.rejects(engine.preflightBackend(input),/BRIDGE_NOT_READY/);
  assert.deepEqual(calls,['bridge_probe']);assert.equal(engine.consumed.size,0);
});

test('bridge lifecycle cannot run concurrently with an in-flight action',async()=>{
  const calls=[];
  const engine=new Engine({game_root:'.'}, {call:async(command)=>calls.push(command)});
  engine.busy=true;
  const result=await engine.bridge('bridge_detach');
  assert.equal(result.status,'rejected');assert.equal(result.reason.code,'ACTION_BUSY');assert.deepEqual(calls,[]);
});

test('semantic selection requires its own calibration before any native call',async()=>{
 const calls=[];
 const engine=new Engine({game_root:'.',input:{execution_backend:'sdl_bridge',bridge_verified:true,skill_selection_backend:'game_command',game_skill_selection_verified:false}},{call:async c=>calls.push(c)});
 const r=await engine.act({turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'});
 assert.equal(r.status,'rejected');assert.equal(r.reason.code,'SEMANTIC_SELECTION_NOT_VERIFIED');assert.equal(engine.consumed.size,0);assert.deepEqual(calls,[]);
});

test('auto-attach only handles explicitly absent or disabled bridges and pins the build',async()=>{
 const calls=[],input={execution_backend:'sdl_bridge',bridge_verified:true,bridge_auto_attach:true,bridge_calibration:{abi:3,dll_sha256:'calibrated'}};
 const engine=new Engine({game_root:'.',input},{call:async c=>{calls.push(c);return c==='bridge_probe'?{ready:false,reason:'BRIDGE_NOT_HOOKED'}:{ready:true,abi:3,dll_sha256:'calibrated'};}});
 await engine.preflightBackend(input);assert.deepEqual(calls,['bridge_probe','bridge_attach']);
 calls.length=0;engine.native.call=async c=>{calls.push(c);return {ready:true,abi:3,dll_sha256:'new-uncalibrated-build'};};
 await assert.rejects(engine.preflightBackend(input),/BRIDGE_CALIBRATION_MISMATCH/);assert.deepEqual(calls,['bridge_probe']);assert.equal(engine.consumed.size,0);
});

test('explicit detach cannot be silently reversed by automatic attach in the same session',async()=>{
 const calls=[],input={execution_backend:'sdl_bridge',bridge_verified:true,bridge_auto_attach:true,bridge_calibration:{abi:3,dll_sha256:'calibrated'}};
 const engine=new Engine({game_root:'.',input},{call:async c=>{calls.push(c);return c==='bridge_detach'?{ready:false}:{ready:true,abi:3,dll_sha256:'calibrated'};}});
 await engine.bridge('bridge_detach');await assert.rejects(engine.preflightBackend(input),/BRIDGE_DISABLED_BY_USER/);assert.deepEqual(calls,['bridge_detach']);
 await engine.bridge('bridge_attach');await engine.preflightBackend(input);assert.deepEqual(calls,['bridge_detach','bridge_attach','bridge_probe']);
});

function semanticHarness({selected=false,fail=false,targets=false,failTarget=false,party=false,changed=false,targetRejection=null}={}){
 const actor={id:'1',class_id:'hero',rank:1,actions_remaining:1,selected_skill:selected?'hit':null,skills:[{id:'hit',usable:true,valid_target_ids:party?['1']:['2'],targeting_mode:party?'whole_party':'single',requires_target:true}]};
 const state={can_act:true,turn_token:'t',turn_sequence:1,actor_id:'1',process:{pid:1,sha256:'abc'},allies:[actor],enemies:[{id:'2',rank:1}],inventory:[]};
 const calls=[],input={exe_sha256:'abc',width:100,height:100,click_delay_ms:0,execution_backend:'sdl_bridge',bridge_verified:true,skill_selection_backend:'game_command',game_skill_selection_verified:true,bridge_calibration:{abi:3,dll_sha256:'calibrated'},verify_target_phase:true,targets:{2:[0.7,0.5]}};
 if(targets){Object.assign(input,{target_selection_backend:'game_command',game_target_confirmation_verified:true});delete input.targets;delete input.width;delete input.height;}
 let engine;
 const native={call:async(command,args)=>{
  if(command==='info')return {window:{foreground:true,width:100,height:100}};
  calls.push({command,...args});
  if(command==='bridge_probe')return {ready:true,semantic_skill_selection:true,semantic_target_confirmation:targets,abi:3,dll_sha256:'calibrated'};
  if(command==='select_skill'){if(fail)throw Error('BRIDGE_INPUT_GAME_REJECTED');actor.selected_skill=changed?'move':args.skill_id;engine.journal.phase='bs_turn_select_targets';}
  if(command==='select_skill'&&targetRejection)actor.skills[0].target_rejections={'2':[targetRejection]};
  if(command==='confirm_target'&&failTarget)throw Error('BRIDGE_INPUT_TARGET_NOT_LEGAL');
  if(command==='click'||command==='confirm_target'){state.can_act=false;state.turn_sequence=2;actor.actions_remaining=0;}
 }};
 engine=new Engine({game_root:'.',input},native);engine.snapshot=async()=>structuredClone(state);engine.catalog.records=()=>[];
 engine.journal.phase=selected?'bs_turn_select_targets':'bs_turn_select_skill';engine.journal.phasePid=1;
 return {engine,calls};
}

test('skill by ID works without hotbar coordinates and only target uses an internal mouse event',async()=>{
 const {engine,calls}=semanticHarness();
 const r=await engine.act({turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'});
 assert.equal(r.status,'confirmed');assert.deepEqual(calls.map(c=>c.command),['bridge_probe','select_skill','click']);
 assert.equal(calls[1].actor_id,'1');assert.equal(calls[1].skill_id,'hit');assert.equal(calls[2].backend,'sdl_bridge');
});

test('already-selected skill never dispatches another skill selection',async()=>{
 const {engine,calls}=semanticHarness({selected:true});
 const r=await engine.act({turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'});
 assert.equal(r.status,'confirmed');assert.deepEqual(calls.map(c=>c.command),['bridge_probe','click']);
});

test('semantic refusal withholds target and never falls back to key or system click',async()=>{
 const {engine,calls}=semanticHarness({fail:true});
 const r=await engine.act({turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'});
 assert.equal(r.status,'interrupted');assert.equal(r.do_not_retry,true);assert.deepEqual(calls.map(c=>c.command),['bridge_probe','select_skill']);
});


test('ID target confirmation executes without dimensions or target coordinates',async()=>{
 const {engine,calls}=semanticHarness({targets:true});
 const r=await engine.act({turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'});
 assert.equal(r.status,'confirmed');assert.deepEqual(calls.map(c=>c.command),['bridge_probe','select_skill','confirm_target']);
 const target=calls.at(-1);assert.equal(target.actor_id,'1');assert.equal(target.skill_id,'hit');assert.equal(target.target_id,'2');assert.equal(target.target_verified,true);
 assert.equal(target.x,undefined);assert.equal(target.y,undefined);assert.equal(target.width,undefined);assert.equal(target.height,undefined);
});

test('whole-party semantic action anchors on active actor even when requested target is absent',async()=>{
 const {engine,calls}=semanticHarness({targets:true,party:true});
 const r=await engine.act({turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'empty-slot'});
 assert.equal(r.status,'confirmed');assert.equal(calls.at(-1).command,'confirm_target');assert.equal(calls.at(-1).target_id,'1');
});

test('target refusal does not fall back or release the physical-turn claim',async()=>{
 const {engine,calls}=semanticHarness({targets:true,failTarget:true});
 const action={turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'};
 const r=await engine.act(action);assert.equal(r.status,'interrupted');assert.equal(r.do_not_retry,true);assert.match(r.error,/TARGET_NOT_LEGAL/);
 const dispatched=calls.length;const again=await engine.act(action);assert.equal(again.status,'rejected');assert.equal(calls.length,dispatched);
 assert.deepEqual(calls.map(c=>c.command),['bridge_probe','select_skill','confirm_target']);
});

test('manual selection changes withhold semantic target confirmation',async()=>{
 const {engine,calls}=semanticHarness({targets:true,changed:true});
 const r=await engine.act({turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'});
 assert.equal(r.status,'interrupted');assert.equal(r.do_not_retry,true);assert.deepEqual(calls.map(c=>c.command),['bridge_probe','select_skill']);
});

test('semantic targets require independent calibration before reads or claims',async()=>{
 const {engine,calls}=semanticHarness({targets:true});engine.config.input.game_target_confirmation_verified=false;
 const r=await engine.act({turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'});
 assert.equal(r.status,'rejected');assert.equal(r.reason.code,'SEMANTIC_TARGET_NOT_VERIFIED');assert.equal(engine.consumed.size,0);assert.deepEqual(calls,[]);
});

test('bridge without target capability rejects before dispatch',async()=>{
 const {engine}=semanticHarness({targets:true});const calls=[];
 engine.native.call=async command=>{calls.push(command);return {ready:true,semantic_skill_selection:true,abi:3,dll_sha256:'calibrated'};};
 await assert.rejects(engine.preflightBackend(engine.config.input),/BRIDGE_TARGET_UNAVAILABLE/);assert.equal(engine.consumed.size,0);assert.deepEqual(calls,['bridge_probe']);
});

for(const code of ['TARGET_STEALTHED','TARGET_RANK_INVALID'])test(`fresh ${code} after selection withholds ID target confirmation`,async()=>{
 const {engine,calls}=semanticHarness({targets:true,targetRejection:{code,message:code}});
 const r=await engine.act({turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'});
 assert.equal(r.status,'interrupted');assert.equal(r.reason.code,code);assert.equal(r.do_not_retry,true);assert.deepEqual(calls.map(c=>c.command),['bridge_probe','select_skill']);
});

for(const code of ['WINDOW_NOT_VISIBLE_TO_HELPER','WINDOW_CLIENT_RECT_FAILED','WINDOW_SESSION_MISMATCH'])test(`${code} is rejected before token claim or any bridge input`,async()=>{
 const {engine,calls}=semanticHarness({targets:true});const original=engine.native.call;
 engine.native.call=async(command,args)=>command==='info'?{window:{valid:false,width:null,height:null,foreground:false,error:{code,message:'window unavailable'}}}:original(command,args);
 const r=await engine.act({turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'});
 assert.equal(r.status,'rejected');assert.equal(r.dispatched,false);assert.equal(r.reason.code,code);assert.equal(engine.consumed.size,0);assert.deepEqual(calls,[]);
});
for(const [window,code] of [[{foreground:true,width:0,height:0},'WINDOW_CLIENT_AREA_EMPTY'],[{valid:true,foreground:true,minimized:true,width:100,height:100},'WINDOW_MINIMIZED']])test(`${code} cannot bypass window validation through coordinate-free skill input`,async()=>{
 const {engine,calls}=semanticHarness({targets:true});const original=engine.native.call;
 engine.native.call=async(command,args)=>command==='info'?{window}:original(command,args);
 const r=await engine.act({turn_token:'t',actor_id:'1',skill_id:'hit',target_id:'2'});
 assert.equal(r.reason.code,code);assert.equal(r.dispatched,false);assert.equal(engine.consumed.size,0);assert.deepEqual(calls,[]);
});
