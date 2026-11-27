$Iterations=10
$ErrorActionPreference='Stop'
if(-not ('DDFG' -as [type])){
Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;
public class DDFG { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); }
'@
}
function Post($o){ (Invoke-RestMethod -Uri 'http://127.0.0.1:47811/' -Method Post -Body ($o|ConvertTo-Json -Depth 6 -Compress) -ContentType 'application/json' -TimeoutSec 180) }
function St { (Post @{name='dd_get_state';arguments=@{source='memory'}}).result }
function Act2($tok,$who,$skill,$tgt){ (Post @{name='dd_act';arguments=@{turn_token=$tok;actor_id=$who;skill_id=$skill;target_id=$tgt}}).result }
function MoveTo2($tok,$who,$rank){ (Post @{name='dd_move';arguments=@{turn_token=$tok;actor_id=$who;to_rank=$rank}}).result }
function Unstick2 { (Post @{name='dd_unstick';arguments=@{}}).result }

$pref=@{
  '40'=@('holy_lance','smite')
  '43'=@('wicked_hack','breakthru','barbaric_yawp')
  '44'=@('pistol_shot','wicked_slice','duelist_advance')
  '52'=@('judgement','dazzling_light')
}
$n=0
for($i=0;$i -lt $Iterations;$i++){
  [void][DDFG]::SetForegroundWindow([IntPtr]1575502)
  Start-Sleep -Milliseconds 200
  $s=St
  if($s.interaction){ "!!INTERACTION $($s.interaction.type) cand=" + (($s.interaction.candidates|%{$_.hero_id}) -join ',') ; break }
  if(-not $s.can_act){ Start-Sleep -Milliseconds 1100; continue }
  $a=$s.actor_id
  $sk=$s.allies|?{$_.id -eq $a}
  $boss=$s.enemies|?{$_.class_id -like '*ancestor_big*'}
  if(-not $boss){ "boss gone"; break }
  $bossId=$boss.id
  $lowest=($s.allies|Sort-Object hp|Select-Object -First 1)
  # emergency heal for vestal / crusader
  $skill=$null;$tgt=$null;$move=$null
  if($a -eq '52' -and $lowest.hp -lt 18){ $skill='divine_grace'; $tgt=$lowest.id }
  else{
    foreach($cand in $pref[$a]){
      $line=$sk.skills|?{$_ -match ('^'+[regex]::Escape($cand)+'[\s(]')}
      if($line -and $line -match 'usable=true' -and $line -match "->[0-9,]*$bossId\b"){ $skill=$cand; $tgt=$bossId; break }
    }
    if(-not $skill -and $a -eq '40' -and $sk.hp -lt 14){ $skill='battle_heal'; $tgt='40' }
  }
  if(-not $skill){
    # couldn't hit boss: reposition or support
    if($a -eq '44' -and [int]$sk.rank -ne 2){ $move=2 }
    elseif($a -eq '40' -and [int]$sk.rank -ne 3){ $move=[math]::Max(1,[int]$sk.rank+1) }
    elseif($a -eq '43'){ $skill='adrenaline_rush'; $tgt='43' }
    elseif($a -eq '52'){ $skill='divine_grace'; $tgt=$lowest.id }
    else { $skill='battle_heal'; $tgt=$lowest.id }
  }
  if($move){
    $r=MoveTo2 $s.turn_token $a $move
    "move $a -> $move $($r.status) $(if($r.reason){$r.reason.code})"
    if($r.reason -and $r.reason.code -eq 'DUPLICATE_ACTION'){ [void](Unstick2); continue }
    Start-Sleep -Milliseconds 700; $n++; continue
  }
  $r=Act2 $s.turn_token $a $skill $tgt
  $n++
  $extra=''
  if($r.state){ $b=$r.state.enemies|?{$_.class_id -like '*ancestor_big*'}; if($b){$extra=" boss=$($b.hp) @r$($b.rank)"} }
  "act $a $skill->$tgt $($r.status)$(if($r.reason){' '+$r.reason.code})$extra"
  if($r.reason -and $r.reason.code -eq 'DUPLICATE_ACTION'){ [void](Unstick2); continue }
  Start-Sleep -Milliseconds 600
}
"--- n=$n"
$s=St
"R$($s.round) actor=$($s.actor_id)"
"ALLIES: " + (($s.allies|%{"$($_.id)r$($_.rank) hp$($_.hp) st$($_.stress) ar$($_.actions_remaining)"}) -join ' | ')
"ENEMIES: " + (($s.enemies|%{"$($_.id)r$($_.rank) $($_.class_id.Substring($_.class_id.Length-8)) $($_.hp)"}) -join ' | ')
