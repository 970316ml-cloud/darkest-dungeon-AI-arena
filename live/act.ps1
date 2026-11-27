param(
  [string]$Actor = "",
  [string]$Skill = "move",
  [string]$Target = "",
  [int]$SupplySlot = -1,
  [switch]$Move,
  [int]$ToRank = 0
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices; public class FGW { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); }'
$hwnd = (Get-Process -Name Darkest).MainWindowHandle
[void][FGW]::SetForegroundWindow([IntPtr]$hwnd)
Start-Sleep -Milliseconds 150

function Post($body){ Invoke-RestMethod -Uri 'http://127.0.0.1:47811/' -Method Post -Body $body -ContentType 'application/json' -TimeoutSec 180 }
$s = (Post '{"name":"dd_get_state","arguments":{"source":"memory"}}').result
if(-not $s.can_act){ "NOT-ACTING: can_act=false actor=$($s.actor_id) round=$($s.round)"; exit 1 }
$cur = $s.actor_id
if($Actor -ne "" -and $cur -ne $Actor){ "ACTOR-CHANGED: expected=$Actor now=$cur round=$($s.round)"; 
  $a = $s.allies | Where-Object { $_.id -eq $cur }
  if($a){ "skills: " + (($a.skills | ForEach-Object { "$_" }) -join ' | ') }
  exit 2 }
$tok = $s.turn_token
if($Move){
  $body = @{ name='dd_move'; arguments=@{ turn_token=$tok; actor_id=$cur; to_rank=$ToRank } } | ConvertTo-Json -Compress -Depth 5
} else {
  $ar = @{ turn_token=$tok; actor_id=$cur; skill_id=$Skill }
  if($Target -ne ""){ $ar.target_id = $Target }
  if($SupplySlot -ge 0){ $ar.supply = @{ slot=$SupplySlot; target_id=$cur } }
  $body = @{ name='dd_act'; arguments=$ar } | ConvertTo-Json -Compress -Depth 5
}
$r = Post $body
"actor=$cur skill=$Skill target=$Target supply=$SupplySlot toRank=$ToRank"
if($r.result){
  $res = $r.result
  "status=$($res.status) dispatched=$($res.dispatched)"
  if($res.rejection_reasons){ "rejections: " + (($res.rejection_reasons | ForEach-Object { "$_" }) -join ' | ') }
  if($res.supply_used){ "supply_used: " + ($res.supply_used | ConvertTo-Json -Compress) }
  if($res.state){
    $ns = $res.state
    "-> round=$($ns.round) can_act=$($ns.can_act) actor=$($ns.actor_id)"
    foreach($u in $ns.enemies){ "   E $($u.id) $($u.class_id) r$($u.rank) $($u.hp)/$($u.max_hp)" }
    foreach($u in $ns.allies){ "   A $($u.id) $($u.class_id) r$($u.rank) $($u.hp)/$($u.max_hp) st$($u.stress) ar$($u.actions_remaining) dots=$(($u.dots|ForEach-Object{"$_"}) -join ',')" }
  }
}

