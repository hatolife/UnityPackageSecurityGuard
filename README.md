# UnityPackageSecurityGuard

UnityPackageをUnityに取り込む前に検査する、VRChat利用者向けのセキュリティツール。

プログラムの知識がなくても利用でき、危険な処理や解析できない内容があれば警告する。検査はローカルで行い、元ファイルを変更しない。

## 簡易検査の試作版

[スクリーンショット付きの使い方ガイド](docs/usage.md)

**確認が必要な項目があれば「注意」、それ以外は「未判定」です。** C#の一部の記述、ファイル名、実行形式の先頭バイト、Unity設定などを確認します。コメントにも一致します。実行経路・依存関係・DLL内部の解析やUnityの起動は行いません。

### Windows 10/11 x64

[GitHub Releases からダウンロード](https://github.com/hatolife/UnityPackageSecurityGuard/releases) ・ [インストールと既定アプリの設定](docs/usage.md)

- **UnityPackageSecurityGuard-Portable-x64.zip** — 展開後、exeを直接起動します。
- **UnityPackageSecurityGuard-Installer-x64.zip** — 展開後、MSIでユーザー別にインストールします。関連付けは初期OFFです。旧Setup.exe版は先にアンインストールしてください。

.NET同梱、Microsoft Edge WebView2 Runtimeが必要です。Windowsのコード署名（Authenticode）は行っていません。検査画面の「ファイルを選択」またはドラッグ＆ドロップで開始します。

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
```

build.js は単体で使える UnityPackageSecurityGuard.html を作成します。既存ファイルは上書きしません。

CLIはJSONで判定、GUID、パス、各項目のバイト数を出力します。終了コード0は簡易検査の終了（注意を含む）、1は失敗、130は中止です。

本文の読み取りはUTF-8、1項目256 KiB、合計8 MiBまでです。時間の目安は上限60秒です。試作の上限は入力128 MiB、展開512 MiB、tar項目2万件です。gzip圧縮tar内のGUID別ディレクトリと標準的な4項目（pathname、asset、asset.meta、preview.png）を扱い、Assets/ 以下のパスを表示します。拡張ヘッダーなど未対応の形式では読み取りを中止します。

## ドキュメント

[ドキュメント目次](docs/README.md)

検査で問題が見つからなかったことは、安全性を保証するものではない。
