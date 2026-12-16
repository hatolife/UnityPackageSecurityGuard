using System.Diagnostics;

// A running Editor may accept the file and let the forwarding process exit
// immediately. Do not dispose the tray icon before Windows can show the notice.
internal static class HandoffNotice
{
    internal const int MinimumLifetime = 4000;
    internal const string Message = "Unityにファイルを渡しました。取り込みはUnityで確認してください。";

    internal static async Task WhileRunning(Process process)
    {
        const string product = "UnityPackageSecurityGuard";
        using var icon = new NotifyIcon { Icon=SystemIcons.Information, Text=product, Visible=true };
        icon.ShowBalloonTip(MinimumLifetime, product, Message, ToolTipIcon.Info);
        var minimum = Task.Delay(MinimumLifetime);
        await process.WaitForExitAsync();
        if (process.ExitCode != 0) throw new InvalidOperationException("Unityが異常終了しました。");
        await minimum;
    }
}
