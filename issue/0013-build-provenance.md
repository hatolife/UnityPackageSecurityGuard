# 0013 Windows配布物のビルド来歴証明

状態　作業中

GitHub Actionsの公式Windowsビルドで作成した配布物の出所と改変の有無を検証できるようにする。AuthenticodeやSmartScreenの警告解除は対象外。

- [x] EXE・MSI・両ZIPをテスト後に構成証明するCI設定を追加する。
- [x] 既存READMEに利用者向け確認手順を記載する。
- [ ] Windows CIで4ファイルの証明生成と検証成功を確認する。
