# 本当のルーキー歌い手祭り2026冬 Webサイト frontend

このサイトは、[Next.js](https://nextjs.org) の App Router をベースとしたプロジェクトです。

開発・ビルドには [vinext](https://vinext.dev/) および [Vite](https://vite.dev/) を使用し、Cloudflare Workers上で動作します。

# 開発環境

## 必要な環境

- Node.js 24
- npm

## 依存パッケージのインストール

初回セットアップ時や依存パッケージが更新された場合は、以下のコマンドを実行してください。

```bash
npm ci
```

## 開発サーバーの起動

開発サーバーを起動するには、以下のコマンドを実行してください。

```bash
npm run dev
```

ブラウザで以下を開くと動作を確認できます。

```
http://localhost:3000
```

## 本番ビルド・プレビュー

本番環境向けのビルドを行うには、以下のコマンドを実行してください。

```bash
npm run build
```

ビルドしたサイトをローカル環境で確認するには、以下のコマンドを実行してください。

```bash
npm run start
```

ビルドからプレビューまでをまとめて実行することもできます。

```bash
npm run preview
```

## コードのチェック

Pull Requestを作成する前に、以下のチェックを実行してください。

### ESLint

```bash
npm run lint
```

### TypeScriptの型チェック

```bash
npm run cf-typegen
npm run typecheck
```

### Production Build

```bash
npm run build
```

これらのチェックは、GitHub Actionsでも実行されます。

# イベントフェーズ管理

本サイトでは、イベントの進行状況に応じて画面表示を切り替えるため、環境変数によるフェーズ管理を行っています。

## 本戦フェーズ

本戦は環境変数 `EVENT_PHASE` により制御します。

### 設定可能な値

| 値                | 内容             |
| ----------------- | ---------------- |
| `before`          | 開催前           |
| `rookie`          | ルーキー投稿期間 |
| `prelim`          | 予選投票期間     |
| `prelim_counting` | 予選集計中       |
| `final`           | 決勝投票期間     |
| `final_counting`  | 決勝集計中       |
| `after`           | イベント終了後   |

詳しくは `src/config/phase.ts` を参照してください。

## フェーズの変更方法

ローカル開発をする場合、まずGoogleドライブ共有フォルダからフロントエンドの `.env.development.example` をダウンロードしてください。

それをこのフォルダ内に配置し、名前を `.env.development` に変更してください。

ファイルの中身のうち、`<>` で囲まれているところがあれば、あなたの環境に合わせて書き換えてください。

例：

```env
EVENT_PHASE="final"
```

環境変数を変更した場合は、開発サーバーを再起動してください。

環境変数を含むファイルは、Gitにコミットしないように注意してください。

### 本番環境のデータで試す場合

1. `.env.production.example` をダウンロードしてください。
2. `.env.production` という名前に変えてください。
3. 適宜内容を変更してください。
4. `npm run build && npm run start` で本番モードで起動してください。

ローカル環境での動作確認時は、本番環境のGoogle Analyticsにテストデータを送信しないように注意してください。

## Cloudflareにおける環境変数の設定

Cloudflare Workersの構成は `cloudflare.config.ts` で管理します。

機密情報はCloudflareのダッシュボードなどからSecretsとして設定してください。

通常の環境変数については、`cloudflare.config.ts` の設定とCloudflare側の設定を確認してください。

デプロイ時に、設定ファイルで宣言されていない既存の環境変数が削除される場合があるため、設定の変更やデプロイを行う際は注意してください。

# Cloudflare Workers

## 設定ファイル

| ファイル               | 内容                                      |
| ---------------------- | ----------------------------------------- |
| `cloudflare.config.ts` | Cloudflare Workersの構成                  |
| `vite.config.ts`       | vinext、Vite、キャッシュなどの設定        |
| `next.config.ts`       | Next.js互換の画像、リダイレクトなどの設定 |
| `public/_headers`      | 静的アセットのHTTPヘッダー設定            |

## デプロイ

本番環境へのデプロイには、以下のコマンドを使用します。

```bash
npm run deploy
```

本番トラフィックを切り替えずにWorkerの新しいバージョンをアップロードする場合は、以下のコマンドを使用します。

```bash
npm run upload
```

デプロイを行う前に、対象のWorker名と環境変数の設定を確認してください。

本番環境へのデプロイは、管理者の確認を得てから実行してください。

# vinext・Next.jsについて

vinextは、Next.jsのAPIとの互換性を提供するViteベースのフレームワークです。

Next.jsのすべての機能やライブラリが同じように動作するとは限らないため、新しい機能やライブラリを導入する際は互換性を確認してください。

詳細については、以下のリソースを参照してください。

- [vinext Documentation](https://vinext.dev/docs)
- [vinext GitHub Repository](https://github.com/cloudflare/vinext)
- [Vite Documentation](https://vite.dev/guide/)
- [Next.js Documentation](https://nextjs.org/docs)
- [Learn Next.js](https://nextjs.org/learn)
- [Cloudflare Workers Documentation](https://developers.cloudflare.com/workers/)