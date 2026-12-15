$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/.."
$buildVersion = "0.0.$env:GITHUB_RUN_NUMBER"
$env:DOTNET_CLI_UI_LANGUAGE = 'en'
node prototype/build.js
if ($LASTEXITCODE) { throw 'HTML build failed' }
dotnet restore windows
if ($LASTEXITCODE) { throw 'Restore failed' }
$packages = "$HOME/.nuget/packages"
$sdk = "$packages/microsoft.web.webview2/1.0.3537.50"
$runtime = Get-ChildItem "$packages/microsoft.netcore.app.runtime.win-x64" -Directory | Select-Object -First 1
$notices = @('Microsoft.CodeAnalysis.Common and CSharp 5.0.0 (dotnet/roslyn)', (Get-Content windows/Roslyn-LICENSE.txt -Raw), 'Microsoft.Web.WebView2 1.0.3537.50', (Get-Content "$sdk/LICENSE.txt" -Raw),
    (Get-Content "$sdk/NOTICE.txt" -Raw), ".NET $($runtime.Name)",
    (Get-Content "$runtime/LICENSE.TXT" -Raw), (Get-Content "$runtime/THIRD-PARTY-NOTICES.TXT" -Raw))
$notices | Set-Content windows/licenses.txt -Encoding utf8
dotnet publish windows -c Release --no-restore -o dist
if ($LASTEXITCODE) { throw 'Publish failed' }
$wixVersion = '4.0.6'
dotnet tool install wix --tool-path ./obj/tools --version $wixVersion
if ($LASTEXITCODE) { throw 'WiX install failed' }
$wix = './obj/tools/wix.exe'
& $wix extension add "WixToolset.UI.wixext/$wixVersion"
if ($LASTEXITCODE) { throw 'WiX UI install failed' }
& $wix build windows/Setup.wxs -arch x64 -culture ja-JP -ext WixToolset.UI.wixext -d "BuildVersion=$buildVersion" -o dist/UnityPackageSecurityGuard.msi
if ($LASTEXITCODE) { throw 'MSI build failed' }

foreach ($kind in 'Portable','Installer') {
    $ext = if ($kind -eq 'Portable') { 'exe' } else { 'msi' }
    $files = @("dist/UnityPackageSecurityGuard.$ext", 'windows/licenses.txt')
    Compress-Archive -LiteralPath $files -DestinationPath "dist/UnityPackageSecurityGuard-$kind-x64.zip" -Force
}
Get-ChildItem dist/*.zip | ForEach-Object {
    $hash = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $($_.Name)"
} | Set-Content dist/SHA256SUMS.txt -Encoding ascii
