# WEB-003B-02B｜検証パッケージのビルド

リポジトリのルートで実行する。Node.js 24、npm、`zip` が必要。

```sh
npm ci --prefix cms-prototype
node cms-prototype/device-validation/package.mjs /absolute/path/WEB-003B-02B-validation.zip
```

ZIP には固定版 Decap の配信ファイル、PHP の公開入口と非公開の配置テンプレート、初回 CI 付き仮データ、構成・固定 SHA ビルド用スクリプト、オーナー手順と受入表が入る。パッケージは仮データと空の資格情報だけで生成する。展開後の操作は ZIP 内の `WEB-003B-02B-owner.md` を使う。
