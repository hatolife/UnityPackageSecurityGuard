# UnityPackageSecurityGuard

UnityPackageをUnityに取り込む前に検査する、VRChat利用者向けのセキュリティツール。

プログラムの知識がなくても利用でき、危険な処理や解析できない内容があれば警告する。検査はローカルで行い、元ファイルを変更しない。

## 一覧表示の試作版

**結果は常に「未判定」です。** 現在はパッケージ内の名前とサイズを確認できます。危険な処理の検査やUnityの起動は行いません。

1. リポジトリのZIPを展開し、`prototype/index.html` を新しいEdgeまたはChromeで開きます。
2. ファイルを選択するか、画面に1つドロップします。結果は端末内で表示されます。

ローカルHTMLを開けない開発環境では、リポジトリ直下で `python -m http.server 8000 --bind 127.0.0.1 -d prototype` を実行し、http://127.0.0.1:8000/ を開きます。

### CLIとテスト（Node.js 24）

```sh
node prototype/cli.js sample.unitypackage
node --test prototype/inventory.test.js
```

CLIはJSONで判定、GUID、パス、各項目のバイト数を出力します。終了コード0は一覧取得成功、1は失敗、130は中止です。

試作の上限は入力128 MiB、展開512 MiB、tar項目2万件です。gzip圧縮tar内のGUID別ディレクトリと標準的な4項目（pathname、asset、asset.meta、preview.png）を扱い、Assets/ 以下のパスを表示します。拡張ヘッダーなど未対応の形式では読み取りを中止します。

## ドキュメント

[ドキュメント目次](docs/README.md)

検査で問題が見つからなかったことは、安全性を保証するものではない。
