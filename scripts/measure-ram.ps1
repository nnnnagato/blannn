<#
  Mide la RAM real de blannn: suma el "Working Set privado" (lo que muestra el
  Administrador de tareas en la columna Memoria) de blannn.exe y de todos los
  procesos msedgewebview2.exe que cuelgan de él.

  Uso:   powershell -ExecutionPolicy Bypass -File scripts\measure-ram.ps1
  Funciona en Windows con cualquier idioma (usa WMI, no contadores traducidos).
#>
param([int]$LimitMB = 400)

$root = Get-Process -Name blannn -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $root) { Write-Host "blannn no está en ejecución." -ForegroundColor Red; exit 1 }

# Árbol de procesos descendientes.
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
$tree = [System.Collections.Generic.HashSet[int]]::new()
[void]$tree.Add([int]$root.Id)
do {
  $added = $false
  foreach ($p in $all) {
    if ($tree.Contains([int]$p.ParentProcessId) -and $tree.Add([int]$p.ProcessId)) { $added = $true }
  }
} while ($added)

$rows = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process |
  Where-Object { $tree.Contains([int]$_.IDProcess) } |
  Select-Object @{n = 'Proceso'; e = { $_.Name } }, @{n = 'PID'; e = { $_.IDProcess } },
                @{n = 'MB'; e = { [math]::Round($_.WorkingSetPrivate / 1MB, 1) } }

$rows | Sort-Object MB -Descending | Format-Table -AutoSize
$total = [math]::Round(($rows | Measure-Object MB -Sum).Sum, 1)
$color = if ($total -le $LimitMB) { 'Green' } else { 'Red' }
Write-Host ("TOTAL: {0} MB  (límite {1} MB)" -f $total, $LimitMB) -ForegroundColor $color
if ($total -gt $LimitMB) { exit 2 }
