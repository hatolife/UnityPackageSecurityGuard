using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using System.Diagnostics;
using System.Reflection;
using System.Reflection.Emit;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;
using System.Text;
using System.Text.Json;

// Only read syntax, metadata and method bodies. Never load an input assembly.
internal sealed class StaticReview
{
    readonly List<object> findings = new();
    readonly HashSet<string> seen = new();
    void Add(string id, string reason, int? line = null)
    {
        if (findings.Count < 32 && seen.Add(reason))
            findings.Add(new { id, reason, line });
    }

    static string? Capability(string symbol) => symbol switch
    {
        "Start" or "ShellExecute" or "CreateProcess" => "外部起動の候補",
        "Delete" or "WriteAllText" or "WriteAllBytes" or "Move" => "ファイル変更の候補",
        "ReadAllText" or "ReadAllBytes" or "OpenRead" => "ファイル読み取りの候補",
        "SendWebRequest" or "GetAsync" or "PostAsync" or "Connect" or "DownloadFile" => "通信の候補",
        "LoadFrom" or "LoadLibrary" or "Invoke" or "Load" => "動的呼び出しの候補",
        "GetEnvironmentVariable" => "環境情報の取得",
        "FromBase64String" => "復号後の内容は未確認",
        _ => null
    };

    string Script(byte[] bytes)
    {
        var tree = CSharpSyntaxTree.ParseText(new UTF8Encoding(false, true).GetString(bytes));
        var root = tree.GetRoot();
        if (root.ContainsDiagnostics) Add("SYNTAX", "構文上の診断があります。");
        var model = CSharpCompilation.Create("Review", new[] { tree },
            options: new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary)).GetSemanticModel(tree);
        var methods = root.DescendantNodes().OfType<BaseMethodDeclarationSyntax>().Take(513).ToList();
        if (methods.Count > 512) throw new InvalidDataException();
        var edges = new Dictionary<ISymbol, List<ISymbol>>(SymbolEqualityComparer.Default);
        var queue = new Queue<ISymbol>();
        var uses = new List<(ISymbol Owner, string Kind, int Line)>();
        int total = 0;
        foreach (var method in methods)
        {
            if (model.GetDeclaredSymbol(method) is not IMethodSymbol owner) continue;
            edges[owner] = new();
            bool hook = method.AttributeLists.SelectMany(a => a.Attributes)
                .Any(a => a.Name.ToString().Contains("InitializeOnLoadMethod")) ||
                owner.Name.StartsWith("OnPostprocess", StringComparison.Ordinal) ||
                (owner.MethodKind == MethodKind.StaticConstructor &&
                 owner.ContainingType.GetAttributes().Any(a => a.ToString()?.Contains("InitializeOnLoad") == true));
            if (hook) queue.Enqueue(owner);
            foreach (var call in method.DescendantNodes().OfType<InvocationExpressionSyntax>())
            {
                if (++total > 2048) throw new InvalidDataException();
                int line = call.GetLocation().GetLineSpan().StartLinePosition.Line + 1;
                var target = model.GetSymbolInfo(call).Symbol as IMethodSymbol;
                if (target != null) edges[owner].Add(target.OriginalDefinition);
                else Add("UNRESOLVED_CALL", "外部または未解決の呼び出しがあります。", line);
                var name = call.Expression.GetLastToken().ValueText;
                if (Capability(name) is string kind) uses.Add((owner, kind, line));
            }
        }
        var reached = new HashSet<ISymbol>(SymbolEqualityComparer.Default);
        while (queue.TryDequeue(out var next))
            if (reached.Add(next) && edges.TryGetValue(next, out var children))
                foreach (var child in children) queue.Enqueue(child);
        foreach (var use in uses)
        {
            var scope = use.Kind switch {
                "環境情報の取得" => "端末",
                "通信の候補" => "外部",
                "ファイル読み取りの候補" or "ファイル変更の候補" => "ファイル",
                _ => "プロセス"
            };
            Add("CALL", (reached.Contains(use.Owner) ? "自動実行候補から到達可能 ・ " : "呼び出し ・ ") +
                use.Kind + "（対象候補 " + scope + "）", use.Line);
        }
        var identifiers = root.DescendantTokens().Where(t => t.IsKind(SyntaxKind.IdentifierToken))
            .Select(t => t.ValueText).Distinct().Take(10000).ToList();
        if (identifiers.Count(id => id.Length >= 80 || id.Any(c =>
                char.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.Format)) >= 5)
            Add("OPAQUE_NAMES", "識別子の読み取りが困難な箇所が複数あります。");
        foreach (var token in root.DescendantTokens().Where(t => t.IsKind(SyntaxKind.StringLiteralToken)))
        {
            if (token.ValueText.Length <= 2048 && Uri.TryCreate(token.ValueText, UriKind.Absolute, out var uri)
                && uri.Scheme is "http" or "https")
                Add("HOST", "通信先の文字列候補 ・ " + uri.IdnHost, token.GetLocation().GetLineSpan().StartLinePosition.Line + 1);
        }
        return $"Roslyn ・ メソッド {methods.Count} 件、呼び出し {total} 件。単一ファイル内の推定です。";
    }

    static readonly Dictionary<ushort, OpCode> Opcodes = typeof(OpCodes).GetFields()
        .Where(f => f.FieldType == typeof(OpCode)).Select(f => (OpCode)f.GetValue(null)!)
        .ToDictionary(op => unchecked((ushort)op.Value));

    void ReadIL(BlobReader il, MetadataReader metadata)
    {
        while (il.RemainingBytes > 0)
        {
            ushort value = il.ReadByte();
            if (value == 0xfe) value = (ushort)(0xfe00 | il.ReadByte());
            var operand = Opcodes[value].OperandType;
            if (operand == OperandType.InlineMethod)
            {
                var handle = MetadataTokens.EntityHandle(il.ReadInt32());
                if (handle.Kind == HandleKind.MemberReference)
                {
                    var member = metadata.GetMemberReference((MemberReferenceHandle)handle);
                    if (Capability(metadata.GetString(member.Name)) is string kind)
                        Add("IL_CALL", "IL参照 ・ " + kind);
                }
                continue;
            }
            int size = operand switch
            {
                OperandType.InlineNone => 0,
                OperandType.ShortInlineBrTarget or OperandType.ShortInlineI or OperandType.ShortInlineVar => 1,
                OperandType.InlineVar => 2,
                OperandType.InlineI8 or OperandType.InlineR => 8,
                OperandType.InlineSwitch => checked(il.ReadInt32() * 4),
                _ => 4
            };
            if (size < 0 || size > il.RemainingBytes) throw new InvalidDataException();
            il.Offset += size;
        }
    }

    string Binary(byte[] bytes)
    {
        using var pe = new PEReader(new MemoryStream(bytes, false));
        var headers = pe.PEHeaders;
        var header = headers.PEHeader ?? throw new InvalidDataException();
        if (!pe.HasMetadata)
        {
            var imports = header.ImportTableDirectory;
            int libraries = 0;
            if (imports.Size > 0)
            {
                var table = pe.GetSectionData(imports.RelativeVirtualAddress).GetReader();
                for (int i = 0; i < Math.Min(256, imports.Size / 20); i++)
                {
                    table.Offset += 12;
                    int name = table.ReadInt32();
                    table.Offset += 4;
                    if (name == 0) break;
                    var data = pe.GetSectionData(name).GetReader();
                    var library = Encoding.ASCII.GetString(data.ReadBytes(Math.Min(128, data.RemainingBytes))).Split('\0')[0];
                    if (library.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '-' or '_'))
                        Add("IMPORT", "ネイティブ参照 ・ " + library);
                    libraries++;
                }
            }
            return $"PE {headers.CoffHeader.Machine} ・ セクション {headers.SectionHeaders.Length} 件、参照先 {libraries} 件。機械語は未解析です。";
        }
        var md = pe.GetMetadataReader();
        int count = 0;
        foreach (var handle in md.MethodDefinitions)
        {
            if (++count > 4096) throw new InvalidDataException();
            var method = md.GetMethodDefinition(handle);
            if ((method.Attributes & MethodAttributes.PinvokeImpl) != 0)
                Add("PINVOKE", "ネイティブコードの呼び出し宣言があります。");
            if (method.RelativeVirtualAddress != 0)
                ReadIL(pe.GetMethodBody(method.RelativeVirtualAddress).GetILReader(), md);
        }
        return $".NET ・ メソッド {count} 件、外部アセンブリ参照 {md.AssemblyReferences.Count} 件。依存先は未解析です。";
    }

    public static void Worker(string kind)
    {
        try
        {
            using var input = Console.OpenStandardInput();
            using var memory = new MemoryStream();
            var buffer = new byte[8192];
            int read;
            while ((read = input.Read(buffer)) > 0)
            {
                if (memory.Length + read > 8 * 1024 * 1024) return;
                memory.Write(buffer, 0, read);
            }
            var review = new StaticReview();
            var reason = kind == "cs" ? review.Script(memory.ToArray()) : review.Binary(memory.ToArray());
            using var output = Console.OpenStandardOutput();
            JsonSerializer.Serialize(output, new { status = "部分解析", reason, review.findings });
        }
        catch { Environment.ExitCode = 1; }
    }

    public static async Task<byte[]> Run(string kind, byte[] bytes)
    {
        var info = new ProcessStartInfo(Environment.ProcessPath!) {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true
        };
        info.ArgumentList.Add("--review");
        info.ArgumentList.Add(kind);
        info.Environment["DOTNET_GCHeapHardLimit"] = "10000000";
        using var worker = Process.Start(info)!;
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(8));
        using var registration = limit.Token.Register(() => { try { worker.Kill(); } catch { } });
        await worker.StandardInput.BaseStream.WriteAsync(bytes, limit.Token);
        worker.StandardInput.Close();
        using var output = new MemoryStream();
        await worker.StandardOutput.BaseStream.CopyToAsync(output, limit.Token);
        await worker.WaitForExitAsync(limit.Token);
        if (worker.ExitCode != 0 || output.Length == 0) throw new InvalidDataException();
        return output.ToArray();
    }
}
