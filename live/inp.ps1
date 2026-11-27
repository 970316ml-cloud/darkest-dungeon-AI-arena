param([int]$KeyVK = 0, [int]$ClickX = -1, [int]$ClickY = -1, [int]$Hwnd = 0)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class U32 {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, IntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, IntPtr e);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
}
"@
if($Hwnd -eq 0){ $Hwnd = (Get-Process -Id 52412).MainWindowHandle }
[void][U32]::ShowWindow([IntPtr]$Hwnd, 9)
[void][U32]::SetForegroundWindow([IntPtr]$Hwnd)
Start-Sleep -Milliseconds 400
if($KeyVK -gt 0){
  [U32]::keybd_event([byte]$KeyVK, 0, 0, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 80
  [U32]::keybd_event([byte]$KeyVK, 0, 2, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 500
}
if($ClickX -ge 0 -and $ClickY -ge 0){
  [void][U32]::SetCursorPos($ClickX, $ClickY)
  Start-Sleep -Milliseconds 250
  [U32]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 80
  [U32]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 400
}
"sent key=$KeyVK click=$ClickX,$ClickY"
