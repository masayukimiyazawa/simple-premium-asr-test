# Vonage Premium ASR Demo

外線PSTNからの着信に応答 → 日本語TTS自動応答 → **Vonage Premium ASR (Deepgram `nova-3`, 日本語)** でユーザの発話を認識 → 認識結果を **Webフロントへリアルタイム配信** & **サーバコンソールへDEBUG出力** するNode.jsアプリケーションです。

## アーキテクチャ

```
PSTN電話 ──着信──> Vonage Voice API
                       │ POST /webhooks/answer  (NCCO返却)
                       ▼
         NCCO: [ talk(日本語TTS) , input(speech ASR) ]
                       │  発話終了時(無音検知)にイベント送信
                       ▼ POST /webhooks/asr
         Express + Socket.io ──emit('transcript')──> Webフロント (public/index.html)
                       │
                       └── console.log (DEBUG)
```

- **ASR方式**: Vonage NCCO `input` アクション(`/concepts/asr` 準拠)
  - `provider: "deepgram"`
  - `providerOptions.model: "nova-3"` (Deepgram / Vonageがサポートするモデル)
  - `providerOptions.language: "ja"` (日本語) — `multi`に切り替えで多言語自動認識も可能
  - `providerOptions` のキーはDeepgramのListenクエリパラメータに準拠
- 認識結果は「発話の区切り(end-on-silence)ごと」にWebhookで届き、Webフロントへ即時配信されます。

## セットアップ

```bash
npm install
cp .env.example .env   # 必要に応じて編集
npm start
```

## Vonage ダッシュボード設定 (Cloudflare Tunnel での公開URL準備)

Vonageから呼ばれるWebhookは公開`https`URLが必要です。ここでは **Cloudflare Tunnel** (`cloudflared`) を使って公開します。

`cloudflared` が未導入の場合はbrewで導入してください。

```bash
brew install cloudflared
```

### 方法A: Quick Tunnel (名前なしURL・最速テスト向け)

URLが毎回ランダムに生成されるため、気軽な動作確認に向いています。サーバを起動したまま別ターミナルで実行します。

```bash
cloudflared tunnel --url http://localhost:3000
```

- 実行すると `https://<ランダム文字列>.trycloudflare.com` が発行される
- このURLを `.env` の `PUBLIC_BASE_URL` に設定
- そのURLをVonageダッシュボードにも設定

> 注意: Quick TunnelのURLは起動のたびに変わるため、`.env` とダッシュボードを再設定する必要があります(手軽さ優先のテスト向け)。

### 方法B: Named Tunnel (固定URL・推奨)

URLが安定するため、`.env` とダッシュボードの再設定が不要になります。Cloudflareアカウントとドメイン(任意)が必要です。

```bash
# 1. Cloudflareにログイン・認証(ブラウザで一度だけ承認)
cloudflared tunnel login

# 2. トンネルを作成
cloudflared tunnel create premium-asr-demo

# 3. 公開ホスト名(Vonageからアクセスされるドメイン)を設定
#    例: "asr.example.com" → http://localhost:3000 にルーティングする
#    config.yml は次のような内容:
#      tunnel: <Tunnel-ID>            # cloudflared tunnel list で確認
#      credentials-file: /Users/<you>/.cloudflared/<Tunnel-ID>.json
#      ingress:
#        - hostname: asr.example.com
#          service: http://localhost:3000
#        - service: http_status:404

# 4. DNS CNAMEレコードをCloudflareに作成
cloudflared tunnel route dns premium-asr-demo asr.example.com

# 5. トンネルを起動(フォアグラウンド: 別ターミナルでサーバ起動後)
cloudflared tunnel run premium-asr-demo
```

- 固定URL(`https://asr.example.com`)を `.env` の `PUBLIC_BASE_URL` に設定
- そのURLをVonageダッシュボードにも設定

### Vonageダッシュボードへの設定(共通)

- `.env` の `PUBLIC_BASE_URL` に公開URL(方法A/Bのいずれか)を設定
- [Vonageダッシュボード](https://dashboard.nexmo.com)でVoiceアプリを作成し:
  - **Answer URL** = `https://<公開URL>/webhooks/answer`
  - **Event URL** = `https://<公開URL>/webhooks/event`
- そのVoiceアプリを対象の外線番号(Virtual Number)へリンク

> 注意: テスト発信(PSTNから当該番号へ電話)ができる環境が必要です。

## 動作確認

1. ブラウザで `http://localhost:3000` を開く
2. 外線から対象の番号へ電話
3. 日本語TTSガイド(「お問い合わせ内容をお話しください…」)が流れる
4. 発話すると、認識結果が**Webフロント**にリアルタイム表示され、**サーバコンソール**と**ブラウザコンソール**にもDEBUG出力されます

## 設定

| 変数 | 説明 | 既定値 |
|------|------|--------|
| `PORT` | サーバの待ち受けポート | `3000` |
| `PUBLIC_BASE_URL` | ASRイベントWebhookを組み立てる公開ベースURL(必ず公開https) | `http://localhost:3000` |
| `ASR_LANGUAGE` | Deepgram言語 (`ja` / `multi`) | `ja` |

> **認証情報について**: このアプリは**インバウンド着信の応答とASR処理のみ**を行い、サーバからVonageのREST APIを直接呼び出さないため、**Vonage Application ID / Private Key は不要**です。これらが必要になるのは、サーバから発信(`voice.createOutboundCall`)、切断・通話情報取得、録音ダウンロードなどの機能を後から追加する場合のみです(その際は `@vonage/server-sdk` を導入してください)。

## エンドポイント

| パス | 種別 | 説明 |
|------|------|------|
| `/webhooks/answer` | GET | 着信応答。NCCO(TTS + ASR input)を返却 |
| `/webhooks/asr` | POST | ASR認識結果受信 → フロントへ配信 & コンソール出力。継続認識用NCCOを返却 |
| `/webhooks/event` | POST | 通話イベント(DEBUG) |
| `/` | GET | Webフロント(文字起こし表示) |
