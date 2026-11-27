/* DD1 win64 SDL input bridge. One IAT slot, no game code patching.
 * The pipe worker queues work; only the thread calling SDL_PollEvent emits it.
 * No gameplay function may be called from the worker or loader thread. */
#include <windows.h>
#include <stdint.h>
#include <string.h>
#include "target-profile.h"

#define MAGIC 0x44444252u
#define ABI 9u
#define POLL_RVA 0xc72a38u
#define OP_PROBE 1u
#define OP_KEY 2u
#define OP_CLICK 3u
#define OP_DETACH 4u
#define OP_ATTACH 5u
#define OP_SELECT_SKILL 6u
#define OP_CONFIRM_TARGET 7u
#define OP_QUERY_TARGETS 8u
#define OP_QUERY_OWNER 9u
#define OP_QUERY_SKILL_TARGETS 10u
#define S_IDLE 0
#define S_QUEUED 1
#define S_RUNNING 2
#define S_DONE 3
#define OK 0u
#define BAD_REQUEST 1u
#define BUSY 2u
#define NOT_HOOKED 3u
#define WINDOW_MISMATCH 4u
#define TIMED_OUT 5u
#define WRONG_THREAD 6u
#define CANCELLED 7u
#define CONTROL_CHANGED 8u
#define PROFILE_MISMATCH 9u
#define SKILL_NOT_FOUND 10u
#define GAME_REJECTED 11u
#define TARGET_NOT_LEGAL 12u
#define SKILL_CONDITIONS_FAILED 13u
#define SKILL_CHANGED 14u
#define TARGET_REDIRECTED 15u

typedef union { unsigned char bytes[56]; uint64_t align; } Event;
typedef struct { uint32_t magic,abi,op,id,width,height,x,y,key,button,hold_ms,timeout_ms,expected_thread,actor_id,skill_hash,target_id; } Request;
typedef struct { uint32_t magic,abi,id,status,pid,thread,op,polls,events,capabilities,detail,reserved[5]; } Reply;
typedef char request_size_must_be_64[sizeof(Request)==64?1:-1];
typedef char reply_size_must_be_64[sizeof(Reply)==64?1:-1];
typedef char event_size_must_be_56[sizeof(Event)==56?1:-1];
typedef int (__cdecl *PollFn)(Event*);
typedef void* (__cdecl *WindowFn)(uint32_t);
typedef void (__cdecl *SizeFn)(void*,int*,int*);
typedef uint32_t (__cdecl *FlagsFn)(void*);
typedef uint32_t (__cdecl *TicksFn)(void);

static PollFn original_poll;
static WindowFn window_from_id;
static SizeFn window_size;
static FlagsFn window_flags;
static TicksFn sdl_ticks;
static void **poll_slot;
static volatile LONG state=S_IDLE,abort_request=0,main_thread=0,polls=0,hooked=0;
static Request request;
static Reply reply;
static uint32_t stage,window_id,event_count;
static ULONGLONG due;
static int held;
static unsigned char *semantic_root,*semantic_actor,*semantic_skill;
static uint32_t semantic_slot;
static ULONGLONG (WINAPI *ticks64)(void);
#define GetTickCount64() ticks64()
static int __cdecl bridge_poll(Event *event);

static void put32(Event *e,int offset,uint32_t value){memcpy(e->bytes+offset,&value,4);}
static void base_event(Event *e,uint32_t type){
  memset(e,0,sizeof(*e));put32(e,0,type);put32(e,4,sdl_ticks());put32(e,8,window_id);
}
static void motion(Event *e,uint32_t x,uint32_t y){base_event(e,0x400);put32(e,20,x);put32(e,24,y);}
static void button(Event *e,int down){
  base_event(e,down?0x401:0x402);e->bytes[16]=(unsigned char)request.button;
  e->bytes[17]=(unsigned char)down;e->bytes[18]=1;put32(e,20,request.x);put32(e,24,request.y);
}
static void key(Event *e,int down){
  base_event(e,down?0x300:0x301);e->bytes[12]=(unsigned char)down;
  put32(e,16,30+request.key-1);put32(e,20,'1'+request.key-1);
}
static void finish(uint32_t status){
  reply.status=status;reply.events=event_count;reply.thread=(uint32_t)main_thread;
  reply.polls=(uint32_t)polls;reply.capabilities=hooked?15:0;
  InterlockedExchange(&state,S_DONE);
}
static int find_window(void){
  uint32_t id,found=0;int w,h;
  /* DD uses one SDL window. Refuse ambiguous matches instead of guessing. */
  for(id=1;id<=64;id++){
    void *window=window_from_id(id);if(!window)continue;
    window_size(window,&w,&h);
    if((window_flags(window)&4u)&&w==(int)request.width&&h==(int)request.height){if(found)return 0;found=id;}
  }
  window_id=found;return found!=0;
}
static int readable(void *address,size_t length){
  MEMORY_BASIC_INFORMATION m;uintptr_t a=(uintptr_t)address,end;
  if(a<0x10000||!VirtualQuery(address,&m,sizeof(m))||m.State!=MEM_COMMIT||(m.Protect&(PAGE_GUARD|PAGE_NOACCESS)))return 0;
  end=(uintptr_t)m.BaseAddress+m.RegionSize;return a<=end&&length<=end-a;
}
static uint32_t id_hash(unsigned char *skill){
  uint32_t h=0;int i;
  if(!readable(skill,0x50))return 0;
  for(i=0;i<64&&skill[8+i];i++)h=h*53+skill[8+i];
  return i==64||h!=*(uint32_t*)(skill+0x4c)?0:h;
}
static int semantic_owner(void){
  unsigned char *base=(unsigned char*)GetModuleHandleW(NULL),*root,*actor;
  if(!readable(base+0x118e2c8,8))return 0;
  root=*(unsigned char**)(base+0x118e2c8);
  if(!readable(root,0x4fbc))return 0;
  actor=*(unsigned char**)(root+0x438);
  if(!readable(actor-8,0x1450)||*(void**)actor!=base+0xe8a288)return 0;
  if(*(uint32_t*)(actor-8)!=request.actor_id||*(uint32_t*)(actor+0x137c)!=request.actor_id||actor!=*(unsigned char**)(root+0x4968))return 0;
  if(*(uint32_t*)(root+0x4b20)!=29&&*(uint32_t*)(root+0x4b20)!=30)return 0;
  /* The legacy byte can be zero at a valid player target-selection stage.
     Resolve the actual game owner, never write or force the byte. */
  if(root!=*(unsigned char**)(base+0x118e2c8)||actor!=*(unsigned char**)(root+0x438)||actor!=*(unsigned char**)(root+0x4968))return 0;
  semantic_root=root;semantic_actor=actor;return 1;
}
static int target_profile(void);
static void semantic_step(void){
  typedef void (__cdecl *SelectFn)(void*,uint32_t,unsigned char);
  typedef unsigned char (__cdecl *IgnoreLaunchFn)(void*);
  typedef void* (__cdecl *ConditionsFn)(void*,void*,void*,void*);
  union { uint64_t alignment; unsigned char bytes[32]; } conditions;
  typedef uint32_t (__cdecl *CountFn)(void*);
  typedef void* (__cdecl *SkillFn)(void*,uint32_t);
  static const unsigned char count_signature[16]={0x40,0x53,0x48,0x83,0xec,0x40,0x48,0x8b,0x05,0x03,0x2f,0xac,0x00,0x48,0x33,0xc4};
  static const unsigned char skill_signature[16]={0x48,0x89,0x5c,0x24,0x10,0x57,0x48,0x83,0xec,0x40,0x48,0x8b,0x05,0xff,0x2d,0xac};
  unsigned char *base=(unsigned char*)GetModuleHandleW(NULL),*candidate;uint32_t count,i,matches=0;
  if(abort_request){finish(CANCELLED);return;}
  if(!semantic_owner()){finish(CONTROL_CHANGED);return;}
  if(stage==0){
    if(memcmp(base+0x5d3fb0,count_signature,16)||memcmp(base+0x5d40b0,skill_signature,16)){finish(PROFILE_MISMATCH);return;}
    if(*(int32_t*)(semantic_root+0x4fb8)!=-1){finish(BUSY);return;}
    count=((CountFn)(base+0x5d3fb0))(semantic_actor);
    if(count<1||count>8){finish(PROFILE_MISMATCH);return;}
    for(i=0;i<count;i++){
      candidate=((SkillFn)(base+0x5d40b0))(semantic_actor,i);
      if(id_hash(candidate)==request.skill_hash){semantic_slot=i;semantic_skill=candidate;matches++;}
    }
    if(matches!=1){finish(SKILL_NOT_FOUND);return;}
    if(!target_profile()){finish(PROFILE_MISMATCH);return;}
    if(!((IgnoreLaunchFn)(base+0x47ca20))(semantic_actor)&&!(*(uint32_t*)(semantic_skill+0x3a4)&*(uint32_t*)(semantic_actor+0x1088))){reply.detail=16;finish(SKILL_CONDITIONS_FAILED);return;}
    memset(&conditions,0,sizeof(conditions));
    ((ConditionsFn)(base+0x5b23d0))(semantic_root+0x4898,&conditions,semantic_actor,semantic_skill);
    if(conditions.bytes[0]||conditions.bytes[8]!=1||conditions.bytes[16]!=1||conditions.bytes[24]!=1){
      reply.detail=(conditions.bytes[0]?1u:0u)|(conditions.bytes[8]!=1?2u:0u)|(conditions.bytes[16]!=1?4u:0u)|(conditions.bytes[24]!=1?8u:0u);
      finish(SKILL_CONDITIONS_FAILED);return;
    }
    reply.reserved[0]=semantic_slot;reply.reserved[1]=request.skill_hash;
    /* Invoke the game's selection method after the same launch/usage checks
       as its UI. Never write the UI's pending command slot. */
    ((SelectFn)(base+0x5cdf70))(semantic_actor,semantic_slot,1);stage=1;return;
  }
  if(*(unsigned char**)(semantic_actor+0x8e0)!=semantic_skill||id_hash(semantic_skill)!=request.skill_hash){finish(SKILL_CHANGED);return;}
  if(*(uint32_t*)(semantic_root+0x4b20)==30)finish(OK);
}
typedef struct { unsigned char **begin,**end,**capacity; } GameVector;
typedef struct { void *battle,*root,*actor,*skill; GameVector targets; uint32_t kind,padding; } TargetPreview;
typedef struct { void *vtable,*root; } TargetConfirm;
typedef char preview_size_must_be_64[sizeof(TargetPreview)==64?1:-1];
static int vector_count(GameVector *v,uint32_t *count){
  uintptr_t a=(uintptr_t)v->begin,b=(uintptr_t)v->end,c=(uintptr_t)v->capacity;
  if(!a){*count=0;return !b&&!c;}
  if(b<a||c<b||(b-a)%8||(c-a)%8||(b-a)/8>16||!readable(v->begin,(size_t)(b-a)))return 0;
  *count=(uint32_t)((b-a)/8);return 1;
}
static int unit_guid(unsigned char *unit,uint32_t *guid){
  unsigned char *base=(unsigned char*)GetModuleHandleW(NULL);
  if(!readable(unit,0x1324))return 0;
  if(*(void**)unit==base+0xe8a288){if(!readable(unit,0x1380))return 0;*guid=*(uint32_t*)(unit+0x137c);return 1;}
  if(*(void**)unit==base+0xea9480){*guid=*(uint32_t*)(unit+0x1320);return 1;}
  return 0;
}
static int target_profile(void){
  unsigned char *base=(unsigned char*)GetModuleHandleW(NULL);uint32_t i;
  for(i=0;i<sizeof(target_signatures)/sizeof(target_signatures[0]);i++)if(memcmp(base+target_signatures[i].rva,target_signatures[i].bytes,16))return 0;
  return 1;
}
static void target_step(void){
  typedef GameVector* (__cdecl *CandidatesFn)(void*,GameVector*,void*,void*);
  typedef void* (__cdecl *ConditionsFn)(void*,void*,void*,void*);
  typedef void (__cdecl *DestroyFn)(GameVector*);
  typedef void (__cdecl *BuildFn)(void*,void*,void*,void*);
  typedef void (__cdecl *AssignFn)(GameVector*,void*,size_t);
  typedef void (__cdecl *CallbackFn)(void*);
  typedef void* (__cdecl *IdentityFn)(void*);
  unsigned char *base=(unsigned char*)GetModuleHandleW(NULL),*skill,*target=NULL;
  GameVector candidates={0},*effects;TargetPreview preview;TargetConfirm confirm;
  union { uint64_t alignment; unsigned char bytes[32]; } conditions;
  uint32_t n=0,m=0,i,id,matches=0,kind,status=OK;int contains=0;
  if(abort_request){finish(CANCELLED);return;}
  if(!semantic_owner()||(request.op!=OP_QUERY_SKILL_TARGETS&&*(uint32_t*)(semantic_root+0x4b20)!=30)){finish(CONTROL_CHANGED);return;}
  skill=*(unsigned char**)(semantic_actor+0x8e0);
  if(!target_profile()){finish(PROFILE_MISMATCH);return;}
  if(request.op==OP_QUERY_SKILL_TARGETS){
    typedef uint32_t (__cdecl *CountFn)(void*);typedef void* (__cdecl *SkillFn)(void*,uint32_t);
    uint32_t count=((CountFn)(base+0x5d3fb0))(semantic_actor),found=0;
    if(count<1||count>8){finish(PROFILE_MISMATCH);return;}
    for(i=0;i<count;i++){
      unsigned char *candidate=((SkillFn)(base+0x5d40b0))(semantic_actor,i);
      if(id_hash(candidate)==request.skill_hash){skill=candidate;found++;}
    }
    if(found!=1){finish(SKILL_NOT_FOUND);return;}
  }
  if(!readable(skill,0x510)||id_hash(skill)!=request.skill_hash){finish(SKILL_CHANGED);return;}
  memset(&conditions,0,sizeof(conditions));
  ((ConditionsFn)(base+0x5b23d0))(semantic_root+0x4898,&conditions,semantic_actor,skill);
  if(conditions.bytes[0]||conditions.bytes[8]!=1||conditions.bytes[16]!=1||conditions.bytes[24]!=1){
    reply.detail=(conditions.bytes[0]?1u:0u)|(conditions.bytes[8]!=1?2u:0u)|(conditions.bytes[16]!=1?4u:0u)|(conditions.bytes[24]!=1?8u:0u);
    finish(SKILL_CONDITIONS_FAILED);return;
  }
  /* The same candidate calculator used by normal skill targeting: launch,
     target side/rank, stealth, self restrictions and current game rules. */
  ((CandidatesFn)(base+0x5aa8c0))(semantic_root+0x4898,&candidates,semantic_actor,skill);
  if(!vector_count(&candidates,&n)){status=PROFILE_MISMATCH;goto cleanup;}
  for(i=0;i<n;i++){
    if(!unit_guid(candidates.begin[i],&id)){status=PROFILE_MISMATCH;goto cleanup;}
    if(id==request.target_id){target=candidates.begin[i];matches++;}
    if(i<4)reply.reserved[i+1]=id;
  }
  reply.reserved[0]=n;
  if(request.op==OP_QUERY_TARGETS||request.op==OP_QUERY_SKILL_TARGETS){
    if(request.target_id&&matches!=1)status=TARGET_NOT_LEGAL;
    goto cleanup;
  }
  if(matches!=1){status=TARGET_NOT_LEGAL;goto cleanup;}
  if(!semantic_owner()||*(uint32_t*)(semantic_root+0x4b20)!=30||*(unsigned char**)(semantic_actor+0x8e0)!=skill){status=CONTROL_CHANGED;goto cleanup;}
  effects=(GameVector*)(semantic_actor+0x8f0);
  if(skill[0x3ac])((AssignFn)(base+0x477120))(effects,candidates.begin,n);
  else ((BuildFn)(base+(skill[0x90]?0x5ab6d0:0x5abae0)))(semantic_root+0x4898,skill,semantic_actor,target);
  if(!vector_count(effects,&m)||!m){status=GAME_REJECTED;goto cleanup;}
  for(i=0;i<m;i++){
    if(!unit_guid(effects->begin[i],&id)){status=PROFILE_MISMATCH;goto cleanup;}
    if(effects->begin[i]==target)contains=1;
    if(i<4)reply.reserved[i+1]=id;
  }
  reply.reserved[0]=m;
  if(!contains){status=TARGET_REDIRECTED;goto cleanup;}
  /* Match the UI's friendly/enemy/group classification, including charm. */
  i=(*(uint32_t*)(effects->begin[0]+0x1098)&&*(uint32_t*)(effects->begin[0]+0x109c))?1:3;
  kind=((IdentityFn)(*(void***)(effects->begin[0]))[i])(effects->begin[0])?1:(skill[0x3ac]?3:2);
  if(abort_request||!semantic_owner()||*(uint32_t*)(semantic_root+0x4b20)!=30){status=CONTROL_CHANGED;goto cleanup;}
  memset(&preview,0,sizeof(preview));preview.battle=semantic_root+0x4898;preview.root=semantic_root;preview.actor=semantic_actor;preview.skill=skill;preview.targets=*effects;preview.kind=kind;
  ((CallbackFn)(base+0x76c730))(&preview);
  /* Invoke the actual UI confirmation callback; no input events, arbitrary
     state write, fabricated HP changes, or shortcut around target validation. */
  confirm.vtable=base+0xed2d98;confirm.root=semantic_root;
  ((CallbackFn)(base+0x77f1a0))(&confirm);
  reply.detail=*(uint32_t*)(semantic_root+0x4b20);
  if(reply.detail!=31)status=GAME_REJECTED;
cleanup:
  if(status==OK&&(request.op==OP_QUERY_TARGETS||request.op==OP_QUERY_SKILL_TARGETS))reply.detail=*(uint32_t*)(semantic_root+0x4b20);
  ((DestroyFn)(base+0x233de0))(&candidates);
  finish(status);
}
static int __cdecl bridge_poll(Event *event){
  DWORD tid=GetCurrentThreadId();LONG owner=InterlockedCompareExchange(&main_thread,(LONG)tid,0);
  int result=original_poll(event);
  InterlockedIncrement(&polls);
  if(owner&&owner!=(LONG)tid)return result;
  /* Preserve real events and the original event pump. NULL means peek/pump. */
  if(result||!event)return result;
  if(InterlockedCompareExchange(&state,S_RUNNING,S_QUEUED)==S_QUEUED){
    stage=0;held=0;event_count=0;due=0;
    if(tid!=request.expected_thread){finish(WRONG_THREAD);return 0;}
    if(!find_window()){finish(WINDOW_MISMATCH);return 0;}
    if(request.op==OP_PROBE){finish(OK);return 0;}
  }
  if(state!=S_RUNNING)return 0;
  if(request.op==OP_QUERY_OWNER){
    if(abort_request){finish(CANCELLED);return 0;}
    if(!semantic_owner()){finish(CONTROL_CHANGED);return 0;}
    reply.reserved[0]=request.actor_id;reply.reserved[1]=semantic_actor[0x95];reply.detail=*(uint32_t*)(semantic_root+0x4b20);finish(OK);return 0;
  }
  if(request.op==OP_SELECT_SKILL){semantic_step();return 0;}
  if(request.op==OP_CONFIRM_TARGET||request.op==OP_QUERY_TARGETS||request.op==OP_QUERY_SKILL_TARGETS){target_step();return 0;}
  if(abort_request){
    if(held){if(request.op==OP_KEY)key(event,0);else button(event,0);held=0;event_count++;stage=100;due=GetTickCount64()+35;return 1;}
    if(stage==100&&GetTickCount64()<due)return 0;
    finish(CANCELLED);return 0;
  }
  if(GetTickCount64()<due)return 0;
  if(request.op==OP_KEY){
    if(stage==0){key(event,1);held=1;stage=1;due=GetTickCount64()+request.hold_ms;}
    else if(stage==1){key(event,0);held=0;stage=2;due=GetTickCount64()+35;}
    else {finish(OK);return 0;}
  }else{
    if(stage==0){motion(event,request.x,request.y);stage=1;}
    else if(stage==1){button(event,1);held=1;stage=2;due=GetTickCount64()+request.hold_ms;}
    else if(stage==2){button(event,0);held=0;stage=3;due=GetTickCount64()+35;}
    else if(stage==3){motion(event,(request.width-1)/2,(request.height-1)/2);stage=4;due=GetTickCount64()+35;}
    else {finish(OK);return 0;}
  }
  event_count++;return 1;
}
static int swap_hook(void *expected,void *replacement){
  DWORD protection,unused;void *old;
  if(!VirtualProtect(poll_slot,sizeof(void*),PAGE_READWRITE,&protection))return 0;
  old=InterlockedCompareExchangePointer(poll_slot,replacement,expected);
  VirtualProtect(poll_slot,sizeof(void*),protection,&unused);
  return old==expected;
}
static int install(void){
  HMODULE exe=GetModuleHandleW(NULL),sdl=GetModuleHandleW(L"SDL2.dll");
  IMAGE_DOS_HEADER *dos=(IMAGE_DOS_HEADER*)exe;IMAGE_NT_HEADERS64 *nt;
  if(!exe||!sdl||dos->e_magic!=IMAGE_DOS_SIGNATURE)return 0;
  nt=(IMAGE_NT_HEADERS64*)((char*)exe+dos->e_lfanew);
  if(nt->Signature!=IMAGE_NT_SIGNATURE||nt->FileHeader.Machine!=IMAGE_FILE_MACHINE_AMD64||nt->OptionalHeader.SizeOfImage<POLL_RVA+8)return 0;
  original_poll=(PollFn)GetProcAddress(sdl,"SDL_PollEvent");
  window_from_id=(WindowFn)GetProcAddress(sdl,"SDL_GetWindowFromID");
  window_size=(SizeFn)GetProcAddress(sdl,"SDL_GetWindowSize");
  window_flags=(FlagsFn)GetProcAddress(sdl,"SDL_GetWindowFlags");
  sdl_ticks=(TicksFn)GetProcAddress(sdl,"SDL_GetTicks");
  if(!original_poll||!window_from_id||!window_size||!window_flags||!sdl_ticks)return 0;
  poll_slot=(void**)((char*)exe+POLL_RVA);
  if(hooked)return *poll_slot==(void*)bridge_poll;
  if(!swap_hook((void*)original_poll,(void*)bridge_poll))return 0;
  InterlockedExchange(&hooked,1);return 1;
}
static int read_all(HANDLE pipe,void *data,DWORD length){
  DWORD got;char *p=(char*)data;
  while(length){if(!ReadFile(pipe,p,length,&got,NULL)||!got)return 0;p+=got;length-=got;}return 1;
}
static int write_all(HANDLE pipe,void *data,DWORD length){
  DWORD sent;char *p=(char*)data;
  while(length){if(!WriteFile(pipe,p,length,&sent,NULL)||!sent)return 0;p+=sent;length-=sent;}return 1;
}
static int valid(Request *q){
  if(q->magic!=MAGIC||q->abi!=ABI||!q->id||q->op<1||q->op>10)return 0;
  if(q->op<OP_SELECT_SKILL&&(q->actor_id||q->skill_hash||q->target_id))return 0;
  if(q->op==OP_SELECT_SKILL&&q->target_id)return 0;
  if(q->op==OP_DETACH||q->op==OP_ATTACH)return 1;
  if(!q->expected_thread||q->width<320||q->width>16384||q->height<200||q->height>16384||q->timeout_ms<200||q->timeout_ms>5000)return 0;
  if(q->op==OP_PROBE)return 1;
  if(q->op==OP_QUERY_OWNER)return q->actor_id&&!q->skill_hash&&!q->target_id;
  if(q->op>=OP_SELECT_SKILL)return q->actor_id&&q->skill_hash;
  if(q->hold_ms<35||q->hold_ms>500)return 0;
  return q->op==OP_KEY?q->key>=1&&q->key<=5:q->x<q->width&&q->y<q->height&&(q->button==1||q->button==3);
}
static Reply handle(Request *q){
  Reply r;ULONGLONG deadline;memset(&r,0,sizeof(r));
  r.magic=MAGIC;r.abi=ABI;r.id=q->id;r.pid=GetCurrentProcessId();r.op=q->op;r.thread=(uint32_t)main_thread;r.polls=(uint32_t)polls;r.capabilities=hooked?15:0;
  if(!valid(q)){r.status=BAD_REQUEST;return r;}
  if(state==S_DONE)InterlockedExchange(&state,S_IDLE);
  if(state!=S_IDLE){r.status=BUSY;return r;}
  if(q->op==OP_DETACH){
    if(hooked&&!swap_hook((void*)bridge_poll,(void*)original_poll)){r.status=NOT_HOOKED;return r;}
    InterlockedExchange(&hooked,0);r.capabilities=0;return r;
  }
  if(q->op==OP_ATTACH){r.status=install()?OK:NOT_HOOKED;r.capabilities=hooked?15:0;return r;}
  if(!hooked){r.status=NOT_HOOKED;return r;}
  request=*q;reply=r;InterlockedExchange(&abort_request,0);InterlockedExchange(&state,S_QUEUED);
  deadline=GetTickCount64()+q->timeout_ms;
  while(state!=S_DONE&&GetTickCount64()<deadline)Sleep(2);
  if(state==S_DONE){r=reply;InterlockedExchange(&state,S_IDLE);return r;}
  /* A queued command can be cancelled atomically without any input. A running
     command must keep its mailbox until the game thread releases held input. */
  if(InterlockedCompareExchange(&state,S_IDLE,S_QUEUED)==S_QUEUED){r.status=TIMED_OUT;return r;}
  InterlockedExchange(&abort_request,1);deadline=GetTickCount64()+750;
  while(state!=S_DONE&&GetTickCount64()<deadline)Sleep(2);
  if(state==S_DONE){r=reply;InterlockedExchange(&state,S_IDLE);return r;}
  r.status=TIMED_OUT;r.detail=1;return r;
}
static DWORD WINAPI worker(void *unused){
  wchar_t name[100];HANDLE pipe;Request q;Reply r;int connected;
  ticks64=(void*)GetProcAddress(GetModuleHandleW(L"kernel32.dll"),"GetTickCount64");if(!ticks64)return 1;
  wsprintfW(name,L"\\\\.\\pipe\\DDMCP.Bridge.v9.%lu",GetCurrentProcessId());
  install();
  for(;;){
    pipe=CreateNamedPipeW(name,PIPE_ACCESS_DUPLEX,PIPE_TYPE_BYTE|PIPE_READMODE_BYTE|PIPE_WAIT|0x8,1,4096,4096,0,NULL);
    if(pipe==INVALID_HANDLE_VALUE)return 1;
    connected=ConnectNamedPipe(pipe,NULL)?1:GetLastError()==ERROR_PIPE_CONNECTED;
    if(connected)while(read_all(pipe,&q,sizeof(q))){r=handle(&q);if(!write_all(pipe,&r,sizeof(r)))break;}
    DisconnectNamedPipe(pipe);CloseHandle(pipe);
  }
}
BOOL WINAPI DllMain(HINSTANCE module,DWORD reason,void *reserved){
  if(reason==DLL_PROCESS_ATTACH){HANDLE thread;DisableThreadLibraryCalls(module);thread=CreateThread(NULL,0,worker,NULL,0,NULL);if(!thread)return FALSE;CloseHandle(thread);}
  return TRUE;
}
