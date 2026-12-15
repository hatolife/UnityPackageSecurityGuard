$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/.."
$stamp = [DateTime]::UtcNow.ToString('yyyyMMddHHmmss')
$env:DOTNET_CLI_UI_LANGUAGE = 'en'
node prototype/build.js
if ($LASTEXITCODE) { throw 'HTML build failed' }
dotnet restore windows
if ($LASTEXITCODE) { throw 'Restore failed' }
$packages = "$HOME/.nuget/packages"
$sdk = "$packages/microsoft.web.webview2/1.0.3537.50"
$runtime = Get-ChildItem "$packages/microsoft.netcore.app.runtime.win-x64" -Directory | Select-Object -First 1
$notices = @('Microsoft.Web.WebView2 1.0.3537.50', (Get-Content "$sdk/LICENSE.txt" -Raw),
    (Get-Content "$sdk/NOTICE.txt" -Raw), ".NET $($runtime.Name)",
    (Get-Content "$runtime/LICENSE.TXT" -Raw), (Get-Content "$runtime/THIRD-PARTY-NOTICES.TXT" -Raw))
$notices | Set-Content windows/licenses.txt -Encoding utf8
dotnet publish windows -c Release --no-restore -o dist
if ($LASTEXITCODE) { throw 'Publish failed' }
$compiler = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
if (!(Test-Path $compiler)) { choco install innosetup --version=6.4.3 -y --no-progress }
& $compiler "/DBuildStamp=$stamp" windows/Setup.iss
if ($LASTEXITCODE) { throw 'Setup build failed' }
Copy-Item windows/licenses.txt dist/
Get-ChildItem dist/*.exe | ForEach-Object {
    $hash = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $($_.Name)"
} | Set-Content dist/SHA256SUMS.txt -Encoding ascii
