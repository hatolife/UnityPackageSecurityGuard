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
    const int MaxFindings = 32;
    readonly List<object> findings = new();
    readonly HashSet<string> seen = new();
    void Add(string id, string reason, int? line = null)
    {
        if (findings.Count > MaxFindings || !seen.Add(id + reason)) return;
        // Record truncation instead of silently dropping evidence.
        if (findings.Count == MaxFindings) findings.Add(new { id = "LIMIT", reason = "詳細解析の所見が上限を超えました。残りは表示していません。", line = (int?)null });
        else findings.Add(new { id, reason, line });
    }

    // Source code can use unresolved types, so names alone are only candidates.
    static string? Capability(string symbol) => symbol switch
    {
        "Start" or "ShellExecute" or "CreateProcess" => "外部起動の候補",
        "Delete" or "WriteAllText" or "WriteAllBytes" or "WriteAllLines" or "AppendAllText" or "Move" or "Copy" or "OpenWrite" or "CreateDirectory" => "ファイル変更の候補",
        "ReadAllText" or "ReadAllBytes" or "ReadAllLines" or "OpenRead" or "GetFiles" or "EnumerateFiles" => "ファイル読み取りの候補",
        "SendWebRequest" or "GetAsync" or "PostAsync" or "SendAsync" or "GetStringAsync" or "GetByteArrayAsync" or "Connect" or "ConnectAsync" or
            "DownloadFile" or "DownloadData" or "DownloadString" or "UploadData" or "UploadFile" or "UploadString" or "GetResponse" => "通信の候補",
        "LoadFrom" or "LoadFile" or "LoadLibrary" or "Invoke" or "Load" or "CreateInstance" or "GetDelegateForFunctionPointer" => "動的呼び出しの候補",
        "GetEnvironmentVariable" or "GetEnvironmentVariables" or "GetFolderPath" => "環境情報の取得",
        "SetValue" or "CreateSubKey" => "設定変更の候補",
        "FromBase64String" or "CreateDecryptor" => "復号後の内容は未確認",
        _ => null
    };

    static string? Creation(string type) => type switch
    {
        "ProcessStartInfo" => "外部起動の候補",
        "HttpClient" or "WebClient" or "TcpClient" or "UdpClient" or "Socket" or "ClientWebSocket" or "UnityWebRequest" or "WWW" => "通信の候補",
        "FileStream" or "StreamWriter" => "ファイル変更の候補",
        "StreamReader" => "ファイル読み取りの候補",
        "DynamicMethod" or "BinaryFormatter" => "動的呼び出しの候補",
        _ => null
    };

    static string Scope(string kind) => kind switch
    {
        "環境情報の取得" => "端末",
        "通信の候補" => "外部",
        "ファイル読み取りの候補" or "ファイル変更の候補" => "ファイル",
        "設定変更の候補" => "設定",
        _ => "プロセス"
    };

    static bool IsHookAttribute(string name)
    {
        name = name[(name.LastIndexOf('.') + 1)..];
        if (name.EndsWith("Attribute", StringComparison.Ordinal)) name = name[..^9];
        return name is "InitializeOnLoad" or "InitializeOnLoadMethod" or "InitializeOnEnterPlayMode" or "RuntimeInitializeOnLoadMethod" or
            "DidReloadScripts" or "PostProcessBuild" or "PostProcessScene" or "OnOpenAsset" or "ModuleInitializer" or "ExecuteAlways" or "ExecuteInEditMode";
    }

    static bool IsHookMethod(string name) =>
        name.StartsWith("OnPostprocess", StringComparison.Ordinal) || name.StartsWith("OnPreprocess", StringComparison.Ordinal) ||
        name is "OnImportAsset" or "OnValidate" or "OnWillSaveAssets" or "OnWillCreateAsset" or "OnGeneratedCSProject";

    static bool HasHook(SyntaxList<AttributeListSyntax> lists) =>
        lists.SelectMany(a => a.Attributes).Any(a => IsHookAttribute(a.Name.ToString()));

    void Host(string text, int? line = null)
    {
        if (text.Length > 2048) return;
        if (Uri.TryCreate(text, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https" or "ws" or "wss" or "ftp")
            Add("HOST", "通信先の文字列候補 ・ " + uri!.IdnHost, line);
    }

    // Constructors, accessors, operators, field initializers and lambdas all belong to a type member.
    static ISymbol? Owner(SemanticModel model, SyntaxNode node)
    {
        var member = node.AncestorsAndSelf().FirstOrDefault(n => n is BaseMethodDeclarationSyntax or AccessorDeclarationSyntax or
            BasePropertyDeclarationSyntax or VariableDeclaratorSyntax { Parent.Parent: BaseFieldDeclarationSyntax } or EnumMemberDeclarationSyntax);
        return member == null ? null : model.GetDeclaredSymbol(member);
    }

    // Reject extreme nesting before recursive semantic analysis can exhaust the stack.
    static void CheckDepth(SyntaxNode root)
    {
        var pending = new Stack<(SyntaxNode Node, int Depth)>();
        pending.Push((root, 0));
        while (pending.TryPop(out var item))
        {
            if (item.Depth > 1000) throw new InvalidDataException();
            foreach (var child in item.Node.ChildNodes()) pending.Push((child, item.Depth + 1));
        }
    }

    string Script(byte[] bytes)
    {
        var text = new UTF8Encoding(false, true).GetString(bytes);
        // The parser itself recurses for each bracket, so check tokens first.
        int nesting = 0;
        foreach (var token in SyntaxFactory.ParseTokens(text))
        {
            if (token.Kind() is SyntaxKind.OpenParenToken or SyntaxKind.OpenBraceToken or SyntaxKind.OpenBracketToken) nesting++;
            else if (token.Kind() is SyntaxKind.CloseParenToken or SyntaxKind.CloseBraceToken or SyntaxKind.CloseBracketToken) nesting = Math.Max(0, nesting - 1);
            if (nesting > 1000) throw new InvalidDataException();
        }
        // Inactive editor branches are otherwise skipped by the parser.
        var tree = CSharpSyntaxTree.ParseText(text, new CSharpParseOptions(preprocessorSymbols: new[] {
            "UNITY_EDITOR", "UNITY_EDITOR_WIN", "UNITY_STANDALONE", "UNITY_STANDALONE_WIN", "UNITY_2017_1_OR_NEWER", "UNITY_2018_1_OR_NEWER",
            "UNITY_2019_1_OR_NEWER", "UNITY_2019_4_OR_NEWER", "UNITY_2020_1_OR_NEWER", "UNITY_2021_1_OR_NEWER", "UNITY_2022_1_OR_NEWER",
            "UNITY_2022_3_OR_NEWER", "VRC_SDK_VRCSDK3", "NET_4_6", "CSHARP_7_3_OR_NEWER" }));
        var root = tree.GetRoot();
        CheckDepth(root);
        if (root.ContainsDiagnostics) Add("SYNTAX", "構文上の診断があります。");
        if (root.DescendantTrivia().Any(t => t.IsKind(SyntaxKind.DisabledTextTrivia)))
            Add("SYNTAX", "コンパイル条件により確認していない部分があります。");
        var model = CSharpCompilation.Create("Review", new[] { tree },
            options: new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary)).GetSemanticModel(tree);
        var methods = root.DescendantNodes().OfType<BaseMethodDeclarationSyntax>().Take(513).ToList();
        if (methods.Count > 512) throw new InvalidDataException();
        var edges = new Dictionary<ISymbol, List<ISymbol>>(SymbolEqualityComparer.Default);
        var queue = new Queue<ISymbol>();
        var uses = new List<(ISymbol? Owner, string Kind, int Line)>();
        foreach (var method in methods)
            if (model.GetDeclaredSymbol(method) is IMethodSymbol owner && (HasHook(method.AttributeLists) || IsHookMethod(owner.Name)))
                queue.Enqueue(owner);
        // Loading a marked type runs its static constructor and static field initializers.
        foreach (var type in root.DescendantNodes().OfType<TypeDeclarationSyntax>().Where(t => HasHook(t.AttributeLists)))
            if (model.GetDeclaredSymbol(type) is INamedTypeSymbol symbol)
                foreach (var member in symbol.GetMembers())
                    if (member is IMethodSymbol { MethodKind: MethodKind.StaticConstructor } or IFieldSymbol { IsStatic: true } ||
                        member is IMethodSymbol { Name: "Awake" or "OnEnable" or "Start" or "Update" })
                        queue.Enqueue(member);

        void Edge(ISymbol? owner, ISymbol target)
        {
            if (owner == null) return;
            if (!edges.TryGetValue(owner, out var list)) edges[owner] = list = new();
            list.Add(target.OriginalDefinition);
        }
        int total = 0;
        foreach (var node in root.DescendantNodes())
        {
            if (node is not (InvocationExpressionSyntax or BaseObjectCreationExpressionSyntax)) continue;
            if (++total > 4096) throw new InvalidDataException();
            int line = node.GetLocation().GetLineSpan().StartLinePosition.Line + 1;
            var owner = Owner(model, node);
            var info = model.GetSymbolInfo(node);
            // Missing references leave overload resolution incomplete. Keep every local candidate.
            var targets = info.Symbol != null ? new[] { info.Symbol } : info.CandidateSymbols.ToArray();
            foreach (var target in targets) Edge(owner, target);
            // Delegates passed by name may run later.
            var arguments = node is InvocationExpressionSyntax invocation ? invocation.ArgumentList : ((BaseObjectCreationExpressionSyntax)node).ArgumentList;
            if (arguments != null)
                foreach (var argument in arguments.Arguments.Where(a => a.Expression is IdentifierNameSyntax))
                {
                    var value = model.GetSymbolInfo(argument.Expression);
                    foreach (var method in value.CandidateSymbols.Append(value.Symbol).OfType<IMethodSymbol>()) Edge(owner, method);
                }
            if (targets.Length != 0) continue;
            string? kind;
            if (node is InvocationExpressionSyntax call)
            {
                if (call.Expression is IdentifierNameSyntax { Identifier.ValueText: "nameof" }) continue;
                Add("UNRESOLVED_CALL", "外部または未解決の呼び出しがあります。", line);
                var called = call.Expression switch {
                    MemberAccessExpressionSyntax access => access.Name,
                    MemberBindingExpressionSyntax binding => binding.Name,
                    _ => call.Expression as SimpleNameSyntax
                };
                // These receivers read packaged Unity assets or only send messages.
                var receiver = (call.Expression as MemberAccessExpressionSyntax)?.Expression.GetLastToken().ValueText;
                kind = receiver is "Resources" or "Array" or "Buffer" or "Graphics" ? null : Capability(called?.Identifier.ValueText ?? "");
            }
            else kind = node is ObjectCreationExpressionSyntax creation ? Creation(creation.Type.GetLastToken().ValueText) : null;
            if (kind != null) uses.Add((owner, kind, line));
        }
        // Event subscriptions such as EditorApplication.update run later without another call.
        foreach (var assignment in root.DescendantNodes().OfType<AssignmentExpressionSyntax>().Where(a => a.IsKind(SyntaxKind.AddAssignmentExpression)))
        {
            var value = model.GetSymbolInfo(assignment.Right);
            foreach (var method in value.CandidateSymbols.Append(value.Symbol).OfType<IMethodSymbol>().Take(8)) Edge(Owner(model, assignment), method);
        }
        var reached = new HashSet<ISymbol>(SymbolEqualityComparer.Default);
        while (queue.TryDequeue(out var next))
            if (reached.Add(next) && edges.TryGetValue(next, out var children))
                foreach (var child in children) queue.Enqueue(child);
        // Put automatically reachable operations before the finding limit.
        foreach (var use in uses.OrderByDescending(u => u.Owner != null && reached.Contains(u.Owner)))
            Add("CALL", (use.Owner != null && reached.Contains(use.Owner) ? "自動実行候補から到達可能 ・ " : "呼び出し ・ ") +
                use.Kind + "（対象候補 " + Scope(use.Kind) + "）", use.Line);
        foreach (var method in methods.OfType<MethodDeclarationSyntax>().Where(m => m.Modifiers.Any(SyntaxKind.ExternKeyword)))
            Add("PINVOKE", "ネイティブコードの呼び出し宣言があります。", method.GetLocation().GetLineSpan().StartLinePosition.Line + 1);
        var identifiers = root.DescendantTokens().Where(t => t.IsKind(SyntaxKind.IdentifierToken))
            .Select(t => t.ValueText).Distinct().Take(10000).ToList();
        if (identifiers.Count(id => id.Length >= 80 || id.Any(c =>
                char.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.Format)) >= 5)
            Add("OPAQUE_NAMES", "識別子の読み取りが困難な箇所が複数あります。");
        foreach (var token in root.DescendantTokens().Where(t => t.IsKind(SyntaxKind.StringLiteralToken) || t.IsKind(SyntaxKind.InterpolatedStringTextToken)))
            Host(token.ValueText, token.GetLocation().GetLineSpan().StartLinePosition.Line + 1);
        return $"Roslyn ・ メソッド {methods.Count} 件、呼び出し {total} 件。単一ファイル内の推定です。";
    }

    static readonly Dictionary<ushort, OpCode> Opcodes = typeof(OpCodes).GetFields()
        .Where(f => f.FieldType == typeof(OpCode)).Select(f => (OpCode)f.GetValue(null)!)
        .ToDictionary(op => unchecked((ushort)op.Value));

    static string TypeName(MetadataReader md, EntityHandle handle)
    {
        if (handle.Kind == HandleKind.TypeReference)
        {
            var type = md.GetTypeReference((TypeReferenceHandle)handle);
            return md.GetString(type.Namespace) + "." + md.GetString(type.Name);
        }
        if (handle.Kind == HandleKind.TypeDefinition)
        {
            var type = md.GetTypeDefinition((TypeDefinitionHandle)handle);
            return md.GetString(type.Namespace) + "." + md.GetString(type.Name);
        }
        return "";
    }

    // IL keeps the declaring type, so common names on unrelated types are not reported.
    static string? MemberCapability(string type, string name)
    {
        if (type is "System.Diagnostics.Process" or "System.Diagnostics.ProcessStartInfo")
            return name is "Start" or ".ctor" ? "外部起動の候補" : null;
        if (type is "System.IO.File" or "System.IO.FileInfo" or "System.IO.Directory" or "System.IO.DirectoryInfo" or "UnityEditor.FileUtil")
            return name.StartsWith("Read", StringComparison.Ordinal) || name.StartsWith("Get", StringComparison.Ordinal) ||
                name.StartsWith("Enumerate", StringComparison.Ordinal) || name is "OpenRead" or "OpenText" or "Exists" or ".ctor" or "get_Exists" ?
                "ファイル読み取りの候補" : "ファイル変更の候補";
        if (type is "System.IO.FileStream" or "System.IO.StreamWriter") return name == ".ctor" ? "ファイル変更の候補" : null;
        if (type is "System.Net.WebUtility" or "System.Net.IPAddress" or "System.Net.HttpStatusCode") return null;
        if (type.StartsWith("System.Net.", StringComparison.Ordinal) || type.StartsWith("UnityEngine.Networking.", StringComparison.Ordinal) || type == "UnityEngine.WWW")
            return "通信の候補";
        if (type.StartsWith("Microsoft.Win32.Registry", StringComparison.Ordinal)) return "設定変更の候補";
        if (type.StartsWith("System.Reflection.Emit.", StringComparison.Ordinal) || type == "System.Runtime.Serialization.Formatters.Binary.BinaryFormatter")
            return "動的呼び出しの候補";
        return (type, name) switch
        {
            ("System.Reflection.Assembly" or "System.AppDomain", "Load" or "LoadFrom" or "LoadFile" or "UnsafeLoadFrom") => "動的呼び出しの候補",
            ("System.Reflection.MethodBase" or "System.Reflection.MethodInfo", "Invoke") => "動的呼び出しの候補",
            ("System.Activator", _) or ("System.Runtime.InteropServices.Marshal", "GetDelegateForFunctionPointer") => "動的呼び出しの候補",
            ("System.Environment", "GetEnvironmentVariable" or "GetEnvironmentVariables" or "GetFolderPath" or "get_UserName" or "get_MachineName") => "環境情報の取得",
            ("System.Convert", "FromBase64String") => "復号後の内容は未確認",
            (_, "CreateDecryptor") when type.StartsWith("System.Security.Cryptography.", StringComparison.Ordinal) => "復号後の内容は未確認",
            _ => null
        };
    }

    void ReadIL(BlobReader il, MetadataReader metadata)
    {
        while (il.RemainingBytes > 0)
        {
            ushort value = il.ReadByte();
            if (value == 0xfe) value = (ushort)(0xfe00 | il.ReadByte());
            if (!Opcodes.TryGetValue(value, out var opcode)) throw new InvalidDataException();
            var operand = opcode.OperandType;
            if (operand is OperandType.InlineMethod or OperandType.InlineTok)
            {
                var handle = MetadataTokens.EntityHandle(il.ReadInt32());
                if (handle.Kind == HandleKind.MethodSpecification)
                    handle = metadata.GetMethodSpecification((MethodSpecificationHandle)handle).Method;
                if (handle.Kind == HandleKind.MemberReference)
                {
                    var member = metadata.GetMemberReference((MemberReferenceHandle)handle);
                    if (MemberCapability(TypeName(metadata, member.Parent), metadata.GetString(member.Name)) is string kind)
                        Add("IL_CALL", "IL参照 ・ " + kind + "（対象候補 " + Scope(kind) + "）");
                }
                continue;
            }
            if (operand == OperandType.InlineString)
            {
                Host(metadata.GetUserString(MetadataTokens.UserStringHandle(il.ReadInt32() & 0xffffff)));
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

    static string? ImportCapability(string function) => function switch
    {
        "CreateProcessA" or "CreateProcessW" or "ShellExecuteA" or "ShellExecuteW" or "ShellExecuteExA" or "ShellExecuteExW" or "WinExec" => "外部起動の候補",
        "WriteProcessMemory" or "CreateRemoteThread" or "CreateRemoteThreadEx" or "QueueUserAPC" or "SetWindowsHookExA" or "SetWindowsHookExW" => "他プロセスの操作候補",
        "InternetOpenA" or "InternetOpenW" or "InternetOpenUrlA" or "InternetOpenUrlW" or "WinHttpOpen" or "WinHttpConnect" or
            "URLDownloadToFileA" or "URLDownloadToFileW" or "WSAStartup" or "WSASocketA" or "WSASocketW" => "通信の候補",
        "DeleteFileA" or "DeleteFileW" or "MoveFileExA" or "MoveFileExW" => "ファイル変更の候補",
        "RegSetValueExA" or "RegSetValueExW" or "RegCreateKeyExA" or "RegCreateKeyExW" => "設定変更の候補",
        "CryptDecrypt" or "BCryptDecrypt" or "CryptUnprotectData" => "復号後の内容は未確認",
        _ => null
    };

    static string ReadName(PEReader pe, int address)
    {
        var data = pe.GetSectionData(address).GetReader();
        return Encoding.ASCII.GetString(data.ReadBytes(Math.Min(128, data.RemainingBytes))).Split('\0')[0];
    }

    void Sections(PEReader pe)
    {
        foreach (var section in pe.PEHeaders.SectionHeaders)
        {
            bool runs = (section.SectionCharacteristics & SectionCharacteristics.MemExecute) != 0;
            if (runs && (section.SectionCharacteristics & SectionCharacteristics.MemWrite) != 0)
                Add("SECTION", "書き換えと実行の両方を許す領域があります。");
            if (!runs || section.SizeOfRawData < 4096) continue;
            var data = pe.GetSectionData(section.VirtualAddress).GetContent();
            var counts = new int[256];
            foreach (var b in data) counts[b]++;
            double entropy = counts.Where(c => c != 0).Sum(c => -(double)c / data.Length * Math.Log2((double)c / data.Length));
            if (entropy > 7.2) Add("SECTION", "実行領域が圧縮または暗号化されている可能性があります。");
        }
    }

    string Native(PEReader pe)
    {
        var headers = pe.PEHeaders;
        var imports = headers.PEHeader!.ImportTableDirectory;
        bool wide = headers.PEHeader.Magic == PEMagic.PE32Plus;
        int libraries = 0, functions = 0;
        if (imports.Size > 0)
        {
            var table = pe.GetSectionData(imports.RelativeVirtualAddress).GetReader();
            while (true)
            {
                if (libraries >= 256) { Add("LIMIT", "参照先が上限を超えました。残りは未解析です。"); break; }
                int lookup = table.ReadInt32();
                table.Offset += 8;
                int name = table.ReadInt32(), address = table.ReadInt32();
                if (name == 0) break;
                libraries++;
                var library = ReadName(pe, name);
                if (library.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '-' or '_'))
                    Add("IMPORT", "ネイティブ参照 ・ " + library);
                var entries = pe.GetSectionData(lookup != 0 ? lookup : address).GetReader();
                while (true)
                {
                    if (++functions > 8192) throw new InvalidDataException();
                    long entry = wide ? entries.ReadInt64() : entries.ReadInt32();
                    if (entry == 0) { functions--; break; }
                    if (entry < 0) continue; // Imported by ordinal.
                    if (ImportCapability(ReadName(pe, checked((int)entry + 2))) is string kind) Add("IMPORT", "ネイティブ関数 ・ " + kind);
                }
            }
        }
        Sections(pe);
        return $"PE {headers.CoffHeader.Machine} ・ セクション {headers.SectionHeaders.Length} 件、参照先 {libraries} 件、関数 {functions} 件。機械語は未解析です。";
    }

    string Binary(byte[] bytes)
    {
        using var pe = new PEReader(new MemoryStream(bytes, false));
        if (pe.PEHeaders.PEHeader == null) throw new InvalidDataException();
        if (!pe.HasMetadata) return Native(pe);
        var md = pe.GetMetadataReader();
        foreach (var handle in md.CustomAttributes)
        {
            var constructor = md.GetCustomAttribute(handle).Constructor;
            var type = constructor.Kind == HandleKind.MemberReference ? TypeName(md, md.GetMemberReference((MemberReferenceHandle)constructor).Parent) :
                TypeName(md, md.GetMethodDefinition((MethodDefinitionHandle)constructor).GetDeclaringType());
            if (IsHookAttribute(type)) Add("HOOK", "読み込み時などに自動で動く処理の指定があります。");
        }
        int count = 0;
        foreach (var handle in md.MethodDefinitions)
        {
            if (++count > 4096) throw new InvalidDataException();
            var method = md.GetMethodDefinition(handle);
            if ((method.Attributes & MethodAttributes.PinvokeImpl) != 0)
            {
                Add("PINVOKE", "ネイティブコードの呼び出し宣言があります。");
                if (ImportCapability(md.GetString(method.GetImport().Name)) is string kind) Add("PINVOKE", "ネイティブ関数 ・ " + kind);
            }
            if (IsHookMethod(md.GetString(method.Name))) Add("HOOK", "読み込み時などに自動で動く処理の候補があります。");
            if (method.RelativeVirtualAddress == 0) continue;
            if ((method.ImplAttributes & MethodImplAttributes.CodeTypeMask) != MethodImplAttributes.IL)
            {
                Add("LIMIT", "機械語のメソッドがあります。内容は未解析です。");
                continue;
            }
            ReadIL(pe.GetMethodBody(method.RelativeVirtualAddress).GetILReader(), md);
        }
        if (md.ManifestResources.Count != 0) Add("LIMIT", $"埋め込みデータが {md.ManifestResources.Count} 件あります。内容は未解析です。");
        Sections(pe);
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
