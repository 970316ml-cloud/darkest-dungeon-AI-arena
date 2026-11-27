import fs from "node:fs";
import {decodeDson} from "../src/dson.mjs";
const dir="D:/Program Files/Steam/userdata/465847414/262060/remote/profile_5/";
const obj=decodeDson(fs.readFileSync(dir+"persist.campaign_log.json"));
const root=obj.base_root;
console.log("chapters="+Object.keys(root.chapters||{}).length);
for(const [ch,entries] of Object.entries(root.chapters||{})){
  for(const [k,v] of Object.entries(entries||{})){
    if(v && typeof v==="object" && ("success" in v)){
      const heroes=(v.heroes?Object.values(v.heroes).map(h=>h.name+(h.died?"(died)":"")).join(","):"");
      console.log(`ch${ch} key${k} success=${v.success} difficulty=${v.difficulty} length=${v.length} start=${v.start} heroes=[${heroes}]`);
    }
  }
}
