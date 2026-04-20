// run.mjs — 전체 파이프라인: extract → build → screenshot (선택: upload)
import 'dotenv/config';
import { extract } from './extract.mjs';
import { build } from './build.mjs';
import { screenshotAll } from './screenshot.mjs';

async function main() {
  const arg = process.argv.slice(2).join(' ').trim();
  console.log('='.repeat(60));
  console.log('[run] 카드뉴스 자동 생성 파이프라인 시작');
  console.log('='.repeat(60));

  // 1단계
  console.log('\n▶ 1/3 카드 텍스트 생성 (extract.mjs)');
  if (arg) await extract({ mode: 'keyword', value: arg });
  else await extract();

  // 2단계
  console.log('\n▶ 2/3 배경 이미지 + HTML 생성 (build.mjs)');
  await build();

  // 3단계
  console.log('\n▶ 3/3 PNG 캡처 (screenshot.mjs)');
  await screenshotAll();

  // 4단계 (선택)
  if (process.env.MIRO_TOKEN && process.env.MIRO_BOARD_ID) {
    console.log('\n▶ 4/4 Miro 업로드 (upload.mjs)');
    const mod = await import('./upload.mjs');
    await mod.upload();
  }

  console.log('\n' + '='.repeat(60));
  console.log('[run] 완료! output/card_01.png ~ 확인하세요.');
  console.log('='.repeat(60));
}

main().catch(err => {
  console.error('\n[run] 실패:', err.message);
  process.exit(1);
});
