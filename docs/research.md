# 既存ツール調査

調査基準日: 2026-12-15。初期調査の記録であり、全ソース監査・ビルド・実測比較は未完了。記載内容を実装前に再検証する。

## 1. 主要OSS

| リポジトリ | 調査時ツリーSHA | 言語 | ライセンス | 最終push (JST) |
|---|---|---|---|---|
| [UnityPackageScanner](https://github.com/affectioned/UnityPackageScanner) | 7d4cee43e09143eaab8330cf38ca58f107307e14 | C# / Avalonia | MIT | 2026-06-10 |
| [AssetScanner](https://github.com/Dean2k/AssetScanner) | d8408b53edd978899fdf1eb120d172ca7dc6a3f3 | C# / Avalonia | MIT | 2026-05-31 |
| [vrchat-scanner](https://github.com/vicentefelipechile/vrchat-scanner) | 878d78d369f31162d44dccb13505d03936bb1d53 | Rust / Tauri | MIT | 2026-10-31 |
| [ゆにぱけスキャナー](https://github.com/sakuhanight/unitypackage-scanner) | 165b7249389b8d9398fcaeb7cff739340714ecf1 | TypeScript / Electron | MIT | 2026-03-02 |
| [Import Guard](https://github.com/Roseu7/import-guard) | 249bbe51458bfbec82bf69acda7a2b62bf21840e | Unity C# | MIT | 2026-12-03 |
| [PackageScanner](https://github.com/Dean2k/PackageScanner) | bff150729606262ba0315265d06fc1128cc7bd27 | C# | 未確認 | 2023-11-19 |

SHAは以前の調査でGit trees APIが返した値であり、コミットSHAとして扱う前に対応コミットを確認する。ライセンスはAPI上の情報を記録したもの。実際のLICENSE、各ファイルの著作権、依存関係の条件を移植前に確認する。最終push日は保守継続の参考であり、開発停止の証明ではない。

## 2. 主要実装の比較

### UnityPackageScanner

- Core、Rules、CLI、UI、DLL Workerの分離。ルール単位のテスト、Text/JSON/Markdown/SARIF。
- UnityPackageExtractor.cs: 個別50 MiB、合計512 MiBのメモリ読み込み制限。上限で未読み込みとなるファイルあり。
- SandboxedDllAnalyzer.cs: DLL解析用別プロセス、エントリ単位30秒の制限。OSレベルのサンドボックスと同一視しない。
- InitializeOnLoadRule.cs: ソースに対する正規表現とDLL解析。
- ルール例: AlphaHijackFolder、BinaryMasquerade、EmbeddedEncryptedResource、HiddenFolder、InitializeOnLoad、NativePlugin、NetworkAccess、ObfuscatedDll、PathAnomaly、ProcessSpawn、ReflectionLoad、SuspiciousFileType、SuspiciousPInvoke。
- 採用候補: 解析基盤、ルール分割、ワーカー、レポート、回帰試験。改善候補: メモリ制限時の完全性、Roslyn利用、権限分離。
- [ソース](https://github.com/affectioned/UnityPackageScanner/tree/main/src)

### AssetScanner

- PE解析、C#パターン解析、難読化、既知ハッシュ・URL・IP照合、ZIP・ディレクトリ入力。
- WhitelistChecker.cs / PackageAnalyzer.cs: パス一致かつハッシュ不一致をModifiedとして扱う。Modified時の検査の縮小は再検証し、独自実装では不一致なら通常検査を行う。
- UnityPackageExtractor.cs: gzipをMemoryStreamへ展開する実装。資源上限を強化する候補。
- 採用候補: ローカル脅威DB、PE解析、ハッシュ照合。DBの出典、利用条件、更新方式は未確認。
- [ソース](https://github.com/Dean2k/AssetScanner/tree/master/AssetScanner)

### vrchat-scanner

- スクリプト、DLL、画像、音声、Prefab、.meta、GUID・依存関係、ツリー、CLI/GUI、再生成。
- src/analysis/scripts/preprocessor.rs: コメントと条件付きコンパイルの簡易処理。
- src/analysis/dll/dotnet_scanner.rs: メタデータ参照の簡易検査。完全なIL解析ではない。
- src/ingestion/extractor.rs: gzip全体をメモリへ展開、個別読み取りエラーの扱いも要確認。
- src/scoring/scorer.rs: 加点方式と重大度による下限。独自実装では重大所見を集計で弱めない。
- 採用候補: 検査対象の広さ、メタデータ、テスト。パッケージ再生成やWebサービスは当面不採用。
- [ソース](https://github.com/vicentefelipechile/vrchat-scanner/tree/master/src)

### ゆにぱけスキャナー

- 日本語UI、拡張子とパターンの分離、行番号、設定ファイル、単体・統合・E2E・性能試験。
- src/main/services/packageParser.ts: 一時ディレクトリへの展開。
- src/main/services/scanner/patternMatcher.ts: 行単位の正規表現。
- 採用候補: 一般利用者への説明、パターン管理、テスト。全展開方式・独自の簡易構文処理は優先しない。
- [ソース](https://github.com/sakuhanight/unitypackage-scanner/tree/master/src)

### Import Guard

- 静的スキャナーではなく、Unityのインポート中に実行可能ファイルを保留し承認する仕組み。
- DESIGN.md / ImportGuard.cs: importPackageStarted時のUnity内部の一時展開領域に依存。Unity 2022.3.22f1での作者の検証記録あり。
- .cs/.dll/.asmdef/.asmref/.rsp、Assets外の書き込みを対象にし、本体と.metaの指紋、重複パスを考慮。
- 採用候補: 承認・メタデータの考慮、Unity固有の設定検査。インポート連携は後回し。事前検査の代替としない。
- [設計](https://github.com/Roseu7/import-guard/blob/main/DESIGN.md)

### PackageScanner

- ハッシュデータAPIへの依存、簡易ソース検査、削除オプション。
- 同作者のAssetScannerを優先。ライセンス未確認のためコードの再利用は保留。
- [ソース](https://github.com/Dean2k/PackageScanner/tree/master/PackageScanner.Core)

## 3. その他の調査候補

以下は公開情報・前回調査で挙がった候補。ソース公開、機能、ライセンス、現存状況をM0で確認する。

- [Hangar](https://github.com/akagifreeez/hangar): パッケージと導入先の比較。コンテキスト解析の既存機能を確認する。
- [EasyExtractUnitypackage](https://github.com/HakuSystems/EasyExtractUnitypackage): 展開と簡易危険コード検査。
- [SecureVCC](https://github.com/KAFKA2306/SecureVCC): VCC統合の構想・実装状況。
- [BBLM](https://github.com/BunBnnuy/BBLM): アセット管理とスキャナー連携。
- [VRCパッケージドクター](https://booth.pm/ja/items/8863781)、[Unity Package Security Tool](https://booth.pm/ja/items/8335990)、[NullXray](https://mixxy.gumroad.com/l/NullXray)、[UnityPackage中身ビューア](https://booth.pm/ja/items/9052715): 公開機能を調査し、ソース公開の有無を確認する。

## 4. 機能の統合方針

共通機能: アーカイブ読み取り、C#・DLL検査、危険API、自動実行、難読化、ファイル形式、パス、説明・レポート。

和集合から採用候補: .NET/ネイティブ解析、Unity固有メタデータ、既知脅威、画像音声の異種データ、依存関係、プロセス分離、承認情報、差分。

独自の強化候補: 操作能力、影響範囲、実行経路、導入先コンテキスト、検査完全性、セキュリティ差分、再検査、出所追跡、公開ソース照合、配布者向けCI。既存全製品に存在しないと断定しない。

不採用・延期: クラウド送信、常駐Webサーバー、自動修復・削除、アセット管理基盤、全アーカイブ展開、パス名だけでの信頼、複数スキャナーの恒常的ラップ、独自コンパイラ。

## 5. M0残作業

- [ ] 主要6リポジトリの全ソース・ライセンス・依存を固定版で取得する。
- [ ] 追加候補を確認し、比較対象を拡充する。
- [ ] 全検出ルールを列挙し、対象、検出方式、誤検出、検出漏れ、制約、由来、採否を一覧化する。
- [ ] 各リポジトリのSHAをコミット単位で固定する。
- [ ] 依存ライブラリのライセンス・セキュリティ・保守状況を確認する。
- [ ] 無害な共通テスト素材を整備し、隔離環境でビルド・比較試験を行う。
- [ ] 実測値（検出精度、時間、メモリ、未解析率）と未対応項目を記録する。
- [ ] 技術選定とルール採否を確定し、要件・ロードマップを更新する。

各ルールには上流URL、固定版、ファイル・行、ライセンス、再利用方法を記録する。上流のコードやテストデータを無条件に信用しない。公開ソースの存在は再配布の許諾を意味しない。

## 6. 追加調査（2026-12-15）

UnityPackage専用ツールだけでなく、汎用バイナリ解析技術を調査対象に加える。[ILSpy](https://github.com/icsharpcode/ILSpy)（MIT）は.NET逆コンパイルエンジンを提供し、[capa](https://github.com/mandiant/capa)と[capa-rules](https://github.com/mandiant/capa-rules)（Apache-2.0）は実行形式の操作能力の検出に利用できる。capaはパッキング等の制限を報告するため、それを検査完全性に反映する。詳細・追加候補・評価計画は[binary-analysis.md](binary-analysis.md)。ライセンス表示と公開仕様の確認段階であり、組み込み試験は未実施。

一般利用者向けには、SmartScreenの危険と評判不明の区別、ブラウザ警告に関するユーザー研究を参考にする。既定表示を短い判定・推奨行動とし、理由・技術詳細を任意展開する。[user-experience.md](user-experience.md)に出典と受入条件を記録した。UnityPackage利用者への効果は未測定であり、試用で検証する。
