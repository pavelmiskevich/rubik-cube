# Прогон фазы замера (#253) в браузере Cypress: поднимает прогон спеки
# cypress/qa/load-cube.cy.ts, ждёт маркер старта фазы (страница загружена,
# запуск Cypress позади) и только тогда открывает окно load-window.ps1.
#
#   powershell -NoProfile -File scripts/qa/load-cube-electron.ps1 `
#     -Label S4-electron-idle -Phase idle -Seconds 12 -CsvPath $env:TEMP\load.csv
#
# Требуется поднятый `next dev` на 3000. Electron-процессы Cypress попадают в
# корзину браузера по имени, дерево npx/cypress-драйвера — в корзину драйвера.
param(
  [Parameter(Mandatory = $true)][string]$Label,
  [Parameter(Mandatory = $true)][string]$Phase,
  [int]$Seconds = 14,
  [Parameter(Mandatory = $true)][string]$CsvPath,
  [int]$DevPort = 3000
)
$ErrorActionPreference = 'Stop'

$marker = Join-Path (Get-Location) 'load-marker.txt'
Remove-Item $marker -ErrorAction SilentlyContinue
$log = Join-Path $env:TEMP "cypress-qa-$Phase.log"

# qa-спека лежит вне specPattern (CI её не видит), поэтому прогон идёт с
# временным переопределением specPattern через --config.
$cy = Start-Process -FilePath 'npx.cmd' -ArgumentList @(
  'cypress', 'run',
  '--config', 'specPattern=cypress/qa/*.cy.ts',
  '--spec', 'cypress/qa/load-cube.cy.ts', '--env', "phase=$Phase"
) -RedirectStandardOutput $log -RedirectStandardError "$log.err" -PassThru -NoNewWindow

# Дедлайн маркера — 360 с: на нагруженной агентской машине (~50 узлов Node)
# запуск Cypress/Electron в headless доходил до ~240 с, старых 180 с не хватало.
$deadline = (Get-Date).AddSeconds(360)
while (-not (Test-Path $marker) -and (Get-Date) -lt $deadline -and -not $cy.HasExited) { Start-Sleep -Milliseconds 500 }
if (-not (Test-Path $marker)) {
  if (-not $cy.HasExited) { try { $cy.Kill() } catch { } }
  throw "load-marker.txt не появился — Cypress не дошёл до страницы, см. $log"
}
Write-Output ("MARK," + $Label)

& powershell -NoProfile -ExecutionPolicy Bypass -File scripts/qa/load-window.ps1 `
  -Label $Label -Seconds $Seconds -CsvPath $CsvPath `
  -DevPort $DevPort -ExtraRootPids $cy.Id -BrowserNamePattern '^Cypress'

$cy.WaitForExit()
# в маркере, кроме фазы, фактический WebGL-рендерер Electron (cy.log в stdout не попадает)
Write-Output ("MARKER," + (Get-Content $marker -ErrorAction SilentlyContinue | Select-Object -First 1))
Remove-Item $marker -ErrorAction SilentlyContinue
Write-Output ("CYPRESS_EXIT," + $cy.ExitCode)
