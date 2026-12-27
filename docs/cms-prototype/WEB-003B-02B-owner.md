# WEB-003B-02B｜オーナー向け実機検証手順

レビュー後に、さくらスタンダードの既存契約と GitHub の Public リポジトリで一時検証する。追加費用は 0 円、常設環境は作らない。さくらでは専用の HTTPS オリジンと公開ルートを用意し、CMS と手動公開を同じ検証ホストで確認する。シカクモと同じ OS ユーザーを使用できる。単独の UID 分離の確認は省略し、公開ルートと非公開領域の境界を確認する。すべての操作は新規の検証用リポジトリ、検証ホスト、仮データに限定する。

## 1. 一時検証の場所を確定する

- 既存契約で使える一時 HTTPS ホストを選び、検証用の公開ルートと Web 公開範囲の外にある `web003b-private` の絶対パスを控える。両方とも検証専用の新規ディレクトリを使う。親、シンボリックリンク、Alias、他の公開ホストからの到達範囲も確認する。対象の PHP が 8.2 以上で cURL・セッション・外向き HTTPS を利用でき、PHP に渡る `HTTPS` が `on` であることを確認する。公開作業には既存の SFTP または SSH を使う。
- OAuth のクエリに認可コードと state が入る。検証ルートへのアクセスを記録する層すべてで、クエリを記録しない設定を確認するか、検証ホストのアクセスログを無効化する。未確認なら資格情報を置く前に中断する。ログ設定を調べる際は、検証用コールバックに `?check=web003b-fixture` を付け、仮の値だけを使う。
- 同じ UID のプロセスは、所有する `0600` のファイルを読み書きできる。設定とセッションは公開ルート外の検証専用ディレクトリに置き、`0700`／`0600` と操作対象のパスで通常運用の境界を確保する。検証ホストやログ設定を既存サイトへの変更なしで用意できることを実施条件とする。 [さくらの PHP 設定](https://help.sakura.ad.jp/rs/2254/)

## 2. 仮データと CI を用意する

検証 ZIP を手元の新規フォルダに展開する。Node.js 24、Git、オーナーとしてログイン済みの GitHub CLI を使う。ZIP からの実行には npm のインストールが不要。以下の `OWNER` を自分の GitHub ログイン名に読み替える。リポジトリ名は固定で、同名の既存リポジトリがあれば中断する。

```sh
cd WEB-003B-02B
OWNER=YOUR_GITHUB_LOGIN
cd fixture-repository
git init -b main
git add .
git commit -m "Seed CMS acceptance fixtures"
gh repo create "$OWNER/lateed-cms-web003b-test" --public --source . --remote origin --push
for status in draft pending_review pending_publish; do
  gh label create "decap-cms/$status" --repo "$OWNER/lateed-cms-web003b-test"
done
cd ..
```

GitHub で初回の `CMS acceptance` が成功してから、検証リポジトリの **Settings → Rules → Rulesets → New branch ruleset** を設定する。対象は既定ブランチ `main`、状態は **Active**、迂回リストは空にする。**Require a pull request before merging**、**Require status checks to pass**（`fixture-check`、送信元 GitHub Actions）、強制 push と削除の禁止を有効にする。必要承認数は 0、コードオーナー承認と直近 push の承認は無効にする。 [GitHub Rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)

## 3. GitHub App を登録する

手元で一度だけ構成を生成する。ホスト名と絶対パスは手順 1 の値に置き換える。

```sh
node configure.mjs https://cms-test.example.invalid "$OWNER/lateed-cms-web003b-test" /home/ACCOUNT/web003b-private
```

1. 個人アカウントの **Settings → Developer settings → GitHub Apps → New GitHub App** で検証専用 App を作る。Homepage URL は検証ホストの `/admin/`、Callback URL はコマンドが表示した `https://…/cms-oauth/callback.php`。**Expire user authorization tokens** を有効にする。インストール時のユーザー認可、Device Flow、Webhook は無効にし、**Only on this account** を選ぶ。
2. リポジトリ権限を **Contents: Read and write**、**Pull requests: Read and write**、自動の **Metadata: Read-only** にする。残りのリポジトリ権限、アカウント権限、イベント購読は空欄。**Install App → Only select repositories** から、新規の仮データ用リポジトリ 1 件を選ぶ。インストール設定 URL の `/settings/installations/<ID>` が `installation_id`。
3. 次の 2 コマンドで所有者とリポジトリの ID を取得する。`deployment/web003b-private/oauth.json` の 3 つの ID を JSON の数値として記入する。App の **Client ID** と発行した **Client secret** を同じ JSON の文字列として記入する。資格情報はそのファイルに直接保存し、Git、シェル履歴、共有記録には載せない。App 秘密鍵の発行は省略する。 [App の登録](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) · [App のインストール](https://docs.github.com/en/apps/using-github-apps/installing-your-own-github-app)

```sh
gh api user --jq .id
gh api "repos/$OWNER/lateed-cms-web003b-test" --jq .id
```

## 4. 一時配備と起動確認

| 転送元 | 検証専用のサーバー側の配置先 |
| --- | --- |
| `deployment/web003b-private/` | 手順 1 の絶対パス。ディレクトリと空の `sessions/` は `0700`、`oauth.json` は `0600`。 |
| `deployment/webroot/admin/` | 公開ルート内の `admin/`。隠しファイルの `.htaccess` も転送する。 |
| `deployment/webroot/cms-oauth/` | 公開ルート内の `cms-oauth/`。隠しファイルの `.htaccess` も転送する。 |
| この時点で転送する成果物なし | 公開ルート内に空の `published/` を作成し、手順 5 で検証用 HTML を置く。 |

配備先の PHP が設定を読み、専用 `sessions/` に書き込めるようモードと所有者を確認する。公開領域から `oauth.json`、内部 PHP、セッション、ディレクトリ一覧を取得できないことを確認する。検証ブラウザーで `/admin/` のログイン画面と COOP `same-origin-allow-popups`、`X-Frame-Options: DENY` を確認する。直接開いた `/cms-oauth/callback.php?check=web003b-fixture` は、内容を表示せず 403 を返す。設定やログに不備がある場合は、専用ホスト内の設定を見直してから認証試験を始める。

## 5. 受入試験と片付け

同じオーナーで、認証、日英の記事編集と画像、PR、CI、手動公開、切戻しを一巡する。最初の公開物を退避し、マージを挟んで同じ URL の配信内容を照合する。操作順、合格条件、証跡は受入表を使う。 [受入試験と記録欄](WEB-003B-02B-acceptance.md)

終了時は CMS からログアウトし、GitHub のユーザー設定で検証 App の認可を取り消す。検証 App のインストール解除、Client secret の削除、App の削除を行う。公開ルートと検証専用の非公開ファイル、セッション、手元の資格情報、ブラウザーのサイトデータを片付ける。保存が必要な PR 番号・検証結果・公開 SHA を控えてから、検証リポジトリと検証ホストを停止・削除する。
