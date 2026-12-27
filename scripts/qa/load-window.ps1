# Окно замера нагрузки машины (#253): пробы процессора и видеокарты (~2,5 с
# на пробу — столько стоит счётчик на этой машине) с раскладкой по владельцам —
# сервер разработки, браузер теста, движок Cypress, прочие узлы (агентские
# процессы, соседние серверы).
#
#   powershell -NoProfile -File scripts/qa/load-window.ps1 `
#     -Label S1 -Seconds 30 -CsvPath $env:TEMP\load.csv -DevPort 3000 `
#     -BrowserRootPids 1234
#
# Доля процессора — проценты одного ядра, как в счётчике \Process: суммарно по
# машине не больше (100 * ядер). GPU — сумма движков 3D по всем процессам;
# gpu3dOurs — только за процессами из нашего дерева. Разбор путей счётчика
# идём по сегментам (Split по обратному слэшу) — без регулярных выражений.
# Дерево процессов перестраивается раз в 3 пробы, GPU опрашивается раз в 5.
param(
  [Parameter(Mandatory = $true)][string]$Label,
  [int]$Seconds = 30,
  [Parameter(Mandatory = $true)][string]$CsvPath,
  [int]$DevPort = 0,
  [string]$BrowserRootPids = '',
  [string]$ExtraRootPids = '',
  [string]$BrowserNamePattern = '^$'
)
$ErrorActionPreference = 'Stop'
$BSLASH = [string][char]92
# CSV форматируем по InvariantCulture: -f печатает числа по CurrentCulture,
# и при русской локали (десятичный разделитель «,») 71.5 записалось бы как
# 71,5 — колонки CSV сдвинулись бы, и [double] в load-stats.ps1 сломался бы.
$INV = [System.Globalization.CultureInfo]::InvariantCulture

function Parse-Pids([string]$s) {
  $out = @()
  foreach ($tok in ($s -split ',')) {
    $v = [long]0
    if ([long]::TryParse($tok.Trim(), [ref]$v)) { $out += $v }
  }
  return $out
}
$browserRootArr = Parse-Pids $BrowserRootPids
$extraRootArr = Parse-Pids $ExtraRootPids

function Get-PidTree([long[]]$roots, $byParent) {
  $set = @{}
  $queue = New-Object System.Collections.Queue
  foreach ($r in $roots) {
    if ($r -gt 0 -and -not $set.ContainsKey($r)) { $set[$r] = $true; $queue.Enqueue($r) }
  }
  while ($queue.Count -gt 0) {
    $p = $queue.Dequeue()
    foreach ($c in $byParent[$p]) {
      if (-not $set.ContainsKey($c)) { $set[$c] = $true; $queue.Enqueue($c) }
    }
  }
  return $set
}

if (-not (Test-Path -LiteralPath $CsvPath)) {
  Add-Content -LiteralPath $CsvPath -Value 'time,label,cpuTotal,cpuDev,cpuBrowser,cpuDriver,cpuOtherNode,gpu3dTotal,gpu3dOurs'
}

$gpuTotal = 0.0
$gpuOurs = 0.0
$devSet = @{}
$browserSet = @{}
$driverSet = @{}

for ($i = 0; $i -lt $Seconds; $i++) {
  $t0 = Get-Date

  if ($i % 3 -eq 0) {
    $wmi = @(Get-CimInstance Win32_Process)
    $byParent = @{}
    foreach ($p in $wmi) {
      $ppid = [long]$p.ParentProcessId
      $cpid = [long]$p.ProcessId
      if (-not $byParent.ContainsKey($ppid)) { $byParent[$ppid] = @() }
      $byParent[$ppid] += $cpid
    }
    $devRoots = @()
    if ($DevPort -gt 0) {
      $devRoots = @(Get-NetTCPConnection -LocalPort $DevPort -State Listen | ForEach-Object { [long]$_.OwningProcess })
    }
    $devSet = Get-PidTree $devRoots $byParent
    $browserSet = Get-PidTree $browserRootArr $byParent
    $driverSet = Get-PidTree $extraRootArr $byParent
    if ($BrowserNamePattern -ne '^$') {
      foreach ($p in $wmi) {
        if ($p.Name -match $BrowserNamePattern) { $browserSet[[long]$p.ProcessId] = $true }
      }
    }
  }

  $sample = Get-Counter -Counter @(
    '\Processor(_Total)\% Processor Time',
    '\Process(*)\% Processor Time',
    '\Process(*)\ID Process'
  ) -ErrorAction SilentlyContinue
  if (-not $sample) { Start-Sleep -Seconds 1; continue }
  $cs = $sample.CounterSamples

  # instance -> сумма CPU и список PID'ов. Имя экземпляра берём из сегмента
  # пути счётчика: у Electron-процессов Cypress несколько процессов приходят
  # под одним именем без суффиксов #N, поэтому PID'ов на имя может быть несколько
  # и CPU считаем суммой по всей группе одного имени.
  $cpuTotal = 0.0
  $cpuByName = @{}
  $pidsByName = @{}
  foreach ($c in $cs) {
    $seg = $c.Path.Split($BSLASH[0])
    if ($seg.Count -lt 5) { continue }
    if ($seg[3] -eq 'processor(_total)') { $cpuTotal = $c.CookedValue; continue }
    if ($seg[3].Length -lt 9 -or $seg[3].Substring(0, 8) -ne 'process(') { continue }
    if (-not $seg[3].EndsWith(')')) { continue }
    $inst = $seg[3].Substring(8, $seg[3].Length - 9).ToLower()
    if ($inst -in @('_total', 'idle', 'system', 'memory compression')) { continue }
    if ($seg[4] -eq 'id process') {
      if (-not $pidsByName.ContainsKey($inst)) { $pidsByName[$inst] = @() }
      $pidsByName[$inst] += [long]$c.CookedValue
    } elseif ($seg[4] -eq '% processor time') {
      if (-not $cpuByName.ContainsKey($inst)) { $cpuByName[$inst] = 0.0 }
      $cpuByName[$inst] += $c.CookedValue
    }
  }

  $cpuDev = 0.0; $cpuBrowser = 0.0; $cpuDriver = 0.0; $cpuOtherNode = 0.0
  foreach ($inst in $cpuByName.Keys) {
    $val = $cpuByName[$inst]
    $bucket = ''
    if ($pidsByName.ContainsKey($inst)) {
      foreach ($procId in @($pidsByName[$inst])) {
        if ($browserSet.ContainsKey($procId)) { $bucket = 'browser'; break }
        if ($devSet.ContainsKey($procId)) { $bucket = 'dev'; break }
        if ($driverSet.ContainsKey($procId)) { $bucket = 'driver'; break }
      }
    }
    if ($bucket -eq 'browser') { $cpuBrowser += $val; continue }
    if ($bucket -eq 'dev') { $cpuDev += $val; continue }
    if ($bucket -eq 'driver') { $cpuDriver += $val; continue }
    if ($inst.StartsWith('node')) { $cpuOtherNode += $val }
  }

  if ($i % 5 -eq 0) {
    $gpu = Get-Counter -Counter '\GPU Engine(*)\Utilization Percentage' -ErrorAction SilentlyContinue
    if ($gpu) {
      $oursSet = @{}
      foreach ($s in @($devSet, $browserSet, $driverSet)) { foreach ($k in $s.Keys) { $oursSet[$k] = $true } }
      $gpuTotal = 0.0; $gpuOurs = 0.0
      foreach ($c in $gpu.CounterSamples) {
        if ($c.Path -notlike '*\GPU Engine(*)\*') { continue }
        if ($c.Path -notlike '*Utilization Percentage') { continue }
        if ($c.InstanceName -notlike '*engtype_3d*') { continue }
        $gpuTotal += $c.CookedValue
        $pidPart = ($c.InstanceName -split '_')[1]
        $gpuPid = [long]0
        if ([long]::TryParse($pidPart, [ref]$gpuPid) -and $oursSet.ContainsKey($gpuPid)) { $gpuOurs += $c.CookedValue }
      }
    }
  }

  # Строка CSV — по InvariantCulture (см. $INV выше), label — без скобок.
  Add-Content -LiteralPath $CsvPath -Value ([string]::Format($INV, `
    '{0},{1},{2},{3},{4},{5},{6},{7},{8}',
    $t0.ToString('yyyy-MM-dd HH:mm:ss', $INV), $Label,
    [math]::Round($cpuTotal, 1), [math]::Round($cpuDev, 1), [math]::Round($cpuBrowser, 1),
    [math]::Round($cpuDriver, 1), [math]::Round($cpuOtherNode, 1),
    [math]::Round($gpuTotal, 1), [math]::Round($gpuOurs, 1)))

  $left = 1.0 - ((Get-Date) - $t0).TotalSeconds
  if ($left -gt 0.05) { Start-Sleep -Milliseconds ([int]($left * 1000)) }
}
