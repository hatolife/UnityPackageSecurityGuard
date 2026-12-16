using System.Diagnostics;

internal static class UpdateInstaller
{
    internal enum Outcome { Installed, Restart, Cancelled, Failed }

    internal static Outcome Classify(int exitCode) => exitCode switch {
        0 => Outcome.Installed,
        1641 or 3010 => Outcome.Restart,
        1602 => Outcome.Cancelled,
        _ => Outcome.Failed
    };

    internal static ProcessStartInfo Installer(string path)
    {
        var command = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "msiexec.exe")) {
            UseShellExecute=false, WorkingDirectory=Environment.SystemDirectory
        };
        command.ArgumentList.Add("/i");
        command.ArgumentList.Add(path);
        command.ArgumentList.Add("/norestart");
        return command;
    }

    static string GitHubCli => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "GitHub CLI", "gh.exe");

    internal static ProcessStartInfo Verifier(string path)
    {
        const string repo = "hatolife/UnityPackageSecurityGuard";
        var check = new ProcessStartInfo(GitHubCli) {
            UseShellExecute=false, CreateNoWindow=true, WorkingDirectory=Environment.SystemDirectory
        };
        foreach (var arg in new[] {"attestation","verify",path,"--repo",repo,
            "--signer-workflow",repo+"/.github/workflows/windows.yml","--source-ref","refs/heads/main",
            "--deny-self-hosted-runners"}) check.ArgumentList.Add(arg);
        check.Environment["GH_PROMPT_DISABLED"] = "1";
        return check;
    }

    internal static void RequireVerified(int code)
    {
        if (code != 0) throw new InvalidDataException("公式ビルドの署名を確認できません。接続とGitHub CLIの設定を確認してください。");
    }

    public static async Task Verify(Form owner)
    {
        if (!File.Exists(GitHubCli))
            throw new InvalidOperationException("更新の検証にはGitHub CLIが必要です。GitHub CLIを標準の場所にインストールしてください。");
        using var pick = new OpenFileDialog { Filter="更新用MSI|UnityPackageSecurityGuard.msi",
            Title="公式のInstaller ZIPを展開して、MSIを選択してください" };
        if (pick.ShowDialog(owner) != DialogResult.OK) return;
        if (new Uri(pick.FileName).IsUnc || Path.GetFileName(pick.FileName) != "UnityPackageSecurityGuard.msi")
            throw new InvalidDataException("ローカルのUnityPackageSecurityGuard.msiを選択してください。");
        if (MessageBox.Show(owner, "GitHubに接続し、選択したMSIのハッシュでビルド来歴の署名を確認します。続行しますか？",
            "更新の検証", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        using var locked = File.OpenRead(pick.FileName);
        var check = Verifier(pick.FileName);
        using var process = Process.Start(check)!;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        try { await process.WaitForExitAsync(timeout.Token); }
        catch (OperationCanceledException) { process.Kill(); throw new TimeoutException("署名の確認がタイムアウトしました。"); }
        RequireVerified(process.ExitCode);
        if (owner.IsDisposed || MessageBox.Show(owner, "公式ビルドの署名を確認しました。MSIを開きますか？ 更新中は画面を閉じます。",
            "更新", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        var install = Installer(pick.FileName);
        using var installer = Process.Start(install)!;
        owner.Hide();
        try
        {
            await installer.WaitForExitAsync();
            if (owner.IsDisposed) return;
            switch (Classify(installer.ExitCode))
            {
                case Outcome.Installed:
                    owner.Close();
                    return;
                case Outcome.Restart:
                    MessageBox.Show(owner, "更新を完了するにはWindowsの再起動が必要です。", "更新");
                    owner.Close();
                    return;
                case Outcome.Cancelled:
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
