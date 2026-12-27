# WEB-003B-02B｜実機受入と記録

対象は専用の HTTPS ホスト、個人所有の Public リポジトリ `lateed-cms-web003b-test`、検証専用 GitHub App。結果欄には「合格」「不合格」「未実施」のいずれかを記入する。日時、ブラウザー、PHP の版、PR 番号、CI 実行の URL と SHA、配信ファイルの SHA-256 を記録する。認可コード、トークン、Client secret、Cookie、認証通信の HAR は記録から外す。 [オーナー操作手順](WEB-003B-02B-owner.md)

実施日 `________`　担当 `________`　検証ホスト `________`　ブラウザー・PHP `________`

| 順序 | 操作 | 合格条件 | 結果・証跡 |
| --- | --- | --- | --- |
| 1. 配備前提 | ホストの HTTPS、公開・非公開パス、パーミッション、認可クエリのログ設定を確認する。公開経路の確認にはダミーの値を使う。 | 専用領域の設定を確認でき、設定・内部 PHP・セッションは HTTP から取得不可。トークンなしのコールバックは 403。 | |
| 2. 初回公開 A | 仮データを入れた初回 `main` の成功 SHA を A とし、後述の手順で公開する。 | 配信された HTML の SHA 表示とハッシュが A の成果物と一致し、前回分として退避できる。 | |
| 3. 認証の拒否と成功 | 検証用ブラウザープロファイルで、初回の GitHub 同意をいったん拒否し、再度開始して許可する。既に認可済みなら事前に検証 App の認可を取り消す。 | 拒否時は CMS が未ログイン。許可時は CMS に戻り、仮記事コレクションが見える。App の選択式インストールは 1 件で、設定した owner・repository・installation の ID と権限が一致する。ブラウザーの Cookie 表示で `Secure`、`HttpOnly`、`SameSite=Lax` を確認する。 | |
| 4. 日英記事と PR | 「仮記事（Markdown）」の既存 `sample` を開き、両言語の本文に異なる確認文字列を入れる。カバーに ZIP の `cms-acceptance-cover.png` を設定し、保存後にワークフローでレビュー中に移す。 | CMS の `cms/…` ブランチと `main` 宛ての PR に、日英の `sample.md` と PNG があり、PR 作成者がオーナー。状態ラベルを更新でき、`fixture-check` が実行される。A は配信されたまま。 | |
| 5. CI 失敗時の保護 | PR の head ブランチで GitHub のファイル編集から `fixture-check.txt` を `fail` にする。赤いチェックを確認し、CMS の公開を試す。GitHub の PR 画面のマージ制限も確認する。 | 赤い CI の状態で `main` の SHA は A のまま。PR の取り込みと CMS の公開が拒否される。Decap が通常のマージ失敗後に ref 更新を試す場合も `main` が進まない。 | |
| 6. 緑の PR と配信の確認 | 同じ PR の `fixture-check.txt` を `pass` に戻す。緑の CI を確認し、オーナーとして GitHub 上でマージする。進んだ `main` の SHA を B とする。 | PR を単独で取り込める。B の `main` の push CI が成功しても、手動公開までは配信 SHA とハッシュが A のまま。 | |
| 7. 固定 SHA を手動公開 | B を承認し、別の仮 PR で記事の確認文字列をもう一度変えて `main` を C に進める。B の完全 SHA を使って成果物を作り、B だけを手動公開する。 | `main` が C でも B の SHA・ハッシュ・日英の本文・画像が配信される。C の確認文字列は含まれない。 | |
| 8. 切戻し | 退避した A の HTML を同じ手順で転送して差し替える。 | A の配信 SHA・内容・ハッシュに戻る。GitHub 上の `main` は C のまま。転送や照合に失敗した場合は成功と記録せず、直前に取得できていた成果物の復旧と照合を行う。 | |
| 9. ログアウトと失効 | ログアウトし、検証 App のユーザー認可を GitHub 設定から取り消す。CMS を改めて開く。 | ログアウト後は保護された画面を表示できず、既存ログインを再利用できない。再ログインには GitHub の認可が必要。 | |
| 10. 片付け | オーナー手順の片付けを実施する。 | 検証 App・資格情報・ホスト・一時ファイルが整理され、記録だけが残る。 | |

## 固定 SHA で公開・切戻しする

1. 手元の展開先 `WEB-003B-02B/` で、候補の完全 SHA を `CANDIDATE` に設定する。GitHub の `main` を取得し、A からの差分と候補の **push** 実行を確認する。出力の `headSha` が候補と完全一致し、`status=completed`、`conclusion=success` の場合に公開を承認する。出力が空の場合や実行中・失敗時はそこで止める。PR のチェック結果は GitHub でのマージ判定に使う。

   ```sh
   CANDIDATE=FULL_APPROVED_SHA
   git -C fixture-repository fetch origin main
   gh run list --repo "$OWNER/lateed-cms-web003b-test" --workflow cms-acceptance.yml \
     --event push --branch main --commit "$CANDIDATE" \
     --json headSha,status,conclusion,url
   node build-release.mjs fixture-repository "$CANDIDATE" "release-$CANDIDATE"
   ```

   生成スクリプトは取得済みの `origin/main` の履歴にある完全 SHA を受け付け、候補の仮記事をエスケープしたテキスト、仮 PNG、公開 SHA を単一の `index.html` にまとめる。表示されたハッシュを記録し、ファイルと一緒に保持する。

2. SFTP で生成済みの `index.html` を検証ホストの `published/index.next.html` として転送する。転送完了後、SSH で検証専用 `published/` の絶対パスに移動し、同じディレクトリ内で差し替える。切戻しも退避した HTML に同じ操作を行う。

   ```sh
   cd /ABSOLUTE_TEST_WEBROOT/published &&
     test -f index.next.html &&
     mv -f index.next.html index.html
   ```

3. キャッシュを避けて `https://検証ホスト/published/?check=承認SHA` を取得し、表示 SHA とハッシュを確認する。例えば次のように手元のファイルとバイト単位で比較する。切戻し時の `CANDIDATE` には戻す SHA を指定する。

   ```sh
   curl --fail --silent --show-error -H 'Cache-Control: no-cache' \
     "https://cms-test.example.invalid/published/?check=$CANDIDATE" -o served.html &&
     cmp served.html "release-$CANDIDATE/index.html"
   ```

前回公開 SHA `________`　承認 SHA `________`　先端 SHA `________`　切戻し SHA `________`
