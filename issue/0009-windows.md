# 0009 Windows単体版とセットアップ版

状態　作業中

利用者がGitHub ReleasesからWindows版を取得し、管理者権限なしで使えるようにする。

- [x] 単一exeに検査画面を同梱し、ファイル引数にも対応する。
- [x] ユーザー別インストール、初期OFFの関連付け候補登録、アンインストールを用意する。
- [ ] Windowsでビルドと動作確認を行い、試作版とハッシュを公開する。

[Windows CI](https://github.com/hatolife/UnityPackageSecurityGuard/actions/runs/49479471182) でサイレント導入の初期OFFと明示ON、起動、空白・日本語入りパスからの検査、アンインストールを確認。Windows設定画面での手動選択は未確認。
