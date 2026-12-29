# WEB-015A｜静的サイトの公開と切戻し

対象は `hitosh308/lateed-games` と `lateed-games.com`。以下の本番設定は、オーナーによるレビュー・マージと本番作業の承認後に行う。既存のさくらスタンダードと公開リポジトリの Actions を使う。常設の検証サイトや追加契約は不要。

## GitHub の初回設定

1. `main` に適用する既存ルールを確認する。必須チェック `verify`、PR 経由、強制 push と削除の禁止を維持する。Settings → General → Releases で **Enable release immutability** を有効にする。設定は以降に公開する Release に適用される。 [GitHub の不変リリース設定](https://docs.github.com/en/repositories/releasing-projects-on-github/preventing-changes-to-your-releases)
2. Settings → Environments に `production-static-release` を作り、Deployment branches and tags を **Selected branches and tags** にして Branch の `main` だけを許可する。オーナー単独運用の承認操作は `Run workflow`。ワークフローは本人の初回実行と、dispatch 時点の `main` の完全 SHA を要求する。
3. このリポジトリだけを選択した fine-grained PAT を作る。有効期限を設定し、Repository permissions の **Administration: Read-only** を与える。上記 Environment のシークレット `RELEASE_SETTINGS_READ_TOKEN` に登録する。このトークンは不変化設定の読み取り専用。期限前に更新する。オーナーの GitHub CLI でも `gh api repos/hitosh308/lateed-games/immutable-releases --jq .enabled` が `true` を返すことを確認する。 [不変化設定の REST API](https://docs.github.com/en/rest/repos/repos#check-if-immutable-releases-are-enabled-for-a-repository)
4. オーナー管理の端末の非公開ディレクトリで公開署名専用の鍵を作る。既存 CMS の鍵や SSH 鍵とは別に発行する。

   ```sh
   umask 077
   openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out release-signing-private.pem
   openssl pkey -in release-signing-private.pem -pubout -out release-public.pem
   gh secret set RELEASE_SIGNING_KEY --repo hitosh308/lateed-games \
     --env production-static-release < release-signing-private.pem
   ```

   秘密鍵はこの Environment とオーナーの安全な保管先で管理する。さくらへ置くのは `release-public.pem`。鍵交換時は pull を停止し、GitHub のシークレットと設置した公開鍵を両方差し替えてから、新しい公開番号の Release を発行して再開する。公開番号を記録する `.pull-attempted` は引き継ぐ。

## さくらの初回設定

1. 既存の静的ルートが `$HOME/www/lateed-games` の実ディレクトリで、配備領域と同一ファイルシステムにあることを確認する。静的配備対象を [WEB-012 の手順 2](WEB-012-owner.md#2-sshsftp-でステージングしdry-run-と配備を行う) に従って公開領域外へバックアップする。既存の `.deploy-history` と、記録されているリリースディレクトリも保管する。前回版と新しい展開前・展開後のデータを保持できる空き容量を確認する。
2. オーナー承認済みコミットから `pull-release.php`、`deploy-static.sh`、`verify-release.php`、`release-layout.json` を `$HOME/lateed-games-tools` に配置し、手順 4 の `release-public.pem` を同じ場所に置く。構成ファイルとコードは初回およびレビューによる運用更新時にだけ配置する。GitHub から取得する ZIP は、検証済みの静的サイトと照合用データに限られる。

   ```sh
   umask 077
   mkdir -p "$HOME/lateed-games-tools" "$HOME/lateed-games-releases"
   chmod 700 "$HOME/lateed-games-tools" "$HOME/lateed-games-releases"
   command -v php
   php -v
   php --ri curl
   php --ri openssl
   php --ri zip
   php -r 'exit(function_exists("proc_open") ? 0 : 1);'
   rsync --version
   ```

   PHP CLI は 8.2 以上。SSH と CRON の両方で同じ `php` と `rsync` を参照する。外向き HTTPS の到達先は `api.github.com`、`github.com`、`release-assets.githubusercontent.com`。設置したツール、ログ、成果物ディレクトリは、別 vhost や Alias からも公開されないことを確認する。
3. 初回公開対象とバックアップを確認してから手動で最初の poll を流し、ログと公開版を確認する。セットアップ直後は pull が停止している。 `--pull-resume` と poll は既存の **Latest** が有効な署名付き公開版なら配備するため、本番配備の承認後に実行する。

   ```sh
   TOOLS="$HOME/lateed-games-tools"
   sh "$TOOLS/deploy-static.sh" --pull-resume
   php "$TOOLS/pull-release.php" >> "$TOOLS/pull.log" 2>&1
   ```

4. 初回受入後、さくらのコントロールパネルで CRON を 5 分間隔（分欄は `*/5`）に設定する。下記の `/home/ACCOUNT` と PATH は実環境に合わせる。 `.deploy-history` と `pull.log` を公開領域外に保持し、ログ容量を確認して保管期限に応じてローテートする。前回の成功版ディレクトリは切戻しのために残す。 [さくらの CRON 設定](https://help.sakura.ad.jp/rs/2242/)

   ```sh
   umask 077; export HOME=/home/ACCOUNT PATH=/usr/local/bin:/usr/bin:/bin; php "$HOME/lateed-games-tools/pull-release.php" >> "$HOME/lateed-games-tools/pull.log" 2>&1
   ```

## 通常の公開

1. オーナーが `main` の差分と最新コミットの **push** CI 成功を確認し、完全 SHA を控える。Actions → **Publish static site** → **Run workflow** で Branch を `main` にし、`approved_sha` に SHA を入力する。コミットによって正式ビルドの公開条件を満たせない場合は、既存の公開ゲートで停止する。
2. Actions の `build` と `publish` の成功を確認する。ワークフローは検証済み ZIP を draft に登録し、digest を照合してから不変 Release として公開する。公開中に `main` が進んだ場合は対象を確認し、新しい dispatch からやり直す。途中で失敗した draft やタグは、対象番号と同じ SHA で未公開と確認できたものだけを、必要に応じて整理する。
3. 次回の CRON 実行後に `https://lateed-games.com/release.json` の `sha` を照合し、 [WEB-012 の HTTPS 受入確認](WEB-012-owner.md#3-https-で受入確認する) を行う。さくら側では署名、Release の不変性、固定タグのコミット、ZIP、マニフェスト、全ファイルのハッシュを検査する。配備成功の SHA とメタデータハッシュは `.deploy-history` に記録される。
4. 自動配備に使うポインターはこのリポジトリの **Latest Release**。別用途の Release は Latest に指定しない。CRON の間に複数の公開指示が完了したときは、その時点の Latest だけが配備対象になる。ネットワーク異常、API 制限、検証エラーは `pull.log` に出る。変更がないときは Release 情報を照会して終了する。

## 停止、復旧、切戻し

```sh
DEPLOY="$HOME/lateed-games-tools/deploy-static.sh"
sh "$DEPLOY" --pull-pause
tail -n 30 "$HOME/lateed-games-tools/pull.log"
tail -n 5 "$HOME/lateed-games-releases/.deploy-history"
```

- 通信・照合エラーは配備前に停止する。現行版の SHA とログを確認する。通信復旧後は次の poll で再確認する。照合不一致は承認 SHA と Release を調べ、必要なら修正後に新しい公開操作を行う。
- `.deploy-pending` は配備途中のエラーや中断を示す。管理対象を順に更新する方式のため、失敗時は部分反映があり得る。続く poll は中断記録を見て停止する。 `--pull-pause` がロックで拒否されたときは、CRON を止め、実行中の配備が完了してから再実行する。強制終了で `.deploy-lock` が残った場合は、配備プロセスと rsync が終了したことを確認した上でロックディレクトリだけを除去する。 `.pull-lock` は flock 用に常設する。
- 配備中断時の復旧対象は履歴の最新成功版。完了した配備を切り戻す対象は直前の成功版。実行する操作と SHA を dry-run で照合する。

  ```sh
  sh "$DEPLOY" --rollback-dry-run
  sh "$DEPLOY" --rollback
  ```

- 履歴に復旧先がない初回は、CRON を停止した状態で [WEB-012 のバックアップ復元](WEB-012-owner.md#4-配備を切り戻す) を使う。復元前から存在した管理対象のみ復元する。バックアップ復元によって履歴・中断記録を退避する場合も、消費済み公開番号の `.pull-attempted` は維持する。
- 切戻しと手動配備は自動 pull を停止する。復旧後、公開 SHA と HTTPS を確認する。新規の Latest が意図した版であることをオーナーが確認してから `sh "$DEPLOY" --pull-resume` で再開する。配備に着手済みの公開番号と、それより古い番号は再開後も配備対象外。切り戻した版を改めて出すには、新しい承認と dispatch が必要。

CMS の作業には引き続き [既存の CMS 手順](WEB-012-owner.md#5-cms-zip-を個別に更新切戻しする) を使う。
