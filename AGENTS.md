# LATEED GAMES リポジトリでの作業

- 対象は `hitosh308/lateed-games` です。クラウドでは既存の `lateed-games-dev` を使用します。
- `main` を基準に作業ブランチを作り、変更をレビュー用PRにまとめます。オーナー承認を得るまで `main` へマージしません。
- Astro の静的出力と、`/ja/`・`/en/` から始まる末尾スラッシュ付きURLを維持します。ページを追加するときは両言語の内容と内部リンクを確認します。
- ゲーム紹介は `src/content/games/` の Markdown、共通の翻訳文言は `src/i18n/messages.json` で管理します。
- 依存関係の変更時は `package-lock.json` を更新し、`npm audit` の結果を確認します。検証は `npm ci`、`npm run check`、`npm run build`、`npm test` を実行します。
- リポジトリは Public です。認証情報、秘密鍵、アクセストークン、未公開のゲーム情報やシナリオの混入を差分で確認します。
- 他のゲームのリポジトリ、さくらインターネットの設定、DNS、配備設定は、本リポジトリの開発作業から変更しません。
- 詳細な手順は [開発ガイド](docs/development.md) を参照してください。
