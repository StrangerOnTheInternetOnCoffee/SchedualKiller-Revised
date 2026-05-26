// 일정(이벤트) 라우트 (Step 5 + Step 7)
const express = require('express');
const crypto = require('crypto');
const { requireAuth } = require('../middleware/auth');
const store = require('../db/store');

const router = express.Router();

// GET /api/events - 사용자 모든 일정
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const userId = req.session.userId;
    const keys = await store.list(`user:${userId}:events:`);
    const events = [];
    for (const k of keys) {
      const e = await store.get(k);
      if (e) events.push(e);
    }
    events.sort((a, b) => new Date(a.datetime) - new Date(b.datetime));
    res.json({ ok: true, data: events });
  } catch (e) { next(e); }
});

// POST /api/events - 직접 추가
router.post('/', requireAuth, async (req, res, next) => {
  try {
    const { title, datetime, note } = req.body || {};
    if (!title || !datetime) {
      return res.status(400).json({ ok: false, error: 'MISSING_FIELDS' });
    }
    const id = crypto.randomBytes(8).toString('hex');
    const ev = {
      id, title: String(title).slice(0, 200),
      datetime, note: note ? String(note).slice(0, 1000) : '',
      source: 'manual',
      done: false,
      createdAt: new Date().toISOString()
    };
    await store.set(`user:${req.session.userId}:events:${id}`, ev);
    res.json({ ok: true, data: ev });
  } catch (e) { next(e); }
});

// PATCH /api/events/:id
router.patch('/:id', requireAuth, async (req, res, next) => {
  try {
    const key = `user:${req.session.userId}:events:${req.params.id}`;
    const cur = await store.get(key);
    if (!cur) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
    const next_ = { ...cur };
    for (const f of ['title', 'datetime', 'note', 'done']) {
      if (req.body[f] !== undefined) next_[f] = req.body[f];
    }
    await store.set(key, next_);
    res.json({ ok: true, data: next_ });
  } catch (e) { next(e); }
});

// DELETE /api/events/:id
router.delete('/:id', requireAuth, async (req, res, next) => {
  try {
    await store.del(`user:${req.session.userId}:events:${req.params.id}`);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
