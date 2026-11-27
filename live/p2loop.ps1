param([int]$Iterations=8)
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;
public class DDFG { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); }
'@
function Post($o){ (Invoke-RestMethod -Uri 'http://127.0.0.1:47811/' -Method Post -Body ($o|ConvertTo-Json -Depth 6 -Compress) -ContentType 'application/json' -TimeoutSec 180) }
function St { (Post @{name='dd_get_state';arguments=@{source='memory'}}).result }
function Act($tok,$who,$skill,$tgt){
  $r=(Post @{name='dd_act';arguments=@{turn_token=$tok;actor_id=$who;skill_id=$skill;target_id=$tgt}}).result
  return $r
}
function MoveTo($tok,$who,$rank){ (Post @{name='dd_move';arguments=@{turn_token=$tok;actor_id=$who;to_rank=$rank}}).result }
function Unstick { (Post @{name='dd_unstick';arguments=@{}}).result }

$n=0
for($i=0;$i -lt $Iterations;$i++){
  [void][DDFG]::SetForegroundWindow([IntPtr]1575502)
  Start-Sleep -Milliseconds 200
  $s=St
  if($s.interaction){ "!!INTERACTION $($s.interaction.type) candidates=" + (($s.interaction.candidates|%{$_.hero_id}) -join ',') ; break }
  if(-not $s.can_act){ Start-Sleep -Milliseconds 1100; continue }
  $a=$s.actor_id
  $sk=$s.allies|?{$_.id -eq $a}
  $boss=$s.enemies|?{$_.class_id -like '*ancestor_big*'}
  $neb=($s.enemies|?{$_.class_id -like '*nebula*'})[0]
  if(-not $boss){ "boss gone"; break }
  $bossId=$boss.id
  $lowest=($s.allies|Sort-Object hp|Select-Object -First 1)
  $hitsBoss = { param($nm) $line=$sk.skills|?{$_ -like "$nm(*"}; return ($line -match 'usable=true' -and $line -match "->[0-9,]*$bossId") }
  $skill=$null;$tgt=$null;$move=$null
  switch($a){
    '52' { if($lowest.hp -lt 24 -and $lowest.id -ne '52'){$skill='divine_grace';$tgt=$lowest.id} elseif($sk.hp -lt 18){$skill='divine_grace';$tgt='52'} else {$skill='judgement';$tgt=$bossId} }
    '40' { if(& $hitsBoss 'holy_lance'){$skill='holy_lance';$tgt=$bossId} elseif($sk.hp -lt 24){$skill='battle_heal';$tgt='40'} elseif([int]$sk.rank -lt 3){$move=[int]$sk.rank+1} else {$skill='inspiring_cry';$tgt='40'} }
    '43' { if($sk.dots -match 'bleed|poison'){$skill='adrenaline_rush';$tgt='43'} elseif($sk.stress -ge 150){$skill='adrenaline_rush';$tgt='43'} else {$skill='adrenaline_rush';$tgt='43'} }
    '44' { if(& $hitsBoss 'pistol_shot'){$skill='pistol_shot';$tgt=$bossId} elseif([int]$sk.rank -lt 2){$move=2} elseif($sk.hp -lt 12){$skill='wicked_slice';$tgt=$neb.id} else {$skill='wicked_slice';$tgt=$neb.id} }
  }
  if($move){
    $r=MoveTo $s.turn_token $a $move
    "move $a -> $move $($r.status) $(if($r.reason){$r.reason.code})"
    if($r.reason -and $r.reason.code -eq 'DUPLICATE_ACTION'){ [void](Unstick); continue }
    Start-Sleep -Milliseconds 700; $n++; continue
  }
  if(-not $skill){ "actor $a noplan"; break }
  $r=Act $s.turn_token $a $skill $tgt
  $n++
  $extra=''
  if($r.state){ $b=$r.state.enemies|?{$_.class_id -like '*ancestor_big*'}; $extra=" boss=$($b.hp)" }
  "act $a $skill->$tgt $($r.status)$(if($r.reason){' '+$r.reason.code})$extra"
  if($r.reason -and $r.reason.code -eq 'DUPLICATE_ACTION'){ [void](Unstick); continue }
  Start-Sleep -Milliseconds 600
}
"--- n=$n"
$s=St
"R$($s.round) actor=$($s.actor_id)"
"ALLIES: " + (($s.allies|%{"$($_.id)r$($_.rank) hp$($_.hp) st$($_.stress) ar$($_.actions_remaining) d=$($_.dots -join ',')"}) -join ' | ')
"ENEMIES: " + (($s.enemies|%{"$($_.id)r$($_.rank) $($_.class_id.Substring($_.class_id.Length-8)) $($_.hp)"}) -join ' | ')
