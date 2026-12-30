/**
 * 백엔드 통신 계층:
 * 1) FirebaseRealtimeClient — Firebase Realtime Database REST + 0.2초 SSE 실시간 푸시 + 항목별 원자적 쓰기
 * 2) AppsScriptClient — Google Apps Script 웹 앱과 CORS-safe 통신 (POST text/plain, 3회 자동 재시도)
 * 3) LocalDemoClient — 백엔드 미연결 시 로컬 체험 모드 (localStorage 기반, 동일한 API 계약)
 */

import {
  APP_NAME,
  createInitialData,
  getSlotMeta,
  DEFAULT_USER_NAME,
  DEFAULT_TRIP_DAYS,
  clampTripDays,
  parseMetaNoticeAndDays,
  parseScheduleMemoAndDay,
  normalizeTime,
  normalizeDate
} from './constants.js?v=18';
import { STORAGE_KEYS, extractFirstUrl, normalizeTripId } from './share.js?v=18';

export const PRESENCE_TTL_MS = 45000;
export const PRESENCE_CLIENT_ID_KEY = 'jtravel_client_id';
export const FIREBASE_AUTH_SIGNUP_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:signUp';
export const FIREBASE_AUTH_REFRESH_URL = 'https://securetoken.googleapis.com/v1/token';
const FIREBASE_TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function generateClientId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function cloneJsonSafe(val) {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(cloneJsonSafe);
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    out[k] = cloneJsonSafe(v);
  }
  return out;
}

/**
 * Firebase RTDB 키 안전 인코딩 (., #, $, [, ], / 금지 문자 제거)
 */
export function encodeFirebaseVoteKey(userName) {
  const clean = String(userName || DEFAULT_USER_NAME).trim() || DEFAULT_USER_NAME;
  return encodeURIComponent(clean).replace(/\./g, '%2E');
}

function decodeFirebaseVoteKey(key) {
  try {
    return decodeURIComponent(String(key || '').replace(/%2E/gi, '.'));
  } catch {
    return String(key || '');
  }
}

export function normalizeFirebaseVotes(rawVotes) {
  const seen = new Set();
  const list = [];
  const pushUnique = (name) => {
    const clean = String(name || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    list.push(clean);
  };

  if (Array.isArray(rawVotes)) {
    for (const v of rawVotes) pushUnique(v);
  } else if (rawVotes && typeof rawVotes === 'object') {
    for (const [k, v] of Object.entries(rawVotes)) {
      if (v === null || v === undefined || v === false) continue;
      if (v === true) pushUnique(decodeFirebaseVoteKey(k));
      else pushUnique(v);
    }
  }
  return list;
}

function normalizeFirebaseTags(rawTags) {
  if (Array.isArray(rawTags)) {
    return rawTags.map((t) => String(t || '').trim()).filter(Boolean);
  }
  if (rawTags && typeof rawTags === 'object') {
    return Object.values(rawTags).map((t) => String(t || '').trim()).filter(Boolean);
  }
  return [];
}

function normalizeFirebaseScheduleItem(raw, fallbackId = '') {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = parseScheduleMemoAndDay(raw.memo, raw.day);
  return {
    id: String(raw.id || fallbackId || '').trim(),
    day: clampTripDays(parsed.day, 1),
    time: normalizeTime(raw.time) || '10:00',
    category: raw.category || 'tour',
    status: raw.status === 'candidate' ? 'candidate' : 'confirmed',
    title: String(raw.title || '').trim(),
    place: String(raw.place || '').trim(),
    mapUrl: extractFirstUrl(raw.mapUrl || ''),
    memo: parsed.memo,
    version: Number(raw.version) || 1,
    updatedAt: raw.updatedAt || '',
    updatedBy: raw.updatedBy || ''
  };
}

function normalizeFirebaseRestaurantItem(raw, fallbackId = '') {
  if (!raw || typeof raw !== 'object') return null;
  return {
    id: String(raw.id || fallbackId || '').trim(),
    slot: raw.slot || 'place_food',
    name: String(raw.name || '').trim(),
    menu: String(raw.menu || '').trim(),
    price: String(raw.price || '').trim(),
    tags: normalizeFirebaseTags(raw.tags),
    mapUrl: extractFirstUrl(raw.mapUrl || ''),
    memo: String(raw.memo || '').trim(),
    votes: normalizeFirebaseVotes(raw.votes),
    version: Number(raw.version) || 1,
    updatedAt: raw.updatedAt || '',
    updatedBy: raw.updatedBy || ''
  };
}

function normalizeFirebaseChecklistItem(raw, fallbackId = '') {
  if (!raw || typeof raw !== 'object') return null;
  return {
    id: String(raw.id || fallbackId || '').trim(),
    category: raw.category || 'memo',
    text: String(raw.text || '').trim(),
    checked: Boolean(raw.checked),
    checkedBy: String(raw.checkedBy || '').trim(),
    version: Number(raw.version) || 1,
    updatedAt: raw.updatedAt || '',
    updatedBy: raw.updatedBy || ''
  };
}

export function extractActivePresenceUsers(rawPresence, now = Date.now()) {
  if (!rawPresence || typeof rawPresence !== 'object') return [];
  const seen = new Set();
  const users = [];
  for (const entry of Object.values(rawPresence)) {
    if (!entry || typeof entry !== 'object') continue;
    const lastSeen = Number(entry.lastSeen);
    if (!Number.isFinite(lastSeen)) continue;
    if (now - lastSeen > PRESENCE_TTL_MS) continue;
    const name = String(entry.name || '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    users.push(name);
  }
  return users;
}

/**
 * Firebase RTDB /trips/<tripId> 원시 스냅샷을 앱 표준 응답 객체로 정규화
 */
export function normalizeFirebaseTripSnapshot(raw, { now = Date.now(), pin = '' } = {}) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const rawMeta = obj.meta && typeof obj.meta === 'object' ? obj.meta : {};
  const serverPin = String(rawMeta.pin || '').trim();
  const pinProtected = Boolean(serverPin);

  if (pinProtected && String(pin || '').trim() !== serverPin) {
    return {
      ok: false,
      error: 'PIN_REQUIRED',
      pinRequired: true,
      pinProtected: true,
      message: '가족 비밀번호(PIN)를 입력해 주세요.'
    };
  }

  const parsedMeta = parseMetaNoticeAndDays(rawMeta.notice, rawMeta.days);
  const meta = {
    title: String(rawMeta.title || '').trim() || APP_NAME,
    startDate: normalizeDate(rawMeta.startDate),
    days: parsedMeta.days,
    notice: parsedMeta.notice,
    adminPin: String(rawMeta.adminPin || '').trim(),
    updatedAt: rawMeta.updatedAt || '',
    updatedBy: rawMeta.updatedBy || ''
  };

  const toList = (collection, normalizer) => {
    if (!collection || typeof collection !== 'object') return [];
    const entries = Array.isArray(collection)
      ? collection.map((v, i) => [String(i), v])
      : Object.entries(collection);
    const out = [];
    for (const [key, val] of entries) {
      const normalized = normalizer(val, key);
      if (normalized && normalized.id) out.push(normalized);
    }
    return out;
  };

  return {
    ok: true,
    unchanged: false,
    rev: now,
    pinProtected,
    activeUsers: extractActivePresenceUsers(obj.presence, now),
    data: {
      meta,
      schedule: toList(obj.schedule, normalizeFirebaseScheduleItem),
      restaurants: toList(obj.restaurants, normalizeFirebaseRestaurantItem),
      checklist: toList(obj.checklist, normalizeFirebaseChecklistItem)
    }
  };
}

function setAtSegments(root, segments, value) {
  if (segments.length === 0) {
    return value && typeof value === 'object' ? cloneJsonSafe(value) : {};
  }
  const nextRoot = root && typeof root === 'object' && !Array.isArray(root) ? { ...root } : {};
  let cursor = nextRoot;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i];
    const existing = cursor[seg];
    cursor[seg] = existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...existing }
      : {};
    cursor = cursor[seg];
  }
  const leaf = segments[segments.length - 1];
  if (value === null || value === undefined) {
    delete cursor[leaf];
  } else {
    cursor[leaf] = cloneJsonSafe(value);
  }
  return nextRoot;
}

/**
 * Firebase SSE `put` / `patch` 이벤트를 로컬 미러 스냅샷에 불변 병합
 */
export function applyFirebaseSseEvent(snapshot, eventType, payload) {
  const base = snapshot && typeof snapshot === 'object' ? snapshot : {};
  if (!payload || typeof payload !== 'object') return base;
  const pathStr = String(payload.path || '/');
  const segments = pathStr.split('/').filter(Boolean);

  if (eventType === 'put') {
    return setAtSegments(base, segments, payload.data);
  }

  if (eventType === 'patch') {
    if (!payload.data || typeof payload.data !== 'object') return base;
    let next = base;
    for (const [relKey, val] of Object.entries(payload.data)) {
      const relSegments = String(relKey).split('/').filter(Boolean);
      next = setAtSegments(next, [...segments, ...relSegments], val);
    }
    return next;
  }

  return base;
}

function getOrCreateTabClientId(sessionStorageImpl) {
  const store = sessionStorageImpl !== undefined
    ? sessionStorageImpl
    : (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
  try {
    if (store) {
      const existing = store.getItem(PRESENCE_CLIENT_ID_KEY);
      if (existing) return existing;
      const created = generateClientId('tab');
      store.setItem(PRESENCE_CLIENT_ID_KEY, created);
      return created;
    }
  } catch {
    // ignore storage access errors in private browsing
  }
  return generateClientId('tab');
}

/**
 * Firebase Realtime Database REST + SSE 클라이언트
 * - 경로 구조: /trips/<tripId> (기본 여행 = 'default')
 * - 항목별 원자적 PUT/PATCH/DELETE + 사용자별 투표 키(/votes/<encodedUser>)로 4명 동시 편집 무충돌
 * - EventSource SSE로 0.2초 실시간 동기화
 */
export class FirebaseRealtimeClient {
  constructor({
    apiUrl,
    tripId = '',
    firebaseApiKey = '',
    fetchImpl,
    eventSourceImpl,
    storageImpl,
    sessionStorageImpl,
    nowImpl,
    maxRetries = 3,
    baseDelayMs = 350
  } = {}) {
    this.apiUrl = String(apiUrl || '').trim().replace(/\/+$/, '');
    this.tripId = normalizeTripId(tripId);
    this.firebaseApiKey = String(firebaseApiKey || '').trim();
    this.fetchImpl = fetchImpl || ((...args) => globalThis.fetch(...args));
    this.eventSourceImpl = eventSourceImpl;
    this.storage = storageImpl !== undefined
      ? storageImpl
      : (typeof localStorage !== 'undefined' ? localStorage : null);
    this.nowImpl = typeof nowImpl === 'function' ? nowImpl : () => Date.now();
    this.clientId = getOrCreateTabClientId(sessionStorageImpl);
    this.maxRetries = maxRetries;
    this.baseDelayMs = baseDelayMs;
    this._mirror = {};
    this._hasMirror = false;
    this._authState = null;
    this._authPromise = null;
    this._forceAuthPromise = null;
  }

  setApiUrl(url, firebaseApiKey) {
    this.apiUrl = String(url || '').trim().replace(/\/+$/, '');
    if (firebaseApiKey !== undefined) {
      this.firebaseApiKey = String(firebaseApiKey || '').trim();
      this._authState = null;
    }
    this._mirror = {};
    this._hasMirror = false;
  }

  setTripId(tripId) {
    this.tripId = normalizeTripId(tripId);
    this._mirror = {};
    this._hasMirror = false;
  }

  getTripPath() {
    const key = this.tripId || 'default';
    return `${this.apiUrl}/trips/${encodeURIComponent(key)}`;
  }

  _buildDbUrl(pathSuffix = '', idToken = '') {
    const base = `${this.getTripPath()}${pathSuffix}.json`;
    return idToken ? `${base}?auth=${encodeURIComponent(idToken)}` : base;
  }

  _loadCachedAuth() {
    if (!this.firebaseApiKey || !this.storage) return null;
    try {
      const raw = this.storage.getItem(STORAGE_KEYS.FIREBASE_AUTH);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        parsed.apiKey === this.firebaseApiKey &&
        typeof parsed.idToken === 'string' && parsed.idToken &&
        typeof parsed.refreshToken === 'string' && parsed.refreshToken &&
        typeof parsed.uid === 'string' && parsed.uid &&
        Number.isFinite(Number(parsed.expiresAt))
      ) {
        return {
          apiKey: parsed.apiKey,
          idToken: parsed.idToken,
          refreshToken: parsed.refreshToken,
          uid: parsed.uid,
          expiresAt: Number(parsed.expiresAt)
        };
      }
    } catch {
      // ignore corrupted/restricted storage
    }
    return null;
  }

  _saveCachedAuth(authState) {
    this._authState = authState;
    if (!this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEYS.FIREBASE_AUTH, JSON.stringify(authState));
    } catch {
      // ignore quota/private mode errors
    }
  }

  _clearCachedAuth() {
    this._authState = null;
    if (!this.storage) return;
    try {
      this.storage.removeItem(STORAGE_KEYS.FIREBASE_AUTH);
    } catch {
      // ignore
    }
  }

  getAuthUid() {
    if (!this.firebaseApiKey) return '';
    if (!this._authState) {
      this._authState = this._loadCachedAuth();
    }
    return this._authState?.uid || '';
  }

  _getPresenceKey() {
    if (this.firebaseApiKey) {
      const uid = this.getAuthUid();
      if (uid) return uid;
    }
    return this.clientId;
  }

  async _readResponseJsonSafe(response) {
    if (typeof response.text === 'function') {
      const text = await response.text();
      if (!text || !text.trim()) return null;
      return JSON.parse(text);
    }
    if (typeof response.json === 'function') {
      return response.json();
    }
    return null;
  }

  async _signInOrRefreshAnonymous() {
    const apiKey = this.firebaseApiKey;
    const keyParam = encodeURIComponent(apiKey);
    const existingRefreshToken = this._authState?.refreshToken || '';

    // 1) 기존 익명 refreshToken이 있으면 동일 UID로 ID 토큰만 조용히 갱신
    if (existingRefreshToken) {
      const refreshRes = await this.fetchImpl(`${FIREBASE_AUTH_REFRESH_URL}?key=${keyParam}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(existingRefreshToken)}`
      });
      if (refreshRes.ok) {
        const data = await this._readResponseJsonSafe(refreshRes);
        if (data && data.id_token) {
          const expiresInSec = Number(data.expires_in) || 3600;
          const nextState = {
            apiKey,
            idToken: String(data.id_token),
            refreshToken: String(data.refresh_token || existingRefreshToken),
            uid: String(data.user_id || this._authState?.uid || ''),
            expiresAt: this.nowImpl() + expiresInSec * 1000
          };
          this._saveCachedAuth(nextState);
          return nextState.idToken;
        }
      } else if (refreshRes.status >= 400 && refreshRes.status < 500) {
        // 만료/삭제된 익명 계정이면 새 익명 계정으로 자동 재발급
        this._clearCachedAuth();
      } else {
        const err = new Error(`Firebase 인증 토큰 갱신 실패 (HTTP ${refreshRes.status})`);
        err.status = refreshRes.status;
        throw err;
      }
    }

    // 2) 최초 접속 또는 리프레시 토큰 만료 시 무로그인 백그라운드 익명 계정 자동 발급
    const signUpRes = await this.fetchImpl(`${FIREBASE_AUTH_SIGNUP_URL}?key=${keyParam}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ returnSecureToken: true })
    });
    if (!signUpRes.ok) {
      const err = new Error(`Firebase 익명 인증 실패 (HTTP ${signUpRes.status})`);
      err.status = signUpRes.status;
      throw err;
    }
    const data = await this._readResponseJsonSafe(signUpRes);
    if (!data || !data.idToken || !data.localId) {
      throw new Error('Firebase 익명 인증 응답이 올바르지 않습니다.');
    }
    const expiresInSec = Number(data.expiresIn) || 3600;
    const nextState = {
      apiKey,
      idToken: String(data.idToken),
      refreshToken: String(data.refreshToken || ''),
      uid: String(data.localId),
      expiresAt: this.nowImpl() + expiresInSec * 1000
    };
    this._saveCachedAuth(nextState);
    return nextState.idToken;
  }

  /**
   * 백그라운드 익명 인증 ID 토큰 확보 (동시 호출 중복 제거 + 5분 전 선제 자동 갱신)
   */
  async ensureAuthToken({ forceRefresh = false } = {}) {
    if (!this.firebaseApiKey) return '';

    if (!this._authState) {
      this._authState = this._loadCachedAuth();
    }

    const now = this.nowImpl();
    if (
      !forceRefresh &&
      this._authState?.idToken &&
      now < this._authState.expiresAt - FIREBASE_TOKEN_REFRESH_BUFFER_MS
    ) {
      return this._authState.idToken;
    }

    if (forceRefresh) {
      if (this._forceAuthPromise) return this._forceAuthPromise;
      const run = this._signInOrRefreshAnonymous().finally(() => {
        if (this._forceAuthPromise === run) this._forceAuthPromise = null;
        if (this._authPromise === run) this._authPromise = null;
      });
      this._forceAuthPromise = run;
      this._authPromise = run;
      return run;
    }

    if (this._authPromise) return this._authPromise;
    const run = this._signInOrRefreshAnonymous().finally(() => {
      if (this._authPromise === run) this._authPromise = null;
    });
    this._authPromise = run;
    return run;
  }

  getLatestMirrorResponse({ pin = '', now = Date.now() } = {}) {
    if (!this._hasMirror) return null;
    return normalizeFirebaseTripSnapshot(this._mirror, { pin, now });
  }

  async _requestWithRetry(fn, retries = this.maxRetries) {
    let lastError = null;
    for (let attempt = 1; attempt <= retries; attempt += 1) {
      try {
        return await fn();
      } catch (err) {
        lastError = err;
        // 4xx 클라이언트 오류는 재시도 불필요
        if (err && err.status >= 400 && err.status < 500) {
          throw err;
        }
        if (attempt < retries) {
          await sleep(this.baseDelayMs * Math.pow(2, attempt - 1));
        }
      }
    }
    throw lastError || new Error('Firebase 네트워크 요청에 실패했습니다.');
  }

  async _requestJson(pathSuffix = '', { method = 'GET', body, keepalive = false, retries } = {}) {
    const exec = async () => {
      let idToken = await this.ensureAuthToken();
      let authRetried = false;

      while (true) {
        const url = this._buildDbUrl(pathSuffix, idToken);
        const options = { method };
        if (body !== undefined) {
          options.headers = { 'Content-Type': 'application/json' };
          options.body = JSON.stringify(body);
        }
        if (keepalive) {
          options.keepalive = true;
        }
        const response = await this.fetchImpl(url, options);
        if (response.status === 401 && this.firebaseApiKey && !authRetried) {
          authRetried = true;
          idToken = await this.ensureAuthToken({ forceRefresh: true });
          continue;
        }
        if (!response.ok) {
          const err = new Error(`Firebase HTTP ${response.status}`);
          err.status = response.status;
          throw err;
        }
        return this._readResponseJsonSafe(response);
      }
    };

    if (keepalive || retries === 1) {
      return exec();
    }
    return this._requestWithRetry(exec, retries || this.maxRetries);
  }

  async getAll({ pin = '' } = {}) {
    const raw = await this._requestJson('');
    this._mirror = raw && typeof raw === 'object' ? cloneJsonSafe(raw) : {};
    this._hasMirror = true;
    return normalizeFirebaseTripSnapshot(this._mirror, { pin });
  }

  async saveMeta({ meta = {}, pinChanged = false, adminPinChanged = false, user } = {}) {
    const now = new Date().toISOString();
    const me = String(user || DEFAULT_USER_NAME).trim() || DEFAULT_USER_NAME;
    const patch = {
      updatedAt: now,
      updatedBy: me
    };

    let hasContentFields = false;
    if (meta.title !== undefined) {
      patch.title = String(meta.title || '').trim() || APP_NAME;
      hasContentFields = true;
    }
    if (meta.startDate !== undefined) {
      patch.startDate = normalizeDate(meta.startDate);
      hasContentFields = true;
    }
    if (meta.notice !== undefined || meta.days !== undefined) {
      const parsed = parseMetaNoticeAndDays(meta.notice, meta.days);
      if (meta.notice !== undefined) {
        patch.notice = parsed.notice;
        hasContentFields = true;
      }
      if (meta.days !== undefined) {
        patch.days = clampTripDays(parsed.days);
        hasContentFields = true;
      }
    }
    if (pinChanged === true) {
      patch.pin = String(meta.pin || '').trim();
    }
    if (adminPinChanged === true || meta.adminPin !== undefined) {
      patch.adminPin = String(meta.adminPin || '').trim();
    }

    await this._requestJson('/meta', { method: 'PATCH', body: patch });
    this._mirror = applyFirebaseSseEvent(this._mirror, 'patch', { path: '/meta', data: patch });

    const res = { ok: true, rev: Date.now() };
    if (hasContentFields || adminPinChanged === true || meta.adminPin !== undefined) {
      const merged = this._mirror.meta || patch;
      const parsedMerged = parseMetaNoticeAndDays(merged.notice, merged.days);
      res.meta = {
        title: String(merged.title || '').trim() || APP_NAME,
        startDate: normalizeDate(merged.startDate),
        days: parsedMerged.days,
        notice: parsedMerged.notice,
        adminPin: String(merged.adminPin || '').trim(),
        updatedAt: merged.updatedAt || now,
        updatedBy: merged.updatedBy || me
      };
    }
    if (pinChanged === true) {
      res.pinProtected = Boolean(patch.pin);
    }
    if (adminPinChanged === true || meta.adminPin !== undefined) {
      res.adminPin = patch.adminPin;
    }
    return res;
  }

  async upsertSchedule({ item = {}, expectedVersion, force = false, user } = {}) {
    const id = String(item.id || '').trim() || generateClientId('sch');
    const encodedId = encodeURIComponent(id);
    const now = new Date().toISOString();
    const me = String(user || DEFAULT_USER_NAME).trim() || DEFAULT_USER_NAME;

    let serverItem = null;
    if (expectedVersion !== undefined || force) {
      serverItem = await this._requestJson(`/schedule/${encodedId}`);
      if (!force && expectedVersion !== undefined && serverItem && Number(serverItem.version || 1) !== Number(expectedVersion)) {
        return {
          ok: false,
          conflict: true,
          entity: 'schedule',
          latestItem: normalizeFirebaseScheduleItem(serverItem, id)
        };
      }
    }

    const nextVersion = serverItem
      ? (Number(serverItem.version) || 1) + 1
      : (expectedVersion !== undefined ? Number(expectedVersion) + 1 : 1);

    const parsed = parseScheduleMemoAndDay(item.memo, item.day);
    const record = {
      id,
      day: clampTripDays(parsed.day, 1),
      time: normalizeTime(item.time) || '10:00',
      category: item.category || 'tour',
      status: item.status === 'candidate' ? 'candidate' : 'confirmed',
      title: String(item.title || '').trim(),
      place: String(item.place || '').trim(),
      mapUrl: extractFirstUrl(item.mapUrl || ''),
      memo: parsed.memo,
      version: nextVersion,
      updatedAt: now,
      updatedBy: me
    };

    await this._requestJson(`/schedule/${encodedId}`, { method: 'PUT', body: record });
    this._mirror = applyFirebaseSseEvent(this._mirror, 'put', { path: `/schedule/${id}`, data: record });
    return { ok: true, item: record, rev: Date.now() };
  }

  async deleteSchedule({ id } = {}) {
    const encodedId = encodeURIComponent(id);
    await this._requestJson(`/schedule/${encodedId}`, { method: 'DELETE' });
    this._mirror = applyFirebaseSseEvent(this._mirror, 'put', { path: `/schedule/${id}`, data: null });
    return { ok: true, deletedId: id, rev: Date.now() };
  }

  async upsertRestaurant({ item = {}, expectedVersion, force = false, user } = {}) {
    const id = String(item.id || '').trim() || generateClientId('rest');
    const encodedId = encodeURIComponent(id);
    const now = new Date().toISOString();
    const me = String(user || DEFAULT_USER_NAME).trim() || DEFAULT_USER_NAME;
    const isEdit = Boolean(expectedVersion !== undefined || force);

    let serverItem = null;
    if (isEdit) {
      serverItem = await this._requestJson(`/restaurants/${encodedId}`);
      if (!force && expectedVersion !== undefined && serverItem && Number(serverItem.version || 1) !== Number(expectedVersion)) {
        return {
          ok: false,
          conflict: true,
          entity: 'restaurant',
          latestItem: normalizeFirebaseRestaurantItem(serverItem, id)
        };
      }
    }

    const nextVersion = serverItem
      ? (Number(serverItem.version) || 1) + 1
      : (expectedVersion !== undefined ? Number(expectedVersion) + 1 : 1);

    const baseFields = {
      id,
      slot: item.slot || serverItem?.slot || 'place_food',
      name: String(item.name !== undefined ? item.name : (serverItem?.name || '')).trim(),
      menu: String(item.menu !== undefined ? item.menu : (serverItem?.menu || '')).trim(),
      price: String(item.price !== undefined ? item.price : (serverItem?.price || '')).trim(),
      tags: Array.isArray(item.tags) ? item.tags : normalizeFirebaseTags(serverItem?.tags),
      mapUrl: extractFirstUrl(item.mapUrl !== undefined ? item.mapUrl : (serverItem?.mapUrl || '')),
      memo: String(item.memo !== undefined ? item.memo : (serverItem?.memo || '')).trim(),
      version: nextVersion,
      updatedAt: now,
      updatedBy: me
    };

    if (isEdit) {
      // PATCH로 votes 하위 트리를 절대 건드리지 않아 동시 투표 손실 원천 차단
      await this._requestJson(`/restaurants/${encodedId}`, { method: 'PATCH', body: baseFields });
      this._mirror = applyFirebaseSseEvent(this._mirror, 'patch', { path: `/restaurants/${id}`, data: baseFields });
      const mergedVotes = serverItem?.votes !== undefined ? serverItem.votes : this._mirror?.restaurants?.[id]?.votes;
      return {
        ok: true,
        item: normalizeFirebaseRestaurantItem({ ...baseFields, votes: mergedVotes }, id),
        rev: Date.now()
      };
    }

    const record = { ...baseFields };
    if (item.autoVote) {
      const voteKey = encodeFirebaseVoteKey(me);
      record.votes = { [voteKey]: me };
    }

    await this._requestJson(`/restaurants/${encodedId}`, { method: 'PUT', body: record });
    this._mirror = applyFirebaseSseEvent(this._mirror, 'put', { path: `/restaurants/${id}`, data: record });
    return {
      ok: true,
      item: normalizeFirebaseRestaurantItem(record, id),
      rev: Date.now()
    };
  }

  async toggleVote({ id, user } = {}) {
    const me = String(user || DEFAULT_USER_NAME).trim() || DEFAULT_USER_NAME;
    const voteKey = encodeFirebaseVoteKey(me);
    const encodedId = encodeURIComponent(id);
    const encodedVoteKey = encodeURIComponent(voteKey);
    const votePath = `/restaurants/${encodedId}/votes/${encodedVoteKey}`;

    const existing = await this._requestJson(votePath);
    let voted;
    if (existing !== null && existing !== undefined) {
      await this._requestJson(votePath, { method: 'DELETE' });
      voted = false;
      this._mirror = applyFirebaseSseEvent(this._mirror, 'put', {
        path: `/restaurants/${id}/votes/${voteKey}`,
        data: null
      });
    } else {
      await this._requestJson(votePath, { method: 'PUT', body: me });
      voted = true;
      this._mirror = applyFirebaseSseEvent(this._mirror, 'put', {
        path: `/restaurants/${id}/votes/${voteKey}`,
        data: me
      });
    }

    return { ok: true, voted, voteKey, rev: Date.now() };
  }

  async deleteRestaurant({ id } = {}) {
    const encodedId = encodeURIComponent(id);
    await this._requestJson(`/restaurants/${encodedId}`, { method: 'DELETE' });
    this._mirror = applyFirebaseSseEvent(this._mirror, 'put', { path: `/restaurants/${id}`, data: null });
    return { ok: true, deletedId: id, rev: Date.now() };
  }

  async upsertChecklist({ item = {}, expectedVersion, force = false, user } = {}) {
    const id = String(item.id || '').trim() || generateClientId('chk');
    const encodedId = encodeURIComponent(id);
    const now = new Date().toISOString();
    const me = String(user || DEFAULT_USER_NAME).trim() || DEFAULT_USER_NAME;

    let serverItem = null;
    if (expectedVersion !== undefined || force) {
      serverItem = await this._requestJson(`/checklist/${encodedId}`);
      if (!force && expectedVersion !== undefined && serverItem && Number(serverItem.version || 1) !== Number(expectedVersion)) {
        return {
          ok: false,
          conflict: true,
          entity: 'checklist',
          latestItem: normalizeFirebaseChecklistItem(serverItem, id)
        };
      }
    }

    const nextVersion = serverItem
      ? (Number(serverItem.version) || 1) + 1
      : (expectedVersion !== undefined ? Number(expectedVersion) + 1 : 1);

    const prevChecked = Boolean(serverItem?.checked);
    const nextChecked = item.checked !== undefined ? Boolean(item.checked) : prevChecked;
    const checkedBy = item.checked !== undefined
      ? (nextChecked ? me : '')
      : String(serverItem?.checkedBy || '');

    const record = {
      id,
      category: item.category || serverItem?.category || 'memo',
      text: String(item.text !== undefined ? item.text : (serverItem?.text || '')).trim(),
      checked: nextChecked,
      checkedBy,
      version: nextVersion,
      updatedAt: now,
      updatedBy: me
    };

    await this._requestJson(`/checklist/${encodedId}`, { method: 'PUT', body: record });
    this._mirror = applyFirebaseSseEvent(this._mirror, 'put', { path: `/checklist/${id}`, data: record });
    return { ok: true, item: record, rev: Date.now() };
  }

  async toggleChecklist({ id, checked, user } = {}) {
    const encodedId = encodeURIComponent(id);
    const me = String(user || DEFAULT_USER_NAME).trim() || DEFAULT_USER_NAME;
    const now = new Date().toISOString();
    const existing = await this._requestJson(`/checklist/${encodedId}`);
    if (!existing || typeof existing !== 'object') {
      return { ok: false, error: 'NOT_FOUND', message: '항목을 찾을 수 없습니다.' };
    }
    const nextChecked = checked !== undefined ? Boolean(checked) : !existing.checked;
    const patch = {
      checked: nextChecked,
      checkedBy: nextChecked ? me : '',
      version: (Number(existing.version) || 1) + 1,
      updatedAt: now,
      updatedBy: me
    };
    await this._requestJson(`/checklist/${encodedId}`, { method: 'PATCH', body: patch });
    this._mirror = applyFirebaseSseEvent(this._mirror, 'patch', { path: `/checklist/${id}`, data: patch });
    return {
      ok: true,
      item: normalizeFirebaseChecklistItem({ ...existing, ...patch }, id),
      rev: Date.now()
    };
  }

  async deleteChecklist({ id } = {}) {
    const encodedId = encodeURIComponent(id);
    await this._requestJson(`/checklist/${encodedId}`, { method: 'DELETE' });
    this._mirror = applyFirebaseSseEvent(this._mirror, 'put', { path: `/checklist/${id}`, data: null });
    return { ok: true, deletedId: id, rev: Date.now() };
  }

  async promoteRestaurantToSchedule({ restaurantId, day, time, title, memo, user } = {}) {
    const rawRest = await this._requestJson(`/restaurants/${encodeURIComponent(restaurantId)}`);
    if (!rawRest || typeof rawRest !== 'object') {
      return { ok: false, error: 'NOT_FOUND', message: '장소를 찾을 수 없습니다.' };
    }
    const rest = normalizeFirebaseRestaurantItem(rawRest, restaurantId);
    const slotInfo = getSlotMeta(rest.slot);
    const memoParts = [];
    if (rest.menu) memoParts.push(`대표메뉴: ${rest.menu}`);
    if (rest.price) memoParts.push(`가격대: ${rest.price}`);
    if (rest.tags?.length) memoParts.push(`특징: ${rest.tags.join(', ')}`);
    if (rest.memo) memoParts.push(rest.memo);
    if (rest.votes?.length) memoParts.push(`투표 ${rest.votes.length}표 (${rest.votes.join(', ')})`);

    return this.upsertSchedule({
      item: {
        day: day || slotInfo.day || 1,
        time: time || slotInfo.time || '12:30',
        category: rest.slot === 'cafe' || rest.slot === 'place_cafe' ? 'cafe' : 'meal',
        status: 'confirmed',
        title: title || `${slotInfo.label} - ${rest.name}`,
        place: rest.name,
        mapUrl: rest.mapUrl || '',
        memo: memo !== undefined ? memo : memoParts.join(' / ')
      },
      user
    });
  }

  async heartbeatPresence({ user } = {}) {
    const me = String(user || DEFAULT_USER_NAME).trim() || DEFAULT_USER_NAME;
    try {
      await this.ensureAuthToken();
      const presenceKey = this._getPresenceKey();
      const payload = { name: me, lastSeen: this.nowImpl() };
      await this._requestJson(`/presence/${encodeURIComponent(presenceKey)}`, {
        method: 'PUT',
        body: payload,
        retries: 1
      });
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  clearPresence() {
    try {
      if (this.firebaseApiKey && !this._authState) {
        this._authState = this._loadCachedAuth();
      }
      const presenceKey = this._getPresenceKey();
      const idToken = this.firebaseApiKey ? (this._authState?.idToken || '') : '';
      const url = this._buildDbUrl(`/presence/${encodeURIComponent(presenceKey)}`, idToken);
      const maybePromise = this.fetchImpl(url, {
        method: 'DELETE',
        keepalive: true
      });
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {});
      }
    } catch {
      // ignore unload network errors
    }
  }

  /**
   * Firebase REST Streaming (SSE) 실시간 구독
   * @param {(normalizedRes: object) => void} onSnapshot
   * @param {(status: 'connecting'|'connected'|'reconnecting'|'unsupported') => void} onStatus
   * @param {{ getPin?: () => string }} [opts]
   * @returns {() => void} unsubscribe 함수
   */
  subscribeRealtime(onSnapshot, onStatus, { getPin } = {}) {
    const EventSourceCtor = this.eventSourceImpl !== undefined
      ? this.eventSourceImpl
      : (typeof globalThis !== 'undefined' ? globalThis.EventSource : null);

    if (typeof EventSourceCtor !== 'function') {
      if (onStatus) onStatus('unsupported');
      return () => {};
    }

    let closed = false;
    let es = null;
    let reconnectTimer = null;
    let proactiveRefreshTimer = null;
    let retryAttempt = 0;

    const cleanupEs = () => {
      if (proactiveRefreshTimer) {
        clearTimeout(proactiveRefreshTimer);
        proactiveRefreshTimer = null;
      }
      if (es) {
        try {
          es.close();
        } catch {
          // ignore
        }
        es = null;
      }
    };

    const scheduleProactiveRefresh = () => {
      if (closed || !this.firebaseApiKey || !this._authState?.expiresAt) return;
      if (proactiveRefreshTimer) {
        clearTimeout(proactiveRefreshTimer);
        proactiveRefreshTimer = null;
      }
      const delay = Math.max(60000, this._authState.expiresAt - this.nowImpl() - 4 * 60 * 1000);
      proactiveRefreshTimer = setTimeout(() => {
        if (!closed) connect({ forceAuthRefresh: true });
      }, delay);
      if (typeof proactiveRefreshTimer.unref === 'function') {
        proactiveRefreshTimer.unref();
      }
    };

    const scheduleReconnect = ({ forceAuthRefresh = false, immediate = false } = {}) => {
      if (closed) return;
      cleanupEs();
      if (onStatus) onStatus('reconnecting');
      const delay = immediate ? 0 : Math.min(30000, 1000 * Math.pow(2, Math.min(retryAttempt, 5)));
      if (!immediate) retryAttempt += 1;
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        if (!closed) connect({ forceAuthRefresh });
      }, delay);
      if (typeof reconnectTimer.unref === 'function') {
        reconnectTimer.unref();
      }
    };

    const handleSseEvent = (type, event) => {
      if (closed || !event || typeof event.data !== 'string') return;
      let parsed;
      try {
        parsed = JSON.parse(event.data);
      } catch {
        return;
      }
      this._mirror = applyFirebaseSseEvent(this._mirror, type, parsed);
      this._hasMirror = true;
      retryAttempt = 0;
      if (onStatus) onStatus('connected');
      const currentPin = typeof getPin === 'function' ? getPin() : '';
      const normalized = normalizeFirebaseTripSnapshot(this._mirror, { pin: currentPin });
      if (onSnapshot) onSnapshot(normalized);
    };

    const connect = async ({ forceAuthRefresh = false } = {}) => {
      if (closed) return;
      cleanupEs();
      if (onStatus) onStatus(retryAttempt === 0 ? 'connecting' : 'reconnecting');

      let idToken = '';
      if (this.firebaseApiKey) {
        try {
          idToken = await this.ensureAuthToken({ forceRefresh: forceAuthRefresh });
        } catch {
          scheduleReconnect({ forceAuthRefresh: false });
          return;
        }
        if (closed) return;
      }

      try {
        es = new EventSourceCtor(this._buildDbUrl('', idToken));
      } catch {
        scheduleReconnect({ forceAuthRefresh: false });
        return;
      }

      scheduleProactiveRefresh();

      es.onopen = () => {
        if (closed) return;
        retryAttempt = 0;
        if (onStatus) onStatus('connected');
      };

      es.addEventListener('put', (e) => handleSseEvent('put', e));
      es.addEventListener('patch', (e) => handleSseEvent('patch', e));
      es.addEventListener('keep-alive', () => {
        if (closed) return;
        retryAttempt = 0;
        if (onStatus) onStatus('connected');
      });
      es.addEventListener('cancel', () => scheduleReconnect({ forceAuthRefresh: Boolean(this.firebaseApiKey) }));
      es.addEventListener('auth_revoked', () => scheduleReconnect({ forceAuthRefresh: true, immediate: true }));

      es.onerror = () => {
        scheduleReconnect({ forceAuthRefresh: Boolean(this.firebaseApiKey && retryAttempt >= 1) });
      };
    };

    connect();

    return () => {
      closed = true;
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
      cleanupEs();
    };
  }
}

/**
 * Google Apps Script 웹 앱 클라이언트
 */
export class AppsScriptClient {
  constructor({ apiUrl, tripId = '', fetchImpl, maxRetries = 3, baseDelayMs = 450 } = {}) {
    this.apiUrl = String(apiUrl || '').trim();
    this.tripId = normalizeTripId(tripId);
    this.fetchImpl = fetchImpl || ((...args) => globalThis.fetch(...args));
    this.maxRetries = maxRetries;
    this.baseDelayMs = baseDelayMs;
  }

  setApiUrl(url) {
    this.apiUrl = String(url || '').trim();
  }

  setTripId(tripId) {
    this.tripId = normalizeTripId(tripId);
  }

  async requestWithRetry(fn) {
    let lastError = null;
    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      try {
        const res = await fn();
        if (res && res.retryable && attempt < this.maxRetries) {
          await sleep(this.baseDelayMs * Math.pow(2, attempt - 1));
          continue;
        }
        return res;
      } catch (err) {
        lastError = err;
        if (attempt < this.maxRetries) {
          await sleep(this.baseDelayMs * Math.pow(2, attempt - 1));
        }
      }
    }
    throw lastError || new Error('네트워크 요청에 실패했습니다.');
  }

  async get(params) {
    const url = new URL(this.apiUrl);
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v));
      }
    });

    return this.requestWithRetry(async () => {
      const response = await this.fetchImpl(url.toString(), {
        method: 'GET',
        redirect: 'follow'
      });
      if (!response.ok) {
        const err = new Error(`HTTP ${response.status}`);
        err.status = response.status;
        throw err;
      }
      const text = await response.text();
      return parseJsonSafe(text);
    });
  }

  async post(payload) {
    const bodyPayload = this.tripId ? { ...payload, tripId: this.tripId } : payload;
    return this.requestWithRetry(async () => {
      // 중요: CORS 프리플라이트(OPTIONS) 차단을 피하기 위해 반드시 text/plain 사용
      const response = await this.fetchImpl(this.apiUrl, {
        method: 'POST',
        redirect: 'follow',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body: JSON.stringify(bodyPayload)
      });
      if (!response.ok) {
        const err = new Error(`HTTP ${response.status}`);
        err.status = response.status;
        throw err;
      }
      const text = await response.text();
      return parseJsonSafe(text);
    });
  }

  getAll({ since, user, pin } = {}) {
    return this.get({
      action: 'getAll',
      since: since !== null && since !== undefined ? since : '',
      user: user || DEFAULT_USER_NAME,
      pin: pin || '',
      tripId: this.tripId || ''
    });
  }

  saveMeta({ meta, pinChanged, user, pin }) {
    return this.post({ action: 'saveMeta', meta, pinChanged: Boolean(pinChanged), user, pin });
  }

  upsertSchedule({ item, expectedVersion, force, user, pin }) {
    return this.post({ action: 'upsertSchedule', item, expectedVersion, force: Boolean(force), user, pin });
  }

  deleteSchedule({ id, user, pin }) {
    return this.post({ action: 'deleteSchedule', id, user, pin });
  }

  upsertRestaurant({ item, expectedVersion, force, user, pin }) {
    return this.post({ action: 'upsertRestaurant', item, expectedVersion, force: Boolean(force), user, pin });
  }

  toggleVote({ id, user, pin }) {
    return this.post({ action: 'toggleVote', id, user, pin });
  }

  deleteRestaurant({ id, user, pin }) {
    return this.post({ action: 'deleteRestaurant', id, user, pin });
  }

  upsertChecklist({ item, expectedVersion, force, user, pin }) {
    return this.post({ action: 'upsertChecklist', item, expectedVersion, force: Boolean(force), user, pin });
  }

  toggleChecklist({ id, checked, user, pin }) {
    return this.post({ action: 'toggleChecklist', id, checked, user, pin });
  }

  deleteChecklist({ id, user, pin }) {
    return this.post({ action: 'deleteChecklist', id, user, pin });
  }

  promoteRestaurantToSchedule({ restaurantId, day, time, title, memo, user, pin }) {
    return this.post({
      action: 'promoteRestaurantToSchedule',
      restaurantId,
      day,
      time,
      title,
      memo,
      user,
      pin
    });
  }
}

function parseJsonSafe(text) {
  try {
    return JSON.parse(text);
  } catch {
    if (/<html|accounts\.google\.com|ServiceLogin/i.test(text)) {
      return {
        ok: false,
        error: 'AUTH_HTML_RESPONSE',
        message: '구글 로그인 페이지가 반환되었습니다. Apps Script 배포 설정에서 [액세스 권한이 있는 사용자]를 "모든 사용자(Anyone)"로 변경 후 새 배포를 진행해 주세요.'
      };
    }
    throw new Error('서버 응답을 해석할 수 없습니다. 웹 앱 URL(/exec)을 다시 확인해 주세요.');
  }
}

/**
 * 로컬 체험 모드 클라이언트 (localStorage 기반)
 */
export class LocalDemoClient {
  constructor(storage, { tripId = '' } = {}) {
    this.storage = storage || (typeof localStorage !== 'undefined' ? localStorage : createMemoryStorage());
    this.tripId = normalizeTripId(tripId);
    this.rev = 1;
  }

  setTripId(tripId) {
    this.tripId = normalizeTripId(tripId);
  }

  _storageKey() {
    return this.tripId ? `${STORAGE_KEYS.DEMO_DATA}_${this.tripId}` : STORAGE_KEYS.DEMO_DATA;
  }

  _load() {
    try {
      const raw = this.storage.getItem(this._storageKey());
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.meta && Array.isArray(parsed.schedule)) {
          return parsed;
        }
      }
    } catch {
      // ignore corrupted local storage
    }
    const initial = createInitialData();
    this._save(initial);
    return initial;
  }

  _save(data) {
    this.rev += 1;
    try {
      this.storage.setItem(this._storageKey(), JSON.stringify(data));
    } catch {
      // ignore quota error
    }
    return this.rev;
  }

  resetDemo() {
    const initial = createInitialData();
    const rev = this._save(initial);
    return { ok: true, rev, data: initial };
  }

  async getAll({ user } = {}) {
    const data = this._load();
    const me = user || DEFAULT_USER_NAME;
    return {
      ok: true,
      unchanged: false,
      rev: this.rev,
      pinProtected: false,
      activeUsers: [me],
      data
    };
  }

  async saveMeta({ meta, adminPinChanged = false, user }) {
    const data = this._load();
    const now = new Date().toISOString();
    data.meta = {
      ...data.meta,
      title: meta.title !== undefined ? ((meta.title || '').trim() || APP_NAME) : (data.meta.title || APP_NAME),
      startDate: meta.startDate !== undefined ? normalizeDate(meta.startDate) : normalizeDate(data.meta.startDate),
      days: meta.days !== undefined ? clampTripDays(meta.days) : clampTripDays(data.meta.days ?? DEFAULT_TRIP_DAYS),
      notice: meta.notice !== undefined ? meta.notice : data.meta.notice,
      adminPin: (adminPinChanged || meta.adminPin !== undefined)
        ? String(meta.adminPin || '').trim()
        : String(data.meta.adminPin || '').trim(),
      updatedAt: now,
      updatedBy: user || DEFAULT_USER_NAME
    };
    const rev = this._save(data);
    return { ok: true, rev, meta: data.meta, pinProtected: false };
  }

  async upsertSchedule({ item, user }) {
    const data = this._load();
    const now = new Date().toISOString();
    const me = user || DEFAULT_USER_NAME;
    const idx = item.id ? data.schedule.findIndex((s) => s.id === item.id) : -1;

    if (idx >= 0) {
      const existing = data.schedule[idx];
      const updated = {
        ...existing,
        day: clampTripDays(item.day ?? existing.day, 1),
        time: normalizeTime(item.time ?? existing.time) || '10:00',
        category: item.category ?? existing.category ?? 'etc',
        status: item.status ?? existing.status ?? 'confirmed',
        title: (item.title ?? existing.title).trim(),
        place: (item.place ?? existing.place ?? '').trim(),
        mapUrl: extractFirstUrl(item.mapUrl ?? existing.mapUrl ?? ''),
        memo: (item.memo ?? existing.memo ?? '').trim(),
        version: (existing.version || 1) + 1,
        updatedAt: now,
        updatedBy: me
      };
      data.schedule[idx] = updated;
      const rev = this._save(data);
      return { ok: true, item: updated, rev };
    }

    const created = {
      id: item.id || generateClientId('sch'),
      day: clampTripDays(item.day || 1, 1),
      time: normalizeTime(item.time) || '10:00',
      category: item.category || 'tour',
      status: item.status === 'candidate' ? 'candidate' : 'confirmed',
      title: (item.title || '').trim(),
      place: (item.place || '').trim(),
      mapUrl: extractFirstUrl(item.mapUrl || ''),
      memo: (item.memo || '').trim(),
      version: 1,
      updatedAt: now,
      updatedBy: me
    };
    data.schedule.push(created);
    const rev = this._save(data);
    return { ok: true, item: created, rev };
  }

  async deleteSchedule({ id }) {
    const data = this._load();
    data.schedule = data.schedule.filter((s) => s.id !== id);
    const rev = this._save(data);
    return { ok: true, deletedId: id, rev };
  }

  async upsertRestaurant({ item, user }) {
    const data = this._load();
    const now = new Date().toISOString();
    const me = user || DEFAULT_USER_NAME;
    const idx = item.id ? data.restaurants.findIndex((r) => r.id === item.id) : -1;

    if (idx >= 0) {
      const existing = data.restaurants[idx];
      const updated = {
        ...existing,
        slot: item.slot ?? existing.slot ?? 'd1_lunch',
        name: (item.name ?? existing.name).trim(),
        menu: (item.menu ?? existing.menu ?? '').trim(),
        price: (item.price ?? existing.price ?? '').trim(),
        tags: Array.isArray(item.tags) ? item.tags : existing.tags || [],
        mapUrl: (item.mapUrl ?? existing.mapUrl ?? '').trim(),
        memo: (item.memo ?? existing.memo ?? '').trim(),
        votes: existing.votes || [],
        version: (existing.version || 1) + 1,
        updatedAt: now,
        updatedBy: me
      };
      data.restaurants[idx] = updated;
      const rev = this._save(data);
      return { ok: true, item: updated, rev };
    }

    const created = {
      id: item.id || generateClientId('rest'),
      slot: item.slot || 'd1_lunch',
      name: (item.name || '').trim(),
      menu: (item.menu || '').trim(),
      price: (item.price || '').trim(),
      tags: Array.isArray(item.tags) ? item.tags : [],
      mapUrl: (item.mapUrl || '').trim(),
      memo: (item.memo || '').trim(),
      votes: item.autoVote ? [me] : [],
      version: 1,
      updatedAt: now,
      updatedBy: me
    };
    data.restaurants.push(created);
    const rev = this._save(data);
    return { ok: true, item: created, rev };
  }

  async toggleVote({ id, user }) {
    const data = this._load();
    const me = user || DEFAULT_USER_NAME;
    const rest = data.restaurants.find((r) => r.id === id);
    if (!rest) return { ok: false, error: 'NOT_FOUND', message: '식당을 찾을 수 없습니다.' };

    const votes = Array.isArray(rest.votes) ? [...rest.votes] : [];
    const i = votes.indexOf(me);
    let voted;
    if (i >= 0) {
      votes.splice(i, 1);
      voted = false;
    } else {
      votes.push(me);
      voted = true;
    }
    rest.votes = votes;
    rest.version = (rest.version || 1) + 1;
    rest.updatedAt = new Date().toISOString();
    rest.updatedBy = me;
    const rev = this._save(data);
    return { ok: true, item: { ...rest }, voted, rev };
  }

  async deleteRestaurant({ id }) {
    const data = this._load();
    data.restaurants = data.restaurants.filter((r) => r.id !== id);
    const rev = this._save(data);
    return { ok: true, deletedId: id, rev };
  }

  async upsertChecklist({ item, user }) {
    const data = this._load();
    const now = new Date().toISOString();
    const me = user || DEFAULT_USER_NAME;
    const idx = item.id ? data.checklist.findIndex((c) => c.id === item.id) : -1;

    if (idx >= 0) {
      const existing = data.checklist[idx];
      const nextChecked = item.checked !== undefined ? Boolean(item.checked) : existing.checked;
      const updated = {
        ...existing,
        category: item.category ?? existing.category ?? 'memo',
        text: (item.text ?? existing.text).trim(),
        checked: nextChecked,
        checkedBy: item.checked !== undefined && nextChecked !== existing.checked ? (nextChecked ? me : '') : existing.checkedBy,
        version: (existing.version || 1) + 1,
        updatedAt: now,
        updatedBy: me
      };
      data.checklist[idx] = updated;
      const rev = this._save(data);
      return { ok: true, item: updated, rev };
    }

    const created = {
      id: item.id || generateClientId('chk'),
      category: item.category || 'memo',
      text: (item.text || '').trim(),
      checked: Boolean(item.checked),
      checkedBy: item.checked ? me : '',
      version: 1,
      updatedAt: now,
      updatedBy: me
    };
    data.checklist.push(created);
    const rev = this._save(data);
    return { ok: true, item: created, rev };
  }

  async toggleChecklist({ id, checked, user }) {
    const data = this._load();
    const me = user || DEFAULT_USER_NAME;
    const item = data.checklist.find((c) => c.id === id);
    if (!item) return { ok: false, error: 'NOT_FOUND', message: '항목을 찾을 수 없습니다.' };
    item.checked = checked !== undefined ? Boolean(checked) : !item.checked;
    item.checkedBy = item.checked ? me : '';
    item.version = (item.version || 1) + 1;
    item.updatedAt = new Date().toISOString();
    item.updatedBy = me;
    const rev = this._save(data);
    return { ok: true, item: { ...item }, rev };
  }

  async deleteChecklist({ id }) {
    const data = this._load();
    data.checklist = data.checklist.filter((c) => c.id !== id);
    const rev = this._save(data);
    return { ok: true, deletedId: id, rev };
  }

  async promoteRestaurantToSchedule({ restaurantId, day, time, title, memo, user }) {
    const data = this._load();
    const rest = data.restaurants.find((r) => r.id === restaurantId);
    if (!rest) return { ok: false, error: 'NOT_FOUND', message: '식당을 찾을 수 없습니다.' };
    const slotInfo = getSlotMeta(rest.slot);
    const memoParts = [];
    if (rest.menu) memoParts.push(`대표메뉴: ${rest.menu}`);
    if (rest.price) memoParts.push(`가격대: ${rest.price}`);
    if (rest.tags?.length) memoParts.push(`특징: ${rest.tags.join(', ')}`);
    if (rest.memo) memoParts.push(rest.memo);
    if (rest.votes?.length) memoParts.push(`투표 ${rest.votes.length}표 (${rest.votes.join(', ')})`);

    return this.upsertSchedule({
      item: {
        day: day || slotInfo.day || 1,
        time: time || slotInfo.time || '12:30',
        category: rest.slot === 'cafe' ? 'cafe' : 'meal',
        status: 'confirmed',
        title: title || `${slotInfo.label} - ${rest.name}`,
        place: rest.name,
        mapUrl: rest.mapUrl || '',
        memo: memo !== undefined ? memo : memoParts.join(' / ')
      },
      user
    });
  }
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}
