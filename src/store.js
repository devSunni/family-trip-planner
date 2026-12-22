/**
 * 중앙 상태 스토어 + 5초 실시간 폴링 + 낙관적 UI(Optimistic Updates) + 충돌 처리
 */

import { AppsScriptClient, LocalDemoClient } from './api.js?v=6';
import { DEFAULT_USER_NAME, DEFAULT_API_URL, normalizeTime, normalizeDate } from './constants.js?v=6';
import { STORAGE_KEYS, parseShareHash, isValidAppsScriptUrl, extractFirstUrl } from './share.js?v=6';

export const POLL_INTERVAL_MS = 5000;

export class TripStore {
  constructor({ storage, fetchImpl, defaultApiUrl = DEFAULT_API_URL } = {}) {
    this.storage = storage || (typeof localStorage !== 'undefined' ? localStorage : createMemoryStorage());
    this.fetchImpl = fetchImpl;
    this.demoClient = new LocalDemoClient(this.storage);
    this.remoteClient = null;
    this.listeners = new Set();
    this.pollTimer = null;
    this.pollInFlight = false;

    const storedUrl = this.storage.getItem(STORAGE_KEYS.API_URL) || '';
    const fallbackUrl = isValidAppsScriptUrl(defaultApiUrl) ? defaultApiUrl.trim() : '';
    this.defaultApiUrl = fallbackUrl;
    const savedUrl = storedUrl || fallbackUrl;
    const savedName = this.storage.getItem(STORAGE_KEYS.USER_NAME) || '';
    const userPicked = this.storage.getItem(STORAGE_KEYS.USER_PICKED) === '1';
    const savedPin = this.storage.getItem(STORAGE_KEYS.PIN) || '';

    this.state = {
      mode: savedUrl ? 'remote' : 'demo',
      apiUrl: savedUrl,
      defaultApiUrl: fallbackUrl,
      isDefaultSheet: Boolean(savedUrl && fallbackUrl && savedUrl === fallbackUrl),
      pin: savedPin,
      pinProtected: false,
      pinRequired: false,
      pinError: '',
      userName: savedName || DEFAULT_USER_NAME,
      showNicknameBar: !userPicked,
      rev: null,
      activeUsers: [],
      syncStatus: savedUrl ? 'syncing' : 'demo', // 'demo' | 'syncing' | 'saving' | 'synced' | 'offline' | 'error'
      lastSyncedAt: null,
      errorMessage: '',
      data: {
        meta: { title: '우리 가족 2박 3일 여행', startDate: '', notice: '' },
        schedule: [],
        restaurants: [],
        checklist: []
      },
      ui: {
        activeTab: 'schedule', // 'schedule' | 'restaurants' | 'checklist' | 'setup'
        dayFilter: 'all', // 'all' | 1 | 2 | 3
        slotFilter: 'all', // 'all' | 'place_food' | 'place_cafe' | 'place_tour' | 'place_stay' | 'place_etc'
        restaurantSort: 'votes', // 'votes' | 'category' | 'latest'
        placeSearch: '',
        onlyUnscheduled: false,
        checklistFilter: 'all'
      }
    };

    if (savedUrl) {
      this.remoteClient = new AppsScriptClient({ apiUrl: savedUrl, fetchImpl: this.fetchImpl });
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    this.listeners.forEach((fn) => {
      try {
        fn(this.state);
      } catch (e) {
        console.error('[TripStore listener error]', e);
      }
    });
  }

  get client() {
    return this.state.mode === 'remote' && this.remoteClient ? this.remoteClient : this.demoClient;
  }

  setUI(patch) {
    this.state.ui = { ...this.state.ui, ...patch };
    this.emit();
  }

  setUserName(name, { hideBar = true } = {}) {
    const clean = String(name || '').trim().slice(0, 24) || DEFAULT_USER_NAME;
    this.state.userName = clean;
    if (hideBar) {
      this.state.showNicknameBar = false;
      this.storage.setItem(STORAGE_KEYS.USER_PICKED, '1');
    }
    this.storage.setItem(STORAGE_KEYS.USER_NAME, clean);
    this.emit();
    if (this.state.mode === 'remote') {
      this.syncNow({ forceFull: false });
    }
  }

  dismissNicknameBar() {
    this.state.showNicknameBar = false;
    this.storage.setItem(STORAGE_KEYS.USER_PICKED, '1');
    this.emit();
  }

  setPin(pin) {
    const clean = String(pin || '').trim();
    this.state.pin = clean;
    this.state.pinError = '';
    if (clean) {
      this.storage.setItem(STORAGE_KEYS.PIN, clean);
    } else {
      this.storage.removeItem(STORAGE_KEYS.PIN);
    }
    this.emit();
  }

  /**
   * URL 해시(#api=...)에 공유 시트가 들어있으면 자동 연결 (무로그인)
   */
  applyShareHash(hashString) {
    const sharedApi = parseShareHash(hashString);
    if (!sharedApi) return false;
    if (sharedApi !== this.state.apiUrl || this.state.mode !== 'remote') {
      this.state.apiUrl = sharedApi;
      this.state.mode = 'remote';
      this.state.isDefaultSheet = Boolean(this.defaultApiUrl && sharedApi === this.defaultApiUrl);
      this.state.rev = null;
      this.state.pinRequired = false;
      this.state.pinError = '';
      this.storage.setItem(STORAGE_KEYS.API_URL, sharedApi);
      this.remoteClient = new AppsScriptClient({ apiUrl: sharedApi, fetchImpl: this.fetchImpl });
      this.emit();
    }
    return true;
  }

  async init(hashString = '') {
    this.applyShareHash(hashString);
    await this.syncNow({ forceFull: true });
    this.startPolling();
  }

  async connectRemote(apiUrl, pin = '') {
    const cleanUrl = String(apiUrl || '').trim();
    const cleanPin = String(pin || '').trim();
    const testClient = new AppsScriptClient({ apiUrl: cleanUrl, fetchImpl: this.fetchImpl, maxRetries: 2 });

    this.state.syncStatus = 'syncing';
    this.state.errorMessage = '';
    this.emit();

    try {
      const res = await testClient.getAll({
        since: '',
        user: this.state.userName,
        pin: cleanPin
      });

      if (!res || !res.ok) {
        if (res && res.pinRequired) {
          this.state.apiUrl = cleanUrl;
          this.state.mode = 'remote';
          this.remoteClient = testClient;
          this.storage.setItem(STORAGE_KEYS.API_URL, cleanUrl);
          this.state.pinRequired = true;
          this.state.pinProtected = true;
          this.state.pinError = res.message || '가족 비밀번호(PIN)를 입력해 주세요.';
          this.state.syncStatus = 'error';
          this.emit();
          return { ok: false, pinRequired: true, message: this.state.pinError };
        }
        const msg = (res && res.message) || '연결에 실패했습니다. URL과 배포 권한(모든 사용자)을 확인해 주세요.';
        this.state.syncStatus = this.state.mode === 'remote' ? 'error' : 'demo';
        this.state.errorMessage = msg;
        this.emit();
        return { ok: false, message: msg };
      }

      this.remoteClient = testClient;
      this.state.apiUrl = cleanUrl;
      this.state.mode = 'remote';
      this.state.isDefaultSheet = Boolean(this.defaultApiUrl && cleanUrl === this.defaultApiUrl);
      this.state.pin = cleanPin;
      this.state.pinRequired = false;
      this.state.pinError = '';
      this.state.pinProtected = Boolean(res.pinProtected);
      this.state.rev = res.rev ?? 0;
      this.state.activeUsers = Array.isArray(res.activeUsers) ? res.activeUsers : [this.state.userName];
      this.state.data = normalizeData(res.data);
      this.state.syncStatus = 'synced';
      this.state.lastSyncedAt = new Date();
      this.storage.setItem(STORAGE_KEYS.API_URL, cleanUrl);
      if (cleanPin) {
        this.storage.setItem(STORAGE_KEYS.PIN, cleanPin);
      } else {
        this.storage.removeItem(STORAGE_KEYS.PIN);
      }
      this.emit();
      this.startPolling();
      return { ok: true };
    } catch (err) {
      const msg = err?.message || '시트에 연결할 수 없습니다.';
      this.state.syncStatus = this.state.mode === 'remote' ? 'offline' : 'demo';
      this.state.errorMessage = msg;
      this.emit();
      return { ok: false, message: msg };
    }
  }

  disconnectToDemo() {
    this.stopPolling();
    this.remoteClient = null;
    this.state.mode = 'demo';
    this.state.apiUrl = '';
    this.state.isDefaultSheet = false;
    this.state.pin = '';
    this.state.pinProtected = false;
    this.state.pinRequired = false;
    this.state.pinError = '';
    this.state.rev = null;
    this.state.syncStatus = 'demo';
    this.storage.removeItem(STORAGE_KEYS.API_URL);
    this.storage.removeItem(STORAGE_KEYS.PIN);
    this.emit();
    return this.syncNow({ forceFull: true });
  }

  restoreDefaultSheet() {
    if (!this.defaultApiUrl) {
      return Promise.resolve({ ok: false, message: '기본 공유 시트 주소가 설정되어 있지 않습니다.' });
    }
    return this.connectRemote(this.defaultApiUrl, '');
  }

  resetDemoData() {
    const res = this.demoClient.resetDemo();
    this.state.data = normalizeData(res.data);
    this.state.rev = res.rev;
    this.emit();
    return res;
  }

  startPolling() {
    this.stopPolling();
    if (this.state.mode !== 'remote') return;
    this.pollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      if (this.state.pinRequired) return;
      this.syncNow({ forceFull: false, silent: true });
    }, POLL_INTERVAL_MS);
  }

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async syncNow({ forceFull = false, silent = false } = {}) {
    if (this.pollInFlight) return { ok: true, skipped: true };
    this.pollInFlight = true;

    if (!silent && this.state.mode === 'remote') {
      this.state.syncStatus = 'syncing';
      this.emit();
    }

    try {
      const res = await this.client.getAll({
        since: forceFull ? '' : this.state.rev,
        user: this.state.userName,
        pin: this.state.pin
      });

      if (!res || !res.ok) {
        if (res && res.pinRequired) {
          this.state.pinRequired = true;
          this.state.pinProtected = true;
          this.state.pinError = res.message || '가족 비밀번호(PIN)가 필요합니다.';
          this.state.syncStatus = 'error';
          this.emit();
          return res;
        }
        this.state.syncStatus = 'error';
        this.state.errorMessage = (res && res.message) || '동기화 오류';
        this.emit();
        return res;
      }

      this.state.pinRequired = false;
      this.state.pinError = '';
      this.state.pinProtected = Boolean(res.pinProtected);
      this.state.rev = res.rev ?? this.state.rev;
      if (Array.isArray(res.activeUsers)) {
        this.state.activeUsers = res.activeUsers;
      }
      if (!res.unchanged && res.data) {
        this.state.data = normalizeData(res.data);
      }
      this.state.syncStatus = this.state.mode === 'remote' ? 'synced' : 'demo';
      this.state.lastSyncedAt = new Date();
      this.state.errorMessage = '';
      this.emit();
      return res;
    } catch (err) {
      if (this.state.mode === 'remote') {
        this.state.syncStatus = 'offline';
        this.state.errorMessage = err?.message || '오프라인 상태입니다.';
        this.emit();
      }
      return { ok: false, error: 'NETWORK_ERROR', message: err?.message || '오프라인' };
    } finally {
      this.pollInFlight = false;
    }
  }

  /* ===========================
   * Mutations with Optimistic UI & Conflict Support
   * =========================== */

  async _runMutation(fn) {
    const prevStatus = this.state.syncStatus;
    if (this.state.mode === 'remote') {
      this.state.syncStatus = 'saving';
      this.emit();
    }
    try {
      const res = await fn();
      if (res && res.ok) {
        if (res.rev !== undefined) this.state.rev = res.rev;
        if (Array.isArray(res.activeUsers)) this.state.activeUsers = res.activeUsers;
        this.state.syncStatus = this.state.mode === 'remote' ? 'synced' : 'demo';
        this.state.lastSyncedAt = new Date();
        this.emit();
        return res;
      }
      if (res && res.pinRequired) {
        this.state.pinRequired = true;
        this.state.pinError = res.message || 'PIN이 필요합니다.';
      }
      this.state.syncStatus = prevStatus === 'saving' ? 'synced' : prevStatus;
      this.emit();
      return res;
    } catch (err) {
      this.state.syncStatus = this.state.mode === 'remote' ? 'offline' : 'demo';
      this.state.errorMessage = err?.message || '저장 실패';
      this.emit();
      return { ok: false, error: 'NETWORK_ERROR', message: err?.message || '저장에 실패했습니다. 다시 시도해 주세요.' };
    }
  }

  async saveMeta(meta, { pinChanged = false } = {}) {
    const res = await this._runMutation(() =>
      this.client.saveMeta({
        meta,
        pinChanged,
        user: this.state.userName,
        pin: this.state.pin
      })
    );
    if (res && res.ok) {
      this.state.data = { ...this.state.data, meta: normalizeMeta(res.meta) };
      this.state.pinProtected = Boolean(res.pinProtected);
      if (pinChanged) {
        this.setPin(meta.pin || '');
      }
      this.emit();
    }
    return res;
  }

  async upsertSchedule(item, { expectedVersion, force = false } = {}) {
    const res = await this._runMutation(() =>
      this.client.upsertSchedule({
        item,
        expectedVersion,
        force,
        user: this.state.userName,
        pin: this.state.pin
      })
    );
    if (res && res.ok && res.item) {
      this._mergeItem('schedule', res.item);
    } else if (res && res.conflict && res.latestItem) {
      this._mergeItem('schedule', res.latestItem);
    }
    return res;
  }

  /**
   * 일정 확정 ↔ 후보 원탭 낙관적 토글
   */
  async toggleScheduleStatus(id) {
    const existing = this.state.data.schedule.find((s) => s.id === id);
    if (!existing) return { ok: false };
    const snapshot = { ...existing };
    const nextStatus = existing.status === 'confirmed' ? 'candidate' : 'confirmed';

    // 낙관적 즉시 반영
    this._mergeItem('schedule', { ...existing, status: nextStatus, updatedBy: this.state.userName });

    const res = await this.upsertSchedule(
      { ...existing, status: nextStatus },
      { expectedVersion: existing.version }
    );

    if (!res || !res.ok) {
      if (!res?.conflict) {
        this._mergeItem('schedule', snapshot);
      }
    }
    return res;
  }

  async deleteSchedule(id) {
    const prev = [...this.state.data.schedule];
    this.state.data = { ...this.state.data, schedule: prev.filter((s) => s.id !== id) };
    this.emit();

    const res = await this._runMutation(() =>
      this.client.deleteSchedule({ id, user: this.state.userName, pin: this.state.pin })
    );
    if (!res || !res.ok) {
      this.state.data = { ...this.state.data, schedule: prev };
      this.emit();
    }
    return res;
  }

  async upsertRestaurant(item, { expectedVersion, force = false } = {}) {
    const res = await this._runMutation(() =>
      this.client.upsertRestaurant({
        item,
        expectedVersion,
        force,
        user: this.state.userName,
        pin: this.state.pin
      })
    );
    if (res && res.ok && res.item) {
      this._mergeItem('restaurants', res.item);
    } else if (res && res.conflict && res.latestItem) {
      this._mergeItem('restaurants', res.latestItem);
    }
    return res;
  }

  /**
   * 식당 투표 원탭 낙관적 토글 (서버에서는 락 내부 원자적 처리)
   */
  async toggleVote(id) {
    const existing = this.state.data.restaurants.find((r) => r.id === id);
    if (!existing) return { ok: false };
    const snapshot = { ...existing, votes: [...(existing.votes || [])] };
    const me = this.state.userName;
    const optimisticVotes = [...(existing.votes || [])];
    const idx = optimisticVotes.indexOf(me);
    if (idx >= 0) optimisticVotes.splice(idx, 1);
    else optimisticVotes.push(me);

    this._mergeItem('restaurants', { ...existing, votes: optimisticVotes });

    const res = await this._runMutation(() =>
      this.client.toggleVote({ id, user: me, pin: this.state.pin })
    );
    if (res && res.ok && res.item) {
      this._mergeItem('restaurants', res.item);
    } else {
      this._mergeItem('restaurants', snapshot);
    }
    return res;
  }

  async deleteRestaurant(id) {
    const prev = [...this.state.data.restaurants];
    this.state.data = { ...this.state.data, restaurants: prev.filter((r) => r.id !== id) };
    this.emit();

    const res = await this._runMutation(() =>
      this.client.deleteRestaurant({ id, user: this.state.userName, pin: this.state.pin })
    );
    if (!res || !res.ok) {
      this.state.data = { ...this.state.data, restaurants: prev };
      this.emit();
    }
    return res;
  }

  async promoteRestaurantToSchedule({ restaurantId, day, time, title, memo }) {
    const res = await this._runMutation(() =>
      this.client.promoteRestaurantToSchedule({
        restaurantId,
        day,
        time,
        title,
        memo,
        user: this.state.userName,
        pin: this.state.pin
      })
    );
    if (res && res.ok && res.item) {
      this._mergeItem('schedule', res.item);
    }
    return res;
  }

  async upsertChecklist(item, { expectedVersion, force = false } = {}) {
    const res = await this._runMutation(() =>
      this.client.upsertChecklist({
        item,
        expectedVersion,
        force,
        user: this.state.userName,
        pin: this.state.pin
      })
    );
    if (res && res.ok && res.item) {
      this._mergeItem('checklist', res.item);
    } else if (res && res.conflict && res.latestItem) {
      this._mergeItem('checklist', res.latestItem);
    }
    return res;
  }

  /**
   * 체크리스트 원탭 낙관적 토글
   */
  async toggleChecklist(id) {
    const existing = this.state.data.checklist.find((c) => c.id === id);
    if (!existing) return { ok: false };
    const snapshot = { ...existing };
    const nextChecked = !existing.checked;
    const me = this.state.userName;

    this._mergeItem('checklist', {
      ...existing,
      checked: nextChecked,
      checkedBy: nextChecked ? me : ''
    });

    const res = await this._runMutation(() =>
      this.client.toggleChecklist({ id, checked: nextChecked, user: me, pin: this.state.pin })
    );
    if (res && res.ok && res.item) {
      this._mergeItem('checklist', res.item);
    } else {
      this._mergeItem('checklist', snapshot);
    }
    return res;
  }

  async deleteChecklist(id) {
    const prev = [...this.state.data.checklist];
    this.state.data = { ...this.state.data, checklist: prev.filter((c) => c.id !== id) };
    this.emit();

    const res = await this._runMutation(() =>
      this.client.deleteChecklist({ id, user: this.state.userName, pin: this.state.pin })
    );
    if (!res || !res.ok) {
      this.state.data = { ...this.state.data, checklist: prev };
      this.emit();
    }
    return res;
  }

  _mergeItem(collection, item) {
    const normalizedItem = collection === 'schedule'
      ? normalizeScheduleItem(item)
      : collection === 'restaurants'
        ? normalizeRestaurantItem(item)
        : item;
    const list = [...(this.state.data[collection] || [])];
    const idx = list.findIndex((x) => x.id === normalizedItem.id);
    if (idx >= 0) {
      list[idx] = normalizedItem;
    } else {
      list.push(normalizedItem);
    }
    this.state.data = { ...this.state.data, [collection]: list };
    this.emit();
  }
}

function normalizeMeta(rawMeta) {
  const m = rawMeta || {};
  return {
    title: m.title || '우리 가족 2박 3일 여행',
    startDate: normalizeDate(m.startDate),
    notice: m.notice || '',
    updatedAt: m.updatedAt || '',
    updatedBy: m.updatedBy || ''
  };
}

function normalizeScheduleItem(item) {
  if (!item) return item;
  return {
    ...item,
    day: Number(item.day) || 1,
    time: normalizeTime(item.time) || '10:00',
    mapUrl: extractFirstUrl(item.mapUrl || '')
  };
}

function normalizeRestaurantItem(item) {
  if (!item) return item;
  return {
    ...item,
    mapUrl: extractFirstUrl(item.mapUrl || ''),
    tags: Array.isArray(item.tags) ? item.tags : [],
    votes: Array.isArray(item.votes) ? item.votes : []
  };
}

function normalizeData(raw) {
  const d = raw || {};
  return {
    meta: normalizeMeta(d.meta),
    schedule: Array.isArray(d.schedule) ? d.schedule.map(normalizeScheduleItem) : [],
    restaurants: Array.isArray(d.restaurants) ? d.restaurants.map(normalizeRestaurantItem) : [],
    checklist: Array.isArray(d.checklist) ? d.checklist : []
  };
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}
