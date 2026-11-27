param([int]$Log = 6)
$b='{"name":"dd_get_state","arguments":{"source":"memory"}}'
$r=Invoke-RestMethod -Uri 'http://127.0.0.1:47811/' -Method Post -Body $b -ContentType 'application/json' -TimeoutSec 180
if(-not $r.ok){ "ERR: $($r.error)"; exit }
$s=$r.result
"round=$($s.round) can_act=$($s.can_act) actor=$($s.actor_id) inter=$($s.interaction)"
foreach($u in $s.allies){
  $dots=(($u.dots | ForEach-Object { "$_" }) -join ',')
  $buffs=(($u.buffs | ForEach-Object { "$_" }) -join ',')
  "A $($u.id) $($u.name) $($u.class_id) r$($u.rank) $($u.hp)/$($u.max_hp) st$($u.stress) ar$($u.actions_remaining) stun=$($u.stun) aff='$($u.affliction)' dots=[$dots]"
  "   skills: " + (($u.skills | ForEach-Object { "$_" }) -join ' | ')
  "   move: " + (($u.move | ForEach-Object { "$_" }) -join ' | ')
  if($buffs){ "   buffs: $buffs" }
}
foreach($u in $s.enemies){ "E $($u.id) $($u.name) $($u.class_id) r$($u.rank) $($u.hp)/$($u.max_hp) ar$($u.actions_remaining)" }
"INV: " + (($s.inventory | ForEach-Object { "$_" }) -join ' | ')
if($s.combat_log -and $s.combat_log.steps){
  "LOG:"
  $s.combat_log.steps | Select-Object -Last $Log | ForEach-Object { "  " + (($_ | ConvertTo-Json -Depth 4 -Compress)) }
}
