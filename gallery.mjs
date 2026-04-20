// gallery.mjs — output/archive/ 하위 폴더들을 읽어 gallery.html 생성
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';

const OUT_DIR = 'output';
const ARCHIVE_ROOT = path.join(OUT_DIR, 'archive');
const GALLERY_HTML = path.join(OUT_DIR, 'gallery.html');

export async function gallery() {
  let entries = [];
  try {
    const dirs = await fs.readdir(ARCHIVE_ROOT);
    for (const d of dirs.sort().reverse()) {
      const full = path.join(ARCHIVE_ROOT, d);
      const stat = await fs.stat(full).catch(() => null);
      if (!stat?.isDirectory()) continue;
      const files = (await fs.readdir(full))
        .filter(f => /^card_\d+\.png$/.test(f))
        .sort();
      if (!files.length) continue;
      let title = d;
      try {
        const json = JSON.parse(await fs.readFile(path.join(full, 'cards.json'), 'utf8'));
        if (json.title) title = `${d} — ${json.title}`;
      } catch {}
      entries.push({ date: d, title, files: files.map(f => `archive/${d}/${f}`) });
    }
  } catch {}

  const body = entries.length
    ? entries.map(e => `
<section class="set">
  <h2>${e.title}</h2>
  <div class="grid">
    ${e.files.map(f => `<img src="${f}" alt="${f}">`).join('\n')}
  </div>
</section>`).join('\n')
    : '<p>아카이브가 비어있어요. node archive.mjs 로 먼저 저장하세요.</p>';

  const html = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>카드뉴스 갤러리</title>
<style>
body { font-family: 'Pretendard',-apple-system,sans-serif; background:#fafafa; color:#222; margin:0; padding:40px; }
h1 { font-size: 32px; margin-bottom: 24px; }
h2 { font-size: 20px; margin: 32px 0 12px; color:#555; }
.set { margin-bottom: 48px; padding-bottom: 24px; border-bottom: 1px solid #eee; }
.grid { display:grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
.grid img { width: 100%; border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.08); }
</style></head><body>
<h1>📸 카드뉴스 갤러리</h1>
${body}
</body></html>`;
  await fs.writeFile(GALLERY_HTML, html, 'utf8');
  console.log(`[gallery] ${entries.length}세트 → ${GALLERY_HTML}`);
}

if (process.argv[1]?.endsWith('gallery.mjs')) {
  gallery().catch(err => {
    console.error('[gallery] 실패:', err.message);
    process.exit(1);
  });
}
