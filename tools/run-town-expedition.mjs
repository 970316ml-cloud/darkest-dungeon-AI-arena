import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual as equal, parseArgs} from 'node:util';
import {Engine, loadConfig} from '../src/engine.mjs';
import {createRpcSession} from '../src/rpc.mjs';

const usage = `Usage:
  node tools/run-town-expedition.mjs <isolated-config.json> <goal.json> --execute
  node tools/run-town-expedition.mjs <isolated-config.json> --receipt <operation-id>

Goal JSON example:
  { "dungeon": "crypts", "min_gold": 1000,
    "supplies": [{"type":"provision","id":"","quantity":8},
                 {"type":"supply","id":"torch","quantity":4}],
    "healer_skill_keywords": ["divine_grace", "gods_comfort"],
    "rest": {"stress_at_least": 50, "max_gold": 1000},
    "training": {"max_gold": 1000, "facilities": ["guild", "blacksmith"]}, "supply_budget_gold": 1000 }

Specify exactly one of dungeon or quest_id (offered instance ID or unique quest ID).
Explicit supply quantities are minimum amounts in the departure bag, inclusive of existing stock.
Omit supplies to use the game's food recommendation and budget for shovels and torches from live stock.
Set recruit_missing_party to true to fill missing seats using eligible event or Stagecoach candidates.
Set recruit_free_event_heroes to true to accept free event recruits when the roster has room.
Healer keywords match equipped skill IDs. Omit them when no healer is required.
Rest is optional, for spare heroes in town. Training is optional, for planned expedition heroes.
Treatment is optional. Set treatment.max_gold to treat curable diseases of spare heroes.
Set treatment.negative_quirks to include specific negative quirk IDs.
Training facilities default to guild then blacksmith. Per hero, training can raise one equipped
skill and each of weapon and armour by one level, using the game's observed gold prices.
With an explicit shopping list and rest or training, set a supply_budget_gold allowance.
Automatic supplies obtain a live quote before optional town spending.
Town spending is visible in the report if a later supply check prevents departure.`;

const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const amount = value => Number.isSafeInteger(value) && value >= 0;
const keyFor = ({type, id}) => JSON.stringify([type, id]);
const trainingFacilities = ['guild', 'blacksmith'];

function requireFact(condition, message) {
  if (!condition) throw Error(message);
}

function validateGoal(goal) {
  const fields = ['dungeon', 'quest_id', 'min_gold', 'supplies', 'healer_skill_keywords', 'rest', 'training',
    'supply_budget_gold', 'recruit_missing_party', 'recruit_free_event_heroes', 'treatment'];
  requireFact(goal && !Array.isArray(goal) && typeof goal === 'object' &&
    Object.keys(goal).every(key => fields.includes(key)), 'Unknown or invalid goal field');
  const hasDungeon = Object.hasOwn(goal, 'dungeon');
  requireFact(hasDungeon !== Object.hasOwn(goal, 'quest_id') && nonempty(hasDungeon ? goal.dungeon : goal.quest_id),
    'Specify exactly one nonempty dungeon or quest_id');
  requireFact(amount(goal.min_gold), 'min_gold must be a nonnegative integer');
  requireFact(goal.recruit_missing_party === undefined || typeof goal.recruit_missing_party === 'boolean',
    'recruit_missing_party must be a boolean');
  requireFact(goal.recruit_free_event_heroes === undefined || typeof goal.recruit_free_event_heroes === 'boolean',
    'recruit_free_event_heroes must be a boolean');
  requireFact(goal.supplies === undefined || (Array.isArray(goal.supplies) && goal.supplies.every(item => item &&
    Object.keys(item).length === 3 && nonempty(item.type) && typeof item.id === 'string' &&
    amount(item.quantity) && item.quantity > 0)), 'supplies must contain {type,id,quantity} with positive integer quantities');
  if (goal.supplies) requireFact(new Set(goal.supplies.map(keyFor)).size === goal.supplies.length, 'Duplicate supply type and ID');
  if (goal.supply_budget_gold !== undefined) {
    requireFact(amount(goal.supply_budget_gold), 'supply_budget_gold must be a nonnegative integer');
  }
  if (goal.healer_skill_keywords !== undefined) {
    requireFact(Array.isArray(goal.healer_skill_keywords) && goal.healer_skill_keywords.length > 0 &&
      goal.healer_skill_keywords.every(nonempty), 'healer_skill_keywords must contain at least one nonempty keyword');
  }
  if (goal.rest !== undefined) {
    requireFact(goal.rest && Object.keys(goal.rest).length === 2 && amount(goal.rest.max_gold) &&
      amount(goal.rest.stress_at_least), 'rest must specify nonnegative integer max_gold and stress_at_least');
  }
  if (goal.treatment !== undefined) {
    const {treatment} = goal;
    requireFact(treatment && !Array.isArray(treatment) && amount(treatment.max_gold) &&
      Object.keys(treatment).every(key => key === 'max_gold' || key === 'negative_quirks') &&
      (treatment.negative_quirks === undefined || (Array.isArray(treatment.negative_quirks) &&
        treatment.negative_quirks.every(nonempty))), 'treatment must specify nonnegative max_gold and optional negative quirk IDs');
  }
  if (goal.training !== undefined) {
    const training = goal.training;
    requireFact(training && !Array.isArray(training) && amount(training.max_gold) &&
      Object.keys(training).every(key => key === 'max_gold' || key === 'facilities'),
    'training must specify nonnegative integer max_gold and optional ordered facilities');
    if (training.facilities !== undefined) {
      requireFact(Array.isArray(training.facilities) && training.facilities.length > 0 &&
        new Set(training.facilities).size === training.facilities.length &&
        training.facilities.every(facility => trainingFacilities.includes(facility)),
      'training.facilities must list unique guild and/or blacksmith IDs');
    }
  }
  requireFact(!(goal.rest || goal.training || goal.treatment) || !goal.supplies?.length || goal.supply_budget_gold !== undefined,
    'Set supply_budget_gold to reserve money for live supply quotes before arranging rest, treatment or training');
  return {...goal, healer_skill_keywords: (goal.healer_skill_keywords ?? []).map(word => word.trim().toLowerCase())};
}

const compareGuid = (first, second) => first.guid.localeCompare(second.guid, 'en', {numeric:true});
const byStress = (first, second) => first.stress - second.stress || compareGuid(first, second);

function healerOptions(hero, keywords, catalog) {
  const matching = hero.selected_combat_skills.filter(skill => keywords.some(word => skill.toLowerCase().includes(word)));
  if (!matching.length) return [];
  const records = catalog.records(hero.class_id).filter(record => record.kind === 'combat_skill');
  return matching.flatMap(skill => {
    const levels = records.filter(record => record.fields.id?.[0] === skill);
    // The equipped level is not published in a normal town snapshot. Use ranks valid at every configured level.
    const ranks = levels.length ? [4, 3, 2, 1].filter(rank =>
      levels.every(level => (level.fields.launch ?? []).join('').includes(String(rank)))) : [];
    return ranks.length ? [{skill, ranks}] : [];
  });
}

function chooseParty(state, goal, catalog, fixed = false) {
  const candidates = state.roster.filter(hero => hero.party_eligible === true);
  requireFact(candidates.length >= 4, 'Fewer than four eligible heroes');
  requireFact(candidates.every(hero => Number.isFinite(hero.stress) && hero.stress >= 0), 'Live roster stress is unavailable');
  const existing = state.party.hero_guids;
  const heroes = fixed ? existing.map(guid => candidates.find(hero => hero.guid === guid)) : candidates.sort(byStress);
  requireFact(heroes.every(Boolean), 'The provision party contains an empty position or ineligible hero');
  let healer = null;
  if (goal.healer_skill_keywords.length) {
    requireFact(heroes.every(hero => nonempty(hero.class_id) && Array.isArray(hero.selected_combat_skills) &&
      hero.selected_combat_skills.every(nonempty)), 'Live equipped combat skills are unavailable');
    for (const [index, hero] of heroes.entries()) {
      const options = healerOptions(hero, goal.healer_skill_keywords, catalog);
      const skill = fixed ? options.find(option => option.ranks.includes(index + 1)) : options[0];
      if (!skill) continue;
      const currentRank = fixed ? index + 1 : existing.indexOf(hero.guid) + 1;
      const rank = skill.ranks.includes(currentRank) ? currentRank : skill.ranks[0];
      healer = {hero_guid:hero.guid, skill_id:skill.skill, rank};
      break;
    }
    requireFact(healer, 'No eligible hero has a requested equipped skill with a confirmed launch rank');
  }
  if (fixed) return {order:existing, healer};

  const selected = heroes.slice(0, 4).map(hero => hero.guid);
  if (healer && !selected.includes(healer.hero_guid)) selected[3] = healer.hero_guid;
  const order = Array(4).fill(null);
  if (healer) order[healer.rank - 1] = healer.hero_guid;
  for (const [index, guid] of existing.entries()) {
    if (!order[index] && selected.includes(guid) && !order.includes(guid)) order[index] = guid;
  }
  const remaining = candidates.filter(hero => selected.includes(hero.guid) && !order.includes(hero.guid)).sort(compareGuid);
  for (const hero of remaining) order[order.indexOf(null)] = hero.guid;
  return {order, healer};
}

function chooseQuest(state, goal) {
  const offers = state.quests?.offers;
  requireFact(Array.isArray(offers), 'Live quest offers are unavailable');
  const matches = goal.quest_id !== undefined ?
    offers.filter(offer => offer.instance_id === goal.quest_id || offer.id === goal.quest_id) :
    offers.filter(offer => offer.dungeon === goal.dungeon);
  requireFact(matches.length > 0, 'The requested quest or dungeon is not currently offered');
  requireFact(goal.quest_id === undefined || matches.length === 1, 'Quest ID is ambiguous. Use its offered instance ID');
  return matches.find(offer => offer.instance_id === state.quests.selected_instance_id) ??
    matches.sort((a, b) => a.difficulty - b.difficulty || a.length - b.length || a.instance_id.localeCompare(b.instance_id))[0];
}

function checkFoodRecommendation(state, goal, quest) {
  const recommended = state.quests?.recommended_food?.[quest.instance_id] ?? 0;
  if (!recommended) return;
  const isFood = item => item.type === 'provision' && item.id === '';
  const requested = goal.supplies.find(isFood)?.quantity ?? 0;
  const stocked = state.supplies?.items?.filter(isFood).reduce((sum,item)=>sum + item.amount,0) ?? 0;
  requireFact(Math.max(requested, stocked) >= recommended,
    'The game recommends ' + recommended + ' food for this quest and the plan covers ' + Math.max(requested, stocked));
}

function restQuote(state, hero, goldLimit) {
  const options = [];
  for (const facility of state.facilities ?? []) {
    if (facility.available !== true) continue;
    for (const activity of facility.activities ?? []) {
      if (activity.available !== true) continue;
      const quote = activity.admissions?.find(entry => entry.hero_guid === hero.guid);
      const seat = activity.seats?.find(entry => entry.available === true && entry.hero_guid === null);
      const cost = quote?.cost;
      if (!seat || !cost || !amount(cost.gold ?? 0) || (cost.gold ?? 0) > goldLimit ||
        Object.entries(cost).some(([currency, value]) => currency !== 'gold' && value !== 0)) continue;
      options.push({operation:{action:'rest', facility_id:facility.id, activity_id:activity.id,
        seat_id:seat.id, hero_guid:hero.guid}, cost});
    }
  }
  return options.sort((first, second) => (first.cost.gold ?? 0) - (second.cost.gold ?? 0))[0];
}

async function treatmentQuote(call, state, hero, options, goldLimit) {
  if (!state.capabilities.includes('treat') || hero?.activity !== null || goldLimit <= 0) return null;
  const facility = state.facilities?.find(row => row.id === 'sanitarium');
  if (facility?.available !== true) return null;
  for (const activityId of ['disease_treatment','treatment']) {
    if (activityId === 'treatment' && !options.negative_quirks?.length) continue;
    const activity = facility.activities?.find(row => row.id === activityId && row.available === true);
    const seat = activity?.seats?.find(row => row.available === true && row.hero_guid === null);
    if (!seat) continue;
    const target = {activity_id:activityId,seat_id:seat.id,hero_guid:hero.guid};
    const request = {state_token:state.state_token,...target};
    const choices = await call('dd_town_native_treatment_quote',request);
    for (const choice of choices.options) {
      const allowed = activityId === 'disease_treatment' ? choice.trait_kind === 'disease' :
        choice.trait_kind === 'negative_quirk' && options.negative_quirks.includes(choice.trait_id);
      if (!allowed || !choice.modes.includes(2)) continue;
      const selection = {trait_id:choice.trait_id,mode:2};
      const quote = await call('dd_town_native_treatment_quote',{...request,...selection});
      if (quote.eligible && quote.affordable && amount(quote.cost?.gold) && quote.cost.gold <= goldLimit) {
        const operation = {action:'treat',facility_id:'sanitarium',...target,...selection,expected_cost:quote.cost};
        return {operation,cost:quote.cost};
      }
    }
  }
  return null;
}

function trainingQuote(facility, hero, kind, preferredId, goldLimit) {
  if (!hero || facility?.quotes_observed !== true || facility.selected_hero_guid !== hero.guid) return null;
  const trainingIds = kind === 'skill' ?
    (hero.selected_combat_skills ?? []).map(skill => hero.class_id + '.' + skill) : [hero.class_id + '.' + kind];
  const offers = (facility.upgrades ?? []).filter(offer => {
    const cost = offer.cost;
    return offer.available === true && offer.hero_guid === hero.guid && trainingIds.includes(offer.id) &&
      amount(offer.level) && offer.target_level === offer.level + 1 &&
      hero.upgrades?.some(level => level.facility_id === facility.id && level.id === offer.id && level.level === offer.level) &&
      cost && amount(cost.gold ?? 0) && (cost.gold ?? 0) <= goldLimit &&
      Object.entries(cost).every(([currency, value]) => currency === 'gold' || value === 0);
  });
  return offers.sort((a, b) => Number(b.id === preferredId) - Number(a.id === preferredId) ||
    (a.cost.gold ?? 0) - (b.cost.gold ?? 0) || a.id.localeCompare(b.id))[0] ?? null;
}

function inventoryCount(state, item) {
  const items = state.supplies?.items;
  requireFact(Array.isArray(items), 'Live expedition inventory is unavailable');
  const count = items.filter(row => keyFor(row) === keyFor(item)).reduce((sum, row) => {
    requireFact(amount(row.amount), 'Invalid live supply count for ' + keyFor(item));
    return sum + row.amount;
  }, 0);
  requireFact(amount(count), 'Invalid total supply count for ' + keyFor(item));
  return count;
}

function quoteCart(state, goal, spent) {
  const cart = [];
  const cost = {};
  for (const item of goal.supplies) {
    const count = inventoryCount(state, item);
    const quantity = item.quantity - count;
    if (quantity <= 0) continue;
    const matches = state.facilities?.find(facility => facility.id === 'provision')?.offers
      ?.filter(offer => keyFor(offer) === keyFor(item)) ?? [];
    const offer = matches[0];
    requireFact(matches.length === 1 && offer.available === true && amount(offer.stock) &&
      amount(offer.purchasable_quantity) && Math.min(offer.stock, offer.purchasable_quantity) >= quantity,
    'Requested supply deficit exceeds observed stock or bag capacity for ' + keyFor(item));
    requireFact(offer.unit_cost && typeof offer.unit_cost === 'object' && !Array.isArray(offer.unit_cost),
      'Live supply price is unavailable for ' + keyFor(item));
    for (const [currency, value] of Object.entries(offer.unit_cost)) {
      requireFact(amount(value), 'Invalid live unit price for ' + keyFor(item));
      const total = (Object.hasOwn(cost, currency) ? cost[currency] : 0) + value * quantity;
      requireFact(amount(total), 'Invalid cart total for ' + currency);
      cost[currency] = total;
    }
    cart.push({type:item.type, id:item.id, count, quantity, unit_cost:offer.unit_cost});
  }
  const goldCost = cost.gold ?? 0;
  const wallet = state.wallet.balances;
  requireFact(goldCost <= wallet.gold - goal.min_gold, 'Full supply cart would cross the minimum gold reserve');
  requireFact(goal.supply_budget_gold === undefined || goldCost <= goal.supply_budget_gold - spent,
    'Full supply cart exceeds supply_budget_gold');
  for (const [currency, value] of Object.entries(cost)) {
    requireFact(Object.hasOwn(wallet, currency) && wallet[currency] >= value, 'Full supply cart exceeds available ' + currency);
  }
  return {items:cart, cost};
}

function planSupplies(state, goal, quest) {
  const food = state.quests?.recommended_food?.[quest.instance_id];
  requireFact(amount(food), 'The game has no food recommendation for the selected quest. Specify supplies for this quest.');
  const supplies = food ? [{type:'provision', id:'', quantity:food}] : [];
  let quote = quoteCart(state, {...goal,supplies}, 0);
  const wallet = state.wallet.balances;
  const offers = state.facilities?.find(facility => facility.id === 'provision')?.offers ?? [];
  const options = [
    {type:'supply', id:'shovel', quantity:Math.ceil(food / 8)},
    {type:'supply', id:'torch', quantity:Math.min(12, Math.ceil(food * 3 / 4))}
  ];
  for (const option of options) {
    const count = inventoryCount(state, option);
    const matches = offers.filter(offer => keyFor(offer) === keyFor(option));
    const offer = matches.length === 1 ? matches[0] : null;
    let quantity = 0;
    if (offer?.available && amount(offer.stock) && amount(offer.purchasable_quantity) && offer.unit_cost) {
      quantity = Math.min(Math.max(0, option.quantity - count), offer.stock, offer.purchasable_quantity);
      for (const [currency, price] of Object.entries(offer.unit_cost)) {
        requireFact(amount(price), 'Invalid live unit price for ' + keyFor(option));
        if (price === 0) continue;
        let balance = wallet[currency] ?? 0;
        if (currency === 'gold') balance = Math.min(balance - goal.min_gold, goal.supply_budget_gold ?? Infinity);
        quantity = Math.min(quantity, Math.max(0, Math.floor((balance - (quote.cost[currency] ?? 0)) / price)));
      }
    }
    const target = Math.min(option.quantity, count + quantity);
    if (target > 0) {
      supplies.push({...option,quantity:target});
      quote = quoteCart(state, {...goal,supplies}, 0);
    }
  }
  return {supplies, quote};
}

async function recoverReceipt(call, operationId, longTransition) {
  const deadline = performance.now() + (longTransition ? 45000 : 2500);
  let receipt;
  do {
    try {
      receipt = await call('dd_town_native_receipt', {operation_id:operationId});
    } catch (error) {
      receipt = {status:'unconfirmed', reason:error.message};
    }
    if (receipt.status !== 'unconfirmed' || /MODAL_PENDING|READBACK_MISMATCH|ESTATE_RELOADED/.test(receipt.reason ?? '')) {
      return receipt;
    }
    if (performance.now() < deadline) await delay(longTransition ? 500 : 250);
  } while (performance.now() < deadline);
  return receipt;
}

export async function runTownExpedition(call, rawGoal, {catalog, report, onIntent = () => {}}) {
  const goal = validateGoal(rawGoal);
  report.stage = 'initial_live_observation';
  const observe = () => call('dd_town_observe', {source:'live'});
  let state = await observe();
  const {estate_id, load_generation} = state;
  report.estate_id = estate_id;
  report.load_generation = load_generation;
  report.gold_before = state.wallet.balances.gold;
  const completedRaid = state.location === 'raid' && state.raid_quest_completed === true && nonempty(state.quest?.id);
  requireFact(completedRaid || ['raid_results', 'town', 'embark', 'provision'].includes(state.location),
    'Start in a completed raid, raid results, town, embark or provision');

  async function apply(operation, expectedCost = {}, refreshedToken = false, replan = null) {
    report.stage = operation.action;
    const operationId = 'expedition-' + randomUUID();
    const request = {operation, state_token:state.state_token, operation_id:operationId};
    const preview = await call('dd_town_native_operation', request);
    requireFact(preview.status === 'preview' && equal(preview.quoted_cost, expectedCost), 'Live operation quote changed');
    report.pending_operation = {operation_id:operationId, operation};
    onIntent(report.pending_operation);
    let receipt;
    try {
      receipt = await call('dd_town_native_operation', {...request, execute:true});
    } catch (error) {
      receipt = {status:'unconfirmed', reason:error.message};
    }
    if (receipt.status === 'unconfirmed') {
      receipt = await recoverReceipt(call, operationId, ['finish_raid', 'return_to_town', 'depart'].includes(operation.action));
    }
    if (!refreshedToken && (replan || ['select_upgrade_hero', 'recruit'].includes(operation.action)) &&
        receipt.status === 'rejected' && receipt.reason === 'STALE_STATE_TOKEN') {
      (report.rejected_receipts ??= []).push({operation_id:operationId, operation, reason:receipt.reason});
      delete report.pending_operation;
      const refreshed = await observe();
      requireFact(refreshed.estate_id === estate_id && refreshed.load_generation === load_generation,
        'The estate changed while refreshing ' + operation.action);
      state = refreshed;
      const next = replan ? await replan() : {operation,cost:expectedCost};
      return next ? apply(next.operation, next.cost, true) : null;
    }
    if (receipt.status !== 'confirmed') {
      Object.assign(report.pending_operation, {status:receipt.status, reason:receipt.reason});
      throw Error(operation.action + ' ' + receipt.status + (receipt.reason ? ' ' + receipt.reason : '') + ' [' + operationId + ']');
    }
    report.receipts.push(receipt);
    delete report.pending_operation;
    const after = await observe();
    requireFact(after.estate_id === estate_id && after.load_generation === load_generation &&
      (operation.action === 'depart' || after.state_token === receipt.state_token_after), 'Live state changed after confirmed ' + operation.action);
    if (operation.action !== 'finish_raid')
      requireFact(after.wallet.balances.gold >= goal.min_gold, 'Gold reserve changed after confirmed ' + operation.action);
    state = after;
    return receipt;
  }

  if (completedRaid) {
    const quest = state.quest;
    const deadline = performance.now() + 10000;
    report.stage = 'wait_for_raid_victory';
    while (state.location !== 'raid_results') {
      requireFact(state.location === 'raid' && state.raid_quest_completed === true && equal(state.quest, quest),
        'The completed quest changed while waiting for victory');
      requireFact(state.raid_navigation?.in_battle === false, 'Battle is active or unknown while waiting for victory');
      requireFact(state.pending_modal === null && state.raid_navigation.interaction_pending !== true && !state.raid_loot,
        'An in-game modal or interaction is pending while waiting for victory');
      if (state.capabilities.includes('finish_raid')) {
        await apply({action:'finish_raid',quest_id:quest.id});
        break;
      }
      requireFact(performance.now() < deadline, 'TOWN_RAID_VICTORY_NOT_READY: ' + quest.id);
      await delay(250);
      try {
        state = await observe();
      } catch (error) {
        if (!['TOWN_GAME_NOT_IN_TOWN', 'TOWN_RAID_RESULTS_NOT_READY'].includes(error.message)) throw error;
        continue;
      }
      requireFact(state.estate_id === estate_id && state.load_generation === load_generation,
        'The estate changed while waiting for victory');
    }
    requireFact(state.location === 'raid_results' && state.raid_result?.quest_completed === true,
      'Expected completed quest results after victory');
  }
  if (state.location === 'raid_results') {
    report.raid_result = state.raid_result;
    await apply({action:'return_to_town'});
    report.gold_before = state.wallet.balances.gold;
  }
  requireFact(report.gold_before >= goal.min_gold, 'Current gold is below the minimum reserve');
  if (state.location === 'town' && state.pending_modal === 'activity_log') {
    await apply({action:'close_activity_log'});
  }
  const eventRecruits = () => state.facilities?.find(row=>row.id === 'town_event');
  if (goal.recruit_free_event_heroes && state.pending_modal === 'town_event') {
    report.stage = 'observe_town_event_recruits';
    requireFact(eventRecruits(), 'TOWN_EVENT_RECRUIT_STATE_UNAVAILABLE');
  }
  while (state.pending_modal === 'town_event' && eventRecruits()?.can_recruit &&
      (goal.recruit_free_event_heroes || (goal.recruit_missing_party &&
        state.roster.filter(hero=>hero.party_eligible === true).length < 4))) {
    const candidate = [...eventRecruits().candidates].sort((a,b)=>b.resolve_xp - a.resolve_xp || compareGuid(a,b))[0];
    const receipt = await apply({action:'recruit',facility_id:'town_event',hero_guid:candidate.guid});
    requireFact(state.roster.some(hero=>hero.guid === candidate.guid && hero.party_eligible === true),
      'The event recruit is unavailable for the next expedition');
    (report.automatic_recruits ??= []).push(receipt.effect);
  }
  if (state.location === 'town' && state.pending_modal === 'town_event' && state.capabilities.includes('ack_town_event')) {
    await apply({action:'ack_town_event'});
  }
  requireFact(state.pending_modal === null, 'Unexpected or unknown in-game modal');
  report.stage = 'plan_expedition';
  const missing = 4 - state.roster.filter(hero=>hero.party_eligible === true).length;
  if (goal.recruit_missing_party && missing > 0 && state.location === 'town') {
    const stagecoach = () => state.facilities?.find(row=>row.id === 'stage_coach');
    const initial = stagecoach();
    requireFact(initial?.available && initial.candidates.length >= missing &&
      initial.roster_capacity.limit - initial.roster_capacity.used >= missing,
    'The Stagecoach cannot fill the missing party positions');
    if (initial.panel_state !== 'active') await apply({action:'open_stagecoach'});
    report.automatic_recruits ??= [];
    for (let i = 0; i < missing; i++) {
      const candidate = [...stagecoach().candidates].sort((a,b)=>b.resolve_xp - a.resolve_xp || compareGuid(a,b))[0];
      requireFact(candidate, 'The Stagecoach candidates changed before the party was filled');
      const receipt = await apply({action:'recruit',facility_id:'stage_coach',hero_guid:candidate.guid});
      requireFact(state.roster.some(hero=>hero.guid === candidate.guid && hero.party_eligible === true),
        'The recruited hero is unavailable for the next expedition');
      report.automatic_recruits.push(receipt.effect);
    }
  }
  let party = chooseParty(state, goal, catalog, state.location === 'provision');
  async function prepareProvision() {
    if (state.location === 'town') {
      if (state.facilities?.some(row=>row.id === 'stage_coach' && row.panel_state === 'active')) {
        const deadline = performance.now() + 2000;
        while (!state.capabilities.includes('close_stagecoach') && state.pending_modal === null &&
               performance.now() < deadline) {
          await delay(150);
          try {
            state = await observe();
          } catch (error) {
            if (error.message === 'TOWN_GAME_PANEL_TRANSITION') continue;
            throw error;
          }
          requireFact(state.estate_id === estate_id && state.load_generation === load_generation && state.location === 'town',
            'The estate changed while waiting to close the Stagecoach');
        }
        requireFact(state.capabilities.includes('close_stagecoach'), 'TOWN_STAGECOACH_CLOSE_NOT_READY');
        await apply({action:'close_stagecoach'});
      }
      const facility = state.facilities?.find(row => trainingFacilities.includes(row.id) && row.panel_state === 'active');
      if (facility) {
        requireFact(facility.can_close === true, 'Active upgrade facility cannot be closed by the provider');
        await apply({action:'close_upgrade_facility', facility_id:facility.id});
      }
      // The Hamlet re-enables its embark button after closing a facility or the quest map.
      const deadline = performance.now() + 2000;
      while (!state.capabilities.includes('open_embark') && state.pending_modal === null &&
             performance.now() < deadline) {
        await delay(150);
        state = await observe();
        requireFact(state.estate_id === estate_id && state.load_generation === load_generation,
          'The estate changed while waiting for embark');
      }
      await apply({action:'open_embark'});
    }
    const quest = chooseQuest(state, goal);
    if (goal.supplies) checkFoodRecommendation(state, goal, quest);
    if (state.location === 'embark') {
      if (state.quests.selected_instance_id !== quest.instance_id) {
        await apply({action:'select_quest', quest_instance_id:quest.instance_id});
      }
      if (report.training?.purchases.length) {
        requireFact(party.order.every(guid => state.roster.some(hero => hero.guid === guid && hero.party_eligible === true)),
          'A trained expedition party member is ineligible for the selected live quest');
      } else {
        party = chooseParty(state, goal, catalog);
      }
      for (const [index, guid] of party.order.entries()) {
        if (state.party.hero_guids[index] !== guid) await apply({action:'party_slot', hero_guid:guid, slot:index + 1});
      }
      requireFact(equal(state.party.hero_guids, party.order), 'Live embark party differs from the requested formation');
      if (report.training?.purchases.length) party = chooseParty(state, goal, catalog, true);
      await apply({action:'open_provision'});
    }
    requireFact(state.location === 'provision' && state.quests?.selected_instance_id === quest.instance_id &&
      equal(state.party.hero_guids, party.order), 'Wrong quest, party, or scene in live provision state');
    return quest;
  }

  let supplyReserve = goal.supply_budget_gold ?? 0;
  if (goal.supplies === undefined) {
    const townBeforeQuote = state.location === 'town';
    const previousWallet = state.wallet.balances;
    const quest = await prepareProvision();
    report.stage = 'plan_automatic_supplies';
    const plan = planSupplies(state, goal, quest);
    goal.supplies = plan.supplies;
    supplyReserve = plan.quote.cost.gold ?? 0;
    report.automatic_supplies = {quest_instance_id:quest.instance_id, ...plan};
    if (townBeforeQuote && (goal.rest?.max_gold || goal.training?.max_gold || goal.treatment?.max_gold)) {
      requireFact(state.supplies.refund && Object.values(state.supplies.refund).every(value=>value === 0),
        'The quote-only provision visit would credit a refund');
      await apply({action:'close_provision'});
      await apply({action:'close_embark'});
      requireFact(equal(state.wallet.balances,previousWallet), 'The reconnaissance quote changed the wallet');
      party = chooseParty(state, goal, catalog);
    }
  } else if (state.quests || ((goal.rest || goal.training || goal.treatment) && state.location === 'town')) {
    checkFoodRecommendation(state, goal, chooseQuest(state, goal));
  }
  if (goal.treatment) {
    const treatment = report.treatment = {gold_spent:0,assigned:[]};
    if (state.location !== 'town') {
      treatment.reason = 'TREATMENT_AVAILABLE_ONLY_IN_TOWN';
    } else {
      const candidates = state.roster.filter(hero => !party.order.includes(hero.guid) && hero.activity === null).sort(compareGuid);
      for (const hero of candidates) {
        const quoteAvailableTreatment = () => {
          const current = state.roster.find(row => row.guid === hero.guid);
          const available = state.wallet.balances.gold - goal.min_gold - supplyReserve;
          const budget = Math.min(available,goal.treatment.max_gold - treatment.gold_spent);
          return treatmentQuote(call,state,current,goal.treatment,budget);
        };
        const quote = await quoteAvailableTreatment();
        const receipt = quote && await apply(quote.operation,quote.cost,false,quoteAvailableTreatment);
        if (!receipt) continue;
        treatment.gold_spent += receipt.effect.actual_cost.gold;
        treatment.assigned.push({hero_guid:hero.guid,treatment:receipt.effect.treatment,...receipt.effect.activity_after});
      }
    }
  }
  if (goal.rest) {
    const rest = report.rest = {gold_spent:0, assigned:[], skipped:[]};
    if (state.location !== 'town') {
      rest.reason = 'REST_AVAILABLE_ONLY_IN_TOWN';
    } else {
      const candidates = state.roster.filter(hero => !party.order.includes(hero.guid) &&
        hero.activity === null && hero.stress >= goal.rest.stress_at_least).sort((a, b) => byStress(b, a));
      if (!candidates.length) rest.reason = 'NO_SPARE_HERO_ABOVE_STRESS_THRESHOLD';
      for (const hero of candidates) {
        const quoteAvailableRest = () => {
          const current = state.roster.find(row => row.guid === hero.guid);
          if (current?.activity !== null || !state.capabilities.includes('rest')) return null;
          const available = state.wallet.balances.gold - goal.min_gold - supplyReserve;
          return restQuote(state, current, Math.min(available, goal.rest.max_gold - rest.gold_spent));
        };
        const quote = quoteAvailableRest();
        const receipt = quote && await apply(quote.operation, quote.cost, false, quoteAvailableRest);
        if (!receipt) {
          rest.skipped.push({hero_guid:hero.guid, reason:'NO_AVAILABLE_ADMISSION_WITHIN_BUDGET'});
          continue;
        }
        rest.gold_spent += receipt.effect.actual_cost.gold ?? 0;
        rest.assigned.push({hero_guid:hero.guid, ...receipt.effect.activity_after});
      }
    }
  }

  if (goal.training) {
    report.stage = 'plan_training';
    const reserve = supplyReserve;
    const training = report.training = {gold_spent:0, supply_gold_reserved:reserve, purchases:[], skipped:[]};
    const remainingGold = () => Math.min(goal.training.max_gold - training.gold_spent,
      state.wallet.balances.gold - goal.min_gold - reserve);
    if (state.location !== 'town') {
      training.reason = 'TRAINING_AVAILABLE_ONLY_IN_TOWN';
    } else {
      party = chooseParty(state, goal, catalog);
      const facilities = goal.training.facilities ?? trainingFacilities;
      for (const facilityId of facilities) {
        if (remainingGold() <= 0) break;
        const facility = () => state.facilities?.find(row => row.id === facilityId);
        if (facility()?.available !== true || (facility().panel_state !== 'active' &&
          (facility().panel_state !== 'closed' || !state.capabilities.includes('open_upgrade_facility')))) {
          training.skipped.push({facility_id:facilityId, reason:'UPGRADE_FACILITY_UNAVAILABLE'});
          continue;
        }
        if (facility().panel_state === 'closed') await apply({action:'open_upgrade_facility', facility_id:facilityId});
        const guild = facilityId === 'guild';
        const healerGuid = party.healer?.hero_guid;
        const trainees = guild && healerGuid ? [healerGuid, ...party.order.filter(guid => guid !== healerGuid)] : party.order;
        for (const guid of trainees) {
          if (remainingGold() <= 0) break;
          const currentHero = () => state.roster.find(hero => hero.guid === guid);
          const hero = currentHero();
          if (hero?.party_eligible !== true || hero.activity !== null || !nonempty(hero.class_id) ||
            (guild && !Array.isArray(hero.selected_combat_skills)) ||
            !facility()?.selectable_hero_guids?.includes(guid) ||
            (facility().selected_hero_guid !== guid && !state.capabilities.includes('select_upgrade_hero'))) {
            training.skipped.push({facility_id:facilityId, hero_guid:guid, reason:'UPGRADE_HERO_NOT_OBSERVED_ELIGIBLE'});
            continue;
          }
          if (facility().selected_hero_guid !== guid) {
            await apply({action:'select_upgrade_hero', facility_id:facilityId, hero_guid:guid});
          }
          const preferredId = guid === healerGuid ? hero.class_id + '.' + party.healer.skill_id : null;
          for (const kind of guild ? ['skill'] : ['weapon', 'armour']) {
            if (remainingGold() <= 0) break;
            const quote = state.capabilities.includes('upgrade') &&
              trainingQuote(facility(), currentHero(), kind, preferredId, remainingGold());
            if (!quote) {
              training.skipped.push({facility_id:facilityId, hero_guid:guid, kind, reason:'NO_MATCHING_LIVE_UPGRADE_WITHIN_BUDGET'});
              continue;
            }
            const receipt = await apply({action:'upgrade', facility_id:facilityId, hero_guid:guid,
              upgrade_id:quote.id, target_level:quote.target_level}, quote.cost);
            training.gold_spent += receipt.effect.actual_cost.gold ?? 0;
            training.purchases.push({facility_id:facilityId, ...receipt.effect});
          }
        }
      }
      if (remainingGold() <= 0) training.reason = 'TRAINING_BUDGET_EXHAUSTED';
    }
  }

  const quest = await prepareProvision();
  if (report.automatic_supplies) requireFact(quest.instance_id === report.automatic_supplies.quest_instance_id,
    'The selected quest changed after the live supply plan');
  report.quest = quest;
  report.party = party;

  report.stage = 'quote_supply_cart';
  report.supply_gold_spent = 0;
  let cart = report.initial_supply_quote = quoteCart(state, goal, report.supply_gold_spent);
  while (cart.items.length) {
    const item = cart.items[0];
    const receipt = await apply({action:'buy', facility_id:'provision', item_type:item.type, item_id:item.id, quantity:1},
      item.unit_cost);
    report.supply_gold_spent += receipt.effect.actual_cost.gold ?? 0;
    requireFact(inventoryCount(state, item) === item.count + 1, 'Independent inventory readback differs from the purchase');
    report.stage = 'quote_supply_cart';
    cart = quoteCart(state, goal, report.supply_gold_spent);
  }

  const {instance_id, ...selectedQuest} = quest;
  const receipt = await apply({action:'depart'});
  requireFact(state.location === 'raid' && equal(state.quest, selectedQuest) && equal(state.party.hero_guids, party.order) &&
    receipt.effect.quest_instance_id === instance_id &&
    equal(state.supplies,receipt.effect.supplies) && equal(state.wallet,receipt.effect.wallet) &&
    equal(state.raid_navigation,receipt.effect.raid_navigation) &&
    goal.supplies.every(item => inventoryCount(state, item) >= item.quantity), 'Stable raid readback differs from the expedition goal');
  report.handoff = {operation_id:receipt.operation_id, estate_id, load_generation,
    quest:state.quest, party:state.party, healer:party.healer, supplies:state.supplies, wallet:state.wallet};
  if (state.raid_navigation !== undefined) report.handoff.raid_navigation = state.raid_navigation;
  report.stage = 'raid_verified';
  return report;
}

async function main(args, report) {
  const {values, positionals} = parseArgs({args, allowPositionals:true,
    options:{help:{type:'boolean'}, execute:{type:'boolean'}, receipt:{type:'string'}}});
  if (values.help) {
    console.log(usage);
    return false;
  }
  requireFact((values.execute && values.receipt === undefined && positionals.length === 2) ||
    (!values.execute && nonempty(values.receipt) && positionals.length === 1), usage);
  const config = loadConfig(path.resolve(positionals[0]));
  requireFact(config.town_backend === 'native' && config.town_native?.adapter === 'bridge' &&
    Number.isSafeInteger(config.town_native.pid) && config.town_native.pid > 0,
  'Use an explicit isolated live bridge config with a bound game PID');
  const engine = new Engine(config);
  const session = createRpcSession(engine);
  let id = 0;
  const rpc = (method, params) => session.handle({jsonrpc:'2.0', id:++id, method, params});
  const call = async (name, args) => {
    report.mcp_calls++;
    const reply = await rpc('tools/call', {name, arguments:args});
    if (reply.error) throw Error(reply.error.message);
    const result = reply.result.structuredContent ?? JSON.parse(reply.result.content[0].text);
    if (reply.result.isError && !result.status) throw Error(result.error ?? 'Failed MCP tool ' + name);
    return result;
  };
  try {
    const initialization = await rpc('initialize', {protocolVersion:'2025-06-18', capabilities:{},
      clientInfo:{name:'run-town-expedition', version:'1'}});
    requireFact(!initialization.error, initialization.error?.message);
    if (values.receipt !== undefined) {
      report.stage = 'receipt_lookup';
      report.receipt = await call('dd_town_native_receipt', {operation_id:values.receipt});
      if (report.receipt.status !== 'confirmed') process.exitCode = 1;
    } else {
      const goal = JSON.parse(await readFile(positionals[1], 'utf8'));
      await runTownExpedition(call, goal, {catalog:engine.catalog, report,
        onIntent:request => console.error(JSON.stringify({status:'dispatching', ...request}))});
    }
    return true;
  } finally {
    engine.native.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = {stage:'configuration', mcp_calls:0, receipts:[]};
  const started = performance.now();
  let showReport = true;
  try {
    showReport = await main(process.argv.slice(2), report);
  } catch (error) {
    report.error = error.message;
    process.exitCode = 1;
  }
  if (showReport) {
    report.elapsed_ms = Math.round(performance.now() - started);
    console.log(JSON.stringify(report, null, 2));
  }
}
