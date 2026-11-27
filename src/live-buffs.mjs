export const BUFF_STRIDE=1048;
export function decodeBuffVector(bytes,types){
 if(bytes.length%BUFF_STRIDE)throw Error('BUFF_VECTOR_LAYOUT_MISMATCH');
 const result=[],ids=new Set();
 for(let off=0;off<bytes.length;off+=BUFF_STRIDE){
  const guid=bytes.readInt32LE(off),type=bytes.readInt32LE(off+8),amount=bytes.readFloatLE(off+80);
  if(guid<0||ids.has(guid)||!Number.isInteger(type)||type<0||type>=types.length||!types[type]||!Number.isFinite(amount))throw Error('BUFF_ENTRY_LAYOUT_MISMATCH');
  ids.add(guid);
  result.push({guid,stat_type:type,stat_sub_type:bytes.subarray(off+12,off+44).toString('utf8').split('\0')[0],amount,duration:bytes.readInt32LE(off+84),duration_type_raw:bytes.readInt32LE(off+88),source:bytes.readInt32LE(off+92),rule:bytes.readInt32LE(off+100),is_false_rule:bytes[off+104]!==0,id:bytes.subarray(off+105,off+169).toString('utf8').split('\0')[0],stat_name:types[type]});
 }
 return result;
}
