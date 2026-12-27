# LATEED GAMES

複数のオリジナルゲームを日本語と英語で紹介する、LATEED GAMES 公式サイトの開発リポジトリです。現在のページは WEB-001A の動作検証用です。

## 開発を始める

Node.js 24.22.3 と npm 11.19.1 を使用します。nvm を使う場合は、リポジトリのルートで次を実行します。

```sh
nvm install
nvm use
npm ci
npm run dev
```

開発サーバーは `http://localhost:4321/` で起動します。静的ビルドを別端末や Codex Cloud から起動・確認する手順は [開発ガイド](docs/development.md#httpプレビュー) を参照してください。

## 検証

```sh
npm run check
npm run build
npx playwright install --only-shell chromium
npm test
npm audit
```

静的成果物は `dist/` に出力されます。Playwright はビルド済みサイトを起動し、生成ファイル、内部リンク、日英の画面遷移、404 を確認します。Linux のブラウザ用システム依存関係が必要な場合は、ブラウザのインストールコマンドに `--with-deps` を追加します。

## 本番 CMS と配備

`/admin/` と `/cms-oauth/` は本番 CMS パッケージで設置します。サイトの静的配備は承認済み `main` SHA ごとに手動で行います。 [オーナー向け設定・配備手順](docs/cms-production/WEB-010A-owner.md) · [実機受入](docs/cms-production/WEB-010A-acceptance.md)

## 検証用ページ

- `/` 言語選択
- `/ja/`、`/en/` 言語別トップ
- `/ja/games/the-last-world/`、`/en/games/the-last-world/` ゲーム紹介
- `/404.html` 404用成果物

開発環境、技術選定、ディレクトリ構成、Git・PR運用、セキュリティは [開発ガイド](docs/development.md) を参照してください。リポジトリ内の作業規則は [AGENTS.md](AGENTS.md) に記載しています。
