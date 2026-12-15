using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;

internal static class Publisher
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct FileInfoData
    {
        public uint Size;
        [MarshalAs(UnmanagedType.LPWStr)] public string Path;
        public IntPtr Handle, Subject;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct TrustData
    {
        public uint Size;
        public IntPtr Policy, Client;
        public uint UIChoice, Revocation, UnionChoice;
        public IntPtr File;
        public uint StateAction;
        public IntPtr State, URL;
        public uint Flags, Context;
        public IntPtr Signature;
    }

    [DllImport("wintrust.dll", ExactSpelling = true)]
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    static extern int WinVerifyTrust(IntPtr window, ref Guid action, ref TrustData data);

    public static void CheckUnity(string path)
    {
        if (string.IsNullOrEmpty(path) || !Path.IsPathFullyQualified(path) ||
            !Path.GetFileName(path).Equals("Unity.exe", StringComparison.OrdinalIgnoreCase) ||
            new Uri(path).IsUnc || !File.Exists(path))
            throw new InvalidDataException("インストール済みのUnity.exeを選択してください。");

        var action = new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
        var file = new FileInfoData { Size=(uint)Marshal.SizeOf<FileInfoData>(), Path=path };
        var buffer = Marshal.AllocHGlobal((int)file.Size);
        Marshal.StructureToPtr(file, buffer, false);
        try
        {
            var data = new TrustData {
                Size=(uint)Marshal.SizeOf<TrustData>(), UIChoice=2, UnionChoice=1,
                File=buffer, Flags=0x1000 // WTD_CACHE_ONLY_URL_RETRIEVAL
            };
            if (WinVerifyTrust(new IntPtr(-1), ref action, ref data) != 0)
                throw new InvalidDataException("Unityのデジタル署名を確認できません。");
            using var cert = X509Certificate.CreateFromSignedFile(path);
            using var signer = X509CertificateLoader.LoadCertificate(cert.GetRawCertData());
            string publisher = signer.GetNameInfo(X509NameType.SimpleName, false);
            if (publisher is not ("Unity Technologies ApS" or "Unity Technologies SF" or "Unity Technologies"))
                throw new InvalidDataException("Unityの発行元を確認できません。");
        }
        finally
        {
            Marshal.DestroyStructure<FileInfoData>(buffer);
            Marshal.FreeHGlobal(buffer);
        }
    }
}
