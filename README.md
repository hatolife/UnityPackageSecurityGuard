# UnityPackageSecurityGuard

UnityPackageをUnityに取り込む前に検査する、VRChat利用者向けのセキュリティツール。

プログラムの知識がなくても利用でき、危険な処理や解析できない内容があれば警告する。検査はローカルで行い、元ファイルを変更しない。

## 簡易検査の試作版

[はじめての方向けの使い方ガイド（画面付き）](docs/usage.md)

**「問題未検出」は、対応するテキストとフォルダーだけで必須検査が完了した場合に限ります。** スクリプトやDLL、未対応の形式は「注意」、データの拡張子を持つ実行形式（Windows・Linux・macOS）は「危険」、中止・読み取り失敗は「未判定」です。いずれも安全を保証しません。

Windows版はRoslynによるC#の構文・呼び出し候補、PE・.NETのIL、Unity設定を静的に調べます。判定範囲は[技術設計](docs/architecture.md)を参照してください。Unity連携はファイル引数での起動時のみで、自動起動と通知のみの設定は初期OFFです。

### Windows 10/11 x64

[GitHub Releases からダウンロード](https://github.com/hatolife/UnityPackageSecurityGuard/releases)

- **UnityPackageSecurityGuard-Portable-x64.zip** — 展開後、exeを直接起動します。
- **UnityPackageSecurityGuard-Installer-x64.zip** — 展開後、MSIでユーザー別にインストールします。関連付けは初期OFFです。旧Setup.exe版は先にアンインストールしてください。

.NET同梱、Microsoft Edge WebView2 Runtimeが必要です。Windowsのコード署名（Authenticode）は行っていません。検査画面の「ファイルを選択」またはドラッグ＆ドロップで開始します。

#### ダブルクリックで検査する（インストーラー版）

MSIの機能選択画面で「関連付け候補に登録」を有効にし、導入後にWindowsの「設定」→「アプリ」→「既定のアプリ」で `.unitypackage` にUnityPackageSecurityGuardを選択します。アンインストール前に元のアプリへ戻してください。

#### Windows版のメニュー

- **Unity連携** — 使用するUnity Editorの `Unity.exe` と自動起動を設定します（Unity Hubは不可）。関連付けなどのファイル引数で起動し、問題未検出の場合だけUnityで開くか確認します。Unity実機での動作は未検証です。
- **更新を検証** — 展開した新しいMSIのビルド来歴証明を確認してから更新を開始します。標準の場所に導入したGitHub CLIが必要です。最新版かどうかは確認しません。
- **非公開報告** — GitHubの受付状況を確認し、受付中の場合だけ報告フォームを開きます。検出漏れの詳細や購入素材は公開Issueに投稿しないでください。

設定は `%LOCALAPPDATA%\UnityPackageSecurityGuard` に保存します。

### 配布元の確認（任意）

対応ビルドのEXE・MSI・両ZIPはGitHub Actionsのビルド来歴証明で検証できます。GitHub CLIを用意し、配布ファイルのあるディレクトリで次を実行します（MSIやZIPも同様）。

```sh
gh attestation verify UnityPackageSecurityGuard.exe --repo hatolife/UnityPackageSecurityGuard --signer-workflow hatolife/UnityPackageSecurityGuard/.github/workflows/windows.yml --source-ref refs/heads/main --deny-self-hosted-runners
```

来歴証明はWindowsのデジタル署名やSmartScreenの警告解除とは異なります。

### ブラウザ版

[ソースZIP](https://github.com/hatolife/UnityPackageSecurityGuard/archive/refs/heads/main.zip)を展開し、`prototype/index.html` をEdgeまたはChromeで開きます。

ローカルHTMLを開けない開発環境では、リポジトリ直下で `python -m http.server 8000 --bind 127.0.0.1 -d prototype` を実行し、http://127.0.0.1:8000/ を開きます。

### ファイルを指定して画面を開く（Node.js 24）

リポジトリ直下で `node prototype/launch.js "sample.unitypackage"` を実行します。Windowsでは既定ブラウザの起動を試みます。開かない場合は表示されたURLを同じ端末のEdgeまたはChromeで開いてください。

指定した1ファイルをブラウザに渡すために127.0.0.1で一時的に待ち受け、転送後または60秒後に終了します。URLは共有しないでください。再検査はブラウザが受け取った内容を使います。元ファイルを更新した場合は選び直してください。

### CLIとテスト（Node.js 24）

```sh
node prototype/cli.js sample.unitypackage
node --test prototype/*.test.js
node prototype/build.js
node prototype/measure.js
node prototype/measure.js --export samples
```

build.js は単体で使える UnityPackageSecurityGuard.html を作成します。既存ファイルは上書きしません。measure.js は無害な合成素材で検査時間・最大メモリ・中止までの時間と検出結果を測ります。`--export` は同じ素材と期待結果を書き出し、他のツールとの比較に使えます。

Windowsの詳細解析を併用する場合は、来歴を確認した本アプリの絶対パスを指定します。測定は `--quick` で短縮、外すと全負荷を実行します。処理時間・中止時間には詳細解析を含みますが、最大メモリはNode本体のみで、子プロセスやGUIは含みません。

```powershell
$exe = "$env:LOCALAPPDATA\Programs\UnityPackageSecurityGuard\UnityPackageSecurityGuard.exe"
node prototype/cli.js --windows $exe sample.unitypackage
node prototype/measure.js --windows $exe --quick
node prototype/measure.js --windows $exe --local samples
```

許諾のある手元素材はリポジトリ外の専用フォルダーに置き、`--export` の `expected.json` と同じ書式で期待結果を用意します。`name` は拡張子なしのファイル名、`clean` は懸念の有無（懸念なしなら `true`）、`expect` は必須所見のIDです。両区分を含む2～256件を指定してください。`--local フォルダー` は対象を列挙・送信せず、件数と率だけを返します。終了コードは一致0、測定不能1、差異あり2、差異はなくても詳細解析失敗があれば3。実素材の許容値とは別です。

JSONの `schema: 2` は判定・対象パス・所見・検査範囲と、所見ごとの確信度・実行条件・影響範囲・解析の限界（`ruleInfo`）を返します。終了コード0は検査終了（注意・危険を含む）、1は失敗、130は中止です。CIで許可を判断する場合は終了コードだけでなく、`complete` と `verdict` の両方を確認してください。

本文の読み取りはUTF-8、1項目256 KiB、合計8 MiBまでです。時間の目安は上限60秒です。試作の上限は入力128 MiB、展開512 MiB、tar項目2万件です。gzip圧縮tar内のGUID別ディレクトリと標準的な4項目（pathname、asset、asset.meta、preview.png）を扱い、Assets/ 以下のパスを表示します。拡張ヘッダーなど未対応の形式では読み取りを中止します。

## ドキュメント

[ドキュメント目次](docs/README.md)

検査で問題が見つからなかったことは、安全性を保証するものではない。
