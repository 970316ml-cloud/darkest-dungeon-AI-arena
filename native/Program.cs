using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

partial class Native {
 [DllImport("kernel32",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,int pid);
 [DllImport("kernel32",SetLastError=true)] static extern bool ReadProcessMemory(IntPtr process,IntPtr address,byte[] data,nuint count,out nuint read);
 [DllImport("kernel32")] static extern bool CloseHandle(IntPtr handle);
 [DllImport("kernel32",SetLastError=true)] static extern nuint VirtualQueryEx(IntPtr process,IntPtr address,out MBI info,nuint size);
 [StructLayout(LayoutKind.Sequential)] struct MBI {public IntPtr BaseAddress,AllocationBase;public uint AllocationProtect;public ushort PartitionId;public nuint RegionSize;public uint State,Protect,Type;}
 [DllImport("user32")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32",SetLastError=true)] static extern bool GetClientRect(IntPtr hwnd,out RECT r);
 [DllImport("user32",SetLastError=true)] static extern bool ClientToScreen(IntPtr hwnd,ref POINT p);
 [DllImport("user32")] static extern bool SetCursorPos(int x,int y);
 [DllImport("user32",SetLastError=true)] static extern uint SendInput(uint n,INPUT[] inputs,int size);
 [StructLayout(LayoutKind.Sequential)] struct RECT {public int Left,Top,Right,Bottom;}
 [StructLayout(LayoutKind.Sequential)] struct POINT {public int X,Y;}
 [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT {public int dx,dy;public uint data,flags,time;public UIntPtr extra;}
 [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT {public ushort vk,scan;public uint flags,time;public UIntPtr extra;}
 [StructLayout(LayoutKind.Explicit,Size=40)] struct INPUT {[FieldOffset(0)] public uint type;[FieldOffset(8)] public MOUSEINPUT mouse;[FieldOffset(8)] public KEYBDINPUT keyboard;}
 static long Num(JsonNode? n)=>n is null?0:Convert.ToInt64(n.ToString(),n.ToString().StartsWith("0x")?16:10);
 static byte[] Read(IntPtr h,long address,int size) {
   if(address<0x10000 || size<1 || size>2097152)throw new Exception("Invalid memory range");
   byte[] b=new byte[size];if(!ReadProcessMemory(h,(IntPtr)address,b,(nuint)size,out var got)||got!=(nuint)size)throw new Exception($"ReadProcessMemory failed at 0x{address:x}");return b;
 }
 static Process ProcessFor(JsonObject q) {
   var list=Process.GetProcessesByName("Darkest");
   int pid=(int)Num(q["pid"]);
   if(pid!=0) {var p=Process.GetProcessById(pid);if(p.ProcessName!="Darkest")throw new Exception("PID is not Darkest.exe");return p;}
   if(list.Length!=1)throw new Exception($"Expected one Darkest.exe, found {list.Length}; set pid");return list[0];
 }
 static readonly Dictionary<string,string> HashCache=new();
 static string ExeHash(Process p,string file) {
   var stat=new FileInfo(file);string key=$"{p.Id}:{p.StartTime.ToUniversalTime().Ticks}:{file}:{stat.Length}:{stat.LastWriteTimeUtc.Ticks}";
   if(!HashCache.TryGetValue(key,out var hash)){hash=Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file))).ToLowerInvariant();HashCache.Clear();HashCache[key]=hash;}
   return hash;
 }
 static JsonObject Info(Process p) {
   var m=p.MainModule!;
   return new(){["pid"]=p.Id,["started_at"]=p.StartTime.ToUniversalTime().ToString("O"),["path"]=m.FileName,["module_base"]=$"0x{m.BaseAddress.ToInt64():x}",["sha256"]=ExeHash(p,m.FileName),["window"]=ProbeGameWindow(p)};
 }
 static object? Command(JsonObject q) {
   string cmd=q["command"]!.ToString();
   if(cmd=="processes")return Process.GetProcessesByName("Darkest").Select(Info).ToArray();
   using var p=ProcessFor(q);var info=Info(p);
   if(cmd=="info")return info;
   if(q["expected_sha256"] is not null && q["expected_sha256"]!.ToString()!=info["sha256"]!.ToString())throw new Exception("EXE_HASH_MISMATCH");
   if(cmd is "bridge_attach" or "bridge_probe" or "bridge_detach")return BridgeCommand(cmd,p,info);
   if(cmd is "click" or "key" or "select_skill" or "confirm_target" or "query_targets" or "query_owner" or "query_skill_targets") {
     var hwnd=VerifiedWindowHandle(p,info);
     if((GetForegroundWindow()!=hwnd&&cmd!="query_owner"&&cmd!="query_skill_targets")||hwnd==IntPtr.Zero)throw new Exception("GAME_NOT_FOREGROUND");
     if(!GetClientRect(hwnd,out var rect))throw new Exception("No client rectangle");
     bool semantic=cmd is "select_skill" or "confirm_target" or "query_targets" or "query_owner" or "query_skill_targets";
     if(!semantic&&(rect.Right!=(int)Num(q["width"]) || rect.Bottom!=(int)Num(q["height"])))throw new Exception("WINDOW_SIZE_CHANGED");
     string backend=q["backend"]?.ToString()??"sendinput";
     if(backend=="sdl_bridge")return BridgeInput(p,info,q,cmd);
     if(semantic)throw new Exception("SEMANTIC_SELECTION_REQUIRES_BRIDGE");
     if(backend!="sendinput")throw new Exception("UNKNOWN_INPUT_BACKEND");
     if(cmd=="key") {
       string key=q["key"]?.ToString()??"";
       if(key.Length!=1||key[0]<'1'||key[0]>'5')throw new Exception("INVALID_ACTION_KEY");
       ushort scan=(ushort)(key[0]-'1'+2);var down=new INPUT{type=1,keyboard=new KEYBDINPUT{scan=scan,flags=8}};
       var up=new INPUT{type=1,keyboard=new KEYBDINPUT{scan=scan,flags=10}};
       if(SendInput(1,new[]{down},Marshal.SizeOf<INPUT>())!=1)throw new Exception("SENDINPUT_FAILED");
       // Game polls input once per frame. A down/up in one batch can be missed.
       try{Thread.Sleep(60);}finally{if(SendInput(1,new[]{up},Marshal.SizeOf<INPUT>())!=1)throw new Exception("KEY_RELEASE_FAILED");}
       return new{sent=true};
     }
     double x=q["x"]!.GetValue<double>(),y=q["y"]!.GetValue<double>();
     if(x<0||x>1||y<0||y>1)throw new Exception("Invalid normalized coordinates");
     var pt=new POINT{X=(int)(x*(rect.Right-1)),Y=(int)(y*(rect.Bottom-1))};
     if(!ClientToScreen(hwnd,ref pt)||!SetCursorPos(pt.X,pt.Y))throw new Exception("Cursor movement failed");
     bool right=q["button"]?.ToString()=="right";
     var input=new[]{new INPUT{mouse=new MOUSEINPUT{flags=right?8u:2u}},new INPUT{mouse=new MOUSEINPUT{flags=right?16u:4u}}};
     Thread.Sleep(35);
     if(SendInput(1,new[]{input[0]},Marshal.SizeOf<INPUT>())!=1)throw new Exception("SENDINPUT_FAILED");
     try{Thread.Sleep(80);}finally{if(SendInput(1,new[]{input[1]},Marshal.SizeOf<INPUT>())!=1)throw new Exception("MOUSE_RELEASE_FAILED");}
     // Let the game process button-up at the intended target before moving.
     Thread.Sleep(35);
     GetWindowThreadProcessId(GetForegroundWindow(),out uint parkForeground);
     if(parkForeground!=p.Id||GetForegroundWindow()!=hwnd)throw new Exception("CURSOR_PARK_FAILED: game lost foreground after click; do not replay");
     if(!GetClientRect(hwnd,out var parkRect)||parkRect.Right!=rect.Right||parkRect.Bottom!=rect.Bottom)throw new Exception("CURSOR_PARK_FAILED: client size changed after click; do not replay");
     var center=new POINT{X=(parkRect.Right-1)/2,Y=(parkRect.Bottom-1)/2};
     if(!ClientToScreen(hwnd,ref center)||!SetCursorPos(center.X,center.Y))throw new Exception("CURSOR_PARK_FAILED: click sent but cursor could not be centered; do not replay");
     return new {sent=true,cursor_parked=true};
   }
   IntPtr handle=OpenProcess(0x410,false,p.Id);if(handle==IntPtr.Zero)throw new Exception("OpenProcess failed: "+Marshal.GetLastWin32Error());
   try {
     if(cmd=="region") {
       VirtualQueryEx(handle,(IntPtr)Num(q["address"]),out var region,(nuint)Marshal.SizeOf<MBI>());
       return new{address=$"0x{region.BaseAddress.ToInt64():x}",size=(long)region.RegionSize,protect=region.Protect,type=region.Type};
     }
     if(cmd=="read") {
       JsonObject values=new();
       foreach(var node in q["bindings"]!.AsArray()) {
         var b=node!.AsObject();long address;
         if(b["address"] is not null)address=Num(b["address"]);
         else {string module=b["module"]?.ToString()??"Darkest.exe";var m=p.Modules.Cast<ProcessModule>().Single(x=>x.ModuleName.Equals(module,StringComparison.OrdinalIgnoreCase));address=m.BaseAddress.ToInt64()+Num(b["rva"]);}
         int pointerSize=(int)Num(q["pointer_size"]);if(pointerSize!=4&&pointerSize!=8)throw new Exception("pointer_size must be 4 or 8");
         foreach(var offset in b["offsets"]?.AsArray()??new JsonArray()){var bytes=Read(handle,address,pointerSize);address=(pointerSize==8?BitConverter.ToInt64(bytes):BitConverter.ToUInt32(bytes))+Num(offset);}
         string type=b["type"]!.ToString();int size=type switch{"bool" or "u8"=>1,"i32" or "u32" or "f32"=>4,"f64"=>8,"utf8" or "bytes"=>(int)Num(b["length"]),_=>throw new Exception("Unknown type "+type)};
         byte[] data=Read(handle,address,size);
         JsonNode? value=type switch{"bool"=>JsonValue.Create(data[0]!=0),"u8"=>JsonValue.Create(data[0]),"i32"=>JsonValue.Create(BitConverter.ToInt32(data)),"u32"=>JsonValue.Create(BitConverter.ToUInt32(data)),"f32"=>JsonValue.Create(BitConverter.ToSingle(data)),"f64"=>JsonValue.Create(BitConverter.ToDouble(data)),"utf8"=>JsonValue.Create(Encoding.UTF8.GetString(data).Split('\0')[0]),"bytes"=>JsonValue.Create(Convert.ToHexString(data).ToLowerInvariant()),_=>null};
         values[b["path"]!.ToString()]=value;
       }
       return new JsonObject{["process"]=info,["values"]=values};
     }
     if(cmd=="scan") {
       string type=q["type"]!.ToString();
       byte[] needle=type switch{"i32"=>BitConverter.GetBytes(checked((int)q["value"]!.GetValue<double>())),"f32"=>BitConverter.GetBytes((float)q["value"]!.GetValue<double>()),"utf8"=>Encoding.UTF8.GetBytes(q["value"]!.ToString()),"hex"=>Convert.FromHexString(q["value"]!.ToString()),_=>throw new Exception("scan supports i32/f32/utf8/hex")};
       if(needle.Length==0||needle.Length>4096)throw new Exception("Invalid scan pattern length");
       int alignment=type=="utf8"||type=="hex"?1:4;
       int limit=Math.Clamp((int)Num(q["limit"]),1,10000);List<string> hits=new();long total=0;bool truncated=false;
       if(q["candidates"] is JsonArray candidates) {
         foreach(var a in candidates){try{if(Read(handle,Num(a),needle.Length).SequenceEqual(needle))hits.Add(a!.ToString());}catch{} }
       } else {
         long address=Num(q["start_address"]);long upper=q["end_address"] is null?0x7fffffffffff:Num(q["end_address"]);var timer=Stopwatch.StartNew();
         while(address<upper && timer.Elapsed.TotalSeconds<20) {
           if(VirtualQueryEx(handle,(IntPtr)address,out var region,(nuint)Marshal.SizeOf<MBI>())==0)break;
           long end=region.BaseAddress.ToInt64()+(long)region.RegionSize;if(end<=address)break;
           // Large committed regions can contain the current battle actors after a reload.
           // Keep reads bounded by the existing 1 MiB chunks and scan deadline;
           // do not silently omit regions for legacy max_region_bytes callers.
           if(region.State==0x1000 && (region.Protect&0x101)==0 && (region.Protect&0xcc)!=0) {
             for(long a=region.BaseAddress.ToInt64();a<end;a+=1048576) {
               if(timer.Elapsed.TotalSeconds>=20){truncated=true;break;}
               try{var bytes=Read(handle,a,(int)Math.Min(1048576+needle.Length-1,end-a));total+=bytes.Length;int cursor=0;while(cursor<=bytes.Length-needle.Length){int found=bytes.AsSpan(cursor).IndexOf(needle);if(found<0)break;int i=cursor+found;cursor=i+1;if(i>=1048576)break;if((a+i)%alignment!=0)continue;hits.Add($"0x{a+i:x}");if(hits.Count>=limit){truncated=true;break;}}}catch{}
               if(truncated)break;
             }
           }
           if(truncated)break;address=end;
         }
         if(timer.Elapsed.TotalSeconds>=20)truncated=true;
       }
       return new {process=info,hits,truncated,bytes_scanned=total};
     }
     throw new Exception("Unknown native command");
   } finally{CloseHandle(handle);}
 }
 static void Main() {
   Console.InputEncoding=Encoding.UTF8;Console.OutputEncoding=new UTF8Encoding(false);
   string? line;while((line=Console.ReadLine())!=null){try{Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(new{ok=true,result=Command(JsonNode.Parse(line)!.AsObject())}));}catch(Exception e){Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(new{ok=false,error=e.Message}));}}
 }
}
