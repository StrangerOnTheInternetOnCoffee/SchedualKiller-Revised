// 보안 미들웨어 일괄 적용 (Step 11에서 강화)
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

function applySecurity(app) {
  // helmet 기본 + CSP
  // 주의: 새 UI는 인라인 <script>와 onclick 핸들러를 다수 사용하므로
  // 'unsafe-inline'을 허용한다. Step 11에서 nonce 기반으로 강화 예정.
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        "default-src": ["'self'"],
        "img-src": ["'self'", 'data:', 'https:'],
        "script-src": ["'self'", "'unsafe-inline'"],
        "script-src-attr": ["'unsafe-inline'"],
        "style-src": ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        "font-src": ["'self'", 'https://fonts.gstatic.com', 'data:'],
        "connect-src": ["'self'"],
        "frame-ancestors": ["'none'"]
      }
    },
    crossOriginEmbedderPolicy: false
  }));

  // /auth/* : 분당 10회 (단 로그아웃과 me 체크는 제외)
  app.use('/auth', rateLimit({
    windowMs: 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path === '/logout' || req.path === '/me',
    message: { ok: false, error: 'RATE_LIMITED' }
  }));

  // /api/* : 분당 60회 (sync는 더 빡빡하게 라우트 안에서 추가 적용)
  app.use('/api', rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: 'RATE_LIMITED' }
  }));
}

module.exports = { applySecurity };
