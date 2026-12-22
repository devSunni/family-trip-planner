/**
 * 백엔드 통신 계층:
 * 1) AppsScriptClient — Google Apps Script 웹 앱과 CORS-safe 통신 (POST text/plain, 3회 자동 재시도)
 * 2) LocalDemoClient — 시트 미연결 시 로컬 체험 모드 (localStorage 기반, 동일한 API 계약)
 */

import {
  APP_NAME,
  createInitialData,
  getSlotMeta,
  DEFAULT_USER_NAME,
  DEFAULT_TRIP_DAYS,
  clampTripDays,
  normalizeTime,
  normalizeDate
} from './constants.js?v=13';
import { STORAGE_KEYS, extractFirstUrl, normalizeTripId } from './share.js?v=13';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function generateClientId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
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

  async saveMeta({ meta, user }) {
    const data = this._load();
    const now = new Date().toISOString();
    data.meta = {
      ...data.meta,
      title: (meta.title || '').trim() || APP_NAME,
      startDate: meta.startDate !== undefined ? normalizeDate(meta.startDate) : normalizeDate(data.meta.startDate),
      days: meta.days !== undefined ? clampTripDays(meta.days) : clampTripDays(data.meta.days ?? DEFAULT_TRIP_DAYS),
      notice: meta.notice !== undefined ? meta.notice : data.meta.notice,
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
