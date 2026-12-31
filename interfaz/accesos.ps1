# Crea los accesos directos de Jarvis: escritorio y menu Inicio, este con Ctrl+Alt+J para abrirlo desde cualquier programa.
$programa = Join-Path $PSScriptRoot 'src-tauri\target\release\jarvis.exe'
if (-not (Test-Path $programa)) { throw 'Falta el programa. Ejecute antes: pnpm -C interfaz compilar' }

$shell = New-Object -ComObject WScript.Shell
foreach ($carpeta in 'Desktop', 'Programs') {
    $acceso = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath($carpeta)) 'Jarvis.lnk'))
    $acceso.TargetPath = $programa
    $acceso.WorkingDirectory = $PSScriptRoot
    $acceso.Description = 'Jarvis'
    if ($carpeta -eq 'Programs') { $acceso.Hotkey = 'Ctrl+Alt+J' }
    $acceso.Save()
    Write-Output "Creado: $($acceso.FullName) $($acceso.Hotkey)"
}
