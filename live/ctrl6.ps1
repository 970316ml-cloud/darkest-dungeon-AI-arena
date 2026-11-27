param([int]$Iterations = 6, [switch]$DryRun)

$ErrorActionPreference = 'Continue'
$uri = 'http://127.0.0.1:47811/'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

function Post($toolName, $toolArgs) {
  $body = @{ name = $toolName; arguments = $toolArgs } | ConvertTo-Json -Compress -Depth 8
  try { return Invoke-RestMethod -Uri $uri -Method Post -Body $body -ContentType 'application/json' -TimeoutSec 180 }
  catch { return [pscustomobject]@{ ok = $false; error = $_.Exception.Message } }
}
function GetState { return (Post 'dd_get_state' @{ source = 'memory' }).result }
function FocusGame {
  try {
    if (-not ('FGX' -as [type])) {
      Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices; public class FGX { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); }'
    }
    $p = Get-Process -Name Darkest -ErrorAction Stop
    [void][FGX]::SetForegroundWindow($p.MainWindowHandle)
  } catch { }
}
function Num($v) { if ($null -eq $v) { return 0.0 } else { return [double]$v } }
function HpPct($u) { $m = Num $u.max_hp; if ($m -le 0) { return 1.0 }; return (Num $u.hp) / $m }
function SkillLine($u, $id) {
  foreach ($l in $u.skills) { if ([string]$l -match ('^' + [regex]::Escape($id) + '([\s(]|$)')) { return [string]$l } }
  return $null
}
function TargetsOf($line) {
  $out = @()
  if (-not $line) { return $out }
  if ([string]$line -notmatch 'usable=true') { return $out }
  $arrow = ([string]$line).IndexOf('->')
  if ($arrow -lt 0) { return $out }
  $tail = ([string]$line).Substring($arrow + 2)
  foreach ($m in [regex]::Matches($tail, '[0-9]{2,4}')) { $out += $m.Value }
  return $out
}
function Usable($line) { if ($line -and ([string]$line -match 'usable=true')) { return $true } else { return $false } }

function PickEnemy($state, $line, $includeBoss) {
  $valid = TargetsOf $line
  if ($valid.Count -eq 0) { return $null }
  $cands = @()
  foreach ($e in $state.enemies) {
    if ($valid -notcontains [string]$e.id) { continue }
    $c = [string]$e.class_id
    if ($c -like 'ancestor_small*') { continue }
    if ($c -like 'ancestor_nebula*') { continue }
    if (-not $includeBoss) {
      if ($c -like 'ancestor_big*' -or $c -like 'ancestor_heart*' -or $c -like 'ancestor_pod*') { continue }
    }
    if ((Num $e.hp) -le 0) { continue }
    $cands += $e
  }
  if ($cands.Count -eq 0) { return $null }
  $flawed = @($cands | Where-Object { [string]$_.class_id -like 'ancestor_flawed*' } | Sort-Object { Num $_.hp })
  if ($flawed.Count -gt 0) { return [string]$flawed[0].id }
  $sorted = @($cands | Sort-Object { Num $_.hp })
  return [string]$sorted[0].id
}
function PickAlly($state, $line, $mode) {
  $valid = TargetsOf $line
  if ($valid.Count -eq 0) { return $null }
  $cands = @()
  foreach ($a in $state.allies) {
    if ($valid -notcontains [string]$a.id) { continue }
    if ((Num $a.hp) -le 0) { continue }
    $cands += $a
  }
  if ($cands.Count -eq 0) { return $null }
  if ($mode -eq 'heal') { return [string](@($cands | Sort-Object { HpPct $_ })[0]).id }
  if ($mode -eq 'stress') { return [string](@($cands | Sort-Object { - (Num $_.stress) })[0]).id }
  return $null
}
function Phase($state) {
  foreach ($e in $state.enemies) {
    $c = [string]$e.class_id
    if ($c -like 'ancestor_heart*') { return 4 }
    if ($c -like 'ancestor_pod*') { return 3 }
    if ($c -like 'ancestor_big*') { return 2 }
  }
  return 1
}
function BossUnit($state) {
  foreach ($e in $state.enemies) {
    $c = [string]$e.class_id
    if ($c -like 'ancestor_big*' -or $c -like 'ancestor_heart*') { return $e }
  }
  return $null
}

function SkillAct($id, $t) { return @{ kind = 'skill'; skill = $id; target = $t } }
function MoveAct($rank) { return @{ kind = 'move'; rank = $rank } }

function Decide($state, $actor) {
  $u = $state.allies | Where-Object { [string]$_.id -eq $actor }
  if (-not $u) { return $null }
  $ph = Phase $state
  $round = Num $state.round
  $alive = @($state.allies | Where-Object { (Num $_.hp) -gt 0 })
  $low = @($alive | Sort-Object { HpPct $_ })[0]
  $maxStress = 0
  foreach ($a in $state.allies) { if ((Num $a.stress) -gt $maxStress) { $maxStress = Num $a.stress } }
  $boss = BossUnit $state
  $cls = [string]$u.class_id
  $rank = [int]$u.rank
  $mv = $u.move
  $validRanks = @()
  if ($mv -and [string]$mv -match 'valid=([0-9,]+)') { foreach ($m in [regex]::Matches($Matches[1], '[0-9]')) { $validRanks += [int]$m.Value } }

  # ---- phase 3: never attack the pod
  if ($ph -eq 3) {
    if ($cls -eq 'vestal') {
      $l = SkillLine $u 'gods_comfort'; $t = PickAlly $state $l 'heal'
      if ($t) { return SkillAct 'gods_comfort' $t }
    }
    if ($cls -eq 'jester') {
      if ($maxStress -ge 90) { $l = SkillLine $u 'inspiring_tune'; $t = PickAlly $state $l 'stress'; if ($t) { return SkillAct 'inspiring_tune' $t } }
      $l = SkillLine $u 'battle_ballad'
      if (Usable $l) { return SkillAct 'battle_ballad' $actor }
    }
    if ($cls -eq 'hellion') {
      $l = SkillLine $u 'adrenaline_rush'
      if (Usable $l) { return SkillAct 'adrenaline_rush' $actor }
    }
    if ($cls -eq 'highwayman') {
      if ($validRanks.Count -gt 0) { return MoveAct ($validRanks[0]) }
    }
    if ($validRanks.Count -gt 0) { return MoveAct ($validRanks[0]) }
    return $null
  }

  # ---- healing priority (all phases except 3)
  if ($cls -eq 'vestal') {
    if ((HpPct $low) -lt 0.62) {
      $l = SkillLine $u 'divine_grace'; $t = PickAlly $state $l 'heal'
      if ($t) { return SkillAct 'divine_grace' $t }
    }
    $l = SkillLine $u 'judgement'; $t = PickEnemy $state $l $true
    if ($t) { return SkillAct 'judgement' $t }
    $l = SkillLine $u 'dazzling_light'; $t = PickEnemy $state $l $true
    if ($t) { return SkillAct 'dazzling_light' $t }
    return $null
  }

  if ($cls -eq 'jester') {
    if ($rank -le 2 -and $validRanks.Count -gt 0) {
      $best = ($validRanks | Sort-Object -Descending)[0]
      if ($best -ge 3) { return MoveAct $best }
    }
    if ($maxStress -ge 120) {
      $l = SkillLine $u 'inspiring_tune'; $t = PickAlly $state $l 'stress'
      if ($t) { return SkillAct 'inspiring_tune' $t }
    }
    if ($round -le 3) {
      $l = SkillLine $u 'battle_ballad'
      if (Usable $l) { return SkillAct 'battle_ballad' $actor }
    }
    $l = SkillLine $u 'dirk_stab'; $t = PickEnemy $state $l $true
    if ($t) { return SkillAct 'dirk_stab' $t }
    $l = SkillLine $u 'battle_ballad'
    if (Usable $l) { return SkillAct 'battle_ballad' $actor }
    return $null
  }

  if ($cls -eq 'hellion') {
    if ((@($u.dots).Count) -gt 0 -or (HpPct $u) -lt 0.5) {
      $l = SkillLine $u 'adrenaline_rush'
      if (Usable $l) { return SkillAct 'adrenaline_rush' $actor }
    }
    foreach ($id in @('iron_swan', 'wicked_hack', 'if_it_bleeds')) {
      $l = SkillLine $u $id; $t = PickEnemy $state $l $true
      if ($t) { return SkillAct $id $t }
    }
    if ($ph -eq 2 -and $rank -ne 1) { return MoveAct 1 }
    return $null
  }

  if ($cls -eq 'highwayman') {
    if ($round -le 3) {
      $l = SkillLine $u 'take_aim'
      if (Usable $l) {
        $tl = TargetsOf $l
        foreach ($e in $state.enemies) { if ($tl -contains [string]$e.id) { return SkillAct 'take_aim' ([string]$e.id) } }
      }
    }
    foreach ($id in @('pistol_shot', 'wicked_slice', 'duelist_advance')) {
      $l = SkillLine $u $id; $t = PickEnemy $state $l $true
      if ($t) { return SkillAct $id $t }
    }
    return $null
  }

  return $null
}

$report = @()
$i = 0
$empty = 0
while ($i -lt $Iterations) {
  $s = GetState
  if (-not $s) { $report += 'state:unavailable'; break }
  if ($s.interaction -and [string]$s.interaction.type -eq 'hero_sacrifice') {
    $report += 'SACRIFICE candidates=' + (($s.interaction.candidates | ForEach-Object { "$($_.id):$([math]::Round([double]$_.hp,1))" }) -join ',')
    break
  }
  if (-not $s.inbattle) { $report += 'battle:over'; break }
  if (-not $s.can_act) { Start-Sleep -Milliseconds 700; continue }
  $actor = [string]$s.actor_id
  $d = Decide $s $actor
  if (-not $d) { $report += "NO-ACTION $actor R$($s.round)"; break }
  if ($DryRun) {
    if ($d.kind -eq 'move') { $report += "R$($s.round) $actor MOVE->$($d.rank) [dry]" }
    else { $report += "R$($s.round) $actor $($d.skill)->$($d.target) [dry]" }
    break
  }
  FocusGame
  $s2 = GetState
  if (-not $s2 -or [string]$s2.actor_id -ne $actor) { $report += "SKIP $actor (actor changed)"; continue }
  if ($d.kind -eq 'move') {
    $r = Post 'dd_move' @{ turn_token = $s2.turn_token; actor_id = $actor; to_rank = $d.rank }
    $label = "R$($s2.round) $actor move->$($d.rank)"
  } else {
    $r = Post 'dd_act' @{ turn_token = $s2.turn_token; actor_id = $actor; skill_id = $d.skill; target_id = $d.target }
    $label = "R$($s2.round) $actor $($d.skill)->$($d.target)"
  }
  if (-not $r -or -not $r.result) { $report += "$label ERR $($r.error)"; break }
  $st = [string]$r.result.status
  $extra = ''
  if ($r.result.reason) { $extra = ' ' + $r.result.reason.code }
  $report += "$label = $st$extra"
  if ($st -eq 'unconfirmed' -or $st -eq 'interrupted') { $report += '  !! stop to inspect'; break }
  $i++
  Start-Sleep -Milliseconds 200
}
Write-Output ($report -join "`n")
$report -join "`n" | Set-Content "$here\ctrl6.last.txt"


