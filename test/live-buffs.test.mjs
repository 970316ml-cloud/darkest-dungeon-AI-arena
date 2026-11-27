import test from 'node:test';
import assert from 'node:assert/strict';
import {BUFF_STRIDE,decodeBuffVector} from '../src/live-buffs.mjs';
const types=Array.from({length:64},(_,i)=>'type_'+i);types[2]='combat_stat_add';types[18]='resolve_xp_bonus_percent';
function vector(){const b=Buffer.alloc(BUFF_STRIDE*2);for(const [i,guid,type,amount,id]of [[0,2,18,1,'darkest_dungeon_failure_roster_resolve_xp'],[1,7,2,0.2,'TRINKET_buff']]){const o=i*BUFF_STRIDE;b.writeInt32LE(guid,o);b.writeInt32LE(type,o+8);b.writeFloatLE(amount,o+80);b.writeInt32LE(-1,o+84);b.writeInt32LE(9,o+88);b.write(id,o+105);if(i)b.write('damage_low',o+12);}return b;}
test('new 1048-byte buff records decode both live entries without reading padding as another buff',()=>{
 const r=decodeBuffVector(vector(),types);assert.equal(r.length,2);assert.equal(r[0].guid,2);assert.equal(r[0].id,'darkest_dungeon_failure_roster_resolve_xp');assert.equal(r[1].guid,7);assert.equal(r[1].stat_sub_type,'damage_low');assert.equal(r[1].stat_name,'combat_stat_add');assert.ok(Math.abs(r[1].amount-0.2)<1e-6);
});
test('old-size or torn buff vector is rejected rather than producing plausible state',()=>{assert.throws(()=>decodeBuffVector(Buffer.alloc(472*2),types),/LAYOUT_MISMATCH/);assert.throws(()=>decodeBuffVector(vector().subarray(1),types),/LAYOUT_MISMATCH/);});
test('bad type, duplicate identity and nonfinite buff magnitude fail closed',()=>{
 for(const mutate of [b=>b.writeInt32LE(900,8),b=>b.writeInt32LE(2,BUFF_STRIDE),b=>b.writeFloatLE(NaN,80)]){const b=vector();mutate(b);assert.throws(()=>decodeBuffVector(b,types),/ENTRY_LAYOUT_MISMATCH/);}
});
