# WEB-003A Decap CMS・GitHub 認証技術試作

着手時の `origin/main` は `a8939b1966824d93f387ba4472f44c351ad6d85e`。指定コミットとの差分は 0 件。作業ブランチは `codex/web-003a-cms-prototype`。

## 試作の起動

Node.js 24.22.3、npm 11.19.1、Git を使う。Decap CMS は npm の `latest` に登録された安定版 `decap-cms@3.20.0` を固定した。スクリプトタグ向けの公式配布物をローカルから配信する。ローカル Git バックエンドは `@decap/cli@0.2.1` の `dev` API、HTTP サーバーは `express@4.22.3` を使う。依存定義とロックファイルは試作ディレクトリ内に置いた。

```sh
npm ci
npm ci --prefix cms-prototype
npm run build
npm --prefix cms-prototype run local
```

同じ端末のブラウザーで `http://127.0.0.1:4323/admin/` を開き、**ログイン**を選ぶ。起動ごとに `cms-prototype/.local/repo-*` に仮データ専用の Git リポジトリを生成する。保存先はターミナルに表示される。リモートは作成しない。ループバックにバインドし、書き込み用 API は Host と Origin の完全一致を要求する。同じ端末で動くプロセスは信頼境界内にある。

仮記事は `cms-prototype/content/articles/{ja,en}/` の Markdown、仮データは `cms-prototype/content/records/{ja,en}/` の JSON。Decap の `multiple_folders` で同じスラッグの日英ファイルを組にする。記事の画像フィールドから追加した画像は仮記事と同じ下書きに保存され、両言語が同じ画像を参照する。素材の保存先は仮リポジトリの `public/admin/prototype-media/`。

Astro が静的に出力する `/admin/` では、試作用 Git バックエンドを検出した場合に管理画面を読み込む。Cloud HTTP プレビューなど別ホストでは案内が表示される。PHP、CMS のベンダーバンドル、仮データは `dist/` に含まれない。試作の管理画面には検索登録抑止を指定している。

### 検証結果

| 項目 | 検証内容 |
| --- | --- |
| 既存サイト | `npm ci`、`npm run check`、`npm run build` が成功。Chromium 7 件成功。静的ルート、日英遷移、404 を確認。 |
| CMS の Chromium テスト | 3 件成功。日英 Markdown の作成・更新・画像追加・レビュー・公開・削除、日英 JSON の作成・更新・下書き削除、別 Origin と不正 Host の拒否。下書きとレビュー時点では試作リポジトリの `main` が動かず、公開時に仮コミットがマージされることを検査。 |
| PHP | 全 PHP ファイルの構文、GitHub をモックした OAuth の成功・拒否と Decap 応答形式を確認。PHP 8.5.13 CLI（Wasm）で実行。 |

再実行コマンドは以下。環境に Chromium がある場合は Playwright インストールを省略し、`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` にブラウザー実行ファイルを指定できる。

```sh
npx playwright install --only-shell chromium
npx playwright test --config cms-prototype/playwright.config.ts
php cms-prototype/oauth/broker.test.php
npm audit
npm audit --prefix cms-prototype
```

画面記録は [コレクション](collections.png)、[日英エディター](editor.png)、[レビュー中のワークフロー](workflow.png)。

変更対象は `public/admin/` の静的画面・起動スクリプト・設定、`cms-prototype/` の独立した依存定義・ローカル起動・仮データ・OAuth・テスト、`docs/cms-prototype/` の技術報告と画面記録。

## 認証方式の比較

| 方式 | Decap との接続 | 構築・運用 | 追加費用の見込み | GitHub 権限と秘密情報 | さくらへの適合・拡張性 |
| --- | --- | --- | --- | --- | --- |
| さくらの PHP + GitHub OAuth App | 標準 GitHub バックエンドのポップアップ契約を利用 | 小〜中。PHP セッションと cURL を使い、設定・更新・監査を既存契約に集約 | 現契約で動作すれば月額追加 0 円 | `public_repo`、編集者の数値 ID と対象リポジトリの Write 権限を確認。秘密は公開ディレクトリ外へ | 同一オリジンを維持しやすい。複数サイトや権限分離が必要なら broker を再設計 |
| Cloudflare Workers + GitHub OAuth App | 同じポップアップ契約。別オリジンなら両側の許可先を固定 | 中。Workers の配備・監視に加え、state を一回だけ消費できる保存方式が必要 | 無料枠内で追加 0 円の可能性。状態保存を含む枠と課金条件は契約時に確認 | OAuth スコープは PHP と同じ。秘密は Workers Secrets で管理 | PHP 要件に依存せず、別系統で保守。設定・障害対応先は増える |
| GitHub App + 自前 broker | App のユーザーアクセストークンで Decap の全 API 呼び出しが通るか要試験 | 中〜大。App 登録・対象リポジトリへの導入、権限設計、期限切れと再取得の処理が必要 | App 作成と既存実行基盤を使う前提で追加 0 円の可能性 | 導入対象を限定し、Contents / Pull requests / Issues など実際に必要な権限を絞れる。秘密はサーバー側に保管 | PHP や Workers 上で実装可能。複数リポジトリや短命トークンを要する運用に向く |
| Netlify Identity + Git Gateway | Decap の Git Gateway バックエンドを利用できる構成がある。新規利用可否を契約・設定で確認 | 中。ユーザー管理と外部サービスの設定・運用が増える | 無料枠で収まるか未確認 | ブラウザーに GitHub トークンを渡さずに済む構成。サービスに付与する GitHub 権限を別途確認 | さくらとは別サービスに依存。編集者の GitHub アカウントを不要にできる |

既存契約内で使える **さくらの PHP + GitHub OAuth App** を第一候補とする。同一オリジンで Decap の標準通信を使え、追加サービスが不要になる見込み。OAuth App の `public_repo` は対象の 1 リポジトリに限定できず、編集者が書き込める他の公開リポジトリにも及ぶ。専用の非管理者編集アカウントに書き込み先を絞る。対象リポジトリ単位のトークン制限が要件なら GitHub App を優先し、互換性を検証する。

参考資料は [Decap GitHub バックエンド](https://decapcms.org/docs/github-backend/)、[GitHub OAuth の認可フロー](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)、[GitHub OAuth スコープ](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)、[GitHub App と OAuth App の違い](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps)、[さくらの PHP 設定](https://help.sakura.ad.jp/rs/2254/)、[Workers 料金](https://developers.cloudflare.com/workers/platform/pricing/)、[Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)、[Decap Git Gateway](https://decapcms.org/docs/git-gateway-backend/)。選定時に実環境の契約・仕様・提供状況を確認する。

## PHP 認証試作の脅威と対策

| 脅威 | 試作での対策と実環境での確認 |
| --- | --- |
| ログイン CSRF、コールバックの差し替え・再利用 | 256 ビットのランダムな state を PHP セッションに保存し、5 分以内に定数時間比較で確認する。一致した state はトークン交換前に消費する。S256 PKCE を併用し、開始時にセッション ID を再発行する。Cookie は Secure、HttpOnly、SameSite=Lax、Host 限定。 |
| リダイレクトの差し替えと任意サイトからの起動 | 設定から単一の HTTPS コールバックを組み立て、開始・交換の両方で同じ URI を使う。リクエスト由来のリダイレクト先を採用しない。開始時に Host、Fetch Metadata、Decap の provider・site ID・scope を照合する。外部応答へのリダイレクト追従は無効。 |
| ポップアップから別サイトへのトークン流出 | Decap の `authorizing:github` に応じるメッセージは、送信元ウィンドウと Origin が一致したときだけ受け入れる。返信先は固定 Origin。nonce 付き CSP、フレーム禁止、no-store、no-referrer を設定する。同一オリジン上の XSS には別途対策が要る。 |
| トークン・認証情報の漏洩 | OAuth 秘密は公開領域外の 0600 ファイルとし、本文や URL に出さない。GitHub トークンは成功時に Decap のブラウザーへ渡る。DevTools、拡張機能、共有端末、同一オリジンの JavaScript からの取り出しを想定し、専用ブラウザープロファイルを使い、離任時・漏洩時に GitHub 側で失効する。サーバーのエラーログ・アクセスログ・監視設定でコードや state のクエリを記録しないよう実機で確認する。 |
| 未許可のアカウントによる編集 | 応答トークンの scope が `public_repo` と一致すること、`/user` の ID が許可リストにあること、対象が Public で当人に Write があることを PHP で確認する。Admin・Maintain は拒否する。Decap のコレクション設定は画面の編集先を定める。トークンの行使範囲は GitHub 権限に従うため、`main` 保護と対象パスすべてのレビューを必須にする。 |
| Public リポジトリからの漏洩 | ブランチ、PR、差分、添付を含め第三者から読める前提で、公開可能なデータだけを保存する。秘密を誤って push した場合は GitHub 側で失効・再発行し、履歴の除去範囲を確認する。 |
| 依存の脆弱性・画像の悪用 | CMS のコードを同一オリジンから配信し、CSP でスクリプト・接続先を制限する。ローカル CSP は `unsafe-eval` を許可しないため、Decap のブラウザー内 JSON Schema 検証はスキップされる。公開前に依存監査とブラウザー配布物の修正を確認する。画像の種類・実体・サイズを検証し、アップロード領域で PHP などの実行を無効にする対策は正式運用の設計で確認する。 |

`npm audit` は既存サイトで 0 件。WEB-003A の初回監査で試作依存に高 8 件（直接のアドバイザリは `trim` の ReDoS 1 件、残りは伝播）が報告された。FIX01 で npm の `trim` を `0.0.3` に更新し、公式ブラウザーバンドルに同じ修正版が含まれていることを確認した。再監査と回帰テスト、最新の認証・保護ルールの設計は [FIX01 報告書](WEB-003A-FIX01.md) を参照。 [GHSA-w5p7-h5w8-2hfq](https://github.com/advisories/GHSA-w5p7-h5w8-2hfq)

## PR を使う公開手順

1. CMS の編集者が下書きを保存する。固定版の標準 GitHub バックエンドは初回保存時に `cms/…` ブランチと通常の GitHub PR を作成し、CMS 内の下書き状態をラベルで管理する。この時点で既存 CI が起動する設計。
2. CMS で「レビュー中」に移し、オーナーが GitHub の PR で変更・画像・CI の成功を確認する。編集が追加されたら新しいコミットを対象にする。
3. GitHub でオーナーが承認し、GitHub の PR から `main` にマージする。CMS の公開ボタンは PR のマージを要求し、REST 実装は条件によって `main` の参照更新も試みる。保護なしで UI の操作に任せると承認を経ない公開が起こりうる。
4. 将来の本番配備は承認済みの `main` の成果物を使用する設計とし、配備資格情報と配備設定は後続タスクで扱う。

GitHub の `main` に必須 PR、CODEOWNERS レビュー、必須ステータスチェック（現 CI の `verify`。GitHub 上の実名を確認）、変更後の承認取り消し、強制 push と削除の禁止を設定する。管理者やアプリを含め迂回例外を設けず、`CODEOWNERS` に仮コンテンツ、画像、CMS 設定、CI、CODEOWNERS 自身を含めてオーナーを指定する。全パスをオーナー担当とする構成でもよい。PR 作成者は自分で承認できないため、オーナーは別の非管理者編集者の PR をレビューする。一般の承認 1 件だけではオーナー承認の要件を満たさない。マージ競合や古い承認がある場合は公開が失敗することを確認する。

公開済みの記事・画像の削除やメディアライブラリ単独でのアップロードは、GitHub の実装上 `main` を直接更新しようとする経路がある。保護下では拒否されることを確認し、削除や単独の画像追加は通常の GitHub PR で行う。記事に付随する画像は記事の下書きへ含める。

参照先は [Decap editorial workflow](https://decapcms.org/docs/editorial-workflows/)、[GitHub 保護ブランチ](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)、[CODEOWNERS](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners)。挙動は npm の `decap-cms-backend-github@3.11.1` の `src/API.ts` と `src/implementation.tsx` で確認した。

## オーナー操作と実環境での残検証

1. オーナーが検証用 Public リポジトリと、同一 HTTPS オリジン上の検証 URL を承認する。常設 STG は前提にしない。本番用の正式 URL は `https://lateed-games.com/admin/`。
2. さくらの契約で PHP 8.2 以上、cURL、PHP セッション、HTTPS 判定、GitHub 宛て HTTPS 通信、Web 公開領域外の保管場所、ログ設定を確認する。公開用ファイルの差し替えで PHP が上書き・公開されない構成とする。
3. オーナーが GitHub OAuth App を登録し、固定コールバック `https://<検証ホスト>/cms-oauth/callback.php` を設定する。クライアント ID・秘密、数値の編集者 ID、および対象の Public リポジトリをサーバー側に設定する。設定方法は [PHP 試作手順](../../cms-prototype/oauth/README.md) を参照。
4. 検証用リポジトリでオーナー承認ルールを適用し、ログイン成否、PKCE、セッション Cookie、ポップアップ連携・拒否、ブラウザーのトークン保管と失効を試す。既存 CI と同等の必須チェックで、実 PR、CI、承認前・CI 失敗時・編集後の承認失効時のマージ拒否、直接更新拒否、オーナー承認後の GitHub マージを確認する。拒否試験は別の検証用リポジトリで行い、仮ファイルだけを使用する。
5. 検証後は試作用 OAuth App とトークンを失効し、仮データ・検証用設定を片付ける。正式 CMS のスキーマと画像検査、OAuth の採用、保護ルールの本サイト適用、承認後の自動配備は後続で判断する。

実 GitHub OAuth、さくら上の動作、Decap からの GitHub PR・マージ拒否・オーナー承認の強制は未検証。技術試作用コードのレビューでは、既存 CI がこのブランチのサイトを検査する。
