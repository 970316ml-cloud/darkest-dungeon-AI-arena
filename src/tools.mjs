import {compactState,agentState} from './rules.mjs';
import {nativeTownOperationSchemas} from './town-native-operations.mjs';
const str={type:'string'}, integer={type:'integer'};
const detail={enum:['agent','full']};
const project=(s,args)=>args.include_raw?compactState(s,true):args.detail==='full'?compactState(s):agentState(s);
const schema=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
const id={type:'string',minLength:1};
const partyOperation=schema({
  action:{enum:['party']},
  hero_guids:{type:'array',items:id,minItems:4,maxItems:4,uniqueItems:true,description:'按前排到后排排列的四名英雄 GUID。'}
},['action','hero_guids']);
const slot={type:'integer',minimum:1,maximum:4,description:'1 为前排，4 为后排。'};
const partySlotOperation=schema({action:{enum:['party_slot']},hero_guid:id,slot},['action','hero_guid','slot']);
const partySlotStep=schema({action:{enum:['party']},hero:id,slot},['action','hero','slot']);
const equipSkill=schema({action:{enum:['equip_skill']},hero_guid:id,skill_id:id,equipped:{type:'boolean'}},
  ['action','hero_guid','skill_id','equipped']);
const openEmbark=schema({action:{enum:['open_embark']}},['action']);
const openProvision=schema({action:{enum:['open_provision']}},['action']);
const closeEmbark=schema({action:{enum:['close_embark']}},['action']);
const closeProvision=schema({action:{enum:['close_provision']}},['action']);
const crossRaidDoor=schema({action:{enum:['raid_cross_door']},target_area_id:{type:'integer',minimum:-2147483648,maximum:2147483647},
  target_tile:{type:'integer',minimum:0,maximum:2147483647}},['action','target_area_id','target_tile']);
const walkRaidTile=schema({action:{enum:['raid_walk_tile']},area_id:{type:'integer',minimum:-2147483648,maximum:2147483647},
  target_tile:{type:'integer',minimum:0,maximum:2147483647}},['action','area_id','target_tile']);
const clearRaidObstacle=schema({action:{enum:['raid_clear_obstacle']},area_id:{type:'integer',minimum:-2147483648,maximum:2147483647},
  tile:{type:'integer',minimum:0,maximum:2147483647},method:{enum:['shovel','bare_hands']}},['action','area_id','tile','method']);
const raidCombatAct=schema({action:{enum:['raid_combat_act']},hero_guid:id,round:{type:'integer',minimum:1},
  initiative_cursor:{type:'integer',minimum:0},skill_id:id,target_guid:id,target_kind:{enum:['hero','monster']}},
  ['action','hero_guid','round','initiative_cursor','skill_id','target_guid','target_kind']);
const takeRaidLoot=schema({action:{enum:['raid_take_loot']}},['action']);
const ackRaidTutorial=schema({action:{enum:['raid_ack_tutorial']},tutorial_id:id},['action','tutorial_id']);
const feedRaidParty=schema({action:{enum:['raid_feed_party']},area_id:walkRaidTile.properties.area_id,
  tile:walkRaidTile.properties.target_tile,expected_food:{type:'integer',minimum:0,maximum:2147483647}},
  ['action','area_id','tile','expected_food']);
const useRaidTorch=schema({action:{enum:['raid_use_torch']}},['action']);
const resumeRaid=schema({action:{enum:['resume_raid']}},['action']);
const retreatRaid=schema({action:{enum:['retreat_raid']},quest_id:id},['action','quest_id']);
const finishRaid=schema({action:{enum:['finish_raid']},quest_id:id},['action','quest_id']);
const returnToTown=schema({action:{enum:['return_to_town']}},['action']);
const ackTownEvent=schema({action:{enum:['ack_town_event']}},['action']);
const closeActivityLog=schema({action:{enum:['close_activity_log']}},['action']);
const depart=schema({action:{enum:['depart']}},['action']);
const selectQuest=schema({action:{enum:['select_quest']},quest_instance_id:id},['action','quest_instance_id']);
const upgradeBuilding={enum:['guild','blacksmith']};
const openUpgradeFacility=schema({action:{enum:['open_upgrade_facility']},facility_id:upgradeBuilding},['action','facility_id']);
const closeUpgradeFacility=schema({action:{enum:['close_upgrade_facility']},facility_id:upgradeBuilding},['action','facility_id']);
const selectUpgradeHero=schema({action:{enum:['select_upgrade_hero']},facility_id:upgradeBuilding,hero_guid:id},['action','facility_id','hero_guid']);
const openStagecoach=schema({action:{enum:['open_stagecoach']}},['action']);
const closeStagecoach=schema({action:{enum:['close_stagecoach']}},['action']);
const treatmentTarget={activity_id:{enum:['treatment','disease_treatment']},seat_id:id,hero_guid:id};
const treatmentChoice={trait_id:id,mode:{type:'integer',enum:[1,2],description:'1 锁定怪癖，2 移除怪癖或治疗疾病。'}};
const treat=schema({action:{enum:['treat']},facility_id:{enum:['sanitarium']},...treatmentTarget,...treatmentChoice,
  expected_cost:schema({gold:{type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER}},['gold'])},
  ['action','facility_id',...Object.keys(treatmentTarget),...Object.keys(treatmentChoice),'expected_cost']);
const preparationOperations=[openEmbark,openProvision,closeEmbark,closeProvision,retreatRaid,finishRaid,returnToTown,selectQuest,
  ackTownEvent,closeActivityLog,openUpgradeFacility,closeUpgradeFacility,selectUpgradeHero,depart,equipSkill,openStagecoach,closeStagecoach,
  treat,crossRaidDoor,walkRaidTile,clearRaidObstacle,raidCombatAct,takeRaidLoot,ackRaidTutorial,feedRaidParty,
  useRaidTorch,resumeRaid];
const includeActions={type:'boolean',description:'在状态中包含此刻可用的语义动作及其对象 ID。'};
const nativeTownTools=[
 {name:'dd_town_native_state',description:'从已配置的离线城镇桥接读取庄园身份、载入代次、英雄 GUID、钱包和当前队伍顺序，取得本次观测的 state_token。',inputSchema:schema({include_available_actions:includeActions})},
 {name:'dd_town_native_operation',description:'按 ID 预览一项操作。传 execute:true 后复核状态并派发，使用同一 operation_id 查询结果。操作须由当前状态声明支持。',inputSchema:schema({
   operation:{oneOf:[partyOperation,partySlotOperation,...preparationOperations,...nativeTownOperationSchemas]},
   state_token:id,operation_id:id,execute:{type:'boolean'}
 },['operation','state_token','operation_id'])},
 {name:'dd_town_native_receipt',description:'按 operation_id 查询派发回执。遇到超时，用原 ID 查询。',inputSchema:schema({operation_id:id},['operation_id'])},
 {name:'dd_town_native_treatment_quote',description:'按英雄 GUID、疗养院活动和席位读取当前治疗选项。同时指定 trait_id 和 mode 时返回该治疗的实时价格与资格。',inputSchema:{
   ...schema({state_token:id,...treatmentTarget,...treatmentChoice},['state_token',...Object.keys(treatmentTarget)]),
   dependentRequired:{trait_id:['mode'],mode:['trait_id']}
 }},
 {name:'dd_town_native_combat_options',description:'读取当前原生战斗回合的已装备技能。指定 skill_id 时读取同一回合的游戏合法目标。',
  inputSchema:schema({state_token:id,skill_id:id},['state_token'])},
 {name:'dd_town_observe',description:'读取离线桥接状态。默认 live 要求游戏实机读回，契约模拟须显式传 native。可请求当前可用的按 ID 操作。',inputSchema:schema({
   source:{enum:['live','native']},include_available_actions:includeActions
 })},
 {name:'dd_town_run',description:'用 game_command 按 ID 执行一项城镇步骤。编队填写英雄 GUID 与席位，其他步骤填写其设施、活动或物品 ID。默认预览。执行后可用 run_id 查询原生回执。',inputSchema:schema({
   backend:{enum:['game_command']},run_id:id,state_token:id,execute:{type:'boolean'},
   steps:{type:'array',items:{oneOf:[partySlotStep,...preparationOperations,...nativeTownOperationSchemas]},minItems:1,maxItems:1}
 },['backend','run_id','state_token','steps'])}
];
export const tools=[
 {name:'dd_status',description:'检查游戏进程、MCP配置与校准状态。',inputSchema:schema()},
 {name:'dd_bridge_status',description:'只读探测已注入桥接及游戏主线程响应；不会自动注入，也不会发送技能、鼠标或按键事件。semantic_skill_selection表示按技能ID选择能力，校准状态另见input_calibrated与semantic_selection_calibrated。',inputSchema:schema()},
 {name:'dd_bridge_attach',description:'加载受支持版本的本地桥接DLL并验证游戏主线程响应，恢复本会话曾显式停用的桥接。仅安装与探测，不操作英雄，不更改后端配置。',inputSchema:schema()},
 {name:'dd_bridge_detach',description:'恢复SDL事件入口并停用本会话的桥接输入；同一MCP会话后续操作会拒绝，直到dd_bridge_attach恢复。DLL保留至游戏退出。进行中的操作不可同时停用。',inputSchema:schema()},
 {name:'dd_begin_encounter',description:'在第1回合第一名英雄执行任何技能/补给/移动前初始化本会话的技能次数账本。应从战斗开始持续连接。中途加入不可重建次数；重复调用不会重置已记录次数。返回当前状态。',inputSchema:schema()},
 {name:'dd_choose_sacrifice',description:'不可逆英雄牺牲：只用于Heart of Darkness的kill_pill（到造物主身边来）玩家选人阶段。单击指定英雄执行致死效果。必须使用interaction.choice_token及候选hero_id；派发后禁止重试。',inputSchema:schema({choice_token:str,hero_id:str},['choice_token','hero_id'])},
 {name:'dd_get_log',description:'返回服务启动后观测到的最近最多6步战斗日志。未知技能/命中/暴击保持null；effects是状态差分，不证明因果。',inputSchema:schema({limit:{type:'integer',minimum:1,maximum:6}})},
 {name:'dd_get_state',description:'读取战斗、双方和背包。默认agent决策视图，增益见status_effects.modifiers.entries；detail:full保留原始定义/重复状态，include_raw:true包含存档树。save不证明实时可操作。',inputSchema:schema({source:{enum:['auto','save','memory']},detail,include_raw:{type:'boolean'}})},
 {name:'dd_wait_player_turn',description:'等待新的可操作玩家行动，返回完整实时状态和turn_token。特殊牺牲选择返回kind:hero_sacrifice和requires_attention，必须另行处理。超时后可再次调用。存档变更不能代替实时回合判断。',inputSchema:schema({after_token:str,timeout_ms:{type:'integer',minimum:1,maximum:55000}})},
 {name:'dd_act',description:'为当前角色施放技能；全队友方AOE（targeting_mode:whole_party）选技能后点击当前行动英雄的实时站位，target_id可省略并自动设为actor_id；其他技能必须指定合法目标。可先用一个补给。必须使用最新turn_token；自行行动/移动会使旧token失效。continues_turn:true用新token继续。已派发而未确认时禁止重试。',inputSchema:schema({turn_token:str,actor_id:str,skill_id:str,target_id:str,supply:schema({slot:{type:'integer',minimum:0},target_id:str},['slot','target_id'])},['turn_token','actor_id','skill_id'])},
 {name:'dd_move',description:'战斗中移动当前行动英雄，to_rank为目标站位（1最前，4最后）。检查职业前后移动距离；消耗该次行动。rejected表示未派发；dispatched结果禁止重试。',inputSchema:schema({turn_token:str,actor_id:str,to_rank:{type:'integer',minimum:1,maximum:4}},['turn_token','actor_id','to_rank'])},
 {name:'dd_get_skills',description:'读取角色技能的原始定义与结构化参数，包括精准/伤害/暴击修正、施放与目标位置、效果ID。不是计算后的中文提示文本。Mod/DLC需按加载顺序配置content_roots。',inputSchema:schema({class_id:str},['class_id'])},
 {name:'dd_scan_value',description:'只读扫描Darkest.exe内存中的i32/f32精确数值，用于校准HP/压力等。返回地址候选；改变数值后传入candidates缩小结果。不会修改内存。',inputSchema:schema({type:{enum:['i32','f32']},value:{type:'number'},limit:{type:'integer',minimum:1,maximum:10000},candidates:{type:'array',items:str,maxItems:10000}},['type','value'])}
];
export function validate(value,s,path='arguments') {
 if(s.oneOf){
   const variant=s.oneOf.find(option=>option.properties.action.enum.includes(value?.action));
   if(!variant)throw Error(path+'.action: unknown native town operation');
   return validate(value,variant,path);
 }
 if(s.enum&&!s.enum.includes(value))throw Error(path+': invalid enum');
 if(s.type==='object') {
   if(!value||typeof value!=='object'||Array.isArray(value))throw Error(path+': object required');
   for(const k of s.required??[])if(!(k in value))throw Error(path+'.'+k+': required');
   for(const[k,v]of Object.entries(value)){if(!s.properties[k])throw Error(path+'.'+k+': unknown');validate(v,s.properties[k],path+'.'+k);}
 } else if(s.type==='array') {
   if(!Array.isArray(value)||value.length<(s.minItems??0)||value.length>(s.maxItems??Infinity))throw Error(path+': invalid array');
   if(s.uniqueItems&&new Set(value).size!==value.length)throw Error(path+': duplicate items');
   for(const x of value)validate(x,s.items,path+'[]');
 } else if(s.type==='integer'||s.type==='number') {
   if(typeof value!=='number'||!Number.isFinite(value)||s.type==='integer'&&!Number.isInteger(value)||value<(s.minimum??-Infinity)||value>(s.maximum??Infinity))throw Error(path+': invalid number');
 } else if(s.type&&typeof value!==s.type)throw Error(path+': '+s.type+' required');
 else if(s.minLength!==undefined&&value.length<s.minLength)throw Error(path+': empty string');
}
export function toolsFor(engine){
 const backend=engine.config?.town_backend;
 if(backend===undefined&&engine.config?.town_native!==undefined)throw Error('Set town_backend explicitly when configuring town_native');
 if(backend===undefined)return tools;
 if(backend==='native')return nativeTownTools;
 throw Error('Unknown town_backend: '+backend);
}
export async function callTool(engine,name,args,signal) {
 const available=toolsFor(engine);
 const tool=available.find(t=>t.name===name);
 if(!tool)throw Error((available===nativeTownTools?'Tool unavailable in the native town backend: ':'Unknown tool ')+name);
 validate(args,tool.inputSchema);
 if(available===nativeTownTools){
   const {callNativeTownTool}=await import('./town-native.mjs');
   if(name==='dd_town_observe'){
     const state=await callNativeTownTool(engine,'dd_town_native_state',args,signal);
     if(args.source!=='native'&&state.live!==true)throw Error('NATIVE_LIVE_STATE_REQUIRED: contract observations require source=native');
     return state;
   }
   if(name==='dd_town_run'){
     const [step]=args.steps;
     const operation=step.action==='party'?{action:'party_slot',hero_guid:step.hero,slot:step.slot}:step;
     name='dd_town_native_operation';
     args={operation_id:args.run_id,state_token:args.state_token,execute:args.execute,operation};
   }
   const result=await callNativeTownTool(engine,name,args,signal);
   return result.operation_id?{...result,run_id:result.operation_id}:result;
 }
 switch(name) {
   case 'dd_status':return engine.doctor();
   case 'dd_bridge_status':return engine.bridge('bridge_probe');
   case 'dd_bridge_attach':return engine.bridge('bridge_attach');
   case 'dd_bridge_detach':return engine.bridge('bridge_detach');
   case 'dd_begin_encounter':{
     const s=await engine.snapshot('memory');
     if(engine.usage&&engine.usage.anchor===engine.usage.key(s))return {status:'already_initialized',state:compactState(s)};
     engine.beginEncounterTracking(s);return {status:'initialized',source:'observed session actions, not direct memory usage counters',state:compactState(await engine.snapshot('memory'))};
   }
   case 'dd_choose_sacrifice':{const r=await engine.chooseSacrifice(args,signal);if(r.state)r.state=project(r.state,args);return r;}
   case 'dd_get_log':await engine.snapshot('auto');return engine.journal.view(args.limit??6);
   case 'dd_get_state':return project(await engine.observeSnapshot(args.source??'auto'),args);
   case 'dd_wait_player_turn':{const r=await engine.waitTurn(args.after_token,args.timeout_ms??30000,signal);if(r.state)r.state=project(r.state,args);return r;}
   case 'dd_act':{const r=await engine.act(args,signal);if(r.state)r.state=project(r.state,args);return r;}
   case 'dd_move':{const r=await engine.move(args,signal);if(r.state)r.state=project(r.state,args);return r;}
   case 'dd_get_skills':if(!/^[a-zA-Z0-9_-]+$/.test(args.class_id))throw Error('Invalid class_id');await engine.snapshot('save');return {class_id:args.class_id,skills:engine.catalog.skills(args.class_id)};
   case 'dd_scan_value':return engine.native.call('scan',{...engine.args(),...args,limit:args.limit??2000});
 }
}
export const isActionFailure=data=>['rejected','interrupted','unconfirmed'].includes(data?.status);
