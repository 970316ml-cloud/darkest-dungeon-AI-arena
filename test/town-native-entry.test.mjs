import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {createRpcSession} from '../src/rpc.mjs';
import {callTool,toolsFor} from '../src/tools.mjs';

test('default combat tools stay available and town sessions skip combat monitoring',async()=>{
  const defaultEngine={config:{},doctor:async()=>({ready:true})};
  const names=toolsFor(defaultEngine).map(tool=>tool.name);
  assert.ok(names.includes('dd_act')&&names.includes('dd_wait_player_turn'));
  assert.equal(names.some(name=>name.startsWith('dd_town_')),false);
  assert.deepEqual(await callTool(defaultEngine,'dd_status',{}),{ready:true});
  await assert.rejects(callTool(defaultEngine,'dd_town_native_state',{}),/Unknown tool/);
  assert.throws(()=>toolsFor({config:{town_backend:'naitve'}}),/Unknown town_backend/);
  assert.throws(()=>toolsFor({config:{town_native:{copy_id:'isolated'}}}),/Set town_backend explicitly/);
  const session=createRpcSession({config:{town_backend:'native'},startMonitoring(){assert.fail('combat monitor started');}});
  const hello=await session.handle({jsonrpc:'2.0',id:1,method:'initialize',params:{}});
  assert.match(hello.result.instructions,/dd_town_native_state/);
});

test('native stdio exposes ID actions, shares receipts between aliases, and rejects desktop input',{timeout:10000},async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'dd-town-native-entry-'));
  let child;
  t.after(async()=>{
    if(child&&child.exitCode===null&&child.signalCode===null){
      const closed=once(child,'close');
      child.stdin.end();
      await closed;
    }
    await rm(dir,{recursive:true,force:true});
  });
  const config=path.join(dir,'config.json');
  const write=(file,body)=>writeFile(path.join(dir,file),JSON.stringify(body));
  const hero={hero_file_data:{raw_data:{base_root:{'roster.building_name':''}}}};
  await Promise.all([
    write('config.json',{town_backend:'native',town_native:{copy_id:'entry',adapter:'contract-peer'},
      game_root:dir,save_dir:dir,dispatch_guard_dir:path.join(dir,'dispatch')}),
    write('.town-contract-copy.json',{copy_id:'entry'}),
    write('persist.game.json',{base_root:{estatename:'Entry'}}),
    write('persist.estate.json',{base_root:{wallet:[{type:'gold',amount:400}]}}),
    write('persist.roster.json',{base_root:{heroes:{'12':hero}}})
  ]);
  child=spawn(process.execPath,['src/server.mjs'],{
    cwd:new URL('..',import.meta.url),env:{...process.env,DD_MCP_CONFIG:config},
    stdio:['pipe','pipe','pipe'],windowsHide:true
  });
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  let id=0;
  async function request(method,params) {
    const seq=++id;
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:seq,method,params})+'\n');
    const line=await lines.next();
    assert.equal(line.done,false);
    const response=JSON.parse(line.value);
    assert.equal(response.id,seq);
    return response.result;
  }
  const call=(name,args={})=>request('tools/call',{name,arguments:args});
  await request('initialize',{protocolVersion:'2025-06-18'});
  const {tools}=await request('tools/list',{});
  assert.deepEqual(tools.map(tool=>tool.name).sort(),[
    'dd_town_native_combat_options','dd_town_native_operation','dd_town_native_receipt','dd_town_native_state','dd_town_native_treatment_quote',
    'dd_town_observe','dd_town_run'
  ]);
  assert.deepEqual(tools.find(tool=>tool.name==='dd_town_native_operation').inputSchema.properties
    .operation.oneOf.map(variant=>variant.properties.action.enum[0]).sort(),
    ['ack_town_event','buy','close_activity_log','close_embark','close_provision','close_stagecoach','close_upgrade_facility',
      'depart','equip_skill','finish_raid','open_embark','open_provision','open_stagecoach','open_upgrade_facility','party','party_slot','raid_ack_tutorial','raid_clear_obstacle','raid_combat_act','raid_cross_door','raid_feed_party','raid_take_loot','raid_use_torch','raid_walk_tile','recruit','rest','resume_raid','retreat_raid','return_to_town',
      'select_quest','select_upgrade_hero','treat','upgrade']);
  for(const [name,args] of [
    ['dd_town_bind',{}],['dd_town_run',{}],['dd_act',{}],['dd_bridge_attach',{}],
    ['dd_town_run',{steps:[{action:'open',building:'abbey'}],execute:true,run_id:'legacy'}],
    ['dd_town_observe',{source:'native',include_available_actions:'true'}],
    ['dd_town_observe',{source:'screen'}],['dd_town_observe',{source:'both'}],['dd_town_observe',{source:'save'}]
  ])assert.equal((await call(name,args)).isError,true);
  const envelope={state_token:'s1',operation_id:'party-1',execute:true};
  for(const operation of [
    {action:'party',hero_guids:['1','2','3']},{action:'party',hero_guids:['1','2','3','3']},
    {action:'rest',facility_id:'abbey',activity_id:'pray',hero_guid:'1'},
    {action:'buy',facility_id:'shop',item_id:'food',quantity:0},
    {action:'upgrade',facility_id:'guild',upgrade_id:''},
    {action:'equip_skill',hero_guid:'12',skill_id:'smite'},
    {action:'equip_skill',hero_guid:'12',skill_id:'smite',equipped:'false'},
    {action:'recruit',facility_id:'abbey',hero_guid:'48'}, {action:'recruit',facility_id:'stage_coach'},
    {action:'open_stagecoach',x:50}, {action:'close_stagecoach',facility_id:'stage_coach'},
    {action:'treat',facility_id:'sanitarium',activity_id:'treatment',seat_id:'1',hero_guid:'12',
      trait_id:'bad_gambler',mode:2,expected_cost:{gold:500,crest:1}},
    {action:'click',target:'button'}, {action:'open_embark',x:200}, {action:'select_quest',id:'a'},
    {action:'close_provision',x:200}, {action:'close_upgrade_facility'}, {action:'close_upgrade_facility',facility_id:'abbey'}
  ]) {
    const result=await call('dd_town_native_operation',{...envelope,operation});
    assert.equal(result.isError,true);
    assert.match(JSON.parse(result.content[0].text).error,/arguments\.operation/);
  }
  const inspect=args=>call('dd_town_observe',args);
  for(const args of [{source:'live'},{}]){
    const refused=await inspect(args);
    assert.equal(refused.isError,true);
    assert.match(JSON.parse(refused.content[0].text).error,/NATIVE_LIVE_STATE_REQUIRED/);
  }
  const before=(await inspect({source:'native',include_available_actions:true})).structuredContent;
  assert.equal(before.live,false);
  assert.ok(before.available_actions.actions.includes('party_slot'));
  assert.deepEqual(before.available_actions.party_eligible_guids,['12']);
  assert.deepEqual(before.available_actions.ranks,[1,2,3,4]);
  const run={backend:'game_command',run_id:'rank-3',state_token:before.state_token,
    steps:[{action:'party',hero:'12',slot:3}]};
  for(const invalid of [
    {...run,backend:'gui'},{...run,steps:[]},{...run,steps:[...run.steps,...run.steps]},
    {...run,steps:[{action:'click',target:'hero:12'}]},
    {...run,steps:[{action:'party',hero:'12',slot:5}]}
  ]) assert.equal((await call('dd_town_run',invalid)).isError,true);
  const preview=(await call('dd_town_run',run)).structuredContent;
  assert.equal(preview.status,'preview');
  assert.equal(preview.run_id,run.run_id);
  assert.deepEqual(preview.operation,{action:'party_slot',hero_guid:'12',slot:3});
  const receipt=(await call('dd_town_run',{...run,execute:true})).structuredContent;
  assert.equal(receipt.status,'confirmed');
  assert.equal(receipt.operation_id,run.run_id);
  assert.deepEqual(receipt.after_party,[null,null,'12',null]);
  const after=(await inspect({source:'native',include_available_actions:false})).structuredContent;
  assert.equal(Object.hasOwn(after,'available_actions'),false);
  assert.deepEqual(after.party.hero_guids,receipt.after_party);
  const queried=await call('dd_town_native_receipt',{operation_id:run.run_id});
  assert.deepEqual(queried.structuredContent,receipt);
  const canonical=await call('dd_town_native_operation',{
    operation_id:run.run_id,state_token:run.state_token,operation:preview.operation,execute:true
  });
  assert.deepEqual(canonical.structuredContent,receipt);
});
