# WEB-015A｜隔離環境の検証結果

作業開始時に GitHub の `refs/heads/main` が指定の `7705225cf71dcd31b4723452594907900e755534` と一致することを確認し、`codex/web-015a-release-pull` を作成した。配備試験は一時ディレクトリの `HOME`、GitHub 応答のフィクスチャ、試験用署名鍵、PHP CLI 8.4、rsync 3.5 を使用した。

| 検証 | 結果 |
| --- | --- |
| `npm ci`、`npm ci --prefix cms-prototype`、`npm run check`、`npm run build` | 成功。Astro の型検査はエラー 0 件 |
| `node --test cms-production/tests/{release,pull-release}.test.mjs` | 31 件成功。新規配備、更新、同一版の再取得、旧版の再配備防止、排他、通信失敗・API 制限、中断復旧、切戻しを確認 |
| 成果物の拒否 | 署名なし、可変 Release、タグの SHA 違い、余剰 asset、ZIP の改変、壊れた ZIP、パストラバーサル、シンボリックリンク、実行形式を含む名前、マニフェストにないファイル、欠損を拒否 |
| 配備保護 | 公開ルートと CMS の `.htaccess`、`admin/`、`cms-oauth/`、OAuth 設定、シカクモの内容を配備前と照合 |
| 正式サイト成果物を使った通し試験 | 既存の正式ビルド処理で Astro の 14 ページを生成。ZIP、署名、フィクスチャの GitHub 応答、隔離先への rsync を通し、配備後の SHA を照合 |
| PHP 構文、OAuth ブローカー | 成功 |
| サイト Playwright | 61 件成功 |
| 本番 CMS 用 Playwright | 20 件成功。試験用 PHP ルーターと模擬 GitHub API を使用 |
| Actions 定義 | YAML と Bash の構文確認に成功。模擬 API で SHA のずれ、可変設定、CI 未成功、ブランチ・イベント・ワークフローの違いを拒否することを確認 |

この Cloud 環境では対象ブランチの Git push は成功した。GitHub REST API と PR 作成画面はアクセス制限で拒否されたため、レビュー PR の作成、GitHub 上の `verify` 成功、実リポジトリの不変化設定値は未確認。実 GitHub Release の発行と本番作業は承認後の [オーナー手順](WEB-015A-owner.md) に従う。
