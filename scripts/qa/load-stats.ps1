# Сводка по окнам замера (#253): среднее и пик по каждой метке в CSV из
# load-window.ps1. Строки вывода — markdown-таблица для отчёта docs/qa.
#
#   powershell -NoProfile -File scripts/qa/load-stats.ps1 -CsvPath $env:TEMP\load.csv
param(
  [Parameter(Mandatory = $true)][string]$CsvPath
)
$ErrorActionPreference = 'Stop'
$rows = Import-Csv $CsvPath
if (-not $rows) { throw "пустой CSV: $CsvPath" }

$cols = 'cpuTotal', 'cpuDev', 'cpuBrowser', 'cpuDriver', 'cpuOtherNode', 'gpu3dTotal', 'gpu3dOurs'
Write-Output ('| Сценарий | Проб | ' + (($cols | ForEach-Object { "$_ ср/пик" }) -join ' | ') + ' |')
Write-Output ('|' + ('---|' * ($cols.Count + 2)))
foreach ($g in ($rows | Group-Object label)) {
  $line = '| ' + $g.Name + ' | ' + $g.Count + ' | '
  foreach ($col in $cols) {
    $vals = @($g.Group | ForEach-Object { [double]$_.$col })
    $avg = ($vals | Measure-Object -Average).Average
    $max = ($vals | Measure-Object -Maximum).Maximum
    $line += ('{0}/{1} | ' -f [math]::Round($avg, 1), [math]::Round($max, 1))
  }
  Write-Output $line
}
