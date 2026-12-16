# 0019 M4 一般利用者向け受入

状態　作業中

公開操作を行わず、Windows 配布版の判定と操作性を確認する。

- [x] 無害な合成素材で Windows 版と CLI の判定を比較し、元データの保持を検査する。
- [x] 画面拡大、キーボード操作、読み上げ、未解析表示を改善し、回帰試験を行う。
- [x] 検出漏れ率・誤検出率・未解析率と時間・メモリ・中止時間を測定し、測定不能を合格にしない。
- [ ] Windows 10/11、Unity Editor、利用者による受入を記録する。
- [x] 非公開報告の受付を有効化。2026-12-16 10:11 JST に [GitHub API](https://api.github.com/repos/hatolife/UnityPackageSecurityGuard/private-vulnerability-reporting) で `enabled: true` を確認（報告の送信なし）。
- [ ] 署名確認を伴う実際の更新・通知を確認する。

## 回帰試験

- Node 24.24.0、Linux x64: `node --test prototype/*.test.js` 66/66 合格。
- `python3 prototype/test_browser.py`（Python Playwright、Chromium 156。必要に応じて `UPSG_CHROMIUM` を指定）: オフラインの単体HTMLとCLIのJSONが全29素材で一致。320/760 CSS px、明暗・強制色、フォーカス、中止・再検査・破損入力、未解析の絞り込み、元ファイル保持を確認。実際の読み上げ・利用者評価とは区別する。
- `node prototype/measure.js`: 合成素材の検出漏れ0/24、誤検出0/5、詳細解析なしの未解析23/30項目。120 MiB入力は中央値1,066 ms・最大401 MiB・中止2 ms、480 MiB展開は1,633 ms・87 MiB・2 ms。Xeon Platinum 8573C（9 vCPU、9,967 MiB）、3回の参考値であり、基準PCでの合否ではない。

- Windows版では、Unity参照を持たない静的解析器が `transform.Rotate` / `Debug.Log` の解決不能を報告することも必須とする。APIの誤認や見落としは許容しない。未解決の呼び出し・構文診断は未解析件数に含む。

- Windows配布版の実行ファイルで、合成29素材のCLIとGUIの判定・件数、元データ保持、破損入力の未判定を確認。詳細解析13項目、未解析19/30項目（部分解析と未解決の両方に数える項目あり）。破損入力の期待終了コード1と、試験全体の成功を区別する。

- [Windows回帰](https://github.com/hatolife/UnityPackageSecurityGuard/actions/runs/49676858144)（`9e02124`）でインストール・関連付け候補・起動・削除、GUI/CLI、[4成果物の来歴検証](https://github.com/hatolife/UnityPackageSecurityGuard/attestations/81936578)が成功。リリース処理はスキップ。
- 同じ実行で `--windows` と `--quick` を指定した合成計測は検出漏れ0/24、誤検出0/5、未解析19/30、詳細解析13。Windows Server 2025 Datacenter（EPYC 9V74、4 vCPU、16,379 MiB、Node 24.24.0）での参考値。時間は3回の中央値、メモリはNode本体のみで解析子プロセス・画面を含まない。

| 合成入力 | 時間 | ピーク | 中止 |
| --- | ---: | ---: | ---: |
| テキスト1,000件 | 81 ms | 48 MiB | 1 ms |
| C# 6件（全件詳細解析） | 2,190 ms | 43 MiB | 1 ms |
| データ16 MiB | 142 ms | 89 MiB | 2 ms |

基準PCでは [READMEの測定コマンド](../README.md#cliとテストnodejs-24) から `--quick` を外し、環境、3回の中央値、未解析・詳細解析件数、中止、別計測した子プロセス・画面のメモリを区別する。

## 実機で残る確認

- Windows 10/11で既定アプリを選択し、空白・日本語を含むパスをダブルクリックする。100/150/200%表示、異なるDPIの画面間の移動、Tab順・読み上げ・ボタンの欠けを確認する。
- 初期設定と自動起動・通知のみの各設定で、問題未検出は署名済みEditorの新規・起動済み双方で同一内容の確認画面まで進むこと、取り込みを取り消せること、注意・危険・未判定は画面表示のみであることを確認する。試験専用プロジェクトと無害な素材だけを使う。
- 非プログラマが判定の意味と次の操作を説明できるか、未解析項目を見つけられるかを確認する。署名検証後の更新・取消・失敗、通知、非公開報告フォームの起動を確認する。OS・表示倍率・Editor版・成否だけを記録し、利用者情報や購入素材は保存しない。
