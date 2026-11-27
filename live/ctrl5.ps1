param([int]$Iterations = 5, [switch]$DryRun)

$ErrorActionPreference = 'Continue'
$uri = 'http://127.0.0.1:47811/'

function Post($toolName, $toolArgs) {
  $body = @{ name = $toolName; arguments = $toolArgs } | ConvertTo-Json -Compress -Depth 8
  try { return Invoke-RestMethod -Uri $uri -Method Post -Body $body -ContentType 'application/json' -TimeoutSec 180 }
  catch { return [pscustomobject]@{ ok = $false; error = $_.Exception.Message } }
}

function GetState { return (Post 'dd_get_state' @{ source = 'memory' }).result }

function FocusGame {
  try {
    $sig = 'using System;using System.Runtime.InteropServices; public class FGX { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); }'
    if (-not ('FGX' -as [type])) { Add-Type -TypeDefinition $sig }
    $p = Get-Process -Name Darkest -ErrorAction Stop
    [void][FGX]::SetForegroundWindow($p.MainWindowHandle)
  } catch { }
}

function Num($v) { if ($null -eq $v) { return 0 } else { return [double]$v } }

function HpPct($u) {
  $m = Num $u.max_hp
  if ($m -le 0) { return 1 }
  return (Num $u.hp) / $m
}

function SkillLine($u, $id) {
  foreach ($l in $u.skills) { if ($l -match ('^' + [regex]::Escape($id) + '([\s(]|$)')) { return [string]$l } }
  return $null
}

function TargetsOf($line) {
  if (-not $line) { return @() }
  if ($line -notmatch 'usable=true') { return @() }
  $ids = @()
  foreach ($m in [regex]::Matches($line, '([0-9]{2,4})')) { $ids += $m.Value }
  # keep only ids that follow '->'
  $arrow = $line.IndexOf('->')
  if ($arrow -lt 0) { return @() }
  $tail = $line.Substring($arrow + 2)
  $out = @()
  foreach ($m in [regex]::Matches($tail, '[0-9]{2,4}')) { $out += $m.Value }
  return $out
}

function PickEnemyTarget($state, $heroLine) {
  $valid = TargetsOf $heroLine
  if ($valid.Count -eq 0) { return $null }
  $cands = @()
  foreach ($e in $state.enemies) {
    if ($valid -notcontains [string]$e.id) { continue }
    if ([string]$e.class_id -like 'ancestor_small*') { continue }
    if ([string]$e.class_id -like 'ancestor_nebula*') { continue }
    $cands += $e
  }
  if ($cands.Count -eq 0) { return $null }
  $flawed = @($cands | Where-Object { [string]$_.class_id -like 'ancestor_flawed*' } | Sort-Object { Num $_.hp })
  if ($flawed.Count -gt 0) { return [string]$flawed[0].id }
  $sorted = @($cands | Sort-Object { Num $_.hp })
  return [string]$sorted[0].id
}

function PickAllyTarget($state, $heroLine, $mode) {
  $valid = TargetsOf $heroLine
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

function Bossline($state) {
  foreach ($e in $state.enemies) {
    $c = [string]$e.class_id
    if ($c -like 'ancestor_big*' -or $c -like 'ancestor_heart*' -or $c -like 'ancestor_pod*') { return $e }
  }
  return $null
}

function Decide($state, $actor) {
  $u = $state.allies | Where-Object { [string]$_.id -eq $actor }
  if (-not $u) { return $null }
  $ph = Phase $state
  $lowAlly = @($state.allies | Where-Object { (Num $_.hp) -gt 0 } | Sort-Object { HpPct $_ })[0]
  $maxStress = 0
  foreach ($a in $state.allies) { if ((Num $a.stress) -gt $maxStress) { $maxStress = Num $a.stress } }
  $round = Num $state.round

  switch ([string]$u.class_id) {

    'hellion' {
      $hurt = (HpPct $u) -lt 0.55
      $dots = @($u.dots).Count
      if ($dots -gt 0 -or $hurt) {
        $l = SkillLine $u 'adrenaline_rush'
        if ($l -and $l -match 'usable=true') { return @{ skill = 'adrenaline_rush'; target = $actor } }
      }
      foreach ($id in @('wicked_hack', 'iron_swan', 'if_it_bleeds')) {
        $l = SkillLine $u $id
        $t = PickEnemyTarget $state $l
        if ($t) { return @{ skill = $id; target = $t } }
      }
      return $null
    }

    'highwayman' {
      if ($round -le 3) {
        $l = SkillLine $u 'take_aim'
        if ($l -and $l -match 'usable=true') {
          $tl = TargetsOf $l
          foreach ($e in $state.enemies) {
            if ($tl -contains [string]$e.id) { return @{ skill = 'take_aim'; target = [string]$e.id } }
          }
        }
      }
      foreach ($id in @('wicked_slice', 'pistol_shot', 'duelist_advance')) {
        $l = SkillLine $u $id
        $t = PickEnemyTarget $state $l
        if ($t) { return @{ skill = $id; target = $t } }
      }
      return $null
    }

    'vestal' {
      if ((HpPct $lowAlly) -lt 0.62) {
        $l = SkillLine $u 'divine_grace'
        $t = PickAllyTarget $state $l 'heal'
        if ($t) { return @{ skill = 'divine_grace'; target = $t } }
      }
      $l = SkillLine $u 'judgement'
      $t = PickEnemyTarget $state $l
      if ($t) { return @{ skill = 'judgement'; target = $t } }
      return $null
    }

    'jester' {
      if ($maxStress -ge 120) {
        $l = SkillLine $u 'inspiring_tune'
        $t = PickAllyTarget $state $l 'stress'
        if ($t) { return @{ skill = 'inspiring_tune'; target = $t } }
      }
      if ($round -le 3) {
        $l = SkillLine $u 'battle_ballad'
        if ($l -and $l -match 'usable=true') { return @{ skill = 'battle_ballad'; target = $actor } }
      }
      $l = SkillLine $u 'dirk_stab'
      $t = PickEnemyTarget $state $l
      if ($t) { return @{ skill = 'dirk_stab'; target = $t } }
      return $null
    }
  }
  return $null
}

$report = @()
$i = 0
while ($i -lt $Iterations) {
  $s = GetState
  if (-not $s) { $report += "state:unavailable"; break }
  if ($s.interaction -and [string]$s.interaction.type -eq 'hero_sacrifice') {
    $report += "SACRIFICE cands=" + (($s.interaction.candidates | ForEach-Object { "$($_.id):$($_.hp)" }) -join ',')
    break
  }
  if (-not $s.inbattle) { $report += "battle over"; break }
  if (-not $s.can_act) {
    Start-Sleep -Milliseconds 900
    $report += "wait R$($s.round) act=$($s.actor_id)"
    continue
  }
  $actor = [string]$s.actor_id
  $d = Decide $s $actor
  if (-not $d) { $report += "NO-ACTION $actor (R$($s.round))"; break }
  $summary = "R$($s.round) $actor skill=$($d.skill) tgt=$($d.target)"
  if ($DryRun) { $report += $summary + ' [dry]'; $i++; continue }
  FocusGame
  $s2 = GetState
  if (-not $s2 -or [string]$s2.actor_id -ne $actor) { $report += "$summary SKIP-actor-changed"; continue }
  $r = Post 'dd_act' @{ turn_token = $s2.turn_token; actor_id = $actor; skill_id = $d.skill; target_id = $d.target }
  if (-not $r -or -not $r.result) { $report += "$summary ERR $($r.error)"; break }
  $st = [string]$r.result.status
  $report += "$summary -> $st"
  if ($st -eq 'rejected') {
    $report += "   reason=" + $r.result.reason.code
    if ([string]$r.result.reason.code -eq 'STALE_TURN_TOKEN' -or [string]$r.result.reason.code -eq 'NOT_PLAYER_TURN') { Start-Sleep -Milliseconds 700 }
  }
  if ($st -eq 'unconfirmed' -or $st -eq 'interrupted') { $report += '   !! unconfirmed - stopping to inspect'; break }
  $i++
  Start-Sleep -Milliseconds 250
}

$prev = $null
if (Test-Path "$PSScriptRoot\ctrl5.last.txt") { $prev = Get-Content "$PSScriptRoot\ctrl5.last.txt" -Raw }
$report -join "`n" | Write-Output
$report -join "`n" | Set-Content "$PSScriptRoot\ctrl5.last.txt"


