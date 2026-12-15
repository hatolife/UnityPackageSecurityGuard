# アーキテクチャ・技術選定

2026-12-15 / 暫定案。実装言語等はM0の調査・試作後に決める。

## 1. 設計方針

独立リポジトリで共通解析エンジンを管理し、既存MIT実装の有用な部分を選択的に再利用する。既存複数スキャナーを製品の実行時依存にする方法は保守負担が大きいため優先しない。上流は比較テストの対象とする。

CLIを内部開発・CI・詳細調査向けに先行し、一般利用者向け公開版にはGUIを必須とする。GUIは同一エンジンを利用し、既定のポリシーで検査して判定・推奨行動を主表示し、注意・危険時は短い問題説明も表示する。機能ごとに別の結果モデルを作らず、基本的なファイル・所見・完全性情報から段階的に拡張する。

## 2. 構成案

~~~text
CLI / GUI / CI
      |
Scan Engine
      |
Input / Archive Reader -> Inventory / Hash / Format
      |
Structure / C# / Managed DLL / Native PE / Unity Metadata
      |
Capability / Impact / Context / Dependencies
      |
Findings / Coverage / Verdict / Policy
      |
Text / JSON / SARIF / GUI / Diff / History
~~~

入力読み取り、解析、判定、表示、履歴を分離。信頼済み設定や脅威DBは明示的にバージョン管理する。高リスクな複雑なバイナリ解析はワーカー分離を検討する。

## 3. 技術比較

| 候補 | 利点 | 欠点 |
|---|---|---|
| C# / .NET | Roslyn、System.Reflection.Metadata、既存C# OSSの再利用、GUI | 配布サイズ、ランタイム依存、Native AOTの制約 |
| Go | 安全なストリーミング処理、単体バイナリ、CLI・保守性 | C#意味解析、IL解析の自前実装や外部プロセス連携が必要 |
| Rust | メモリ安全性、バイナリ解析、Tauri、既存Rustコード | C#意味解析、学習・保守負担 |
| Go/Rust + C# worker | 入力処理と解析を分離しやすい | ビルド・配布・IPC・テスト・依存の複雑化 |

現時点の第一候補はC#。Roslynと.NETメタデータ解析の恩恵が大きいため。ただし、同一の共通データを用いた試作で選定し、Go等を排除しない。

バイナリ解析には既存技術を積極的に活用する。ILSpy、capa/capa-rules、YARA等を候補に、標準APIとの重複、解析の限界、配布負担を比較する。外部エンジンは信頼済み固定版とし、一般利用者には個別インストールを要求しない。詳細は[binary-analysis.md](binary-analysis.md)。

ライブラリ候補: System.IO.Compression、System.Formats.Tar、Microsoft.CodeAnalysis.CSharp、System.Reflection.Metadata、AsmResolver、Avalonia、System.CommandLine、xUnit、System.Text.Json。採用・版固定・ライセンスは未確定。

## 4. 結果モデル案

- Inventory: 入力識別子、パッケージ・各ファイルのハッシュ、GUID、原始パス、正規化パス、サイズ、形式、メタデータ、出所。
- Finding: ルールID、分類、危険度、確信度、説明、根拠、対象ファイル、行/列またはバイナリ位置、解析方式、関連所見、対処案。
- Coverage: ファイル・解析器・構成ごとの完了/部分/失敗/適用外、理由、制限値、未取得依存。
- Capability: 操作種別、実行条件、対象範囲、根拠、確信度。不明を表現する。
- Report: スキーマ版、エンジン・ルール・DB版、設定、入力ハッシュ、所見、完全性、ポリシー判定。

重大所見・未解析を独立して扱い、全体スコアで相殺しない。キャッシュは入力ハッシュ、関連メタデータ、解析版、設定、必要な導入先情報をキーにする。

表示専用のSummaryモデルを共通結果から導出する。内部の所見・完全性・確信度と、利用者向け3状態・推奨行動を分離する。重大所見があれば赤、重要な未解析等があれば黄、必要検査完了かつ警告なしの場合のみ緑。詳細は初期状態で閉じる。CLI/JSONは根拠を失わない。詳細は[user-experience.md](user-experience.md)。

ファイル関連付け・引数起動・Unityへの引き渡しは検査エンジンとは別の責務とする。UIの設定だけで検査を省略せず、最新の有効な検査結果と検査対象の同一性を検証してから起動する。開封ポリシーは全起動経路で共通とし、自動起動は問題未検出の場合のみ。注意時の限定的な手動開封は暫定案で、別の明示的承認条件を設ける。危険・失敗・重要な未解析は開封禁止。入手元の回答で解析結果を変更しない。通常のインポート確認を維持し、注意・危険・失敗時は自動起動を禁止する。正常時の無ウィンドウ起動・ローカルトーストは表示層の責務とし、通知失敗やOSの抑制で検査結果・開封ポリシーを変えない。注意・危険・失敗は画面で伝える。[windows-integration.md](windows-integration.md)参照。

## 5. ルール管理

単純なシンボルや形式の検出はデータ定義を候補とし、複雑な構文・意味・IL解析はコードで行う。独自の汎用DSLは導入しない。各ルールに安定ID、説明、重大度、根拠、由来、正負テスト、制約、更新履歴を持たせる。

Roslynでは構文解析から始め、参照が利用可能な場合に意味解析を行う。依存不足は明記し、解析できない箇所を正規表現等の補助検査で評価する場合も確信度を分ける。コールグラフ、定数伝播、データフローは有用な範囲に限定して段階的に追加する。

## 6. CLI案（未確定）

~~~sh
unitypackagesecurityguard scan example.unitypackage
unitypackagesecurityguard scan example.unitypackage --policy data-only
unitypackagesecurityguard scan example.unitypackage --format json
unitypackagesecurityguard diff previous.unitypackage current.unitypackage
unitypackagesecurityguard scan example.unitypackage --project ./UnityProject
unitypackagesecurityguard verify example.unitypackage manifest.json
~~~

CLIの名前、引数、終了コード、JSONスキーマは実装前に決定。危険度と検査完全性をCIで別々に扱える契約を定める。

## 7. ディレクトリ構成案

初期はREADME、docs、AGENTSのみ。実装開始時に必要な範囲でsrc、tests、rules、research、issue等を作る。空のモジュールや将来機能のための抽象層は先行実装しない。

ライセンス・著作権通知を決定するまでは外部コードを移植しない。配布者の有料アセットや機密データはリポジトリに保存しない。
