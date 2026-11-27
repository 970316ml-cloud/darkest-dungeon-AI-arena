static class Program {
 static WindowCandidate W(long h=1,uint pid=42,bool visible=true,bool owned=false,string cls="SDL_app")=>new((IntPtr)h,pid,100,cls,visible,owned);
 static void Check(bool condition,string message){if(!condition)throw new Exception(message);}
 static void Main(){
  var chosen=WindowPolicy.Select(new[]{W(),W(2,pid:99),W(3,cls:"ConsoleWindowClass")},42,out var error);Check(chosen?.Handle==(IntPtr)1&&error==null,"PID/class filtering failed");
  chosen=WindowPolicy.Select(new[]{W(),W()},42,out error);Check(chosen!=null&&error==null,"duplicate observation was treated as ambiguous");
  chosen=WindowPolicy.Select(new[]{W(),W(2)},42,out error);Check(chosen==null&&error=="WINDOW_AMBIGUOUS","ambiguous SDL windows accepted");
  foreach(var w in new[]{W(visible:false),W(owned:true),W(cls:"dialog"),W(pid:99)}){chosen=WindowPolicy.Select(new[]{w},42,out error);Check(chosen==null&&error=="WINDOW_NOT_VISIBLE_TO_HELPER","non-game window accepted");}
  chosen=WindowPolicy.Select(Array.Empty<WindowCandidate>(),42,out error);Check(chosen==null&&error=="WINDOW_NOT_VISIBLE_TO_HELPER","isolated desktop was guessed");
  Console.WriteLine("Window discovery policy passed without invoking any Windows input API");
 }
}
