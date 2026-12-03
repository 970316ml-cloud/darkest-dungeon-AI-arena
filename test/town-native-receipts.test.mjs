import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Engine} from '../src/engine.mjs';
import {createRpcSession} from '../src/rpc.mjs';
import {callTool} from '../src/tools.mjs';

const heroes=['10','20','30','40'];
const order=['40','10','30','20'];

async function fixture(t) {
  const dir=await fs.mkdtemp(path.join(await fs.realpath(tmpdir()),'dd-town-receipts-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const save=path.join(dir,'profile');
  await fs.mkdir(save);
  const write=(name,data)=>fs.writeFile(path.join(save,name),JSON.stringify(data));
  const writeRoster=guids=>write('persist.roster.json',{base_root:{heroes:Object.fromEntries(
    guids.map(guid=>[guid,{hero_file_data:{raw_data:{base_root:{'roster.building_name':''}}}}])
  )}});
  await Promise.all([
    write('.town-contract-copy.json',{copy_id:'receipt-test'}),
    write('persist.game.json',{base_root:{estatename:'Fixture'}}),
    write('persist.estate.json',{base_root:{wallet:[{type:'gold',amount:5000}]}}),
    writeRoster(heroes)
  ]);
  const config={town_backend:'native',town_native:{adapter:'contract-peer',copy_id:'receipt-test'},
    game_root:dir,save_dir:save,dispatch_guard_dir:path.join(dir,'dispatch')};
  const open=async()=>{
    const engine=new Engine(config);
    t.after(()=>engine.close());
    const session=createRpcSession(engine);
    let id=0;
    const request=async(method,params)=>(await session.handle({jsonrpc:'2.0',id:++id,method,params})).result;
    await request('initialize',{protocolVersion:'2025-06-18'});
    const tool=async(name,args={})=>{
      const response=await request('tools/call',{name,arguments:args});
      assert.ok(response.structuredContent,response.content?.[0]?.text);
      return response.structuredContent;
    };
    const state=()=>tool('dd_town_native_state');
    const before=await state();
    assert.equal(before.live,false);
    assert.equal(before.source,'contract-peer');
    const operation={operation_id:'test-formation',state_token:before.state_token,
      operation:{action:'party',hero_guids:order},execute:true};
    return {engine,state,before,
      execute:()=>tool('dd_town_native_operation',operation),
      query:()=>tool('dd_town_native_receipt',{operation_id:operation.operation_id})};
  };
  return {open,writeRoster};
}

// All commands go to the real subprocess. Discarding a returned apply reply models
// response loss after commit, without replacing the provider's state or receipt.
function watch(engine,{dropApply=false}={}) {
  const call=engine.native.call.bind(engine.native);
  const commands=[];
  engine.native.call=async(name,args)=>{
    commands.push(name);
    const reply=await call(name,args);
    if(dropApply&&name==='town_apply') {
      assert.equal(reply.status,'applied');
      throw Error('TEST_REPLY_LOST_AFTER_APPLY');
    }
    return reply;
  };
  return commands;
}

async function loseReply(client) {
  const commands=watch(client.engine,{dropApply:true});
  const result=await client.execute();
  assert.equal(result.status,'unconfirmed');
  assert.equal(result.reason,'TEST_REPLY_LOST_AFTER_APPLY');
  return commands;
}

test('lost apply reply is settled by its provider receipt and an independent party read',async t=>{
  const {open}=await fixture(t);
  const client=await open();
  const commands=await loseReply(client);
  const mark=commands.length;
  const recovered=await client.query();
  assert.equal(recovered.status,'confirmed');
  assert.deepEqual(recovered.after_party,order);
  assert.deepEqual(recovered.wallet_after,{gold:5000});
  assert.deepEqual(commands.slice(mark),['town_receipt','town_state']);
  assert.deepEqual((await client.state()).party.hero_guids,order);
  assert.deepEqual(await client.execute(),recovered);
  assert.equal(commands.filter(n=>n==='town_apply').length,1);
});

test('a later roster revision cannot confirm an older receipt with an identical party and wallet',async t=>{
  const {open,writeRoster}=await fixture(t);
  const client=await open();
  const commands=await loseReply(client);
  const applied=await client.state();
  await writeRoster([...heroes,'50']);
  const reread=await client.state();
  assert.notEqual(reread.state_token,applied.state_token);
  assert.deepEqual(reread.party,applied.party);
  assert.deepEqual(reread.wallet,applied.wallet);
  const result=await client.query();
  assert.equal(result.status,'unconfirmed');
  assert.equal(result.reason,'STATE_CHANGED_SINCE_PROVIDER_RECEIPT');
  assert.equal((await client.execute()).status,'unconfirmed');
  assert.equal(commands.filter(n=>n==='town_apply').length,1);
});

test('a provider reload between its receipt and independent observation leaves the operation unconfirmed',async t=>{
  const {open}=await fixture(t);
  const old=await open();
  const oldCommands=await loseReply(old);
  const fresh=await open();
  const newCommands=watch(fresh.engine);
  assert.notEqual(old.before.load_generation,fresh.before.load_generation);
  const previous=old.engine.native;
  const call=previous.call.bind(previous);
  previous.call=async(name,args)=>{
    const reply=await call(name,args);
    if(name==='town_receipt') {
      previous.close();
      old.engine.native=fresh.engine.native;
    }
    return reply;
  };
  const result=await old.query();
  assert.equal(result.status,'unconfirmed');
  assert.equal(result.reason,'ESTATE_RELOADED_BEFORE_VERIFICATION');
  const replay=await old.execute();
  assert.equal(replay.status,'unconfirmed');
  assert.equal(oldCommands.filter(n=>n==='town_apply').length,1);
  assert.equal(newCommands.filter(n=>n==='town_apply').length,0);
});

test('simultaneous submissions of the same ID issue a single native apply',async t=>{
  const {open}=await fixture(t);
  const client=await open();
  const commands=watch(client.engine);
  const results=await Promise.all(Array.from({length:12},()=>client.execute()));
  assert.ok(results.every(r=>['confirmed','unconfirmed'].includes(r.status)));
  assert.ok(results.some(r=>r.status==='confirmed'));
  assert.equal(commands.filter(n=>n==='town_apply').length,1);
  assert.equal((await client.query()).status,'confirmed');
  assert.deepEqual((await client.state()).party.hero_guids,order);
});

async function navigationFixture(t, beforeState, afterState, receiptToken, receiptFields = {}, combatOptions) {
  const dir=await fs.mkdtemp(path.join(tmpdir(),'dd-town-back-navigation-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const common={copy_id:'back',game_root:dir,save_dir:dir,pid:21,source:'native-bridge',live:true,
    offline_copy:true,input_mode:'semantic_id',estate_id:'estate',load_generation:'load',pending_modal:null,
    roster:heroes.map(guid=>({guid,party_eligible:true})),party:{hero_guids:order},wallet:{balances:{gold:400,crest:5}}};
  const after={...common,capabilities:[],state_token:'2',...afterState};
  let state={...common,state_token:'1',...beforeState};
  const commands=[];
  const engine={townPeer:true,config:{town_backend:'native',town_native:{adapter:'bridge',copy_id:'back',pid:21},
    game_root:dir,save_dir:dir,dispatch_guard_dir:path.join(dir,'dispatch')},native:{async call(name,args) {
    commands.push(name);
    if (name === 'town_state') return state;
    if (name === 'town_combat_options') return {estate_id:state.estate_id,load_generation:state.load_generation,
      state_token:state.state_token,turn:state.raid_battle,...combatOptions};
    assert.equal(name,'town_apply');
    state=after;
    return {copy_id:'back',estate_id:'estate',load_generation:'load',operation_id:args.operation_id,
      operation:args.operation,status:'applied',state_token:args.state_token,state_token_after:receiptToken ?? after.state_token,
      ...receiptFields};
  }}};
  const before=await callTool(engine,'dd_town_native_state',{});
  return {commands,run:(operation,execute)=>callTool(engine,'dd_town_run',{
    backend:'game_command',run_id:'back-step',state_token:before.state_token,steps:[operation],execute
  })};
}

test('combat previews live legal targets and binds a confirmed action to the original turn', async t=>{
  const operation={action:'raid_combat_act',hero_guid:'40',round:1,initiative_cursor:0,skill_id:'absolution',
    target_guid:'40',target_kind:'hero'};
  const hero={kind:'hero',guid:'40'};
  const battle={phase_code:29,round:1,initiative_cursor:0,current_actor:hero,selected_actor:hero};
  const before={location:'raid',raid_battle:battle,capabilities:[operation.action]};
  const after={location:'raid',state_token:'3',raid_battle:{...battle,initiative_cursor:1}};
  const resolved={...battle,phase_code:31};
  const client=await navigationFixture(t,before,after,'2',{raid_battle:resolved},
    {skill_id:operation.skill_id,skill_ids:[operation.skill_id],targets:[hero]});
  await assert.rejects(()=>client.run({...operation,round:2},true),/RAID_COMBAT_TURN_CHANGED/);
  await assert.rejects(()=>client.run({...operation,target_kind:'monster'},true),/RAID_COMBAT_TARGET_NOT_LEGAL/);
  assert.equal((await client.run(operation,false)).status,'preview');
  assert.equal(client.commands.includes('town_apply'),false);
  const receipt=await client.run(operation,true);
  assert.equal(receipt.status,'confirmed');
  assert.deepEqual(receipt.effect.target,hero);
  assert.equal(receipt.effect.native_resolution.phase_code,31);
  assert.equal(receipt.effect.raid_battle.initiative_cursor,1);
  assert.equal(client.commands.filter(name=>name==='town_apply').length,1);
  const targeted=await navigationFixture(t,{...before,raid_battle:{...battle,phase_code:30}},
    after,'2',{raid_battle:resolved},{skill_id:operation.skill_id,skill_ids:[operation.skill_id],
      selected_skill_id:operation.skill_id,targets:[hero]});
  assert.equal((await targeted.run(operation,true)).status,'confirmed');
  const differentSelection=await navigationFixture(t,{...before,raid_battle:{...battle,phase_code:30}},
    after,'2',{raid_battle:resolved},{skill_id:operation.skill_id,skill_ids:[operation.skill_id],
      selected_skill_id:'manacles',targets:[hero]});
  await assert.rejects(()=>differentSelection.run(operation,true),/RAID_COMBAT_SELECTED_SKILL_CHANGED/);
  assert(!differentSelection.commands.includes('town_apply'));
});

test('retreat requires the exact current quest outside combat and verifies its unsuccessful results', async t=>{
  const quest={id:'plot_tutorial_crypts',dungeon:'crypts'};
  const operation={action:'retreat_raid',quest_id:quest.id};
  const before={location:'raid',quest,capabilities:[operation.action],raid_navigation:{in_battle:false}};
  const raid_result={page:0,quest_completed:false,can_return:true};
  const after={location:'raid_results',raid_result};
  const client=await navigationFixture(t,before,after,undefined,{quest,raid_result});
  await assert.rejects(()=>client.run({...operation,quest_id:'other'},true),/TOWN_RETREAT_REQUIRES_ACTIVE_QUEST_OUTSIDE_BATTLE/);
  assert.equal((await client.run(operation,false)).status,'preview');
  const fighting=await navigationFixture(t,{...before,raid_navigation:{in_battle:true}},after,undefined,{quest,raid_result});
  await assert.rejects(()=>fighting.run(operation,true),/TOWN_RETREAT_REQUIRES_ACTIVE_QUEST_OUTSIDE_BATTLE/);
  assert.equal(fighting.commands.includes('town_apply'),false);
  assert.equal(client.commands.includes('town_apply'),false);
  const confirmed=await client.run(operation,true);
  assert.equal(confirmed.status,'confirmed');
  assert.deepEqual(confirmed.effect,{location:'raid_results',quest,raid_result});
  const mismatch=await navigationFixture(t,before,{...after,raid_result:{...raid_result,quest_completed:true}},
    undefined,{quest,raid_result});
  const receipt=await mismatch.run(operation,true);
  assert.equal(receipt.status,'unconfirmed');
  assert.equal(receipt.reason,'TOWN_RETREAT_RESULTS_READBACK_MISMATCH');
});

test('raid tutorial acknowledgement binds the offered topic and reads back closure during combat', async t=>{
  const operation={action:'raid_ack_tutorial',tutorial_id:'afflicted'};
  const quest={id:'plot_tutorial_crypts'};
  const tutorial={id:'afflicted',can_acknowledge:true};
  const before={location:'raid',quest,pending_modal:'raid_tutorial',raid_tutorial:tutorial,
    raid_battle:{phase_code:34},capabilities:[operation.action]};
  const after={location:'raid',quest,state_token:'3',raid_tutorial:null,raid_battle:{phase_code:29}};
  const client=await navigationFixture(t,before,after,'2');
  await assert.rejects(()=>client.run({...operation,tutorial_id:'other'},true),/TOWN_RAID_TUTORIAL_MISMATCH/);
  assert.equal((await client.run(operation,false)).status,'preview');
  assert(!client.commands.includes('town_apply'));
  const result=await client.run(operation,true);
  assert.equal(result.status,'confirmed');
  assert.deepEqual(result.effect,{tutorial_id:'afflicted',pending_modal:null});
  const stillOpen=await navigationFixture(t,before,{...after,pending_modal:'raid_tutorial',raid_tutorial:tutorial});
  const uncertain=await stillOpen.run(operation,true);
  assert.equal(uncertain.reason,'TOWN_RAID_TUTORIAL_READBACK_MISMATCH');
});

test('feeding in a hunger encounter binds the live quote and verifies exact food consumption', async t=>{
  const operation={action:'raid_feed_party',area_id:42,tile:4,expected_food:4};
  const quest={id:'plot_tutorial_crypts'};
  const food={type:'provision',id:'',amount:8};
  const position={area_id:42,tile:4,interaction_pending:true};
  const before={location:'raid',quest,pending_modal:'raid_hunger',raid_navigation:position,supplies:{items:[food]},
    raid_hunger:{area_id:42,tile:4,food_required:4,can_feed:true},capabilities:[operation.action]};
  const after={location:'raid',quest,raid_navigation:{...position,interaction_pending:false},raid_hunger:null,
    supplies:{items:[{...food,amount:4}]}};
  const client=await navigationFixture(t,before,after,'2',{food_used:4});
  await assert.rejects(()=>client.run({...operation,expected_food:5},true),/TOWN_RAID_HUNGER_MISMATCH/);
  assert.equal((await client.run(operation,false)).status,'preview');
  assert(!client.commands.includes('town_apply'));
  assert.deepEqual((await client.run(operation,true)).effect,{area_id:42,tile:4,food_used:4});
  const wrongBag=await navigationFixture(t,before,{...after,supplies:before.supplies},'2',{food_used:4});
  assert.equal((await wrongBag.run(operation,true)).reason,'TOWN_RAID_HUNGER_READBACK_MISMATCH');
});

test('victory only dispatches for the current completed quest and verifies a winning result', async t=>{
  const quest={id:'plot_tutorial_crypts',dungeon:'crypts'};
  const operation={action:'finish_raid',quest_id:quest.id};
  const before={location:'raid',quest,raid_quest_completed:true,capabilities:[operation.action],
    raid_navigation:{in_battle:false}};
  const raid_result={page:0,quest_completed:true,advances_week:true,can_return:true};
  const after={location:'raid_results',raid_result};
  const client=await navigationFixture(t,before,after,undefined,{quest,raid_result});
  await assert.rejects(()=>client.run({...operation,quest_id:'other'},true),/TOWN_VICTORY_REQUIRES_COMPLETED_QUEST/);
  const incomplete=await navigationFixture(t,{...before,raid_quest_completed:false},after,undefined,{quest,raid_result});
  await assert.rejects(()=>incomplete.run(operation,true),/TOWN_VICTORY_REQUIRES_COMPLETED_QUEST/);
  assert(!incomplete.commands.includes('town_apply'));
  assert.equal((await client.run(operation,false)).status,'preview');
  assert(!client.commands.includes('town_apply'));
  assert.deepEqual((await client.run(operation,true)).effect,{location:'raid_results',quest,raid_result});
  const loss={...raid_result,quest_completed:false};
  const mismatch=await navigationFixture(t,before,{...after,raid_result:loss},undefined,{quest,raid_result:loss});
  assert.equal((await mismatch.run(operation,true)).reason,'TOWN_VICTORY_RESULTS_READBACK_MISMATCH');
});

test('using a torch requires a live offer and verifies the light and exact inventory change', async t=>{
  const operation={action:'raid_use_torch'};
  const quest={id:'plot_tutorial_crypts'};
  const torch={type:'supply',id:'torch',amount:2};
  const position={area_id:42,tile:4};
  const before={location:'raid',quest,raid_navigation:position,supplies:{items:[torch]},
    raid_torch:{light:74,amount:2,can_use:true},capabilities:[operation.action]};
  const after={location:'raid',quest,raid_navigation:position,supplies:{items:[{...torch,amount:1}]},
    raid_torch:{light:99,amount:1,can_use:true}};
  const client=await navigationFixture(t,before,after,'2',{torches_used:1});
  const unavailable=await navigationFixture(t,{...before,raid_torch:{...before.raid_torch,can_use:false}},after);
  await assert.rejects(()=>unavailable.run(operation,true),/TOWN_RAID_TORCH_NOT_AVAILABLE/);
  assert(!unavailable.commands.includes('town_apply'));
  assert.equal((await client.run(operation,false)).status,'preview');
  assert.deepEqual((await client.run(operation,true)).effect,{torches_used:1,light_before:74,light_after:99});
  const wrongBag=await navigationFixture(t,before,{...after,supplies:before.supplies},'2',{torches_used:1});
  assert.equal((await wrongBag.run(operation,true)).reason,'TOWN_RAID_TORCH_READBACK_MISMATCH');
});

test('obstacle clearing requires the offered method and confirms the tile and exact shovel use', async t=>{
  const quest={id:'plot_tutorial_crypts'};
  const operation={action:'raid_clear_obstacle',area_id:42,tile:2,method:'shovel'};
  const position={area_id:42,tile:2,in_battle:false,obstacle_present:true,interaction_pending:true};
  const shovel={type:'supply',id:'shovel',amount:1};
  const gold={type:'gold',id:'',amount:500};
  const before={location:'raid',quest,capabilities:[operation.action],raid_navigation:position,
    raid_obstacle:{area_id:42,tile:2,methods:['shovel','bare_hands']},supplies:{items:[gold,shovel]}};
  const cleared={...position,obstacle_present:false,interaction_pending:false};
  const after={location:'raid',quest,raid_navigation:cleared,raid_obstacle:null,supplies:{items:[gold]}};
  const client=await navigationFixture(t,before,after,undefined,{shovels_used:1,raid_navigation:cleared});
  await assert.rejects(()=>client.run({...operation,tile:3},true),/TOWN_RAID_OBSTACLE_NOT_AVAILABLE/);
  assert.equal((await client.run(operation,false)).status,'preview');
  assert(!client.commands.includes('town_apply'));
  assert.equal((await client.run(operation,true)).effect.shovels_used,1);
  const stillBlocked=await navigationFixture(t,before,{...after,raid_navigation:{...cleared,obstacle_present:true}},
    undefined,{shovels_used:1,raid_navigation:cleared});
  assert.equal((await stillBlocked.run(operation,true)).reason,'TOWN_RAID_OBSTACLE_READBACK_MISMATCH');
  const hands=await navigationFixture(t,before,{...after,supplies:before.supplies,pending_modal:'raid_tutorial',
    raid_tutorial:{id:'heart_attack',can_acknowledge:true}},
    undefined,{shovels_used:0,raid_navigation:cleared});
  assert.equal((await hands.run({...operation,method:'bare_hands'},true)).effect.shovels_used,0);
});

test('raid loot confirms only the observed items added to the bag and leaves the estate wallet alone', async t=>{
  const operation={action:'raid_take_loot'};
  const quest={id:'plot_tutorial_crypts'};
  const loot={type:'gold',id:'',amount:1750};
  const before={location:'raid',quest,capabilities:[operation.action],raid_navigation:{in_battle:false},
    supplies:{items:[{...loot,amount:50}]},raid_loot:{can_collect:true,items:[loot]}};
  const supplies={items:[{...loot,amount:1800}]};
  const after={location:'raid',quest,supplies,raid_loot:null};
  const client=await navigationFixture(t,before,after,undefined,{collected:[loot],supplies});
  const receipt=await client.run(operation,true);
  assert.equal(receipt.status,'confirmed');
  assert.deepEqual(receipt.effect,{collected:[loot],supplies});
  const partial=await navigationFixture(t,before,{...after,supplies:{items:[{...loot,amount:150}]}},
    undefined,{collected:[loot],supplies});
  const refused=await partial.run(operation,true);
  assert.equal(refused.status,'unconfirmed');
  assert.equal(refused.reason,'TOWN_RAID_LOOT_READBACK_MISMATCH');
});

test('door crossing only dispatches the current live offer and reads back its destination', async t=>{
  const operation={action:'raid_cross_door',target_area_id:42,target_tile:5};
  const offer={from_area_id:10,target_area_id:42,target_tile:5};
  const position={source:'native-bridge',area_id:42,tile:5,in_battle:false,door_transition_pending:false};
  const quest={id:'plot_tutorial_crypts'};
  const before={location:'raid',quest,capabilities:[operation.action],raid_door_offers:[offer],
    raid_navigation:{...position,area_id:10,tile:1}};
  const after={location:'raid',quest,state_token:'3',raid_navigation:position};
  const receiptFields={raid_door_offer:offer,raid_navigation:position};
  const client=await navigationFixture(t,before,after,'2',receiptFields);
  await assert.rejects(()=>client.run({...operation,target_tile:6},true),/TOWN_RAID_DOOR_NOT_OFFERED/);
  assert.equal(client.commands.includes('town_apply'),false);
  const receipt=await client.run(operation,true);
  assert.equal(receipt.status,'confirmed');
  assert.deepEqual(receipt.effect,{location:'raid',quest,raid_navigation:position,from_area_id:10});
  const encounter={...position,in_battle:true};
  const battle=await navigationFixture(t,before,{...after,raid_navigation:encounter},'2',receiptFields);
  assert.deepEqual((await battle.run(operation,true)).effect.raid_navigation,encounter);
  const mismatch=await navigationFixture(t,before,{...after,raid_navigation:{...position,tile:6}},'2',receiptFields);
  const uncertain=await mismatch.run(operation,true);
  assert.equal(uncertain.status,'unconfirmed');
  assert.equal(uncertain.reason,'TOWN_RAID_DOOR_READBACK_MISMATCH');
});

test('saved raid resume verifies the same quest, supplies and party after leaving the loading screen', async t=>{
  const operation={action:'resume_raid'};
  const quest={id:'plot_tutorial_crypts'};
  const supplies={items:[{type:'provision',id:'',amount:8}]};
  const before={location:'raid_loading',quest,supplies,capabilities:[operation.action]};
  const after={location:'raid',quest,supplies};
  const client=await navigationFixture(t,before,after,'2',{quest,supplies});
  assert.equal((await client.run(operation,false)).status,'preview');
  const receipt=await client.run(operation,true);
  assert.equal(receipt.status,'confirmed');
  assert.deepEqual(receipt.effect.quest,quest);
  assert.deepEqual(receipt.effect.supplies,supplies);
  assert(!Object.hasOwn(receipt.effect,'quest_instance_id'));
});

test('hallway movement only accepts a ready adjacent tile and confirms stationary arrival', async t=>{
  const operation={action:'raid_walk_tile',area_id:42,target_tile:1};
  const quest={id:'plot_tutorial_crypts'};
  const position={source:'native-bridge',area_kind:'corridor',area_id:42,tile:1,in_battle:false,moving:false};
  const before={location:'raid',quest,capabilities:[operation.action],raid_navigation:{...position,tile:0},
    raid_walk_offers:[{area_id:42,from_tile:0,target_tile:1}]};
  const after={location:'raid',quest,raid_navigation:position};
  const client=await navigationFixture(t,before,after,undefined,{raid_navigation:position,interrupted:false});
  await assert.rejects(()=>client.run({...operation,target_tile:2},true),/TOWN_RAID_WALK_NOT_OFFERED/);
  assert.equal(client.commands.includes('town_apply'),false);
  const receipt=await client.run(operation,true);
  assert.equal(receipt.status,'confirmed');
  assert.deepEqual(receipt.effect,{location:'raid',raid_navigation:position,from_tile:0,interrupted:false});
  const moving=await navigationFixture(t,before,{...after,raid_navigation:{...position,moving:true}},
    undefined,{raid_navigation:position,interrupted:false});
  const uncertain=await moving.run(operation,true);
  assert.equal(uncertain.status,'unconfirmed');
  assert.equal(uncertain.reason,'TOWN_RAID_WALK_READBACK_MISMATCH');
});

test('closing provision settles only after exact native refund, party, quest and both inventory clears', async t=>{
  const operation={action:'close_provision'};
  const before={location:'provision',capabilities:[operation.action],
    quests:{selected_instance_id:'offer'},supplies:{refund:{gold:75}}};
  const after={location:'embark',quests:before.quests,provision_inventories_cleared:true,wallet:{balances:{gold:475,crest:5}}};
  for (const [expected, override] of [
    [null,{}],
    ['TOWN_PROVISION_REFUND_READBACK_MISMATCH',{wallet:{balances:{gold:474,crest:5}}}],
    ['TOWN_PROVISION_CLEAR_READBACK_MISMATCH',{provision_inventories_cleared:false}],
    ['TOWN_NAVIGATION_PARTY_READBACK_MISMATCH',{party:{hero_guids:heroes}}],
    ['TOWN_NAVIGATION_QUEST_READBACK_MISMATCH',{quests:{selected_instance_id:'other-offer'}}]
  ]) {
    const client=await navigationFixture(t,before,{...after,...override});
    const preview=await client.run(operation,false);
    assert.deepEqual(preview.quoted_refund,{gold:75});
    assert.equal(client.commands.filter(name=>name==='town_apply').length,0);
    const result=await client.run(operation,true);
    if (expected) {
      assert.equal(result.status,'unconfirmed');
      assert.equal(result.reason,expected);
    } else {
      assert.equal(result.status,'confirmed');
      assert.deepEqual(result.effect,{location:'embark',actual_refund:{gold:75},provision_inventories_cleared:true});
    }
    assert.equal(client.commands.filter(name=>name==='town_apply').length,1);
  }
});

test('closing embark and the selected upgrade facility confirms same wallet and stable destination', async t=>{
  const operation={action:'close_upgrade_facility',facility_id:'blacksmith'};
  const before={location:'town',capabilities:[operation.action],facilities:[{id:'blacksmith',panel_state:'active',can_close:true}]};
  const after={location:'town',facilities:[{id:'blacksmith',panel_state:'closed',can_close:false}]};
  const building=await navigationFixture(t,before,after);
  await assert.rejects(()=>building.run({...operation,facility_id:'guild'},true),/TOWN_UPGRADE_FACILITY_CLOSE_UNAVAILABLE/);
  const confirmed=await building.run(operation,true);
  assert.equal(confirmed.status,'confirmed');
  assert.deepEqual(confirmed.effect,{location:'town',facility_id:'blacksmith'});

  const embark=await navigationFixture(t,{location:'embark',capabilities:['close_embark']},
    {location:'town',party:{hero_guids:[null,null,null,null]}});
  const town=await embark.run({action:'close_embark'},true);
  assert.equal(town.status,'confirmed');
  assert.deepEqual(town.effect,{location:'town'});
});

test('training hero selection waits for its own ready quotes across a scene revision', async t=>{
  const operation={action:'select_upgrade_hero',facility_id:'guild',hero_guid:'20'};
  const panel={id:'guild',available:true,panel_state:'active',selectable_hero_guids:heroes};
  const before={location:'town',capabilities:[operation.action],facilities:[{...panel,selected_hero_guid:'10'}]};
  for (const [selected,ready,reason] of [
    ['20',true,undefined],['10',true,'TOWN_UPGRADE_SELECTED_HERO_MISMATCH'],['20',false,'TOWN_UPGRADE_QUOTES_AWAITING_READBACK']
  ]) {
    const client=await navigationFixture(t,before,{location:'town',state_token:'3',
      facilities:[{...panel,selected_hero_guid:selected,quotes_observed:ready}]},'2');
    const receipt=await client.run(operation,true);
    assert.equal(receipt.status,reason ? 'unconfirmed' : 'confirmed');
    assert.equal(receipt.reason,reason);
  }
});

test('stagecoach navigation and recruitment use semantic IDs and independent readback', async t=>{
  const facility={id:'stage_coach',available:true,roster_capacity:{used:4,limit:9},
    candidates:[{guid:'48',name:'Gilan',class_id:'abomination'},{guid:'49',class_id:'plague_doctor'}]};
  const closed={...facility,panel_state:'closed',can_open:true};
  const active={...facility,panel_state:'active',can_close:true,can_recruit:true};
  const open=await navigationFixture(t,{location:'town',capabilities:['open_stagecoach'],facilities:[closed]},
    {location:'town',facilities:[active]});
  assert.deepEqual((await open.run({action:'open_stagecoach'},true)).effect,
    {location:'town',facility_id:'stage_coach',panel_state:'active'});
  const before={location:'town',capabilities:['recruit'],facilities:[active]};
  const after={location:'town',roster:[...heroes.map(guid=>({guid,party_eligible:true})),
    {...facility.candidates[0],party_eligible:true}],
  facilities:[{...active,candidates:[facility.candidates[1]]}]};
  const recruit={action:'recruit',facility_id:'stage_coach',hero_guid:'48'};
  const success=await navigationFixture(t,before,after);
  await assert.rejects(()=>success.run({...recruit,hero_guid:'44'},true),/stagecoach candidate/);
  assert.equal((await success.run(recruit,false)).status,'preview');
  const receipt=await success.run(recruit,true);
  assert.equal(receipt.status,'confirmed');
  assert.deepEqual(receipt.effect,{hero_guid:'48',hero_name:'Gilan',class_id:'abomination',
    roster_count_before:4,roster_count_after:5,actual_cost:{},
    wallet_before:{gold:400,crest:5},wallet_after:{gold:400,crest:5}});
  assert.deepEqual(await success.run(recruit,true),receipt);
  assert.equal(success.commands.filter(command=>command==='town_apply').length,1);

  const shifted=await navigationFixture(t,before,{...after,state_token:'3'},'2');
  assert.deepEqual((await shifted.run(recruit,true)).effect,receipt.effect);
  const stale=await navigationFixture(t,before,{...after,state_token:'3',facilities:[active]},'2');
  const staleReceipt=await stale.run(recruit,true);
  assert.equal(staleReceipt.status,'unconfirmed');
  assert.match(staleReceipt.reason,/candidate list readback/);
  const charged=await navigationFixture(t,before,{...after,wallet:{balances:{gold:399,crest:5}}});
  const chargedReceipt=await charged.run(recruit,true);
  assert.equal(chargedReceipt.status,'unconfirmed');
  assert.match(chargedReceipt.reason,/Wallet readback/);

  const close=await navigationFixture(t,{location:'town',capabilities:['close_stagecoach'],facilities:[active]},
    {location:'town',facilities:[closed]});
  assert.deepEqual((await close.run({action:'close_stagecoach'},true)).effect,
    {location:'town',facility_id:'stage_coach',panel_state:'closed'});
});

test('event recruitment binds the offered candidate to its open event and confirms no debit', async t=>{
  const hero={guid:'64',name:'Event recruit',class_id:'shieldbreaker'};
  const event={id:'town_event',available:true,panel_state:'active',can_recruit:true,candidates:[hero]};
  const operation={action:'recruit',facility_id:'town_event',hero_guid:hero.guid};
  const before={location:'town',pending_modal:'town_event',capabilities:['recruit'],facilities:[event]};
  const after={...before,roster:[...heroes.map(guid=>({guid,party_eligible:true})),{...hero,party_eligible:true}],
    facilities:[{...event,can_recruit:false,candidates:[]}]};
  const client=await navigationFixture(t,before,after);
  const hidden=await navigationFixture(t,{...before,pending_modal:null},after);
  await assert.rejects(()=>hidden.run(operation,true),/TOWN_EVENT_NOT_PRESENT/);
  assert(!hidden.commands.includes('town_apply'));
  await assert.rejects(()=>client.run({...operation,hero_guid:'63'},true),/town event candidate/);
  const result=await client.run(operation,true);
  assert.equal(result.status,'confirmed');
  assert.equal(result.effect.hero_guid,hero.guid);
  assert.deepEqual(result.effect.wallet_after,result.effect.wallet_before);
});

test('departure receipts keep verified live raid position and accept prior observations without it', async t=>{
  const quest={id:'plot_tutorial_crypts',dungeon:'crypts',map_name:'tutorial_crypts'};
  const supplies={items:[{type:'provision',id:'',amount:8}]};
  const before={location:'provision',capabilities:['depart'],
    quests:{offers:[{...quest,instance_id:'0:plot_tutorial_crypts'}],selected_instance_id:'0:plot_tutorial_crypts'},supplies};
  const after={location:'raid',quest,supplies};
  const legacy=await navigationFixture(t,before,after);
  const previous=await legacy.run({action:'depart'},true);
  assert.equal(previous.status,'confirmed');
  assert(!Object.hasOwn(previous.effect,'raid_navigation'));

  const position={source:'native-bridge',area_id:1215262578,tile:1,in_battle:false};
  const current=await navigationFixture(t,before,{...after,raid_navigation:position,
    state_token:'3',capabilities:['retreat_raid']},'2',{raid_navigation:position});
  const receipt=await current.run({action:'depart'},true);
  assert.equal(receipt.status,'confirmed');
  assert.deepEqual(receipt.effect.raid_navigation,position);

  const invalid=await navigationFixture(t,before,{...after,raid_navigation:{...position,tile:1.5}});
  const uncertain=await invalid.run({action:'depart'},true);
  assert.equal(uncertain.status,'unconfirmed');
  assert.equal(uncertain.reason,'TOWN_RAID_NAVIGATION_READBACK_INVALID');

  const moved=await navigationFixture(t,before,{...after,state_token:'3',raid_navigation:{...position,tile:2}},
    '2',{raid_navigation:position});
  const movedReceipt=await moved.run({action:'depart'},true);
  assert.equal(movedReceipt.status,'unconfirmed');
  assert.equal(movedReceipt.reason,'TOWN_RAID_NAVIGATION_READBACK_MISMATCH');
});
