import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = process.env.PORT || 3000;

// Public base URL used to build the ASR event webhook URL that Vonage calls.
// In production/Cloudflare Tunnel this must be a publicly reachable HTTPS URL,
// e.g. https://<random>.trycloudflare.com or https://asr.example.com
const PUBLIC_BASE = (process.env.PUBLIC_BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');

// ---- Deepgram provider options ----
// Keys follow Deepgram's streaming Listen query parameters.
//   model    : nova-3 (supported by Vonage for deepgram provider)
//   language : "ja" for Japanese, or "multi" for multilingual auto-detection
const DEEPGRAM_LANGUAGE = process.env.ASR_LANGUAGE || 'ja'; // "ja" or "multi"

const app = express();
app.use(express.json());

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: '*',
  },
});

// ---- Static web frontend ----
app.use(express.static(path.join(__dirname, 'public')));

// ---- Answer webhook ----
// Vonage calls this when an inbound call arrives. We return an NCCO that
// plays a Japanese TTS greeting, then listens for speech (ASR).
app.get('/webhooks/answer', (req, res) => {
  console.log('[DEBUG][answer] inbound call received', {
    from: req.query.from,
    to: req.query.to,
    conversation_uuid: req.query.conversation_uuid,
  });

  const ncco = [
    {
      action: 'talk',
      language: 'ja-JP',
      text:
        'お電話ありがとうございます。お問い合わせ内容をお話しください。' +
        'ご発話いただいた内容を画面にリアルタイムで表示します。',
    },
    {
      action: 'input',
      eventUrl: [`${PUBLIC_BASE}/webhooks/asr`],
      type: ['speech'],
      speech: {
        uuid: [req.query.uuid],
        provider: 'deepgram',
        providerOptions: {
          model: 'nova-3',
          language: DEEPGRAM_LANGUAGE,
          smart_format: 'true',
          punctuate: 'true',
        },
        endOnSilence: 2.0,
        startTimeout: 15,
        maxDuration: 60,
      },
    },
  ];

  res.json(ncco);
});

// ---- ASR result webhook ----
// Vonage posts here once the caller finishes speaking (end-on-silence).
// We extract the transcript, push it to connected web clients and log it.
app.post('/webhooks/asr', (req, res) => {
  const body = req.body || {};

  // DEBUG: print the full raw payload to the server console.
  console.log('[DEBUG][asr] raw payload:', JSON.stringify(body, null, 2));

  const speech = body.speech || {};
  const results = Array.isArray(speech.results) ? speech.results : [];
  const transcript = results.map((r) => r.text || '').join(' ').trim();

  const event = {
    uuid: body.uuid || null,
    conversation_uuid: body.conversation_uuid || null,
    from: body.from || null,
    to: body.to || null,
    timestamp: body.timestamp || new Date().toISOString(),
    text: transcript,
    confidence: results[0] ? results[0].confidence : null,
    recording_url: speech.recording_url || null,
    timeout_reason: speech.timeout_reason || null,
  };

  // DEBUG: print the parsed transcript to the server console.
  console.log('[DEBUG][asr] transcript =>', JSON.stringify(event, null, 2));

  // Broadcast to all connected web clients in real time.
  io.emit('transcript', event);

  // Return a follow-up NCCO. Returning another input continues the
  // conversation so the caller can keep speaking and recognition keeps
  // streaming to the frontend. Return empty array to end the call.
  res.json([
    {
      action: 'input',
      eventUrl: [`${PUBLIC_BASE}/webhooks/asr`],
      type: ['speech'],
      speech: {
        uuid: [event.uuid],
        provider: 'deepgram',
        providerOptions: {
          model: 'nova-3',
          language: DEEPGRAM_LANGUAGE,
          smart_format: 'true',
          punctuate: 'true',
        },
        endOnSilence: 2.0,
        startTimeout: 15,
        maxDuration: 60,
      },
    },
  ]);
});

// ---- General call event webhook (optional, for debugging) ----
app.post('/webhooks/event', (req, res) => {
  console.log('[DEBUG][event]', JSON.stringify(req.body || {}));
  res.sendStatus(200);
});

httpServer.listen(PORT, () => {
  console.log(`[INFO] Premium ASR demo listening on http://localhost:${PORT}`);
  console.log(`[INFO] ASR language          : ${DEEPGRAM_LANGUAGE}`);
  console.log(`[INFO] ASR event webhook URL : ${PUBLIC_BASE}/webhooks/asr`);
  console.log('[INFO] Open the web frontend at http://localhost:' + PORT);
});
