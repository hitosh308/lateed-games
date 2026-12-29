# WEB-012｜正式 release と手動本番配備

対象は `hitosh308/lateed-games` と `https://lateed-games.com`。オーナーが承認後に既存の SSH と SFTP で操作する。静的配備先は `~/www/lateed-games`。CMS の更新は別の作業として行う。WEB-015A 導入後の通常の静的公開には [自動配信の手順](WEB-015A-owner.md) を使う。

## 1. オーナーが承認した SHA から生成する

WEB-012 を含むレビュー済み生成器のあるチェックアウトで、Node.js と npm はリポジトリ指定版を使う。Git、認証済みの GitHub CLI、tar、CMS 用の zip を用意する。対象の完全 SHA を承認記録から設定する。

```sh
CANDIDATE=FULL_APPROVED_MAIN_SHA
gh run list --repo hitosh308/lateed-games --workflow ci.yml \
  --event push --branch main --commit "$CANDIDATE" \
  --json headSha,event,headBranch,status,conclusion,url
node cms-production/build-release.mjs --approved-sha "$CANDIDATE" "release-$CANDIDATE"
openssl dgst -sha256 -r "release-$CANDIDATE/site/release.json"
```

対象 SHA が GitHub の `main` 履歴に含まれ、同じ SHA の `main` push CI が成功した場合に、生成器は対象コミットを展開して正式 release をビルドする。公開判定には実行時の JST 日付を使う。承認済みの日英プライバシーページが揃うまで静的 release は失敗する。ビルド失敗時は原因を修正したコミットの PR・承認・main push CI からやり直す。

承認記録に SHA、CI の URL、`release.json` の SHA-256 を保管する。承認値は SFTP 転送とは別に保管する。配備用成果物は `release-$CANDIDATE/site/` の中の `static/`、`SHA256SUMS`、`release.json`。転送が完了したら、その版の成果物の編集・上書きを止める。

## 2. SSH/SFTP でステージングし、dry-run と配備を行う

1. SSH で `pwd -P`、`php --version`、`rsync --version` を確認する。PHP CLI 8.2 以上を使用し、ホーム下の `www/lateed-games` が既存サイトの実ディレクトリであることを確認する。ステージングと公開先は同じファイルシステムに置く。公開領域外に `lateed-games-tools/` と `lateed-games-releases/` を用意し、オーナーのみ書き込めるようにする。
2. 初回は、公開領域外に現在の管理対象のバックアップを取る。対象は `index.html`、`404.html`、`robots.txt`、`sitemap.xml`、`release.json`、`_astro/`、`ja/`、`en/`、`media/`、`trailers/`。配備前に存在しない項目も記録する。管理対象ディレクトリは静的サイト専用で、配備はその中の旧ファイルを削除する。オーナー管理のファイルが混在している場合は dry-run に進む前に配置を確認する。
3. SFTP でレビュー済みの `deploy-static.sh`、`verify-release.php`、`release-layout.json` を `~/lateed-games-tools/` に配置する。成果物の `site/` の中身を `~/lateed-games-releases/$CANDIDATE/` に転送する。
4. SSH 上で承認記録から値を設定し、dry-run の SHA、配備先、変更・削除一覧を確認する。承認した差分であることを確認してから `--apply` を実行する。転送・編集・並行のサーバー作業は配備が終わるまで止める。

```sh
CANDIDATE=FULL_APPROVED_MAIN_SHA
APPROVED_DIGEST=APPROVED_RELEASE_JSON_SHA256
DEPLOY="$HOME/lateed-games-tools/deploy-static.sh"
sh "$DEPLOY" --dry-run "$CANDIDATE" "$APPROVED_DIGEST"
```

```sh
sh "$DEPLOY" --apply "$CANDIDATE" "$APPROVED_DIGEST"
```

成功時に管理対象ファイルの配備後照合が通り、公開領域外の `~/lateed-games-releases/.deploy-history` に UTC 時刻、操作、SHA、承認ハッシュが記録される。前回版への切戻しのため、承認記録と成果物を履歴に対応するディレクトリに保管する。公開ルートの `.htaccess`、`admin/`、`cms-oauth/`、秘密情報、シカクモは別の管理領域にある。

## 3. HTTPS で受入確認する

GET の結果で確認する。以下の URL 例は配備対象のコミットと台帳で照合する。

| 確認 | 操作と期待する結果 |
| --- | --- |
| HTTPS と版 | `curl -sSIL http://lateed-games.com/` で HTTPS へのリダイレクトと最終 HTTP 200 を確認する。証明書エラーがないことを確認する。 `curl -fsS "https://lateed-games.com/release.json?check=$CANDIDATE" \| openssl dgst -sha256 -r` の出力は承認ハッシュと一致し、JSON の `sha` は承認 SHA。 |
| 日英ページ | `/ja/`、`/en/`、両言語の `games/the-last-world/` と `privacy/` が HTTP 200。日英切替と作品・法務へのリンクを開く。 |
| 404 | `curl -sS -D - https://lateed-games.com/web012-missing-check/` が HTTP 404 とサイトの 404 本文を返す。異なる場合はオーナーが既存のサーバー設定で `ErrorDocument 404 /404.html` の適用状況を確認する。 |
| MIME | `curl -fsS -D - -o /dev/null URL` で HTML は `text/html`、公開ロゴは `image/png`、MP4 は `video/mp4`、日英 VTT は `text/vtt`、robots は `text/plain`、sitemap は XML として返ることを確認する。 |
| 動画 Range | `curl -fsS -D - -o /dev/null -H 'Range: bytes=0-1023' https://lateed-games.com/trailers/the-last-world/trailer.mp4` が HTTP 206、`Content-Range: bytes 0-1023/総バイト数` を返す。ブラウザーで再生、シーク、日英字幕を確認する。 |
| robots・sitemap | `/robots.txt` が `Allow: /` と絶対 HTTPS の Sitemap URL を返す。 `/sitemap.xml` に日英の公開正規 URL があり、404、CMS、未訳案内が含まれないことを確認する。公開ページの応答ヘッダーに `X-Robots-Tag: noindex` がないことも確認する。 |
| OGP | 日英トップと日英作品詳細の HTML ソースで自己参照 canonical、相互の hreflang、`og:url`、`og:title`、`og:image` を確認し、画像 URL を開いて HTTP 200 と MIME を確認する。 |
| CMS | `/admin/` と既存の GitHub App ログインを確認する。CMS 更新時は手順 5 の閲覧・PR 確認を行う。 |

## 4. 配備を切り戻す

HTTP 受入で問題が見つかった場合は、オーナーが履歴と前回成果物を確認し、次のコマンドを順に実行する。中断を示す `.deploy-pending` がある場合、履歴上の最新成功版が復旧対象になる。通常の切戻しでは現在版の直前に成功した版を選ぶ。いずれも dry-run の SHA と差分を承認記録に照らしてから切り戻す。

```sh
DEPLOY="$HOME/lateed-games-tools/deploy-static.sh"
sh "$DEPLOY" --rollback-dry-run
sh "$DEPLOY" --rollback
```

切戻し後は、復旧した SHA とハッシュで手順 3 を再実施する。複数のディレクトリを順次更新するので、中断時には途中まで反映されることがある。履歴に成功版がない初回障害、または初回成功から旧サイトへ戻す場合は、手順 2 のバックアップから管理対象だけを復元し、初回前に存在しなかった管理対象だけを除去する。初回成功後にバックアップで復元した場合は、監査用に履歴と中断記録を非公開領域へ退避してから、新たな初回配備として手順 2 を行う。

`.deploy-lock` が残ったときは SSH で該当する配備および rsync が終了したことを確認した上で、ロックだけを除去する。中断記録は切戻し対象の選択に使う。照合エラーが出たときは原因となった成果物や配信ファイルと承認値を調べ、記録したハッシュに一致する版で復旧する。

## 5. CMS ZIP を個別に更新・切戻しする

```sh
CANDIDATE=FULL_APPROVED_MAIN_SHA
node cms-production/build-release.mjs --approved-sha "$CANDIDATE" "cms-release-$CANDIDATE" --cms-only
openssl dgst -sha256 -r "cms-release-$CANDIDATE/cms.zip"
```

ZIP の SHA-256 を SHA と CI の URL に対応付けて記録する。展開前に ZIP のハッシュを、展開後に内部の `source-sha.txt` を照合する。既存の GitHub App、`oauth.json`、セッションを使い、承認 ZIP の内容を [WEB-010A の配置表](WEB-010A-owner.md) と [WEB-010C の CMS 更新・切戻し](WEB-010C-owner.md) に従って更新する。

更新後はオーナーがログインし、作品の日英版、設定、登録済み素材が読み込めることと素材アップロード欄が出ないことを確認する。最初の承認済み原稿の保存時に、意図した差分がワークフローの PR に載り `verify` が成功することを確認する。CMS 更新の切戻しには、退避済みの CMS と PHP の対応版を用いる。
