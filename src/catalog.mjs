import fs from 'node:fs';
import path from 'node:path';
import {hash} from './dson.mjs';
export function parseDarkest(text) {
  return text.split(/\r?\n/).flatMap(raw=>{
    const match=raw.match(/^\s*(\w+):\s*(.*)/); if(!match)return [];
    const fields=Object.create(null);
    let key;
    for(const token of match[2].matchAll(/"([^"]*)"|(\.[A-Za-z_]\w*)|((?:(?!\.[A-Za-z_])[^"\s])+)/g)) {
      if(token[2]){key=token[2].slice(1);fields[key]=[];}
      else if(key)fields[key].push(token[1]??token[3]);
    }
    return [{kind:match[1],fields,raw}];
  });
}
function walk(dir, output=[]) {
  if(!fs.existsSync(dir)) return output;
  for(const e of fs.readdirSync(dir,{withFileTypes:true})) {
    const p=path.join(dir,e.name);
    if(e.isDirectory())walk(p,output); else if(e.name.endsWith('.darkest'))output.push(p);
  }
  return output;
}
export class Catalog {
  constructor(root, contentRoots=[]) {this.root=root;this.roots=[root,...contentRoots];this.cache=new Map();}
  records(id, kind='hero') {
    const key=kind+':'+id;if(this.cache.has(key))return this.cache.get(key);
    const result=[];
    for(const root of this.roots) {
      for(const file of walk(path.join(root,kind==='hero'?'heroes':'monsters'))) {
        if(path.basename(file)!==id+'.info.darkest')continue;
        result.push(...parseDarkest(fs.readFileSync(file,'utf8')).map(x=>({...x,file})));
      }
    }
    const merged=new Map();
    for(const r of result)merged.set([r.kind,r.fields.id?.[0]??r.fields.name?.[0]??'',r.fields.level?.[0]??''].join(':'),r);
    const final=[...merged.values()];this.cache.set(key,final);return final;
  }
  skills(id, selected) {
    return this.records(id).filter(r=>r.kind==='combat_skill' && (!selected || Number(r.fields.level?.[0]??0)===selected[r.fields.id?.[0]]))
      .map(r=>({id:r.fields.id?.[0],level:Number(r.fields.level?.[0]??0),description:r.raw,parameters:r.fields,effects:this.effects(r.fields.effect??[]),source:r.file}));
  }
  effects(ids) {
    if(!this.effectIndex){this.effectIndex=new Map();for(const root of this.roots)for(const file of walk(path.join(root,'effects')))for(const r of parseDarkest(fs.readFileSync(file,'utf8')))if(r.kind==='effect')this.effectIndex.set(r.fields.name?.[0],{parameters:r.fields,description:r.raw,source:file});}
    return ids.map(id=>({id,...(this.effectIndex.get(id)??{unresolved:true})}));
  }
  selectedSkills(id,selected,guid,purchases=[]) {
    const levels={};for(const skill of Object.keys(selected??{})) {
      const matches=purchases.filter(p=>p.is_purchased&&p.instance_number===Number(guid)&&p.tree_id===hash(id+'.'+skill));
      const codes=matches.map(p=>Number(p.requirement_code)).filter(Number.isInteger);
      levels[skill]=codes.length?Math.max(...codes):0;
    }
    return this.skills(id,levels).sort((a,b)=>Object.keys(selected).indexOf(a.id)-Object.keys(selected).indexOf(b.id));
  }
  baseStats(id, weapon=0, armour=0,kind='hero') {
    const r=this.records(id,kind);
    return r.filter(x=>['resistances','stats','monster','actor','skill'].includes(x.kind) || x.kind==='weapon' && /_\d+$/.test(x.fields.name?.[0]??'') && x.fields.name[0].endsWith('_'+weapon) || x.kind==='armour' && x.fields.name?.[0]?.endsWith('_'+armour))
      .map(x=>({kind:x.kind,parameters:x.fields,source:x.file}));
  }
}
