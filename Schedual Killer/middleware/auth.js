// 세션 검증 미들웨어
function requireAuth(req, res, next) {
  if (req.session && req.session.userId) {
    return next();
  }
  return res.status(401).json({ ok: false, error: 'UNAUTHENTICATED' });
}

module.exports = { requireAuth };
