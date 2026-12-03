import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {Native} from '../src/native.mjs';

const windows = {skip: process.platform !== 'win32'};
const helper = fileURLToPath(new URL('../town-host/bin/verified/TownHost.dll', import.meta.url));

async function fixture(t, handle, pid = process.pid) {
  await readFile(helper).catch(() => assert.fail('Build town-host/TownHost.csproj -o town-host/bin/verified first'));
  const requests = [];
  const server = net.createServer(socket => {
    let buffer = Buffer.alloc(0);
    socket.on('error', () => {}); // A timed-out client closes its own pipe.
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 4 || buffer.length < 4 + buffer.readUInt32LE(0)) return;
      const message = JSON.parse(buffer.subarray(4).toString('utf8'));
      requests.push(message);
      handle(socket, message);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen('\\\\.\\pipe\\DDMCP.Town.v1.' + pid, resolve);
  });
  const client = new Native(helper);
  t.after(async () => {
    client.close();
    await new Promise(resolve => server.close(resolve));
  });
  const expected_sha256 = createHash('sha256').update(await readFile(process.execPath)).digest('hex');
  const identity = {pid, expected_exe: process.execPath, expected_sha256};
  return {call: (name, payload = {}) => client.call(name, {...identity, ...payload}), requests};
}

function frame(result) {
  const data = Buffer.from(JSON.stringify({ok: true, result}));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(data.length);
  return Buffer.concat([header, data]);
}

test('town pipe passes large UTF-8 requests and split responses on the owner-checked connection', windows, async t => {
  const sample = '庄园名单'.repeat(15_000);
  const {call, requests} = await fixture(t, async (socket, message) => {
    const response = frame({observed: message.sample});
    socket.write(response.subarray(0, 2));
    await delay(3);
    socket.write(response.subarray(2, 115));
    await delay(3);
    socket.end(response.subarray(115));
  });
  const {town_transport: transport, ...result} = await call('town_state', {sample});
  assert.deepEqual(result, {observed: sample});
  assert.equal(transport.pid, process.pid);
  assert.equal(transport.exe_path, process.execPath);
  assert.match(transport.exe_sha256, /^[a-f0-9]{64}$/);
  const stages = ['connect', 'identity', 'write_request', 'read_response'];
  assert.deepEqual(Object.keys(transport.timings_ms), stages);
  assert(stages.every(stage => Number.isFinite(transport.timings_ms[stage]) && transport.timings_ms[stage] >= 0));
  assert.deepEqual(requests, [{sample, command: 'town_state'}]);
});

test('town pipe rejects a server owned by a different PID before sending the command', windows, async t => {
  const {call, requests} = await fixture(t, () => {}, process.pid + 0x40000000);
  await assert.rejects(call('town_apply', {operation_id: 'wrong-owner'}), /TOWN_PIPE_OWNER_MISMATCH/);
  assert.equal(requests.length, 0);
});

test('town pipe verifies the process image path and SHA before dispatch', windows, async t => {
  const {call, requests} = await fixture(t, () => {});
  await assert.rejects(call('town_state', {expected_exe: path.join(path.dirname(process.execPath), 'other.exe')}),
    /TOWN_PIPE_EXE_PATH_MISMATCH/);
  await assert.rejects(call('town_state', {expected_sha256: '0'.repeat(64)}), /TOWN_PIPE_EXE_HASH_MISMATCH/);
  assert.equal(requests.length, 0);
});

test('town pipe checks each request binding on a persistent client', windows, async t => {
  const {call, requests} = await fixture(t, socket => socket.end(frame({received:true})));
  assert.equal((await call('town_state')).received, true);
  await assert.rejects(call('town_state', {expected_sha256:'0'.repeat(64)}), /TOWN_PIPE_EXE_HASH_MISMATCH/);
  assert.equal((await call('town_state')).received, true);
  assert.deepEqual(requests.map(row => row.command), ['town_state', 'town_state']);
});

test('town pipe fails a truncated apply or a dropped response without replaying it', windows, async t => {
  const {call, requests} = await fixture(t, (socket, message) => {
    if (message.operation_id === 'truncated') socket.end(frame('done').subarray(0, 7));
  });
  await assert.rejects(call('town_apply', {operation_id: 'truncated'}), /TOWN_PIPE_TRUNCATED/);
  await assert.rejects(call('town_apply', {operation_id: 'lost', timeout_ms: 2500}),
    /TOWN_PIPE_TIMEOUT: stage=read_response; dispatch=unknown; timings_ms=\{"connect":\d+,"identity":\d+,"write_request":\d+,"read_response":\d+\}/);
  assert.deepEqual(requests.map(r => r.operation_id), ['truncated', 'lost']);
});

test('town pipe distinguishes a missing listener from an unanswered request', windows, async t => {
  await readFile(helper).catch(() => assert.fail('Build town-host/TownHost.csproj -o town-host/bin/verified first'));
  const client = new Native(helper);
  t.after(() => client.close());
  const expected_sha256 = createHash('sha256').update(await readFile(process.execPath)).digest('hex');
  await assert.rejects(
    client.call('town_state', {pid: process.pid, expected_exe: process.execPath, expected_sha256, timeout_ms: 250}),
    /TOWN_PIPE_TIMEOUT: stage=connect; dispatch=not_sent; timings_ms=\{"connect":\d+\}/,
  );
});

test('town pipe enforces command and frame limits and forwards provider errors', windows, async t => {
  const {call, requests} = await fixture(t, (socket, message) => {
    if (message.command === 'town_receipt') {
      const data = Buffer.from('{"ok":false,"error":"NO_SUCH_RECEIPT"}');
      const header = Buffer.alloc(4);
      header.writeUInt32LE(data.length);
      socket.end(Buffer.concat([header, data]));
    } else {
      const header = Buffer.alloc(4);
      header.writeUInt32LE(2 * 1024 * 1024 + 1);
      socket.end(header);
    }
  });
  await assert.rejects(call('arbitrary'), /UNSUPPORTED_TOWN_COMMAND/);
  await assert.rejects(call('town_state', {sample: 'a'.repeat(2 * 1024 * 1024)}), /TOWN_PIPE_FRAME_TOO_LARGE/);
  await assert.rejects(call('town_state'), /TOWN_PIPE_INVALID_FRAME_LENGTH/);
  await assert.rejects(call('town_receipt'), /NO_SUCH_RECEIPT/);
  assert.deepEqual(requests.map(r => r.command), ['town_state', 'town_receipt']);
});
