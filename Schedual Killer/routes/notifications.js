// 알림 라우트 (Step 7 + Step 10 푸시)
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const store = require('../db/store');

const router = express.Router();

// GET /api/notifications
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const userId = req.session.userId;
    const keys = await store.list(`user:${userId}:notifications:`);
    const list = [];
    for (const k of keys) {
      const n = await store.get(k);
      if (n) list.push(n);
    }
    list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({ ok: true, data: list });
  } catch (e) { next(e); }
});

// PATCH /api/notifications/:id - 완료/읽음 처리
router.patch('/:id', requireAuth, async (req, res, next) => {
  try {
    const key = `user:${req.session.userId}:notifications:${req.params.id}`;
    const cur = await store.get(key);
    if (!cur) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
    if (req.body.done !== undefined) cur.done = !!req.body.done;
    if (req.body.read !== undefined) cur.read = !!req.body.read;
    await store.set(key, cur);
    res.json({ ok: true, data: cur });
  } catch (e) { next(e); }
});

// === 푸시 구독 (Step 10) ===
// POST /api/notifications/push/subscribe
router.post('/push/subscribe', requireAuth, async (req, res, next) => {
  try {
    const { subscription } = req.body || {};
    if (!subscription) return res.status(400).json({ ok: false, error: 'MISSING_SUBSCRIPTION' });
    await store.set(`user:${req.session.userId}:pushSubs`, subscription);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.delete('/push/unsubscribe', requireAuth, async (req, res, next) => {
  try {
    await store.del(`user:${req.session.userId}:pushSubs`);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
