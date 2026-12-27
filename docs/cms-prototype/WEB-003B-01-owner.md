# WEB-003B-01｜オーナー向け実機検証手順

> この手順は別の編集アカウントを用いる前回案のためのもの。単一オーナー運用の推奨方式と検証条件は [WEB-003B-01-FIX01](WEB-003B-01-FIX01.md) を参照。

実施はオーナーがレビュー後に承認した検証環境で行う。試験は検証用の Public リポジトリ、GitHub App、専用 HTTPS ホスト、公開可能な仮データを用意して進める。検証結果から正式採用を判断する。 [方式選定と設計](WEB-003B-01.md)

## 1. 検証用リポジトリと担当者を用意する

1. オーナーの GitHub アカウントで、新規 Public リポジトリ `lateed-cms-auth-test` と、範囲外書き込み試験用の Public リポジトリ `lateed-cms-auth-control` を作成する。既定ブランチは両方とも `main`。新規作成時に README を初期化し、既存リポジトリの fork や履歴の複製を避ける。手順中の `OWNER` はこのオーナーのログイン名を指す。
2. 両方の **Settings → Collaborators → Add people** でオーナーとは別の編集者を招待し、通常の Write アクセスを与える。招待の受諾と、検証用 App を利用しない当人の GitHub 操作で対照リポジトリの仮ブランチを作成できることを確認する。CODEOWNERS とマージ担当はオーナー 1 人とする。
3. `lateed-cms-auth-test` の `main` に、`cms-prototype/content/{articles,records}/{ja,en}/` の仮データを置く。`public/admin/prototype-media/` には表示試験用の小さな仮画像を置く。`.github/CODEOWNERS` を作り、`* @OWNER` の 1 行を登録する。CODEOWNERS の参照元は PR のベースの `main`。 [CODEOWNERS](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners)
4. リポジトリルートに `fixture-check.txt` を作り `pass` と記入する。`.github/workflows/cms-acceptance.yml` に下記のチェックを登録し、初回の `main` の実行で成功を確認する。受入試験で一時的に `fixture-check.txt` の値を変えて失敗を作る。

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

5. オーナーが検証用リポジトリの **Issues → Labels → New label** で `decap-cms/draft`、`decap-cms/pending_review`、`decap-cms/pending_publish` を用意する。PR へのラベル付けは App の受入試験で確認する。

## 2. GitHub App を登録し、検証用リポジトリだけにインストールする

1. オーナーの **Settings → Developer settings → GitHub Apps → New GitHub App** を開く。検証専用の App 名、専用 HTTPS ホストの Homepage URL、`https://<検証ホスト>/cms-oauth/callback.php` を Callback URL に入力する。**Expire user authorization tokens** を有効にし、**Request user authorization (OAuth) during installation** と **Webhook → Active** を無効にする。Device Flow も無効。インストール可能先は **Only on this account** を選ぶ。
2. Repository permissions を **Contents: Read and write**、**Pull requests: Read and write**、**Metadata: Read-only**（自動）にする。Account permissions、追加の Repository permissions、イベント購読は指定しない。App 登録後にユーザー認証用 Client ID と Client secret を控える。GitHub App の秘密鍵を作成する工程は不要。
3. App の **Install App** からオーナーのアカウントを選ぶ。**Only select repositories** で `OWNER/lateed-cms-auth-test` だけを選択する。GitHub のインストール設定画面を表示し、対象選択と許可した権限を確認する。設定 URL の `/settings/installations/<ID>` の数値を控える。リポジトリ ID と編集者 ID は、オーナーが自身の既存 GitHub 接続から以下で確認できる。 [GitHub App の登録](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) · [App のインストール](https://docs.github.com/en/apps/using-github-apps/installing-your-own-github-app)

```sh
gh api repos/OWNER/lateed-cms-auth-test --jq .id
gh api users/EDITOR --jq .id
```

## 3. 専用 HTTPS ホストに検証画面と broker を置く

- PHP 8.2 以上と cURL、PHP セッション、外向き HTTPS が使えるオリジンを用意する。CMS と `/cms-oauth/` は同一オリジンにする。TLS 終端込みで PHP が `HTTPS=on` と固定 Host を受け取ることを確認する。サーバー、プロキシ、監視にコールバックのクエリやトークンを残さない。ポップアップと opener のやりとりを妨げる COOP の設定がある場合は検証専用ホスト内で調整する。
- `cms-prototype/oauth/` の `auth.php` と `callback.php` を `/cms-oauth/` の公開エンドポイントとする。`http.php` と `broker.php` は PHP から読み込める配置に置き、HTTP の直接アクセスを拒否する。テストファイルは配備対象から外す。`CMS_OAUTH_CONFIG` に Web 公開領域外の所有者専用 0600 JSON ファイルの絶対パスを設定する。

```json
{
  "auth_mode": "github_app",
  "origin": "https://cms.example.invalid",
  "repository": "OWNER/lateed-cms-auth-test",
  "installation_id": 250,
  "repository_id": 90,
  "editor_ids": [42],
  "client_id": "<GitHub App Client ID>",
  "client_secret": "<GitHub App Client secret>"
}
```

- `npm ci --prefix cms-prototype` で得る `decap-cms@3.20.0` の `dist/decap-cms.js` を検証用 `/admin/vendor/` に配信する。検証用 `/admin/index.html` から同一オリジンのスクリプトを読み込む。既存 `public/admin/config.yml` の仮コレクション設定を検証用にコピーし、`backend` を下記に差し替える。`site_url` と `display_url` も検証用に置き換える。`publish_mode: editorial_workflow` と記事の画像フィールドを維持する。CSP は同一オリジンの配布物を許可し、`connect-src` に `https://api.github.com` を追加する。接続・画像の配信先は Network タブで照合して必要な検証先だけ認める。ホストで記事素材が実行可能なファイルとして扱われないことを確認し、テストは小さな PNG 画像で行う。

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

## 4. `main` に 2 本のブランチ Ruleset を設定する

検証用リポジトリの **Settings → Rules → Rulesets → New branch ruleset** から作成する。両方とも **Active**、ターゲットは `main` の完全一致。編集用の `cms/**` と通常の作業ブランチをターゲットに含めない。

| Ruleset | 設定 |
| --- | --- |
| `main-require-owner-review-and-ci` | Bypass list 空。**Require a pull request before merging** を有効、Required approvals は **1**、Require review from Code Owners、Dismiss stale pull request approvals、Require approval of the most recent reviewable push、Require conversation resolution を有効。**Require status checks to pass** を有効にし、初回 Actions の履歴から `fixture-check` の実際のチェック名を登録し、期待する送信元を **GitHub Actions** に設定。**Require branches to be up to date before merging** を有効。**Block force pushes** と **Restrict deletions** を有効。 |
| `main-owner-merges` | **Restrict updates** を有効。Bypass には **Repository admin** だけを追加し、モードは **For pull requests only**。個人所有リポジトリのこのロールをオーナーだけが持つことを確認する。App、編集者、Actions は追加しない。最初の Ruleset の迂回者リストは引き続き空にする。 |

2 本目はオーナーに PR 経由の更新を許す設計。オーナーにも 1 本目のレビューと CI が適用されること、編集者は承認済み PR もマージできないことを下表で確かめる。環境のプランやロールで **For pull requests only** を選べない場合、または受入試験でオーナー限定のマージが成立しない場合は導入を保留する。Rulesets 自体の管理はオーナー権限に含まれる。設定画面と変更履歴を記録する。 [Rulesets の作成](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository) · [利用可能なルール](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)

## 受入テスト

全項目は実機未実施。最初に `main` の SHA とテスト条件を控える。拒否試験では、UI や API のエラーに加えて `main` の SHA とファイル内容が変わらないことを確認する。各結果に実施者、PR URL、head と base の SHA、チェックの送信元、API のメソッド・パス・ステータスと Ruleset の拒否理由を残す。Bearer トークン、Cookie、認可コードは記録から除く。

| ID | 操作 | 合格条件 |
| --- | --- | --- |
| A1 | 許可編集者で CMS にログインし、ポップアップから戻る。`GET /user` と `GET /repos/OWNER/lateed-cms-auth-test` を Network で確認。 | `ghu_` の期限付きトークンで、Decap の `Authorization: token …` が両方に通る。本人の ID と `permissions.push: true`、許可した権限と選択リポジトリ 1 件、CMS の画面表示を確認する。ログ、URL、ブラウザーストレージに Client secret と refresh token が出ない。 |
| A2 | オーナー、未許可ユーザー、Write を外した編集者で再ログインする。認可キャンセル、5 分経過した state、有効だったコールバックの再利用、別セッションのコールバックをそれぞれ試す。 | トークンを CMS に渡さず拒否する。Write と検証用ログインを戻した後に A1 が再び通る。 |
| A3 | インストールの選択を確認した上で、編集者本人に Write のある対照 `lateed-cms-auth-control` の仮ブランチで、同じ App ユーザートークンを使用して `PUT /repos/OWNER/lateed-cms-auth-control/contents/outside-app.txt` を試す。そのトークンを失効させた後、否定用に App のインストール対象を一時的に 2 件に変更し、新規ログインも試す。試験直後に 1 件に戻す。 | 対照リポジトリへの書き込みが 403／404 等で拒否される。2 件が編集者から見える状態では broker が新しいログインを拒否する。1 件に戻すと A1 が通る。 |
| A4 | 新規ログイン後に 8 時間の有効期限を経過させる試験と、GitHub 側でその App のユーザー認可を取り消す試験を別々に行う。インストール停止時の既存セッションの書き込みと再ログインも確認する。 | 期限切れ・失効・停止後の対象リポジトリ書き込みが拒否される。再有効化し、CMS からログアウトしてログインし直すと復帰する。ログアウトで `decap-cms-user` が消える。 |
| W1 | 日本語・英語の仮記事を作成し、小さな PNG を記事の画像フィールドから登録して保存。仮記事を更新して「レビュー中」に移す。 | PR の作成者が編集者で、ベースは `main`、head は `cms/…`。日英記事と画像を含む同じ PR が更新される。`PUT /issues/{number}/labels` が Issues 権限なしで成功し、CMS と PR のラベルが一致する。PR の Actions が起動し、`main` は保存前の SHA を保つ。 |
| W2 | 編集者の自己承認を試し、承認前・必須チェック未完了・必須チェック失敗を個別に作る。失敗は仮ブランチで `fixture-check.txt` に `fail` を設定する。条件ごとにオーナーの GitHub マージと編集者の CMS「公開」を試す。 | 自己承認は成立せず、オーナーによるマージも条件が欠けた状態では拒否される。CMS のマージと、405 の場合に試行される `PATCH /git/refs/heads/main` が拒否される。 |
| W3 | オーナー承認後に編集者が PR にコミットを足す。最新コミットでチェックが成功しても、再承認前にマージを試す。競合する仮変更を含む PR も試す。 | 古い承認が取り消され、再承認や競合解消を終えるまでマージできない。 |
| W4 | 編集者とオーナーのそれぞれで `main` への直接 push を試す。編集者でメディアライブラリからの画像単独追加、公開済み画像の削除、公開済み記事の削除・未公開化を試す。 | いずれも `main` の直接更新を拒否される。仮コンテンツの後片付けはレビュー済み PR で可能。 |
| W5 | オーナー承認と CI 成功がそろった同じ PR で、まず編集者が CMS 公開と GitHub の UI または REST の PR マージを試す。次にオーナーが GitHub の PR 画面でマージする。 | 編集者の操作が拒否され、オーナーのマージが成功する。`main` に承認した日英記事と画像のみが反映され、`main` push の Actions が走り、画像を表示できる。 |
| D1 | 仮リポジトリを対象に、通常と同じ Codex 接続で作業ブランチと PR を作る。接続を許可できる場合のみ実施する。 | CMS の App 資格情報を使わずブランチ／PR を作成でき、実際の PR 作成者と最後の push 主体を記録できる。オーナーが別主体で承認しマージできる。オーナー名義になる場合は承認方式を決めるまで本適用を保留する。 |

認可応答の形式、PR ラベル権限、Rulesets の動作のいずれかが期待と異なる場合は、応答形式と現在の設定を記録して再評価する。権限の追加やルール緩和はレビュー案件とする。正式採用には A1〜W5 の合格、通常開発にも適用する場合は D1 の合格を要する。

## 片付け

検証結果を保存したら、編集者の App 認可を取り消し、App のインストールを解除する。検証用 App の secret を失効または App を削除し、サーバー上の設定ファイルと検証 URL の公開を終了する。ブラウザープロファイルに残る CMS データを削除する。検証用リポジトリの仮 PR、ブランチと招待を整理し、証跡の保管期間をオーナーが決める。
