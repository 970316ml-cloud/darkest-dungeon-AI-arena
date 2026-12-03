// Standalone NDJSON contract peer. The copy supplies the roster and balances.
// Town location and the four initially empty ranks are simulated for this process.
import {randomUUID} from 'node:crypto';
import {readFile, realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {isDeepStrictEqual} from 'node:util';
import {decodeDson} from '../src/dson.mjs';

const tempRoot = await realpath(tmpdir());
const generation = randomUUID();
const receipts = new Map();
let copy;
let facts;
let party = [null, null, null, null];
let revision = 0;

function inside(parent, child) {
  const relative = path.relative(parent, child);
  return !!relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function isolatedDir(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw Error('CONTRACT_ABSOLUTE_PATH_REQUIRED');
  const resolved = await realpath(dir);
  if (!inside(tempRoot, resolved)) throw Error('CONTRACT_TEMP_COPY_REQUIRED');
  return resolved;
}

async function readCopyFile(dir, name) {
  const file = await realpath(path.join(dir, name));
  if (!inside(dir, file)) throw Error('CONTRACT_FILE_OUTSIDE_COPY');
  return readFile(file);
}

async function bindCopy(request) {
  const [game_root, save_dir] = await Promise.all([
    isolatedDir(request.game_root), isolatedDir(request.save_dir)
  ]);
  const {copy_id} = request;
  const marker = JSON.parse(await readCopyFile(save_dir, '.town-contract-copy.json'));
  if (typeof copy_id !== 'string' || !copy_id || marker.copy_id !== copy_id)
    throw Error('CONTRACT_COPY_ID_MISMATCH');
  if (copy && (copy.copy_id !== copy_id || copy.game_root !== game_root || copy.save_dir !== save_dir))
    throw Error('CONTRACT_PROCESS_ALREADY_BOUND');
  copy ??= {copy_id, game_root, save_dir};
}

async function refresh() {
  const [game, estate, roster] = await Promise.all(['game', 'estate', 'roster'].map(async name =>
    decodeDson(await readCopyFile(copy.save_dir, `persist.${name}.json`)).base_root));
  if (!game?.estatename || !estate?.wallet || !roster?.heroes) throw Error('CONTRACT_COPY_DATA_INCOMPLETE');
  const balances = Object.fromEntries(Object.values(estate.wallet).map(({type, amount}) => [type, amount]));
  // Eligibility for the simulation: a rostered hero with a decoded, empty
  // building assignment. Game-specific level and quest restrictions are not modeled.
  const heroes = Object.entries(roster.heroes).map(([guid, entry]) => ({
    guid, party_eligible: entry.hero_file_data?.raw_data?.base_root?.['roster.building_name'] === ''
  }));
  const next = {estate_id: copy.copy_id + '/' + game.estatename, estate_name: game.estatename, roster: heroes, wallet: {balances}};
  if (facts && next.estate_id !== facts.estate_id) throw Error('CONTRACT_ESTATE_RELOADED_RESTART_PEER');
  if (JSON.stringify(next) !== JSON.stringify(facts)) revision++;
  facts = next;
}

function identity() {
  return {...copy, estate_id: facts.estate_id, estate_name: facts.estate_name,
    load_generation: generation, state_token: generation + '/' + revision};
}

function receipt(operation_id, status, reason) {
  return {operation_id, status, ...identity(), party: {hero_guids: [...party]}, ...(reason && {reason})};
}

function apply(request) {
  const {operation_id, operation} = request;
  const intent = {estate_id: request.estate_id, load_generation: request.load_generation,
    state_token: request.state_token, operation};
  const previous = receipts.get(operation_id);
  if (previous) return isDeepStrictEqual(previous.intent, intent)
    ? previous.result : receipt(operation_id, 'rejected', 'OPERATION_ID_CONFLICT');

  const eligible = new Set(facts.roster.filter(hero => hero.party_eligible).map(hero => hero.guid));
  let nextParty;
  let reason;
  if (request.load_generation !== generation || request.estate_id !== facts.estate_id) reason = 'ESTATE_OR_GENERATION_MISMATCH';
  else if (request.state_token !== identity().state_token) reason = 'STALE_STATE_TOKEN';
  else if (operation?.action === 'party') {
    const order = operation.hero_guids;
    if (Object.keys(operation).some(key => !['action', 'hero_guids'].includes(key)) ||
        !Array.isArray(order) || order.length !== 4 || new Set(order).size !== 4 ||
        order.some(guid => !eligible.has(guid))) reason = 'INVALID_PARTY';
    else nextParty = [...order];
  } else if (operation?.action === 'party_slot') {
    const {hero_guid, slot} = operation;
    if (Object.keys(operation).some(key => !['action', 'hero_guid', 'slot'].includes(key)) ||
        !eligible.has(hero_guid) || !Number.isInteger(slot) || slot < 1 || slot > 4) reason = 'INVALID_PARTY_SLOT';
    else {
      nextParty = [...party];
      const from = party.indexOf(hero_guid);
      if (from !== -1) nextParty[from] = party[slot - 1];
      nextParty[slot - 1] = hero_guid;
    }
  } else reason = 'UNSUPPORTED_OPERATION';

  if (!reason) {
    party = nextParty;
    revision++;
  }
  const result = {...receipt(operation_id, reason ? 'rejected' : 'applied', reason),
    state_token: request.state_token, ...(!reason && {state_token_after: identity().state_token}), operation};
  receipts.set(operation_id, {intent, result});
  return result;
}

async function dispatch(request) {
  await bindCopy(request);
  if (request.command === 'town_state') {
    await refresh();
    return {source: 'contract-peer', live: false, ...identity(), roster: facts.roster, wallet: facts.wallet,
      party: {hero_guids: [...party]}, capabilities: ['party', 'party_slot'], location: 'town'};
  }
  if (typeof request.operation_id !== 'string' || !request.operation_id) throw Error('OPERATION_ID_REQUIRED');
  if (request.command === 'town_receipt') {
    return receipts.get(request.operation_id)?.result ?? {operation_id: request.operation_id, status: 'not_found'};
  }
  if (request.command === 'town_apply') {
    if (!receipts.has(request.operation_id)) await refresh();
    return apply(request);
  }
  throw Error('UNSUPPORTED_COMMAND');
}

// Awaiting each line also serializes simultaneous compare-and-apply requests.
for await (const line of createInterface({input: process.stdin, crlfDelay: Infinity})) {
  try {
    const result = await dispatch(JSON.parse(line));
    process.stdout.write(JSON.stringify({ok: true, result}) + '\n');
  } catch (error) {
    process.stdout.write(JSON.stringify({ok: false, error: error.message}) + '\n');
  }
}
