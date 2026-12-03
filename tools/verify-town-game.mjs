import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {loadConfig} from '../src/engine.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const report = {started_at:new Date().toISOString(), transport:'MCP stdio', game_party_verified:false,
  dispatch_requests:0, mcp_timings_ms:{}, stage:'configuration'};

// An independent stdio session for each call lets a receipt query survive a lost MCP connection.
async function call(configFile, name, args) {
  const started = performance.now(), stage = report.stage;
  const proc = spawn(process.execPath, ['src/server.mjs'], {
    cwd:root, stdio:['pipe','pipe','pipe'], windowsHide:true,
    env:{...process.env, DD_MCP_CONFIG:configFile, DD_MCP_NO_MONITOR:'1'}
  });
  let stderr = '', failure;
  proc.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
  proc.on('error', error => { failure = error; });
  proc.stdin.on('error', error => { failure = error; });
  const timeout = setTimeout(() => { failure = Error('MCP request timed out: ' + name); proc.kill(); }, 55000);
  const lines = createInterface({input:proc.stdout,crlfDelay:Infinity});
  const send = request => proc.stdin.write(JSON.stringify({jsonrpc:'2.0', ...request}) + '\n');
  try {
    send({id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},
      clientInfo:{name:'town-game-verifier',version:'1'}}});
    for await (const line of lines) {
      const message = JSON.parse(line);
      if (message.error) throw Error(message.error.message);
      if (message.id === 1) {
        assert.equal(message.result?.protocolVersion,'2025-06-18');
        send({method:'notifications/initialized'});
        if (name === 'dd_town_run' && args.execute === true) report.dispatch_requests++;
        send({id:2,method:'tools/call',params:{name,arguments:args}});
      } else if (message.id === 2) {
        const data = message.result.structuredContent ?? JSON.parse(message.result.content[0].text);
        if (message.result.isError && data.status === undefined) throw Error(data.error ?? JSON.stringify(data));
        return data;
      }
    }
    throw failure ?? Error('MCP exited before reply: ' + stderr);
  } finally {
    report.mcp_timings_ms[stage] = Math.round(performance.now() - started);
    clearTimeout(timeout);
    lines.close();
    proc.stdin.end();
  }
}

export function checkState(state,config,estateName,previousGeneration) {
  assert.equal(state.live,true,'Expected a live game observation');
  assert.equal(state.source,'native-bridge');
  assert.equal(state.offline_copy,true);
  assert.equal(state.input_mode,'semantic_id');
  assert.equal(state.pid,config.town_native.pid);
  assert.equal(state.copy_id,config.town_native.copy_id);
  assert.equal(path.relative(config.game_root,state.game_root),'');
  assert.equal(path.relative(config.save_dir,state.save_dir),'');
  assert.equal(state.estate_name,estateName,'Unexpected estate name');
  for (const field of ['estate_id','load_generation','state_token']) {
    assert(typeof state[field] === 'string' && state[field].length > 0,'Missing ' + field);
  }
  if (previousGeneration !== undefined) {
    assert.notEqual(state.load_generation,previousGeneration,'Load generation did not change');
  }
  assert(Object.hasOwn(state.wallet.balances,'gold') &&
    Object.values(state.wallet.balances).every(n => Number.isSafeInteger(n) && n >= 0),'Missing wallet balances');
  const guids = new Set(state.roster.map(hero => hero.guid));
  assert.equal(guids.size,state.roster.length,'Ambiguous roster GUIDs');
  const ranks = state.party?.hero_guids;
  assert(Array.isArray(ranks) && ranks.length === 4,'Need four party positions, including empty positions');
  const occupied = ranks.filter(guid => guid !== null);
  assert(new Set(occupied).size === occupied.length &&
    occupied.every(guid => typeof guid === 'string' && guid.length > 0 && guids.has(guid)),'Invalid occupied party position');
}

export function chooseSlotChange(before) {
  const expected = [...before.party.hero_guids];
  const eligible = new Set(before.roster.filter(hero => hero.party_eligible === true).map(hero => hero.guid));
  const inParty = expected.map((guid,index) => ({guid,index})).filter(p => eligible.has(p.guid));
  const empty = expected.indexOf(null);
  let guid, target;
  if (empty >= 0) {
    guid = inParty[0]?.guid ?? [...eligible].find(g => !expected.includes(g));
    target = empty;
  } else {
    guid = inParty[0]?.guid;
    target = inParty[1]?.index;
  }
  assert(typeof guid === 'string' && Number.isInteger(target),'No safe eligible hero and destination for a test move');
  const old = expected.indexOf(guid);
  if (old >= 0) expected[old] = expected[target];
  expected[target] = guid;
  return {guid,slot:target + 1,expected};
}

async function verify(args) {
  const {positionals,values} = parseArgs({args,allowPositionals:true,options:{
    'observe-only':{type:'boolean'},
    'previous-generation':{type:'string'}
  }});
  const [configArg,estateName] = positionals;
  assert(positionals.length === 2 && configArg && estateName,
    'Usage: node tools/verify-town-game.mjs <offline-config.json> <expected-estate-name> [--observe-only] [--previous-generation <generation>]');
  const previousGeneration = values['previous-generation'];
  if (previousGeneration !== undefined) {
    assert(previousGeneration.length > 0,'Expected a nonempty --previous-generation');
    report.previous_generation = previousGeneration;
  }
  const configFile = path.resolve(configArg);
  const config = loadConfig(configFile);
  assert(config.town_backend === 'native' && config.town_native?.adapter === 'bridge','Expected native bridge configuration');
  assert(Number.isSafeInteger(config.town_native.pid) && config.town_native.pid > 0,'An explicit offline game PID is required');
  report.binding = {config:configFile, pid:config.town_native.pid, copy_id:config.town_native.copy_id,
    save_dir:config.save_dir,expected_estate:estateName};
  const observe = () => call(configFile,'dd_town_observe',{source:'live',include_available_actions:true});
  report.stage = 'initial_live_observation';
  const before = report.before = await observe();
  checkState(before,config,estateName,previousGeneration);
  if (values['observe-only']) {
    report.stage = 'observation_verified';
    return;
  }
  assert(before.capabilities.includes('party_slot'),'Missing party_slot capability');
  assert.equal(before.pending_modal,null,'Unexpected or unknown modal');
  const {guid,slot,expected} = chooseSlotChange(before);
  const id = 'live-slot-' + randomUUID();
  const request = report.request = {backend:'game_command',run_id:id,state_token:before.state_token,
    execute:true,steps:[{action:'party',hero:guid,slot}]};
  report.expected_party = expected;
  report.stage = 'single_slot_change';
  let receipt;
  try {
    receipt = report.initial_receipt = await call(configFile,'dd_town_run',request);
  } catch (error) {
    report.initial_error = error.message;
  }
  if (!receipt || receipt.status === 'unconfirmed') {
    report.stage = 'receipt_lookup';
    receipt = report.queried_receipt = await call(configFile,'dd_town_native_receipt',{operation_id:id});
  }
  assert.equal(receipt.status,'confirmed','Operation status: ' + receipt.status + ' ' + (receipt.reason ?? ''));
  assert.equal(receipt.operation_id,id);
  assert.equal(receipt.source,'native-bridge');
  assert.equal(receipt.live,true);
  assert.equal(receipt.estate_id,before.estate_id);
  assert.equal(receipt.load_generation,before.load_generation);
  assert.deepEqual(receipt.before_party,before.party.hero_guids);
  assert.deepEqual(receipt.after_party,expected);
  report.stage = 'independent_live_readback';
  const after = report.after = await observe();
  checkState(after,config,estateName);
  assert.equal(after.estate_id,before.estate_id);
  assert.equal(after.load_generation,before.load_generation);
  assert.equal(after.state_token,receipt.state_token_after);
  assert.notEqual(after.state_token,before.state_token);
  assert.deepEqual(after.wallet.balances,before.wallet.balances);
  assert.deepEqual(after.party.hero_guids,expected);
  assert.equal(report.dispatch_requests,1);
  report.game_party_verified = true;
  report.stage = 'verified';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await verify(process.argv.slice(2)); }
  catch (error) { report.error = error.message; process.exitCode = 1; }
  report.finished_at = new Date().toISOString();
  console.log(JSON.stringify(report,null,2));
}
