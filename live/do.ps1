param(
  [string]$Actor,
  [string]$Skill,
  [string]$Target,
  [int]$SupplySlot = -1,
  [int]$MoveTo = -1
)
$ErrorActionPreference = 'Continue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class FGD {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
'@
function Post($o) { Invoke-RestMethod -Uri 'http://127.0.0.1:47811/' -Method Post -Body ($o | ConvertTo-Json -Compress -Depth 8) -ContentType 'application/json' -TimeoutSec 180 }

$p = Get-Process -Name Darkest -ErrorAction SilentlyContinue | Select-Object -First 1
if ($p) { [void][FGD]::SetForegroundWindow($p.MainWindowHandle) }
Start-Sleep -Milliseconds 250

$s = (Post @{name='dd_get_state';arguments=@{source='memory'}}).result
if (-not $s.can_act) { "NOT-OUR-TURN act=$($s.actor_id)"; return }
if ($Actor -and $s.actor_id -ne $Actor) { "ACTOR-MISMATCH want=$Actor got=$($s.actor_id)"; return }

if ($MoveTo -gt 0) {
  $r = Post @{name='dd_move';arguments=@{turn_token=$s.turn_token;actor_id=$s.actor_id;to_rank=$MoveTo}}
  "move->$MoveTo status=$($r.result.status)"
} else {
  $args2 = @{turn_token=$s.turn_token;actor_id=$s.actor_id;skill_id=$Skill;target_id=$Target}
  if ($SupplySlot -ge 0) { $args2['supply'] = @{slot=$SupplySlot;target_id=$s.actor_id} }
  $r = Post @{name='dd_act';arguments=$args2}
  "act $Skill->$Target status=$($r.result.status)"
  if ($r.result.status -ne 'confirmed') { ($r.result | ConvertTo-Json -Compress -Depth 3) }
}
Start-Sleep -Milliseconds 450
$s2 = (Post @{name='dd_get_state';arguments=@{source='memory'}}).result
"R$($s2.round) next=$($s2.actor_id) can=$($s2.can_act)"
foreach ($a in $s2.allies) { "  {0} {1} r{2} {3:N1}/{4:N1} st{5} ar{6}" -f $a.id,$a.class_id,$a.rank,$a.hp,$a.max_hp,$a.stress,$a.actions_remaining }
foreach ($e in $s2.enemies) { "  E {0} {1} r{2} {3:N1}" -f $e.id,$e.class_id,$e.rank,$e.hp }
