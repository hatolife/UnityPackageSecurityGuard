#define App "UnityPackageSecurityGuard"
[Setup]
AppId=hatolife.UnityPackageSecurityGuard
AppName={#App}
AppVersion={#BuildStamp}
DefaultDirName={localappdata}\Programs\{#App}
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
UninstallDisplayIcon={app}\{#App}.exe
OutputDir=..\dist
OutputBaseFilename={#App}-Setup
ChangesAssociations=yes
WizardStyle=modern
UsePreviousTasks=no
Compression=lzma2/fast

[Languages]
Name: "japanese"; MessagesFile: "compiler:Languages\Japanese.isl"

[Tasks]
Name: "associate"; Description: ".unitypackage の候補に登録し、既定のアプリ設定を開く（Windowsで選択が必要です）"; Flags: unchecked

[Files]
Source: "..\dist\{#App}.exe"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{userprograms}\{#App}"; Filename: "{app}\{#App}.exe"

[Registry]
Root: HKCU; Subkey: "Software\Classes\Hatolife.UPSG.Package"; ValueType: string; ValueData: "Unity Package"; Flags: uninsdeletekey; Tasks: associate
Root: HKCU; Subkey: "Software\Classes\Hatolife.UPSG.Package\shell\open\command"; ValueType: string; ValueData: """{app}\{#App}.exe"" ""%1"""; Tasks: associate
Root: HKCU; Subkey: "Software\Classes\.unitypackage\OpenWithProgids"; ValueName: "Hatolife.UPSG.Package"; ValueType: string; ValueData: ""; Flags: uninsdeletevalue; Tasks: associate
Root: HKCU; Subkey: "Software\Hatolife\UPSG\Capabilities"; ValueName: "ApplicationName"; ValueType: string; ValueData: "{#App}"; Flags: uninsdeletekey; Tasks: associate
Root: HKCU; Subkey: "Software\Hatolife\UPSG\Capabilities"; ValueName: "ApplicationDescription"; ValueType: string; ValueData: "UnityPackage の簡易検査"; Tasks: associate
Root: HKCU; Subkey: "Software\Hatolife\UPSG\Capabilities\FileAssociations"; ValueName: ".unitypackage"; ValueType: string; ValueData: "Hatolife.UPSG.Package"; Tasks: associate
Root: HKCU; Subkey: "Software\RegisteredApplications"; ValueName: "{#App}"; ValueType: string; ValueData: "Software\Hatolife\UPSG\Capabilities"; Flags: uninsdeletevalue; Tasks: associate

[Run]
Filename: "ms-settings:defaultapps"; Flags: shellexec nowait skipifsilent; Tasks: associate
