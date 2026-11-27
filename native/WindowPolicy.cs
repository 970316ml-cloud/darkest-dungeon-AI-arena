using System;
using System.Collections.Generic;
using System.Linq;
internal record WindowCandidate(IntPtr Handle,uint Pid,uint Thread,string ClassName,bool Visible,bool Owned);
internal static class WindowPolicy {
 internal static WindowCandidate? Select(IEnumerable<WindowCandidate> candidates,uint pid,out string? error){
  var matches=candidates.Where(w=>w.Pid==pid&&w.Visible&&!w.Owned&&w.ClassName=="SDL_app").GroupBy(w=>w.Handle).Select(g=>g.First()).ToArray();
  error=matches.Length==0?"WINDOW_NOT_VISIBLE_TO_HELPER":matches.Length>1?"WINDOW_AMBIGUOUS":null;
  return matches.Length==1?matches[0]:null;
 }
}
