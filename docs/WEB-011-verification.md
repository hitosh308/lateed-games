# WEB-011 多言語・SEO 検証結果

基準 main は `126bc8f5a81c1d98b58b412d9e719b1043eea601`。現行データの静的 preview と、架空の日英記事・法務・下書きを追加した隔離 release fixture を検証した。作品と OGP 素材は登録済みの承認データを使用した。

## ページ別の確認

現行 preview の HTML 14 ページで `lang`、ページ固有のタイトル・説明、h1 一つ、内部リンクを確認。日英ページの言語切替は対応する末尾スラッシュ付き URL を指す。言語選択と 404 は `lang="ja"` を使い、英語の選択肢・案内を個別に `lang="en"` でマークする。作品・共通 UI と法務の準備中表示、記事の未翻訳案内で日英の表示を確認した。

| ルート | preview で確認した h1・状態（日 / 英） | 隔離 release の canonical・hreflang・OGP |
| --- | --- | --- |
| `/` | LATEED GAMES・日英の選択肢 | 自己参照。日英トップと相互参照、`x-default` は `/`。濃紺ロゴ。 |
| `/ja/`・`/en/` | LATEED GAMES / LATEED GAMES | 各言語に自己参照。言語選択と相互参照、`x-default` は `/`。濃紺ロゴ。 |
| `/{ja,en}/games/` | 作品 / Games | 各言語に自己参照、日英相互。濃紺ロゴ。 |
| `/{ja,en}/games/the-last-world/` | THE LAST WORLD ― 終焉の彼方 ― / THE LAST WORLD | 各言語に自己参照、日英相互。承認済み hero `black-ship.jpg`。 |
| `/{ja,en}/news/` | お知らせ / News・準備中 | 各言語に自己参照、日英相互。濃紺ロゴ。 |
| `/{ja,en}/news/{slug}/` | 現行データなし。隔離 fixture で日英記事と未翻訳案内を確認。 | 公開記事は自己参照、日英ペアで相互参照。画像指定のない記事は濃紺ロゴ。単言語記事の元ページは自己参照、案内ページは noindex。 |
| `/{ja,en}/support/` | サポート / Support | 各言語に自己参照、日英相互。濃紺ロゴ。 |
| `/{ja,en}/privacy/` | プライバシー / Privacy・準備中 | 架空の正式日英ペアで各言語に自己参照、日英相互。濃紺ロゴ。 |
| `404.html` | ページが見つかりません・英語案内 | noindex。 |

preview は全 HTML が noindex。canonical・hreflang・OGP と sitemap は生成せず、`robots.txt` は `Disallow: /` を返す。隔離 release の `robots.txt` はクロールを許可し、正規オリジンの `sitemap.xml` を示す。sitemap の 17 URL は生成済みの公開 HTML と自己参照 canonical に一致した。OGP は画像パスと実ファイル、寸法、alt、title、description、URL を照合した。

## 除外試験

| 条件 | 確認結果 |
| --- | --- |
| 一方の翻訳ファイルがない、または `localeReady: false` | 対象言語のお知らせ一覧と sitemap から除外。言語切替先には noindex の案内を表示し、元の言語と自言語の一覧に戻れる。 |
| 下書きの作品・将来日付き下書き記事 | release の一覧・詳細 URL と sitemap から除外。 |
| 将来日付きの公開候補記事 | 既存の公開日検証で release ビルドが失敗し、sitemap を出力しない。 |
| 404・CMS 管理 URL | sitemap から除外。 |
| 作業ツリーの通常 release ビルド | 既存の release ゲートで停止。 |

## 構造化データと WEB-012

WEB-011 では JSON-LD の追加を見送った。作品には発売日・価格・購入の確定情報がなく、連絡先と正式法務も準備中。現行ページでは title・description・OGP と言語別 URL の整備を優先した。構造化データが必要になった時点で、公開ページで確認できる値だけを使って用途ごとに検証する。

正式 release との接続、配備許可リスト、実ホストでの robots・sitemap・OGP 配信確認は WEB-012 に引き継ぐ。検索エンジンへの登録や SNS 上のカード表示は未検証。
