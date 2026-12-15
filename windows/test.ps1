$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/.."
$name = 'UnityPackageSecurityGuard'
$folder = Join-Path $env:RUNNER_TEMP 'UPSG smoke'
$exe = "$folder\$name.exe"
$service = 'HKCU:\Software\Classes\Hatolife.UPSG.Package'
$setup = "dist\$name-Setup.exe"
function Run-Setup([string]$file, [string[]]$options) {
    $process = Start-Process $file -ArgumentList (@('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART') + $options) -Wait -PassThru
    if ($process.ExitCode) { throw "Setup failed $($process.ExitCode)" }
}
Run-Setup $setup @("/DIR=`"$folder`"")
if (!(Test-Path $exe) -or (Test-Path $service)) { throw 'Default install failed' }
Run-Setup $setup @("/DIR=`"$folder`"", '/TASKS=associate')
$command = (Get-Item "$service\shell\open\command").GetValue('')
if ($command -ne "`"$exe`" `"%1`"") { throw "Wrong command $command" }
Write-Host 'Installer OFF and ON verified'
$sample = Join-Path $env:RUNNER_TEMP '試験 1.unitypackage'
python windows/sample.py $sample
if ($LASTEXITCODE) { throw 'Fixture failed' }
function Test-Window([string]$arguments, [string]$title) {
    $params = @{FilePath=$exe; PassThru=$true}
    if ($arguments) { $params.ArgumentList = $arguments }
    $process = Start-Process @params
    try {
        for ($i = 0; $i -lt 60; $i++) {
            Start-Sleep -Milliseconds 500
            $process.Refresh()
            if ($process.HasExited) { throw "Application exited $($process.ExitCode)" }
            if ($process.MainWindowTitle.Contains($title)) {
                Write-Host "Window OK $($process.MainWindowTitle)"
                return
            }
        }
        throw "Unexpected window $($process.MainWindowTitle)"
    } finally {
        if (!$process.HasExited) {
            $null = $process.CloseMainWindow()
            if (!$process.WaitForExit(3000)) { $process.Kill() }
        }
    }
}
Test-Window '' '簡易検査'
Test-Window "`"$sample`"" '注意 (1)'
Run-Setup "$folder\unins000.exe" @()
if ((Test-Path $exe) -or (Test-Path $service)) { throw 'Uninstall failed' }
Write-Host 'Uninstall verified'
