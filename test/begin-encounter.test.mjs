import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Engine} from '../src/engine.mjs';
import {callTool} from '../src/tools.mjs';
const fixture=()=>({live:true,round:1,turn_cursor:0,turn_sequence:'turn',turn_order:[{side:'ally',id:'1'}],process:{started_at:'p'},allies:[],enemies:[]});
test('MCP initializes usage once and never resets exhausted counts',async()=>{
 const s=fixture(),e=new Engine({game_root:'.'});e.snapshot=async()=>structuredClone(s);
 assert.equal((await callTool(e,'dd_begin_encounter',{})).status,'initialized');
 const hero={id:'1'},skill={id:'limited',parameters:{per_battle_limit:['1']}};e.usage.record(s,'1','limited');
 assert.equal((await callTool(e,'dd_begin_encounter',{})).status,'already_initialized');assert.equal(e.usage.available(s,hero,skill).per_battle_limit.value,0);
 s.round=2;assert.equal((await callTool(e,'dd_begin_encounter',{})).status,'already_initialized');
});
test('new MCP session refuses to invent mid-battle usage baseline',async()=>{
 const e=new Engine({game_root:'.'});e.snapshot=async()=>({...fixture(),round:2});await assert.rejects(callTool(e,'dd_begin_encounter',{}),/USAGE_BASELINE_UNVERIFIED/);
});
