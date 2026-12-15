using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;

internal sealed record Preferences(string Editor = "", bool Automatic = false, bool Quiet = false)
{
    internal static readonly string Root = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "UnityPackageSecurityGuard");
    static string Filename => Path.Combine(Root, "settings.json");

    public static Preferences Read()
    {
        try { return JsonSerializer.Deserialize<Preferences>(File.ReadAllText(Filename)) ?? new(); }
        catch { return new(); }
    }

    public void Save()
    {
        Directory.CreateDirectory(Root);
        var temp = Path.Combine(Root, Path.GetRandomFileName());
        File.WriteAllText(temp, JsonSerializer.Serialize(this));
        File.Move(temp, Filename, true);
    }
}

internal sealed partial class GuardWindow
{
    Preferences settings = Preferences.Read();
    bool waiting;
    bool launching;
    readonly System.Windows.Forms.Timer watchdog = new() { Interval = 75000 };

    // A crash can leave verified copies behind. Copies in use stay locked by their owner.
    static void CleanHandoff()
    {
        try
        {
            var folder = new DirectoryInfo(Path.Combine(Preferences.Root, "Handoff"));
            if (!folder.Exists || folder.LinkTarget != null) return;
            foreach (var file in folder.GetFiles("*.unitypackage"))
                if (Guid.TryParseExact(Path.GetFileNameWithoutExtension(file.Name), "N", out _) && file.LastWriteTimeUtc < DateTime.UtcNow.AddDays(-1))
                    try { file.Delete(); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    void Reveal()
    {
        watchdog.Stop();
        ShowInTaskbar = true;
        Opacity = 1;
    }

    void Configure()
    {
        using var dialog = new Form {
            Text = "Unity連携", StartPosition = FormStartPosition.CenterParent,
            AutoScaleDimensions = new SizeF(96, 96), AutoScaleMode = AutoScaleMode.Dpi,
            AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink,
            FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false
        };
        var grid = new TableLayoutPanel {
            Dock = DockStyle.Fill, AutoSize = true, Padding = new Padding(12), ColumnCount = 2
        };
        grid.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        grid.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
        void Row(Control control, int row)
        {
            grid.Controls.Add(control, 0, row);
            grid.SetColumnSpan(control, 2);
        }
        var editor = new TextBox { Dock=DockStyle.Fill, MinimumSize=new Size(280, 0),
            AccessibleName="起動するUnity Editor", ReadOnly=true, Text=settings.Editor, TabIndex=1 };
        var browse = new Button { AutoSize=true, TabIndex=2, Text="選択(&B)" };
        var auto = new CheckBox { AutoSize=true, TabIndex=3, Checked=settings.Automatic,
            Text="ファイル引数で起動し、問題未検出なら確認なしでUnityを開く(&A)" };
        var quiet = new CheckBox { AutoSize=true, TabIndex=4, Enabled=auto.Checked,
            Checked=settings.Quiet && auto.Checked, Text="検査中は画面を出さず、正常時は通知のみ(&Q)" };
        auto.CheckedChanged += (_, _) => {
            quiet.Enabled = auto.Checked;
            if (!auto.Checked) quiet.Checked = false;
        };
        browse.Click += (_, _) => {
            using var pick = new OpenFileDialog { Filter="Unity Editor|Unity.exe", Title="Unity.exe を選択" };
            if (pick.ShowDialog(dialog) == DialogResult.OK) editor.Text = pick.FileName;
        };
        var save = new Button { AutoSize=true, Text="保存(&S)", DialogResult=DialogResult.OK };
        var cancel = new Button { AutoSize=true, Text="キャンセル", DialogResult=DialogResult.Cancel };
        dialog.CancelButton = cancel;
        Row(new Label { AutoSize=true, Text="起動するUnity Editor（署名を確認します）" }, 0);
        grid.Controls.Add(editor, 0, 1);
        grid.Controls.Add(browse, 1, 1);
        Row(auto, 2);
        Row(quiet, 3);
        Row(new Label { AutoSize=true, Text="注意・危険・失敗時は画面を表示します。\nUnityでの取り込み確認は残ります。" }, 4);
        var buttons = new FlowLayoutPanel { AutoSize=true, Anchor=AnchorStyles.Right, TabIndex=5 };
        buttons.Controls.AddRange([save, cancel]);
        Row(buttons, 5);
        dialog.Controls.Add(grid);
        if (dialog.ShowDialog(this) != DialogResult.OK) return;
        var next = new Preferences(editor.Text, auto.Checked, quiet.Checked && auto.Checked);
        if (next.Editor.Length != 0 || next.Automatic) Publisher.CheckUnity(next.Editor);
        next.Save();
        settings = next;
    }

    void AddCommands()
    {
        var menu = new MenuStrip();
        menu.Items.Add("Unity連携(&U)", null, (_, _) => {
            try { Configure(); }
            catch (Exception e) { MessageBox.Show(this, e.Message, Product); }
        });
        menu.Items.Add("更新を検証(&V)", null, async (_, _) => {
            try { await UpdateInstaller.Verify(this); }
            catch (Exception e) { MessageBox.Show(this, e.Message, "更新を中止しました"); }
        });
        menu.Items.Add("非公開報告(&R)", null, async (_, _) => {
            try { await PrivateReport.Open(this); }
            catch (Exception e) { MessageBox.Show(this, e.Message, "報告フォームを開けません"); }
        });
        MainMenuStrip = menu;
        Controls.Add(menu);
        CleanHandoff();
        waiting = input != null;
        if (waiting && settings.Automatic && settings.Quiet && !string.IsNullOrEmpty(settings.Editor))
        {
            ShowInTaskbar = false;
            Opacity = 0;
            watchdog.Tick += (_, _) => { waiting = false; Reveal(); };
            watchdog.Start();
        }
        FormClosed += (_, _) => watchdog.Dispose();
        FormClosing += (_, e) => { if (launching && e.CloseReason == CloseReason.UserClosing) { Hide(); e.Cancel = true; } };
    }

    async Task AcceptResult(string message)
    {
        if (!waiting || input == null) return;
        waiting = false;
        watchdog.Stop();
        if (message.Length != 64 || !message.All(Uri.IsHexDigit)) { Reveal(); return; }

        string? snapshot = null;
        try
        {
            bool automatic = settings.Automatic;
            if (!automatic || string.IsNullOrEmpty(settings.Editor))
            {
                Reveal();
                if (MessageBox.Show(this, "対応データの検査で問題は見つかりませんでした。安全性は保証できません。\nUnityで開きますか？",
                    Product, MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
                if (string.IsNullOrEmpty(settings.Editor)) Configure();
                if (string.IsNullOrEmpty(settings.Editor)) return;
            }
            var editor = settings.Editor;
            using var editorLock = File.OpenRead(editor);
            Publisher.CheckUnity(editor);
            var directory = Directory.CreateDirectory(Path.Combine(Preferences.Root, "Handoff"));
            var path = Path.Combine(directory.FullName, Guid.NewGuid().ToString("N") + ".unitypackage");
            using (var source = File.OpenRead(input))
            using (var dest = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                snapshot = path;
                if (source.Length > 128L * 1024 * 1024) throw new InvalidDataException("入力上限を超えました。");
                await source.CopyToAsync(dest);
            }
            // Hold a read-only sharing lock from digest verification until the Editor exits.
            using var locked = File.OpenRead(snapshot);
            var digest = await SHA256.HashDataAsync(locked);
            if (!CryptographicOperations.FixedTimeEquals(digest, Convert.FromHexString(message)))
                throw new InvalidDataException("検査後に内容が変わりました。選び直してください。");
            if (IsDisposed) return;
            var info = new ProcessStartInfo(editor) { UseShellExecute=false, WorkingDirectory=Path.GetDirectoryName(editor)! };
            info.ArgumentList.Add("-openfile");
            info.ArgumentList.Add(snapshot);
            using var process = Process.Start(info) ?? throw new InvalidOperationException("Unityを起動できません。");
            launching = true;
            Hide();
            using var icon = new NotifyIcon { Icon=SystemIcons.Information, Text=Product, Visible=true };
            icon.ShowBalloonTip(4000, Product, "Unityにファイルを渡しました。取り込みはUnityで確認してください。", ToolTipIcon.Info);
            await process.WaitForExitAsync();
            launching = false;
            if (process.ExitCode != 0) throw new InvalidOperationException("Unityが異常終了しました。");
            Close();
        }
        catch (Exception ex)
        {
            launching = false;
            if (!IsDisposed)
            {
                Reveal();
                Show();
                MessageBox.Show(this, ex.Message, "Unity連携を中止しました");
            }
        }
        finally
        {
            if (snapshot != null)
                try { File.Delete(snapshot); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    }
}
