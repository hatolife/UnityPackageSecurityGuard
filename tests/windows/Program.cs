using System.Diagnostics;
using System.Security.Cryptography;
using System.Runtime.InteropServices;
using System.Text;
using Result = UpdateInstaller.Outcome;

// This harness is never shipped and has no production command-line switch.
// The update input comes from the previously verified workflow step, not the user.
internal static class Acceptance
{
    static void Require(bool ok, string reason)
    {
        if (!ok) throw new InvalidOperationException(reason);
    }

    // Per-user MSI registration need not create a conventional HKCU Uninstall key.
    // Ask Windows Installer for the installed product family rather than inferring from ARP.
    [DllImport("msi.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern uint MsiEnumRelatedProductsW(string upgradeCode, uint reserved, uint index, StringBuilder product);

    [DllImport("msi.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern uint MsiGetProductInfoW(string product, string property, StringBuilder value, ref uint size);

    static string CheckVersion(int number)
    {
        const string family = "{4BE79E51-8629-4DDE-9333-1D4BB6D81BEC}";
        const uint NoMoreItems = 259;
        var code = new StringBuilder(39);
        Require(MsiEnumRelatedProductsW(family, 0, 0, code) == 0, "Installed product not found");
        Require(MsiEnumRelatedProductsW(family, 0, 1, new StringBuilder(39)) == NoMoreItems,
            "Unexpected extra installed product");
        uint length = 64;
        var version = new StringBuilder((int)length);
        Require(MsiGetProductInfoW(code.ToString(), "VersionString", version, ref length) == 0,
            "Cannot read the installed MSI version");
        var found = Version.Parse(version.ToString());
        Require(found.Major == 0 && found.Minor == 0 && found.Build == number && found.Revision <= 0,
            $"Installed version {found}, expected 0.0.{number}");
        Console.WriteLine($"Windows Installer reports exactly one product at version {found}");
        return code.ToString();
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
        int number = int.Parse(Environment.GetEnvironmentVariable("GITHUB_RUN_NUMBER")!);
        string previous = CheckVersion(number - 1);
        Upgrade(msi);
        Require(CheckVersion(number) != previous, "Expected a major upgrade with a new product code");
        return 0;
    }
}
