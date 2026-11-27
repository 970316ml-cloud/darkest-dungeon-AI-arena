import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Engine,loadConfig} from './engine.mjs';
const file=process.env.DD_MCP_CONFIG??path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../config.json');
const engine=new Engine(loadConfig(file));
try {
 const command=process.argv[2]??'doctor';
 let result;
 if(command==='doctor')result=await engine.doctor();
 else if(['bridge-status','bridge-attach','bridge-detach'].includes(command))result=await engine.bridge({'bridge-status':'bridge_probe','bridge-attach':'bridge_attach','bridge-detach':'bridge_detach'}[command]);
 else if(command==='state')result=await engine.snapshot(process.argv[3]??'save');
 else if(command==='skills')result=engine.catalog.skills(process.argv[3]??'crusader');
 else if(command==='scan')result=await engine.native.call('scan',{...engine.args(),type:process.argv[3]??'f32',value:Number(process.argv[4]),limit:2000,...(process.argv[5]?{candidates:JSON.parse(process.argv[5])}:{})});
 else throw Error('Use doctor | bridge-status | bridge-attach | bridge-detach | state [save|memory] | skills CLASS | scan f32 VALUE [CANDIDATES_JSON]');
 console.log(JSON.stringify(result,null,2));
}catch(e){console.error(e.message);process.exitCode=1;}finally{engine.native.close();}
