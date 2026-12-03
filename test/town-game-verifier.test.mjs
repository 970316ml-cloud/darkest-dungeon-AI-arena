import test from 'node:test';
import assert from 'node:assert/strict';
import {checkState, chooseSlotChange} from '../tools/verify-town-game.mjs';

const game_root = process.cwd(), save_dir = process.cwd();
const config = {game_root,save_dir,town_native:{copy_id:'test',pid:7}};
const state = (ranks, eligible = ['1','2','3','4']) => ({
  live:true,source:'native-bridge',offline_copy:true,input_mode:'semantic_id',pid:7,
  copy_id:'test',game_root,save_dir,estate_name:'Test',estate_id:'estate',load_generation:'one',state_token:'1',
  wallet:{balances:{gold:50}},party:{hero_guids:ranks},
  roster:['1','2','3','4'].map(guid=>({guid,party_eligible:eligible.includes(guid)}))
});

test('all four empty positions can still prove one live GUID assignment',()=>{
  const before = state([null,null,null,null]);
  checkState(before,config,'Test');
  assert.deepEqual(chooseSlotChange(before),{guid:'1',slot:1,expected:['1',null,null,null]});
});
test('a partial party moves an eligible current hero without replacing another',()=>{
  const before = state([null,'2',null,'4']);
  checkState(before,config,'Test');
  assert.deepEqual(chooseSlotChange(before),{guid:'2',slot:1,expected:['2',null,null,'4']});
});
test('a full party swaps two eligible heroes',()=>{
  assert.deepEqual(chooseSlotChange(state(['4','3','2','1'],['4','2'])),
    {guid:'4',slot:3,expected:['2','3','4','1']});
});
test('reject duplicate or absent GUIDs and reject cold evidence',()=>{
  for(const ranks of [['1','1',null,null],['1','absent',null,null],[null,null,null]]) {
    assert.throws(()=>checkState(state(ranks),config,'Test'),/party position/);
  }
  assert.throws(()=>checkState({...state([null,null,null,null]),live:false},config,'Test'),/live game/);
});
test('reload verification requires a new load generation',()=>{
  const before = state([null,null,null,null]);
  assert.throws(()=>checkState(before,config,'Test','one'),/Load generation did not change/);
  assert.doesNotThrow(()=>checkState({...before,load_generation:'two'},config,'Test','one'));
});
test('no eligible destination is a pre-dispatch failure',()=>{
  assert.throws(()=>chooseSlotChange(state(['1','2','3','4'],['1'])),/No safe eligible/);
});
