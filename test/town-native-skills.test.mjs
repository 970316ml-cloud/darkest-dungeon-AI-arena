import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {callTool} from '../src/tools.mjs';

const original = ['opened_vein', 'pistol_shot', 'grape_shot_blast', 'take_aim'];
const baseWallet = {balances:{gold:3335, crest:20}};
const baseParty = {hero_guids:['1','2',null,null]};
const skills = [...original, 'wicked_slice', 'point_blank_shot', 'forced_skill'];
const setSkill = (skill, equipped) => ({action:'equip_skill', hero_guid:'2', skill_id:skill, equipped});

function hero(selected) {
  return {guid:'2', party_eligible:true, selected_combat_skills:selected, combat_skill_options:{
    slot_limit:4, slots_used:selected.length,
    choices:skills.map(id => ({id, learned:id !== 'point_blank_shot', manually_selectable:id !== 'forced_skill',
      can_equip:id !== 'point_blank_shot' && id !== 'forced_skill' && !selected.includes(id) && selected.length < 4}))
  }};
}

async function fixture(t, {mutateObservation, mutateReceipt, loseReply = false} = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'dd-town-skill-contract-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const common = {copy_id:'skill-fixture', game_root:dir, save_dir:dir, pid:23, source:'native-bridge',
    live:true, offline_copy:true, input_mode:'semantic_id', estate_id:'estate', load_generation:'generation'};
  let state = {...common, location:'town', pending_modal:null, state_token:'1', capabilities:['equip_skill'],
    roster:[{guid:'1', party_eligible:true}, hero(original)], party:baseParty, wallet:baseWallet};
  const commands = [];
  const journal = new Map();
  const engine = {townPeer:true, config:{town_backend:'native', town_native:{adapter:'bridge', copy_id:common.copy_id, pid:23},
    game_root:dir, save_dir:dir, dispatch_guard_dir:path.join(dir, 'dispatch')}, native:{async call(name, args) {
    commands.push(name);
    if (name === 'town_state') return structuredClone(state);
    if (name === 'town_receipt') return journal.get(args.operation_id);
    assert.equal(name, 'town_apply');
    const {operation} = args;
    const before = state.roster[1].selected_combat_skills;
    const after = before.includes(operation.skill_id) === operation.equipped ? before : operation.equipped ?
      [...before, operation.skill_id] : before.filter(id => id !== operation.skill_id);
    state = {...state, roster:[state.roster[0], hero(after)],
      state_token:after === before ? state.state_token : String(Number(state.state_token) + 1)};
    const receipt = {...common, status:'applied', operation, operation_id:args.operation_id, state_token:args.state_token,
      state_token_after:state.state_token, selected_combat_skills_before:before, selected_combat_skills_after:after};
    if (mutateObservation) state = mutateObservation(state);
    if (mutateReceipt) mutateReceipt(receipt);
    journal.set(args.operation_id, receipt);
    if (loseReply) throw Error('TEST_ORIGINAL_REPLY_LOST');
    return receipt;
  }}};
  const observe = () => callTool(engine, 'dd_town_observe', {source:'live'});
  const run = async (operation, execute, operationId = 'skill-op') => {
    const before = await observe();
    return callTool(engine, 'dd_town_run', {backend:'game_command', run_id:operationId,
      state_token:before.state_token, steps:[operation], execute});
  };
  return {run, observe, commands,
    receipt:operation_id => callTool(engine, 'dd_town_native_receipt', {operation_id})};
}

test('the native entry previews both directions and keeps ordered skills and wallet in confirmed effects', async t => {
  const {run, observe, commands} = await fixture(t);
  const unequip = setSkill('pistol_shot', false);
  const removed = ['opened_vein', 'grape_shot_blast', 'take_aim'];
  assert.deepEqual((await run(unequip, false)).quoted_cost, {});
  assert(!commands.includes('town_apply'));
  const receipt = await run(unequip, true, 'remove');
  assert.equal(receipt.status, 'confirmed');
  assert.deepEqual(receipt.effect.selected_combat_skills_before, original);
  assert.deepEqual(receipt.effect.selected_combat_skills_after, removed);
  assert.deepEqual(receipt.wallet_after, baseWallet.balances);

  const equip = setSkill('wicked_slice', true);
  const added = [...removed, 'wicked_slice'];
  assert.deepEqual((await run(equip, false)).quoted_cost, {});
  assert.deepEqual((await run(equip, true, 'add')).effect.selected_combat_skills_after, added);
  assert.deepEqual((await observe()).roster[1].selected_combat_skills, added);

  const beforeNoop = await observe();
  const noop = await run(equip, true, 'already-equipped');
  assert.equal(noop.status, 'confirmed');
  assert.equal(noop.state_token_after, beforeNoop.state_token);
});

test('locked, forced, and fifth-slot skills fail before dispatch', async t => {
  const {run, commands} = await fixture(t);
  await assert.rejects(run(setSkill('point_blank_shot', true), true), /TOWN_COMBAT_SKILL_NOT_LEARNED/);
  await assert.rejects(run(setSkill('forced_skill', true), true), /TOWN_COMBAT_SKILL_NOT_MANUALLY_SELECTABLE/);
  await assert.rejects(run(setSkill('wicked_slice', true), true), /TOWN_COMBAT_SKILL_CAPACITY_EXCEEDED/);
  assert(!commands.includes('town_apply'));
});

test('an original skill operation reconciles after a lost native reply without a second dispatch', async t => {
  const {run, receipt, commands} = await fixture(t, {loseReply:true});
  const unconfirmed = await run(setSkill('take_aim', false), true);
  assert.equal(unconfirmed.status, 'unconfirmed');
  const confirmed = await receipt(unconfirmed.operation_id);
  assert.equal(confirmed.status, 'confirmed');
  assert.deepEqual(confirmed.effect.selected_combat_skills_after, original.slice(0, 3));
  assert.equal(commands.filter(name => name === 'town_apply').length, 1);
});

test('independent order, wallet, and original receipt evidence must agree', async t => {
  for (const [options, reason] of [
    [{mutateObservation:state => ({...state, roster:[state.roster[0], hero(['pistol_shot', 'opened_vein', 'grape_shot_blast'])]})},
      'TOWN_COMBAT_SKILL_READBACK_MISMATCH'],
    [{mutateObservation:state => ({...state, wallet:{balances:{gold:3334, crest:20}}})},
      'TOWN_COMBAT_SKILL_WALLET_OR_PARTY_CHANGED'],
    [{mutateReceipt:receipt => { receipt.selected_combat_skills_after = original; }},
      'TOWN_COMBAT_SKILL_RECEIPT_MISMATCH']
  ]) {
    const {run} = await fixture(t, options);
    const result = await run(setSkill('take_aim', false), true);
    assert.equal(result.status, 'unconfirmed');
    assert.equal(result.reason, reason);
  }
});
