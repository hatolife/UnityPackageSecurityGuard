# バイナリ解析の調査・設計

2026-12-15 / 技術候補。実装・ビルド・検出率の測定は未実施。

## 1. 目的と前提

UnityPackageに含まれるDLL、EXE、その他実行形式をUnityや対象コードを起動せず検査する。拡張子だけでなく内部構造で識別する。一般利用者には内部技術を意識させず、他のファイルと同じ判定へ集約する。

.NET DLLは型・メタデータ・ILが残るため通常のネイティブコードより解析しやすい。難読化、反射、動的ロード、外部依存、暗号化、パッキングにより判定できない部分が生じる。ネイティブのimport tableは能力の手掛かりであって呼び出しや悪意の証明ではない。検出率や安全保証を事前に断定しない。

## 2. Unity固有の実行条件

- .NET: InitializeOnLoad/InitializeOnLoadMethod、AssetPostprocessor、Editor初期化・コールバック、Roslyn Analyzer、Source Generator等。
- ネイティブ: P/Invoke、プラグインのロード設定、Windows DLLの初期化、UnityPluginLoad等。
- .metaのRoslynAnalyzerラベル、PluginImporterのEditor・プラットフォーム・ロード設定、配置、.asmdef/.asmref/.rsp、依存関係を合わせて評価する。
- Unityの版・環境によって実行条件が変わる。VRChatクライアント内の動作と、制作PC上のUnity Editorでの動作を混同しない。
- バイナリの存在のみを悪意とみなさない。通常のDLLでも実行可能なコードであること、解析の限界は内部結果に保持する。

公式資料:
- https://docs.unity.com/ja-jp/engine/6000.0/manual/scripting/debugging-and-diagnostics/roslyn-analyzers/install-existing-analyzer
- https://docs.unity.com/en-us/engine/6000.0/manual/programming-environment/plug-ins/plug-in-inspector

## 3. 既存技術の利用候補

| 技術 | 目的 | 方針 |
|---|---|---|
| System.Reflection.Metadata / PEReader | PE・.NETメタデータ、IL取得 | 基本候補。対象をAssembly.Loadしない |
| Roslyn | C#ソースの構文・意味解析 | 基本候補。Analyzer/Generatorを実行しない |
| AsmResolver | PE・ILの詳細解析 | 標準APIとの差と保守性を比較 |
| ILSpy / ICSharpCode.Decompiler | .NET逆コンパイル、技術詳細 | MIT。IL解析を補完する候補。全DLLのC#復元を必須としない |
| capa / capa-rules | PE・ELF・.NET等の操作能力検出 | Apache-2.0。ネイティブ深掘りの第一候補。版固定したローカルワーカーを試作 |
| YARA / YARA-X | 既知脅威・構造パターン | ルールの由来・ライセンス・誤検出を確認し採用評価 |
| FLOSS | 難読化文字列の抽出 | 補助候補。解析コストと限界を評価 |
| Ghidra | 高度なネイティブ逆アセンブル・デコンパイル | 初期必須にしない。必要性と配布負担を評価 |
| LIEF / Capstone | 形式解析・逆アセンブル | 既存エンジンで不足する場合に評価 |

ILSpyとcapaの公開仕様・ライセンス表示を今回確認した。他候補の固定版、ライセンス本文、依存、配布条件、実行性能はM0で確認する。capaは対応入力・バックエンド・ルールで検出範囲が変わり、パッキングや難読化による制約を自ら報告する。その制約を無視して成功扱いしない。

参考:
- https://github.com/icsharpcode/ILSpy
- https://github.com/mandiant/capa
- https://github.com/mandiant/capa-rules
- https://mandiant.github.io/capa/rules/
- https://github.com/mandiant/capa/blob/master/doc/limitations.md
- https://learn.microsoft.com/en-us/windows/win32/debug/pe-format
- https://github.com/Washi1337/AsmResolver
- https://github.com/VirusTotal/yara
- https://github.com/VirusTotal/yara-x
- https://github.com/mandiant/flare-floss
- https://github.com/NationalSecurityAgency/ghidra

## 4. 段階的解析

| 段階 | 内容 | 採用時期 |
|---|---|---|
| B1 | 形式、ハッシュ、PE構造、アーキテクチャ、import/export/delay import、セクション、署名情報 | M1/M2 |
| B2 | .NET型・属性・参照・IL・文字列・リソース・P/Invoke、自動実行候補 | M2 |
| B3 | 共通操作能力モデル、.metaとの関連付け、既知脅威照合、埋め込みデータ・難読化の検出 | M2/M3 |
| B4 | capa等を用いたネイティブ能力解析、ILSpy補助、呼び出し・対象範囲・通信先の推定 | M2で試作、M3で採否 |
| B5 | 高度な逆コンパイル・難読化解析・多形式・隔離動的解析 | 必要性を評価。動的解析は別計画 |

B1の署名情報は署名の存在・整合性・信頼チェーンを区別する。署名済み/未署名だけで安全性を判定しない。証明書失効のオンライン確認を既定で強制しない。

## 5. 統合結果

C#、IL、ネイティブAPIから得た所見をファイル操作、外部実行、通信、認証情報、設定変更、動的コード、自動実行等の共通分類へ写像する。エンジンごとの根拠、ファイル位置/オフセット、検出方式、実行可能性、影響範囲、確信度、解析制約を保持し、重複をまとめる。

ネイティブコードの詳細が特定できない場合は、必要検査の完了条件に照らし「安全性を確認できませんでした」とする。既知の危険な所見が別にあれば赤を優先。解析制限、エンジンのエラー、非対応アーキテクチャ、埋め込み実行形式の未解析、依存不明はカバレッジに記録する。単なるAPI参照は確定した実行と扱わない。

## 6. 安全な組み込み・配布

- 外部エンジンは信頼済みの固定版を利用する。対象DLL、プラグイン、Analyzer、Generatorをロード・実行しない。外部エンジンの静的解析モードのみを使用する。
- 可能ならライブラリとして利用し、重い・複雑な解析は別プロセス化する。capa等の別プロセス方式では、固定実行パス、シェル非経由の引数、制限付き一時ファイル、IPC/出力上限、タイムアウト、終了処理、低権限・ネットワーク制限を考慮する。
- 外部エンジンの機能・ルールを無条件に信用しない。警告・エラー・内部制約を共通カバレッジへ変換する。
- 一般利用者がPython、Java、SDK、CLIツールを個別に入れる必要のない配布を目標とする。サイズ・起動時間・更新・ライセンスと検出価値を試作で比較する。必須解析器が使えない場合に緑を出さない。
- 既定でオフライン。データ・ハッシュ・検出URLを外部に送信しない。定義・エンジンの更新は検証・固定・ロールバック可能な方法を採用する。

## 7. M0/M2/M3の評価項目

無害な合成C# / .NET DLL / ネイティブDLL、正常なUnity拡張、署名有無、異常形式、未解決参照、異なるアーキテクチャ、パッキング等を安全な素材で評価する。実行はしない。検出した能力と実際の根拠、未解析率、誤検出、時間、メモリ、配布サイズを記録。実データや比較試験なしに検出率は主張しない。

初期実装は.NETとPEの基本検査を優先し、ネイティブ詳細解析に必要な既存技術の採否は実測で決める。解析器を増やすこと自体を目的にしない。
