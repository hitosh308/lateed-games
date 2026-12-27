# WEB-003A-FIX01｜CMS 技術試作の安全性改善

対象は `hitosh308/lateed-games` の [PR #2](https://github.com/hitosh308/lateed-games/pull/2)。着手時の PR head と作業ブランチは `d2f492ef1870df610003293a0dd49d49583158ae`。本書の認証方式と Ruleset はオーナーの判断に用いる設計案。

## 依存関係とブラウザー配布物

WEB-003A の高重大度 **8 件**は、`trim <0.0.3` の正規表現によるサービス拒否（ReDoS、CVSS 7.5）1 件と、その依存経路に対する 7 件の報告。大量の空白を含む入力を脆弱な実装が処理すると、処理時間が増え、該当する Markdown 処理を実行するプロセスやブラウザーの応答性に影響する。npm の監査件数だけでは、配布済みの JavaScript に含まれる版は判断できない。 [GHSA-w5p7-h5w8-2hfq](https://github.com/advisories/GHSA-w5p7-h5w8-2hfq)

| 監査対象 | 原因への経路 |
| --- | --- |
| `trim` | 直接の指摘。修正版は `0.0.3` 以上。従来の npm ロックは `0.0.1`。 |
| `remark-parse`、`mdast-util-to-hast` | Markdown の解析と構文木の変換に使う `trim`。 |
| `remark-rehype` | `mdast-util-to-hast` 経由。 |
| `decap-cms-widget-markdown`、`decap-cms-widget-richtext` | `remark-parse`、`remark-rehype` 経由。 |
| `decap-cms-app`、`decap-cms` | 上記の Decap ウィジェットを使用。 |

npm の `latest` は `decap-cms@3.20.0`。この版を維持し、CMS 専用の `overrides` で `trim@0.0.3` に固定した。修正済みの最小版で、既存の依存先と互換性のある `trim`、`left`、`right` を提供し、公式ブラウザー配布物に組み込まれた版とも一致する。将来の Decap 更新時は配布物と監査を照合し、通常の依存解決で修正版が入る時点で上書きを削除できる。ライブラリ自体には npm の非推奨表示があり、長期的には上流の Markdown 依存更新が候補になる。

**公式配布物は WEB-003A の時点で修正済みだった。** `decap-cms@3.20.0` の JavaScript と対応ソースマップ 190 組を調べた。対象の `trim` は 2 つのエントリーファイルにあり、どちらも `trim@0.0.3` の配布ソースと一致した。実行される `decap-cms.js` にも、ネイティブの `trimRight` と、末尾を 1 文字ずつ調べる修正版の実装が入っていた。配布物を改変せず、Playwright が `/admin/` のスクリプト取得を捕捉して SHA-256 を照合し、対応するソースマップの `trim` モジュールをインストール済みソースと比較する。確認したスクリプトの SHA-256 は以下。

```text
4dee00f3b9dac859ad589cdfe7a821eb38e7f6dc8ffd0da7b21e6a0ef248b4d8
```

監査で 0 件となる範囲は、実行時点の npm アドバイザリと各ロックファイルに限る。今回の照合は対象の `trim` と固定版のブラウザー配布物を対象とする。 [Decap CMS 3.20.0](https://www.npmjs.com/package/decap-cms/v/3.20.0) · [trim 0.0.3](https://www.npmjs.com/package/trim/v/0.0.3)

## 認証方式の比較と推奨案

| 観点 | GitHub OAuth App + PHP | GitHub App + PHP、ユーザーアクセストークン |
| --- | --- | --- |
| GitHub 権限 | `public_repo` とユーザー本人の権限。本人が書き込める他の Public リポジトリにも及ぶ。試作は数値 ID と対象リポジトリの Write 権限を照合してからトークンを渡す。 | アプリを試験対象リポジトリだけにインストールし、アプリ権限とユーザー権限の共通範囲で操作する。初期候補は Metadata Read、Contents Write、Pull requests Write。PR ラベル操作がこの構成で通るか確認し、通常の Issue を使う機能に限って Issues Write を検討する。 |
| Decap との互換性 | GitHub バックエンドの既定のポップアップ連携を利用。試作は state、PKCE、Origin、権限をモックで確認済み。 | ポップアップ連携を流用できる見込み。Decap 3.20.0 と App ユーザートークンで認証ヘッダー、ユーザーとリポジトリ照会、ファイル・画像、Git 参照、PR・ラベルの一連の操作が通るか未検証。 |
| 実装・運用 | 小。既存 PHP 試作を実機で検証し、編集者アカウントとトークン失効を運用する。 | 中。アプリの登録・限定インストール、権限の設計、短命トークンの期限切れと再認証が加わる。期限付きユーザートークンは通常 8 時間。更新を実装する場合は refresh token をサーバー側で扱う。試用時は再ログインでの回復も確認する。 |
| 費用 | 既存契約で PHP・セッション・外向き HTTPS を使える場合、追加月額 0 円見込み。 | 同じ PHP 基盤を使える場合、追加月額 0 円見込み。権限・期限切れの検証工数は増える。 |

**次の限定検証には GitHub OAuth App + PHP、正式候補としては GitHub App の互換性評価を推奨する。** PHP の標準ポップアップ経路は既存のモックを使って低工数で検証できる。正式運用でトークンを対象リポジトリに限定する場合は、編集者本人の権限も反映する GitHub App のユーザートークンを優先候補にする。どちらも Decap に渡したトークンのブラウザー内漏洩対策と、GitHub 側の `main` 保護が必要。検証結果を基にオーナーが選定する。 [GitHub App と OAuth App の違い](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps) · [OAuth のスコープ](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps) · [GitHub App のユーザーアクセストークン](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)

## Public リポジトリの Rulesets 構成案

リポジトリの **Settings → Rules → Rulesets → New branch ruleset** で下表を設定する。Public リポジトリのブランチ Rulesets を使用する。

| 項目 | 設定案 |
| --- | --- |
| 名前・適用 | `main-owner-review-and-ci`、Enforcement status は **Active**。対象ブランチは `main` の完全一致（`refs/heads/main`）。 |
| Bypass list | **空**。リポジトリ管理者、オーナー、GitHub App、Actions、編集者の迂回例外を追加しない。 |
| Require a pull request before merging | **有効**。Required approvals **1**、Require review from Code Owners **有効**、Dismiss stale pull request approvals when new commits are pushed **有効**。Require approval of the most recent reviewable push と Require conversation resolution も **有効**。 |
| Require status checks to pass | **有効**。既存のワークフロー `CI` のジョブ `verify` を実行履歴から選び、期待するソースに **GitHub Actions** を指定。GitHub 画面でチェック名を確認し、Require branches to be up to date before merging を **有効**にする。 |
| 参照の保護 | Block force pushes と Restrict deletions を **有効**。承認済み PR のマージが通るよう、迂回者だけに更新を許す Restrict updates は無効のままにする。直接更新は必須 PR の規則で拒否する。 |

`main` 上の `.github/CODEOWNERS` を `* @hitosh308` とし、CMS 設定・コンテンツ・メディア、CI、CODEOWNERS 自体をオーナーのレビュー対象に含める。GitHub は PR のベースブランチの CODEOWNERS を使用するため、初回はオーナーが別の変更として内容を承認し、`main` への反映後に承認要件を有効にする。CMS は別の非管理者編集アカウントで使い、オーナーは PR を作成しない。これによりオーナーが承認でき、最後の変更を push した当人がその変更を承認する状況も避けられる。運用上の公開操作は、確認後にオーナーが GitHub 画面で行う。管理者には Ruleset 自体を変更できる権限があるため、ルール変更もレビュー対象として扱う。 [Rulesets の作成](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository) · [ルールの動作](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets) · [CODEOWNERS](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners)

## CMS からの `main` 更新経路

標準の GitHub REST バックエンド（`open_authoring: false`、既定の `use_graphql: false`、`branch: main`）を調査した。実装の確認箇所は npm 同梱の `decap-cms-backend-github@3.11.1` の `src/API.ts`、`src/implementation.tsx` と、`decap-cms-core@3.23.0` の `src/backend.ts`、`src/actions/editorialWorkflow.ts`、`src/actions/mediaLibrary.ts`。

| CMS 操作 | GitHub 上の操作 | 保護・運用 |
| --- | --- | --- |
| 下書きの作成・更新、記事の一部として追加した画像 | `editorialWorkflowGit` が `cms/…` に保存し、初回に PR を作成する。レビュー中への変更は PR のラベル更新。 | `cms/…` の更新を許す。保護ルールは `main` のみに適用。 |
| 「公開」 | `mergePR` が PR マージを要求する。REST バックエンドは HTTP 405 の場合に `forceMergePR` に進み、コミット作成後に `patchBranch(this.branch, …)` を呼ぶ。 | GitHub が承認・CI 不足の PR マージと直接の参照更新を両方拒否する。承認後は GitHub 画面から公開。 |
| 公開済み記事の削除・未公開化、公開済み画像の削除 | `deleteFiles` → コミット → `patchBranch(main)`。未公開化はまず公開済みファイルを削除し、成功後に下書き保存へ進む。 | 必須 PR と迂回なしで拒否する。対象ファイルの削除や差し戻しは通常の PR を作る。 |
| メディアライブラリで単独アップロード・置換、エディトリアルワークフローを無効にした保存 | 単独画像や `useWorkflow: false` の保存は `persistFiles` → コミット → `patchBranch(main)`。単独で既存画像を置き換える際は削除も試みる。 | 直接更新を拒否する。画像は記事の下書きに添付するか、素材のみの PR で変更する。 |

必須 PR が対象とするのは `main` の参照更新。途中で Git オブジェクトが作成される場合も、`main` は承認済み PR を経由して進むことを確認する。承認・CI・公開待ちラベルはそれぞれ独立しており、CMS の状態は GitHub の承認を代行しない。

## 検証の範囲とオーナー操作

- ローカルでは既存サイトと CMS のクリーンインストール、型チェック、静的ビルド、既存テスト 7 件、CMS ブラウザーテスト 4 件、PHP 認証モックが成功。双方の npm 監査は 0 件。CMS ブラウザーテストでは固定配布物の照合に加え、日英 Markdown と JSON の作成・更新・削除、画像アップロード、下書き・レビュー・公開を確認した。再実行手順は [WEB-003A の検証手順](WEB-003A.md#検証結果) を参照。
- PR #2 の GitHub Actions は既存の `CI / verify` を使用する。CMS 専用の Playwright と PHP モックは上記のローカル結果で確認する。 [PR #2 のチェック](https://github.com/hitosh308/lateed-games/pull/2/checks)
- オーナーが適用時期、テスト用の Public リポジトリ、担当者を承認する。仮データだけのリポジトリで CODEOWNERS と Ruleset を有効にし、GitHub 上の必須チェック名と登録元を確認する。
- 別編集者の PR で、オーナー承認前、CI が失敗または未完了、承認後の追加コミットの各ケースで CMS と GitHub のマージ拒否を確認する。メディア単独操作、削除・未公開化、直接 push でも `main` が進まないことを確認し、新しいオーナー承認と CI 成功の後に GitHub 画面からテスト用 PR をマージする。
- オーナーが実機検証を承認した後に、専用の App と編集アカウントでログイン・権限拒否・トークン保管と失効を確認する。App の実認証、さくら上の挙動、GitHub 上での Ruleset 強制は未検証。
