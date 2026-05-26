// Google Classroom API 래퍼 (Step 6)
const { google } = require('googleapis');
const { OAuth2Client } = require('google-auth-library');
const store = require('../db/store');

async function getClassroomClient(userId) {
  const tokens = await store.getTokens(userId);
  if (!tokens) throw Object.assign(new Error('NO_TOKENS'), { status: 401 });

  const oauth2 = new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
  oauth2.setCredentials(tokens);
  oauth2.on('tokens', async (newTokens) => {
    await store.setTokens(userId, { ...tokens, ...newTokens });
  });
  return google.classroom({ version: 'v1', auth: oauth2 });
}

async function listCourses(userId) {
  const classroom = await getClassroomClient(userId);
  const res = await classroom.courses.list({
    courseStates: ['ACTIVE'],
    pageSize: 50
  });
  return res.data.courses || [];
}

async function listCourseWork(userId, courseId) {
  const classroom = await getClassroomClient(userId);
  const res = await classroom.courses.courseWork.list({
    courseId,
    pageSize: 50
  });
  const items = res.data.courseWork || [];
  return items.map(w => ({
    id: w.id,
    courseId: w.courseId,
    title: w.title,
    description: w.description || '',
    dueDate: w.dueDate || null,         // { year, month, day }
    dueTime: w.dueTime || null,
    alternateLink: w.alternateLink,
    state: w.state,
    creationTime: w.creationTime,
    updateTime: w.updateTime,
    dueDatetime: toISODateTime(w.dueDate, w.dueTime)
  }));
}

// Classroom dueDate(연월일) + dueTime(시분초) → ISO 8601
function toISODateTime(d, t) {
  if (!d) return null;
  const yyyy = String(d.year).padStart(4, '0');
  const mm = String(d.month).padStart(2, '0');
  const dd = String(d.day).padStart(2, '0');
  const hh = String((t && t.hours) ?? 23).padStart(2, '0');
  const mi = String((t && t.minutes) ?? 59).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}:00+09:00`;
}

module.exports = {
  getClassroomClient,
  listCourses,
  listCourseWork
};
