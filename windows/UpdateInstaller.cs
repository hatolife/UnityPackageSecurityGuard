using System.Diagnostics;

internal static class UpdateInstaller
{
    public static async Task Verify(Form owner)
    {
        const string repo = "hatolife/UnityPackageSecurityGuard";
        var gh = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "GitHub CLI", "gh.exe");
        if (!File.Exists(gh))
            throw new InvalidOperationException("更新の検証にはGitHub CLIが必要です。GitHub CLIを標準の場所にインストールしてください。");
        using var pick = new OpenFileDialog { Filter="更新用MSI|UnityPackageSecurityGuard.msi",
            Title="公式のInstaller ZIPを展開して、MSIを選択してください" };
        if (pick.ShowDialog(owner) != DialogResult.OK) return;
        if (new Uri(pick.FileName).IsUnc || Path.GetFileName(pick.FileName) != "UnityPackageSecurityGuard.msi")
            throw new InvalidDataException("ローカルのUnityPackageSecurityGuard.msiを選択してください。");
        if (MessageBox.Show(owner, "GitHubに接続し、選択したMSIのハッシュでビルド来歴の署名を確認します。続行しますか？",
            "更新の検証", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        using var locked = File.OpenRead(pick.FileName);
        var check = new ProcessStartInfo(gh) {
            UseShellExecute=false, CreateNoWindow=true, WorkingDirectory=Environment.SystemDirectory
        };
        foreach (var arg in new[] {"attestation","verify",pick.FileName,"--repo",repo,
            "--signer-workflow",repo+"/.github/workflows/windows.yml","--source-ref","refs/heads/main",
            "--deny-self-hosted-runners"}) check.ArgumentList.Add(arg);
        check.Environment["GH_PROMPT_DISABLED"] = "1";
        using var process = Process.Start(check)!;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        try { await process.WaitForExitAsync(timeout.Token); }
        catch (OperationCanceledException) { process.Kill(); throw new TimeoutException("署名の確認がタイムアウトしました。"); }
        if (process.ExitCode != 0) throw new InvalidDataException("公式ビルドの署名を確認できません。接続とGitHub CLIの設定を確認してください。");
        if (owner.IsDisposed || MessageBox.Show(owner, "公式ビルドの署名を確認しました。MSIを開きますか？ 更新中は画面を閉じます。",
            "更新", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        var install = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"msiexec.exe")) { UseShellExecute=false };
        install.ArgumentList.Add("/i");
        install.ArgumentList.Add(pick.FileName);
        using var installer = Process.Start(install)!;
        owner.Hide();
        try
        {
            await installer.WaitForExitAsync();
            if (owner.IsDisposed) return;
            switch (installer.ExitCode)
            {
                case 0:
                    owner.Close();
                    return;
                case 1641:
                case 3010:
                    MessageBox.Show(owner, "更新を完了するにはWindowsの再起動が必要です。", "更新");
                    owner.Close();
                    return;
                case 1602:
                    return; // The operator canceled setup.
                default:
                    throw new InvalidOperationException($"更新に失敗しました（Windows Installer: {installer.ExitCode}）。");
            }
        }
        finally
        {
            if (!owner.IsDisposed) owner.Show();
        }
    }
}
