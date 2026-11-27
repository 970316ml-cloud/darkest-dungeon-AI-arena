using System.Buffers.Binary;
using System.IO.Pipes;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

partial class Native {
 const string BridgeExeHash="f9d914ca1d7d9ad3ff4f151a46e4853e532ce1f5f109f700b0c1381a3f7e0d12";
 [DllImport("kernel32",SetLastError=true)] static extern IntPtr VirtualAllocEx(IntPtr process,IntPtr address,nuint size,uint allocation,uint protect);
 [DllImport("kernel32",SetLastError=true)] static extern bool VirtualFreeEx(IntPtr process,IntPtr address,nuint size,uint type);
 [DllImport("kernel32",SetLastError=true)] static extern bool WriteProcessMemory(IntPtr process,IntPtr address,byte[] data,nuint size,out nuint written);
 [DllImport("kernel32",SetLastError=true)] static extern IntPtr CreateRemoteThread(IntPtr process,IntPtr attributes,nuint stack,IntPtr start,IntPtr parameter,uint flags,out uint tid);
 [DllImport("kernel32",SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);
 [DllImport("kernel32",CharSet=CharSet.Unicode)] static extern IntPtr GetModuleHandleW(string name);
 [DllImport("kernel32",CharSet=CharSet.Ansi,ExactSpelling=true)] static extern IntPtr GetProcAddress(IntPtr module,string name);
 [DllImport("kernel32",SetLastError=true)] static extern bool GetNamedPipeServerProcessId(Microsoft.Win32.SafeHandles.SafePipeHandle pipe,out uint pid);
 const uint BridgeAbi=9;
 const string BridgeFileName="DDMCPBridge-v9.dll";
 static string BridgePath=>Path.GetFullPath(Path.Combine(AppContext.BaseDirectory,"..","bridge-bin",BridgeFileName));
 static string BridgeSha=>Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(BridgePath))).ToLowerInvariant();
 static ProcessModule? BridgeModule(Process p){p.Refresh();return p.Modules.Cast<ProcessModule>().FirstOrDefault(m=>m.ModuleName.Equals(BridgeFileName,StringComparison.OrdinalIgnoreCase));}
 static void CheckBridgeVersion(JsonObject info){if(IntPtr.Size!=8||info["sha256"]?.ToString()!=BridgeExeHash)throw new Exception("BRIDGE_EXE_UNSUPPORTED: exact measured win64 executable required");}
 static void LoadBridge(Process p){
   var file=BridgePath;
   if(!File.Exists(file))throw new Exception("BRIDGE_DLL_MISSING: build native/bridge first");
   var manifest=JsonNode.Parse(File.ReadAllText(Path.Combine(Path.GetDirectoryName(file)!,"manifest.json")))!;
   string actual=Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file))).ToLowerInvariant();
   if(manifest["exe_sha256"]?.ToString()!=BridgeExeHash||manifest["dll_sha256"]?.ToString()!=actual||manifest["abi"]?.GetValue<uint>()!=BridgeAbi)throw new Exception("BRIDGE_MANIFEST_MISMATCH");
   var loaded=BridgeModule(p);
   if(loaded!=null){if(!Path.GetFullPath(loaded.FileName).Equals(file,StringComparison.OrdinalIgnoreCase))throw new Exception("BRIDGE_PATH_CONFLICT");return;}
   // Resolve forwarded LoadLibraryW against its actual owning system module;
   // never assume local and remote kernel32 addresses are identical.
   IntPtr load=GetProcAddress(GetModuleHandleW("kernel32.dll"),"LoadLibraryW");
   using var self=Process.GetCurrentProcess();
   var owner=self.Modules.Cast<ProcessModule>().Single(m=>load.ToInt64()>=m.BaseAddress.ToInt64()&&load.ToInt64()<m.BaseAddress.ToInt64()+m.ModuleMemorySize);
   var remoteOwner=p.Modules.Cast<ProcessModule>().Single(m=>m.ModuleName.Equals(owner.ModuleName,StringComparison.OrdinalIgnoreCase));
   var remoteLoad=new IntPtr(remoteOwner.BaseAddress.ToInt64()+load.ToInt64()-owner.BaseAddress.ToInt64());
   string pendingFile=Path.Combine(Path.GetDirectoryName(file)!,$"load-pending-{p.Id}-{p.StartTime.ToUniversalTime().Ticks}.json");
   try{using var claim=new FileStream(pendingFile,FileMode.CreateNew,FileAccess.Write,FileShare.None);byte[] marker=Encoding.UTF8.GetBytes($"{{\"pid\":{p.Id},\"claimed_at\":\"{DateTime.UtcNow:O}\"}}");claim.Write(marker);}
   catch(IOException){throw new Exception("BRIDGE_LOAD_ALREADY_PENDING: do not create another loader thread");}
   byte[] path=Encoding.Unicode.GetBytes(file+"\0");IntPtr handle=IntPtr.Zero,buffer=IntPtr.Zero,thread=IntPtr.Zero;bool pending=false;
   try{
     handle=OpenProcess(0x43a,false,p.Id);
     if(handle==IntPtr.Zero)throw new Exception("BRIDGE_OPEN_PROCESS_FAILED: "+Marshal.GetLastWin32Error());
     buffer=VirtualAllocEx(handle,IntPtr.Zero,(nuint)path.Length,0x3000,4);
     if(buffer==IntPtr.Zero||!WriteProcessMemory(handle,buffer,path,(nuint)path.Length,out var written)||written!=(nuint)path.Length)throw new Exception("BRIDGE_PATH_WRITE_FAILED");
     thread=CreateRemoteThread(handle,IntPtr.Zero,0,remoteLoad,buffer,0,out _);
     if(thread==IntPtr.Zero)throw new Exception("BRIDGE_LOAD_THREAD_FAILED");pending=true;
     if(WaitForSingleObject(thread,5000)!=0)throw new Exception("BRIDGE_LOAD_UNCONFIRMED: loader still pending; do not repeat injection");
     pending=false;
     if(BridgeModule(p)==null)throw new Exception("BRIDGE_LOAD_FAILED: DLL not present after loader returned");
   }finally{
     // A timed-out loader may still be reading its path. Retain that small
     // allocation rather than freeing memory used by a running remote thread.
     if(buffer!=IntPtr.Zero&&!pending)VirtualFreeEx(handle,buffer,0,0x8000);
     if(thread!=IntPtr.Zero)CloseHandle(thread);if(handle!=IntPtr.Zero)CloseHandle(handle);
     if(!pending)File.Delete(pendingFile);
   }
 }
 static async Task<uint[]> BridgeExchangeAsync(Process p,uint op,uint width,uint height,uint x=0,uint y=0,uint key=0,uint button=0,uint hold=0,uint actorId=0,uint skillHash=0,uint targetId=0){
   uint id=(uint)RandomNumberGenerator.GetInt32(1,int.MaxValue);
   uint expectedThread=GetWindowThreadProcessId(VerifiedWindowHandle(p,Info(p)),out _);
   uint[] fields={0x44444252,BridgeAbi,op,id,width,height,x,y,key,button,hold,3000,expectedThread,actorId,skillHash,targetId};
   byte[] request=new byte[64],response=new byte[64];
   for(int i=0;i<16;i++)BinaryPrimitives.WriteUInt32LittleEndian(request.AsSpan(i*4,4),fields[i]);
   using var pipe=new NamedPipeClientStream(".",$"DDMCP.Bridge.v{BridgeAbi}.{p.Id}",PipeDirection.InOut,PipeOptions.Asynchronous);
   using var timeout=new CancellationTokenSource(6000);
   try{
     await pipe.ConnectAsync(1500,timeout.Token);
     if(!GetNamedPipeServerProcessId(pipe.SafePipeHandle,out uint server)||server!=(uint)p.Id)throw new Exception("BRIDGE_PIPE_OWNER_MISMATCH");
     await pipe.WriteAsync(request,timeout.Token);
     await pipe.ReadExactlyAsync(response,timeout.Token);
   }catch(Exception e) when(e is TimeoutException||e is OperationCanceledException||e is IOException){throw new Exception("BRIDGE_TRANSPORT_UNCONFIRMED: "+e.Message+"; no input fallback or replay permitted");}
   var result=Enumerable.Range(0,16).Select(i=>BinaryPrimitives.ReadUInt32LittleEndian(response.AsSpan(i*4,4))).ToArray();
   if(result[0]!=fields[0]||result[1]!=BridgeAbi||result[2]!=id||result[4]!=(uint)p.Id||result[6]!=op)throw new Exception("BRIDGE_REPLY_MISMATCH");
   return result;
 }
 static uint[] BridgeExchange(Process p,uint op,JsonObject info,uint x=0,uint y=0,uint key=0,uint button=0,uint hold=0,uint actorId=0,uint skillHash=0,uint targetId=0)=>BridgeExchangeAsync(p,op,(uint)Num(info["window"]?["width"]),(uint)Num(info["window"]?["height"]),x,y,key,button,hold,actorId,skillHash,targetId).GetAwaiter().GetResult();
 static string BridgeError(uint code)=>code switch{1=>"BAD_REQUEST",2=>"BUSY",3=>"NOT_HOOKED",4=>"WINDOW_MISMATCH",5=>"TIMED_OUT",6=>"WRONG_THREAD",7=>"CANCELLED",8=>"CONTROL_CHANGED",9=>"PROFILE_MISMATCH",10=>"SKILL_NOT_FOUND",11=>"GAME_REJECTED",12=>"TARGET_NOT_LEGAL",13=>"SKILL_CONDITIONS_FAILED",14=>"SKILL_CHANGED",15=>"TARGET_REDIRECTED",_=>"UNKNOWN"};
 static object BridgeCommand(string command,Process p,JsonObject info){
   CheckBridgeVersion(info);
   VerifiedWindowHandle(p,info);
   if(command=="bridge_attach")LoadBridge(p);
   var module=BridgeModule(p);
   if(module==null)return new {installed=false,ready=false,backend="sdl_iat_bridge",reason="BRIDGE_NOT_ATTACHED",semantic_actions=false};
   if(!Path.GetFullPath(module.FileName).Equals(BridgePath,StringComparison.OrdinalIgnoreCase))throw new Exception("BRIDGE_PATH_CONFLICT");
   uint op=command switch{"bridge_attach"=>5u,"bridge_probe"=>1u,"bridge_detach"=>4u,_=>throw new Exception("Unknown bridge command")};
   uint[] result=BridgeExchange(p,op,info);
   if(command=="bridge_probe"&&result[3]==3)return new {installed=true,ready=false,hook_active=false,backend="sdl_iat_bridge",reason="BRIDGE_NOT_HOOKED",semantic_actions=false,semantic_skill_selection=false,pid=p.Id,dll_path=module.FileName,dll_sha256=BridgeSha,abi=BridgeAbi};
   if(result[3]!=0)throw new Exception("BRIDGE_"+BridgeError(result[3]));
   if(command=="bridge_attach")result=BridgeExchange(p,1,info);
   if(result[3]!=0)throw new Exception("BRIDGE_"+BridgeError(result[3]));
   uint windowThread=GetWindowThreadProcessId(VerifiedWindowHandle(p,info),out _);
   bool threadMatches=result[5]!=0&&result[5]==windowThread;
   return new {installed=true,ready=command!="bridge_detach"&&threadMatches&&(result[9]&1)!=0,backend="sdl_iat_bridge",hook_active=(result[9]&1)!=0,pid=p.Id,main_thread_id=result[5],window_thread_id=windowThread,main_thread_verified=threadMatches,poll_calls=result[7],events_emitted=result[8],semantic_owner_confirmation=(result[9]&8)!=0,semantic_actions=(result[9]&6)==6,semantic_skill_selection=(result[9]&2)!=0,semantic_target_confirmation=(result[9]&4)!=0,dll_path=module.FileName,dll_sha256=BridgeSha,abi=BridgeAbi};
 }
 static object BridgeInput(Process p,JsonObject info,JsonObject q,string command){
   CheckBridgeVersion(info);
   if(q["bridge_verified"]?.GetValue<bool>()!=true)throw new Exception("BRIDGE_INPUT_NOT_VERIFIED: keep SendInput until this build is calibrated");
   if(Num(q["expected_bridge_abi"])!=BridgeAbi||q["expected_bridge_sha256"]?.ToString()!=BridgeSha)throw new Exception("BRIDGE_CALIBRATION_MISMATCH: current DLL was not the calibrated build");
   uint[] result;
   if(command=="query_owner"){
     if(q["semantic_verified"]?.GetValue<bool>()!=true)throw new Exception("BRIDGE_SEMANTIC_NOT_VERIFIED");
     if(!uint.TryParse(q["actor_id"]?.ToString(),out uint owner)||owner==0)throw new Exception("INVALID_ACTOR_ID");
     result=BridgeExchange(p,9,info,actorId:owner);
   }else if(command is "select_skill" or "confirm_target" or "query_targets" or "query_skill_targets"){
     if(command=="select_skill"&&q["semantic_verified"]?.GetValue<bool>()!=true)throw new Exception("BRIDGE_SEMANTIC_NOT_VERIFIED");
     if(command!="select_skill"&&q["target_verified"]?.GetValue<bool>()!=true)throw new Exception("BRIDGE_TARGET_NOT_VERIFIED");
     string id=q["skill_id"]?.ToString()??"";
     if(!uint.TryParse(q["actor_id"]?.ToString(),out uint actor)||actor==0||!System.Text.RegularExpressions.Regex.IsMatch(id,"^[A-Za-z0-9_-]{1,63}$"))throw new Exception("INVALID_SKILL_SELECTION");
     uint hash=0;foreach(byte c in Encoding.UTF8.GetBytes(id))hash=unchecked(hash*53+c);
     uint target=0;
     if(command!="select_skill"&&!uint.TryParse(q["target_id"]?.ToString()??((command=="query_targets"||command=="query_skill_targets")?"0":""),out target))throw new Exception("INVALID_TARGET_ID");
     result=BridgeExchange(p,command=="select_skill"?6u:command=="confirm_target"?7u:command=="query_skill_targets"?10u:8u,info,actorId:actor,skillHash:hash,targetId:target);
   }else if(command=="key"){
     string k=q["key"]?.ToString()??"";if(k.Length!=1||k[0]<'1'||k[0]>'5')throw new Exception("INVALID_ACTION_KEY");
     result=BridgeExchange(p,2,info,key:(uint)(k[0]-'0'),hold:60);
   }else{
     double x=q["x"]!.GetValue<double>(),y=q["y"]!.GetValue<double>();
     if(!double.IsFinite(x)||!double.IsFinite(y)||x<0||x>1||y<0||y>1)throw new Exception("Invalid normalized coordinates");
     result=BridgeExchange(p,3,info,x:(uint)(x*(Num(info["window"]?["width"])-1)),y:(uint)(y*(Num(info["window"]?["height"])-1)),button:q["button"]?.ToString()=="right"?3u:1u,hold:80);
   }
   if(result[3]!=0)throw new Exception("BRIDGE_INPUT_"+BridgeError(result[3])+": detail="+result[10]+" result="+result[11]+" hash="+result[12]+"; dispatched state may be uncertain; do not retry");
   uint expectedThread=GetWindowThreadProcessId(VerifiedWindowHandle(p,info),out _);
   if(result[5]!=expectedThread)throw new Exception("BRIDGE_INPUT_THREAD_MISMATCH: do not replay");
   if(command=="query_owner")return new {sent=false,backend="game_owner_confirmation",actor_id=result[11].ToString(),legacy_input_ready=result[12]!=0,game_phase=result[10],events_emitted=result[8],main_thread_id=result[5]};
   if(command is "query_targets" or "confirm_target" or "query_skill_targets")return new {sent=command=="confirm_target",backend="game_target_confirmation",events_emitted=result[8],main_thread_id=result[5],target_count=result[11],target_ids=Enumerable.Range(0,(int)Math.Min(4u,result[11])).Select(i=>result[12+i].ToString()).ToArray(),targets_truncated=result[11]>4,game_phase=result[10],acknowledgement=command=="confirm_target"?"game UI confirmation callback accepted; gameplay outcome requires separate observation":"game target calculator only; confirmation not submitted"};
   return new {sent=true,backend=command=="select_skill"?"game_skill_request":"sdl_iat_bridge",events_emitted=result[8],main_thread_id=result[5],cursor_parked=command=="click",resolved_slot=command=="select_skill"?(uint?)result[11]:null,cursor_scope="game input state; OS cursor unchanged",acknowledgement=command=="select_skill"?"game selection method returned and selected skill pointer matched; target not submitted":"events returned to game main thread; gameplay outcome requires separate observation"};
 }
}
