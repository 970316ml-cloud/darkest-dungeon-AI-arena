// Independent read-only decoder of DD1's DSON container. Unknown scalar types
// remain tagged bytes: DSON has no primitive type tags.
export function hash(s) {
  let h = 0;
  for (const c of Buffer.from(s)) h = (Math.imul(h, 53) + c) | 0;
  return h;
}
const floats = new Set(['current_hp', 'm_Stress']);
const vectors = new Set(['heroes', 'last_party_guids', 'skill_cooldown_keys', 'skill_cooldown_values', 'buff_group_guids', 'dungeon_history']);
export function decodeDson(b, depth = 0) {
  if (depth > 20) throw Error('DSON embedding too deep');
  if (b[0] === 123 || b[0] === 91) return JSON.parse(b.toString('utf8'));
  if (b.length < 64 || b.readUInt32LE(0) !== 0xb101) throw Error('Invalid DSON magic');
  const n1 = b.readUInt32LE(20), m1 = b.readUInt32LE(24), n2 = b.readUInt32LE(44), m2 = b.readUInt32LE(48), len = b.readUInt32LE(56), start = b.readUInt32LE(60);
  if (n1 > 1000000 || n2 > 1000000 || m1 < 64 || m1 + n1*16 > m2 || m2+n2*12 > start || start+len !== b.length) throw Error('Truncated/invalid DSON tables');
  const fields = Array.from({length:n2}, (_,i) => ({i, hash:b.readInt32LE(m2+i*12), off:b.readUInt32LE(m2+i*12+4), info:b.readUInt32LE(m2+i*12+8)}));
  const offsets = [...new Set(fields.map(f=>f.off))].sort((a,b)=>a-b);
  const ends = new Map(offsets.map((off,i)=>[off, offsets[i+1] ?? len]));
  const root = Object.create(null), stack = [];
  for (const f of fields) {
    const nl = (f.info >>> 2) & 511, pos = start+f.off;
    if (!nl || f.off+nl > len || b[pos+nl-1] !== 0) throw Error('Invalid DSON field name');
    const name = b.toString('utf8',pos,pos+nl-1);
    if (hash(name) !== f.hash) throw Error('DSON field hash mismatch');
    const parent = stack.at(-1)?.obj ?? root;
    if (stack.length) stack.at(-1).remaining--;
    let value;
    if (f.info & 1) {
      const index = (f.info >>> 11) & 0xfffff;
      if (index >= n1) throw Error('Invalid object index');
      value = Object.create(null);
      parent[name] = value;
      stack.push({obj:value, remaining:b.readUInt32LE(m1+index*16+8)});
    } else {
      const raw = b.subarray(pos+nl, start+ends.get(f.off));
      const aligned = (f.off+nl+3)&~3;
      const data = b.subarray(start+aligned, start+ends.get(f.off));
      if (raw.length === 1) value = name === 'requirement_code' ? String.fromCharCode(raw[0]) : Boolean(raw[0]);
      else if (data.length >= 4) {
        const n = data.readInt32LE(0);
        if (data.length >= 8 && data.readUInt32LE(4) === 0xb101 && n > 0 && n+4 <= data.length) value = decodeDson(data.subarray(4,4+n),depth+1);
        else if (floats.has(name) || (name==='amount' && stack.some(x=>'buff_group' in x.obj))) value = data.readFloatLE(0);
        else if (vectors.has(name) && n>=0 && n*4+4 === data.length) value = Array.from({length:n},(_,i)=>data.readInt32LE(4+i*4));
        else if (n>0 && n+4===data.length && data[3+n]===0) value = data.toString('utf8',4,3+n);
        else if (data.length===4) value = n;
        else value = {$raw:data.toString('hex'), $type:'unknown'};
      } else value = {$raw:raw.toString('hex'), $type:'unknown'};
      parent[name] = value;
    }
    while (stack.length && stack.at(-1).remaining===0) stack.pop();
    if (stack.some(x=>x.remaining<0)) throw Error('Invalid DSON child count');
  }
  if (stack.length) throw Error('Incomplete DSON object');
  return root;
}
