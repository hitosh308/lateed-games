# WEB-010C-SAVE-FIX01｜CMS 保存時の素材判定

## 再現と原因

基準は main の `21de33f506e6652b28a7e0eca1552f24b33667f9`。本番用の生成器で梱包した Decap CMS 3.20.0、基準コミットのコンテンツ、ループバック HTTPS 上の PHP と GitHub モックを使った。サイト設定の問い合わせメール欄だけを変更して保存すると、旧版の Chromium で「素材のアップロードは Git PR で行ってください。」が表示され、保存用 PR が作られなかった。

Decap の `Backend.getEntry → processEntry → selectMediaFolders` は、`files` 型コレクションでは素材ウィジェットの有無にかかわらずファイルごとの素材フォルダを解決する。本番設定に `media_folder` の指定がないため、GitHub バックエンドは空のフォルダを `GET /git/trees/main:` に渡す。隔離環境で実際に観測したこのリクエストに、基準コミットのルートの blob 一覧を返すと、`getMedia` が `id`、`name`、`path`、`size`、`displayURL` の一覧項目を `entry.mediaFiles` に追加する。これらの項目には `draft`、`file`、`url` がなく、`getMediaAssets` が GitHub に送る素材にも含まれない。従来の `preSave` は一覧の件数だけを見て拒否していた。旧テストの GitHub モックはリポジトリ直下の blob を返しておらず、問い合わせ先も準備中の状態に差し替えていた。

## 修正と検証

- `preSave` は下書き素材の `draft` と、アップロードに使える `file`・`url` を検査する。承認済みレジストリの素材 ID 照合、レジストリの説明文・代替テキストだけの編集、素材操作 UI の無効化を引き続き適用する。
- GitHub バックエンドは既存 PR の更新時に、エディターで扱っていないバイナリの差分があれば保存を止める。編集中に別経路でバイナリが加わった場合も、Decap の自動削除で PR を書き換えない。再読込後は当該素材が `draft` として読み込まれ、エディターのガードで GitHub への書き込み前に止まる。
- 梱包済み CMS の Chromium・WebKit テストで、問い合わせ先、日英ニュース作成・更新、日英作品編集、FAQ、既存の日英プライバシーポリシー、素材の説明文と代替テキストを検証する。モック PR の差分を Markdown・JSON の対象パスと照合し、隔離コピーでサイトをビルドする。未承認素材の参照、既存 PR に混入した素材の再アップロード・自動削除、ログイン、公開サイト、配備保護も検証する。ブラウザーテストの PR・本文・素材はモック内に留まる。

## オーナー承認後の本番適用

1. レビュー用 PR の差分と `verify`、`verify-cms-webkit` を確認する。承認してマージした後、同じ SHA の main push CI の成功を確認し、`--cms-only` で CMS ZIP を生成する。ZIP の SHA-256 と内部の `source-sha.txt` を承認記録に照合する。 [CMS ZIP の生成手順](WEB-012-owner.md#5-cms-zip-を個別に更新切戻しする)
2. オーナーが CMS の編集と新規ログインを止め、現在の `admin/editor.js` と `admin/vendor/decap-cms.js` を権限情報とともに公開領域外へ退避する。稼働中のベンダーバンドルを、基準 SHA から生成したバンドルとハッシュで照合する。異なる場合は稼働 CMS の版を確認し、認証差分の有無を確認するまで切り替えを保留する。
3. 承認 ZIP の `webroot/admin/editor.js` と `webroot/admin/vendor/decap-cms.js` を一組でステージングし、現行の権限を適用して入れ替える。オーナーが管理画面を再読込し、PC と Safari でログイン、サイト設定の表示、既存素材の選択、素材操作 UI がないことを確認する。
4. 次の承認済み原稿を保存したとき、CMS の PR に対象の Markdown・JSON だけが含まれ、素材差分がなく、CI が成功することを確認する。受入確認用の仮原稿は隔離環境で扱う。 [CMS 更新と受入手順](WEB-010C-owner.md#cms-更新)

## 切戻し

編集と新規ログインを止め、退避した `admin/editor.js` と `admin/vendor/decap-cms.js` を同じ版の一組として元の権限で戻す。管理画面を再読込してログインと一覧表示を確認する。CMS の切戻し後も保存済みの PR は GitHub に残る。差分を確認し、必要な処理は通常の PR レビュー手順で扱う。
