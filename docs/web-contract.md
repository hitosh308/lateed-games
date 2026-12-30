# LATEED GAMES サイトデータ契約 v1

WEB-007A（7A-D01〜05）に基づく WEB-007B のインターフェース。Astro の静的生成時に Content Collections が形状を検査し、コンテンツサービスが日英ペア・参照・公開条件を照合します。

## 保存先とキー

| ファイル | 論理キー・用途 |
| --- | --- |
| `src/content/games/{ja,en}/{slug}.md` | 同一 slug が1作品。両言語必須。 |
| `src/content/posts/{ja,en}/{slug}.md` | 同一 slug が1記事。通常記事は一言語から公開可能。 |
| `src/content/settings/site.json` | ブランド紹介、注目作品、フッター、連絡先。サイト名は `LATEED GAMES`、既定言語は `ja`。 |
| `src/content/support/faq.json` | 一意の `id` を持つ日英 FAQ。任意で作品を参照。 |
| `src/content/media/registry.json` | 一意の `id` と一意の公開パスを持つ素材。 |
| `src/content/legal/{ja,en}/privacy.md` | 言語別のプライバシー情報。初回公開には承認済みの日英ペアが必要。 |

すべて `schemaVersion: 1` を使います。作品・記事の ID はファイルパスから生成します。slug は英小文字・数字と区切りのハイフンで最大80文字、作品と記事は別の名前空間です。日付は実在する暦日の文字列 `YYYY-MM-DD` です。YAML では日付を引用符で囲みます。未知のキーと同一マップ内の重複キーはエラーになります。

### 作品・記事・法務

- 作品の日英共通項目は `schemaVersion`、`publication`、`webApprovalRef`、`sortOrder`、`status`、`platformLabelCode`、`steamUrl`、`demoUrl`、`demoApproved`、`releaseDate`、`theme`、`heroAsset`、`gallery`。翻訳する項目は `title`、`genre`、`summary`、任意の `storyHeading`、`features`（最大8件）、`seo`、本文です。
- 記事の日英共通項目は `schemaVersion`、`publication`、`webApprovalRef`、`type`、`important`、`gameSlug`、`publishDate`、`updatedDate`、`featuredImage`。翻訳ごとの項目は `localeReady`、`title`、`excerpt`、`seo`、任意の `externalLinks`、本文です。種別は `announcement`、`devlog`、`update`。公開候補には公開日が必要です。重要告知の公開には `localeReady: true` の日英ペアが必要です。
- 法務は `publication`、`webApprovalRef`、`title`、`revisedDate`、`seo`、本文を保存します。法務の準備中ページは公開候補の法務情報が揃うまでプレビューに表示します。
- `seo` は `title`（最大80文字）、`description`（最大200文字）、任意の `ogImage`（素材 ID）。通常タイトルは120文字、短い説明は300文字、見出しは80文字、FAQ 質問は200文字を上限とします。Markdown ファイルの上限は128 KiB、本文は32,000文字です。本文の見出しはレベル2から始めます。HTML と直接指定の画像は使用できません。リンクの既定の許可範囲はサイト内の正規パスと正規 Steam アプリ URL です。ニュース本文の拡張は [WEB-018 の編集手順](cms-production/WEB-018-owner.md) を参照してください。
- `draft` はプレビュー用、`ready` は公開候補です。`ready` の各データに、台帳で追跡できる非秘密の `webApprovalRef` が必要です。GitHub 掲載と Web 掲載の承認は台帳で確認します。公開判定の基準日は JST、テスト等では `SITE_BUILD_DATE=YYYY-MM-DD` で固定できます。

### 状態と Steam リンク

| `status` | 主 CTA |
| --- | --- |
| `development` | 自言語のお知らせ一覧。プラットフォームは `steam_planned`。 |
| `announced` | Steam でウィッシュリスト登録。 |
| `released` | Steam で購入。 |
| `on_sale` | Steam で確認。 |

Steam URL は `https://store.steampowered.com/app/{数値ID}/` の形式です。購入系 CTA の公開には作品の Web 承認と URL が必要です。体験版の追加 CTA には `demoApproved: true` と `https://play.lateed-games.com/{slug}/` 配下の URL が必要です。体験版の公開は台帳でも確認してください。未確定の CTA はリンクを出さず案内文を表示します。

### 設定・FAQ・素材

- `brandIntro`、任意の `footerText`、FAQ の `question`／`answer`、素材の `alt`／`caption` は `{ ja, en }` のプレーンテキストです。FAQ の `link` を使う場合は `label` と `path` をそれぞれ日英で指定します。許可する SNS・外部 FAQ リンクは個別承認後に追加します。初期の `socialLinks` は空配列です。CMS 保存時と静的ビルド時に、掲載停止中の行も含めて同一 SNS プロフィールの重複を拒否します。同じ種別の複数アカウントを登録できます。比較時は許可ホストの別表記、パス末尾のスラッシュ、ハンドルの大文字・小文字を同一視します。YouTube のチャンネル ID は大文字・小文字を区別します。
- `settings.featuredGameSlug` は公開候補の作品を参照します。連絡先は初期状態 `{ "state": "preparing" }`。 `available` には承認と到達確認を済ませた `email`、`webApprovalRef` が必要です。
- 素材の種類は `logo`、`concept`、`screenshot`、`illustration`、`videoPoster`、`favicon` です。`licenseRecordId`、`githubApproved`、`webApproved`、`githubApprovalRef`、`webApprovalRef` が必要です。装飾画像の空の alt は日英とも明示します。コンセプト画像には画面上で開発イメージと表示します。
- 承認済み実ファイルを `public/media/` に置き、正規化された `/media/…` のパスを登録します。許可形式は PNG、JPEG、WebP、AVIF。1ファイル8 MiB、縦横各10,000px、合計4,000万画素を上限とします。実ファイルの形式、寸法、デコード、単一フレームを検査します。未登録ファイルとシンボリックリンクはビルドを失敗させます。ロゴ原本は1700×1050。登録済み原本を保持し、トップ用とフッター用を個別に指定できます。未設定時のフッターロゴは `brand-logo-navy` です。ファビコンは検査済みの正方形 PNG を素材レジストリに登録します。

## 後続ページのインターフェース

| 窓口 | 利用方法 |
| --- | --- |
| `src/lib/content/index.ts` | `await loadSiteContent()` で検証済みデータを取得。ページでは各ビュー関数から表示情報を取得。 |
| 作品 | `getGames(lang, content)`、`getGame(lang, slug, content)`、`getGameCTA(game, lang)`。一覧は `sortOrder`、同順位は slug 順。 |
| 記事 | `getPosts(lang, content, { type, gameSlug, limit })`、`getLatestPosts(lang, content)`（最大3件）、`getPost(lang, slug, content)`、`getRelatedPosts(lang, gameSlug, content, limit)`。公開日の降順、同日は slug 順。 |
| サポート・設定 | `getFAQ(lang, content, gameSlug?)`、`getContact(content)`、`getSettings(lang, content)`、`getMedia(assetId, lang, content)`、`getPrivacy(lang, content)`。FAQ は `order`、同順位は ID 順。 |
| URL・SEO | `routePath(lang, kind, slug?)`、`getLocaleAlternates(route, content)`、`getLanguageSwitch(route, content)`、`makePageMeta(route, content, mode)`。 |
| UI | `SiteLayout` に `lang`、`route`、`meta`、`content` と任意の `theme` を渡します。各ページが h1 を一つ出力します。部品の Props は `src/components/shared/` を参照。 |

作品の `renderedStory`、記事・法務の `renderedBody` は遅延描画ハンドルです。Astro ページで `const { Content } = await detail.renderedBody()` のように解決し、`<Content />` で描画します。記事の結果は `published`、`untranslated`、`missing` の判別共用体です。元言語が公開対象の場合、未訳言語の一覧には載せず、同 slug の案内ページを静的生成します。案内ページは noindex で、正規 URL や hreflang の対象外です。

ページ担当は 008A（トップ／作品一覧）、008B（ニュース）、008C（サポート／法務）、009B（作品詳細）。CMS の正式コレクションは WEB-010 でこのファイル契約に接続します。共通スキーマと共通 UI の変更は担当間で調整します。

## ビルドと正式 release

- `npm run build` は既定で preview を生成します。全ページに noindex を付け、プレビューであることを表示します。下書きと公開候補は作品・記事の表示で判別できます。通常の初期プレビューは記事、FAQ、公開素材、正式法務が空です。記事詳細の骨格と未訳ページはテスト用の隔離ビルドで確認します。
- `SITE_BUILD_MODE=release npm run build` は作品・記事・法務の日英条件、Web 承認、参照、日付と公開素材を検証します。日英の承認済みプライバシーページが揃っていない場合は失敗します。正式公開には実データと画面の承認および本番受入が必要です。
- WEB-011 では release の公開ページに自己参照 canonical と承認済み素材の OGP を出力します。日英ペアの hreflang は相互参照し、言語選択と日英トップの3ページが共通の `x-default` として `/` を参照します。release の `sitemap.xml` は公開正規 URL のみを列挙します。preview は `robots.txt` で全体のクロールを拒否し、全 HTML に noindex を出力します。preview では canonical・hreflang・OGP・sitemap を出力しません。
- WEB-012 の生成器は固定 SHA が GitHub の `main` 履歴にあり、その SHA の `main` push CI が成功していることを確認してから、JST の当日で正式 release を生成します。静的サイトは SHA-256 台帳で照合し、CMS ZIP は同じ承認条件で単独生成できます。 [オーナー操作手順](cms-production/WEB-012-owner.md)
