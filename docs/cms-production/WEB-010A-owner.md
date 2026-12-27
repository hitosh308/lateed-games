# WEB-010A｜本番 CMS の設定と配備

この手順はレビュー承認・マージ後に、`hitosh308/lateed-games` のオーナーが既存のさくら契約と GitHub アカウントで行う。CMS は `https://lateed-games.com/admin/`、公開ルートは `www/lateed-games`。追加契約や検証用ホスト・リポジトリ・App の作成は不要。

## 1. GitHub の運用設定

1. リポジトリの **Settings → Rules → Rulesets** で、`main` に適用する Active なルールを確認する。PR 必須、必須チェック `verify`（GitHub Actions）、最新ベースへの更新必須、強制 push と削除の禁止を有効にし、迂回リストは空にする。単一オーナーなので承認人数は 0 とし、オーナー本人が差分と緑の CI を確認して GitHub でマージする。自動マージと本番配備の連携は設定しない。 [GitHub Rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)
2. **Settings → Developer settings → GitHub Apps** で本番用 App を登録する。既にこのリポジトリ専用の本番用 App があれば、その構成を確認する。

   | 項目 | 設定 |
   | --- | --- |
   | Homepage URL | `https://lateed-games.com/admin/` |
   | Callback URL | `https://lateed-games.com/cms-oauth/callback.php` の 1 件 |
   | Expire user authorization tokens | 有効 |
   | Request user authorization during installation、Device Flow、Webhook | 無効 |
   | インストール先 | **Only on this account**。**Only select repositories** で `hitosh308/lateed-games` の 1 件 |
   | Repository permissions | **Contents: Read and write**、**Pull requests: Read and write**、自動の **Metadata: Read-only** |
   | その他の権限とイベント購読 | 空欄 |

   App の **Client ID** と **Client secret** を用意する。App 秘密鍵は発行不要。インストール画面の `/settings/installations/<ID>` が `installation_id`。オーナー本人で認証した GitHub CLI で、残りの数値 ID を確認する。 [GitHub App の登録](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) · [GitHub App のインストール](https://docs.github.com/en/apps/using-github-apps/installing-your-own-github-app)

   ```sh
   gh api user --jq .id
   gh api repos/hitosh308/lateed-games --jq .id
   ```

3. WEB-007A の統合時に、Decap の状態ラベル `decap-cms/draft`、`decap-cms/pending_review`、`decap-cms/pending_publish` を確認する。CMS の編集は `cms/…` ブランチと PR で管理し、GitHub でレビューする。

## 2. さくらの配備前確認

- `lateed-games.com` の TLS 証明書と公開ルートを確認する。PHP は 8.2 以上で cURL とセッションが使え、外向き HTTPS が `github.com` と `api.github.com` に到達する必要がある。PHP の `DOCUMENT_ROOT` の実パスは `/home/ACCOUNT/www/lateed-games`、`HTTPS` は `on`、`HTTP_HOST` は `lateed-games.com` を想定する。PHP の入口はこれらの公開ルート、ホスト、メソッドを検査する。 [さくらの PHP 設定](https://help.sakura.ad.jp/rs/2254/)
- Web ルートと同じホーム配下の `/home/ACCOUNT/lateed-games-private` を使う。親ディレクトリ、別 vhost、Alias、シンボリックリンクから見ても公開範囲の外にあることを確認する。PHP と SFTP/SSH は既存契約のユーザーで実行する。同じ UID による読み書きはファイルモードによる隔離の対象外。
- `/admin/` の Apache `.htaccess` で HTTPS リダイレクトと応答ヘッダーが有効になり、親の `.htaccess` が OAuth 入口を別パスに書き換えないことを受入試験で確認する。
- OAuth のコールバックには `code` と `state` がクエリで届く。さくらのアクセスログと前段のログについて、クエリが記録されないか、このサイトだけで記録を無効化できることを資格情報設定の前に確認する。確認には `?check=web010a-log` のようなダミーを使う。ログ設定を確認できない場合は資格情報の設置と実認可を保留する。

## 3. 承認した SHA から成果物を作る

Node.js・npm は `.nvmrc` と `package.json` の版を使用し、手元の環境に Git、`gh`、`tar`、`zip` を用意する。オーナーが `main` の PR 差分を承認し、対象の **完全 SHA** と **main の push CI** を確認して記録する。

```sh
CANDIDATE=FULL_APPROVED_MAIN_SHA
gh run list --repo hitosh308/lateed-games --workflow ci.yml \
  --event push --branch main --commit "$CANDIDATE" \
  --json headSha,status,conclusion,url
node cms-production/build-release.mjs --approved-sha "$CANDIDATE" "release-$CANDIDATE" --with-cms
```

生成器は GitHub で取得した `main` の履歴と SHA が一致する **push** の成功 CI を照合し、指定コミットのスナップショットでビルドする。`site/` には `static/`、`SHA256SUMS`、`release.json` が生成される。`--with-cms` は初回や CMS 更新時に指定し、`cms.zip` も生成する。定常のサイト配備では省略する。転送先の資格情報はビルドに渡さない。

オーナーは承認した手元の成果物から、次の SHA-256 値を控える。承認コミットの完全 SHA と一緒に、転送先とは別の場所で記録を保持する。

```sh
openssl dgst -sha256 -r "release-$CANDIDATE/site/release.json"
# --with-cms を指定した場合
openssl dgst -sha256 -r "release-$CANDIDATE/cms.zip"
```

## 4. CMS を初回配置・更新する

配置に使う `cms.zip` を展開する直前に SHA-256 を計算し、手順 3 で承認した値と照合する。欠損・不一致・照合エラーがあれば展開や転送を中止する。`source-sha.txt` の比較は ZIP の SHA-256 が一致した後に行う。

```sh
(
  set -eu
  CANDIDATE=FULL_APPROVED_MAIN_SHA
  APPROVED_CMS_SHA256=APPROVED_CMS_ZIP_SHA256
  ZIP="release-$CANDIDATE/cms.zip"
  checksum=$(openssl dgst -sha256 -r "$ZIP")
  test "${checksum%% *}" = "$APPROVED_CMS_SHA256" || {
    echo 'CMS ZIP SHA-256 mismatch' >&2
    exit 1
  }
  mkdir "cms-$CANDIDATE"
  unzip -q "$ZIP" -d "cms-$CANDIDATE"
  test "$(cat "cms-$CANDIDATE/WEB-010A-CMS/source-sha.txt")" = "$CANDIDATE"
)
```

照合と展開が成功したら、既存 CMS の `admin/`、`cms-oauth/`、非公開 PHP を公開領域外に退避し、表のとおり転送する。

| パッケージ内 | さくら側の配置先 |
| --- | --- |
| `WEB-010A-CMS/webroot/admin/` | `www/lateed-games/admin/` |
| `WEB-010A-CMS/webroot/cms-oauth/` | `www/lateed-games/cms-oauth/` |
| `WEB-010A-CMS/lateed-games-private/{broker,github,http}.php` | `/home/ACCOUNT/lateed-games-private/` |
| 空の `sessions/` | `/home/ACCOUNT/lateed-games-private/sessions/` |
| `oauth.example.json` | オーナーが非公開ディレクトリに `oauth.json` として作成 |

隠しファイル `.htaccess` も転送する。公開ディレクトリは 0755、公開ファイルは 0644 を目安とする。非公開ディレクトリと `sessions/` は 0700、非公開 PHP と `oauth.json` は 0600 にし、PHP が読める所有者とセッション保存先への書き込みを確認する。`oauth.example.json` の空欄に Client ID と Client secret を文字列で、`owner_id`、`repository_id`、`installation_id` を正の JSON 整数で入力する。資格情報は非公開ファイルで編集し、コマンド履歴、Git、公開ディレクトリ、画面記録への記載を避ける。更新時は既存 `oauth.json` とセッションディレクトリをそのまま利用する。

ログインの成立中だけ GitHub App の期限付きアクセストークンが CMS ページのメモリにあり、更新トークンは保存しない。再読み込み後は GitHub ログインから始める。運用時はオーナー用ブラウザープロファイルで使用し、終了時にログアウトする。App 認可を GitHub の **Settings → Applications → Authorized GitHub Apps** から取り消せる。公開サイトと CMS は同一オリジンなので、公開ページから読み込むスクリプトもレビュー対象に含める。

## 5. 静的サイトを手動で配備・切戻しする

SFTP で `release-$CANDIDATE/site/` の中身を `/home/ACCOUNT/lateed-games-releases/$CANDIDATE/` の新しいディレクトリに転送する。前回配信の `site/` と承認時のハッシュ記録も保持する。初回に前回成果物が手元にない場合は、現在の配信ファイルとサーバー設定を公開領域外に退避する。

レビュー済みのチェックアウトから `cms-production/deploy-static.sh` と `cms-production/verify-release.php` を、同じ非公開ディレクトリ `/home/ACCOUNT/lateed-games-tools/` に転送する。SSH で PHP CLI 8.2 以上と `rsync` が利用できることを確認する。転送完了後、配備が終わるまで同じ成果物への転送と編集を止める。

```sh
CANDIDATE=FULL_APPROVED_MAIN_SHA
APPROVED_RELEASE_JSON_SHA256=APPROVED_RELEASE_JSON_SHA256_FROM_STEP_3
sh "$HOME/lateed-games-tools/deploy-static.sh" "$CANDIDATE" "$APPROVED_RELEASE_JSON_SHA256"
```

配備スクリプトは公開先の更新前に、承認済みの `release.json` のハッシュとコミット SHA、`SHA256SUMS` のハッシュ、静的ツリー全体を照合する。台帳にないファイルやディレクトリ、欠損、改変、重複した台帳項目、不正なパスや拡張子、シンボリックリンクや特殊ファイルを検出すると、`rsync` を開始せず終了する。失敗時はステージング先を非公開領域内に退避し、新しい `$CANDIDATE` ディレクトリに承認済み成果物を再転送して同じ承認値で照合し直す。

`release.json` は配信 SHA、対応 CI、ファイル台帳の SHA-256 を示す。差し替え後に `/release.json?check=承認SHA`、日英トップ、日英ゲームページを取得して手元の成果物と照合し、存在しない URL が HTTP 404 になることも確認する。404 の応答設定が必要な場合は `ErrorDocument 404 /404.html` を既存のルート設定に追加する。作業時は `admin/`、`cms-oauth/`、ルートの `.htaccess`、他サイトの領域を静的配備の対象から外す。過去の HTML が参照するハッシュ付きアセットは切戻し用に保持する。

各ディレクトリを順に配備するため、転送が中断したときは部分配備として扱う。直前に配信を確認した SHA と、その `release.json` の承認済み SHA-256 を指定し、同じ転送・照合を実施する。初回の切戻しでは、退避した配信ファイルと設定を復元する。停止中の新規配備、切戻し、再照合の判断はオーナーが行う。 [受入手順](WEB-010A-acceptance.md)
