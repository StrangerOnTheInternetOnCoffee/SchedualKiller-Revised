// 과제 라우트 - Google Classroom (Step 6 + Step 7)
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const store = require('../db/store');
const classroom = require('../services/classroom');

const router = express.Router();

// GET /api/assignments - 모든 과제 (수업별 그룹)
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const userId = req.session.userId;
    const courses = await classroom.listCourses(userId);
    const grouped = [];

    for (const c of courses) {
      const works = await classroom.listCourseWork(userId, c.id);
      // 진행 상태 저장본과 머지
      const merged = [];
      for (const w of works) {
        const key = `user:${userId}:assignments:${w.id}`;
        const saved = (await store.get(key)) || {};
        const item = { ...w, courseName: c.name, ...saved };
        merged.push(item);

        // 캐시 + 캘린더 동기화
        await store.set(key, { id: w.id, courseId: w.courseId, done: !!saved.done, link: saved.link || w.alternateLink });
        if (w.dueDatetime) {
          const eventId = `cw_${w.id}`;
          const evKey = `user:${userId}:events:${eventId}`;
          const exists = await store.get(evKey);
          if (!exists) {
            await store.set(evKey, {
              id: eventId,
              title: `[${c.name}] ${w.title}`,
              datetime: w.dueDatetime,
              source: 'classroom',
              sourceId: w.id,
              done: false,
              createdAt: new Date().toISOString()
            });
          }
        }
      }
      grouped.push({ courseId: c.id, courseName: c.name, items: merged });
    }
    res.json({ ok: true, data: grouped });
  } catch (e) {
    if (e.status === 401) return res.status(401).json({ ok: false, error: 'REAUTH_REQUIRED' });
    next(e);
  }
});

// PATCH /api/assignments/:id - 완료 토글 / 링크 수정
router.patch('/:id', requireAuth, async (req, res, next) => {
  try {
    const key = `user:${req.session.userId}:assignments:${req.params.id}`;
    const cur = (await store.get(key)) || { id: req.params.id };
    const { done, link } = req.body || {};
    if (done !== undefined) cur.done = !!done;
    if (link !== undefined) cur.link = String(link).slice(0, 500);
    await store.set(key, cur);
    res.json({ ok: true, data: cur });
  } catch (e) { next(e); }
});

module.exports = router;
