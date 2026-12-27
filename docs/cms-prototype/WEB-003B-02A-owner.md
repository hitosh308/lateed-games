# WEB-003B-02A｜オーナー向け App 登録と実機受入の手順

> WEB-003B-02B 以降の実機検証は、同一 OS ユーザーでの運用を前提とした [簡素化済みのオーナー手順](WEB-003B-02B-owner.md) を使う。以下は WEB-003B-02A 時点の記録。

レビューと実機検証の承認後に以下を実施する。専用 HTTPS ホストと静的公開先は、既存契約で確保でき、ファイル権限の隔離を確認できた検証領域を使う。以下の `OWNER` と `cms.example.invalid` は検証用の値に読み替える。 [認証・隔離設計](WEB-003B-02A.md)

## 1. 検証用 GitHub リポジトリを準備する

1. オーナー個人のアカウントに、新規の Public リポジトリ `lateed-cms-auth-test` と `lateed-cms-auth-control` を作る。どちらも既定ブランチは `main`。オーナーの既存 GitHub 接続で対照リポジトリの仮ブランチを作成・削除できることを確認する。
2. `lateed-cms-auth-test` に `cms-prototype/content/` の日英の仮データ、`public/admin/prototype-media/` の仮 PNG と、下記の検査用ファイルを入れる。初期の `fixture-check.txt` は `pass` とし、`main` 上で CI の成功を確認する。
3. `main` のブランチ Ruleset で、PR の経由、下記 `fixture-check` の成功（送信元は GitHub Actions）、強制 push とブランチ削除の制限を有効化する。迂回リストを空にし、必須承認数を 0 にする。コードオーナー承認と直近 push の承認は使わない。Ruleset の対象は検証リポジトリの `main` の完全一致とする。
4. 必要に応じて `decap-cms/draft`、`decap-cms/pending_review`、`decap-cms/pending_publish` を検証用リポジトリに作成する。Actions の定義は CI だけに使う。 [GitHub Rulesets のルール](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)

検証リポジトリの `.github/workflows/cms-acceptance.yml` に置く例。

```yaml
name: CMS acceptance
on:
  pull_request:
    branches: [main]
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  fixture-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
        with:
          persist-credentials: false
      - run: test "$(cat fixture-check.txt)" = pass
```

## 2. ダミーファイルでさくらの権限を確認する

1. 既存の検証領域だけで、CMS の Web ルート、非公開領域、静的公開先を確認する。各ルートで `realpath`、所有者、モード、親ディレクトリを記録する。CMS 用 PHP から実効 UID/GID とセッション保存先を確認する。PHP の `posix_geteuid()`／`posix_getegid()` が使えない場合は、検証用の PHP が作ったダミーファイルの所有者とサーバー仕様で確認する。PHP の情報を確認する一時ファイルは終わり次第削除する。
2. 検証用の `0600` ダミー設定と PHP ファイルを使い、実際に使う静的アップロード経路から取得・変更・同じ名前への置換が拒否されることを確認する。逆に PHP 実行主体で静的公開先のダミーファイルの作成・書き換え・置換が拒否されることを確認する。オーナーの正規のアップロード経路からは静的公開先の更新が成功することを確認する。
3. 試験は検証用のホストとダミーファイルのみを対象にする。共用契約の PHP と静的配信の実行主体の境界を示せない場合、ここで止め、結果と未確認の経路を記録する。実資格情報を使う前に、PHP 8.2 以上、cURL、セッション、外向き HTTPS、固定 Host と `HTTPS=on`、コールバックのクエリを記録しないサーバー／前段のログ設定も確認する。

## 3. App を登録する

1. **Settings → Developer settings → GitHub Apps → New GitHub App** から検証専用 App を作る。Homepage URL に検証 HTTPS URL、Callback URL に `https://cms.example.invalid/cms-oauth/callback.php` を登録する。
2. **Expire user authorization tokens** を有効、インストール時のユーザー認可、Device Flow、Webhook は無効とする。**Only on this account** を選ぶ。リポジトリ権限は Contents と Pull requests を **Read and write**、自動の Metadata を **Read-only** にする。アカウント権限、他のリポジトリ権限、イベント購読は空欄にする。
3. App の **Install App → Only select repositories** で `OWNER/lateed-cms-auth-test` の 1 件を選ぶ。設定画面でインストール先と権限を照合し、URL の `/settings/installations/<ID>` からインストール ID を控える。オーナーの既存 GitHub 接続で `gh api user --jq .id` と `gh api repos/OWNER/lateed-cms-auth-test --jq .id` を実行し、数値 ID を控える。
4. ユーザー認証用 Client ID と Client secret を検証設定に用意する。今回の認可コード交換に必要な資格情報はこの 2 点。検証記録には値を載せない。 [App の登録](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) · [App のインストール](https://docs.github.com/en/apps/using-github-apps/installing-your-own-github-app)

## 4. 検証ホストに認証画面を準備する

- `auth.php` と `callback.php` を検証 Web ルートの `/cms-oauth/` に配置し、それぞれの `require_once` を検証ホストの非公開ディレクトリにある `http.php` の絶対パスに向ける。`http.php` と `broker.php` を同じ非公開ディレクトリに置く。設定ファイルを公開ルート外に `0600` で保存し、PHP 実行環境変数 `CMS_OAUTH_CONFIG` にその絶対パスを設定する。PHP の `session.save_path` は専用の Web ルート外 `0700` ディレクトリに向ける。実行アカウントからの設定読み取り・セッション保存と、HTTP で設定や内部ファイルにアクセスできないことを確認する。
- 検証用 `/admin/` に `public/admin/index.html` と `config.yml` のコピーを使う。HTML の `start.js` 参照を `./vendor/decap-cms.js` に差し替え、固定版 `cms-prototype/node_modules/decap-cms/dist/decap-cms.js` を配置する。CSP の `connect-src` に `https://api.github.com` を加え、Network タブで実際の画像・API の配信先を照合する。ブラウザーの COOP が opener を切っていないことを確認する。Web ルートへの転送はこの手順で指定したファイルに絞り、テスト、作業ツリー、設定、セッション、ログを転送しない。
- YAML は下記の `backend` に差し替え、`site_url`・`display_url` を検証用にする。`publish_mode: editorial_workflow` と既存の仮コレクション・画像フィールドは維持する。検証素材には小さな仮 PNG を使う。素材を静的配信する場合は実行可能ファイルを置けない配信先を使う。

```json
{
  "auth_mode": "github_app_owner",
  "origin": "https://cms.example.invalid",
  "repository": "OWNER/lateed-cms-auth-test",
  "owner_id": 42,
  "installation_id": 250,
  "repository_id": 90,
  "client_id": "<test-app-client-id>",
  "client_secret": "<test-app-client-secret>"
}
```

```yaml
backend:
  name: github
  repo: OWNER/lateed-cms-auth-test
  branch: main
  base_url: https://cms.example.invalid/cms-oauth
  auth_endpoint: auth.php
  site_domain: cms.example.invalid
  auth_scope: public_repo
  open_authoring: false
  use_graphql: false
```

## 5. 実機受入を記録する

| 試験 | 合格条件 |
| --- | --- |
| オーナーのログイン | 専用ブラウザープロファイルでポップアップとコールバックが通り、標準 Decap が `/user` と `permissions.push` を確認してログインする。対象アカウント、インストール、リポジトリ ID、選択対象 1 件、権限を確認する。トークン、認可コード、Client secret が検証記録や HTTP ログに出ない。 |
| 認証拒否 | GitHub の同意画面で拒否した場合と、隔離ホストで一時的に異なる数値 `owner_id` を設定した場合は、更新トークンもユーザートークンも CMS に渡らない。設定を戻し、交換済みコールバックの再実行でも認証を繰り返せないことを確認する。 |
| 対照リポジトリ | 検証 App のユーザートークンで対照リポジトリに新規の仮 ref を作成すると拒否される。既存のオーナー接続で同じ操作ができることを確認済みにしておく。一般公開データの読み取り結果は書き込み制限の判定から外す。 |
| 編集ワークフロー | 日英の仮記事と PNG の下書きで `cms/…` ブランチとオーナー名義の `main` 宛て PR が作られる。差分に記事と画像があり、レビュー中などのラベルを更新できる。Actions の実行と PR への結果の反映を確認する。 |
| `main` の保護 | 検証用 App のトークンによる直接更新が拒否される。検証用 PR の `fixture-check.txt` を一時的に `fail` にし、必須 CI が失敗中の PR のマージが拒否される。CMS の公開操作を試した場合は、失敗時の直接 ref 更新も拒否されることを確認する。`pass` に戻し、成功した PR は単一オーナーで取り込める。 |
| 取り込みと手動公開 | CMS 操作または PR マージで `main` が進んでも検証静的公開先のファイルと公開 SHA は変化しない。後述の固定 SHA 手順で承認した成果物だけが公開される。 |
| 期限切れと失効 | ログアウト時に Decap の保存値が消える。トークンを失効させるか期限切れを待ち、古いトークンで認証を要する検証 API 操作が失敗し、再ログインが必要になることを確認する。 |

対照リポジトリと `main` の拒否試験は検証専用トークンで行い、トークンをコマンド引数や履歴、スクリーンショット、HAR、PR に残さない。日付、試験結果、PR 番号、チェック名と結果、公開 SHA と前回 SHA を記録する。

## 6. 固定 SHA の手動公開と片付け

1. 検証用リポジトリの信頼した `origin/main` を取得し、前回公開の SHA から候補までの差分を確認する。候補の完全な SHA を指定し、`git merge-base --is-ancestor "$candidate" origin/main` が成功することと GitHub Actions の検証用 `main` の **push** 実行がその SHA で成功したことを確認する。未成功の候補では転送を実行しない。
2. クリーンな作業領域に候補 SHA を detached checkout し、静的検証成果物を作る。受入では仮記事をプレーンテキストとして出力し、確認済みの PNG と候補 SHA を記した `release-sha.txt` を別にまとめればよい。出力の確認とハッシュの記録後、別の PR を取り込んで `main` を進める。
3. オーナーが既存の認証済み経路で、承認した成果物だけを検証用静的公開先に転送する。HTTP から取得した内容と `release-sha.txt` を確認し、後続コミットの変更が含まれないこと、前回成果物で戻せることを確認する。転送失敗時は成功記録を残さず、前回成果物に戻して配信内容を照合する。
4. CMS からログアウトし、検証 App のユーザー認可を取り消す。App のインストールを解除し、検証用 Client secret、一時ファイル、セッション、ブラウザーのサイトデータを片付ける。検証用ホスト・静的出力先・リポジトリの扱いをオーナーが確認する。
