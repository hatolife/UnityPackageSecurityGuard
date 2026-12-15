using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System.Text;

internal static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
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

internal sealed class GuardWindow : Form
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
        ClientSize = new Size(1100, 820);
        MinimumSize = new Size(420, 480);
        Controls.Add(view);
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
            browser.Settings.IsWebMessageEnabled = false;
            browser.Settings.AreDefaultContextMenusEnabled = false;
            browser.Settings.IsStatusBarEnabled = false;
            browser.NewWindowRequested += (_, e) => e.Handled = true;
            browser.NavigationStarting += (_, e) => e.Cancel = e.Uri != Home;
            browser.DocumentTitleChanged += (_, _) => Text = browser.DocumentTitle + " — " + Product;
            browser.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            browser.WebResourceRequested += (_, e) =>
            {
                if (e.Request.Uri.StartsWith("blob:") || e.Request.Uri.StartsWith("data:")) return;
                try
                {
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
          document.title = result ? result.verdict + ' (' + result.assets.length + ')' : '未判定';
        }).catch(() => {
          choose.disabled = false;
          statusLine.textContent = '未判定　読み込めません。ファイルを選び直してください。';
        });
        </script>
        """;
}
