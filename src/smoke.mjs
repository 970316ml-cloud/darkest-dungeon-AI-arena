// Read-only end-to-end check through the public MCP wire, against the live game.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
const child=spawn(process.execPath,[fileURLToPath(new URL('./server.mjs',import.meta.url))],{windowsHide:true,stdio:['pipe','pipe','inherit']});
const pending=new Map();let counter=0;
createInterface({input:child.stdout}).on('line',line=>{const r=JSON.parse(line);pending.get(r.id)?.(r);pending.delete(r.id);});
function request(method,params){return new Promise((resolve,reject)=>{const id=++counter,timer=setTimeout(()=>reject(Error('MCP request timed out')),60000);pending.set(id,r=>{clearTimeout(timer);r.error?reject(Error(r.error.message)):resolve(r.result);});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');});}
async function tool(name,args={}){const r=await request('tools/call',{name,arguments:args});if(r.isError)throw Error(r.content[0].text);return JSON.parse(r.content[0].text);}
try{
 const init=await request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'dd-smoke',version:'1'}});
 const list=await request('tools/list');
 const s=await tool('dd_get_state',{source:'memory'});
 console.log(JSON.stringify({protocol:init.protocolVersion,tools:list.tools.map(x=>x.name),source:s.source,actor:s.actor_id,ready:s.can_act,allies:s.allies.map(u=>({id:u.id,name:u.name,hp:u.hp,stress:u.stress,actions:u.actions_remaining,skills:u.skills.map(k=>({id:k.id,level:k.level,usable:k.usable})),buffs:u.live_buffs?.length})),enemies:s.enemies.map(u=>({name:u.name,hp:u.hp,speed:u.effective_stats?.speed_rating,resistances:u.resistances})),inventory_slots:s.inventory.length},null,2));
 const wait=await tool('dd_wait_player_turn',{timeout_ms:1000});console.log('wait_player_turn:',wait.ready);
}catch(e){console.error(e.message);process.exitCode=1;}finally{child.stdin.end();child.kill();}
