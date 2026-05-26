// 스케줄 킬러 - Express 서버 진입점
require('dotenv').config();

const path = require('path');
const express = require('express');
const session = require('express-session');
const cookieParser = require('cookie-parser');

const { applySecurity } = require('./middleware/security');
const { ReplitSessionStore } = require('./db/store');
const authRoutes = require('./routes/auth');
const mailsRoutes = require('./routes/mails');
const eventsRoutes = require('./routes/events');
const assignmentsRoutes = require('./routes/assignments');
const notificationsRoutes = require('./routes/notifications');

const app = express();
const PORT = process.env.PORT || 3000;

// Replit/Render 같은 프록시 뒤에서 동작 → X-Forwarded-Proto 신뢰
app.set('trust proxy', 1);

// 보안 미들웨어 (helmet / rate-limit / CSP)
applySecurity(app);

// 쿠키 파서 (OAuth state 쿠키 읽기용)
const cookieSecret = process.env.SESSION_SECRET || 'dev-cookie-secret';
app.use(cookieParser(cookieSecret));

// 바디 파서
app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ extended: true, limit: '256kb' }));

// === 세션 ===
// Replit DB에 세션을 저장한다. 프로세스가 재시작되어도 살아남음.
// (MemoryStore는 Replit에서 자주 리셋돼서 OAuth 무한 루프의 주범)
if (!process.env.SESSION_SECRET) {
  console.warn('[WARN] SESSION_SECRET 환경변수가 없습니다. 임시 값을 사용합니다.');
}
const isReplit = !!process.env.REPL_ID || !!process.env.REPLIT_DB_URL;
app.use(session({
  name: 'sk.sid',
  secret: process.env.SESSION_SECRET || 'dev-only-not-secure',
  store: new ReplitSessionStore(),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: isReplit || process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 1000 * 60 * 60 * 24 * 30   // 30일
  }
}));

// 정적 파일
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0,
  index: false
}));

// 헬스 체크
app.get('/healthz', (_req, res) => {
  res.json({ ok: true, ts: Date.now(), env: isReplit ? 'replit' : 'local' });
});

// 라우트 마운트
app.use('/auth', authRoutes);
app.use('/api/mails', mailsRoutes);
app.use('/api/events', eventsRoutes);
app.use('/api/assignments', assignmentsRoutes);
app.use('/api/notifications', notificationsRoutes);

// 루트 → index.html
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// 404 (API)
app.use('/api', (_req, res) => {
  res.status(404).json({ ok: false, error: 'NOT_FOUND' });
});

// 404 (그 외) — SPA처럼 index.html로
app.use((_req, res) => {
  res.status(404).sendFile(path.join(__dirname, 'public', 'index.html'));
});

// 글로벌 에러 핸들러
app.use((err, _req, res, _next) => {
  console.error('[ERROR]', err.code || err.name || 'UnknownError', '-', err.message);
  if (res.headersSent) return;
  res.status(err.status || 500).json({
    ok: false,
    error: process.env.NODE_ENV === 'production' ? 'INTERNAL_ERROR' : (err.message || 'INTERNAL_ERROR')
  });
});

app.listen(PORT, () => {
  console.log('========================================');
  console.log(`스케줄 킬러 서버 시작: http://localhost:${PORT}`);
  console.log(`환경: ${isReplit ? 'Replit' : 'Local'}`);
  console.log(`세션 저장소: ${isReplit ? 'Replit DB (영구)' : '인메모리 (개발)'}`);
  console.log('========================================');
  console.log(`- 헬스 체크: /healthz`);
  console.log(`- 로그인:     /auth/google`);
});
