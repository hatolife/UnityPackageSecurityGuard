# Each stage is a separate CI step so a stalled stage can be identified.
param([Parameter(Mandatory)][ValidateSet('Install','Window','Uninstall','Review','Cli','Update')][string]$Stage)
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/.."
$name = 'UnityPackageSecurityGuard'
$folder = Join-Path $env:LOCALAPPDATA "Programs\$name"
$exe = "$folder\$name.exe"
$service = 'HKCU:\Software\Classes\Hatolife.UPSG.Package'
if ($Stage -eq 'Install') { foreach ($kind in 'Portable','Installer') {
    Expand-Archive "dist/$name-$kind-x64.zip" "$env:RUNNER_TEMP/$kind"
    if (!(Test-Path "$env:RUNNER_TEMP/$kind/licenses.txt")) { throw 'Missing license' }
} }
$portable = "$env:RUNNER_TEMP\Portable\$name.exe"
$msi = "$env:RUNNER_TEMP\Installer\$name.msi"
function Run-Msi([string]$operation, [string]$options = '') {
    $log = "$env:RUNNER_TEMP\install.log"
    Write-Host "MSI $operation $options"
    $process = Start-Process msiexec.exe -ArgumentList "$operation `"$msi`" $options /qn /norestart /l*v `"$log`"" -PassThru
    $null = $process.Handle # Keep the exit code available.
    if (!$process.WaitForExit(120000)) {
        $process.Kill()
        Get-Content $log -Tail 20
        throw "MSI timed out $operation"
    }
    if ($process.ExitCode) {
        Select-String -Path $log -Pattern 'Return value 3' -Context 8,1
        throw "MSI failed $($process.ExitCode)"
    }
}
if ($Stage -eq 'Install') {
Run-Msi '/i'
if (!(Test-Path $exe) -or (Test-Path $service)) { throw 'Default install failed' }
if ((Get-FileHash $exe).Hash -ne (Get-FileHash $portable).Hash) { throw 'Package mismatch' }
Run-Msi '/x'
Run-Msi '/i' 'ADDLOCAL=Core,OpenWith'
$command = (Get-Item "$service\shell\open\command").GetValue('')
if ($command -ne "`"$exe`" `"%1`"") { throw "Wrong command $command" }
Write-Host 'Installer OFF and ON verified'
}
$sample = Join-Path $env:RUNNER_TEMP '試験 1.unitypackage'
if (!(Test-Path $sample)) {
    python windows/sample.py $sample
    if ($LASTEXITCODE) { throw 'Fixture failed' }
}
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
                if ($Stage -eq 'Cli') {
                    $peak = $process.PeakWorkingSet64
                    if ($peak -le 0) { throw 'GUI peak memory unavailable' }
                    if ($peak -gt $script:guiPeak) { $script:guiPeak = $peak }
                }
                Write-Host "Window OK $($process.MainWindowTitle)"
                return
            }
        }
        throw "Unexpected window $($process.MainWindowTitle)"
    } finally {
        if (!$process.HasExited) {
            $null = $process.CloseMainWindow()
            if (!$process.WaitForExit(3000)) { $process.Kill($true) }
        }
    }
}
if ($Stage -eq 'Window') {
    Test-Window '' '簡易検査'
    Test-Window "`"$sample`"" '注意 (1)'
    $exe = $portable
    Test-Window '' '簡易検査'
}
if ($Stage -eq 'Uninstall') {
Run-Msi '/x'
if ((Test-Path $exe) -or (Test-Path "$service\shell\open\command")) { throw 'Uninstall failed' }
Write-Host 'Uninstall verified'
}

function Check-Review([string]$kind, [byte[]]$data, [string]$expected) {
    $info = [Diagnostics.ProcessStartInfo]::new($portable)
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.Arguments = "--review $kind"
    $worker = [Diagnostics.Process]::Start($info)
    $output = $worker.StandardOutput.ReadToEndAsync()
    $worker.StandardInput.BaseStream.Write($data)
    $worker.StandardInput.Close()
    if (!$output.Wait(30000)) { $worker.Kill($true); throw "Static review timed out: $kind" }
    $report = $output.Result | ConvertFrom-Json
    if (!$worker.WaitForExit(15000) -or $worker.ExitCode -or !$report.reason.Contains($expected)) {
        throw "Static review failed: $kind"
    }
    Write-Host $report.reason
}
if ($Stage -eq 'Review') {
Check-Review cs ([Text.Encoding]::UTF8.GetBytes('class Example { void Run(){ } }')) 'Roslyn'
Check-Review pe ([IO.File]::ReadAllBytes((Resolve-Path 'windows/bin/Release/net10.0-windows/win-x64/UnityPackageSecurityGuard.dll'))) '.NET'
Check-Review pe ([IO.File]::ReadAllBytes("$env:SystemRoot/System32/where.exe")) 'PE'
Write-Host 'Analyzer regression'
$env:UPSG_REVIEW = ConvertTo-Json @($portable) -Compress
$env:UPSG_DLL = (Resolve-Path 'windows/bin/Release/net10.0-windows/win-x64/UnityPackageSecurityGuard.dll').Path
node --test windows/review.test.js
if ($LASTEXITCODE) { throw 'Analyzer regression failed' }
}
if ($Stage -eq 'Cli') {
$report = node prototype/cli.js --windows $portable $sample | ConvertFrom-Json
if ($LASTEXITCODE -or $report.inspection.detailed -ne 1 -or $report.verdict -ne '注意') {
    throw 'Integrated CLI review failed'
}
# Never run this check against a configured Editor, even for the clean text case.
if (Test-Path (Join-Path $env:LOCALAPPDATA "$name\settings.json")) {
    throw 'GUI parity requires a clean test profile'
}
$exe = $portable
$examples = Join-Path $env:RUNNER_TEMP ("upsg-" + [guid]::NewGuid().ToString('N'))
node prototype/measure.js --export $examples
if ($LASTEXITCODE) { throw 'Corpus export failed' }
$cases = Get-Content (Join-Path $examples 'expected.json') -Raw -Encoding utf8 | ConvertFrom-Json
if (!$cases.Count) { throw 'Empty corpus' }
# Validate the expected exit code first. A successful corpus run must end with exit code zero.
$broken = Join-Path $examples '破損.unitypackage'
[IO.File]::WriteAllBytes($broken, [byte[]](1,2,3))
$bad = node prototype/cli.js --windows $portable $broken | ConvertFrom-Json
if ($LASTEXITCODE -ne 1 -or $bad.complete -ne $false -or $bad.verdict -ne '未判定') { throw 'Invalid input was accepted' }
$script:guiPeak = 0
Test-Window ('"' + $broken + '"') '未判定'
$script:guiPeak = 0
$assets = $incomplete = $reviewed = $failedReviews = 0
foreach ($case in $cases) {
    $file = Join-Path $examples ($case.name + '.unitypackage')
    $before = (Get-FileHash $file).Hash
    $result = node prototype/cli.js --windows $portable $file | ConvertFrom-Json
    if ($LASTEXITCODE -or $result.sha256 -ne $before -or $result.verdict -ne $case.verdict -or
        $result.inspection.incomplete -ne @($result.assets | Where-Object incomplete).Count) {
        throw "Windows CLI mismatch: $($case.name)"
    }
    $findings = @($result.assets | ForEach-Object { $_.findings } | ForEach-Object { $_.id })
    $required = @($case.expect) + @($case.windowsExpect)
    foreach ($id in $required) {
        if ($id -notin $findings) { throw "Missing $id in $($case.name)" }
    }
    if ($case.clean) {
        foreach ($id in $findings) {
            if ($id -notin $required -and $id -notin $case.allow) { throw "Unexpected $id in $($case.name)" }
        }
    }
    $assets += $result.assets.Count
    $incomplete += $result.inspection.incomplete
    $reviewed += $result.inspection.detailed
    # These two inert PE headers intentionally contain no loadable image.
    if ($result.inspection.failed -and $case.name -notin 'disguised-pe','native-plugin') {
        throw 'Unexpected detailed analysis failure'
    }
    $failedReviews += $result.inspection.failed
    Write-Host "Checking $($case.name)"
    Test-Window ('"' + $file + '"') "$($result.verdict) ($($result.assets.Count))"
    if ((Get-FileHash $file).Hash -ne $before) { throw 'Input changed' }
}
if (!$reviewed) { throw 'No integrated Windows analysis completed' }
Write-Host "$($cases.Count) Windows GUI/CLI matches; incomplete: $incomplete/$assets, detailed: $reviewed"
# Cross-check the private scoring mode only against synthetic examples. Do not upload real files.
$aggregate = node prototype/measure.js --local $examples --windows $portable | ConvertFrom-Json
$scoreExit = $LASTEXITCODE
$expectedExit = if ($failedReviews) { 3 } else { 0 }
if ($scoreExit -ne $expectedExit -or $aggregate.failed -ne $failedReviews -or
    $aggregate.analysis -ne 'windows' -or $aggregate.samples -ne $cases.Count -or
    $aggregate.assets -ne $assets -or $aggregate.incomplete -ne $incomplete -or $aggregate.detailed -ne $reviewed -or
    $aggregate.missed -ne 0 -or $aggregate.extra -ne 0 -or $aggregate.wrongVerdict -ne 0 -or $script:guiPeak -le 0) {
    throw 'Private Windows scoring differs from the verified corpus'
}
Write-Host "Local scoring matched; $failedReviews incomplete PE reviews; maximum single GUI process peak working set: $script:guiPeak bytes (no child processes)"
# A Windows runner is a smoke test, not the reference PC. Never publish local paths or source samples.
$stats = node prototype/measure.js --windows $portable --quick | ConvertFrom-Json
if ($LASTEXITCODE -or $stats.environment.analysis -ne 'windows' -or $stats.environment.peakScope -ne 'node-only' -or
    $stats.accuracy.assets -ne $assets -or $stats.accuracy.detailed -ne $reviewed -or
    $stats.accuracy.incomplete -ne $incomplete -or $stats.performance.'script-6'.detailed -ne 6) {
    throw 'Windows benchmark differs from the verified corpus'
}
$stats | ConvertTo-Json -Depth 6
}

# The earlier workflow step checked the signed provenance on the exact main commit.
# Keep this disposable fixture off end-user machines and out of release archives.
if ($Stage -eq 'Update') {
    if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
        $env:GITHUB_REPOSITORY -ne 'hatolife/UnityPackageSecurityGuard' -or
        $env:VERIFIED_MSI_SHA256 -notmatch '^[A-Fa-f0-9]{64}$' -or
        (Get-FileHash -Algorithm SHA256 $msi).Hash -ne $env:VERIFIED_MSI_SHA256) {
        throw 'Hosted runner and verified MSI required'
    }
    if ((Test-Path $exe) -or (Test-Path $service)) { throw 'Expected clean profile' }
    $old = Join-Path $env:RUNNER_TEMP 'prior-version.msi'
    $prior = "0.0.$([int]$env:GITHUB_RUN_NUMBER - 1)"
    $current = "0.0.$env:GITHUB_RUN_NUMBER"
    # Same executable, older synthetic product version: exercises real WiX major upgrades
    # without redistributing anything or downloading a previous release.
    & ./obj/tools/wix.exe build windows/Setup.wxs -arch x64 -culture ja-JP -ext WixToolset.UI.wixext -d "BuildVersion=$prior" -o $old
    if ($LASTEXITCODE) { throw 'Prior version fixture build failed' }
    function Assert-Installed {
        if (!(Test-Path $exe) -or !(Test-Path $service) -or
            (Get-FileHash $exe).Hash -ne (Get-FileHash $portable).Hash) {
            throw 'Upgrade changed installed file or lost the selected OpenWith feature'
        }
    }
    $verified = $msi
    $msi = $old
    Run-Msi '/i' 'ADDLOCAL=Core,OpenWith'
    Assert-Installed
    $msi = $verified
    dotnet run --project tests/windows/Acceptance.csproj --configuration Release
    if ($LASTEXITCODE) { throw 'Verified update and notification acceptance failed' }
    Assert-Installed
    Test-Window '' '簡易検査'
    Run-Msi '/x'
    if ((Test-Path $exe) -or (Test-Path $service)) { throw 'Upgrade cleanup failed' }
    Write-Host "Checked per-user upgrade $prior to $current, feature migration, launch and removal"
}
