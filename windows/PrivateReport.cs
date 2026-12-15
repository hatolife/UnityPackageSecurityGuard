using System.Diagnostics;
using System.Net.Http;
using System.Text.Json;

internal static class PrivateReport
{
    internal static async Task Open(Form owner)
    {
        const string repo = "hatolife/UnityPackageSecurityGuard";
        if (MessageBox.Show(owner,
            "GitHubに接続し、非公開報告の受付状況を確認します。検査内容は送信しません。\n" +
            "受付中の場合はブラウザーで報告フォームを開きます。購入素材、個人情報や秘密情報は添付しないでください。",
            "非公開報告", MessageBoxButtons.OKCancel, MessageBoxIcon.Information,
            MessageBoxDefaultButton.Button2) != DialogResult.OK) return;
        using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("UnityPackageSecurityGuard/1");
        var status = await client.GetStringAsync($"https://api.github.com/repos/{repo}/private-vulnerability-reporting");
        using var result = JsonDocument.Parse(status);
        if (!result.RootElement.GetProperty("enabled").GetBoolean())
            throw new InvalidOperationException("非公開窓口はまだ開設されていません。機密情報は公開Issueに投稿しないでください。");
        Process.Start(new ProcessStartInfo($"https://github.com/{repo}/security/advisories/new") { UseShellExecute = true });
    }
}
