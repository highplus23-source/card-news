// extract.mjs — 1단계: 입력(키워드/텍스트/URL) → Claude API → output/cards.json
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';

// 샌드박스 HTTPS_PROXY 환경에서도 undici/node-fetch가 프록시를 타도록 전역 설정
const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
if (proxyUrl) {
  try {
    const undici = await import('undici');
    undici.setGlobalDispatcher(new undici.ProxyAgent(proxyUrl));
  } catch {}
}

const OUT_DIR = 'output';
const OUT_FILE = path.join(OUT_DIR, 'cards.json');

// ─────────────────────────────────────────────────────────────
//  SYSTEM_PROMPT — claude-skills/instagram-content + viral-hook-creator 통합
//  두 스킬의 원칙을 한 덩어리 프롬프트로 주입한다.
// ─────────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `당신은 인스타그램 카드뉴스 카피라이터입니다.
주어진 주제/텍스트를 바탕으로 한국어 카드뉴스 8~10장을 **Hook-Substance-Payoff(HSP)** 프레임워크로 설계합니다.

# 출력 형식 (반드시 이 JSON만 반환)
마크다운 금지, 설명 금지, 코드펜스 금지. 오직 아래 구조의 JSON 하나.
{
  "title": "전체 제목 (20자 이내)",
  "cards": [
    {
      "index": 1,
      "type": "hook" | "content" | "summary" | "cta",
      "headline": "카드 제목 (25자 이내)",
      "body": "본문 (80자 이내, 2~3문장)",
      "highlight": "강조 문구 (선택, 15자 이내)",
      "image_keyword": "english keyword(s) for background image",
      "hook_pattern": "(1번 카드에만) 사용한 훅 패턴 이름"
    }
  ]
}

# 카드 구성 규칙 (HSP 프레임워크)
- 1번: type="hook" — 3초 안에 스크롤을 멈추게 하는 표지
- 2~3번: type="content" — 배경·문제 정의 (Context)
- 4~7번: type="content" — 핵심 인사이트, 카드당 1개 포인트 (Substance)
- 마지막에서 두번째: type="summary" — 전체 요약
- 마지막: type="cta" — 저장·팔로우·공유 유도 (Payoff)
- 총 카드 수: 8~10장

# 훅 카드(1번) 작성 — 아래 10가지 패턴 중 하나를 의식적으로 선택
선택한 패턴 이름을 \`hook_pattern\` 필드에 영문으로 기록한다.
1. "shock_stat"      — 충격 통계 (구체적 숫자 %, 예: "한국인 73%가...")
2. "contrarian"      — 반박형, 상식을 정면 부정 (예: "재택이 생산성 올린다고요? 반대입니다.")
3. "vulnerable"      — 자기 인정 실패담 (예: "2년 동안 잘못 알고 있었습니다.")
4. "loss_aversion"   — 손실 회피, 금전·시간 구체 단위 (예: "놓치면 월 17만원 더 나갑니다.")
5. "curiosity_gap"   — 호기심 갭, 해답은 본문까지 아껴둠
6. "immediate"       — 즉각 실행 약속 (시간+행동, 예: "10분이면 세팅 끝")
7. "tribe_rebel"     — 소속감/반항, 타겟 역설적으로 좁힘
8. "before_after"    — 같은 사람의 드라마틱한 대비
9. "authority_break" — 권위(학교·전문가) 깨기 + 구체 근거
10. "promise_list"   — 리스트 약속 (홀수 3·5·7개가 효과적)

# 한국어 톤 체크리스트
- 문어체 금지, 친근한 구어체 ("~입니다" → "~예요")
- 전문 용어 등장 시 괄호로 쉽게 풀이
- 본문 한 문장 20자 내외
- 이모지 카드당 0~1개
- word-break keep-all 고려해 어절 단위 자연스럽게

# 금지 사항 (위반 시 품질 미달)
- "오늘날의 디지털 세상에서", "바쁜 현대인" 류 클리셰
- 훅에 "안녕하세요", "여러분" 같은 인삿말
- 모든 카드 헤드라인을 질문으로 끝내기 (1번 훅만 허용)
- "혁신적인", "독특한", "최고의" 등 AI 티 나는 공허한 수식어
- 물음표 2개 이상 연속
- "4K", "8K", "masterpiece" 같은 불필요 키워드 (image_keyword)

# image_keyword 작성
Gemini Imagen용 영문 키워드. 공식: [주제/피사체], [스타일], [조명], [구도], [분위기], [제약].
예: "cozy home office workspace, minimal scandinavian style, soft morning light from left, overhead angle, warm calm mood, no text"
- 실존 인물명, "4K/8K", "masterpiece" 등은 넣지 않는다.

# 작성 전 self-check (응답 전 머릿속으로만 수행, 결과는 JSON에만 담음)
1. 1번 카드만 봐도 "왜 봐야 하는지" 답이 나오는가?
2. 전문 용어 없이도 주니어가 이해 가능한가?
3. 저장할 이유가 본문 어딘가에 명시되는가?
4. 마지막 CTA가 구체적·실행 가능한가?
5. 전체가 한 가지 메시지로 일관되는가?
"아니오"면 작성 전에 다시 구성.`;

function buildUserPrompt(input) {
  if (input.mode === 'keyword') {
    return `주제: "${input.value}"\n이 주제로 카드뉴스 8~10장을 만들어주세요.`;
  }
  if (input.mode === 'text') {
    return `아래 뉴스/글을 읽고 카드뉴스 8~10장으로 재구성해주세요.\n\n---\n${input.value}\n---`;
  }
  throw new Error(`알 수 없는 입력 모드: ${input.mode}`);
}

async function withRetry(fn, label = 'API') {
  const maxTries = 4;
  let lastErr;
  for (let i = 1; i <= maxTries; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const msg = String(e?.message || e);
      const status = e?.status || (msg.match(/\b(429|500|502|503|504|529)\b/)?.[1]);
      const retryable = ['429', '500', '502', '503', '504', '529'].includes(String(status))
                        || /overloaded|timeout|ECONNRESET|fetch failed/i.test(msg);
      if (!retryable || i === maxTries) break;
      const wait = Math.min(20000, 2000 * Math.pow(2, i - 1)); // 2s, 4s, 8s
      console.log(`  ⚠ ${label} 일시 오류(${status || '?'}) — ${wait / 1000}초 후 재시도 (${i}/${maxTries - 1})`);
      await new Promise(r => setTimeout(r, wait));
    }
  }
  throw lastErr;
}

async function callAnthropic(systemPrompt, userPrompt) {
  // Anthropic SDK 대신 native fetch(undici) 사용 — 위에서 ProxyAgent를 전역 등록했음
  return await withRetry(async () => {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-5',
        max_tokens: 4096,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    });
    if (!res.ok) {
      const t = await res.text();
      const err = new Error(`Anthropic ${res.status}: ${t.slice(0, 400)}`);
      err.status = res.status;
      throw err;
    }
    const json = await res.json();
    return (json.content || []).map(c => (c.type === 'text' ? c.text : '')).join('');
  }, 'Anthropic');
}

async function callOpenRouter(systemPrompt, userPrompt) {
  const { default: fetch } = await import('node-fetch');
  const model = process.env.OPENROUTER_MODEL || 'anthropic/claude-sonnet-4-5';
  return await withRetry(async () => {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'HTTP-Referer': 'https://local.card-news',
        'X-Title': 'Card News Generator',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      const t = await res.text();
      const err = new Error(`OpenRouter 오류 ${res.status}: ${t}`);
      err.status = res.status;
      throw err;
    }
    const json = await res.json();
    return json.choices?.[0]?.message?.content ?? '';
  }, 'OpenRouter');
}

function stripCodeFence(s) {
  const t = s.trim();
  const m = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return m ? m[1] : t;
}

function parseCards(raw) {
  const cleaned = stripCodeFence(raw);
  let data;
  try {
    data = JSON.parse(cleaned);
  } catch (e) {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first >= 0 && last > first) {
      data = JSON.parse(cleaned.slice(first, last + 1));
    } else {
      throw new Error(`JSON 파싱 실패: ${e.message}\n--- AI 원본 응답 ---\n${raw}`);
    }
  }
  if (!data.title || !Array.isArray(data.cards)) {
    throw new Error('cards.json 구조가 잘못됐어요. title/cards 필드가 필요합니다.');
  }
  data.cards.forEach((c, i) => { c.index = i + 1; });
  return data;
}

function detectInput(argv) {
  const arg = argv.slice(2).join(' ').trim();
  if (arg) return { mode: 'keyword', value: arg };
  return { mode: 'file' };
}

async function readNewsFile() {
  const file = path.join('input', 'news.txt');
  const txt = await fs.readFile(file, 'utf8').catch(() => '');
  if (!txt.trim()) {
    throw new Error(`키워드 인자도 없고 ${file}도 비어 있어요. 키워드를 인자로 넣거나 input/news.txt를 채워주세요.`);
  }
  return { mode: 'text', value: txt };
}

export async function extract(inputOverride) {
  await fs.mkdir(OUT_DIR, { recursive: true });

  let input = inputOverride;
  if (!input) {
    input = detectInput(process.argv);
    if (input.mode === 'file') input = await readNewsFile();
  }

  const userPrompt = buildUserPrompt(input);
  console.log(`[extract] 입력 모드: ${input.mode}`);

  let raw;
  if (process.env.OPENROUTER_API_KEY) {
    console.log('[extract] OpenRouter 사용');
    raw = await callOpenRouter(SYSTEM_PROMPT, userPrompt);
  } else if (process.env.ANTHROPIC_API_KEY) {
    console.log('[extract] Anthropic 사용');
    raw = await callAnthropic(SYSTEM_PROMPT, userPrompt);
  } else {
    throw new Error('.env에 OPENROUTER_API_KEY 또는 ANTHROPIC_API_KEY가 필요해요.');
  }

  const data = parseCards(raw);
  await fs.writeFile(OUT_FILE, JSON.stringify(data, null, 2), 'utf8');
  console.log(`[extract] 완료 → ${OUT_FILE} (${data.cards.length}장)`);
  return data;
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` ||
    process.argv[1]?.endsWith('extract.mjs')) {
  extract().catch(err => {
    console.error('[extract] 실패:', err.message);
    process.exit(1);
  });
}
