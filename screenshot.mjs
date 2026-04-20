// screenshot.mjs — 3단계: cards.html의 각 [id^="card-"]를 1080x1350 PNG로 캡처
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const OUT_DIR = 'output';
const CARDS_HTML = path.resolve(OUT_DIR, 'cards.html');

export async function screenshotAll() {
  const exists = await fs.access(CARDS_HTML).then(() => true).catch(() => false);
  if (!exists) throw new Error(`${CARDS_HTML}이 없어요. 먼저 npm run build 하세요.`);

  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 1080, height: 1350 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    const url = pathToFileURL(CARDS_HTML).toString();
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForLoadState('load');
    // 폰트 로딩 대기 (Pretendard CDN)
    await page.evaluate(() => document.fonts ? document.fonts.ready : null);
    // 모든 <img> 로딩 대기 (배경 이미지는 CSS이므로 직접 영향 없지만 안전망)
    await page.evaluate(() => Promise.all(
      Array.from(document.images).map(img =>
        img.complete ? Promise.resolve() : new Promise(r => { img.onload = img.onerror = r; })
      )
    ));
    // CSS background-image 로딩 대기 — 각 .bg div의 computedStyle에서 URL 뽑아 Image()로 프리로드
    await page.evaluate(() => {
      const urls = Array.from(document.querySelectorAll('.card .bg'))
        .map(el => {
          const m = getComputedStyle(el).backgroundImage.match(/url\(["']?([^"')]+)["']?\)/);
          return m ? m[1] : null;
        })
        .filter(Boolean);
      return Promise.all(urls.map(u => new Promise(r => {
        const img = new Image();
        img.onload = img.onerror = r;
        img.src = u;
      })));
    });
    await page.waitForTimeout(300); // 페인트 여유

    const ids = await page.$$eval('[id^="card-"]', els => els.map(e => e.id));
    console.log(`[screenshot] 카드 ${ids.length}장 캡처 시작`);

    for (const id of ids) {
      const locator = page.locator(`#${id}`);
      const num = id.replace('card-', '');
      const out = path.join(OUT_DIR, `card_${num}.png`);
      await locator.screenshot({ path: out, omitBackground: false });
      console.log(`  ↳ ${out}`);
    }
  } finally {
    await browser.close();
  }
  console.log('[screenshot] 완료');
}

if (process.argv[1]?.endsWith('screenshot.mjs')) {
  screenshotAll().catch(err => {
    console.error('[screenshot] 실패:', err.message);
    process.exit(1);
  });
}
