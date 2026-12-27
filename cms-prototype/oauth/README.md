# GitHub OAuth の PHP 試作

PHP の純粋処理と Decap 向け応答を、GitHub に接続せず確認できる。

```sh
php cms-prototype/oauth/broker.test.php
```

state の期限・単回消費・セッションへのひも付け、開始リクエストのオリジン、固定のコールバックと S256、scope、ユーザー ID、リポジトリ権限、Decap メッセージ形式を確認する。PHP の HTTP 実行環境、GitHub の実応答、ブラウザーと GitHub をまたぐポップアップの挙動は実環境で確認する。

## 単一オーナーの検証に使う設定

承認済みの B 案では `auth_mode: github_app_owner` と `owner_id`、`installation_id`、`repository_id` の数値 ID を使う。設定例、App 登録、非公開領域への配置、実機受入は [WEB-003B-02A オーナー手順](../../docs/cms-prototype/WEB-003B-02A-owner.md) を参照。

## 別の編集者を使う比較用設定

所有者の承認を受けた検証環境で、`auth.php` と `callback.php` を `/cms-oauth/` に配置し、読み込み先の `http.php` と `broker.php` への直接 HTTP アクセスを禁止する。テストファイルは配備対象外。PHP 8.2 以上、セッションと cURL が必要。以下は設定のキーを示すダミー JSON。実値は Web 公開ディレクトリ外の所有者専用 0600 ファイルに保存し、絶対パスを PHP 実行環境の `CMS_OAUTH_CONFIG` に設定する。

```json
{
  "origin": "https://cms.example.invalid",
  "repository": "example/cms-test",
  "client_id": "<oauth-app-client-id>",
  "client_secret": "<oauth-app-client-secret>",
  "editor_ids": [12345]
}
```

OAuth App のコールバックは固定の `https://cms.example.invalid/cms-oauth/callback.php`。後続検証で `/admin/` のプロキシ専用起動処理を GitHub 用に変更し、同一オリジンから Decap と OAuth を配信する。Decap の設定例は以下のとおり。CMS の CSP で `https://api.github.com` への接続を必要な範囲で許可し、既存の `editorial_workflow` と仮コレクションを使う。

```yaml
backend:
  name: github
  repo: example/cms-test
  branch: main
  base_url: https://cms.example.invalid/cms-oauth
  auth_endpoint: auth.php
  site_domain: cms.example.invalid
  auth_scope: public_repo
  open_authoring: false

publish_mode: editorial_workflow
```

PHP は HTTPS、Host、OAuth 開始ブラウザーの Fetch Metadata を検証する。GitHub を経由するポップアップの opener が保持され、同一オリジンからの応答が届くことを対象ブラウザーで確認する。CMS の `公開` 操作に対する最終的な制御は、GitHub の `main` の保護ルールで行う。

GitHub App のユーザー認証を試す場合は、`auth_mode: github_app`、インストールとリポジトリの数値 ID、同じリポジトリを参照する検証用 Decap 設定を使う。App の登録・権限・実機確認は [WEB-003B-01 オーナー手順](../../docs/cms-prototype/WEB-003B-01-owner.md) を参照。
