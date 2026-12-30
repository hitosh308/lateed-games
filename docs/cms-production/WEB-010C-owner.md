# WEB-010C｜CMS 編集・更新・切戻し

WEB-017 適用版の画像登録とトレーラー差し替えは [WEB-017 の操作手順](WEB-017-owner.md) を参照してください。

## 日常の編集とレビュー

| CMS のメニュー | 保存先と操作 |
| --- | --- |
| 作品（日英） | `src/content/games/{ja,en}/<slug>.md`。新規作成時に URL スラッグを指定し、両言語のタイトル・本文・SEO を入力する。 |
| ニュース（日英） | `src/content/posts/{ja,en}/<slug>.md`。通常記事は日英どちらか一方から作成できる。共通欄は日本語側で入力し、掲載する言語のタイトル・概要・本文・SEO を揃える。 |
| サイト設定・問い合わせ先 | `src/content/settings/site.json`。ブランド紹介・フッターは日英を入力する。問い合わせ先を `available` にする場合は、到達確認済みのアドレスと台帳の Web 承認番号を入力する。`preparing` に戻す際は両欄を空にする。 |
| FAQ（日英） | `src/content/support/faq.json`。既存と重複しない ID を指定し、質問・回答を日英で入力する。リンク欄を使う場合は、表示名と正規のサイト内パスを日英で入力する。 |
| プライバシーポリシー（日英） | `src/content/legal/{ja,en}/privacy.md`。既存の承認済み日英原稿を入力する。初回のみ新規作成し、以降は同じエントリを編集する。 |
| 承認済み素材（日英） | `src/content/media/registry.json`。承認済み素材の ID・パスを確認し、キャプションと代替テキストを日英で編集する。装飾画像の代替テキストは両方空欄にする。 |

1. `/admin/` で既存の GitHub App を使ってログインする。作品・ニュースの共通欄は日本語側で更新する。日英両方を保存するときは共通値を揃える。英語のみの記事でも日本語側の共通欄が保存に使われる。本文は Markdown で入力し、見出しは `##` から始める。画像には登録済み素材 ID を選択する。
2. 既存 slug は読み取り専用。同じ slug の保存が競合した場合は、ワークフローまたは GitHub で既存の PR とブランチを確認する。ニュースの既存翻訳は残し、既存エントリの削除・改名が必要な場合はリンクや承認への影響を確認して別途 Git PR をレビューする。
3. **保存**すると Decap が `cms/<collection>/<slug>` と `decap-cms/draft` ラベル付き PR を作る。**レビュー中**に切り替えると同じ PR のラベルが `decap-cms/pending_review` になる。本文・画像の参照・公開条件は CI と承認台帳で確認する。差分と `verify` の成功を確認したオーナーが GitHub 上でマージする。
4. 新しい素材は GitHub・Web 両方の承認と台帳記録を確認し、実ファイルと登録情報を同じ Git PR に含める。マージ後に CMS を再読込して素材 ID を選ぶ。CMS からはファイルのアップロード・登録・削除を行えない。
5. 公開前の動作確認には同梱の隔離モックを使う。公開リポジトリの CMS で架空の下書きを保存すると PR が作成されるため、動作確認用データはそこで入力しない。

保存時は入力の形状、承認済み素材 ID、FAQ ID、素材の固定情報を検査する。Markdown の構文・リンクの許可リスト、素材実ファイル、公開条件と全体の参照整合はサイトの CI で検査する。GitHub の PR と必須チェックを維持する。 [データ契約](../web-contract.md)

## CMS 更新

1. WEB-010C の実装 PR、`verify`、オーナー承認を確認する。承認後にマージし、対象の完全 SHA と、その SHA に対する `main` の push CI 成功を記録する。
2. [WEB-012 オーナー操作手順](WEB-012-owner.md) に沿って承認済み SHA から `--cms-only` で ZIP を生成する。CMS ZIP の SHA-256 と ZIP 内の `source-sha.txt` を照合する。`package.mjs` 単体の出力はレビュー用。
3. オーナーの編集を止め、稼働版の完全 SHA、承認済み ZIP のハッシュ、`admin/`、`cms-oauth/`、対応する非公開 PHP を公開領域外へ退避する。現行の認証設定と権限を記録する。
4. ステージングした `admin/` 一式を切り替える。版が混ざらないよう、`index.html`、`editor.js`、`editor.css`、`config.yml`、`vendor/`、`.htaccess` を同じ ZIP から配備する。OAuth PHP の差分がある版を配備する場合は WEB-010A に沿って公開入口と非公開 PHP を同じ版に揃える。既存の `oauth.json` とセッションディレクトリを使う。
5. オーナーの認可でログインし、日英作品・設定・素材が読み込まれること、アップロードが表示されないことを公開データの閲覧で確認する。承認した原稿の最初の更新はワークフローの PR と `verify` を確認する。公開サイトの更新は別途、固定 SHA の静的配備手順を使う。 [WEB-010A 配備手順](WEB-010A-owner.md)

### WEB-010C-AUTH-DIAG01 の適用と iPhone での確認

WEB-010C-AUTH-FIX01 を適用する場合は [修正版の適用・切戻し手順](WEB-010C-AUTH-FIX01.md) を使う。

1. 上の CMS 更新手順で承認済みの `--cms-only` ZIP を使う。更新前に公開側の `cms-oauth/{auth,callback}.php` と非公開側の `{http,broker}.php` を公開領域外に退避し、この 4 ファイルを同じ ZIP から同時期に切り替える。非公開 PHP の権限は 0600 とする。対応する `admin/` 一式も同じ版に揃え、既存の `oauth.json` と `sessions/` を使う。 [配置表と権限](WEB-010A-owner.md)
2. iPhone の Safari で元の `/admin/` を開いたまま、GitHub ログインを 1 回実行する。ログインできれば作品一覧が表示される。認証エラーが届いた場合、CMS 側のエラー末尾に失敗段階のコードが表示される。ログインボタンのままなら、GitHub から戻ったタブで「認証診断」を読む。`HANDSHAKE_WAITING` のときは、そのタブを前面にして約 15 秒待つ。結果が届くと CMS がポップアップを閉じる場合がある。
3. 再現時は画面の固定コードと、元の CMS がログインボタン・エラー・一覧のどれを表示したかだけを控える。URL、ページソース、Cookie や通信内容の採取は不要。PC での比較も同じ手順で行う。パラメーターなしの `/cms-oauth/callback.php` は HTTP 403 と `E_CALLBACK_STATE_MISSING` を返す。
4. この版を切り戻す場合は下の手順に沿い、退避した `admin/` と公開入口 2 ファイル・非公開 PHP 2 ファイルを対応する前版に揃える。切戻し後のログイン結果を確認する。更新前にも iPhone で発生していた事象は、前版に戻すと再現する可能性がある。

| 表示コード | 到達段階 |
| --- | --- |
| `GITHUB_AUTHORIZED` / `GITHUB_NOT_AUTHORIZED` / `GITHUB_UNCONFIRMED` | GitHub のトークン検証まで通過 / GitHub の認可エラーまたは認可コード不備 / トークン取得・検証で失敗し認可結果を確定できない |
| `VERIFICATION_OK` | トークン、ユーザー、App インストール、リポジトリの検証が完了 |
| `E_GITHUB_AUTHORIZATION` / `E_TOKEN_EXCHANGE` | 認可コールバック / トークン交換・検証で失敗 |
| `E_USER_CHECK` / `E_APP_INSTALLATION` / `E_APP_REPOSITORIES` / `E_REPOSITORY_ACCESS` | ユーザー・オーナー / App インストールと権限 / インストール対象 / 公開リポジトリと書き込み権限の確認で失敗。それぞれの GitHub API 呼び出しの失敗を含む |
| `OPENER_PRESENT` / `OPENER_MISSING` / `OPENER_UNCHECKED` | 元ウィンドウ参照あり / 参照なし / 診断スクリプトの初期表示 |
| `HANDSHAKE_NOT_STARTED` / `HANDSHAKE_WAITING` / `HANDSHAKE_CONFIRMED` / `HANDSHAKE_TIMEOUT` / `HANDSHAKE_SEND_FAILED` | 未開始 / 応答待ち / 元の CMS から正しい応答を受信 / 待ち時間内に応答を確認できず / handshake の送信呼び出しで失敗 |
| `RESULT_NOT_SENT` / `RESULT_DISPATCHED` / `RESULT_SEND_FAILED` | 未送信 / 認証結果の `postMessage` 呼び出しが完了 / 呼び出しで失敗。CMS 側の受信とログイン完了は元の画面で確認する |
| `E_REQUEST_CONTEXT` / `E_CONFIG` / `E_START_REQUEST` / `E_SESSION` / `E_CALLBACK_RESPONSE` | HTTP 403。入口条件 / 非公開設定の読み込み / 認証開始条件 / セッション処理 / コールバック応答の生成で失敗 |
| `E_CALLBACK_STATE_MISSING` / `E_CALLBACK_SESSION_MISSING` / `E_CALLBACK_STATE_INVALID` | HTTP 403。照合用パラメーター欠落 / セッション識別子欠落 / 照合失敗（期限切れ・再利用を含む） |

## 切戻し

1. CMS の編集を止める。最後に動作確認した版の SHA と保存してある承認済み ZIP の SHA-256 を照合する。初回更新で旧 ZIP が手元にない場合は、更新直前に退避した版を使う。
2. `admin/` を前版一式に戻す。認証ファイルも切り替えた場合は `cms-oauth/` と非公開 PHP を対応する前版に戻す。認証設定とディレクトリ・ファイル権限を確認する。
3. `/admin/` とログインを確認してから編集を再開する。既存の下書き PR は GitHub で確認する。誤ってマージしたコンテンツを戻す場合は GitHub の切戻し PR に `verify` を通す。配信済みサイトを戻す場合は承認済みの前回静的成果物を WEB-010A の手順 5 で切り戻す。
