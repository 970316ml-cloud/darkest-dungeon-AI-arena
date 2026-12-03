import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {callTool} from '../src/tools.mjs';

const target = {activity_id:'treatment',seat_id:'1',hero_guid:'12'};
const choice = {trait_id:'bad_gambler',mode:2};
const assignment = {facility_id:'sanitarium',activity_id:target.activity_id,seat_id:target.seat_id};
const treatment = {...choice,trait_kind:'quirk'};
const intent = {action:'treat',...assignment,...target,...choice,expected_cost:{gold:750}};

async function fixture(t, change = {}) {
  const dir = await fs.mkdtemp(path.join(tmpdir(),'dd-town-treatment-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const seat = {id:'1',available:true,hero_guid:null,treatments:[]};
  const facilities = seat => [{id:'sanitarium',available:true,activities:[{id:'treatment',available:true,seats:[seat]}]}];
  const before = {source:'native-bridge',live:true,offline_copy:true,input_mode:'semantic_id',pid:21,
    copy_id:'treatment-test',game_root:dir,save_dir:dir,location:'town',pending_modal:null,
    estate_id:'estate-a',load_generation:'load-a',state_token:'provider-1',
    capabilities:['treatment_quote','treat'],wallet:{balances:{gold:2000,crest:3}},
    party:{hero_guids:[null,null,null,null]},roster:[{guid:'12',party_eligible:true,activity:null}],
    facilities:facilities(seat)};
  const after = {...before,state_token:'provider-2',wallet:{balances:{gold:1250,crest:3}},
    roster:[{guid:'12',party_eligible:false,activity:assignment}],
    facilities:facilities({...seat,available:false,hero_guid:'12',
      treatments:change.seatTreatment ?? [treatment]})};
  let state = before;
  const calls = [];
  const engine = {townPeer:true,config:{town_backend:'native',town_native:{adapter:'bridge',copy_id:before.copy_id,pid:before.pid},
    game_root:dir,save_dir:dir,dispatch_guard_dir:path.join(dir,'dispatch')},native:{async call(method,args) {
    calls.push({method,args});
    if (method === 'town_state') return state;
    if (method === 'town_treatment_quote') {
      const options = [{trait_id:choice.trait_id,trait_kind:'quirk',modes:[2]}];
      return {facility_id:'sanitarium',...target,estate_id:state.estate_id,load_generation:state.load_generation,
        state_token:state.state_token,options,
        ...(args.trait_id === undefined ? {} : {treatment,cost:{gold:750},eligible:true,affordable:true}),
        ...change.quote};
    }
    assert.equal(method,'town_apply');
    state = after;
    return {status:'applied',copy_id:before.copy_id,operation_id:args.operation_id,operation:args.operation,
      estate_id:before.estate_id,load_generation:before.load_generation,state_token:before.state_token,
      state_token_after:after.state_token,treatment,cost:{gold:750}};
  }}};
  const stateToken = (await callTool(engine,'dd_town_native_state',{})).state_token;
  return {calls,stateToken,
    quote: (fields={}) => callTool(engine,'dd_town_native_treatment_quote',{state_token:stateToken,...target,...fields}),
    operate: (operation=intent, execute=true) => callTool(engine,'dd_town_native_operation',
      {operation_id:'treatment-1',state_token:stateToken,operation,execute})};
}

test('treatment options and prices use the bound estate, generation and provider token', async t => {
  const client = await fixture(t);
  const options = await client.quote();
  assert.deepEqual(options.options,[{trait_id:'bad_gambler',trait_kind:'quirk',modes:[2]}]);
  assert.equal(options.state_token,client.stateToken);
  const first = client.calls.find(row => row.method === 'town_treatment_quote').args;
  assert.deepEqual(Object.fromEntries(['estate_id','load_generation','state_token'].map(key => [key,first[key]])),
    {estate_id:'estate-a',load_generation:'load-a',state_token:'provider-1'});
  assert.equal(Object.hasOwn(first,'trait_id'),false);
  assert.deepEqual((await client.quote(choice)).cost,{gold:750});
  await assert.rejects(client.quote({trait_id:'bad_gambler'}),/REQUIRES_TRAIT_AND_MODE/);
  await assert.rejects(client.quote({seat_id:'01'}),/INVALID_TREATMENT_SEAT_ID/);
  await assert.rejects(client.quote({state_token:'stale'}),/STALE_STATE_TOKEN/);
  assert.equal(client.calls.filter(row => row.method === 'town_treatment_quote').length,2);
  assert.equal(client.calls.some(row => row.method === 'town_apply'),false);

  const wrong = await fixture(t,{quote:{load_generation:'load-other'}});
  await assert.rejects(wrong.quote(choice),/QUOTE_IDENTITY_MISMATCH/);
});

test('treatment verifies the exact current quote before dispatch and reads back the booked trait', async t => {
  const client = await fixture(t);
  const preview = await client.operate(intent,false);
  assert.equal(preview.status,'preview');
  assert.deepEqual(preview.quoted_cost,{gold:750});
  assert.equal(client.calls.some(row => row.method === 'town_apply'),false);
  const confirmed = await client.operate();
  assert.equal(confirmed.status,'confirmed');
  assert.deepEqual(confirmed.effect.treatment,treatment);
  assert.deepEqual(confirmed.effect.activity_after,assignment);
  assert.deepEqual(confirmed.effect.wallet_after,{gold:1250,crest:3});
  assert.equal(confirmed.effect.seat_after.hero_guid,'12');
  assert.deepEqual(await client.operate(),confirmed);
  assert.equal(client.calls.filter(row => row.method === 'town_apply').length,1);

  const changed = await fixture(t);
  await assert.rejects(changed.operate({...intent,expected_cost:{gold:749}}),/TREATMENT_COST_CHANGED/);
  assert.equal(changed.calls.some(row => row.method === 'town_apply'),false);
  const wrongTrait = await fixture(t,{seatTreatment:[{...treatment,trait_id:'another_quirk'}]});
  const unresolved = await wrongTrait.operate();
  assert.equal(unresolved.status,'unconfirmed');
  assert.equal(unresolved.reason,'TOWN_TREATMENT_ASSIGNMENT_READBACK_MISMATCH');
});
