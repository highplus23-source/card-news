// archive.mjs — output의 현재 결과물을 output/archive/YYYY-MM-DD-HHmm/에 복사
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';

const OUT_DIR = 'output';
const ARCHIVE_ROOT = path.join(OUT_DIR, 'archive');

function stamp() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

export async function archive() {
  const dir = path.join(ARCHIVE_ROOT, stamp());
  await fs.mkdir(dir, { recursive: true });

  const files = await fs.readdir(OUT_DIR);
  let count = 0;
  for (const f of files) {
    if (f === 'archive' || f === 'backgrounds') continue;
    const src = path.join(OUT_DIR, f);
    const stat = await fs.stat(src);
    if (!stat.isFile()) continue;
    await fs.copyFile(src, path.join(dir, f));
    count++;
  }
  console.log(`[archive] ${count}개 파일 → ${dir}`);
  return dir;
}

if (process.argv[1]?.endsWith('archive.mjs')) {
  archive().catch(err => {
    console.error('[archive] 실패:', err.message);
    process.exit(1);
  });
}
