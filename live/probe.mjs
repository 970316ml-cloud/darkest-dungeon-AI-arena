import {Native} from '../src/native.mjs';
const NEW='f9d914ca1d7d9ad3ff4f151a46e4853e532ce1f5f109f700b0c1381a3f7e0d12';
const n=new Native();
try{
  const info=await n.call('info',{pid:14136,expected_sha256:NEW});
  console.log('info ok', JSON.stringify({pid:info.pid,dll:info.dll_path??null,base:info.module_base,sha:info.sha256,started:info.started_at}).slice(0,400));
  const base=BigInt(info.module_base);
  for(const [name,rva] of [['ally_vtable',0xe7c638n],['enemy_vtable',0xe9b020n],['owner_root',0x117db48n]]){
    const needle=Buffer.alloc(8);needle.writeBigUInt64LE(base+rva);
    const scan=await n.call('scan',{pid:14136,expected_sha256:NEW,type:'hex',value:needle.toString('hex'),limit:200,max_region_bytes:8388608});
    console.log(name, 'hits=', (scan.hits??[]).length, 'truncated=', scan.truncated??null);
  }
}catch(e){console.log('ERR', e.message);}
n.close();

