// server.mjs — Express 서버 (Slack /cardnews + REST /generate)
import 'dotenv/config';
import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { extract } from './extract.mjs';
import { build } from './build.mjs';
import { screenshotAll } from './screenshot.mjs';

const PORT = process.env.PORT || 3001;
const API_KEY = process.env.CARD_NEWS_API_KEY || 'change-me';
const OUT_DIR = 'output';

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// CORS — Figma 플러그인(origin=null)과 외부 도구에서 /manifest, /cards/* 호출 허용
app.use((_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  next();
});

app.get('/health', (_req, res) => res.json({ ok: true, time: new Date().toISOString() }));

// Figma 플러그인이 읽어갈 카드 목록 — 현재 output/ 상태 그대로
app.get('/manifest', async (_req, res) => {
  try {
    const files = (await fs.readdir(OUT_DIR))
      .filter(f => /^card_\d+\.png$/.test(f)).sort();
    let title = '';
    try {
      const json = JSON.parse(await fs.readFile(path.join(OUT_DIR, 'cards.json'), 'utf8'));
      title = json.title || '';
    } catch {}
    res.json({ title, files, width: 1080, height: 1350 });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/cards/:filename', async (req, res) => {
  const safe = path.basename(req.params.filename);
  const file = path.join(OUT_DIR, safe);
  try {
    const buf = await fs.readFile(file);
    res.type(path.extname(safe)).send(buf);
  } catch {
    res.status(404).send('not found');
  }
});

async function runPipeline(input) {
  await extract(input);
  await build();
  await screenshotAll();
  const files = (await fs.readdir(OUT_DIR))
    .filter(f => /^card_\d+\.png$/.test(f)).sort();
  return files;
}

// REST API
app.post('/generate', async (req, res) => {
  if (req.header('x-api-key') !== API_KEY) {
    return res.status(401).json({ error: 'invalid api key' });
  }
  const { keyword, text, url } = req.body ?? {};
  let input;
  if (keyword) input = { mode: 'keyword', value: keyword };
  else if (text) input = { mode: 'text', value: text };
  else if (url) {
    // 간단 URL 스크래핑
    const { default: fetch } = await import('node-fetch');
    const r = await fetch(url);
    const html = await r.text();
    const textOnly = html.replace(/<script[\s\S]*?<\/script>/g, '')
      .replace(/<style[\s\S]*?<\/style>/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ').trim().slice(0, 8000);
    input = { mode: 'text', value: textOnly };
  } else {
    return res.status(400).json({ error: 'keyword, text, or url required' });
  }

  try {
    const files = await runPipeline(input);
    res.json({
      ok: true,
      cards: files.map(f => `/cards/${f}`),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Slack 슬래시 커맨드 — 3초 내 응답 후 백그라운드 처리
app.post('/slack/cardnews', async (req, res) => {
  const { text, response_url } = req.body ?? {};
  res.json({ response_type: 'ephemeral', text: `카드뉴스 생성 중… "${text}"` });

  if (!response_url) return;
  (async () => {
    const { default: fetch } = await import('node-fetch');
    try {
      const files = await runPipeline({ mode: 'keyword', value: text || '오늘의 인사이트' });
      const base = req.protocol + '://' + req.get('host');
      const blocks = [
        { type: 'section', text: { type: 'mrkdwn', text: `*${text}* 카드뉴스 ${files.length}장 완성!` } },
        ...files.slice(0, 5).map(f => ({
          type: 'image',
          image_url: `${base}/cards/${f}`,
          alt_text: f,
        })),
      ];
      await fetch(response_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response_type: 'in_channel', blocks }),
      });
    } catch (e) {
      await fetch(response_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response_type: 'ephemeral', text: `실패: ${e.message}` }),
      });
    }
  })();
});

app.listen(PORT, () => {
  console.log(`[server] http://localhost:${PORT} 에서 실행 중`);
});
