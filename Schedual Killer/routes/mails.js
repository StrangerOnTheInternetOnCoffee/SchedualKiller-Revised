// 메일 라우트 (Step 4 + Step 5 + Step 7 + Step 8)
const express = require('express');
const crypto = require('crypto');
const { requireAuth } = require('../middleware/auth');
const store = require('../db/store');
const gmail = require('../services/gmail');
const llm = require('../services/llm');

const router = express.Router();

const CACHE_MS = 5 * 60 * 1000;

// GET /api/mails - 최근 메일 목록
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const userId = req.session.userId;
    const settings = await store.getSettings(userId);

    const refs = await gmail.listRecentMessages(userId, 30, 50);
    const mails = [];

    for (const ref of refs) {
      const cacheKey = `user:${userId}:mails:${ref.id}`;
      const cached = await store.get(cacheKey);
      if (cached && Date.now() - cached.cachedAt < CACHE_MS) {
        mails.push(cached.data);
        continue;
      }
      const m = await gmail.getMessage(userId, ref.id);
      m.category = gmail.categorize({ from: m.from });

      // 일정 추출 (사용자 동의 시 LLM 사용)
      const schedule = await llm.extractSchedule(m, !!settings.llmConsent);
      if (schedule) {
        const eventId = crypto.createHash('sha256')
          .update(`${m.id}:${schedule.title}`).digest('hex').slice(0, 16);
        await store.set(`user:${userId}:events:${eventId}`, {
          id: eventId,
          mailId: m.id,
          title: schedule.title,
          datetime: schedule.datetime,
          source: schedule.source,
          createdAt: new Date().toISOString(),
          done: false
        });
        m.extractedEventId = eventId;
      }

      await store.set(cacheKey, { cachedAt: Date.now(), data: m });
      mails.push(m);
    }

    res.json({ ok: true, data: mails });
  } catch (e) {
    if (e.status === 401) return res.status(401).json({ ok: false, error: 'REAUTH_REQUIRED' });
    next(e);
  }
});

// GET /api/mails/:id
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const m = await gmail.getMessage(req.session.userId, req.params.id);
    res.json({ ok: true, data: m });
  } catch (e) { next(e); }
});

// PATCH /api/mails/:id - unread/replyDone/done 상태 토글
router.patch('/:id', requireAuth, async (req, res, next) => {
  try {
    const userId = req.session.userId;
    const key = `user:${userId}:mails:${req.params.id}`;
    const cached = await store.get(key);
    if (!cached) return res.status(404).json({ ok: false, error: 'NOT_FOUND' });
    const { unread, replyDone, done } = req.body || {};
    cached.data = { ...cached.data, ...(unread !== undefined && { unread }), ...(replyDone !== undefined && { replyDone }), ...(done !== undefined && { done }) };
    await store.set(key, cached);
    res.json({ ok: true, data: cached.data });
  } catch (e) { next(e); }
});

// POST /api/mails/:id/reply - 답장 전송
router.post('/:id/reply', requireAuth, async (req, res, next) => {
  try {
    const body = (req.body && req.body.body || '').toString();
    if (!body.trim()) return res.status(400).json({ ok: false, error: 'EMPTY_BODY' });
    const sent = await gmail.sendReply(req.session.userId, req.params.id, body);

    // 캐시 메일 상태 갱신
    const key = `user:${req.session.userId}:mails:${req.params.id}`;
    const cached = await store.get(key);
    if (cached) {
      cached.data.done = true;
      cached.data.replyDone = true;
      await store.set(key, cached);
    }
    res.json({ ok: true, data: { id: sent.id, threadId: sent.threadId } });
  } catch (e) { next(e); }
});

// POST /api/mails/sync - 수동 동기화 (Step 9에서 cron과 공유)
router.post('/sync', requireAuth, async (req, res, next) => {
  try {
    // TODO Step 9: 최근 1시간 + 캐시 스킵
    await store.set(`user:${req.session.userId}:syncStatus`, {
      lastSyncAt: new Date().toISOString()
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
