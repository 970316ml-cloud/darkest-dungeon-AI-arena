import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {Catalog} from './catalog.mjs';
import {saveSnapshot} from './saves.mjs';
import {Native} from './native.mjs';
import {Win64} from './win64.mjs';
import {normalizeStatuses} from './status.mjs';
import {BattleJournal} from './journal.mjs';
import {skillTargets,moveOptions} from './rules.mjs';
import {SacrificeGate,SACRIFICE_WARNING} from './sacrifice.mjs';
import {SessionUsage} from './usage.mjs';
import {battleIdentity} from './identity.mjs';
import {DispatchGuard} from './dispatch-guard.mjs';
import {BUILD} from './build.mjs';
import {ControlState} from './control-state.mjs';
export function put(obj,p,value) {
  const parts=p.split('.');if(parts.some(k=>['__proto__','prototype','constructor'].includes(k)))throw Error('Invalid binding path');
  for(let i=0;i<parts.length-1;i++)obj=obj[parts[i]]??=(/^\d+$/.test(parts[i+1])?[]:{});
  obj[parts.at(-1)]=value;
}
const digest=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
export class Engine {
  constructor(config,native=new Native()) {this.config=config;this.native=native;this.catalog=new Catalog(config.game_root,config.content_roots??[]);this.consumed=new Set();this.sacrifice=new SacrificeGate();this.inventoryCorrections=new Map();this.busy=false;this.win64=new Win64(this);this.journal=new BattleJournal(path.join(config.game_root,'app.log'));this.monitoring=false;this.inflight=null;}
  args(){return {pid:this.config.pid??0};}
  checkWindow(info){
    const window=info.window;
    if(window?.valid===false)throw Error((window.error?.code??'WINDOW_UNAVAILABLE')+': '+(window.error?.message??'无法确认游戏窗口'));
    if(window?.minimized)throw Error('WINDOW_MINIMIZED: 请恢复游戏窗口');
    if(!window?.foreground)throw Error('GAME_NOT_FOREGROUND: 游戏窗口不在前台');
    if(!Number.isFinite(window.width)||!Number.isFinite(window.height)||window.width<=0||window.height<=0)throw Error('WINDOW_CLIENT_AREA_EMPTY: 未取得有效游戏客户区，禁止派发');
  }
  inputBackend(input){
    const backend=input.execution_backend??'sendinput';
    if(!['sendinput','sdl_bridge'].includes(backend))throw Error('UNKNOWN_INPUT_BACKEND');
    if(backend==='sdl_bridge'&&input.bridge_verified!==true)throw Error('BRIDGE_INPUT_NOT_VERIFIED: 内部事件输入尚未校准，不派发或消耗本次操作');
    const selection=input.skill_selection_backend??'keyboard';
    if(!['keyboard','game_command'].includes(selection))throw Error('UNKNOWN_SKILL_SELECTION_BACKEND');
    if(selection==='game_command'&&(backend!=='sdl_bridge'||input.game_skill_selection_verified!==true))throw Error('SEMANTIC_SELECTION_NOT_VERIFIED: 按ID选择技能尚未校准，不派发或消耗本次操作');
    const target=input.target_selection_backend??'mouse';
    if(!['mouse','game_command'].includes(target))throw Error('UNKNOWN_TARGET_SELECTION_BACKEND');
    if(target==='game_command'&&(backend!=='sdl_bridge'||input.game_target_confirmation_verified!==true))throw Error('SEMANTIC_TARGET_NOT_VERIFIED: 按ID确认目标尚未校准，不派发或消耗本次操作');
    return {backend,bridge_verified:input.bridge_verified===true,semantic_verified:input.game_skill_selection_verified===true,target_verified:input.game_target_confirmation_verified===true,expected_bridge_abi:input.bridge_calibration?.abi??0,expected_bridge_sha256:input.bridge_calibration?.dll_sha256};
  }
  async preflightBackend(input){
    if(this.inputBackend(input).backend!=='sdl_bridge')return;
    if(this.bridgeDetachedByUser)throw Error('BRIDGE_DISABLED_BY_USER: 本会话已显式停用桥接，请用dd_bridge_attach恢复');
    let result=await this.native.call('bridge_probe',{...this.args(),expected_sha256:input.exe_sha256});
    if(!result.ready&&input.bridge_auto_attach===true&&['BRIDGE_NOT_ATTACHED','BRIDGE_NOT_HOOKED'].includes(result.reason))result=await this.native.call('bridge_attach',{...this.args(),expected_sha256:input.exe_sha256});
    if(!result.ready)throw Error('BRIDGE_NOT_READY: 主线程桥接未就绪，不派发或自动回退点击');
    if(result.abi!==input.bridge_calibration?.abi||result.dll_sha256!==input.bridge_calibration?.dll_sha256)throw Error('BRIDGE_CALIBRATION_MISMATCH: 当前DLL不匹配已校准版本');
    if(input.skill_selection_backend==='game_command'&&!result.semantic_skill_selection)throw Error('BRIDGE_SEMANTIC_UNAVAILABLE: 桥接不支持按ID选择技能');
    if(input.target_selection_backend==='game_command'&&!result.semantic_target_confirmation)throw Error('BRIDGE_TARGET_UNAVAILABLE: 桥接不支持按ID确认目标');
  }
  async bridge(command){
    if(this.busy)return {status:'rejected',reason:{code:'ACTION_BUSY',message:'操作进行中，不能同时切换或探测桥接'}};
    this.busy=true;
    try{
      const result=await this.native.call(command,{...this.args(),expected_sha256:this.config.input?.exe_sha256});
      if(command==='bridge_detach')this.bridgeDetachedByUser=true;
      else if(command==='bridge_attach'&&result.ready)this.bridgeDetachedByUser=false;
      const profileMatches=Boolean(result.installed&&result.abi===this.config.input?.bridge_calibration?.abi&&result.dll_sha256===this.config.input?.bridge_calibration?.dll_sha256);
      return {...result,status:result.ready||command==='bridge_detach'?'confirmed':'unconfirmed',configured_input_backend:this.config.input?.execution_backend??'sendinput',input_calibrated:this.config.input?.bridge_verified===true&&profileMatches,skill_selection_backend:this.config.input?.skill_selection_backend??'keyboard',semantic_selection_calibrated:this.config.input?.game_skill_selection_verified===true&&profileMatches,target_selection_backend:this.config.input?.target_selection_backend??'mouse',semantic_target_calibrated:this.config.input?.game_target_confirmation_verified===true&&profileMatches};
    }finally{this.busy=false;}
  }
  claimDispatch(s,token,action,kind='skill'){
    if(this.config.dispatch_guard_dir){this.dispatchGuard??=new DispatchGuard(this.config.dispatch_guard_dir);this.dispatchGuard.claim(s,token,action,kind);}
    this.consumed.add(token);
  }
  checkInputPhase(s){
    if(this.config.input?.verify_target_phase&&(this.journal.phasePid!==s.process?.pid||!['bs_turn_select_skill','bs_turn_select_targets'].includes(this.journal.phase)))throw Error('INPUT_PHASE_NOT_READY: 游戏尚未进入可操作阶段，禁止提前发送输入');
  }
  async observeSnapshot(source='auto'){
    const equivalent=this.config.backend==='win64-save-memory'&&source!=='save'&&this.inflightSource!=='save';
    if(this.inflight&&(equivalent||this.inflightSource===source))return this.inflight;
    return this.snapshot(source);
  }
  async doctor() {
    let processes,error;try{processes=await this.native.call('processes');}catch(e){error=e.message;}
    return {build:BUILD,server_pid:process.pid,native_helper:{path:this.native.exe,host:this.native.host},persistent_dispatch_guard:Boolean(this.config.dispatch_guard_dir),game_root:this.config.game_root,save_dir:this.config.save_dir,processes,native_error:error,
      memory_profile_configured:this.config.backend==='win64-save-memory'||Boolean(this.config.memory?.bindings?.length),input_configured:Boolean(this.config.input),input_backend:this.config.input?.execution_backend??'sendinput',bridge_input_calibrated:this.config.input?.bridge_verified===true,skill_selection_backend:this.config.input?.skill_selection_backend??'keyboard',semantic_selection_calibrated:this.config.input?.game_skill_selection_verified===true,target_selection_backend:this.config.input?.target_selection_backend??'mouse',semantic_target_calibrated:this.config.input?.game_target_confirmation_verified===true,
      note:'win64-save-memory使用本机已测布局；其它版本需要配置memory。输入需要正常桌面会话和游戏前台。'};
  }
  async snapshot(source='auto') {
    const requestedAt=Date.now();
    const previous=this.inflight??Promise.resolve();
    const task=previous.catch(()=>{}).then(async()=>{
      const snapshotStarted=Date.now();
      let logError;
      await this.journal.pollLog().catch(e=>{logError=e.message;});
      if(this.journal.resetActors){this.win64.cache=null;this.journal.resetActors=false;}
      let raw;
      for(let attempt=0;attempt<5;attempt++){
        try{raw=await this.rawSnapshot(source);break;}catch(error){
          if(!/MEMORY_BUSY|SAVE_BUSY|ACTOR_ID_CHANGED|STAT_VECTOR_LAYOUT_MISMATCH|ACTOR_ID_AMBIGUOUS_OR_MISSING/.test(error.message)||attempt===4)throw error;
          if(/STAT_VECTOR_LAYOUT_MISMATCH|ACTOR_ID_CHANGED/.test(error.message))this.win64.cache=null;
          await sleep(200);
        }
      }
      const s=normalizeStatuses(raw);
      if(!s.live&&s.inbattle===false)this.journal.observeBattleEnd(s);
      if(s.live){
        await this.journal.pollLog().catch(e=>{logError=e.message;});
        if(this.config.input?.verify_target_phase){
          this.controlState??=new ControlState();this.controlState.apply(s,this.journal);
          if(logError){s.can_act=false;s.turn_token=null;s.control_state={ready:false,requires_refresh:true,reason:'CONTROL_LOG_UNAVAILABLE'};}
        }
      }
      if(s.live){
        this.journal.observe(s);
        for(const step of this.journal.recent){
          if(step.sequence<=(this.usageObservedSeq??0))continue;
          if(step.kind==='action'&&['unrequested_or_unconfirmed_ally_action','game_hero_act_out'].includes(step.origin)&&step.actor?.id)this.usage?.invalidateActor({...s,turn_sequence:step.turn_sequence??s.turn_sequence},step.actor.id);
        }
        this.usageObservedSeq=this.journal.seq;
      }
      // Apply newly observed autonomous actions before publishing skill limits.
      if(s.live)for(const u of s.allies??[]){
        u.skills=u.skills?.map(k=>{
          const condition_status=this.usage?.available(s,u,k)??k.condition_status;
          const next={...k,condition_status};return k.parameters?{...next,...skillTargets(u,next,s.allies,s.enemies??[])}:next;
        });
        u.move=moveOptions(u,this.catalog.records(u.class_id).find(r=>r.kind==='combat_move_skill'),s.allies);
      }
      s.interaction=this.sacrifice.observe(s,logError||this.journal.phasePid!==s.process?.pid?null:this.journal.phase,this.catalog);
      if(s.interaction){s.can_act=false;s.turn_token=null;s.alerts=[{code:'HERO_SACRIFICE_REQUIRED',severity:'critical',message:SACRIFICE_WARNING}];}
      s.continuation_index=this.continuationEpoch?.get(s.turn_sequence+':'+s.actor_id)??0;
      if(s.turn_token&&s.continuation_index)s.turn_token=digest([s.turn_token,s.continuation_index]);
      if(!this.busy&&s.live&&s.can_act&&s.actor_id&&this.config.dispatch_guard_dir){
        this.dispatchGuard??=new DispatchGuard(this.config.dispatch_guard_dir);
        s.dispatch_state=this.dispatchGuard.status(s);
        if(s.dispatch_state.blocked){
          s.can_act=false;s.turn_token=null;
          s.alerts=[...(s.alerts??[]),{code:'DUPLICATE_ACTION_PERSISTED',severity:'warning',message:'当前物理回合已有派发记录，无法安全重放。请核对先前结果；重复读取或重启不会解除保护。'}];
        }
      }
      if(logError)this.journal.lastError=logError;
      s.combat_log=this.journal.view();s.diagnostics={build_id:BUILD.id,server_pid:process.pid,queued_ms:snapshotStarted-requestedAt,snapshot_ms:Date.now()-snapshotStarted,phases:this.win64.lastTimings??null,actor_cache_hint_hit:this.win64.hintHit??false,actor_locate_count:this.win64.locateCount??0,last_actor_locate_ms:this.win64.lastLocateMs??null};return s;
    });this.inflight=task;this.inflightSource=source;
    try{return await task;}finally{if(this.inflight===task)this.inflight=null;}
  }
  beginEncounterTracking(s){this.usage=new SessionUsage();this.usage.begin(s);}
  startMonitoring(){
    if(this.monitoring)return;this.monitoring=true;
    const tick=async()=>{if(!this.monitoring)return;try{if(!this.busy&&!this.inflight)await this.snapshot('auto');}catch(e){this.journal.lastError=e.message;this.journal.gaps++;}
      if(this.monitoring){this.monitorTimer=setTimeout(tick,this.config.monitor_ms??150);this.monitorTimer.unref();}
    };void tick();
  }
  close(){this.monitoring=false;clearTimeout(this.monitorTimer);this.native.close();}
  async rawSnapshot(source='auto') {
    if(!['auto','save','memory'].includes(source))throw Error('Invalid source');
    if(source!=='save'&&this.config.backend==='win64-save-memory')return this.win64.snapshot();
    if(source==='save'||source==='auto'&&!this.config.memory?.bindings?.length) return saveSnapshot(this.config.save_dir,this.catalog);
    const m=this.config.memory;
    if(!m?.bindings?.length||!m.exe_sha256?.match(/^[a-f0-9]{64}$/))throw Error('MEMORY_NOT_CALIBRATED: bindings and exact exe_sha256 required');
    const args={...this.args(),expected_sha256:m.exe_sha256,pointer_size:m.pointer_size,bindings:m.bindings};
    // Consecutive identical full reads reject torn snapshots during animations.
    let sample;
    for(let i=0;i<4;i++) {
      const a=await this.native.call('read',args);await sleep(25);const b=await this.native.call('read',args);
      if(JSON.stringify(a)===JSON.stringify(b)){sample=b;break;}
    }
    if(!sample)throw Error('MEMORY_BUSY: snapshot changed during read');
    const state=structuredClone(m.template??{});
    for(const [p,v]of Object.entries(sample.values))put(state,p,v);
    const bound=new Set(m.bindings.map(b=>b.path));
    const ready=['player_input','actor_id','turn_sequence','inbattle'].every(p=>bound.has(p));
    const actor=state.allies?.find(u=>String(u.id)===String(state.actor_id));
    state.can_act=ready&&state.inbattle===true&&state.player_input===true&&actor?.actions_remaining>0;
    state.source='memory';state.live=true;state.process=sample.process;state.observed_at=new Date().toISOString();
    state.revision=digest(sample);state.turn_token=state.can_act?digest([sample.process.pid,sample.process.started_at,state.turn_sequence,state.actor_id]):null;
    for(const u of state.allies??[]) if(u.class_id)u.skill_definitions=this.catalog.skills(u.class_id);
    return state;
  }
  async waitTurn(afterToken,timeoutMs=30000,signal) {
    if(this.config.backend!=='win64-save-memory'&&!this.config.memory?.bindings?.length)throw Error('MEMORY_NOT_CALIBRATED: save writes alone cannot confirm player input');
    if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>55000)throw Error('timeout_ms must be 1..55000');
    const deadline=Date.now()+timeoutMs;
    do {
      signal?.throwIfAborted();const s=await this.observeSnapshot('memory');
      if(s.interaction)return {ready:s.interaction.can_select,requires_attention:true,kind:'hero_sacrifice',warning:SACRIFICE_WARNING,state:s};
      if(s.battle_owner&&!s.battle_owner.ready&&s.battle_owner.side!=='enemy'&&[29,30].includes(s.battle_owner.phase))return {ready:false,requires_attention:true,reason:s.battle_owner.reason,state:s};
      if(s.dispatch_state?.blocked)return {ready:false,requires_attention:true,reason:s.dispatch_state.reason,state:s};
      if(s.control_state?.reason==='AFFLICTION_FORMATION_UNVERIFIED')return {ready:false,requires_attention:true,reason:s.control_state.reason,state:s};
      if(s.can_act&&s.turn_token!==afterToken&&!this.consumed.has(s.turn_token))return {ready:true,state:s};
      await sleep(this.config.poll_ms??150,undefined,{signal});
    }while(Date.now()<deadline);
    return {ready:false,timeout:true};
  }
  check(s,token,actorId) {
    if(s.interaction)throw Error('SACRIFICE_SELECTION_REQUIRED: 必须使用dd_choose_sacrifice选择牺牲英雄');
    if(s.control_state?.requires_refresh)throw Error((s.control_state.reason??'CONTROL_STATE_CHANGED')+': 英雄自行行动或站位变化后必须重新读取，禁止沿用旧计划');
    if(!s.can_act)throw Error('NOT_PLAYER_TURN');
    if(s.turn_token!==token)throw Error('STALE_TURN_TOKEN');
    if(String(s.actor_id)!==String(actorId))throw Error('WRONG_ACTOR');
    if(this.consumed.has(token))throw Error('DUPLICATE_ACTION: do not replay a dispatched action');
  }
  inputLayout(s) {
    const input=structuredClone(this.config.input);
    if(!input)return input;
    input.actors??={};input.targets??={};
    for(const [i,u]of s.allies.entries()) {
      const modeFiltered=u.class_id==='duelist'?u.skills.filter(k=>!k.parameters.valid_modes||k.parameters.valid_modes.includes(u.live_mode)):u.skills;
      if(input.skill_points)input.actors[u.id]={skills:{...Object.fromEntries(modeFiltered.map((k,j)=>[k.id,input.skill_points[j]])),move:input.move_point}};
      const allyPoint=input.ally_points?.[(u.rank??i+1)-1];
      if(allyPoint)input.targets[u.id]=allyPoint;
    }
    let rank=0;
    for(const u of s.enemies) {
      const records=this.catalog.records(u.class_id,'monster');
      const size=Number(records.find(r=>r.kind==='display')?.fields.size?.[0]??1);
      if(!input.targets[u.id]){const occupied=input.enemy_points?.slice(rank,rank+size);if(occupied?.length===size&&occupied.every(Boolean))input.targets[u.id]=[occupied.reduce((v,p)=>v+p[0],0)/size,occupied.reduce((v,p)=>v+p[1],0)/size];}rank+=size;
    }
    return input;
  }
  async move(a,signal){return this.act({...a,skill_id:'move'},signal,'move');}
  async chooseSacrifice(a,signal){
    const reject=(code,message)=>({status:'rejected',action:'hero_sacrifice',dispatched:false,reason:{code,message},warning:SACRIFICE_WARNING});
    if(this.busy)return reject('ACTION_BUSY','另一个操作尚未完成');
    this.busy=true;let dispatched=false;
    try{
      let s=await this.snapshot('memory');
      const check=state=>{
        const x=state.interaction;
        if(x?.type!=='hero_sacrifice'||!x.can_select)throw Error('SACRIFICE_NOT_READY: 未确认当前处于牺牲选择阶段');
        if(x.choice_token!==a.choice_token)throw Error('STALE_CHOICE_TOKEN: 牺牲选择token已失效');
        if(this.consumed.has(a.choice_token))throw Error('DUPLICATE_SELECTION: 禁止重放牺牲选择');
        if(!x.candidates.some(u=>u.hero_id===a.hero_id))throw Error('INVALID_SACRIFICE_HERO: 该英雄不在可选牺牲名单中');
      };
      check(s);
      const process=s.process,input=this.config.input,battleSeed=battleIdentity(s);
      if(!input||input.exe_sha256!==process.sha256)throw Error('INPUT_NOT_CALIBRATED: 输入配置或版本不匹配');
      this.inputBackend(input);
      const info=await this.native.call('info',{...this.args(),pid:process.pid});
      this.checkWindow(info);
      if(info.window.width!==input.width||info.window.height!==input.height)throw Error('WINDOW_SIZE_CHANGED: 窗口尺寸已变化');
      s=await this.snapshot('memory');check(s);
      if(s.process.started_at!==process.started_at)throw Error('PROCESS_CHANGED: 游戏进程已变化');
      if(battleIdentity(s)!==battleSeed)throw Error('BATTLE_CHANGED: 战斗已变化');
      const hero=s.interaction.candidates.find(u=>u.hero_id===a.hero_id);
      const partySize=s.allies.length,heroIndex=s.allies.findIndex(u=>u.id===a.hero_id);
      const point=input.sacrifice_points?.[partySize]?.[heroIndex];
      if(!point)throw Error('SACRIFICE_INPUT_NOT_CALIBRATED: 缺少此人数的牺牲特写镜头坐标，禁止沿用普通战斗坐标');
      if(!Array.isArray(point)||point.length!==2||point.some(x=>!Number.isFinite(x)||x<0||x>1))throw Error('INPUT_MAPPING_MISSING: 缺少该英雄的有效点击位置');
      await this.preflightBackend(input);
      // The probe can take time; recheck the irreversible choice before claim.
      if(input.execution_backend==='sdl_bridge'){s=await this.snapshot('memory');check(s);}
      this.claimDispatch(s,a.choice_token,a,'sacrifice');dispatched=true;
      this.journal.add({kind:'sacrifice_selection',hero_id:hero.hero_id,name:hero.name,skill_id:'kill_pill',warning:SACRIFICE_WARNING,outcome:'dispatched',at:new Date().toISOString()});
      await this.native.call('click',{...this.args(),...this.inputBackend(input),pid:process.pid,expected_sha256:input.exe_sha256,width:input.width,height:input.height,x:point[0],y:point[1],button:'left'});
      const deadline=Date.now()+8000;let readError;
      do{
        await sleep(150,undefined,{signal});
        try{s=await this.snapshot('memory');readError=null;}catch(e){readError=e.message;continue;}
        if(s.process?.started_at!==process.started_at)throw Error('PROCESS_CHANGED_AFTER_SELECTION');
        if(battleIdentity(s)!==battleSeed)throw Error('BATTLE_CHANGED_AFTER_SELECTION');
        if(!s.allies.some(u=>u.id===a.hero_id)&&s.interaction?.choice_token!==a.choice_token){
          const evidence={hero_removed_from_battle:true,selection_phase_ended:true};
          this.journal.add({kind:'sacrifice_result',hero_id:a.hero_id,name:hero.name,outcome:'hero_removed_from_battle',evidence,at:new Date().toISOString()});
          s.combat_log=this.journal.view();
          return {status:'confirmed',action:'hero_sacrifice',dispatched:true,do_not_retry:true,sacrificed_hero:hero,outcome:'hero_removed_from_battle',evidence,warning:SACRIFICE_WARNING,state:s};
        }
      }while(Date.now()<deadline);
      this.journal.add({kind:'sacrifice_result',hero_id:a.hero_id,name:hero.name,outcome:'unconfirmed',warning:SACRIFICE_WARNING,read_error:readError??null});s.combat_log=this.journal.view();
      return {status:'unconfirmed',action:'hero_sacrifice',dispatched:true,do_not_retry:true,chosen_hero:hero,warning:SACRIFICE_WARNING,reason:{code:'SACRIFICE_UNCONFIRMED',message:'已点击，但尚未确认英雄移出战斗。禁止自动再次点击。'},read_error:readError??null,state:s};
    }catch(e){const code=e.message.match(/^[A-Z][A-Z_]+/)?.[0]??'SACRIFICE_ERROR';
      if(!dispatched)return reject(code,e.message);
      this.journal.add({kind:'sacrifice_result',hero_id:a.hero_id,outcome:'interrupted',error:e.message,warning:SACRIFICE_WARNING});
      return {status:'interrupted',action:'hero_sacrifice',dispatched:true,do_not_retry:true,warning:SACRIFICE_WARNING,reason:{code,message:e.message}};
    }finally{this.busy=false;}
  }
  legality(s,a,kind='skill') {
    const actor=s.allies.find(u=>String(u.id)===String(a.actor_id));
    if(!actor)return {code:'ACTOR_NOT_FOUND',message:'找不到行动角色'};
    if(kind==='move'){
      const move=actor.move;
      if(move?.rejection_reasons?.length)return move.rejection_reasons[0];
      if(!move)return {code:'MOVE_NOT_AVAILABLE',message:'缺少移动定义'};
      if(a.to_rank===move.from_rank)return {code:'MOVE_NO_CHANGE',message:'目标站位与当前站位相同'};
      if(!move.valid_to_ranks.includes(a.to_rank))return {code:'MOVE_RANGE_INVALID',message:'目标站位超出角色的战斗移动距离',valid_to_ranks:move.valid_to_ranks};
      return null;
    }
    let skill=actor.skills?.find(x=>x.id===a.skill_id);
    if(!skill)return {code:'SKILL_NOT_EQUIPPED',message:'此角色未装备该技能'};
    if(skill.parameters)skill={...skill,...skillTargets(actor,skill,s.allies,s.enemies)};
    const refreshing=a.supply&&s.inventory?.some(i=>i.slot===a.supply.slot&&i.id==='spice'&&i.usable&&i.amount>0);
    const reasons=skill.rejection_reasons?.filter(r=>!(refreshing&&r.condition==='per_battle_limit'));
    if(reasons?.length)return reasons[0];
    if(![...s.allies,...s.enemies].some(u=>u.id===String(a.target_id)))return {code:'TARGET_NOT_FOUND',message:'目标已不存在'};
    if(skill.target_rejections?.[a.target_id]?.length)return skill.target_rejections[a.target_id][0];
    if(!skill.valid_target_ids?.map(String).includes(String(a.target_id)))return {code:'INVALID_TARGET',message:'目标不符合技能条件',valid_target_ids:skill.valid_target_ids??[]};
    if(skill.usable!==true&&!refreshing)return {code:'SKILL_NOT_USABLE',message:'技能当前不可用'};
    return null;
  }
  async act(a,signal,kind='skill') {
    if(this.busy)return {status:'rejected',dispatched:false,reason:{code:'ACTION_BUSY',message:'另一个操作尚未完成'}};
    this.busy=true;let dispatched=false,supplyUsed=null;
    try {
      if(!this.config.input)throw Error('INPUT_NOT_CALIBRATED');
      this.inputBackend(this.config.input);
      if(typeof a.turn_token!=='string'||!a.actor_id||!a.skill_id)throw Error('INVALID_ARGUMENTS: turn_token, actor_id, skill_id required');
      let s=await this.snapshot('memory');this.check(s,a.turn_token,a.actor_id);
      const partyAuto=kind==='skill'&&s.allies.find(u=>u.id===String(a.actor_id))?.skills?.find(k=>k.id===a.skill_id)?.targeting_mode==='whole_party';
      if(partyAuto)a={...a,target_id:String(a.actor_id)};
      else if(kind==='skill'&&!a.target_id)throw Error('TARGET_REQUIRED: 此技能需要明确的单位目标');
      const denied=this.legality(s,a,kind);if(denied)return {status:'rejected',dispatched:false,reason:denied};
      this.checkInputPhase(s);
      if(kind==='move')a={...a,target_id:s.allies.find((u,i)=>(u.rank??i+1)===a.to_rank)?.id};
      const initialSequence=s.turn_sequence;
      const initialCursor=s.turn_cursor,initialRound=s.round;
      const actor=s.allies.find(u=>String(u.id)===String(a.actor_id));
      const initialState=s;
      const skill=kind==='move'?actor.move:actor.skills?.find(x=>x.id===a.skill_id);
      const input=this.inputLayout(s), layout=input.actors?.[a.actor_id];
      const completedEarly=state=>{
        const battle=state.raw?.['persist.raid.json']?.battle;
        const advanced=state.inbattle===false||state.can_act&&state.turn_sequence!==initialSequence||Number.isInteger(initialCursor)&&battle&&(battle.round>initialRound||battle.round===initialRound&&battle.before_turn_save===false&&battle.currentturn>=initialCursor);
        return advanced&&kind!=='move'&&this.journal.view().steps.some(step=>step.kind==='action'&&step.actor?.id===String(a.actor_id)&&step.skill_id===a.skill_id&&step.sequence>initialLogSequence);
      };
      const initialLogSequence=this.journal.seq;
      const skillPoint=layout?.skills?.[a.skill_id],targetPoint=input.targets?.[a.target_id];
      const gameSelection=kind==='skill'&&input.skill_selection_backend==='game_command';
      const gameTarget=kind==='skill'&&input.target_selection_backend==='game_command';
      const coordinateFree=gameSelection&&gameTarget&&!a.supply;
      if((!gameSelection&&!skillPoint)||(!gameTarget&&!targetPoint))throw Error('INPUT_MAPPING_MISSING');
      if(input.exe_sha256!==s.process.sha256)throw Error('INPUT_EXE_HASH_MISMATCH');
      const preflight=await this.native.call('info',{...this.args(),pid:s.process.pid});
      this.checkWindow(preflight);
      if(!coordinateFree&&(preflight.window.width!==input.width||preflight.window.height!==input.height))throw Error('WINDOW_SIZE_CHANGED: recalibrate input');
      const validatePoint=p=>{if(!Array.isArray(p)||p.length!==2||p.some(x=>typeof x!=='number'||!Number.isFinite(x)||x<0||x>1))throw Error('INVALID_INPUT_POINT');};
      if(!gameSelection)validatePoint(skillPoint);if(!gameTarget)validatePoint(targetPoint);
      let item,itemPoint,supplyTargetPoint;
      if(a.supply) {
        item=s.inventory?.find(x=>x.slot===a.supply.slot);
        if(!item||item.amount<1||item.usable!==true||!item.valid_target_ids?.map(String).includes(String(a.supply.target_id)))throw Error('SUPPLY_NOT_USABLE');
        itemPoint=input.inventory?.[item.slot];supplyTargetPoint=input.targets?.[a.supply.target_id];
        validatePoint(itemPoint);validatePoint(supplyTargetPoint);
        if(input.supply_mode!=='right_click')throw Error('SUPPLY_MODE_NOT_CALIBRATED');
        if(String(a.supply.target_id)!==String(a.actor_id))throw Error('SUPPLY_MUST_TARGET_ACTIVE_ACTOR');
        if(input.inventory_open_point)validatePoint(input.inventory_open_point);
      }
      // Consume before any input. An interrupted sequence must be inspected, never retried blindly.
      await this.preflightBackend(input);
      if(input.execution_backend==='sdl_bridge'){
        s=await this.snapshot('memory');this.check(s,a.turn_token,a.actor_id);this.checkInputPhase(s);
        const changedBeforeDispatch=this.legality(s,a,kind);if(changedBeforeDispatch)throw Error(changedBeforeDispatch.code+': '+changedBeforeDispatch.message);
      }
      this.claimDispatch(s,a.turn_token,a,kind);
      this.journal.intent(a);
      const click=async (point,button='left')=>{
        signal?.throwIfAborted();dispatched=true;
        await this.native.call('click',{...this.args(),...this.inputBackend(input),pid:s.process.pid,expected_sha256:input.exe_sha256,width:input.width,height:input.height,x:point[0],y:point[1],button});
        await sleep(input.click_delay_ms??120,undefined,{signal});
      };
      if(item) {
        const beforeSupplyActor=s.allies.find(u=>u.id===String(a.actor_id));
        if(input.inventory_open_point)await click(input.inventory_open_point);
        await click(itemPoint,'right');
        const deadline=Date.now()+4000;let confirmed=false;
        do {s=await this.snapshot('memory');const remaining=s.inventory?.find(x=>x.slot===item.slot);
          const afterSupplyActor=s.allies.find(u=>u.id===String(a.actor_id));
          const changedBuff=beforeSupplyActor.buff_revision&&afterSupplyActor?.buff_revision!==beforeSupplyActor.buff_revision;
          if(s.can_act&&s.turn_token===a.turn_token&&(!remaining||remaining.id!==item.id||remaining.amount<item.amount||changedBuff)){
            confirmed=true;
            if(changedBuff&&remaining?.amount===item.amount)this.inventoryCorrections.set(item.slot,{process:s.process.started_at,battle_id:s.battle_id,slot:item.slot,id:item.id,saved_amount:item.amount,amount:item.amount-1});
            if(item.id==='spice')this.usage?.refresh(s,String(a.actor_id));
            supplyUsed={id:item.id,slot:item.slot,actor_id:String(a.actor_id)};
            this.journal.add({kind:'supply_result',outcome:'confirmed',...supplyUsed});
            break;
          }
          await sleep(100,undefined,{signal});
        }while(Date.now()<deadline);
        if(!confirmed)throw Error('SUPPLY_UNCONFIRMED: skill not dispatched');
        await sleep(input.supply_settle_ms??1000,undefined,{signal});
      }
      s=await this.snapshot('memory');
      if(!s.can_act||s.turn_token!==a.turn_token)throw Error('TURN_CHANGED_BEFORE_SKILL');
      this.checkInputPhase(s);
      const latestActor=s.allies.find(u=>String(u.id)===String(a.actor_id));
      const latest=kind==='move'?latestActor?.move:latestActor?.skills?.find(x=>x.id===a.skill_id);
      const changed=this.legality(s,a,kind);if(changed)throw Error(changed.code+': '+changed.message);
      const visibleSkills=actor.class_id==='duelist'?actor.skills.filter(k=>!k.parameters.valid_modes||k.parameters.valid_modes.includes(actor.live_mode)):actor.skills;
      const skillSlot=visibleSkills?.findIndex(k=>k.id===a.skill_id);
      const key=kind==='move'?input.move_key:input.skill_keys?.[skillSlot];
      const keyboard=input.selection_mode==='keyboard_verified'&&key&&(latest.requires_target!==false||partyAuto);
      this.journal.inputStage('selecting_skill');
      const selectionAlreadyReady=this.journal.phase==='bs_turn_select_targets'&&latestActor?.selected_skill===a.skill_id;
      if(selectionAlreadyReady){
        this.journal.inputStage('selection_already_ready');
      }else if(gameSelection){
        signal?.throwIfAborted();dispatched=true;
        await this.native.call('select_skill',{...this.args(),...this.inputBackend(input),pid:s.process.pid,expected_sha256:input.exe_sha256,width:input.width,height:input.height,actor_id:String(a.actor_id),skill_id:a.skill_id});
        await sleep(input.click_delay_ms??120,undefined,{signal});
      }else if(keyboard){
        signal?.throwIfAborted();dispatched=true;
        await this.native.call('key',{...this.args(),...this.inputBackend(input),pid:s.process.pid,expected_sha256:input.exe_sha256,width:input.width,height:input.height,key});
        await sleep(input.click_delay_ms??120,undefined,{signal});
      }else await click(skillPoint);
      if(latest.requires_target!==false){
        if(input.verify_selected_skill||keyboard||kind==='move'||gameSelection){const selection=await this.snapshot('memory'),selectedActor=selection.allies.find(u=>u.id===String(a.actor_id));
          if(completedEarly(selection)){
            throw Error('UNREQUESTED_ACTION_OBSERVED: 尚未发送目标点击却已发生行动，不能把英雄自行行动当作本次指令成功');
          }
          if(selectedActor?.selected_skill!==a.skill_id&&keyboard&&!gameSelection&&input.selection_click_fallback){
            this.checkAfterSelection(selection,a);await click(skillPoint);
            const retry=await this.snapshot('memory');this.checkAfterSelection(retry,a);
            if(retry.allies.find(u=>u.id===String(a.actor_id))?.selected_skill!==a.skill_id)throw Error('INPUT_SKILL_MISMATCH: keyboard and button selection unconfirmed; target click withheld');
          }else if(selectedActor?.selected_skill!==a.skill_id){throw Error('INPUT_SKILL_MISMATCH: selected '+(selectedActor?.selected_skill??'unknown')+'; target click withheld');}
          if(selection.turn_token!==a.turn_token||!selection.can_act)throw Error('TURN_CHANGED_DURING_SELECTION');
        }
        const beforeTarget=await this.snapshot('memory');if(completedEarly(beforeTarget)){
          throw Error('UNREQUESTED_ACTION_OBSERVED: 目标点击前已发生行动，请重新观察而不要重试');
        }this.checkAfterSelection(beforeTarget,a);
        if((input.verify_selected_skill||keyboard||kind==='move'||gameSelection)&&beforeTarget.allies.find(u=>u.id===String(a.actor_id))?.selected_skill!==a.skill_id)throw Error('INPUT_SKILL_CHANGED: 选中的技能已改变，禁止目标点击');
        if(this.config.input.verify_target_phase&&this.journal.phase!=='bs_turn_select_targets')throw Error('TARGET_SELECTION_NOT_READY: game did not enter target selection; target click withheld');
        const denied=this.legality(beforeTarget,a,kind);if(denied)throw Error(denied.code+': '+denied.message);
        if(gameTarget){
          signal?.throwIfAborted();this.journal.inputStage('target_sent');dispatched=true;
          await this.native.call('confirm_target',{...this.args(),...this.inputBackend(input),pid:s.process.pid,expected_sha256:input.exe_sha256,actor_id:String(a.actor_id),skill_id:a.skill_id,target_id:String(a.target_id)});
        }else{
          const freshLayout=this.inputLayout(beforeTarget),freshTarget=freshLayout.targets?.[a.target_id];
          if(kind==='move'&&beforeTarget.allies.find(u=>u.id===a.target_id)?.rank!==undefined&&beforeTarget.allies.find(u=>u.id===a.target_id).rank!==a.to_rank)throw Error('TARGET_MOVED_DURING_SELECTION');
          validatePoint(freshTarget);this.journal.inputStage('target_sent');await click(freshTarget);
        }
      }
      const deadline=Date.now()+5000;
      do {
        s=await this.snapshot('memory');const current=s.allies?.find(u=>String(u.id)===String(a.actor_id));
        const battle=s.raw?.['persist.raid.json']?.battle;
        const savedAdvance=Number.isInteger(initialCursor)&&battle&&(battle.round>initialRound||battle.round===initialRound&&battle.before_turn_save===false&&battle.currentturn>=initialCursor);
        const advanced=s.inbattle===false||savedAdvance||s.can_act&&s.turn_sequence!==undefined&&s.turn_sequence!==null&&s.turn_sequence!==initialSequence||Number.isInteger(current?.actions_remaining)&&current.actions_remaining<actor.actions_remaining;
        const returned=this.journal.view().steps.find(step=>step.kind==='action'&&step.actor?.id===String(a.actor_id)&&step.sequence>initialLogSequence&&step.outcome==='returned_to_selection'&&step.requested_action?.skill_id===a.skill_id&&step.origin==='mcp_input_pending_confirmation');
        if(returned&&s.actor_id===String(a.actor_id)&&s.turn_sequence===initialSequence&&this.journal.phase==='bs_turn_select_skill')return {status:'interrupted',dispatched:true,do_not_retry:true,turn_consumed:false,reason:{code:'ACTION_RETURNED_TO_SELECTION',message:'游戏在技能演出后回到同一英雄选技能，未观察到回合结束；可能为游戏内拒绝/取消，具体原因未确认。保留派发保护，禁止重放。'},state:s};
        const continuing=skill.parameters?.is_continue_turn?.[0]?.toLowerCase()==='true';
        if(continuing&&s.can_act&&s.actor_id===String(a.actor_id)&&current?.live_mode&&current.live_mode!==actor.live_mode&&this.journal.phase==='bs_turn_select_skill'){
          this.usage?.record(initialState,String(a.actor_id),a.skill_id);
          this.continuationEpoch??=new Map();const epochKey=s.turn_sequence+':'+s.actor_id;this.continuationEpoch.set(epochKey,(this.continuationEpoch.get(epochKey)??0)+1);
          return {status:'confirmed',action:kind,continues_turn:true,turn_consumed:false,evidence:{mode_before:actor.live_mode,mode_after:current.live_mode,same_actor_ready:true},state:await this.snapshot('memory')};
        }
        const evidenceOk=kind==='move'||input.verify_action_evidence!==true||this.journal.view().steps.some(step=>step.kind==='action'&&step.actor?.id===String(a.actor_id)&&step.skill_id===a.skill_id&&step.sequence>initialLogSequence&&step.origin==='mcp_input_pending_confirmation');
        if(advanced&&evidenceOk&&(kind!=='move'||current?.rank===a.to_rank)){
          this.usage?.record(initialState,String(a.actor_id),a.skill_id);
          return {status:'confirmed',action:kind,turn_consumed:true,state:s};
        }
        await sleep(100,undefined,{signal});
      }while(Date.now()<deadline);
      return {status:'unconfirmed',dispatched:true,do_not_retry:true,reason:{code:partyAuto?'PARTY_AOE_UNCONFIRMED':kind==='move'?'MOVE_UNCONFIRMED':'ACTION_UNCONFIRMED',message:partyAuto?'已提交全队技能及当前英雄目标确认；未观察到行动完成，禁止自动重试':kind==='move'?'未确认移动到目标站位；可能被游戏内部条件拒绝，不能据此猜测具体原因':'未观察到行动完成，禁止自动重试'},state:s};
    }catch(e){const code=e.message.match(/^[A-Z][A-Z_]+/)?.[0]??'ACTION_ERROR';if(dispatched)return {status:'interrupted',dispatched:true,do_not_retry:true,supply_used:supplyUsed,error:e.message,reason:{code,message:e.message}};return {status:'rejected',dispatched:false,do_not_retry:code==='DUPLICATE_ACTION_PERSISTED',reason:{code,message:e.message}};}
    finally{this.journal.intentValue=null;this.busy=false;}
  }
  checkAfterSelection(s,a){if(!s.can_act||s.turn_token!==a.turn_token||String(s.actor_id)!==String(a.actor_id))throw Error('TURN_CHANGED_DURING_SELECTION');}
}
export function loadConfig(file) {
  const c=JSON.parse(fs.readFileSync(file,'utf8'));
  c.game_root=path.resolve(path.dirname(file),c.game_root??'..');
  c.save_dir=path.resolve(path.dirname(file),c.save_dir??'.');
  c.content_roots=(c.content_roots??[]).map(p=>path.resolve(path.dirname(file),p));
  c.dispatch_guard_dir=path.resolve(path.dirname(file),c.dispatch_guard_dir??'state/dispatch');
  c.actor_cache_file=path.resolve(path.dirname(file),c.actor_cache_file??'state/actor-cache.json');
  return c;
}
