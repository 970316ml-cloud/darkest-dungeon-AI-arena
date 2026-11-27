param([int]$Steps = 6, [int]$Log = 5)
$uri = 'http://127.0.0.1:47811/'
function Post($toolName, $toolArgs) {
  $body = @{ name = $toolName; arguments = $toolArgs } | ConvertTo-Json -Compress -Depth 8
  try { return Invoke-RestMethod -Uri $uri -Method Post -Body $body -ContentType 'application/json' -TimeoutSec 180 }
  catch { return [pscustomobject]@{ ok = $false; error = $_.Exception.Message } }
}
$ps = 'D:\Program Files\Steam\steamapps\common\DarkestDungeon\dd-mcp\live\ctrl5.ps1'
if ($Steps -gt 0) {
  $out = & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File $ps -Iterations $Steps
  $out | ForEach-Object { "  ctrl: $_" }
}
$s = (Post 'dd_get_state' @{ source = 'memory' }).result
if (-not $s) { "state unavailable"; exit }
"R$($s.round) act=$($s.actor_id) can=$($s.can_act) inter=$($s.interaction.type)"
"ALLIES: " + (($s.allies | ForEach-Object { "$($_.id)$($_.class_id)r$($_.rank) $([math]::Round([double]$_.hp,1))/$([math]::Round([double]$_.max_hp,1)) st$([int]$_.stress) dot$(@($_.dots).Count)" }) -join ' | ')
"ENEMIES: " + (($s.enemies | ForEach-Object { "$($_.id) $($_.class_id) r$($_.rank) $([math]::Round([double]$_.hp,1))/$([math]::Round([double]$_.max_hp,1))" }) -join ' | ')

