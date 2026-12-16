using System.Diagnostics;
using System.Security.Cryptography;
using Result = UpdateInstaller.Outcome;

// This harness is never shipped and has no production command-line switch.
// The update input comes from the previously verified workflow step, not the user.
internal static class Acceptance
{
    static void Require(bool ok, string reason)
    {
        if (!ok) throw new InvalidOperationException(reason);
    }

    static void CheckCommands(string msi)
    {
        var check = UpdateInstaller.Verifier(msi);
        const string repo = "hatolife/UnityPackageSecurityGuard";
        Require(!check.UseShellExecute && check.Environment["GH_PROMPT_DISABLED"] == "1" &&
            check.ArgumentList.SequenceEqual(new[] { "attestation", "verify", msi, "--repo", repo,
                "--signer-workflow", repo + "/.github/workflows/windows.yml", "--source-ref", "refs/heads/main",
                "--deny-self-hosted-runners" }), "Unexpected verification scope");
        UpdateInstaller.RequireVerified(0);
        foreach (var failure in new[] { 1, 2, -1 })
        {
            try { UpdateInstaller.RequireVerified(failure); }
            catch (InvalidDataException) { continue; }
            throw new InvalidDataException("Failed verification was accepted");
        }
        foreach (var (exit, expected) in new[] { (0, Result.Installed), (1602, Result.Cancelled),
            (1603, Result.Failed), (1641, Result.Restart), (3010, Result.Restart), (-1, Result.Failed) })
            Require(UpdateInstaller.Classify(exit) == expected, "Unexpected installer outcome");
        Console.WriteLine("Update verification scope, rejected signatures and six installer outcomes passed");
    }

    static void Upgrade(string msi)
    {
        using var locked = File.OpenRead(msi);
        var expected = Convert.FromHexString(Environment.GetEnvironmentVariable("VERIFIED_MSI_SHA256") ?? "");
        Require(expected.Length == 32 && CryptographicOperations.FixedTimeEquals(
            SHA256.HashData(locked), expected), "Different from attested MSI");
        var install = UpdateInstaller.Installer(msi);
        Require(!install.UseShellExecute && install.FileName == Path.Combine(Environment.SystemDirectory, "msiexec.exe")
            && install.ArgumentList.SequenceEqual(new[] { "/i", msi, "/norestart" }), "Unexpected installer command");
        // Suppress UI only for a fresh hosted CI runner. The application always asks the user.
        install.ArgumentList.Add("/qn");
        using var process = Process.Start(install) ?? throw new InvalidOperationException("Installer launch failed");
        Require(process.WaitForExit(120000), "Update timed out");
        Require(UpdateInstaller.Classify(process.ExitCode) == Result.Installed, $"Update failed: {process.ExitCode}");
        Console.WriteLine("Installed the hash-matched, attested MSI using production installer arguments");
    }

    static void TestNotice()
    {
        using var host = new Form { Opacity=0, ShowInTaskbar=false };
        Exception? failure = null;
        async void OnShown(object? sender, EventArgs e)
        {
            host.Shown -= OnShown;
            try
            {
                // Only a short-lived copy of this harness is launched; no Editor, no user asset.
                var child = new ProcessStartInfo(Environment.ProcessPath!) { UseShellExecute=false, CreateNoWindow=true };
                child.ArgumentList.Add("--forwarded");
                using var fast = Process.Start(child) ?? throw new InvalidOperationException("Test child failed");
                var watch = Stopwatch.StartNew();
                await HandoffNotice.WhileRunning(fast);
                Require(watch.ElapsedMilliseconds >= HandoffNotice.MinimumLifetime - 100, "Tray icon vanished early");
                Console.WriteLine("Windows notification requested; icon lifetime held after a fast exit (not a visual test)");
            }
            catch (Exception ex) { failure = ex; }
            finally { host.Close(); }
        }
        host.Shown += OnShown;
        Application.Run(host);
        if (failure != null) throw failure;
    }

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--forwarded") return 0;
        Require(Environment.GetEnvironmentVariable("GITHUB_ACTIONS") == "true" &&
            Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT") == "github-hosted", "Hosted runner required");
        var msi = Path.GetFullPath(Path.Combine(Environment.GetEnvironmentVariable("RUNNER_TEMP")!,
            "Installer", "UnityPackageSecurityGuard.msi"));
        CheckCommands(msi);
        TestNotice();
        Upgrade(msi);
        return 0;
    }
}
