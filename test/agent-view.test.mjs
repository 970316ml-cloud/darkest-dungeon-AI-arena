import {test} from 'node:test';
import assert from 'node:assert/strict';
import {agentState} from '../src/rules.mjs';
import {callTool} from '../src/tools.mjs';
test('decision view preserves legality and modifiers once without mutating full state',()=>{
 const modifiers={source:'memory',entries:[{guid:1,amount:-2,classification:'harmful'}],harmful:[{guid:1,amount:-2}]};
 const s={can_act:true,turn_token:'t',allies:[{id:'1',rank:4,hp:10,live_buffs:[{guid:1}],status:{buff_group:{1:{amount:-2}},stunned:0},status_effects:{modifiers},skills:[{id:'hit',usable:false,rejection_reasons:[{code:'ACTOR_RANK_INVALID'}],parameters:{launch:['12']},description:'long raw definition',source:'file',effects:[{id:'effect',parameters:{stun:['1']},description:'raw duplicate'}]}]}],enemies:[],raw:{large:true}};
 const a=agentState(s);assert.equal(a.allies[0].rank,4);assert.equal(a.allies[0].skills[0].usable,false);assert.equal(a.allies[0].status_effects.modifiers.entries[0].amount,-2);assert.equal(a.allies[0].skills[0].effects[0].parameters.stun[0],'1');assert(!a.raw);assert(!a.allies[0].live_buffs);assert(s.allies[0].live_buffs);assert(s.allies[0].skills[0].description);
});
test('full and raw views remain explicitly available',async()=>{
 const s={allies:[],enemies:[],raw:{kept:true}},e={observeSnapshot:async()=>s};
 assert.equal((await callTool(e,'dd_get_state',{})).view,'agent');assert.equal((await callTool(e,'dd_get_state',{detail:'full'})).view,undefined);assert.equal((await callTool(e,'dd_get_state',{include_raw:true})).raw.kept,true);
});
