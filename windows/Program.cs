using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System.Text;

internal static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        if (args is ["--review", "cs" or "pe"]) { StaticReview.Worker(args[1]); return; }
        ApplicationConfiguration.Initialize();
        Application.SetColorMode(SystemColorMode.System);
        try
        {
            if (args.Length > 1)
                throw new ArgumentException("一度に1つのファイルを指定してください。");
            using var window = new GuardWindow(args.FirstOrDefault());
            Application.Run(window);
        }
        catch (Exception ex)
        {
            MessageBox.Show(ex.Message, "UnityPackageSecurityGuard", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}

internal sealed partial class GuardWindow : Form
{
    const string Home = "https://guard.invalid/";
    const string Product = "UnityPackageSecurityGuard";
    readonly WebView2 view = new() { Dock = DockStyle.Fill };
    readonly string? input;

    public GuardWindow(string? argument)
    {
        if (argument != null)
        {
            input = Path.GetFullPath(argument);
            if (Path.GetExtension(input).ToLowerInvariant() != ".unitypackage" ||
                new Uri(input).IsUnc || !File.Exists(input))
                throw new ArgumentException("ローカルの .unitypackage ファイルを指定してください。");
            if (new FileInfo(input).Length > 128L * 1024 * 1024)
                throw new ArgumentException("入力上限は128 MiBです。");
        }
        Text = Product;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = LogicalToDeviceUnits(new Size(760, 560));
        MinimumSize = new Size(420, 480);
        Controls.Add(view);
        AddCommands();
        Shown += Start;
    }

    static string ReadResource(string name)
    {
        using var stream = typeof(GuardWindow).Assembly.GetManifestResourceStream(name)!;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    async void Start(object? sender, EventArgs args)
    {
        try
        {
            var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                Product, "WebView2");
            var env = await CoreWebView2Environment.CreateAsync(null, profile);
            await view.EnsureCoreWebView2Async(env);
            var browser = view.CoreWebView2;
            browser.Settings.AreHostObjectsAllowed = false;
            browser.Settings.IsWebMessageEnabled = input != null;
            browser.Settings.AreDevToolsEnabled = false;
            browser.WebMessageReceived += async (_, message) =>
            {
                if (message.Source != Home || !waiting) return;
                try { await AcceptResult(message.TryGetWebMessageAsString()); }
                catch { waiting = false; Reveal(); }
            };
            browser.Settings.AreDefaultContextMenusEnabled = false;
            browser.Settings.IsStatusBarEnabled = false;
            browser.NewWindowRequested += (_, e) => e.Handled = true;
            browser.NavigationStarting += (_, e) => e.Cancel = e.Uri != Home;
            browser.DocumentTitleChanged += (_, _) => Text = browser.DocumentTitle;
            browser.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            browser.WebResourceRequested += async (_, e) =>
            {
                if (e.Request.Uri.StartsWith("blob:") || e.Request.Uri.StartsWith("data:")) return;
                try
                {
                    if (e.Request.Method == "POST" && (e.Request.Uri == Home + "review/cs" || e.Request.Uri == Home + "review/pe"))
                    {
                        using var deferral = e.GetDeferral();
                        try
                        {
                            var content = e.Request.Content;
                            using var buffer = new MemoryStream();
                            byte[] block = new byte[65536];
                            int n;
                            while ((n = content.Read(block, 0, block.Length)) != 0)
                            {
                                if (buffer.Length + n > 8 * 1024 * 1024) throw new InvalidDataException();
                                buffer.Write(block, 0, n);
                            }
                            var output = await StaticReview.Run(e.Request.Uri.EndsWith("/cs") ? "cs" : "pe", buffer.ToArray());
                            e.Response = env.CreateWebResourceResponse(new MemoryStream(output), 200, "OK",
                                "Content-Type: application/json\r\nCache-Control: no-store");
                        }
                        catch { e.Response = env.CreateWebResourceResponse(null, 422, "Unavailable", ""); }
                        return;
                    }
                    if (e.Request.Uri == Home)
                    {
                        var html = ReadResource("app.html")
                            .Replace("connect-src 'none'", "connect-src 'self'")
                            .Replace("</main>", "<details><summary>ライセンス</summary><pre style='white-space:pre-wrap;overflow-wrap:anywhere'>" +
                                System.Net.WebUtility.HtmlEncode(ReadResource("licenses.txt")) + "</pre></details></main>");
                        if (input != null)
                            html = html.Replace("</html>", Startup + "</html>");
                        e.Response = env.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(html)),
                            200, "OK", "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store");
                        return;
                    }
                    if (input != null && e.Request.Uri == Home + "input" && e.Request.Method == "GET")
                    {
                        // WebView2 owns the response stream. No server or temporary package copy.
                        var stream = File.OpenRead(input);
                        if (stream.Length <= 128L * 1024 * 1024)
                        {
                            e.Response = env.CreateWebResourceResponse(stream, 200, "OK",
                                "Content-Type: application/octet-stream\r\nCache-Control: no-store\r\nX-Input-Name: " +
                                Uri.EscapeDataString(Path.GetFileName(input)));
                            return;
                        }
                        stream.Dispose();
                    }
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
                e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "");
            };
            browser.Navigate(Home);
        }
        catch (Exception ex)
        {
            if (IsDisposed) return;
            Reveal();
            MessageBox.Show("画面を開けません。Microsoft Edge WebView2 Runtime を確認してください。\n" +
                ex.Message, Product, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    const string Startup = """
        <script>
        choose.disabled = true;
        statusLine.textContent = '指定ファイルを読み込み中…';
        fetch('/input').then(async response => {
          if (!response.ok) throw Error();
          const file = new File([await response.blob()],
            decodeURIComponent(response.headers.get('X-Input-Name')));
          choose.disabled = false;
          await run(file);
          const approved = previous === file && result?.complete === true &&
            result.verdict === '問題未検出' && result.flagged === 0;
          window.chrome.webview.postMessage(approved ? result.sha256 : 'blocked');
        }).catch(() => {
          choose.disabled = false;
          window.chrome.webview.postMessage('blocked');
          statusLine.textContent = '未判定　読み込めません。ファイルを選び直してください。';
        });
        </script>
        """;
}
