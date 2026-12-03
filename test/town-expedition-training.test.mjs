import assert from 'node:assert/strict';
import test from 'node:test';
import {runTownExpedition} from '../tools/run-town-expedition.mjs';

const quest = {dungeon:'crypts', id:'q1', instance_id:'0:q1', difficulty:1, length:1};
const goal = {
  dungeon:'crypts', min_gold:1000, supply_budget_gold:500,
  supplies:[{type:'supply', id:'torch', quantity:2}], healer_skill_keywords:['divine_grace'],
  training:{max_gold:1000}
};
const catalog = {records:() => [{kind:'combat_skill', fields:{id:['divine_grace'], launch:['43']}}]};

function fixture({stock = 5, disableHeroAtEmbark = false, startInResults = false, startInVictory = false,
  staleSelection = false, delayEmbark = false, recommendedFood, partyShortage = false,
  raidNavigation, raidReadyAfterReceipt = false, staleRest = false, treatSpare = false} = {}) {
  const roster = ['crusader', 'highwayman', 'plague_doctor', 'vestal', 'occultist'].map((classId, index) => ({
    guid:String(index + 1), class_id:classId, party_eligible:true, activity:null, stress:index * 10,
    selected_combat_skills:classId === 'vestal' ? ['divine_grace', 'gods_comfort'] : []
  }));
  const state = {
    estate_id:'training-estate', load_generation:'live-fixture-load', state_token:'0',
    location:startInResults ? 'raid_results' : 'town', pending_modal:null, roster, party:{hero_guids:Array(4).fill(null)},
    capabilities:['open_embark', 'open_upgrade_facility', 'select_upgrade_hero', 'upgrade'],
    quests:{offers:[quest], selected_instance_id:quest.instance_id}, wallet:{balances:{gold:2200}},
    facilities:['guild', 'blacksmith'].map(id => ({id, available:true, panel_state:'closed', upgrades:[]}))
  };
  const stagecoach = {id:'stage_coach',available:true,panel_state:'closed',roster_capacity:{used:5,limit:9},
    candidates:[{guid:'6',resolve_xp:0},{guid:'9',resolve_xp:2}]};
  if (partyShortage) {
    roster[0].party_eligible = false;
    roster[4].party_eligible = false;
    state.facilities.push(stagecoach);
  }
  if (staleRest) {
    for (const [id,activity,price] of [['abbey','meditation',200],['tavern','bar',300]]) {
      state.facilities.push({id,available:true,activities:[{id:activity,available:true,
        seats:[{id:'1',available:true,hero_guid:null}],admissions:[{hero_guid:'5',cost:{gold:price}}]}]});
    }
    state.capabilities.push('rest');
  }
  if (treatSpare) {
    state.facilities.push({id:'sanitarium',available:true,activities:[
      {id:'disease_treatment',available:true,seats:[{id:'1',available:true,hero_guid:null}]}
    ]});
    state.capabilities.push('treat');
  }
  if (recommendedFood !== undefined) state.quests.recommended_food = {[quest.instance_id]:recommendedFood};
  let victoryObservations = 0;
  if (startInVictory) {
    const {instance_id, ...activeQuest} = quest;
    Object.assign(state,{location:'raid',quest:activeQuest,raid_quest_completed:true,
      raid_navigation:{in_battle:false,interaction_pending:false}});
    state.wallet.balances.gold = 900;
  } else if (startInResults) {
    state.raid_result = {page:0, quest_completed:false, can_return:true};
    state.wallet.balances.gold = 900;
  }
  const costs = {
    'vestal.divine_grace':400, 'vestal.gods_comfort':100, 'vestal.hand_of_light':50,
    'highwayman.weapon':500, 'highwayman.armour':100, 'occultist.weapon':30
  };
  const levels = new Map(Object.keys(costs).map(id => [id, 1]));
  const report = {receipts:[]};
  const dispatches = [];
  const torch = {type:'supply', id:'torch', available:true, stock, purchasable_quantity:stock, unit_cost:{gold:150}};
  const food = {type:'provision', id:'', available:true, stock:16, purchasable_quantity:16, unit_cost:{gold:75}};
  const shop = recommendedFood === undefined ? [torch] : [food,torch];
  let sequence = 0;
  let embarkDelay = null;
  let stagecoachCloseChecks = null;

  function selectHero(facility, hero) {
    for (const row of roster) row.upgrades = [];
    facility.selected_hero_guid = hero.guid;
    facility.quotes_observed = true;
    const ids = Object.keys(costs).filter(id => id.startsWith(hero.class_id + '.') &&
      (facility.id === 'blacksmith') === (id.endsWith('.weapon') || id.endsWith('.armour')));
    hero.upgrades = ids.map(id => ({id, facility_id:facility.id, level:levels.get(id)}));
    facility.upgrades = hero.upgrades.map(level => ({...level, hero_guid:hero.guid,
      available:true, target_level:level.level + 1, cost:{gold:costs[level.id]}}));
  }

  async function call(name, args) {
    if (name === 'dd_town_observe') {
      if (startInVictory && state.location === 'raid' && ++victoryObservations === 2) {
        state.capabilities.push('finish_raid');
        state.state_token = String(++sequence);
      }
      if (state.location === 'raid' && raidReadyAfterReceipt) {
        state.capabilities.push('retreat_raid');
        state.state_token = String(++sequence);
        raidReadyAfterReceipt = false;
      }
      if (embarkDelay === 0) {
        state.capabilities.push('open_embark');
        state.state_token = String(++sequence);
        embarkDelay = null;
      } else if (embarkDelay !== null) embarkDelay--;
      if (stagecoachCloseChecks === 0) {
        state.capabilities.push('close_stagecoach');
        state.state_token = String(++sequence);
        stagecoachCloseChecks = null;
      } else if (stagecoachCloseChecks !== null && stagecoachCloseChecks-- === 1) {
        throw Error('TOWN_GAME_PANEL_TRANSITION');
      }
      return structuredClone(state);
    }
    if (name === 'dd_town_native_treatment_quote') {
      assert.equal(args.hero_guid,'5');
      const trait={trait_id:'spotted_fever',trait_kind:'disease',modes:[2]};
      return {options:[trait],...(args.trait_id ? {eligible:true,affordable:true,cost:{gold:350}} : {})};
    }
    assert.equal(name, 'dd_town_native_operation');
    assert.equal(args.state_token, state.state_token);
    const op = args.operation;
    const offer = shop.find(row=>row.id === op.item_id && row.type === op.item_type);
    const facility = state.facilities.find(row => row.id === op.facility_id);
    const activity = facility?.activities?.find(row => row.id === op.activity_id);
    const quotedCost = op.action === 'upgrade' ? {gold:costs[op.upgrade_id]} : op.action === 'buy' ? offer.unit_cost :
      op.action === 'rest' ? activity.admissions.find(row=>row.hero_guid === op.hero_guid).cost :
      op.action === 'treat' ? op.expected_cost : {};
    if (!args.execute) return {status:'preview', quoted_cost:quotedCost};
    if (staleSelection && op.action === 'select_upgrade_hero') {
      staleSelection = false;
      state.state_token = String(++sequence);
      return {status:'rejected',reason:'STALE_STATE_TOKEN'};
    }
    if (staleRest && op.action === 'rest') {
      staleRest = false;
      activity.seats[0].available = false;
      state.state_token = String(++sequence);
      return {status:'rejected',reason:'STALE_STATE_TOKEN'};
    }
    dispatches.push(op);
    state.wallet.balances.gold -= quotedCost.gold ?? 0;
    let effect = {actual_cost:quotedCost};
    switch (op.action) {
      case 'finish_raid':
        assert.equal(op.quest_id,quest.id);
        assert(state.capabilities.includes('finish_raid'));
        state.location = 'raid_results';
        state.raid_result = {page:0,quest_completed:true,advances_week:true,can_return:true};
        break;
      case 'return_to_town':
        state.location = 'town';
        state.wallet.balances.gold = 2200;
        effect = {location:'town', raid_result:state.raid_result};
        delete state.raid_result;
        state.pending_modal = 'activity_log';
        break;
      case 'close_activity_log':
        assert.equal(state.pending_modal,'activity_log');
        state.pending_modal = null;
        break;
      case 'rest':
      case 'treat': {
        const hero = state.roster.find(row=>row.guid === op.hero_guid);
        hero.activity = {facility_id:op.facility_id,activity_id:op.activity_id,seat_id:op.seat_id};
        hero.party_eligible = false;
        activity.seats[0].hero_guid = op.hero_guid;
        activity.seats[0].available = false;
        effect = {...effect,hero_guid:op.hero_guid,activity_after:hero.activity};
        if (op.action === 'treat') effect.treatment = {trait_id:op.trait_id,mode:op.mode,trait_kind:'disease'};
        break;
      }
      case 'open_stagecoach':
        stagecoach.panel_state = 'active';
        state.capabilities.push('close_stagecoach');
        break;
      case 'recruit':
        assert.equal(stagecoach.panel_state,'active');
        stagecoach.candidates = stagecoach.candidates.filter(hero=>hero.guid !== op.hero_guid);
        roster.push({guid:op.hero_guid,class_id:'abomination',party_eligible:true,activity:null,stress:0,
          selected_combat_skills:[]});
        state.capabilities = state.capabilities.filter(capability=>capability !== 'close_stagecoach');
        stagecoachCloseChecks = 2;
        effect = {hero_guid:op.hero_guid};
        break;
      case 'close_stagecoach':
        assert(state.capabilities.includes('close_stagecoach'));
        state.capabilities = state.capabilities.filter(capability=>capability !== 'close_stagecoach');
        stagecoach.panel_state = 'closed';
        break;
      case 'open_upgrade_facility':
        for (const row of state.facilities) {
          row.panel_state = row === facility ? 'active' : 'closed';
          row.can_close = row === facility;
        }
        facility.selectable_hero_guids = roster.map(hero => hero.guid);
        break;
      case 'close_upgrade_facility':
        assert.equal(facility.panel_state, 'active');
        facility.panel_state = 'closed';
        facility.can_close = false;
        if (delayEmbark) {
          state.capabilities = state.capabilities.filter(action => action !== 'open_embark');
          embarkDelay = 1;
        }
        break;
      case 'select_upgrade_hero':
        selectHero(facility, roster.find(hero => hero.guid === op.hero_guid));
        break;
      case 'upgrade':
        levels.set(op.upgrade_id, op.target_level);
        selectHero(facility, roster.find(hero => hero.guid === op.hero_guid));
        effect = {...effect, hero_guid:op.hero_guid, upgrade_id:op.upgrade_id, level_after:op.target_level};
        break;
      case 'open_embark':
        assert(state.facilities.every(row => row.panel_state !== 'active'));
        state.location = 'embark';
        if (disableHeroAtEmbark) roster[3].party_eligible = false;
        break;
      case 'party_slot':
        state.party.hero_guids[op.slot - 1] = op.hero_guid;
        break;
      case 'open_provision':
        state.location = 'provision';
        state.facilities.push({id:'provision', offers:shop});
        state.supplies = {items:[],refund:{}};
        break;
      case 'close_provision':
        assert.deepEqual(state.supplies.items, []);
        state.facilities = state.facilities.filter(row=>row.id !== 'provision');
        delete state.supplies;
        state.location = 'embark';
        break;
      case 'close_embark':
        state.location = 'town';
        state.party.hero_guids = Array(4).fill(null);
        break;
      case 'buy': {
        const item = state.supplies.items.find(row=>row.type === op.item_type && row.id === op.item_id);
        if (item) item.amount++;
        else state.supplies.items.push({type:op.item_type,id:op.item_id,amount:1});
        offer.stock--;
        offer.purchasable_quantity--;
        break;
      }
      case 'depart': {
        const {instance_id, ...raidQuest} = quest;
        state.location = 'raid';
        state.quest = raidQuest;
        if (raidNavigation !== undefined) state.raid_navigation = raidNavigation;
        effect = structuredClone({quest_instance_id:instance_id, supplies:state.supplies, wallet:state.wallet,
          raid_navigation:state.raid_navigation});
        break;
      }
      default: assert.fail('Unexpected operation ' + op.action);
    }
    state.state_token = String(++sequence);
    return {status:'confirmed', operation_id:args.operation_id, state_token_after:state.state_token, effect};
  }

  return {report, dispatches, run:input => runTownExpedition(call, input, {catalog, report})};
}

test('training prefers the equipped healing skill and leaves the supply allowance untouched', async () => {
  const {run, report, dispatches} = fixture();
  await run(goal);
  assert.deepEqual(report.training.purchases.map(upgrade => upgrade.upgrade_id), ['vestal.divine_grace', 'highwayman.armour']);
  assert.equal(report.training.gold_spent, 500);
  assert.equal(report.training.supply_gold_reserved, 500);
  assert.equal(report.supply_gold_spent, 300);
  assert.equal(report.handoff.wallet.balances.gold, 1400);
  assert(!Object.hasOwn(report.handoff, 'raid_navigation'));
  assert.equal(report.stage, 'raid_verified');
  assert(!dispatches.some(op => op.hero_guid === '5'));
});

test('a definitively rejected rest refreshes eligibility and uses the remaining live seat once', async () => {
  const {run, report, dispatches} = fixture({staleRest:true});
  const {training, ...restGoal} = goal;
  await run({...restGoal,rest:{max_gold:300,stress_at_least:20}});
  assert.equal(report.rejected_receipts[0].operation.facility_id,'abbey');
  assert.equal(report.rejected_receipts[0].reason,'STALE_STATE_TOKEN');
  assert.equal(report.rest.assigned[0].facility_id,'tavern');
  assert.equal(report.rest.gold_spent,300);
  assert.equal(dispatches.filter(op=>op.action==='rest').length,1);
  assert.equal(report.handoff.wallet.balances.gold,1600);
});

test('treatment uses spare heroes and the budget after reserving departure supplies', async () => {
  const {training, ...baseGoal} = goal;
  const funded=fixture({treatSpare:true});
  await funded.run({...baseGoal,treatment:{max_gold:350}});
  assert.equal(funded.report.treatment.gold_spent,350);
  assert.deepEqual(funded.report.treatment.assigned.map(row=>row.hero_guid),['5']);
  assert.equal(funded.report.handoff.wallet.balances.gold,1550);

  const reserve=fixture({treatSpare:true});
  await reserve.run({...baseGoal,min_gold:1400,treatment:{max_gold:350}});
  assert.equal(reserve.report.treatment.gold_spent,0);
  assert(!reserve.dispatches.some(row=>row.action==='treat'));
  assert.equal(reserve.report.handoff.wallet.balances.gold,1900);
});

test('raid results settle before the next expedition budgets the new estate wallet', async () => {
  const raidNavigation = {source:'native-bridge',area_id:1215262578,tile:1,in_battle:false};
  const {run, report, dispatches} = fixture({startInResults:true,staleSelection:true,delayEmbark:true,
    raidNavigation,raidReadyAfterReceipt:true});
  await run(goal);
  assert.equal(dispatches[0].action, 'return_to_town');
  assert.equal(dispatches[1].action, 'close_activity_log');
  assert.equal(dispatches.at(-1).action, 'depart');
  assert.equal(report.raid_result.quest_completed, false);
  assert.equal(report.gold_before, 2200);
  assert.equal(report.handoff.wallet.balances.gold, 1400);
  assert.deepEqual(report.handoff.raid_navigation, raidNavigation);
  assert.equal(report.rejected_receipts.length,1);
  assert.equal(report.rejected_receipts[0].reason,'STALE_STATE_TOKEN');
  assert(!report.receipts.some(receipt=>receipt.operation_id === report.rejected_receipts[0].operation_id));
});

test('a completed live quest settles and collects rewards before budgeting a new expedition', async () => {
  const {run, report, dispatches} = fixture({startInVictory:true});
  await run(goal);
  assert.deepEqual(dispatches.slice(0,2).map(operation=>operation.action),['finish_raid','return_to_town']);
  assert.equal(report.raid_result.quest_completed,true);
  assert.equal(report.gold_before,2200);
  assert.equal(report.stage,'raid_verified');
});

test('a known game food recommendation prevents spending on an undersupplied expedition', async () => {
  const {run, dispatches} = fixture({recommendedFood:8});
  await assert.rejects(run({...goal,supplies:[{type:'provision',id:'',quantity:4}]}), /recommends 8 food/);
  assert.deepEqual(dispatches,[]);
});

test('automatic supplies quote the required food first and reserve the affordable cart before training', async () => {
  const {run, report, dispatches} = fixture({recommendedFood:4});
  await run({...goal,supplies:undefined});
  assert.deepEqual(report.automatic_supplies.supplies,[
    {type:'provision',id:'',quantity:4},{type:'supply',id:'torch',quantity:1}
  ]);
  assert.equal(report.automatic_supplies.quote.cost.gold,450);
  assert.equal(report.training.supply_gold_reserved,450);
  const actions = dispatches.map(op=>op.action);
  assert(actions.indexOf('close_embark') < actions.indexOf('upgrade'));
  assert(actions.indexOf('upgrade') < actions.indexOf('buy'));
  assert.equal(report.handoff.wallet.balances.gold,1250);
});

test('automatic supplies never start training or buying if the live food quote exceeds the allowance', async () => {
  const {run, dispatches} = fixture({recommendedFood:4});
  await assert.rejects(run({...goal,supplies:undefined,supply_budget_gold:250}), /exceeds supply_budget_gold/);
  assert(!dispatches.some(op=>['buy','upgrade','rest','depart'].includes(op.action)));
});

test('a goal can recruit an available Stagecoach candidate to fill a missing fourth seat', async () => {
  const {run, report, dispatches} = fixture({partyShortage:true,recommendedFood:4});
  await run({...goal,supplies:undefined,training:undefined,recruit_missing_party:true});
  assert.deepEqual(dispatches.slice(0,3).map(op=>op.action),['open_stagecoach','recruit','close_stagecoach']);
  assert.deepEqual(report.automatic_recruits,[{hero_guid:'9'}]);
  assert(report.handoff.party.hero_guids.includes('9'));
});

test('a smaller training cap chooses a cheaper equipped skill and honors the combined cap', async () => {
  const {run, report} = fixture();
  await run({...goal, training:{max_gold:150}});
  assert.deepEqual(report.training.purchases.map(upgrade => upgrade.upgrade_id), ['vestal.gods_comfort']);
  assert.equal(report.training.gold_spent, 100);
});

test('existing goals skip training and required supply allowance is checked before dispatch', async () => {
  const existing = fixture();
  await existing.run({...goal, training:undefined});
  assert.equal(existing.report.training, undefined);
  assert(!existing.dispatches.some(op => op.action.includes('upgrade')));

  const missingReserve = fixture();
  await assert.rejects(missingReserve.run({...goal, supply_budget_gold:undefined}), /Set supply_budget_gold/);
  assert.equal(missingReserve.dispatches.length, 0);

  const missingQuest = fixture();
  await assert.rejects(missingQuest.run({...goal, dungeon:'cove'}), /not currently offered/);
  assert.equal(missingQuest.dispatches.length, 0);
});

test('insufficient live stock stops before purchase or departure and preserves the training report', async () => {
  const {run, report, dispatches} = fixture({stock:1});
  await assert.rejects(run(goal), /observed stock or bag capacity/);
  assert.equal(report.training.gold_spent, 500);
  assert.equal(report.handoff, undefined);
  assert(!dispatches.some(op => ['buy', 'depart'].includes(op.action)));
});

test('ineligibility after opening embark stops instead of changing a paid training party', async () => {
  const {run, report, dispatches} = fixture({disableHeroAtEmbark:true});
  await assert.rejects(run(goal), /trained expedition party member is ineligible/);
  assert.equal(report.training.gold_spent, 500);
  assert(!dispatches.some(op => ['party_slot', 'buy', 'depart'].includes(op.action)));
});
