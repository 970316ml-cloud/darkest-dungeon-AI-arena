import {test} from 'node:test';
import assert from 'node:assert/strict';
import {actorCacheKey,reuseRemainingActors} from '../src/win64.mjs';
test('rank/initiative order changes reuse actor addresses; membership/process changes invalidate',()=>{
 const p={started_at:'p'},units=[{id:'1',side:'ally'},{id:'2',side:'enemy'},{id:'3',side:'enemy'}];
 assert.equal(actorCacheKey(p,units),actorCacheKey(p,[units[2],units[0],units[1]]));
 assert.notEqual(actorCacheKey(p,units),actorCacheKey(p,units.slice(1)));assert.notEqual(actorCacheKey(p,units),actorCacheKey({started_at:'new'},units));
});
test('deaths retain surviving actor addresses; replacements/name/process changes require scan',()=>{
 const p={started_at:'p'},units=[{id:'1',side:'ally',name:'one',base:'0x10000'},{id:'2',side:'enemy',name:'two',base:'0x20000'}],cache={key:actorCacheKey(p,units),units};
 assert.equal(reuseRemainingActors(cache,p,[units[0]]).units[0].base,'0x10000');
 assert.equal(reuseRemainingActors(cache,p,[{...units[0],name:'changed'}]),null);assert.equal(reuseRemainingActors(cache,{started_at:'new'},[units[0]]),null);assert.equal(reuseRemainingActors(cache,p,[{id:'3',side:'ally',name:'new'}]),null);
});
