import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
const profile=JSON.parse(fs.readFileSync(new URL('../native/bridge/exe-profile.json',import.meta.url),'utf8'));
const b=fs.readFileSync(new URL('../../_windows/win64/Darkest.exe',import.meta.url));
const pe=b.readUInt32LE(0x3c),opt=pe+24,sections=[];
for(let i=0;i<b.readUInt16LE(pe+6);i++){const o=opt+b.readUInt16LE(pe+20)+i*40;sections.push({rva:b.readUInt32LE(o+12),size:b.readUInt32LE(o+16),raw:b.readUInt32LE(o+20)});}
function offset(rva){const s=sections.find(s=>rva>=s.rva&&rva<s.rva+s.size);if(!s)throw Error('RVA outside on-disk sections');return s.raw+rva-s.rva;}
function string(rva){const o=offset(rva);return b.toString('ascii',o,b.indexOf(0,o));}
test('reviewed new EXE fingerprint and every bridge function signature match actual file',()=>{
 assert.equal(b.readUInt16LE(0),0x5a4d);assert.equal(b.readUInt16LE(opt),0x20b);assert.equal(crypto.createHash('sha256').update(b).digest('hex'),profile.exe_sha256);
 assert.equal(Object.keys(profile.functions).length,12);
 for(const [name,f]of Object.entries(profile.functions)){const o=offset(parseInt(f.rva,16));assert.equal(b.subarray(o,o+16).toString('hex'),f.signature,name);}
});
test('new poll hook RVA is the actual SDL_PollEvent import thunk',()=>{
 const imp=offset(b.readUInt32LE(opt+112+8));let found=null;
 for(let i=imp;b.readUInt32LE(i+12);i+=20){const name=string(b.readUInt32LE(i+12));const lookup=b.readUInt32LE(i),thunk=b.readUInt32LE(i+16);if(!lookup)continue;
  for(let j=0;;j++){const hint=b.readBigUInt64LE(offset(lookup)+8*j);if(!hint)break;if(hint>>63n)continue;
   if(string(Number(hint)+2)==='SDL_PollEvent'){found={name,rva:thunk+8*j};}
  }
 }
 assert.equal(found?.name.toLowerCase(),'sdl2.dll');assert.equal(found.rva,parseInt(profile.sdl_poll_iat_rva,16));
});
