// Replit DB 추상화 + 토큰 암호화(AES-256-GCM)
const crypto = require('crypto');

// Replit DB는 환경에서 REPLIT_DB_URL이 있을 때만 사용 가능.
// 로컬 개발/테스트를 위해 메모리 폴백을 둠.
let dbImpl;
try {
  if (process.env.REPLIT_DB_URL) {
    const Database = require('@replit/database');
    dbImpl = new Database();
  } else {
    throw new Error('No REPLIT_DB_URL');
  }
} catch {
  console.warn('[db] Replit DB 없음 - 인메모리 폴백 사용 (개발 전용)');
  const mem = new Map();
  dbImpl = {
    get: async (k) => mem.get(k),
    set: async (k, v) => { mem.set(k, v); return true; },
    delete: async (k) => { mem.delete(k); return true; },
    list: async (prefix = '') => Array.from(mem.keys()).filter(k => k.startsWith(prefix))
  };
}

// === 암호화 (AES-256-GCM) ===
const ENC_ALGO = 'aes-256-gcm';
const IV_LEN = 12;       // GCM 권장
const TAG_LEN = 16;

function loadKey() {
  const hex = process.env.ENCRYPTION_KEY;
  if (!hex) {
    throw new Error(
      'ENCRYPTION_KEY 환경변수가 비어 있음. ' +
      "32바이트 hex 키를 생성: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\""
    );
  }
  const key = Buffer.from(hex, 'hex');
  if (key.length !== 32) {
    throw new Error('ENCRYPTION_KEY는 32바이트(64자 hex)여야 함');
  }
  return key;
}

function encrypt(plaintext) {
  const key = loadKey();
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ENC_ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  // [iv | tag | ciphertext] 를 base64로 묶어 저장
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

function decrypt(payload) {
  const key = loadKey();
  const buf = Buffer.from(payload, 'base64');
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const enc = buf.subarray(IV_LEN + TAG_LEN);
  const decipher = crypto.createDecipheriv(ENC_ALGO, key, iv);
  decipher.setAuthTag(tag);
  const dec = Buffer.concat([decipher.update(enc), decipher.final()]);
  return dec.toString('utf8');
}

// === 기본 KV 헬퍼 ===
async function get(key)        { return dbImpl.get(key); }
async function set(key, value) { return dbImpl.set(key, value); }
async function del(key)        { return dbImpl.delete(key); }
async function list(prefix)    { return dbImpl.list(prefix); }

// === 사용자 프로필 ===
async function getUser(userId) {
  return get(`user:${userId}:profile`);
}
async function setUser(userId, data) {
  return set(`user:${userId}:profile`, data);
}

// === OAuth 토큰 (암호화 저장) ===
async function setTokens(userId, tokens) {
  const payload = encrypt(JSON.stringify(tokens));
  return set(`user:${userId}:tokens`, payload);
}
async function getTokens(userId) {
  const payload = await get(`user:${userId}:tokens`);
  if (!payload) return null;
  try {
    return JSON.parse(decrypt(payload));
  } catch (e) {
    console.error('[db] 토큰 복호화 실패');
    return null;
  }
}

// === 설정 ===
async function getSettings(userId) {
  const s = await get(`user:${userId}:settings`);
  return s || { llmConsent: false, notifications: true, theme: 'light' };
}
async function setSettings(userId, settings) {
  return set(`user:${userId}:settings`, settings);
}

// === 사용자 전체 데이터 삭제 (Step 12) ===
async function deleteUserAll(userId) {
  const keys = await list(`user:${userId}:`);
  for (const k of keys) await del(k);
  return keys.length;
}

// === Replit DB 기반 세션 스토어 ===
// 핵심: Replit이 프로세스를 재시작해도 세션이 살아남게 한다.
// (기본 MemoryStore는 재시작 시 전부 날아가서 OAuth 무한 루프의 주범)
const { Store } = require('express-session');

class ReplitSessionStore extends Store {
  constructor() {
    super();
    this.prefix = 'sess:';
  }
  get(sid, cb) {
    dbImpl.get(this.prefix + sid)
      .then(val => cb(null, val || null))
      .catch(err => cb(err));
  }
  set(sid, sess, cb) {
    dbImpl.set(this.prefix + sid, sess)
      .then(() => cb && cb(null))
      .catch(err => cb && cb(err));
  }
  destroy(sid, cb) {
    dbImpl.delete(this.prefix + sid)
      .then(() => cb && cb(null))
      .catch(err => cb && cb(err));
  }
  touch(sid, sess, cb) {
    // rolling 세션에서 만료 시각 갱신용 (set과 동일하게 처리)
    this.set(sid, sess, cb);
  }
}

module.exports = {
  get, set, del, list,
  encrypt, decrypt,
  getUser, setUser,
  setTokens, getTokens,
  getSettings, setSettings,
  deleteUserAll,
  ReplitSessionStore
};
