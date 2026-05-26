// Google OAuth 2.0 로그인 흐름
// 핵심: state를 세션이 아닌 서명된 쿠키에 저장한다.
//   - 세션이 깨져도 OAuth 흐름이 통과됨
//   - state는 OAuth 시작 → 콜백 사이 5분만 살아있으면 됨
const express = require('express');
const crypto = require('crypto');
const { OAuth2Client } = require('google-auth-library');
const store = require('../db/store');

const router = express.Router();

const SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.labels',
  'https://www.googleapis.com/auth/classroom.courses.readonly',
  'https://www.googleapis.com/auth/classroom.coursework.me.readonly'
];

const STATE_COOKIE = 'sk_oauth_state';
const STATE_TTL_MS = 5 * 60 * 1000;     // 5분

function getOAuthClient() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI } = process.env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI) {
    throw new Error('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REDIRECT_URI 환경변수가 비어 있음');
  }
  return new OAuth2Client(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI);
}

function isReplitEnv() {
  return !!process.env.REPL_ID || !!process.env.REPLIT_DB_URL;
}

// 콜백 실패 시 친절한 HTML 페이지
function errorPage(res, status, code, detail = '') {
  res.status(status).type('html').send(`<!doctype html><html lang="ko"><meta charset="utf-8"><title>로그인 오류</title>
<body style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:80px auto;padding:24px;color:#1a1a1a;line-height:1.6">
<h2 style="margin:0 0 12px">로그인이 완료되지 못했어요</h2>
<p style="color:#666;margin:0 0 6px">코드: <code style="background:#f3f3ee;padding:2px 8px;border-radius:4px">${code}</code></p>
${detail ? `<p style="font-size:12px;color:#888;margin:0 0 24px">${detail}</p>` : '<div style="margin-bottom:24px"></div>'}
<p><a href="/" style="display:inline-block;padding:10px 18px;background:#2d5a3d;color:#fff;border-radius:8px;text-decoration:none">처음으로 돌아가기</a></p>
</body></html>`);
}

// 1) 로그인 시작 - state를 서명 쿠키로 발급 후 동의 화면으로 redirect
router.get('/google', (req, res, next) => {
  try {
    const oauth2 = getOAuthClient();
    const state = crypto.randomBytes(16).toString('hex');

    // 서명된 쿠키로 state 저장 (세션 무관)
    res.cookie(STATE_COOKIE, state, {
      httpOnly: true,
      secure: isReplitEnv() || process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: STATE_TTL_MS,
      signed: true
    });

    const url = oauth2.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: true,
      scope: SCOPES,
      state
    });
    res.redirect(url);
  } catch (e) {
    console.error('[auth/google] 실패:', e.message);
    next(e);
  }
});

// 2) 콜백 - state 검증(쿠키) → code 교환 → 프로필 조회 → DB 저장 → 세션 발급
router.get('/callback', async (req, res, next) => {
  try {
    const { code, state, error } = req.query;
    if (error) return errorPage(res, 400, 'DENIED_BY_USER', '동의 화면에서 거절했어요.');
    if (!code)  return errorPage(res, 400, 'MISSING_CODE');

    const cookieState = req.signedCookies?.[STATE_COOKIE];
    if (!cookieState) {
      return errorPage(res, 400, 'STATE_COOKIE_MISSING',
        '쿠키가 차단되어 있어요. 브라우저 설정에서 쿠키 허용 후 다시 시도하세요.');
    }
    if (state !== cookieState) {
      return errorPage(res, 400, 'INVALID_STATE',
        '보안 토큰이 일치하지 않아요. 다시 로그인해주세요.');
    }
    // 1회용 - 즉시 폐기
    res.clearCookie(STATE_COOKIE, { path: '/' });

    const oauth2 = getOAuthClient();
    const { tokens } = await oauth2.getToken(String(code));
    oauth2.setCredentials(tokens);

    const ticket = tokens.id_token
      ? await oauth2.verifyIdToken({ idToken: tokens.id_token, audience: process.env.GOOGLE_CLIENT_ID })
      : null;
    const payload = ticket ? ticket.getPayload() : {};

    // userId = Google sub (불변 ID)
    const userId = payload.sub
      || crypto.createHash('sha256').update(tokens.access_token).digest('hex').slice(0, 16);

    const existing = await store.getUser(userId);
    const profile = {
      email:       payload.email   || existing?.email   || null,
      name:        payload.name    || existing?.name    || null,
      picture:     payload.picture || existing?.picture || null,
      createdAt:   existing?.createdAt || new Date().toISOString(),
      lastLoginAt: new Date().toISOString()
    };

    await store.setUser(userId, profile);
    await store.setTokens(userId, tokens);

    // 세션 생성 후 명시적으로 save를 await
    req.session.userId = userId;
    req.session.save((err) => {
      if (err) {
        console.error('[auth/callback] 세션 저장 실패:', err.message);
        return errorPage(res, 500, 'SESSION_SAVE_FAILED', err.message);
      }
      console.log(`[auth] 로그인 성공: ${profile.email || userId.slice(0, 8)}...`);
      res.redirect('/');
    });
  } catch (e) {
    console.error('[auth/callback] 예외:', e.code || e.name, '-', e.message);
    return errorPage(res, 500, e.code || 'CALLBACK_ERROR', e.message);
  }
});

// 3) 로그아웃 - 세션 파기 + 쿠키 제거
function handleLogout(req, res) {
  const wantsHTML = req.method === 'GET' && req.accepts(['json', 'html']) === 'html';
  const clearAndRespond = () => {
    res.clearCookie('sk.sid', {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: isReplitEnv() || process.env.NODE_ENV === 'production'
    });
    res.clearCookie(STATE_COOKIE, { path: '/' });
    if (wantsHTML) return res.redirect('/');
    res.json({ ok: true });
  };
  if (!req.session) return clearAndRespond();
  req.session.destroy(() => clearAndRespond());
}
router.post('/logout', handleLogout);
router.get('/logout', handleLogout);

// 4) 현재 로그인 상태 (캐시 금지 - 매 요청 fresh)
router.get('/me', async (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
  if (!req.session.userId) {
    return res.json({ ok: true, data: { authenticated: false } });
  }
  const profile = await store.getUser(req.session.userId);
  if (!profile) {
    // 사용자가 삭제됐는데 세션만 살아있는 경우
    req.session.destroy(() => {});
    return res.json({ ok: true, data: { authenticated: false } });
  }
  return res.json({ ok: true, data: { authenticated: true, profile } });
});

module.exports = router;
