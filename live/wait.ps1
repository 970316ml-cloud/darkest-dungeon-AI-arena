param([int]$TimeoutSec = 40, [string]$AfterToken = "")
$deadline = (Get-Date).AddSeconds($TimeoutSec)
function Post($body){ Invoke-RestMethod -Uri 'http://127.0.0.1:47811/' -Method Post -Body $body -ContentType 'application/json' -TimeoutSec 120 }
while((Get-Date) -lt $deadline){
  $b = '{"name":"dd_get_state","arguments":{"source":"memory"}}'
  $s = (Post $b).result
  if($s.interaction){ "INTERACTION: " + ($s.interaction | ConvertTo-Json -Depth 4 -Compress); exit }
  if($s.can_act){
    "READY round=$($s.round) actor=$($s.actor_id) token=$($s.turn_token)"
    foreach($u in $s.allies){ "A $($u.id) $($u.class_id) r$($u.rank) $($u.hp)/$($u.max_hp) st$($u.stress) ar$($u.actions_remaining) aff='$($u.affliction)' dots=$(($u.dots|ForEach-Object{"$_"}) -join ',')" }
    foreach($u in $s.enemies){ "E $($u.id) $($u.class_id) r$($u.rank) $($u.hp)/$($u.max_hp)" }
    $act = $s.allies | Where-Object { $_.id -eq $s.actor_id }
    if($act){ "skills: " + (($act.skills | ForEach-Object { "$_" }) -join ' | '); "inv: " + (($s.inventory | ForEach-Object { "$_" }) -join ' | ') }
    exit
  }
  Start-Sleep -Milliseconds 400
}
"TIMEOUT waiting for player turn"
