// Exact EXE layout: offsets include the eight-byte prefix before Actor's this.
// See research/MEMORY-CONTROL.md for offline serialization/rerank evidence.
import fs from 'node:fs';
import path from 'node:path';
import {hash} from './dson.mjs';
export const CONTROL_OFFSETS={rank:0x1090,traits:0x1254};
export function traitIndex(roots){
  const index=new Map();
  for(const root of roots){
    const file=path.join(root,'shared','trait','trait_library.json');
    if(!fs.existsSync(file))continue;
    for(const t of JSON.parse(fs.readFileSync(file,'utf8')).traits??[]){
      if(typeof t.id==='string'&&['affliction','virtue'].includes(t.overstress_type))index.set(hash(t.id),{id:t.id,kind:t.overstress_type});
    }
  }
  return index;
}
export function decodeLiveControl(bytes,index){
  const mask=bytes.readUInt32LE(CONTROL_OFFSETS.rank);
  const rank=[1,2,4,8].includes(mask)?Math.log2(mask)+1:null;
  const severity=bytes.readInt32LE(CONTROL_OFFSETS.traits),afflictionHash=bytes.readInt32LE(CONTROL_OFFSETS.traits+4),virtueHash=bytes.readInt32LE(CONTROL_OFFSETS.traits+8);
  const affliction=index.get(afflictionHash),virtue=index.get(virtueHash);
  return {
    live_rank:{rank,mask,valid:rank!==null,source:'memory',live:true},
    live_affliction:{value:afflictionHash!==0,id:affliction?.kind==='affliction'?affliction.id:null,id_hash:afflictionHash,severity,virtue:virtue?.kind==='virtue'?virtue.id:null,virtue_hash:virtueHash,virtue_active:virtueHash!==0,source:'memory',live:true,unresolved:afflictionHash!==0&&affliction?.kind!=='affliction'||virtueHash!==0&&virtue?.kind!=='virtue'}
  };
}
