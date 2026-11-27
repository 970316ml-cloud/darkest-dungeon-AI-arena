param(
  [int]$Iterations = 6,
  [switch]$DryRun
)
$ErrorActionPreference = 'Continue'
$script:GamePid = 0

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class FG3 {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@

function Post($o) {
  $json = $o | ConvertTo-Json -Compress -Depth 8
  return Invoke-RestMethod -Uri 'http://127.0.0.1:47811/' -Method Post -Body $json -ContentType 'application/json' -TimeoutSec 180
}
function St { return (Post @{name='dd_get_state';arguments=@{source='memory'}}).result }
function Focus {
  $p = $null
  if ($script:GamePid -gt 0) { $p = Get-Process -Id $script:GamePid -ErrorAction SilentlyContinue }
  if (-not $p) {
    $p = Get-Process -Name Darkest -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($p) { $script:GamePid = $p.Id }
  }
  if ($p -and $p.MainWindowHandle -ne 0) { [void][FG3]::SetForegroundWindow($p.MainWindowHandle) }
}
function SkillLine($s, $id, $name) {
  $a = $s.allies | Where-Object { $_.id -eq $id }
  if (-not $a) { return $null }
  return ($a.skills | Where-Object { $_ -match ('^' + [regex]::Escape($name) + '\s') } | Select-Object -First 1)
}
function TargetsOf($line) {
  if (-not $line) { return @() }
  $m = [regex]::Match($line, '->\s*([0-9,\s]+)')
  if (-not $m.Success) { return @() }
  return ($m.Groups[1].Value -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}
function ShowBus($s) {
  $line = "R$($s.round) act=$($s.actor_id) can=$($s.can_act) | "
  foreach ($a in $s.allies) { $line += ("{0}{1}:{2:N0}/{3:N0}s{4} " -f $a.class_id.Substring(0,[Math]::Min(3,$a.class_id.Length)),$a.rank,$a.hp,$a.max_hp,$a.stress) }
  $line += "|| "
  foreach ($e in $s.enemies) { $line += ("{0}#{1}:{2:N1} " -f $e.class_id.Substring(0,[Math]::Min(3,$e.class_id.Length)),$e.id,$e.hp) }
  return $line
}

function ChooseAction($s) {
  $actor = $s.actor_id
  $enemies = $s.enemies
  $allies = $s.allies

  $hasBig   = @($enemies | Where-Object { $_.class_id -like 'ancestor_big*' }).Count -gt 0
  $hasPod   = @($enemies | Where-Object { $_.class_id -like 'ancestor_pod*' }).Count -gt 0
  $hasHeart = @($enemies | Where-Object { $_.class_id -like 'ancestor_heart*' }).Count -gt 0

  # hittable = 真正能掉血的目标。阶段1 的先祖本体 can_be_damaged_directly=false，打它无意义
  $hittable = @($enemies | Where-Object { $_.class_id -notlike 'ancestor_nebula*' -and $_.class_id -notlike 'ancestor_small*' })
  $flawed = @($hittable | Where-Object { $_.class_id -like 'ancestor_flawed*' })

  $wounded = @($allies | Where-Object { $_.hp -gt 0 -and ($_.hp / $_.max_hp) -lt 0.6 } | Sort-Object { $_.hp / $_.max_hp })
  $atDoor  = @($allies | Where-Object { $_.hp -le 0 }).Count
  $lowestAlly = $null
  if ($wounded.Count -gt 0) { $lowestAlly = $wounded[0].id }

  $pref = @{
    '43' = @('wicked_hack','iron_swan','if_it_bleeds','adrenaline_rush')
    '45' = @('hounds_rush','whistle','lick_wounds','hounds_harry')
    '37' = @('sniper_shot','suppressing_fire','battlefield_bandage','rallying_flare')
    '52' = @('judgement','dazzling_light','divine_grace','gods_comfort')
  }
  $list = $pref[$actor]
  if (-not $list) { return @{note="unknown-actor-$actor"} }

  if ($actor -eq '52' -and ($atDoor -gt 0 -or $lowestAlly)) {
    if ($atDoor -gt 0) {
      $tgt = (@($allies | Where-Object { $_.hp -le 0 }) | Select-Object -First 1).id
      $ln = SkillLine $s $actor 'divine_grace'
      if ($ln -and $ln -match 'usable=true' -and (TargetsOf $ln) -contains $tgt) { return @{skill='divine_grace';target=$tgt} }
    }
    if ($wounded.Count -ge 2 -and ($wounded[0].hp / $wounded[0].max_hp) -lt 0.45) {
      $ln = SkillLine $s $actor 'gods_comfort'
      if ($ln -and $ln -match 'usable=true' -and (TargetsOf $ln) -contains $lowestAlly) { return @{skill='gods_comfort';target=$lowestAlly} }
    }
    if ($lowestAlly) {
      $ln = SkillLine $s $actor 'divine_grace'
      if ($ln -and $ln -match 'usable=true' -and (TargetsOf $ln) -contains $lowestAlly) { return @{skill='divine_grace';target=$lowestAlly} }
    }
  }
  if ($actor -eq '45') {
    $me = $allies | Where-Object { $_.id -eq $actor }
    if ($me -and ($me.hp / $me.max_hp) -lt 0.4) {
      $ln = SkillLine $s $actor 'lick_wounds'
      if ($ln -and $ln -match 'usable=true') { return @{skill='lick_wounds';target=$actor} }
    }
  }
  if ($actor -eq '43') {
    $me = $allies | Where-Object { $_.id -eq $actor }
    if ($me -and ($me.hp / $me.max_hp) -lt 0.35 -and @($me.dots).Count -gt 0) {
      $ln = SkillLine $s $actor 'adrenaline_rush'
      if ($ln -and $ln -match 'usable=true') { return @{skill='adrenaline_rush';target=$actor} }
    }
  }
  if ($actor -eq '37') {
    $me = $allies | Where-Object { $_.id -eq $actor }
    if ($me -and @($me.dots).Count -gt 0) {
      $ln = SkillLine $s $actor 'battlefield_bandage'
      if ($ln -and $ln -match 'usable=true' -and (TargetsOf $ln) -contains $actor) { return @{skill='battlefield_bandage';target=$actor} }
    }
  }

  if ($hasPod) {
    # 阶段3：打 pod 会给出手者挂 Egg Blight（blight 6/3），只能用自保/治疗/减压类技能消耗回合
    $passSkill = $null
    if ($actor -eq '43') { $passSkill = 'adrenaline_rush' }
    elseif ($actor -eq '45') { $passSkill = 'lick_wounds' }
    elseif ($actor -eq '37') { $passSkill = 'battlefield_bandage' }
    elseif ($actor -eq '52') { $passSkill = 'gods_comfort' }
    $passTarget = $actor
    if ($actor -eq '37' -and $lowestAlly) { $passTarget = $lowestAlly }
    $ln = SkillLine $s $actor $passSkill
    if ($ln -and $ln -match 'usable=true') {
      $tp = TargetsOf $ln
      if ($tp.Count -eq 0 -or $tp -contains $passTarget) { return @{skill=$passSkill;target=$passTarget} }
      if ($tp.Count -gt 0) { return @{skill=$passSkill;target=$tp[0]} }
    }
    return @{note='pod-phase-no-action'}
  }

  if ($actor -eq '45' -and ($hasBig -or $hasHeart)) {
    $boss = $hittable | Where-Object { $_.class_id -like 'ancestor_big*' -or $_.class_id -like 'ancestor_heart*' } | Select-Object -First 1
    if ($boss) {
      $tagged = $false
      if ($boss.buffs) { foreach ($b in $boss.buffs) { if ("$b" -match '^(tag|tagged)') { $tagged = $true } } }
      $ln = SkillLine $s $actor 'whistle'
      if (-not $tagged -and $ln -and $ln -match 'usable=true' -and (TargetsOf $ln) -contains $boss.id) {
        return @{skill='whistle';target=$boss.id}
      }
    }
  }

  $pool = @()
  if ($hasBig -or $hasHeart) { $pool = @($hittable | Where-Object { $_.class_id -like 'ancestor_big*' -or $_.class_id -like 'ancestor_heart*' }) }
  if ($pool.Count -eq 0) {
    # 阶段1：先瑕疵体（杀一只先祖−1），再打其他可打目标（腾位以触发新召唤）
    $others = @($hittable | Where-Object { $_.class_id -notlike 'ancestor_flawed*' } | Sort-Object { $_.hp })
    $pool = @(@($flawed | Sort-Object { $_.hp }) + $others)
  }

  foreach ($skillName in $list) {
    $ln = SkillLine $s $actor $skillName
    if (-not $ln) { continue }
    if ($ln -notmatch 'usable=true') { continue }
    $tp = TargetsOf $ln
    if ($tp.Count -eq 0) { continue }
    foreach ($cand in $pool) {
      if ($tp -contains $cand.id) { return @{skill=$skillName;target=$cand.id} }
    }
  }
  return @{note='no-valid-damage-option'}
}

$log = @()
for ($i = 0; $i -lt $Iterations; $i++) {
  Focus
  $s = St
  if (-not $s) { $log += 'NO-STATE'; break }
  if (-not $s.inbattle) { $log += 'BATTLE-OVER'; break }
  if ($s.interaction) { $log += ('INTERACTION: ' + ($s.interaction | ConvertTo-Json -Compress -Depth 5)); break }
  if (-not $s.can_act) { $log += ('WAIT ' + (ShowBus $s)); Start-Sleep -Milliseconds 900; continue }

  $act = ChooseAction $s
  if (-not $act -or -not $act.skill) { $log += ('NO-ACTION(' + $act.note + ') ' + (ShowBus $s)); break }

  $body = @{name='dd_act';arguments=@{turn_token=$s.turn_token;actor_id=$s.actor_id;skill_id=$act.skill;target_id=$act.target}}
  if ($DryRun) {
    $log += ('DRY ' + (ShowBus $s) + " => $($s.actor_id) uses $($act.skill) on $($act.target)")
    break
  }
  $r = Post $body
  $res = $r.result
  $st = $res.status
  $log += ((ShowBus $s) + " => $($s.actor_id) $($act.skill)->$($act.target) [$st]")
  if ($st -eq 'rejected') { $log += ('   reason: ' + ($res | ConvertTo-Json -Compress -Depth 4)) }
  if ($st -eq 'unconfirmed' -or $st -eq 'interrupted') {
    $log += ('   !! ' + $res.reason.code + ' (not retrying; waiting)')
    Start-Sleep -Milliseconds 1500
    continue
  }
  Start-Sleep -Milliseconds 350
}
$log -join "`n"
