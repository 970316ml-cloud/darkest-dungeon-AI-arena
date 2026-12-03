import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {fileURLToPath} from 'node:url';
import {Native} from './native.mjs';
import {quotedNativeTownCost, verifyNativeTownOperation} from './town-native-operations.mjs';

const contractPeer = fileURLToPath(new URL('../tools/town-contract-peer.mjs', import.meta.url));
const townHost = fileURLToPath(new URL('../town-host/bin/verified/TownHost.dll', import.meta.url));
const steamTownExeHash = 'f9d914ca1d7d9ad3ff4f151a46e4853e532ce1f5f109f700b0c1381a3f7e0d12';
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const matchesRaidDoor = (offer, operation) => offer.target_area_id === operation.target_area_id &&
  offer.target_tile === operation.target_tile;
const validBattleActor = actor => nonempty(actor?.guid) && ['hero','monster'].includes(actor.kind);

function requireFact(value, reason) {
  if (!value) throw Error(reason);
}

function fileKey(id) {
  requireFact(nonempty(id) && Buffer.byteLength(id) <= 96, 'INVALID_ID: expected 1–96 UTF-8 bytes');
  return 'id-' + Buffer.from(id).toString('hex');
}

// Publish complete records atomically. Independent MCP processes can claim a request only once.
function publish(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const tmp = path.join(path.dirname(file), randomUUID() + '.tmp');
  fs.writeFileSync(tmp, JSON.stringify(value), {flag:'wx'});
  try {
    fs.linkSync(tmp, file);
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  } finally {
    fs.unlinkSync(tmp);
  }
}

function readRecord(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function bridgeClient(engine) {
  const {town_native: native, game_root, save_dir} = engine.config;
  requireFact(engine.config.town_backend === 'native' && nonempty(native?.copy_id), 'NATIVE_COPY_REQUIRED');
  const contract = native.adapter === 'contract-peer';
  const steam = !contract && native.exe_sha256 === steamTownExeHash;
  const liveProfile4 = !contract && native.allow_live_profile4 === true;
  const steamProfile = steam ? (liveProfile4 ? 'profile_4' : 'profile_8') : null;
  requireFact(!liveProfile4 || steam, 'TOWN_STEAM_BINDING_REQUIRED');
  if (steam) {
    const parent = path.dirname(save_dir);
    requireFact(path.isAbsolute(save_dir) && path.basename(save_dir).toLowerCase() === steamProfile,
      'TOWN_STEAM_BINDING_REQUIRED');
    if (liveProfile4) {
      const app = path.dirname(parent);
      const account = path.dirname(app);
      requireFact(path.basename(parent).toLowerCase() === 'remote' && path.basename(app) === '262060' &&
        /^[0-9]+$/.test(path.basename(account)) && path.basename(path.dirname(account)).toLowerCase() === 'userdata',
      'TOWN_STEAM_BINDING_REQUIRED');
    } else {
      requireFact(path.basename(parent).toLowerCase() === 'darkest', 'TOWN_STEAM_BINDING_REQUIRED');
    }
  }
  // Match the contract peer's canonical temp-copy paths on redirected Windows profiles.
  // The live adapter continues to require its configured path and independent binding.
  const scope = {copy_id:native.copy_id, game_root:contract ? fs.realpathSync(game_root) : game_root,
    save_dir:contract ? fs.realpathSync(save_dir) : save_dir};
  requireFact(contract || native.adapter === 'bridge', 'NATIVE_ADAPTER_REQUIRED');
  if (!contract) scope.pid = native.pid;
  function call(name, args = {}) {
    if (!engine.townPeer) {
      let helper;
      if (contract) {
        helper = new Native(process.execPath, {spawnImpl:(exe,_args,options) => spawn(exe,[contractPeer],options)});
      } else {
        if (!Number.isSafeInteger(native.pid) || native.pid <= 0) {
          throw Error('TOWN_NATIVE_UNSUPPORTED: configure the PID of a compatible town provider');
        }
        if (!liveProfile4) {
          const marker = readRecord(path.join(save_dir,'.town-offline-copy.json'));
          requireFact(marker?.copy_id === native.copy_id && nonempty(marker.game_root) &&
            path.isAbsolute(marker.game_root) && !path.relative(game_root, marker.game_root), 'OFFLINE_COPY_BINDING_REQUIRED');
        }
        requireFact(/^[0-9a-f]{64}$/i.test(native.exe_sha256 ?? ''), 'OFFLINE_COPY_EXE_FINGERPRINT_REQUIRED');
        helper = new Native(townHost);
      }
      // The engine owns the lifetime of this single transport, including outstanding requests.
      engine.native.close();
      engine.native = helper;
      engine.townPeer = true;
    }
    const target = contract ? {} : {expected_exe:path.join(game_root,steam?'_windows':'_windowsnosteam','win64','Darkest.exe'),
      expected_sha256:native.exe_sha256,offline_copy_only:!liveProfile4,
      ...(liveProfile4 ? {allow_live_profile4:true} : {})};
    return engine.native.call(name,{...scope,...target,...args});
  }
  return {scope,source:contract ? 'contract-peer' : 'native-bridge',live:!contract,liveProfile4,steamProfile,call};
}

function validateState(state, client) {
  const {scope, source, live} = client;
  requireFact(state?.source === source && state.live === live && state.copy_id === scope.copy_id &&
    typeof state.game_root === 'string' && !path.relative(scope.game_root,state.game_root) &&
    typeof state.save_dir === 'string' && !path.relative(scope.save_dir,state.save_dir), 'WRONG_COPY_OR_SOURCE');
  if (live) requireFact(state.pid === scope.pid && state.offline_copy === !client.liveProfile4 &&
    (!client.steamProfile || state.profile === client.steamProfile) &&
    state.input_mode === 'semantic_id', client.steamProfile ? 'TOWN_STEAM_BINDING_MISMATCH' : 'OFFLINE_NATIVE_BINDING_MISMATCH');
  requireFact(nonempty(state.estate_id) && nonempty(state.load_generation) && nonempty(state.state_token) &&
    ['town','embark','provision','raid','raid_loading','raid_results'].includes(state.location), 'INCOMPLETE_TOWN_IDENTITY_OR_WRONG_LOCATION');
  requireFact(Array.isArray(state.roster) && state.roster.every(hero => nonempty(hero?.guid) &&
    typeof hero.party_eligible === 'boolean'), 'INCOMPLETE_ROSTER');
  const roster = new Set(state.roster.map(hero => hero.guid));
  const party = state.party?.hero_guids;
  requireFact(roster.size === state.roster.length && Array.isArray(party) && party.length === 4 &&
    party.every(guid => guid === null || roster.has(guid)) &&
    new Set(party.filter(guid => guid !== null)).size === party.filter(guid => guid !== null).length, 'INVALID_TOWN_PARTY');
  const balances = state.wallet?.balances;
  requireFact(balances && !Array.isArray(balances) && Object.hasOwn(balances,'gold') &&
    Object.values(balances).every(n => Number.isSafeInteger(n) && n >= 0), 'INCOMPLETE_WALLET');
  requireFact(Array.isArray(state.capabilities) && state.capabilities.every(nonempty), 'MISSING_CAPABILITIES');
  return state;
}

// The public token binds even a short provider revision to its copy, estate and load.
function token(state) {
  return Buffer.from(JSON.stringify([state.source,state.copy_id,state.estate_id,state.load_generation,state.state_token])).toString('base64url');
}

async function observe(client, includeActions = false) {
  return validateState(await client.call('town_state',{include_available_actions:includeActions}), client);
}

const treatmentMode = mode => mode === 1 || mode === 2;
const treatmentGold = cost => cost && typeof cost === 'object' && !Array.isArray(cost) &&
  Object.keys(cost).length === 1 && Number.isSafeInteger(cost.gold) && cost.gold >= 0;

async function quoteTreatment(client, state, {activity_id,seat_id,hero_guid,trait_id,mode}) {
  requireFact(state.location === 'town' && state.pending_modal === null && state.capabilities.includes('treatment_quote'),
    'TOWN_TREATMENT_QUOTE_UNAVAILABLE');
  requireFact(/^[1-9][0-9]*$/.test(seat_id), 'INVALID_TREATMENT_SEAT_ID');
  requireFact(trait_id === undefined ? mode === undefined : nonempty(trait_id) && treatmentMode(mode),
    'TOWN_TREATMENT_CHOICE_REQUIRES_TRAIT_AND_MODE');
  const selected = trait_id === undefined ? {} : {trait_id,mode};
  const reply = await client.call('town_treatment_quote',{activity_id,seat_id,hero_guid,...selected,
    estate_id:state.estate_id,load_generation:state.load_generation,state_token:state.state_token});
  requireFact(reply?.estate_id === state.estate_id && reply.load_generation === state.load_generation &&
    reply.state_token === state.state_token && reply.facility_id === 'sanitarium' &&
    reply.activity_id === activity_id && reply.seat_id === seat_id && reply.hero_guid === hero_guid,
    'TOWN_TREATMENT_QUOTE_IDENTITY_MISMATCH');
  requireFact(Array.isArray(reply.options) && reply.options.every(option =>
    nonempty(option?.trait_id) && nonempty(option.trait_kind) && Array.isArray(option.modes) &&
    option.modes.length > 0 && option.modes.every(treatmentMode)), 'TOWN_TREATMENT_OPTIONS_INVALID');
  if (trait_id !== undefined) {
    requireFact(reply.treatment?.trait_id === trait_id && reply.treatment.mode === mode &&
      reply.options.some(option => option.trait_id === trait_id && option.trait_kind === reply.treatment.trait_kind &&
        option.modes.includes(mode)), 'TOWN_TREATMENT_QUOTE_SELECTION_MISMATCH');
    requireFact(treatmentGold(reply.cost), 'TOWN_TREATMENT_QUOTE_COST_INVALID');
  }
  return {...reply, source:state.source, live:state.live, copy_id:state.copy_id, state_token:token(state)};
}

async function combatOptions(client, state, skillId) {
  const battle = state.raid_battle;
  requireFact(state.live && state.location === 'raid' && state.pending_modal === null &&
    battle?.current_actor?.kind === 'hero' && equal(battle.current_actor,battle.selected_actor) &&
    [29,30].includes(battle.phase_code),'RAID_COMBAT_OWNER_UNAVAILABLE');
  const skill = skillId === undefined ? {} : {skill_id:skillId};
  const result = await client.call('town_combat_options',{estate_id:state.estate_id,load_generation:state.load_generation,
    state_token:state.state_token,...skill});
  requireFact(result.estate_id === state.estate_id && result.load_generation === state.load_generation &&
    result.state_token === state.state_token && equal(result.turn,battle) &&
    Array.isArray(result.skill_ids) && result.skill_ids.every(nonempty), 'RAID_COMBAT_OPTIONS_IDENTITY_MISMATCH');
  if (skillId !== undefined) requireFact(result.skill_id === skillId && result.skill_ids.includes(skillId) &&
    Array.isArray(result.targets) && result.targets.every(validBattleActor), 'RAID_COMBAT_TARGET_READBACK_MISMATCH');
  return {...result, source:state.source,live:state.live,state_token:token(state)};
}

function treatmentSeat(state, operation) {
  const facility = state.facilities?.find(row => row.id === 'sanitarium');
  const activity = facility?.activities?.find(row => row.id === operation.activity_id);
  const seat = activity?.seats?.find(row => row.id === operation.seat_id);
  return {facility,activity,seat};
}

function verifyTreatment(before, after, operation, reply) {
  const {seat:seatBefore} = treatmentSeat(before, operation);
  const {seat:seatAfter} = treatmentSeat(after, operation);
  const hero = after.roster.find(row => row.guid === operation.hero_guid);
  const treatment = seatAfter?.treatments?.find(row => row.trait_id === operation.trait_id && row.mode === operation.mode);
  requireFact(after.location === 'town' && seatAfter?.hero_guid === operation.hero_guid && nonempty(treatment?.trait_kind) &&
    ['facility_id','activity_id','seat_id'].every(key => hero?.activity?.[key] === operation[key]),
    'TOWN_TREATMENT_ASSIGNMENT_READBACK_MISMATCH');
  if (reply.treatment !== undefined || reply.cost !== undefined)
    requireFact(equal(reply.treatment, treatment) && equal(reply.cost, operation.expected_cost), 'TOWN_TREATMENT_RECEIPT_MISMATCH');
  const wallet_before = before.wallet.balances;
  const wallet_after = after.wallet.balances;
  requireFact(equal(wallet_after, {...wallet_before,gold:wallet_before.gold-operation.expected_cost.gold}),
    'TOWN_TREATMENT_WALLET_READBACK_MISMATCH');
  requireFact(equal(after.party, before.party), 'TOWN_TREATMENT_PARTY_READBACK_MISMATCH');
  return {hero_guid:operation.hero_guid, treatment, actual_cost:operation.expected_cost,
    wallet_before,wallet_after,activity_before:null,activity_after:hero.activity,seat_before:seatBefore,seat_after:seatAfter};
}

function partyOrder(before, operation) {
  if (operation.action === 'party') return operation.hero_guids;
  const ranks = [...before.party.hero_guids];
  const old = ranks.indexOf(operation.hero_guid), target = operation.slot - 1;
  if (old >= 0) ranks[old] = ranks[target];
  ranks[target] = operation.hero_guid;
  return ranks;
}

const isParty = op => op.action === 'party' || op.action === 'party_slot';
const stagecoachNavigation = {
  open_stagecoach:{available:'can_open',before:'closed',after:'active'},
  close_stagecoach:{available:'can_close',before:'active',after:'closed'}
};
const navigation = {open_embark:['town','embark'],open_provision:['embark','provision'],
  close_embark:['embark','town'],close_provision:['provision','embark'],close_upgrade_facility:['town','town'],
  open_stagecoach:['town','town'],close_stagecoach:['town','town']};

function provisionRefund(state) {
  const refund = state.supplies?.refund;
  requireFact(refund && typeof refund === 'object' && !Array.isArray(refund) &&
    Object.entries(refund).every(([key, amount]) => Object.hasOwn(state.wallet.balances,key) &&
      Number.isSafeInteger(amount) && amount >= 0 && Number.isSafeInteger(state.wallet.balances[key] + amount)),
  'TOWN_PROVISION_REFUND_UNAVAILABLE');
  return refund;
}

function itemQuantities(items) {
  requireFact(Array.isArray(items), 'TOWN_SUPPLIES_UNAVAILABLE');
  const quantities = new Map();
  for (const item of items) {
    requireFact(typeof item.type === 'string' && typeof item.id === 'string' && Number.isSafeInteger(item.amount) && item.amount > 0,
      'TOWN_SUPPLY_ITEM_INVALID');
    const key = JSON.stringify([item.type,item.id]);
    quantities.set(key,(quantities.get(key) ?? 0) + item.amount);
  }
  return quantities;
}

function suppliesByItem(state) {
  return itemQuantities(state.supplies?.items);
}

function combatSkillHero(state, guid) {
  const hero = state.roster.find(entry => entry.guid === guid);
  const selected = hero?.selected_combat_skills;
  requireFact(Array.isArray(selected) && selected.every(nonempty) && new Set(selected).size === selected.length,
    'TOWN_COMBAT_SKILL_HERO_INELIGIBLE');
  return hero;
}

function plannedCombatSkills(state, operation) {
  requireFact(state.location === 'town', 'TOWN_COMBAT_SKILL_HAMLET_NOT_READY');
  requireFact(nonempty(operation.skill_id) && Buffer.byteLength(operation.skill_id) < 0x40,
    'INVALID_COMBAT_SKILL_ID');
  const hero = combatSkillHero(state, operation.hero_guid);
  const choices = hero.combat_skill_options?.choices;
  requireFact(Array.isArray(choices), 'TOWN_COMBAT_SKILL_HERO_INELIGIBLE');
  const matches = choices.filter(choice => choice.id === operation.skill_id);
  requireFact(matches.length > 0, 'TOWN_COMBAT_SKILL_NOT_FOUND');
  requireFact(matches.length === 1, 'TOWN_COMBAT_SKILL_ID_AMBIGUOUS');
  const [choice] = matches;
  requireFact(choice.learned === true, 'TOWN_COMBAT_SKILL_NOT_LEARNED');
  requireFact(choice.manually_selectable === true, 'TOWN_COMBAT_SKILL_NOT_MANUALLY_SELECTABLE');
  const selected = hero.selected_combat_skills;
  if (selected.includes(operation.skill_id) === operation.equipped) return selected;
  if (!operation.equipped) return selected.filter(skill => skill !== operation.skill_id);
  requireFact(choice.can_equip === true, 'TOWN_COMBAT_SKILL_CAPACITY_EXCEEDED');
  return [...selected, operation.skill_id];
}

function preflight(before, operation) {
  requireFact(before.capabilities.includes(operation.action), 'UNSUPPORTED_TOWN_OPERATION: ' + operation.action);
  if (operation.action === 'close_activity_log') {
    requireFact(before.location === 'town' && before.pending_modal === 'activity_log', 'TOWN_ACTIVITY_LOG_NOT_PRESENT');
    return {};
  }
  if (operation.action === 'ack_town_event') {
    requireFact(before.location === 'town' && before.pending_modal === 'town_event', 'TOWN_EVENT_NOT_PRESENT');
    return {};
  }
  if (operation.action === 'recruit' && operation.facility_id === 'town_event') {
    requireFact(before.live && before.pending_modal === 'town_event', 'TOWN_EVENT_NOT_PRESENT');
    return quotedNativeTownCost(operation, before);
  }
  if (operation.action === 'raid_ack_tutorial') {
    requireFact(before.live && before.location === 'raid' && before.pending_modal === 'raid_tutorial' &&
      before.raid_tutorial?.id === operation.tutorial_id && before.raid_tutorial.can_acknowledge === true,
    'TOWN_RAID_TUTORIAL_MISMATCH');
    return {};
  }
  if (operation.action === 'raid_feed_party') {
    const hunger = before.raid_hunger;
    requireFact(before.live && before.location === 'raid' && before.pending_modal === 'raid_hunger' &&
      hunger?.can_feed === true && hunger.area_id === operation.area_id && hunger.tile === operation.tile &&
      hunger.food_required === operation.expected_food, 'TOWN_RAID_HUNGER_MISMATCH');
    return {};
  }
  if (operation.action === 'raid_use_torch') {
    requireFact(before.live && before.location === 'raid' && before.pending_modal === null &&
      before.raid_torch?.can_use === true, 'TOWN_RAID_TORCH_NOT_AVAILABLE');
    return {};
  }
  if (before.live) requireFact(before.pending_modal === null,'TOWN_MODAL_PENDING_OR_UNKNOWN');
  if (operation.action === 'return_to_town') {
    requireFact(before.location === 'raid_results' && before.raid_result?.can_return === true &&
      typeof before.raid_result.quest_completed === 'boolean', 'TOWN_RETURN_REQUIRES_RAID_RESULTS');
    return {};
  }
  if (operation.action === 'retreat_raid') {
    requireFact(before.live && before.location === 'raid' && before.raid_navigation?.in_battle === false &&
      nonempty(operation.quest_id) && before.quest?.id === operation.quest_id, 'TOWN_RETREAT_REQUIRES_ACTIVE_QUEST_OUTSIDE_BATTLE');
    return {};
  }
  if (operation.action === 'finish_raid') {
    requireFact(before.live && before.location === 'raid' && before.raid_navigation?.in_battle === false &&
      before.raid_quest_completed === true && before.quest?.id === operation.quest_id,
      'TOWN_VICTORY_REQUIRES_COMPLETED_QUEST');
    return {};
  }
  if (operation.action === 'raid_cross_door') {
    requireFact(before.live && before.location === 'raid' && before.raid_navigation?.in_battle === false &&
      before.raid_navigation.door_transition_pending === false && Number.isInteger(operation.target_area_id) &&
      Number.isInteger(operation.target_tile) && before.raid_door_offers?.filter(offer =>
        before.raid_navigation.area_id === offer.from_area_id && matchesRaidDoor(offer,operation)).length === 1,
      'TOWN_RAID_DOOR_NOT_OFFERED');
    return {};
  }
  if (operation.action === 'raid_walk_tile') {
    const position = before.raid_navigation;
    requireFact(before.live && before.location === 'raid' && position?.area_kind === 'corridor' &&
      position.area_id === operation.area_id && position.in_battle === false && position.moving === false &&
      Number.isInteger(operation.target_tile) && Math.abs(position.tile - operation.target_tile) === 1 &&
      before.raid_walk_offers?.some(offer => offer.area_id === operation.area_id && offer.from_tile === position.tile &&
        offer.target_tile === operation.target_tile), 'TOWN_RAID_WALK_NOT_OFFERED');
    return {};
  }
  if (operation.action === 'raid_clear_obstacle') {
    const obstacle = before.raid_obstacle;
    const position = before.raid_navigation;
    requireFact(before.live && before.location === 'raid' && position?.in_battle === false &&
      position.obstacle_present === true && obstacle?.area_id === operation.area_id && obstacle?.tile === operation.tile &&
      obstacle.methods?.includes(operation.method), 'TOWN_RAID_OBSTACLE_NOT_AVAILABLE');
    return {};
  }
  if (operation.action === 'raid_combat_act') {
    const battle = before.raid_battle;
    requireFact(before.live && before.location === 'raid' && [29,30].includes(battle?.phase_code) &&
      equal(battle.current_actor,{guid:operation.hero_guid,kind:'hero'}) && equal(battle.current_actor,battle.selected_actor) &&
      battle.round === operation.round && battle.initiative_cursor === operation.initiative_cursor,
      'RAID_COMBAT_TURN_CHANGED');
    return {};
  }
  if (operation.action === 'raid_take_loot') {
    requireFact(before.live && before.location === 'raid' && before.raid_navigation?.in_battle === false &&
      before.raid_loot?.can_collect === true && before.raid_loot.items?.length > 0, 'TOWN_RAID_LOOT_NOT_AVAILABLE');
    suppliesByItem(before);
    itemQuantities(before.raid_loot.items);
    return {};
  }
  if (Object.hasOwn(navigation, operation.action)) {
    requireFact(before.location === navigation[operation.action][0],'TOWN_NAVIGATION_WRONG_LOCATION');
    if (operation.action === 'close_provision') {
      requireFact(nonempty(before.quests?.selected_instance_id),'TOWN_NAVIGATION_QUEST_UNAVAILABLE');
      provisionRefund(before);
    }
    if (Object.hasOwn(stagecoachNavigation, operation.action)) {
      const step = stagecoachNavigation[operation.action];
      const facility = before.facilities?.find(f => f.id === 'stage_coach');
      requireFact(facility?.panel_state === step.before && facility[step.available] === true,
        'TOWN_STAGECOACH_NAVIGATION_UNAVAILABLE');
    }
    if (operation.action === 'close_upgrade_facility') {
      const facility = before.facilities?.find(f => f.id === operation.facility_id);
      requireFact(facility?.panel_state === 'active' && facility.can_close === true,'TOWN_UPGRADE_FACILITY_CLOSE_UNAVAILABLE');
    }
    return {};
  }
  if (operation.action === 'select_quest') {
    requireFact(before.location === 'embark' && before.quests?.offers?.some(offer =>
      offer.instance_id === operation.quest_instance_id), 'QUEST_NOT_AVAILABLE');
    return {};
  }
  if (operation.action === 'depart') {
    requireFact(before.location === 'provision' && before.party.hero_guids.every(nonempty) &&
      before.quests?.offers?.some(offer => offer.instance_id === before.quests.selected_instance_id), 'TOWN_DEPARTURE_NOT_READY');
    suppliesByItem(before);
    return {};
  }
  if (operation.action === 'resume_raid') {
    requireFact(before.live && before.location === 'raid_loading' && nonempty(before.quest?.id),
      'TOWN_RESUME_REQUIRES_READY_RAID_LOADING');
    suppliesByItem(before);
    return {};
  }
  if (operation.action === 'treat') {
    const {facility,activity,seat} = treatmentSeat(before, operation);
    requireFact(before.location === 'town' && facility?.available === true && activity?.available === true &&
      seat?.available === true && seat.hero_guid === null &&
      before.roster.find(row => row.guid === operation.hero_guid)?.activity === null, 'TOWN_TREATMENT_SEAT_OR_HERO_UNAVAILABLE');
    requireFact(treatmentGold(operation.expected_cost) && operation.expected_cost.gold <= before.wallet.balances.gold,
      'TOWN_TREATMENT_EXPECTED_COST_INVALID_OR_UNAFFORDABLE');
    return operation.expected_cost;
  }
  if (operation.action === 'open_upgrade_facility' || operation.action === 'select_upgrade_hero') {
    const facility = before.facilities?.find(f => f.id === operation.facility_id);
    requireFact(before.location === 'town' && facility?.available === true, 'TOWN_UPGRADE_FACILITY_UNAVAILABLE');
    if (operation.action === 'select_upgrade_hero') {
      requireFact(facility.panel_state === 'active' && facility.selectable_hero_guids?.includes(operation.hero_guid),
        'TOWN_UPGRADE_HERO_INELIGIBLE');
    }
    return {};
  }
  if (operation.action === 'equip_skill') {
    plannedCombatSkills(before, operation);
    return {};
  }
  if (!isParty(operation)) return quotedNativeTownCost(operation, before);
  const eligible = new Set(before.roster.filter(hero => hero.party_eligible).map(hero => hero.guid));
  if (operation.action === 'party_slot') {
    requireFact(Number.isInteger(operation.slot) && operation.slot >= 1 && operation.slot <= 4 &&
      eligible.has(operation.hero_guid),'INVALID_PARTY_SLOT_OR_HERO');
  } else {
    const order = operation.hero_guids;
    requireFact(Array.isArray(order) && order.length === 4 && new Set(order).size === 4 &&
      order.every(guid => eligible.has(guid)), 'PARTY_GUID_MISSING_OR_INELIGIBLE');
  }
  return {};
}

function common(claim) {
  const {source,live,copy_id,estate_id,load_generation} = claim.before;
  return {source,live,copy_id,estate_id,load_generation,operation_id:claim.operation_id};
}

function uncertain(claim, reason) {
  return {...common(claim), status:'unconfirmed', reason, query_with:'dd_town_native_receipt'};
}

async function settle(file, claim, client, reply) {
  const {before, operation} = claim;
  requireFact(reply?.operation_id === claim.operation_id && reply.copy_id === before.copy_id &&
    reply.estate_id === before.estate_id && reply.load_generation === before.load_generation &&
    reply.state_token === before.state_token && equal(reply.operation,operation), 'BRIDGE_RECEIPT_IDENTITY_MISMATCH');
  if (reply.status === 'unconfirmed') return uncertain(claim,reply.reason ?? 'AWAITING_PROVIDER_RECEIPT');
  let result;
  if (reply.status === 'rejected') {
    result = {...common(claim), status:'rejected', reason:reply.reason};
  } else {
    requireFact(reply.status === 'applied', 'AWAITING_PROVIDER_RECEIPT');
    const after = await observe(client);
    requireFact(after.estate_id === before.estate_id && after.load_generation === before.load_generation,
      'ESTATE_RELOADED_BEFORE_VERIFICATION');
    // Readiness controls may finish updating after these operations. The cases
    // below still verify their exact effect from independent readback.
    const selectingUpgradeHero = operation.action === 'select_upgrade_hero';
    const verifyEffectAcrossRevisions = selectingUpgradeHero ||
      ['recruit','depart','resume_raid','raid_cross_door','raid_walk_tile','raid_clear_obstacle','raid_combat_act','raid_take_loot',
        'raid_ack_tutorial','raid_feed_party','raid_use_torch']
        .includes(operation.action);
    requireFact(nonempty(reply.state_token_after) && (verifyEffectAcrossRevisions || after.state_token === reply.state_token_after),
      'STATE_CHANGED_SINCE_PROVIDER_RECEIPT');
    let effect;
    if (isParty(operation)) {
      requireFact(equal(after.party.hero_guids, partyOrder(before,operation)), 'PARTY_ORDER_READBACK_MISMATCH');
      requireFact(equal(after.wallet.balances,before.wallet.balances), 'WALLET_CHANGED_DURING_FORMATION');
      effect = {hero_guids:after.party.hero_guids};
    } else if (Object.hasOwn(navigation, operation.action)) {
      requireFact(after.location === navigation[operation.action][1], 'TOWN_NAVIGATION_READBACK_MISMATCH');
      effect = {location:after.location};
      if (operation.action === 'close_provision') {
        const refund = provisionRefund(before);
        const balances = Object.fromEntries(Object.entries(before.wallet.balances).map(([key, amount]) =>
          [key, amount + (Object.hasOwn(refund,key) ? refund[key] : 0)]));
        requireFact(after.provision_inventories_cleared === true, 'TOWN_PROVISION_CLEAR_READBACK_MISMATCH');
        requireFact(equal(after.party.hero_guids,before.party.hero_guids), 'TOWN_NAVIGATION_PARTY_READBACK_MISMATCH');
        requireFact(after.quests?.selected_instance_id === before.quests?.selected_instance_id,
          'TOWN_NAVIGATION_QUEST_READBACK_MISMATCH');
        requireFact(equal(after.wallet.balances,balances), 'TOWN_PROVISION_REFUND_READBACK_MISMATCH');
        effect.actual_refund = refund;
        effect.provision_inventories_cleared = true;
      } else {
        requireFact(equal(after.wallet.balances,before.wallet.balances), 'WALLET_CHANGED_DURING_TOWN_NAVIGATION');
        if (Object.hasOwn(stagecoachNavigation, operation.action)) {
          const facility = after.facilities?.find(f => f.id === 'stage_coach');
          requireFact(facility?.panel_state === stagecoachNavigation[operation.action].after,
            'TOWN_STAGECOACH_NAVIGATION_READBACK_MISMATCH');
          effect.facility_id = facility.id;
          effect.panel_state = facility.panel_state;
        }
        if (operation.action === 'close_upgrade_facility') {
          const facility = after.facilities?.find(f => f.id === operation.facility_id);
          requireFact(facility?.panel_state === 'closed','TOWN_UPGRADE_FACILITY_CLOSE_READBACK_MISMATCH');
          effect.facility_id = facility.id;
        }
      }
    } else if (operation.action === 'return_to_town') {
      requireFact(after.location === 'town' && equal(reply.raid_result,before.raid_result) &&
        equal(reply.wallet,after.wallet), 'TOWN_RETURN_READBACK_MISMATCH');
      effect = {location:after.location,raid_result:before.raid_result};
    } else if (operation.action === 'retreat_raid' || operation.action === 'finish_raid') {
      const victory = operation.action === 'finish_raid';
      requireFact(after.location === 'raid_results' && after.raid_result?.quest_completed === victory &&
        equal(reply.quest,before.quest) && equal(reply.raid_result,after.raid_result),
      victory ? 'TOWN_VICTORY_RESULTS_READBACK_MISMATCH' : 'TOWN_RETREAT_RESULTS_READBACK_MISMATCH');
      effect = {location:after.location,quest:before.quest,raid_result:after.raid_result};
    } else if (operation.action === 'raid_cross_door') {
      const position = after.raid_navigation;
      const offer = before.raid_door_offers.find(candidate => matchesRaidDoor(candidate,operation));
      const arrival = reply.raid_navigation;
      requireFact(after.location === 'raid' && position?.source === 'native-bridge' &&
        position.area_id === operation.target_area_id && position.tile === operation.target_tile &&
        position.door_transition_pending === false && arrival?.source === 'native-bridge' &&
        arrival.area_id === position.area_id && arrival.tile === position.tile && arrival.door_transition_pending === false &&
        equal(reply.raid_door_offer,offer) && equal(after.quest,before.quest) &&
        equal(after.party,before.party), 'TOWN_RAID_DOOR_READBACK_MISMATCH');
      effect = {location:after.location,quest:after.quest,raid_navigation:position,
        from_area_id:offer.from_area_id};
    } else if (operation.action === 'raid_walk_tile') {
      const position = after.raid_navigation;
      requireFact(after.location === 'raid' && position?.source === 'native-bridge' &&
        position.area_id === operation.area_id && position.tile === operation.target_tile &&
        position.moving === false && equal(reply.raid_navigation,position) &&
        equal(after.quest,before.quest) && equal(after.party,before.party), 'TOWN_RAID_WALK_READBACK_MISMATCH');
      effect = {location:after.location,raid_navigation:position,from_tile:before.raid_navigation.tile,
        interrupted:reply.interrupted === true};
      if (after.raid_obstacle) effect.raid_obstacle = after.raid_obstacle;
    } else if (operation.action === 'raid_clear_obstacle') {
      const position = after.raid_navigation;
      const shovelsUsed = operation.method === 'shovel' ? 1 : 0;
      const expected = suppliesByItem(before);
      if (shovelsUsed) {
        const key = JSON.stringify(['supply','shovel']);
        const count = expected.get(key) ?? 0;
        requireFact(count > 0, 'TOWN_RAID_OBSTACLE_SHOVEL_NOT_AVAILABLE');
        if (count === 1) expected.delete(key);
        else expected.set(key,count - 1);
      }
      requireFact(after.location === 'raid' && position?.area_id === operation.area_id && position.tile === operation.tile &&
        position.obstacle_present === false && position.interaction_pending === false && after.raid_obstacle === null &&
        reply.shovels_used === shovelsUsed && equal(reply.raid_navigation,position) &&
        equal(suppliesByItem(after),expected) && equal(after.quest,before.quest) && equal(after.party,before.party) &&
        equal(after.wallet,before.wallet), 'TOWN_RAID_OBSTACLE_READBACK_MISMATCH');
      effect = {area_id:position.area_id,tile:position.tile,method:operation.method,shovels_used:shovelsUsed,
        raid_navigation:position};
    } else if (operation.action === 'raid_combat_act') {
      const resolved = reply.raid_battle;
      requireFact(after.location === 'raid' && (resolved === null || (resolved &&
        (resolved.round !== operation.round || resolved.initiative_cursor !== operation.initiative_cursor ||
          ![29,30].includes(resolved.phase_code)))), 'RAID_COMBAT_ACTION_READBACK_MISMATCH');
      effect = {actor:before.raid_battle.current_actor,skill_id:operation.skill_id,
        target:{guid:operation.target_guid,kind:operation.target_kind},native_resolution:resolved,
        raid_battle:after.raid_battle ?? null};
    } else if (operation.action === 'raid_take_loot') {
      const collected = before.raid_loot.items;
      const expected = itemQuantities([...before.supplies.items,...collected]);
      requireFact(after.location === 'raid' && after.raid_loot === null && equal(reply.collected,collected) &&
        equal(itemQuantities(reply.supplies?.items),expected) && equal(suppliesByItem(after),expected) &&
        equal(after.quest,before.quest) && equal(after.party,before.party) && equal(after.wallet,before.wallet),
      'TOWN_RAID_LOOT_READBACK_MISMATCH');
      effect = {collected,supplies:after.supplies};
    } else if (operation.action === 'close_activity_log') {
      requireFact(after.location === 'town' && after.pending_modal !== 'activity_log' &&
        equal(after.wallet.balances,before.wallet.balances), 'TOWN_ACTIVITY_LOG_READBACK_MISMATCH');
      effect = {location:after.location,pending_modal:after.pending_modal};
    } else if (operation.action === 'raid_ack_tutorial') {
      requireFact(after.location === 'raid' && (after.raid_tutorial === null ||
        (after.raid_tutorial && after.raid_tutorial.id !== operation.tutorial_id)) &&
        equal(after.quest,before.quest) && equal(after.wallet,before.wallet), 'TOWN_RAID_TUTORIAL_READBACK_MISMATCH');
      effect = {tutorial_id:operation.tutorial_id,pending_modal:after.pending_modal};
    } else if (operation.action === 'raid_feed_party') {
      const position = after.raid_navigation;
      const expected = suppliesByItem(before);
      const key = JSON.stringify(['provision','']);
      const remaining = (expected.get(key) ?? 0) - operation.expected_food;
      if (remaining === 0) expected.delete(key);
      else expected.set(key,remaining);
      requireFact(remaining >= 0 && after.location === 'raid' && after.raid_hunger === null &&
        position?.area_id === operation.area_id && position.tile === operation.tile && position.interaction_pending === false &&
        reply.food_used === operation.expected_food && equal(suppliesByItem(after),expected) && equal(after.quest,before.quest) &&
        equal(after.wallet,before.wallet) && equal(after.party,before.party), 'TOWN_RAID_HUNGER_READBACK_MISMATCH');
      effect = {area_id:position.area_id,tile:position.tile,food_used:reply.food_used};
    } else if (operation.action === 'raid_use_torch') {
      const position = after.raid_navigation;
      const expected = suppliesByItem(before);
      const key = JSON.stringify(['supply','torch']);
      const remaining = (expected.get(key) ?? 0) - 1;
      if (remaining === 0) expected.delete(key);
      else expected.set(key,remaining);
      requireFact(remaining >= 0 && reply.torches_used === 1 && after.location === 'raid' &&
        after.raid_torch?.light > before.raid_torch.light && equal(suppliesByItem(after),expected) &&
        position?.area_id === before.raid_navigation.area_id && position.tile === before.raid_navigation.tile &&
        equal(after.quest,before.quest) && equal(after.wallet,before.wallet) && equal(after.party,before.party),
      'TOWN_RAID_TORCH_READBACK_MISMATCH');
      effect = {torches_used:1,light_before:before.raid_torch.light,light_after:after.raid_torch.light};
    } else if (operation.action === 'ack_town_event') {
      requireFact(after.location === 'town' && after.pending_modal === null,'TOWN_EVENT_READBACK_MISMATCH');
      requireFact(equal(after.wallet.balances,before.wallet.balances), 'WALLET_CHANGED_DURING_TOWN_EVENT');
      effect = {pending_modal:null};
    } else if (operation.action === 'select_quest') {
      requireFact(after.location === 'embark' && after.quests?.selected_instance_id === operation.quest_instance_id,
        'QUEST_SELECTION_READBACK_MISMATCH');
      requireFact(equal(after.wallet.balances,before.wallet.balances), 'WALLET_CHANGED_DURING_QUEST_SELECTION');
      effect = {quest_instance_id:after.quests.selected_instance_id};
    } else if (operation.action === 'depart' || operation.action === 'resume_raid') {
      const resuming = operation.action === 'resume_raid';
      const {instance_id, ...quest} = resuming ? before.quest :
        before.quests.offers.find(offer => offer.instance_id === before.quests.selected_instance_id);
      requireFact(after.location === 'raid' && equal(after.quest,quest), 'TOWN_RAID_QUEST_READBACK_MISMATCH');
      requireFact(equal(after.party.hero_guids,before.party.hero_guids), 'TOWN_RAID_PARTY_READBACK_MISMATCH');
      requireFact(equal(after.wallet.balances,before.wallet.balances), 'TOWN_RAID_WALLET_READBACK_MISMATCH');
      requireFact(equal(suppliesByItem(after),suppliesByItem(before)), 'TOWN_RAID_SUPPLIES_READBACK_MISMATCH');
      effect = {quest:after.quest,party:after.party,supplies:after.supplies,wallet:after.wallet};
      if (!resuming) effect.quest_instance_id = instance_id;
      const navigation = after.raid_navigation;
      requireFact(reply.raid_navigation === undefined || equal(reply.raid_navigation,navigation),
        'TOWN_RAID_NAVIGATION_READBACK_MISMATCH');
      if (navigation !== undefined) {
        requireFact(navigation?.source === 'native-bridge' && typeof navigation.in_battle === 'boolean' &&
          (navigation.area_id === null || Number.isSafeInteger(navigation.area_id)) &&
          (navigation.tile === null || Number.isSafeInteger(navigation.tile)), 'TOWN_RAID_NAVIGATION_READBACK_INVALID');
        effect.raid_navigation = navigation;
      }
    } else if (operation.action === 'open_upgrade_facility' || operation.action === 'select_upgrade_hero') {
      const facility = after.facilities?.find(f => f.id === operation.facility_id);
      requireFact(after.location === 'town' && facility?.panel_state === 'active', 'TOWN_UPGRADE_FACILITY_READBACK_MISMATCH');
      if (selectingUpgradeHero) {
        requireFact(facility.selected_hero_guid === operation.hero_guid, 'TOWN_UPGRADE_SELECTED_HERO_MISMATCH');
        requireFact(facility.quotes_observed === true, 'TOWN_UPGRADE_QUOTES_AWAITING_READBACK');
      }
      requireFact(equal(after.wallet.balances,before.wallet.balances), 'WALLET_CHANGED_DURING_UPGRADE_SETUP');
      effect = {facility_id:facility.id,selected_hero_guid:facility.selected_hero_guid};
    } else if (operation.action === 'equip_skill') {
      const selectedBefore = combatSkillHero(before, operation.hero_guid).selected_combat_skills;
      const expected = plannedCombatSkills(before, operation);
      const selectedAfter = combatSkillHero(after, operation.hero_guid).selected_combat_skills;
      requireFact(after.location === 'town' && equal(selectedAfter, expected), 'TOWN_COMBAT_SKILL_READBACK_MISMATCH');
      requireFact(equal(reply.selected_combat_skills_before, selectedBefore) &&
        equal(reply.selected_combat_skills_after, selectedAfter), 'TOWN_COMBAT_SKILL_RECEIPT_MISMATCH');
      requireFact(equal(after.wallet, before.wallet) && equal(after.party, before.party),
        'TOWN_COMBAT_SKILL_WALLET_OR_PARTY_CHANGED');
      effect = {hero_guid:operation.hero_guid, skill_id:operation.skill_id, equipped:operation.equipped,
        selected_combat_skills_before:selectedBefore, selected_combat_skills_after:selectedAfter};
    } else if (operation.action === 'treat') {
      effect = verifyTreatment(before, after, operation, reply);
    } else {
      effect = verifyNativeTownOperation(operation, before, after);
    }
    requireFact(after.state_token !== before.state_token ||
      (isParty(operation) && equal(before.party,after.party)) ||
      (operation.action === 'equip_skill' &&
        equal(effect.selected_combat_skills_before, effect.selected_combat_skills_after)) ||
      (operation.action === 'select_quest' && before.quests?.selected_instance_id === after.quests?.selected_instance_id) ||
      (operation.action === 'open_upgrade_facility' && before.facilities?.some(f =>
        f.id === operation.facility_id && f.panel_state === 'active')) ||
      (operation.action === 'select_upgrade_hero' && before.facilities?.some(f =>
        f.id === operation.facility_id && f.selected_hero_guid === operation.hero_guid)),
      'PROVIDER_REVISION_DID_NOT_ADVANCE');
    result = {...common(claim), status:'confirmed', operation, effect, before_party:before.party.hero_guids,
      after_party:after.party.hero_guids, wallet_after:after.wallet.balances, state_token_after:token(after)};
  }
  publish(file + '.result',result);
  return readRecord(file + '.result');
}

async function reconcile(file, claim, client) {
  const completed = readRecord(file + '.result');
  if (completed) return completed;
  try {
    const reply = await client.call('town_receipt', {operation_id:claim.operation_id,
      estate_id:claim.before.estate_id,load_generation:claim.before.load_generation});
    if (reply?.status === 'not_found') return uncertain(claim,'NO_PROVIDER_RECEIPT_FOR_DISPATCH');
    return await settle(file,claim,client,reply);
  } catch (error) {
    return uncertain(claim,error.message);
  }
}

export async function callNativeTownTool(engine,name,args,signal) {
  const client = bridgeClient(engine);
  if (name === 'dd_town_native_state') {
    const state = await observe(client,args.include_available_actions === true);
    const {available_actions,...base} = state;
    const result = {...base,state_token:token(state)};
    if (args.include_available_actions) result.available_actions = client.live ? available_actions ?? null : {
      actions:state.capabilities,party_eligible_guids:state.roster.filter(h => h.party_eligible).map(h => h.guid),
      ranks:[1,2,3,4]
    };
    return result;
  }
  if (name === 'dd_town_native_treatment_quote') {
    const state = await observe(client);
    requireFact(token(state) === args.state_token, 'STALE_STATE_TOKEN');
    signal?.throwIfAborted();
    return quoteTreatment(client,state,args);
  }
  if (name === 'dd_town_native_combat_options') {
    const state = await observe(client);
    requireFact(token(state) === args.state_token, 'STALE_STATE_TOKEN');
    signal?.throwIfAborted();
    return combatOptions(client,state,args.skill_id);
  }
  const file = path.join(engine.config.dispatch_guard_dir,'native-town',client.source,fileKey(client.scope.copy_id),fileKey(args.operation_id));
  const prior = readRecord(file);
  if (prior) requireFact(!path.relative(prior.before.game_root,client.scope.game_root) &&
    !path.relative(prior.before.save_dir,client.scope.save_dir),'RECEIPT_BELONGS_TO_DIFFERENT_COPY');
  if (name === 'dd_town_native_receipt') {
    if (!prior) return {status:'not_found',source:'local-dispatch-journal',operation_id:args.operation_id};
    return reconcile(file,prior,client);
  }
  requireFact(name === 'dd_town_native_operation','UNKNOWN_NATIVE_TOOL');
  function replay(existing) {
    requireFact(equal(existing.operation,args.operation) && token(existing.before) === args.state_token,'OPERATION_ID_CONFLICT');
    return reconcile(file,existing,client);
  }
  if (prior) return replay(prior);
  const before = await observe(client);
  if (token(before) !== args.state_token) {
    const concurrent = readRecord(file);
    if (concurrent) return replay(concurrent);
    throw Error('STALE_STATE_TOKEN');
  }
  const operation = args.operation;
  const quoted_cost = preflight(before,operation);
  if (operation.action === 'treat' || operation.action === 'raid_combat_act') {
    signal?.throwIfAborted();
    try {
      if (operation.action === 'treat') {
        const quote = await quoteTreatment(client,before,operation);
        requireFact(quote.eligible === true && quote.affordable === true, 'TOWN_TREATMENT_NOT_ELIGIBLE_OR_AFFORDABLE');
        requireFact(equal(quoted_cost,quote.cost), 'TOWN_TREATMENT_COST_CHANGED');
      } else {
        const options = await combatOptions(client,before,operation.skill_id);
        requireFact(before.raid_battle.phase_code !== 30 || options.selected_skill_id === operation.skill_id,
          'RAID_COMBAT_SELECTED_SKILL_CHANGED');
        requireFact(options.targets.some(target => target.guid === operation.target_guid &&
          target.kind === operation.target_kind), 'RAID_COMBAT_TARGET_NOT_LEGAL');
      }
    } catch (error) {
      const concurrent = readRecord(file);
      if (concurrent) return replay(concurrent);
      throw error;
    }
  }
  const claim = {operation_id:args.operation_id,operation,before};
  if (!args.execute) return {...common(claim),status:'preview',operation,before_party:before.party.hero_guids,quoted_cost,
    ...(operation.action === 'close_provision' ? {quoted_refund:before.supplies.refund} : {})};
  signal?.throwIfAborted();
  if (!publish(file,claim)) return replay(readRecord(file));
  try {
    const reply = await client.call('town_apply',{operation_id:args.operation_id,state_token:before.state_token,
      estate_id:before.estate_id,load_generation:before.load_generation,operation});
    return await settle(file,claim,client,reply);
  } catch (error) {
    return uncertain(claim,error.message);
  }
}
