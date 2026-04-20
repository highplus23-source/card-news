// build.mjs — 2단계: cards.json → fal.ai 배경 이미지 + cards.html/preview.html 조립
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

// 샌드박스 HTTPS_PROXY 환경에서도 native fetch(undici)가 프록시를 타도록 전역 설정
const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
if (proxyUrl) {
  try {
    const undici = await import('undici');
    undici.setGlobalDispatcher(new undici.ProxyAgent(proxyUrl));
  } catch {}
}

const OUT_DIR = 'output';
const BG_DIR = path.join(OUT_DIR, 'backgrounds');
const CARDS_JSON = path.join(OUT_DIR, 'cards.json');
const CARDS_HTML = path.join(OUT_DIR, 'cards.html');
const PREVIEW_HTML = path.join(OUT_DIR, 'preview.html');

const CARD_W = 1080;
const CARD_H = 1350;

async function pathExists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

async function fetchLib() {
  // native fetch (undici) 사용 — 위에서 ProxyAgent를 전역 등록했음
  return globalThis.fetch;
}

// 키워드 해시 기반 컬러 팔레트 (폴백용)
function hashPalette(keyword) {
  let h = 0;
  for (let i = 0; i < keyword.length; i++) h = (h * 31 + keyword.charCodeAt(i)) >>> 0;
  const palettes = [
    ['#667eea', '#764ba2'], ['#f093fb', '#f5576c'], ['#4facfe', '#00f2fe'],
    ['#43e97b', '#38f9d7'], ['#fa709a', '#fee140'], ['#30cfd0', '#330867'],
    ['#a8edea', '#fed6e3'], ['#ff9a9e', '#fecfef'], ['#ffecd2', '#fcb69f'],
    ['#ff6e7f', '#bfe9ff'], ['#e0c3fc', '#8ec5fc'], ['#f77062', '#fe5196'],
  ];
  return palettes[h % palettes.length];
}

// FAL_KEY 없을 때 → 간단한 그라디언트 SVG를 PNG 대신 저장
async function saveFallbackBackground(keyword, outPath) {
  const [c1, c2] = hashPalette(keyword);
  // 1080x1350 SVG 그라디언트 (브라우저가 읽을 때 PNG처럼 배경으로 깔림)
  const svg = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
    <radialGradient id="spot" cx="0.3" cy="0.2" r="0.8">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.25"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1080" height="1350" fill="url(#g)"/>
  <rect width="1080" height="1350" fill="url(#spot)"/>
</svg>`;
  // SVG를 PNG 확장자로 저장해도 Chromium은 background-image로 잘 렌더링함
  // 하지만 확장자 일치를 위해 .svg로 저장 + HTML에서 .svg 경로 참조
  const svgPath = outPath.replace(/\.png$/, '.svg');
  await fs.writeFile(svgPath, svg, 'utf8');
  console.log(`  ↳ 폴백 그라디언트 저장: ${svgPath}`);
  return svgPath;
}

// ─────────────────────────────────────────────────────────────
//  Imagen 프롬프트 빌더 — claude-skills/gemini-imagegen 공식 적용
//  [주제/피사체], [스타일], [조명], [구도], [분위기], [제약]
// ─────────────────────────────────────────────────────────────

// AI 응답에 흔히 섞이는, Imagen에 오히려 해가 되는 키워드 제거
const BANNED_KEYWORDS = [
  /\b4k\b/gi, /\b8k\b/gi, /\bhd\b/gi, /\buhd\b/gi,
  /\bmasterpiece\b/gi, /\bbest quality\b/gi, /\bhigh quality\b/gi,
  /\btrending on artstation\b/gi,
];

function sanitizeKeyword(raw) {
  let s = String(raw || '').trim();
  for (const re of BANNED_KEYWORDS) s = s.replace(re, '');
  return s.replace(/,\s*,/g, ',').replace(/\s+/g, ' ').replace(/^,|,$/g, '').trim();
}

function buildImagenPrompt(keyword) {
  const subject = sanitizeKeyword(keyword) || 'minimal abstract background';
  // gemini-imagegen 스킬의 공식 — 이미 subject에 포함된 축은 중복 추가하지 않기 위해 간단한 휴리스틱
  const lower = subject.toLowerCase();
  const parts = [subject];
  if (!/light|lighting|morning|golden|studio|soft/.test(lower))
    parts.push('soft morning light');
  if (!/style|illustration|photography|watercolor|minimal/.test(lower))
    parts.push('minimal editorial photography');
  if (!/angle|overhead|shallow|close-up|wide/.test(lower))
    parts.push('rule of thirds composition');
  if (!/mood|warm|calm|cozy|cinematic/.test(lower))
    parts.push('warm calm mood');
  // 제약 (text/logo 제거)은 항상 마지막
  parts.push('no text, no letters, no watermark, no logos');
  return parts.join(', ');
}

// 지수 백오프 재시도 (429/500/502/503/504)
async function fetchImagenWithRetry(url, body) {
  const fetch = await fetchLib();
  const maxTries = 4;
  let lastErr;
  for (let i = 1; i <= maxTries; i++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) return res;
    const status = res.status;
    const text = await res.text();
    lastErr = new Error(`Imagen ${status}: ${text.slice(0, 300)}`);
    lastErr.status = status;
    // 재시도 불가 오류 (400 프롬프트 정책 / 403 권한)는 즉시 throw
    if (status === 400 || status === 403) throw lastErr;
    if (i === maxTries) break;
    const wait = Math.min(20000, 2000 * 2 ** (i - 1));
    console.log(`  ⚠ Imagen ${status} — ${wait / 1000}초 후 재시도 (${i}/${maxTries - 1})`);
    await new Promise(r => setTimeout(r, wait));
  }
  throw lastErr;
}

// Google Imagen 3 호출 (Gemini API 키 사용)
async function generateWithImagen(keyword, outPath) {
  const key = process.env.GEMINI_API_KEY;
  const model = process.env.IMAGEN_MODEL || 'imagen-4.0-generate-001';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:predict?key=${encodeURIComponent(key)}`;

  const prompt = buildImagenPrompt(keyword);
  console.log(`  ↳ prompt: ${prompt}`);

  const res = await fetchImagenWithRetry(url, {
    instances: [{ prompt }],
    parameters: {
      sampleCount: 1,
      aspectRatio: '3:4',        // 1080x1350에 가장 가까운 비율
      personGeneration: 'ALLOW_ADULT',
    },
  });

  const json = await res.json();
  const pred = json.predictions?.[0];
  const b64 = pred?.bytesBase64Encoded;
  if (!b64) throw new Error(`Imagen 응답에 이미지 없음: ${JSON.stringify(json).slice(0, 400)}`);
  await fs.writeFile(outPath, Buffer.from(b64, 'base64'));
  console.log(`  ↳ Imagen 저장: ${outPath}`);
  return outPath;
}

// 배경 생성 디스패처 — 우선순위: FAL_KEY → GEMINI_API_KEY → 그라디언트 폴백
async function generateBackground(keyword, outPath) {
  if (await pathExists(outPath)) {
    console.log(`  ↳ 캐시 사용: ${outPath}`);
    return outPath;
  }
  if (process.env.GEMINI_API_KEY) {
    console.log(`  ↳ Gemini Imagen 사용`);
    try {
      return await generateWithImagen(keyword, outPath);
    } catch (e) {
      console.warn(`  ⚠ Imagen 실패, 폴백으로 전환: ${e.message.slice(0, 200)}`);
      return await saveFallbackBackground(keyword, outPath);
    }
  }
  const key = process.env.FAL_KEY;
  if (!key) {
    console.log(`  ↳ FAL_KEY / GEMINI_API_KEY 둘 다 없음 → 그라디언트 폴백 사용`);
    return await saveFallbackBackground(keyword, outPath);
  }
  const fetch = await fetchLib();

  const prompt = `${keyword}, soft lighting, minimal composition, editorial photography, cinematic, high detail, no text`;
  const submit = await fetch('https://queue.fal.run/fal-ai/flux-pro/v1.1', {
    method: 'POST',
    headers: {
      'Authorization': `Key ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      prompt,
      image_size: { width: 1080, height: 1350 },
      num_images: 1,
      output_format: 'png',
      safety_tolerance: '2',
    }),
  });
  if (!submit.ok) throw new Error(`fal.ai 제출 실패 ${submit.status}: ${await submit.text()}`);
  const submitJson = await submit.json();
  const statusUrl = submitJson.status_url || submitJson.urls?.status;
  const responseUrl = submitJson.response_url || submitJson.urls?.response;
  if (!statusUrl || !responseUrl) throw new Error('fal.ai 응답에 status_url/response_url 없음');

  // 폴링
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 2000));
    const st = await fetch(statusUrl, { headers: { Authorization: `Key ${key}` } });
    if (!st.ok) continue;
    const stJson = await st.json();
    if (stJson.status === 'COMPLETED') break;
    if (stJson.status === 'FAILED') throw new Error(`fal.ai 실패: ${JSON.stringify(stJson)}`);
  }

  const final = await fetch(responseUrl, { headers: { Authorization: `Key ${key}` } });
  if (!final.ok) throw new Error(`fal.ai 결과 조회 실패 ${final.status}`);
  const finalJson = await final.json();
  const imgUrl = finalJson.images?.[0]?.url;
  if (!imgUrl) throw new Error(`fal.ai 이미지 URL 없음: ${JSON.stringify(finalJson)}`);

  const imgRes = await fetch(imgUrl);
  if (!imgRes.ok) throw new Error(`이미지 다운로드 실패 ${imgRes.status}`);
  const buf = Buffer.from(await imgRes.arrayBuffer());
  await fs.writeFile(outPath, buf);
  console.log(`  ↳ 저장: ${outPath}`);
  return outPath;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderCardHtml(card, bgRel, editable = false) {
  const id = `card-${String(card.index).padStart(2, '0')}`;
  const ce = editable ? 'contenteditable="true" spellcheck="false"' : '';
  return `
<section id="${id}" class="card card-${card.type}" data-index="${card.index}">
  <div class="bg" style="background-image:url('${bgRel}')"></div>
  <div class="overlay"></div>
  <div class="content">
    ${card.type === 'hook' ? `<div class="badge">${escapeHtml(card.type.toUpperCase())}</div>` : ''}
    <h1 class="headline" data-field="headline" data-index="${card.index}" ${ce}>${escapeHtml(card.headline)}</h1>
    ${card.highlight ? `<div class="highlight" data-field="highlight" data-index="${card.index}" ${ce}>${escapeHtml(card.highlight)}</div>` : ''}
    <p class="body" data-field="body" data-index="${card.index}" ${ce}>${escapeHtml(card.body)}</p>
    <div class="pagenum">${card.index}</div>
  </div>
</section>`;
}

const BASE_CSS = `
* { box-sizing: border-box; margin: 0; padding: 0; }
@import url('https://cdn.jsdelivr.net/gh/orioncactus/pretendard/dist/web/static/pretendard.css');
html, body { background:#111; font-family:'Pretendard',-apple-system,BlinkMacSystemFont,'Noto Sans KR',sans-serif; color:#fff; }
.card {
  width: ${CARD_W}px; height: ${CARD_H}px;
  position: relative; overflow: hidden; margin: 24px auto;
  color: #fff;
}
.card .bg {
  position:absolute; inset:0;
  background-size: cover; background-position: center;
  filter: brightness(0.65) saturate(1.05);
}
.card .overlay {
  position:absolute; inset:0;
  background: linear-gradient(180deg, rgba(0,0,0,0.15) 0%, rgba(0,0,0,0.55) 60%, rgba(0,0,0,0.85) 100%);
}
.card .content {
  position:absolute; inset:0;
  display:flex; flex-direction:column; justify-content:flex-end;
  padding: 90px 80px 100px;
}
.card .badge {
  display:inline-block; align-self:flex-start;
  padding: 8px 16px; border: 2px solid #fff; border-radius: 999px;
  font-size: 22px; letter-spacing: 2px; margin-bottom: 24px;
}
.card .headline {
  font-size: 76px; font-weight: 800; line-height: 1.15;
  margin-bottom: 28px; word-break: keep-all;
}
.card .highlight {
  display:inline-block; align-self:flex-start;
  background: #ffd84d; color:#111;
  padding: 6px 14px; border-radius: 10px;
  font-size: 28px; font-weight: 700; margin-bottom: 18px;
}
.card .body {
  font-size: 36px; font-weight: 500; line-height: 1.55;
  opacity: 0.95; word-break: keep-all;
}
.card .pagenum {
  position:absolute; right: 60px; bottom: 50px;
  font-size: 22px; opacity: 0.7; font-weight: 600;
}
.card-hook .headline { font-size: 92px; }
.card-hook .content { justify-content: center; padding-bottom: 120px; }
.card-cta .content { justify-content: center; align-items: center; text-align: center; padding-bottom: 120px; }
`;

const PREVIEW_EXTRA = `
.toolbar {
  position: sticky; top: 0; z-index: 10;
  background:#1a1a1a; padding: 14px 24px;
  display:flex; gap:12px; align-items:center; border-bottom: 1px solid #333;
}
.toolbar button {
  padding: 10px 18px; border-radius: 8px; border: 1px solid #555; background:#222; color:#fff;
  font-family: inherit; font-size: 14px; cursor:pointer;
}
.toolbar button:hover { background:#333; }
.toolbar .hint { color:#aaa; font-size: 13px; margin-left: auto; }
[contenteditable="true"]:focus { outline: 2px solid #ffd84d; outline-offset: 4px; }
`;

const PREVIEW_JS = `
function collect() {
  const titleEl = document.querySelector('[data-field="title"]');
  const data = { title: titleEl ? titleEl.textContent.trim() : '', cards: [] };
  document.querySelectorAll('.card').forEach(card => {
    const idx = parseInt(card.dataset.index, 10);
    const hl = card.querySelector('.headline');
    const bd = card.querySelector('.body');
    const hi = card.querySelector('.highlight');
    data.cards.push({
      index: idx,
      type: [...card.classList].find(c => c.startsWith('card-') && c !== 'card')?.replace('card-','') || 'content',
      headline: hl ? hl.textContent.trim() : '',
      body: bd ? bd.textContent.trim() : '',
      highlight: hi ? hi.textContent.trim() : '',
      image_keyword: card.dataset.keyword || ''
    });
  });
  return data;
}
document.getElementById('btn-save').addEventListener('click', () => {
  const data = collect();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'cards.json';
  a.click();
});
`;

function renderFull(data, editable) {
  const cardsHtml = data.cards.map(c => {
    // 실제 저장된 배경 경로 사용 (fal.ai → .png / 폴백 → .svg)
    const bgRel = c._bgRel || `backgrounds/card_${String(c.index).padStart(2, '0')}.png`;
    const base = renderCardHtml(c, bgRel, editable);
    return base.replace('<section ', `<section data-keyword="${escapeHtml(c.image_keyword || '')}" `);
  }).join('\n');
  const toolbar = editable ? `
<div class="toolbar">
  <strong contenteditable="true" data-field="title">${escapeHtml(data.title)}</strong>
  <button id="btn-save">[JSON 저장]</button>
  <span class="hint">글씨를 클릭해서 수정 후 [JSON 저장] → output/cards.json에 덮어쓰기 → npm run build</span>
</div>` : '';
  const extraCss = editable ? PREVIEW_EXTRA : '';
  const extraJs = editable ? `<script>${PREVIEW_JS}</script>` : '';
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<title>${escapeHtml(data.title)}</title>
<style>${BASE_CSS}${extraCss}</style>
</head><body>
${toolbar}
${cardsHtml}
${extraJs}
</body></html>`;
}

export async function build() {
  await fs.mkdir(BG_DIR, { recursive: true });
  const raw = await fs.readFile(CARDS_JSON, 'utf8').catch(() => {
    throw new Error(`${CARDS_JSON}이 없어요. 먼저 npm run extract -- "키워드" 실행하세요.`);
  });
  const data = JSON.parse(raw);
  console.log(`[build] ${data.cards.length}장 처리 시작`);

  for (const card of data.cards) {
    const file = path.join(BG_DIR, `card_${String(card.index).padStart(2, '0')}.png`);
    console.log(`[build] ${card.index}/${data.cards.length} → ${card.image_keyword}`);
    const savedPath = await generateBackground(card.image_keyword, file);
    // HTML에서 참조할 상대경로 (output 기준)
    card._bgRel = path.relative(OUT_DIR, savedPath).replace(/\\/g, '/');
  }

  await fs.writeFile(CARDS_HTML, renderFull(data, false), 'utf8');
  await fs.writeFile(PREVIEW_HTML, renderFull(data, true), 'utf8');
  console.log(`[build] 완료 → ${CARDS_HTML}, ${PREVIEW_HTML}`);
}

if (process.argv[1]?.endsWith('build.mjs')) {
  build().catch(err => {
    console.error('[build] 실패:', err.message);
    process.exit(1);
  });
}
