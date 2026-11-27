using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;

partial class Native {
 delegate bool EnumWindowsCallback(IntPtr hwnd,IntPtr parameter);
 [DllImport("user32",SetLastError=true)] static extern bool EnumWindows(EnumWindowsCallback callback,IntPtr parameter);
 [DllImport("user32")] static extern bool IsWindow(IntPtr hwnd);
 [DllImport("user32")] static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32")] static extern bool IsIconic(IntPtr hwnd);
 [DllImport("user32")] static extern IntPtr GetWindow(IntPtr hwnd,uint command);
 [DllImport("user32",CharSet=CharSet.Unicode,SetLastError=true)] static extern int GetClassNameW(IntPtr hwnd,StringBuilder name,int size);
 [DllImport("kernel32")] static extern uint GetCurrentThreadId();
 [DllImport("user32")] static extern IntPtr GetThreadDesktop(uint thread);
 [DllImport("user32")] static extern IntPtr GetProcessWindowStation();
 [DllImport("user32",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool GetUserObjectInformationW(IntPtr handle,int index,StringBuilder? value,uint size,out uint needed);
 static string? UserObjectName(IntPtr handle){
  if(handle==IntPtr.Zero)return null;
  var name=new StringBuilder(512);return GetUserObjectInformationW(handle,2,name,1024,out _)?name.ToString():null;
 }
 static string WindowClass(IntPtr hwnd){var name=new StringBuilder(256);return GetClassNameW(hwnd,name,name.Capacity)>0?name.ToString():"";}
 static JsonObject ProbeGameWindow(Process process){
  using var self=Process.GetCurrentProcess();
  var context=new JsonObject{["helper_session_id"]=self.SessionId,["game_session_id"]=process.SessionId,["helper_desktop"]=UserObjectName(GetThreadDesktop(GetCurrentThreadId())),["window_station"]=UserObjectName(GetProcessWindowStation())};
  JsonObject Failure(string code,string message,int error=0)=>new(){["valid"]=false,["status"]="unavailable",["width"]=null,["height"]=null,["screen_x"]=null,["screen_y"]=null,["foreground"]=false,["context"]=context.DeepClone(),["error"]=new JsonObject{["code"]=code,["message"]=message,["win32_error"]=error}};
  if(self.SessionId!=process.SessionId)return Failure("WINDOW_SESSION_MISMATCH","Native Helper 与游戏不在同一个 Windows 会话。");
  var windows=new List<WindowCandidate>();
  Marshal.SetLastPInvokeError(0);
  bool enumerated=EnumWindows((hwnd,_)=>{
   uint thread=GetWindowThreadProcessId(hwnd,out uint pid);
   if(pid==(uint)process.Id)windows.Add(new(hwnd,pid,thread,WindowClass(hwnd),IsWindowVisible(hwnd),GetWindow(hwnd,4)!=IntPtr.Zero));
   return true;
  },IntPtr.Zero);
  int enumerationError=Marshal.GetLastPInvokeError();
  if(!enumerated)return Failure("WINDOW_ENUMERATION_FAILED","无法枚举当前桌面窗口。",enumerationError);
  var chosen=WindowPolicy.Select(windows,(uint)process.Id,out var selectionError);
  if(chosen==null)return Failure(selectionError!,selectionError=="WINDOW_AMBIGUOUS"?"发现多个游戏 SDL 窗口，拒绝猜测输入目标。":"当前桌面中未发现游戏的可见 SDL 窗口；可能尚未创建、已隐藏或处于隔离桌面。");
  IntPtr handle=chosen.Handle;
  uint actualThread=GetWindowThreadProcessId(handle,out uint actualPid);
  if(!IsWindow(handle)||actualPid!=(uint)process.Id||actualThread!=chosen.Thread)return Failure("WINDOW_CHANGED","枚举期间游戏窗口身份已变化。");
  Marshal.SetLastPInvokeError(0);
  if(!GetClientRect(handle,out var rect))return Failure("WINDOW_CLIENT_RECT_FAILED","读取游戏客户区失败。",Marshal.GetLastPInvokeError());
  int width=rect.Right-rect.Left,height=rect.Bottom-rect.Top;
  if(width<=0||height<=0)return Failure("WINDOW_CLIENT_AREA_EMPTY","游戏窗口当前没有可用客户区。");
  var origin=new POINT();Marshal.SetLastPInvokeError(0);
  if(!ClientToScreen(handle,ref origin))return Failure("WINDOW_ORIGIN_FAILED","无法取得游戏客户区的屏幕位置。",Marshal.GetLastPInvokeError());
  return new(){["valid"]=true,["status"]="ok",["discovery"]="EnumWindows + PID + SDL_app",["handle"]=$"0x{handle.ToInt64():x}",["thread_id"]=chosen.Thread,["class_name"]=chosen.ClassName,["width"]=width,["height"]=height,["screen_x"]=origin.X,["screen_y"]=origin.Y,["foreground"]=GetForegroundWindow()==handle,["minimized"]=IsIconic(handle),["context"]=context,["window_desktop"]=UserObjectName(GetThreadDesktop(chosen.Thread))};
 }
 static IntPtr VerifiedWindowHandle(Process process,JsonObject info){
  var window=info["window"]!;
  if(window["valid"]?.GetValue<bool>()!=true)throw new Exception((window["error"]?["code"]?.ToString()??"WINDOW_UNAVAILABLE")+": "+window["error"]?["message"]?.ToString());
  var handle=(IntPtr)Num(window["handle"]);
  uint thread=GetWindowThreadProcessId(handle,out uint pid);
  if(!IsWindow(handle)||pid!=(uint)process.Id||thread!=(uint)Num(window["thread_id"])||WindowClass(handle)!="SDL_app"||!IsWindowVisible(handle))throw new Exception("WINDOW_CHANGED: game window identity changed");
  if(IsIconic(handle))throw new Exception("WINDOW_MINIMIZED: restore the game window before input or bridge probing");
  return handle;
 }
}
