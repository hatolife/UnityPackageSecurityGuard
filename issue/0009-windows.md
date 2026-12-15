# 0009 Windows単体版とセットアップ版

状態　完了

利用者がGitHub ReleasesからWindows版を取得し、管理者権限なしで使えるようにする。

- [x] 単一exeに検査画面を同梱し、ファイル引数にも対応する。
- [x] ユーザー別インストール、初期OFFの関連付け候補登録、アンインストールを用意する。
- [x] Windowsでビルドと動作確認を行い、試作版とハッシュを公開する。

[Windows CI](https://github.com/hatolife/UnityPackageSecurityGuard/actions/runs/49479471182) でサイレント導入の初期OFFと明示ON、起動、空白・日本語入りパスからの検査、アンインストールを確認。Windows設定画面での手動選択は未確認。

[配布用CI](https://github.com/hatolife/UnityPackageSecurityGuard/actions/runs/49479803306) で再試験し、[Windows x64試作版](https://github.com/hatolife/UnityPackageSecurityGuard/releases/tag/windows-20261215-063224)を公開。公開先から両exeを取得し、SHA256SUMS.txtとの一致を確認。コード署名は未実施。
