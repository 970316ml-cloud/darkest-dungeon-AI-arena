import assert from 'node:assert/strict';
import test from 'node:test';
import {
  nativeTownOperationSchemas, preflightNativeTownOperation, quotedNativeTownCost, verifyNativeTownOperation
} from '../src/town-native-operations.mjs';

// Synthetic provider observations, using opaque IDs and a non-gold upgrade cost.
function snapshot() {
  return {
    roster: ['42', '84'].map(guid => ({guid, activity: null, upgrades: [
      {facility_id: 'guild', id: 'training', level: 1},
      {facility_id: 'blacksmith', id: 'weapon', level: 0}
    ]})),
    wallet: {balances: {gold: 600, crest: 3}},
    supplies: {items: [{type: 'supply', id: 'torch', amount: 2}, {type: 'modded', id: 'torch', amount: 7}]},
    facilities: [
      {id: 'abbey', available: true, activities: [
        {id: 'prayer', seats: [{id: '1', available: true, hero_guid: null}],
          admissions: [{hero_guid: '42', cost: {gold: 300}}]}
      ]},
      {id: 'provisions', available: true, offers: [
        {type: 'supply', id: 'torch', unit_cost: {gold: 75}, stock: 8, purchasable_quantity: 8},
        {type: 'modded', id: 'torch', unit_cost: {gold: 10}, stock: 1, purchasable_quantity: 1},
        {type: 'provision', id: '', unit_cost: {gold: 75}, stock: 12, purchasable_quantity: 12}
      ]},
      {id: 'guild', available: true, upgrades: [
        {id: 'training', hero_guid: '42', level: 1, target_level: 2, available: true, cost: {crest: 2}}
      ]},
      {id: 'blacksmith', available: true, upgrades: [
        {id: 'weapon', hero_guid: '42', level: 0, target_level: 1, available: true, cost: {gold: 250}}
      ]}
    ]
  };
}
const rest = {action: 'rest', facility_id: 'abbey', activity_id: 'prayer', seat_id: '1', hero_guid: '42'};
const buy = {action: 'buy', facility_id: 'provisions', item_type: 'supply', item_id: 'torch', quantity: 2};
const upgrade = {action: 'upgrade', facility_id: 'guild', hero_guid: '42', upgrade_id: 'training', target_level: 2};

test('advertised required fields match native commands and reject GUI coordinates', () => {
  for (const [idx, operation] of [rest, buy, upgrade].entries()) {
    assert.deepEqual(nativeTownOperationSchemas[idx].required.toSorted(), Object.keys(operation).toSorted());
    assert.deepEqual(preflightNativeTownOperation(operation, snapshot()), operation);
    assert.throws(() => preflightNativeTownOperation({...operation, x: 10}, snapshot()), /Unexpected/);
  }
  for (const seat_id of [0, 1, '0', '01', '+1', '1.0', ' 1', 'slot-a']) {
    assert.throws(() => preflightNativeTownOperation({...rest, seat_id}, snapshot()), /Invalid seat_id/);
  }
  assert.deepEqual(quotedNativeTownCost(rest, snapshot()), {gold: 300});
  assert.deepEqual(quotedNativeTownCost(buy, snapshot()), {gold: 150});
  assert.deepEqual(quotedNativeTownCost(upgrade, snapshot()), {crest: 2});
});

test('rest resolves facility, activity, eligible hero and seat in the same snapshot', () => {
  const before = snapshot();
  assert.throws(() => preflightNativeTownOperation({...rest, hero_guid: '84'}, before), /eligible hero quote/);
  assert.throws(() => preflightNativeTownOperation({...rest, facility_id: 'guild'}, before), /activity/);
  const after = structuredClone(before);
  const [seat] = after.facilities[0].activities[0].seats;
  seat.hero_guid = '84';
  after.wallet.balances.gold -= 300;
  assert.throws(() => verifyNativeTownOperation(rest, before, after), /Seat readback/);
  seat.hero_guid = '42';
  assert.throws(() => verifyNativeTownOperation(rest, before, after), /Hero activity readback/);
  after.roster[0].activity = {facility_id: 'abbey', activity_id: 'prayer', seat_id: '1'};
  const result = verifyNativeTownOperation(rest, before, after);
  assert.deepEqual(result.activity_after, after.roster[0].activity);
  assert.deepEqual(result.actual_cost, {gold: 300});
  assert.equal(result.seat_before.hero_guid, null);
  assert.equal(result.seat_after.hero_guid, '42');
  assert.throws(() => preflightNativeTownOperation(rest, after), /Hero activity is occupied/);
  const activity = before.facilities[0].activities[0];
  activity.seats.push({...activity.seats[0]});
  assert.throws(() => preflightNativeTownOperation(rest, before), /one seat/);
});

test('shop verifies quoted capacity, inventory and exact debit for all currencies', () => {
  const before = snapshot();
  assert.throws(() => preflightNativeTownOperation({...buy, quantity: 9}, before), /stock or capacity/);
  assert.throws(() => preflightNativeTownOperation({...buy, item_type: 'modded'}, before), /stock or capacity/);
  const food = {...buy, item_type: 'provision', item_id: ''};
  assert.deepEqual(preflightNativeTownOperation(food, before), food);
  const after = structuredClone(before);
  after.wallet.balances.gold -= 150;
  assert.throws(() => verifyNativeTownOperation(buy, before, after), /Stock readback/);
  after.facilities[1].offers[0].stock -= 2;
  after.supplies.items[1].amount += 2;
  assert.throws(() => verifyNativeTownOperation(buy, before, after), /Inventory readback/);
  after.supplies.items[1].amount -= 2;
  after.supplies.items.push({type: 'supply', id: 'torch', amount: 2});
  const result = verifyNativeTownOperation(buy, before, after);
  assert.deepEqual(result.unit_cost, {gold: 75});
  assert.deepEqual(result.actual_cost, {gold: 150});
  assert.deepEqual([result.stock_before, result.stock_after, result.inventory_before, result.inventory_after], [8, 6, 2, 4]);
  after.wallet.balances.crest--;
  assert.throws(() => verifyNativeTownOperation(buy, before, after), /Wallet readback/);
  delete before.supplies.items;
  assert.throws(() => preflightNativeTownOperation(buy, before), /Missing inventory/);
});

test('guild and blacksmith upgrades bind offer, before level and achieved target to the same hero', () => {
  const before = snapshot();
  const after = structuredClone(before);
  after.wallet.balances.crest -= 2;
  after.roster[1].upgrades[0].level++;
  assert.throws(() => verifyNativeTownOperation(upgrade, before, after), /Hero level readback/);
  after.roster[0].upgrades[0].level++;
  const result = verifyNativeTownOperation(upgrade, before, after);
  assert.deepEqual([result.hero_guid, result.level_before, result.level_after], ['42', 1, 2]);
  assert.deepEqual(result.actual_cost, {crest: 2});
  assert.throws(() => preflightNativeTownOperation({...upgrade, hero_guid: '84'}, before), /hero upgrade quote/);
  assert.throws(() => preflightNativeTownOperation({...upgrade, target_level: 3}, before), /hero upgrade quote/);
  const weapon = {...upgrade, facility_id: 'blacksmith', upgrade_id: 'weapon', target_level: 1};
  const forged = structuredClone(before);
  forged.roster[0].upgrades[1].level = 1;
  forged.wallet.balances.gold -= 250;
  assert.equal(verifyNativeTownOperation(weapon, before, forged).level_after, 1);
  before.wallet.balances.crest = 1;
  assert.throws(() => preflightNativeTownOperation(upgrade, before), /Insufficient or unknown crest/);
});

test('missing or ambiguous native facts cannot authorize a facility command', () => {
  const state = snapshot();
  assert.throws(() => preflightNativeTownOperation(rest, {buildings: [{id: 'abbey'}]}), /one facility/);
  state.facilities[1].offers[0].unit_cost = null;
  assert.throws(() => preflightNativeTownOperation(buy, state), /unit cost/);
  state.facilities[2].upgrades[0].available = null;
  assert.throws(() => preflightNativeTownOperation(upgrade, state), /Upgrade unavailable/);
  state.facilities[0].activities[0].seats[0].available = false;
  assert.throws(() => preflightNativeTownOperation(rest, state), /Seat unavailable/);
});
