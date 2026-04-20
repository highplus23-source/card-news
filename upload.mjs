// upload.mjs — (선택) output의 PNG들을 Miro 보드에 업로드
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';

const OUT_DIR = 'output';

export async function upload() {
  const token = process.env.MIRO_TOKEN;
  const boardId = process.env.MIRO_BOARD_ID;
  if (!token || !boardId) {
    console.log('[upload] MIRO_TOKEN / MIRO_BOARD_ID 없음 — 건너뜀');
    return;
  }
  const { default: fetch } = await import('node-fetch');
  const files = (await fs.readdir(OUT_DIR))
    .filter(f => /^card_\d+\.png$/.test(f))
    .sort();

  console.log(`[upload] ${files.length}장 업로드 시작`);
  for (let i = 0; i < files.length; i++) {
    const file = path.join(OUT_DIR, files[i]);
    const buf = await fs.readFile(file);
    const form = new FormData();
    const blob = new Blob([buf], { type: 'image/png' });
    form.append('resource', blob, files[i]);
    form.append('data', JSON.stringify({
      position: { x: i * 1200, y: 0 },
      geometry: { width: 600 },
    }));

    const res = await fetch(`https://api.miro.com/v2/boards/${boardId}/images`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    if (!res.ok) {
      console.error(`  ↳ ${files[i]} 업로드 실패 ${res.status}: ${await res.text()}`);
      continue;
    }
    console.log(`  ↳ ${files[i]} 업로드 완료`);
  }
  console.log('[upload] 완료');
}

if (process.argv[1]?.endsWith('upload.mjs')) {
  upload().catch(err => {
    console.error('[upload] 실패:', err.message);
    process.exit(1);
  });
}
