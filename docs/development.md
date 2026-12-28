# 開発ガイド

## 採用技術

| 技術 | バージョン | 選定理由 |
| --- | --- | --- |
| Node.js | 24.22.3 LTS | `lateed-games-dev` に導入済みの LTS で、Astro 7 と Tailwind CSS のビルド要件を満たす。ローカルと CI は `.nvmrc` を共用する。 |
| npm | 11.19.1 | 採用した Node.js の配布版に付属し、同じバージョンでロックファイルから依存関係を復元できる。 |
| Astro | 7.5.3 | Node.js 24 に対応する安定版。静的HTMLの生成と Markdown コンテンツのスキーマ検証を標準機能で扱える。 |
| Tailwind CSS、`@tailwindcss/vite` | 4.3.5 | Astro 7 の Vite 8 に対応する安定版。公式 Vite プラグインで組み込む。 |
| TypeScript、`@astrojs/check` | 6.0.3、0.9.12 | チェッカーの対応範囲に含まれる安定版を使用し、Astro の厳格な設定でページとテストを検査する。 |
| `@types/node` | 24.19.5 | Node.js 24 系の API を、Playwright 設定とテストで型チェックする。 |
| Playwright | 1.66.1 | Node.js 24 に対応する安定版。Chromium で静的成果物の画面とリンクを確認できる。 |

## 環境構築とビルド

1. `.nvmrc` に記載された Node.js を導入します。nvm の場合はリポジトリのルートで `nvm install`、`nvm use` を実行します。
2. `node --version` と `npm --version` が上の表と一致することを確認し、`npm ci` を実行します。
3. `npm run check` で Astro と TypeScript を検査し、`npm run build` で `dist/` にプレビュー用静的ファイルを生成します。

プレビューは全ページ noindex です。利用者の言語選択のみをブラウザーの `lateed-language` キーに保存します。正式公開の条件と `SITE_BUILD_MODE=release` の制御は [データ契約](web-contract.md#ビルドと正式-release) を参照してください。

URLの末尾スラッシュに対応するため、各ページはディレクトリ内の `index.html` に出力されます。404用のファイルは `dist/404.html` です。将来さくらインターネット スタンダードへ配備する際は、存在しないURLがこのファイルをHTTP 404で返すようにサーバー側の動作を確認します。

## HTTPプレビュー

開発時は `npm run dev` を実行します。静的ビルドの確認には、次のコマンドを使用します。

```sh
npm run build
npm run preview -- --host 0.0.0.0 --port 4321
```

同じ端末では `http://localhost:4321/` を確認します。Codex Cloud は既存環境 `lateed-games-dev` の HTTP Preview ポート 4321 を使用します。プレビューURLのホスト名を許可するには、起動コマンドに `--allowed-hosts <プレビューURLのホスト名>` を追加します。ホームディレクトリへの書き込みが制限される環境では、Astro コマンドを `ASTRO_TELEMETRY_DISABLED=1` 付きで実行できます。

## テストと CI

```sh
npm run build
npx playwright install --only-shell chromium
npm test
npm audit
```

システム依存関係が不足する Linux では、ブラウザのインストール時に `--with-deps` を追加します。環境に Chromium が用意されている場合は、`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium npm test` のように実行ファイルを指定できます。テスト用サーバーは `127.0.0.1:4322` を使うため、4321 のプレビューと並行して実行できます。

`main` 宛て PR と `main` への push で、GitHub-hosted Linux runner の `verify` が型チェック、静的ビルド、Chromium、PHP 認証モックと固定 SHA の配備成果物を検査します。npm のダウンロードキャッシュを使用し、GitHub トークンの権限は `contents: read` です。

本番 CMS と静的配備の試験には PHP 8.2 以上、rsync、OpenSSL、Chrome/Chromium を使います。CMS のブラウザー試験はパッケージ用の同じファイルを展開し、ループバックの HTTPS 経由で PHP の認証入口と GitHub モックを通します。

```sh
npm ci --prefix cms-prototype
php cms-prototype/oauth/broker.test.php
node --test cms-production/tests/release.test.mjs
npx playwright test -c cms-production/playwright.config.ts
```

本番版の Decap は `cms-prototype` のロックファイルにある `decap-cms@3.20.0` の配布物から生成します。パッケージ生成器は元のバンドルの SHA-256 を照合し、認証情報をページのメモリに保持する変更と、OAuth ポップアップの送信元ウィンドウを照合する変更を適用します。WEB-010C では、保存前検証に失敗したときの再保存と、ニュースの単言語 Markdown の処理にもバンドル内の限定的な修正を適用します。バージョン更新時は配布ファイル・変更箇所・ブラウザー試験を確認します。 [本番配備手順](cms-production/WEB-010A-owner.md)

正式コレクションのブラウザー試験では、ログイン、保存された日英 Markdown／JSON、PR の作成と状態変更をループバック内で検証します。画面キャプチャを取得する場合は、`CMS_SCREENSHOT_DIR` に Git 管理外のディレクトリを指定して CMS の Playwright テストを実行します。 [CMS の編集・更新・切戻し手順](cms-production/WEB-010C-owner.md)

## ディレクトリと責務

| パス | 内容 |
| --- | --- |
| `src/pages/` | 言語選択、日英トップ、作品・ニュース・サポート・法務、404。 |
| `src/layouts/`、`src/components/shared/` | 共通 HTML、ナビゲーション、フッター、共通 UI。 |
| `src/styles/` | Tailwind CSS、共通トークン、作品別テーマ。 |
| `src/content/` | 日英 Markdown ペア、ブランド設定、FAQ、素材レジストリ。 |
| `src/content.config.ts`、`src/lib/content/` | コレクション、厳密な形状・整合性検証、ページ用の型付きビュー。 |
| `src/lib/routing.ts`、`src/lib/seo.ts` | 共通 URL 生成、言語切替、SEO。 |
| `src/i18n/` | 対応言語と共通 UI 文言。 |
| `public/media/` | 承認済み実ファイル。追加時はレジストリにも登録。 |
| `tests/foundation/`、`tests/fixtures/` | 契約、静的ビルド、ブラウザー操作と架空 fixture。 |
| `docs/`、`.github/workflows/` | 開発文書と CI 定義。 |

新しい作品は `src/content/games/ja/` と `src/content/games/en/` に同名の Markdown ファイルを追加します。共有項目を揃えると、作品一覧と日英詳細 URL が生成されます。記事を追加する場合は `src/content/posts/{ja,en}/` を使います。スキーマと入力例は [データ契約](web-contract.md) と [テスト用 fixture](../tests/fixtures/) を参照してください。

## Git・PR運用

- 最新の `main` を基準に、タスクごとに作業ブランチを作成します。
- PRの接続先は `hitosh308/lateed-games` の `main` です。PRにはタスク番号、変更の要約、検証結果、残っている課題を記載します。
- CIの成功とオーナーの承認を確認してからマージします。

## 公開リポジトリの取り扱い

- コミット前に差分を見て、認証情報、秘密鍵、アクセストークン、未公開のゲーム情報やシナリオが含まれていないことを確認します。
- `public/` と `dist/` の内容は公開可能なものに限ります。プレビューは noindex とし、Cloud の認証付き HTTP プレビューで共有します。正式公開には [WEB-012 のオーナー操作手順](cms-production/WEB-012-owner.md) を使用します。
- 依存関係の更新時は `npm audit` を実行し、解消できない脆弱性の重大度と影響をPRに記録します。
- Astro 7.5.3 の SVG 最適化が使う `svgo@4.1.0` には、脆弱性対応のため `css-select@7.0.0` と `css-what@8.1.0` を指定しています。Astro または SVGO の更新時に解決バージョンを確認し、上流で解消されたら上書きを削除します。

Markdown 検査の `@astrojs/markdown-satteri@0.5.1`、重複 JSON キー検査の `jsonc-parser@3.3.1`、バイナリ画像検査の `sharp@0.35.6` は既存ロックファイルのバージョンを直接指定しています。
