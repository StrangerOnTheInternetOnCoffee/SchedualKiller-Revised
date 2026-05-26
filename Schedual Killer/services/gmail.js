// Gmail API 래퍼 (Step 4)
const { google } = require('googleapis');
const { OAuth2Client } = require('google-auth-library');
const store = require('../db/store');

async function getGmailClient(userId) {
  const tokens = await store.getTokens(userId);
  if (!tokens) throw Object.assign(new Error('NO_TOKENS'), { status: 401 });

  const oauth2 = new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
  oauth2.setCredentials(tokens);

  // 토큰 자동 갱신 시 DB 동기화
  oauth2.on('tokens', async (newTokens) => {
    const merged = { ...tokens, ...newTokens };
    await store.setTokens(userId, merged);
  });

  return google.gmail({ version: 'v1', auth: oauth2 });
}

// 최근 days일 메일 ID 목록
async function listRecentMessages(userId, days = 30, maxResults = 50) {
  const gmail = await getGmailClient(userId);
  const after = Math.floor(Date.now() / 1000) - days * 86400;
  const q = `in:inbox after:${after}`;
  const res = await gmail.users.messages.list({ userId: 'me', q, maxResults });
  return res.data.messages || [];
}

// 메일 상세 (헤더 + 본문 파싱)
async function getMessage(userId, messageId) {
  const gmail = await getGmailClient(userId);
  const res = await gmail.users.messages.get({ userId: 'me', id: messageId, format: 'full' });
  const msg = res.data;

  const headers = (msg.payload?.headers || []).reduce((acc, h) => {
    acc[h.name.toLowerCase()] = h.value;
    return acc;
  }, {});

  return {
    id: msg.id,
    threadId: msg.threadId,
    snippet: msg.snippet,
    subject: headers.subject || '(제목 없음)',
    from: headers.from || '',
    to: headers.to || '',
    date: headers.date || '',
    messageIdHeader: headers['message-id'] || '',
    body: extractBody(msg.payload),
    labelIds: msg.labelIds || []
  };
}

// 발신자 카테고리 추정 (휴리스틱)
function categorize({ from, homeroomEmails = [], schoolDomains = [] }) {
  const m = /<([^>]+)>/.exec(from);
  const email = (m ? m[1] : from || '').toLowerCase();

  if (email.includes('noreply@classroom.google.com')) return 'classroom';
  if (homeroomEmails.map(s => s.toLowerCase()).includes(email)) return 'homeroom';

  const domain = email.split('@')[1] || '';
  if (schoolDomains.some(d => domain.endsWith(d.toLowerCase()))) return 'school';

  return 'other';
}

// 답장 전송 (Step 8)
async function sendReply(userId, originalMessageId, body) {
  const gmail = await getGmailClient(userId);
  const orig = await getMessage(userId, originalMessageId);

  const subject = orig.subject.startsWith('Re:') ? orig.subject : `Re: ${orig.subject}`;
  const toAddr = orig.from;

  const mime = [
    `To: ${toAddr}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`,
    `In-Reply-To: ${orig.messageIdHeader}`,
    `References: ${orig.messageIdHeader}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(body, 'utf8').toString('base64')
  ].join('\r\n');

  const raw = Buffer.from(mime).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  const res = await gmail.users.messages.send({
    userId: 'me',
    requestBody: { raw, threadId: orig.threadId }
  });
  return res.data;
}

// --- 내부 헬퍼 ---
function extractBody(payload) {
  if (!payload) return '';
  if (payload.body?.data) return decodeBase64Url(payload.body.data);
  const parts = payload.parts || [];
  // text/plain 우선, 없으면 text/html
  const plain = parts.find(p => p.mimeType === 'text/plain' && p.body?.data);
  if (plain) return decodeBase64Url(plain.body.data);
  const html = parts.find(p => p.mimeType === 'text/html' && p.body?.data);
  if (html) return stripHtml(decodeBase64Url(html.body.data));
  // 중첩 multipart 재귀
  for (const p of parts) {
    const inner = extractBody(p);
    if (inner) return inner;
  }
  return '';
}

function decodeBase64Url(b64) {
  return Buffer.from(b64.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function stripHtml(html) {
  return html.replace(/<style[\s\S]*?<\/style>/g, '')
             .replace(/<script[\s\S]*?<\/script>/g, '')
             .replace(/<[^>]+>/g, ' ')
             .replace(/\s+/g, ' ')
             .trim();
}

module.exports = {
  getGmailClient,
  listRecentMessages,
  getMessage,
  categorize,
  sendReply
};
