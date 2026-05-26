// 메일 본문에서 마감일 추출 (Step 5)
// 1차: 정규식 → 2차(옵션): Claude API
let Anthropic;
try { Anthropic = require('@anthropic-ai/sdk'); } catch { /* lazy fail */ }

const MODEL = 'claude-haiku-4-5-20251001';

// 1차: 정규식 (명시적 날짜)
function extractScheduleRegex(text) {
  if (!text) return null;
  const now = new Date();
  const year = now.getFullYear();

  // "5월 27일", "5/27", "05.27" + 옵션 "오후 3시", "15:00"
  const kor = /(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(text);
  const slash = /\b(\d{1,2})[\/\.](\d{1,2})\b/.exec(text);

  let mo, da;
  if (kor) { mo = +kor[1]; da = +kor[2]; }
  else if (slash) { mo = +slash[1]; da = +slash[2]; }
  else return null;

  // 시간(선택): "오후 3시", "15시", "15:30"
  let hour = 23, minute = 59;
  const ampm = /(오전|오후)\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분)?/.exec(text);
  const h24  = /\b(\d{1,2})\s*:\s*(\d{2})\b/.exec(text) || /\b(\d{1,2})\s*시\b/.exec(text);
  if (ampm) {
    hour = +ampm[2] % 12 + (ampm[1] === '오후' ? 12 : 0);
    minute = ampm[3] ? +ampm[3] : 0;
  } else if (h24) {
    hour = +h24[1];
    minute = h24[2] ? +h24[2] : 0;
  }

  // 추출한 월이 지났으면 내년으로 가정
  let y = year;
  const candidate = new Date(y, mo - 1, da, hour, minute);
  if (candidate < now && (now - candidate) > 1000 * 60 * 60 * 24 * 30) {
    y = year + 1;
  }
  const iso = new Date(y, mo - 1, da, hour, minute);

  // 제목 추정: "○○ 제출", "△△ 시험" 부근 단어
  const titleMatch = /([가-힣A-Za-z0-9·\s]{2,30})\s*(제출|마감|시험|발표|평가)/.exec(text);
  const title = titleMatch ? `${titleMatch[1].trim()} ${titleMatch[2]}` : '마감 일정';

  return {
    title,
    datetime: iso.toISOString(),
    source: 'regex'
  };
}

// 2차: Claude API (애매한 표현)
async function extractScheduleLLM(text, subject = '') {
  if (!Anthropic) throw new Error('@anthropic-ai/sdk 패키지가 설치되어 있지 않음');
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY 환경변수 비어 있음');

  const client = new Anthropic.Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const today = new Date().toISOString().slice(0, 10);
  const prompt = [
    `오늘 날짜: ${today} (KST 기준)`,
    '다음은 한국 고등학생이 받은 메일이다.',
    '메일에 과제 마감일 또는 시험/평가 일정이 명시되어 있으면 JSON 한 개로 추출해줘.',
    '없으면 정확히 null 을 출력. 그 외 텍스트 출력 금지.',
    '형식: {"title": string, "datetime": ISO_8601_with_offset}',
    '',
    `제목: ${subject}`,
    '본문:',
    text.slice(0, 4000)
  ].join('\n');

  const res = await client.messages.create({
    model: MODEL,
    max_tokens: 200,
    messages: [{ role: 'user', content: prompt }]
  });

  const raw = (res.content?.[0]?.text || '').trim();
  if (!raw || raw === 'null') return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.title || !parsed.datetime) return null;
    return { ...parsed, source: 'llm' };
  } catch {
    return null;
  }
}

// 통합 (regex → fallback LLM)
async function extractSchedule(mail, useLLM = false) {
  const text = `${mail.subject || ''}\n${mail.body || mail.snippet || ''}`;
  const reg = extractScheduleRegex(text);
  if (reg) return reg;
  if (!useLLM) return null;
  try {
    return await extractScheduleLLM(mail.body || mail.snippet || '', mail.subject || '');
  } catch (e) {
    console.error('[llm] 추출 실패:', e.code || e.name);
    return null;
  }
}

module.exports = {
  extractScheduleRegex,
  extractScheduleLLM,
  extractSchedule
};
