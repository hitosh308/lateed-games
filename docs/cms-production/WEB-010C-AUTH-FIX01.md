# WEB-010C-AUTH-FIX01｜iPhone CMS 認証

基準 main は `ca1fe23aabeeb4e2885c48b1e4e39b8028184dc1`。

## 原因の切り分け

本番で `GITHUB_AUTHORIZED` と `VERIFICATION_OK` が表示され、GitHub App の認可とサーバー側の検証は通過した。`OPENER_PRESENT` は元ウィンドウへの参照が得られたことを示す。`HANDSHAKE_WAITING` と `RESULT_NOT_SENT` から、コールバックが検証済みの handshake 応答を得られず、認証結果を送信していない段階まで絞り込める。

旧コールバックは handshake を一度だけ送信し、15 秒後に待ち受けを終了していた。固定版 Decap CMS 3.20.0 の `Authenticator.handshakeCallback` も、最初の正しい要求に応答すると handshake のリスナーを解除していた。このため、要求や応答が欠落すると回復経路がなかった。

Playwright WebKit では、CMS が正しい origin・source の要求を受信し、コールバックにも応答が到達した。応答の origin は正しかったが、`MessageEvent.source` が `window.opener` と一致せず、コールバックが応答を拒否していた。ポップアップを新規タブとして開く変更でも再現した。CMS 自身の `window.postMessage` を、検証済みポップアップを受け手として呼び出すと、同じ source 照合を通過し、ログインが成功した。iPhone 実機でも同じ source 不一致が起きたかは未確認。

修正版はコールバックの実行開始から最長 60 秒、1 秒間隔で handshake を再送する。タイマーが遅延しても、コールバック側のタブが再表示・フォーカスされたときや履歴キャッシュから復帰したときに期限を確認して再試行する。Decap は同じログインのポップアップからの再要求に応答し、結果リスナーを一つだけ登録する。コールバックは既存の origin・source・メッセージ照合を通過した最初の応答に対し認証結果を一度だけ送信する。CMS 側の origin・source・型および provider ごとのメッセージ形式の照合、認証情報のメモリ保持、サーバー側の PKCE、state、オーナー・権限検証、セキュリティヘッダーは従来どおり。

## 自動検証と実機の範囲

CI の `verify` は PHP の OAuth・配備保護、公開サイト、梱包済み CMS の Chromium テストを実行する。`verify-cms-webkit` は WebKit で同じ OAuth シナリオを検証する。シナリオには GitHub を模擬した正常ログイン・認可拒否、最初の handshake 応答の欠落からの復旧、照合に失敗するメッセージと重複応答、期限切れ、opener の切断を含む。復帰テストではイベントを模擬する。iPhone Safari での実際のタブ切替、OS による中断や破棄からの復帰、実際の GitHub App からの遷移と本番ログインはオーナーの実機確認項目。 [レビュー用 PR のチェック結果](https://github.com/hitosh308/lateed-games/pull/24/checks)

## オーナー承認後の本番適用

1. レビュー用 PR の `verify` と差分を確認する。承認してマージした後、対象 SHA の main push CI が成功してから、`--cms-only` で CMS ZIP を生成する。ZIP の SHA-256 と内部の `source-sha.txt` を承認記録と照合する。 [CMS ZIP 更新手順](WEB-012-owner.md#5-cms-zip-を個別に更新切戻しする)
2. CMS の編集と新規ログインを止め、稼働版の `admin/`、`cms-oauth/`、対応する非公開 PHP を公開領域外に退避する。承認済み ZIP の `admin/` 一式・公開 OAuth 入口・非公開 PHP をステージングし、同じ版を一組として切り替える。現行の `oauth.json`、セッションディレクトリ、既存の配置権限を引き継ぐ。 [CMS 更新手順](WEB-010C-owner.md#cms-更新) · [ファイル配置表](WEB-010A-owner.md)
3. PC と iPhone Safari で `/admin/` から GitHub ログインを行い、CMS の作品一覧が表示されることを確認する。iPhone では、元の管理画面と認証タブの切替や、認証中に Safari を一時的にバックグラウンドにしてから戻る操作も確認する。再ログインする場合は、古い認証タブを閉じ、元の `/admin/` を再読み込みしてから開始する。
4. 結果が届かない場合は認証タブの固定診断コードと元の CMS の画面状態を記録する。`HANDSHAKE_TIMEOUT` は期限内に応答未確認、`HANDSHAKE_OPENER_LOST` は待機中に元の画面への参照が消失、`OPENER_MISSING` と `OPENER_CLOSED` は参照なしと閉鎖を示す。`RESULT_DISPATCHED` では元の CMS 側で実際の受信とログイン完了を確認する。記録は固定コードと画面状態に限る。

## 切戻し

PC の認証回帰や、適用後に新たな障害が確認された場合は、編集と新規ログインを止める。退避した版の `admin/`、公開側 `cms-oauth/`、対応する非公開 PHP を一組で戻し、設定ファイルと権限を確認する。管理画面を再読み込みし、新規の認証フローで PC の既存ログインが復旧したことを確認する。切戻し時に iPhone の既知事象が再現する可能性がある。 [既存の切戻し手順](WEB-010C-owner.md#切戻し)

実機でも `HANDSHAKE_TIMEOUT` や `HANDSHAKE_OPENER_LOST` が続く場合は、タブが一時休止したケースと元の CMS が再読み込み・破棄されたケースを区別する。再試行で回復できない場合の別案は、ポップアップを使わず同一タブ内の OAuth 遷移と、短寿命・一回限りのサーバー側引き渡しを組み合わせる方式。セッションへの結び付け、CSRF 対策と PKCE・state・権限検証の継続、トークンを URL や永続ストレージへ置かない設計を別途レビューする。
