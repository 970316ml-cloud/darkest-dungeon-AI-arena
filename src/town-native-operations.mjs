import {isDeepStrictEqual as equal} from 'node:util';

// IDs are scoped to their parent record and come from the native observer.
const id = {type: 'string', minLength: 1};
// The provider converts any zero-based game seat index once before publishing it.
const seatNumber = /^[1-9][0-9]*$/;
const seatId = {type: 'string', pattern: seatNumber.source};
const quantity = {type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER};
const fields = {
  rest: {facility_id: id, activity_id: id, seat_id: seatId, hero_guid: id},
  buy: {facility_id: id, item_type: id, item_id: {type: 'string'}, quantity},
  upgrade: {facility_id: id, hero_guid: id, upgrade_id: id, target_level: quantity},
  recruit: {facility_id: {enum: ['stage_coach','town_event']}, hero_guid: id}
};

export const nativeTownOperationSchemas = Object.entries(fields).map(([action, params]) => ({
  type: 'object',
  properties: {action: {enum: [action]}, ...params},
  required: ['action', ...Object.keys(params)],
  additionalProperties: false
}));

function requireFact(condition, message) {
  if (!condition) throw Error(message);
}

function findRecord(rows, keys, kind) {
  const matches = Array.isArray(rows) ? rows.filter(row => Object.entries(keys).every(([k, v]) => row?.[k] === v)) : [];
  requireFact(matches.length === 1, 'Expected one ' + kind + ' for ' + JSON.stringify(keys));
  return matches[0];
}

function nonnegative(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function amounts(value, name) {
  requireFact(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.values(value).every(nonnegative), 'Missing or invalid ' + name);
  return value;
}

function facilityFor(operation, state) {
  return findRecord(state?.facilities, {id: operation.facility_id}, 'facility');
}

function restTarget(operation, facility) {
  const activity = findRecord(facility.activities, {id: operation.activity_id}, 'activity');
  const seat = findRecord(activity.seats, {id: operation.seat_id}, 'seat');
  return {activity, seat};
}

function heroFor(operation, state) {
  return findRecord(state.roster, {guid: operation.hero_guid}, 'roster hero');
}

function offerFor(operation, facility) {
  return findRecord(facility.offers, {type: operation.item_type, id: operation.item_id}, 'shop offer');
}

function inventoryCount(operation, state) {
  const items = state.supplies?.items;
  requireFact(Array.isArray(items), 'Missing inventory');
  let count = 0;
  for (const row of items) {
    if (row.type !== operation.item_type || row.id !== operation.item_id) continue;
    requireFact(nonnegative(row.amount), 'Invalid inventory count');
    count += row.amount;
  }
  requireFact(nonnegative(count), 'Invalid inventory count');
  return count;
}

function heroLevel(operation, state) {
  const actual = findRecord(heroFor(operation, state).upgrades,
    {facility_id: operation.facility_id, id: operation.upgrade_id}, 'hero upgrade level');
  requireFact(nonnegative(actual.level), 'Missing hero upgrade level');
  return actual.level;
}

function validateShape(operation) {
  requireFact(operation && Object.hasOwn(fields, operation.action), 'Unknown native facility operation');
  const expected = fields[operation.action];
  requireFact(Object.keys(operation).every(k => k === 'action' || Object.hasOwn(expected, k)),
    'Unexpected native facility operation field');
  for (const key of Object.keys(expected)) {
    const value = operation[key];
    requireFact(expected[key] === quantity ? Number.isSafeInteger(value) && value > 0 :
      typeof value === 'string' && (key === 'item_id' || value.trim().length > 0), 'Invalid ' + key);
  }
  if (operation.action === 'rest') requireFact(seatNumber.test(operation.seat_id), 'Invalid seat_id');
  if (operation.action === 'recruit') {
    requireFact(fields.recruit.facility_id.enum.includes(operation.facility_id) && seatNumber.test(operation.hero_guid) &&
      Number(operation.hero_guid) < 0xffffffff, 'Invalid recruitment candidate GUID or facility');
  }
}

function quote(operation, state) {
  validateShape(operation);
  const facility = facilityFor(operation, state);
  requireFact(facility.available === true, 'Facility unavailable');
  if (operation.action === 'recruit') {
    const facilityLabel = operation.facility_id === 'town_event' ? 'Town event' : 'Stagecoach';
    requireFact(state.location === 'town' && facility.panel_state === 'active' && facility.can_recruit === true,
      facilityLabel + ' panel must be ready to recruit');
    findRecord(facility.candidates, {guid: operation.hero_guid}, facilityLabel.toLowerCase() + ' candidate');
    requireFact(Array.isArray(state.roster) && !state.roster.some(hero => hero.guid === operation.hero_guid),
      facilityLabel + ' candidate already in roster');
    return {};
  }
  if (operation.action === 'rest') {
    requireFact(heroFor(operation, state).activity === null, 'Hero activity is occupied or unknown');
    const {activity, seat} = restTarget(operation, facility);
    requireFact(seat.available === true && seat.hero_guid === null, 'Seat unavailable');
    // The provider quotes a given hero after applying activity and quirk restrictions.
    const admission = findRecord(activity.admissions, {hero_guid: operation.hero_guid}, 'eligible hero quote');
    return amounts(admission.cost, 'activity cost');
  }
  if (operation.action === 'buy') {
    const offer = offerFor(operation, facility);
    requireFact(facility.purchase_limit === undefined || operation.quantity <= facility.purchase_limit, 'Purchase quantity exceeds provider limit');
    requireFact(nonnegative(offer.stock) && offer.stock >= operation.quantity &&
      nonnegative(offer.purchasable_quantity) && offer.purchasable_quantity >= operation.quantity,
      'Quantity exceeds available stock or capacity');
    const count = inventoryCount(operation, state);
    requireFact(nonnegative(count) && Number.isSafeInteger(count + operation.quantity), 'Missing or invalid inventory count');
    const unit = amounts(offer.unit_cost, 'unit cost');
    return amounts(Object.fromEntries(Object.entries(unit).map(([currency, value]) =>
      [currency, value * operation.quantity])), 'purchase total');
  }
  const upgrade = findRecord(facility.upgrades,
    {id: operation.upgrade_id, hero_guid: operation.hero_guid, target_level: operation.target_level}, 'hero upgrade quote');
  const level = heroLevel(operation, state);
  requireFact(upgrade.available === true && upgrade.level === level && level < operation.target_level, 'Upgrade unavailable');
  return amounts(upgrade.cost, 'upgrade cost');
}

export function quotedNativeTownCost(operation, state) {
  const cost = quote(operation, state);
  const wallet = amounts(state.wallet?.balances, 'wallet balances');
  for (const [currency, value] of Object.entries(cost)) {
    requireFact(Object.hasOwn(wallet, currency) && wallet[currency] >= value, 'Insufficient or unknown ' + currency);
  }
  return cost;
}

export function preflightNativeTownOperation(operation, state) {
  quotedNativeTownCost(operation, state);
  return {...operation};
}

export function verifyNativeTownOperation(operation, before, after) {
  const cost = quotedNativeTownCost(operation, before);
  const oldWallet = before.wallet.balances;
  const wallet = amounts(after?.wallet?.balances, 'wallet balances after operation');
  requireFact(Object.keys(wallet).length === Object.keys(oldWallet).length &&
    Object.entries(oldWallet).every(([key, value]) => Object.hasOwn(wallet, key) &&
      wallet[key] === value - (Object.hasOwn(cost, key) ? cost[key] : 0)), 'Wallet readback differs from quoted cost');
  const facility = facilityFor(operation, after);
  const actual_cost = Object.fromEntries(Object.keys(cost).map(key => [key, oldWallet[key] - wallet[key]]));
  const result = {actual_cost, wallet_before: oldWallet, wallet_after: wallet};
  if (operation.action === 'recruit') {
    const priorFacility = facilityFor(operation, before);
    const candidate = findRecord(priorFacility.candidates, {guid: operation.hero_guid}, 'recruitment candidate');
    const hero = heroFor(operation, after);
    const expectedRoster = [...before.roster.map(row => row.guid), operation.hero_guid];
    const expectedCandidates = priorFacility.candidates.filter(row => row.guid !== operation.hero_guid).map(row => row.guid);
    requireFact(after.location === 'town' && hero.class_id === candidate.class_id &&
      equal(after.roster.map(row => row.guid), expectedRoster), 'Recruit roster readback differs');
    requireFact(Array.isArray(facility.candidates) &&
      equal(facility.candidates.map(row => row.guid), expectedCandidates), 'Recruitment candidate list readback differs');
    requireFact(Array.isArray(before.party?.hero_guids) && equal(after.party?.hero_guids, before.party.hero_guids),
      'Party changed during recruitment');
    return {...result, hero_guid: operation.hero_guid, hero_name: hero.name, class_id: hero.class_id,
      roster_count_before: before.roster.length, roster_count_after: after.roster.length};
  }
  if (operation.action === 'rest') {
    const {seat} = restTarget(operation, facility);
    requireFact(seat.hero_guid === operation.hero_guid, 'Seat readback differs from requested hero');
    const assigned = heroFor(operation, after).activity;
    requireFact(assigned && ['facility_id', 'activity_id', 'seat_id'].every(k => assigned[k] === operation[k]),
      'Hero activity readback differs from requested assignment');
    return {...result, hero_guid: operation.hero_guid, activity_before: null, activity_after: assigned,
      seat_before: restTarget(operation, facilityFor(operation, before)).seat, seat_after: seat};
  }
  if (operation.action === 'buy') {
    const prior = offerFor(operation, facilityFor(operation, before));
    const stillListed = facility.offers?.some(offer => offer.type === operation.item_type && offer.id === operation.item_id);
    const stock_after = stillListed ? offerFor(operation, facility).stock : 0;
    const inventory_before = inventoryCount(operation, before);
    const inventory_after = inventoryCount(operation, after);
    requireFact(Array.isArray(facility.offers) && stock_after === prior.stock - operation.quantity,
      'Stock readback differs from purchased quantity');
    requireFact(inventory_after === inventory_before + operation.quantity, 'Inventory readback differs from purchased quantity');
    return {...result, item_type: operation.item_type, item_id: operation.item_id, quantity: operation.quantity,
      unit_cost: prior.unit_cost, stock_before: prior.stock, stock_after, inventory_before, inventory_after};
  }
  const level_after = heroLevel(operation, after);
  requireFact(level_after === operation.target_level, 'Hero level readback differs from requested upgrade');
  return {...result, hero_guid: operation.hero_guid, upgrade_id: operation.upgrade_id, target_level: operation.target_level,
    level_before: heroLevel(operation, before), level_after};
}
