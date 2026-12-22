/**
 * 중앙 상태 스토어 + 5초 실시간 폴링 + 0ms 낙관적 UI(Optimistic Updates) + Stale Poll 역전 차단 + 충돌 처리
 */

import { AppsScriptClient, LocalDemoClient } from './api.js?v=13';
import {
  APP_NAME,
  DEFAULT_USER_NAME,
  DEFAULT_API_URL,
  DEFAULT_TRIP_DAYS,
  clampTripDays,
  parseMetaNoticeAndDays,
  encodeMetaNoticeWithDays,
  parseScheduleMemoAndDay,
  encodeScheduleMemoWithDay,
  normalizeTime,
  normalizeDate
} from './constants.js?v=13';
import {
  STORAGE_KEYS,
  parseShareHashParams,
  isValidAppsScriptUrl,
  extractFirstUrl,
  normalizeTripId
} from './share.js?v=13';

export const POLL_INTERVAL_MS = 5000;

/**
 * Apple 스타일 뒤로가기 상태 전이 (종료 확인 팝업 없음)
 * 우선순위: 모달 닫기 -> 지도 프리뷰 닫기 -> 지도에서 목록 복귀 -> 홈 탭(일정) 복귀 -> 네이티브 뒤로가기
 */
export function resolveBackNavigation({
  modalOpen = false,
  pinRequired = false,
  activeTab = 'schedule',
  placeViewMode = 'list',
  mapPreviewOpen = false
} = {}) {
  if (modalOpen && !pinRequired) {
    return 'close-modal';
  }
  if (activeTab === 'restaurants' && placeViewMode === 'map' && mapPreviewOpen) {
    return 'close-map-preview';
  }
  if (activeTab === 'restaurants' && placeViewMode === 'map') {
    return 'exit-map-view';
  }
  if (activeTab !== 'schedule') {
    return 'go-home-tab';
  }
  return 'native-exit';
}

function generateClientId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function shallowArrayEqual(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export class TripStore {
  constructor({ storage, fetchImpl, defaultApiUrl = DEFAULT_API_URL } = {}) {
    this.storage = storage || (typeof localStorage !== 'undefined' ? localStorage : createMemoryStorage());
    this.fetchImpl = fetchImpl;
    this.demoClient = new LocalDemoClient(this.storage);
    this.remoteClient = null;
    this.listeners = new Set();
    this.pollTimer = null;
    this.pollInFlight = false;
    this.pendingWrites = 0;
    this.writeSeq = 0;

    const storedUrl = this.storage.getItem(STORAGE_KEYS.API_URL) || '';
    const fallbackUrl = isValidAppsScriptUrl(defaultApiUrl) ? defaultApiUrl.trim() : '';
    this.defaultApiUrl = fallbackUrl;
    const savedUrl = storedUrl || fallbackUrl;
    const savedTripId = normalizeTripId(this.storage.getItem(STORAGE_KEYS.TRIP_ID) || '');
    const savedName = this.storage.getItem(STORAGE_KEYS.USER_NAME) || '';
    const userPicked = this.storage.getItem(STORAGE_KEYS.USER_PICKED) === '1';
    const savedPin = this.storage.getItem(STORAGE_KEYS.PIN) || '';
    const savedTrips = this._loadSavedTrips(fallbackUrl, savedUrl, savedTripId);

    this.demoClient.setTripId(savedTripId);

    this.state = {
      mode: savedUrl ? 'remote' : 'demo',
      apiUrl: savedUrl,
      tripId: savedTripId,
      savedTrips,
      defaultApiUrl: fallbackUrl,
      isDefaultSheet: Boolean(savedUrl && fallbackUrl && savedUrl === fallbackUrl && !savedTripId),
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
        meta: { title: APP_NAME, startDate: '', days: DEFAULT_TRIP_DAYS, notice: '' },
        schedule: [],
        restaurants: [],
        checklist: []
      },
      ui: {
        // 6번 요구사항: 새 실행 시 항상 홈 탭('schedule')으로 시작 (localStorage 미복원)
        activeTab: 'schedule', // 'schedule' | 'restaurants' | 'checklist' | 'setup'
        dayFilter: 'all', // 'all' | 1..14
        slotFilter: 'all', // 'all' | 'place_food' | 'place_cafe' | 'place_tour' | 'place_stay' | 'place_etc'
        placeViewMode: 'list', // 'list' | 'map'
        restaurantSort: 'votes', // 'votes' | 'category' | 'latest'
        placeSearch: '',
        onlyUnscheduled: false,
        checklistFilter: 'all'
      }
    };

    if (savedUrl) {
      this.remoteClient = new AppsScriptClient({ apiUrl: savedUrl, tripId: savedTripId, fetchImpl: this.fetchImpl });
    }
  }

  _loadSavedTrips(defaultApiUrl, activeApiUrl, activeTripId) {
    let list = [];
    try {
      const raw = this.storage.getItem(STORAGE_KEYS.SAVED_TRIPS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          list = parsed
            .filter((t) => t && typeof t === 'object' && isValidAppsScriptUrl(t.apiUrl))
            .map((t) => ({
              id: String(t.id || generateClientId('trip')),
              label: String(t.label || '저장된 여행').trim().slice(0, 40),
              apiUrl: String(t.apiUrl).trim(),
              tripId: normalizeTripId(t.tripId || ''),
              isDefault: Boolean(defaultApiUrl && String(t.apiUrl).trim() === defaultApiUrl && !normalizeTripId(t.tripId || ''))
            }));
        }
      }
    } catch {
      list = [];
    }

    if (defaultApiUrl && !list.some((t) => t.apiUrl === defaultApiUrl && !t.tripId)) {
      list.unshift({
        id: 'trip_default',
        label: '기본 공유 여행',
        apiUrl: defaultApiUrl,
        tripId: '',
        isDefault: true
      });
    }

    if (
      activeApiUrl &&
      isValidAppsScriptUrl(activeApiUrl) &&
      !list.some((t) => t.apiUrl === activeApiUrl && t.tripId === activeTripId)
    ) {
      list.push({
        id: generateClientId('trip'),
        label: activeTripId ? `분리 여행 (${activeTripId})` : '연결된 여행',
        apiUrl: activeApiUrl,
        tripId: activeTripId,
        isDefault: Boolean(defaultApiUrl && activeApiUrl === defaultApiUrl && !activeTripId)
      });
    }

    return list;
  }

  _persistSavedTrips() {
    try {
      this.storage.setItem(STORAGE_KEYS.SAVED_TRIPS, JSON.stringify(this.state.savedTrips || []));
    } catch {
      // ignore quota
    }
  }

  _upsertSavedTripEntry({ label, apiUrl, tripId = '' }) {
    const cleanApi = String(apiUrl || '').trim();
    const cleanTrip = normalizeTripId(tripId);
    if (!isValidAppsScriptUrl(cleanApi)) return;
    const list = [...(this.state.savedTrips || [])];
    const idx = list.findIndex((t) => t.apiUrl === cleanApi && t.tripId === cleanTrip);
    const isDef = Boolean(this.defaultApiUrl && cleanApi === this.defaultApiUrl && !cleanTrip);
    const cleanLabel = String(label || '').trim().slice(0, 40) || (isDef ? '기본 공유 여행' : (cleanTrip ? `분리 여행 (${cleanTrip})` : '새 여행'));
    if (idx >= 0) {
      list[idx] = { ...list[idx], label: label ? cleanLabel : list[idx].label, isDefault: isDef };
    } else {
      list.push({
        id: isDef ? 'trip_default' : generateClientId('trip'),
        label: cleanLabel,
        apiUrl: cleanApi,
        tripId: cleanTrip,
        isDefault: isDef
      });
    }
    this.state.savedTrips = list;
    this._persistSavedTrips();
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

  setUI(patch, { silent = false } = {}) {
    this.state.ui = { ...this.state.ui, ...patch };
    if (!silent) {
      this.emit();
    }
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
   * URL 해시(#api=...&trip=...)에 공유 시트 또는 여행 분리 ID가 들어있으면 자동 연결 (무로그인)
   */
  applyShareHash(hashString) {
    const { apiUrl: sharedApi, tripId: sharedTripId } = parseShareHashParams(hashString);
    if (!sharedApi && !sharedTripId) return false;
    const targetApi = sharedApi || this.state.apiUrl || this.defaultApiUrl;
    const targetTripId = sharedTripId || '';
    if (!targetApi) return false;

    if (targetApi !== this.state.apiUrl || targetTripId !== this.state.tripId || this.state.mode !== 'remote') {
      this.state.apiUrl = targetApi;
      this.state.tripId = targetTripId;
      this.state.mode = 'remote';
      this.state.isDefaultSheet = Boolean(this.defaultApiUrl && targetApi === this.defaultApiUrl && !targetTripId);
      this.state.rev = null;
      this.state.pinRequired = false;
      this.state.pinError = '';
      this.storage.setItem(STORAGE_KEYS.API_URL, targetApi);
      if (targetTripId) this.storage.setItem(STORAGE_KEYS.TRIP_ID, targetTripId);
      else this.storage.removeItem(STORAGE_KEYS.TRIP_ID);
      this.demoClient.setTripId(targetTripId);
      this.remoteClient = new AppsScriptClient({ apiUrl: targetApi, tripId: targetTripId, fetchImpl: this.fetchImpl });
      this._upsertSavedTripEntry({ apiUrl: targetApi, tripId: targetTripId });
      this.emit();
    }
    return true;
  }

  async init(hashString = '') {
    this.applyShareHash(hashString);
    await this.syncNow({ forceFull: true });
    this.startPolling();
  }

  async connectRemote(apiUrl, pin = '', { tripId = '', label = '' } = {}) {
    const cleanUrl = String(apiUrl || '').trim();
    const cleanPin = String(pin || '').trim();
    const cleanTripId = normalizeTripId(tripId);
    const testClient = new AppsScriptClient({ apiUrl: cleanUrl, tripId: cleanTripId, fetchImpl: this.fetchImpl, maxRetries: 2 });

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
          this.state.tripId = cleanTripId;
          this.state.mode = 'remote';
          this.remoteClient = testClient;
          this.storage.setItem(STORAGE_KEYS.API_URL, cleanUrl);
          if (cleanTripId) this.storage.setItem(STORAGE_KEYS.TRIP_ID, cleanTripId);
          else this.storage.removeItem(STORAGE_KEYS.TRIP_ID);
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
      this.state.tripId = cleanTripId;
      this.state.mode = 'remote';
      this.state.isDefaultSheet = Boolean(this.defaultApiUrl && cleanUrl === this.defaultApiUrl && !cleanTripId);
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
      if (cleanTripId) this.storage.setItem(STORAGE_KEYS.TRIP_ID, cleanTripId);
      else this.storage.removeItem(STORAGE_KEYS.TRIP_ID);
      this.demoClient.setTripId(cleanTripId);
      if (cleanPin) {
        this.storage.setItem(STORAGE_KEYS.PIN, cleanPin);
      } else {
        this.storage.removeItem(STORAGE_KEYS.PIN);
      }
      this._upsertSavedTripEntry({
        label: label || this.state.data.meta?.title || '',
        apiUrl: cleanUrl,
        tripId: cleanTripId
      });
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

  async addAndSwitchTripWorkspace({ label, apiUrl, tripId = '', pin = '' }) {
    const cleanUrl = String(apiUrl || '').trim() || this.defaultApiUrl;
    const cleanTripId = normalizeTripId(tripId);
    if (!isValidAppsScriptUrl(cleanUrl)) {
      return { ok: false, message: '올바른 Apps Script 웹 앱 URL을 입력해 주세요.' };
    }
    return this.connectRemote(cleanUrl, pin, { tripId: cleanTripId, label });
  }

  async switchTripWorkspace(workspaceId) {
    const target = (this.state.savedTrips || []).find((t) => t.id === workspaceId);
    if (!target) {
      return { ok: false, message: '저장된 여행을 찾을 수 없습니다.' };
    }
    return this.connectRemote(target.apiUrl, '', { tripId: target.tripId, label: target.label });
  }

  removeTripWorkspace(workspaceId) {
    const list = this.state.savedTrips || [];
    const target = list.find((t) => t.id === workspaceId);
    if (!target || target.isDefault) return false;
    this.state.savedTrips = list.filter((t) => t.id !== workspaceId);
    this._persistSavedTrips();
    this.emit();
    return true;
  }

  disconnectToDemo() {
    this.stopPolling();
    this.remoteClient = null;
    this.pendingWrites = 0;
    this.writeSeq += 1;
    this.state.mode = 'demo';
    this.state.apiUrl = '';
    this.state.tripId = '';
    this.state.isDefaultSheet = false;
    this.state.pin = '';
    this.state.pinProtected = false;
    this.state.pinRequired = false;
    this.state.pinError = '';
    this.state.rev = null;
    this.state.syncStatus = 'demo';
    this.demoClient.setTripId('');
    this.storage.removeItem(STORAGE_KEYS.API_URL);
    this.storage.removeItem(STORAGE_KEYS.TRIP_ID);
    this.storage.removeItem(STORAGE_KEYS.PIN);
    this.emit();
    return this.syncNow({ forceFull: true });
  }

  restoreDefaultSheet() {
    if (!this.defaultApiUrl) {
      return Promise.resolve({ ok: false, message: '기본 공유 시트 주소가 설정되어 있지 않습니다.' });
    }
    return this.connectRemote(this.defaultApiUrl, '', { tripId: '' });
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
      if (this.state.pinRequired || this.pendingWrites > 0) return;
      this.syncNow({ forceFull: false, silent: true });
    }, POLL_INTERVAL_MS);
  }

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  _resetPollTimerIfActive() {
    if (this.state.mode === 'remote' && this.pollTimer) {
      this.startPolling();
    }
  }

  async syncNow({ forceFull = false, silent = false } = {}) {
    if (this.pollInFlight) return { ok: true, skipped: true };
    if (silent && this.pendingWrites > 0) return { ok: true, skipped: true };

    this.pollInFlight = true;
    const reqWriteSeq = this.writeSeq;

    if (!silent && this.state.mode === 'remote' && this.pendingWrites === 0) {
      if (this.state.syncStatus !== 'syncing') {
        this.state.syncStatus = 'syncing';
        this.emit();
      }
    }

    try {
      const res = await this.client.getAll({
        since: forceFull ? '' : this.state.rev,
        user: this.state.userName,
        pin: this.state.pin
      });

      // Stale Poll 역전 원천 차단: 쓰기 진행 중이거나 그 사이 writeSeq가 증가했으면 응답을 절대 반영하지 않음
      if (this.pendingWrites > 0 || this.writeSeq !== reqWriteSeq) {
        return { ok: true, staleIgnored: true, rev: this.state.rev };
      }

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

      const currentRev = typeof this.state.rev === 'number' ? this.state.rev : null;
      const incomingRev = typeof res.rev === 'number' ? res.rev : null;

      // 서버가 구버전 rev를 돌려준 경우에도 역전 덮어쓰기 차단
      if (!forceFull && currentRev !== null && incomingRev !== null && incomingRev < currentRev) {
        return { ok: true, staleIgnored: true, rev: this.state.rev };
      }

      const nextSyncStatus = this.state.mode === 'remote' ? 'synced' : 'demo';
      const nextActiveUsers = Array.isArray(res.activeUsers) ? res.activeUsers : this.state.activeUsers;
      const nextPinProtected = Boolean(res.pinProtected);
      const dataChanged = !res.unchanged && Boolean(res.data);
      const usersChanged = !shallowArrayEqual(this.state.activeUsers, nextActiveUsers);
      const statusChanged =
        this.state.syncStatus !== nextSyncStatus ||
        this.state.pinProtected !== nextPinProtected ||
        this.state.pinRequired !== false ||
        Boolean(this.state.errorMessage);

      this.state.pinRequired = false;
      this.state.pinError = '';
      this.state.pinProtected = nextPinProtected;
      if (incomingRev !== null) {
        this.state.rev = currentRev !== null ? Math.max(currentRev, incomingRev) : incomingRev;
      }
      this.state.activeUsers = nextActiveUsers;
      if (dataChanged) {
        this.state.data = normalizeData(res.data);
        if (this.state.mode === 'remote' && this.state.apiUrl && this.state.data.meta?.title) {
          this._upsertSavedTripEntry({
            label: this.state.data.meta.title,
            apiUrl: this.state.apiUrl,
            tripId: this.state.tripId
          });
        }
      }
      this.state.syncStatus = nextSyncStatus;
      this.state.lastSyncedAt = new Date();
      this.state.errorMessage = '';

      // unchanged: true이고 UI 표시 변화가 없으면 불필요한 전체 DOM 리렌더 생략 (스크롤 흔들림 방지)
      if (dataChanged || statusChanged || usersChanged) {
        this.emit();
      }
      return res;
    } catch (err) {
      if (this.pendingWrites > 0 || this.writeSeq !== reqWriteSeq) {
        return { ok: true, staleIgnored: true };
      }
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
   * 0ms Optimistic Mutations with Stale Poll Protection & Rollback
   * =========================== */

  async _runMutation(fn, { onSuccess, onConflict, onRollback } = {}) {
    this.pendingWrites += 1;
    this.writeSeq += 1;
    const prevStatus = this.state.syncStatus;

    if (this.state.mode === 'remote') {
      this.state.syncStatus = 'saving';
    }
    // 낙관적 데이터 변경 + saving 배지를 동기(0ms)로 즉시 반영
    this.emit();

    try {
      const res = await fn();
      this.pendingWrites = Math.max(0, this.pendingWrites - 1);

      if (res && res.ok) {
        if (typeof res.rev === 'number') {
          this.state.rev = typeof this.state.rev === 'number'
            ? Math.max(this.state.rev, res.rev)
            : res.rev;
        }
        if (Array.isArray(res.activeUsers)) {
          this.state.activeUsers = res.activeUsers;
        }
        if (onSuccess) onSuccess(res);
        if (this.pendingWrites === 0) {
          this.state.syncStatus = this.state.mode === 'remote' ? 'synced' : 'demo';
        }
        this.state.lastSyncedAt = new Date();
        this.state.errorMessage = '';
        this._resetPollTimerIfActive();
        this.emit();
        return res;
      }

      if (res && res.conflict) {
        if (typeof res.rev === 'number') {
          this.state.rev = typeof this.state.rev === 'number'
            ? Math.max(this.state.rev, res.rev)
            : res.rev;
        }
        if (onConflict) onConflict(res);
        else if (onRollback) onRollback(res);
        if (this.pendingWrites === 0) {
          this.state.syncStatus = this.state.mode === 'remote' ? 'synced' : 'demo';
        }
        this.emit();
        return res;
      }

      if (onRollback) onRollback(res);
      if (res && res.pinRequired) {
        this.state.pinRequired = true;
        this.state.pinError = res.message || 'PIN이 필요합니다.';
      }
      if (this.pendingWrites === 0) {
        this.state.syncStatus = prevStatus === 'saving'
          ? (this.state.mode === 'remote' ? 'synced' : 'demo')
          : prevStatus;
      }
      this.emit();
      return res;
    } catch (err) {
      this.pendingWrites = Math.max(0, this.pendingWrites - 1);
      if (onRollback) onRollback(err);
      if (this.pendingWrites === 0) {
        this.state.syncStatus = this.state.mode === 'remote' ? 'offline' : 'demo';
      }
      this.state.errorMessage = err?.message || '저장 실패';
      this.emit();
      return { ok: false, error: 'NETWORK_ERROR', message: err?.message || '저장에 실패했습니다. 다시 시도해 주세요.' };
    }
  }

  async saveMeta(meta, { pinChanged = false } = {}) {
    const prevMeta = { ...(this.state.data.meta || {}) };
    const prevPinProtected = this.state.pinProtected;

    const nextDays = clampTripDays(
      meta && meta.days !== undefined ? meta.days : (prevMeta.days ?? DEFAULT_TRIP_DAYS)
    );
    const visibleNotice = meta && meta.notice !== undefined ? meta.notice : (prevMeta.notice || '');
    const wireNotice = encodeMetaNoticeWithDays(visibleNotice, nextDays);

    const wireMeta = {
      ...meta,
      days: nextDays,
      notice: wireNotice
    };

    const optimisticMeta = normalizeMeta({
      ...prevMeta,
      ...wireMeta,
      updatedBy: this.state.userName,
      updatedAt: new Date().toISOString()
    });
    this.state.data = { ...this.state.data, meta: optimisticMeta };
    if (this.state.ui.dayFilter !== 'all' && Number(this.state.ui.dayFilter) > nextDays) {
      this.state.ui = { ...this.state.ui, dayFilter: 'all' };
    }
    if (pinChanged) {
      this.state.pinProtected = Boolean(meta && meta.pin);
    }

    return this._runMutation(
      () => this.client.saveMeta({
        meta: wireMeta,
        pinChanged,
        user: this.state.userName,
        pin: this.state.pin
      }),
      {
        onSuccess: (res) => {
          if (res.meta) {
            this.state.data = { ...this.state.data, meta: normalizeMeta(res.meta) };
          }
          if (res.pinProtected !== undefined) {
            this.state.pinProtected = Boolean(res.pinProtected);
          }
          if (pinChanged) {
            const cleanPin = String(meta?.pin || '').trim();
            this.state.pin = cleanPin;
            this.state.pinError = '';
            if (cleanPin) this.storage.setItem(STORAGE_KEYS.PIN, cleanPin);
            else this.storage.removeItem(STORAGE_KEYS.PIN);
          }
        },
        onRollback: () => {
          this.state.data = { ...this.state.data, meta: prevMeta };
          this.state.pinProtected = prevPinProtected;
        }
      }
    );
  }

  async upsertSchedule(item, { expectedVersion, force = false } = {}) {
    const prevList = [...this.state.data.schedule];
    const existing = item.id ? prevList.find((s) => s.id === item.id) : null;
    const clientId = existing ? existing.id : (item.id || generateClientId('sch'));

    const resolvedDay = clampTripDays(
      item.day !== undefined ? item.day : (existing?.day ?? 1),
      1
    );
    const visibleMemo = item.memo !== undefined ? item.memo : (existing?.memo || '');
    const wireMemo = encodeScheduleMemoWithDay(visibleMemo, resolvedDay);

    const optimisticItem = normalizeScheduleItem({
      day: 1,
      time: '10:00',
      category: 'tour',
      status: 'confirmed',
      title: '',
      place: '',
      mapUrl: '',
      memo: '',
      version: 1,
      ...(existing || {}),
      ...item,
      day: resolvedDay,
      memo: wireMemo,
      id: clientId,
      updatedBy: this.state.userName,
      updatedAt: new Date().toISOString()
    });

    // 0ms 낙관적 반영
    this._mergeItem('schedule', optimisticItem, { silent: true });

    const payloadItem = {
      ...item,
      id: clientId,
      day: resolvedDay,
      memo: wireMemo
    };

    return this._runMutation(
      () => this.client.upsertSchedule({
        item: payloadItem,
        expectedVersion,
        force,
        user: this.state.userName,
        pin: this.state.pin
      }),
      {
        onSuccess: (res) => {
          if (res.item) {
            this._mergeItem('schedule', res.item, { replaceId: clientId, silent: true });
          }
        },
        onConflict: (res) => {
          if (res.latestItem) {
            this._mergeItem('schedule', res.latestItem, { replaceId: clientId, silent: true });
          } else {
            this.state.data = { ...this.state.data, schedule: prevList };
          }
        },
        onRollback: () => {
          this.state.data = { ...this.state.data, schedule: prevList };
        }
      }
    );
  }

  // 호환 별칭
  saveSchedule(item, opts) {
    return this.upsertSchedule(item, opts);
  }

  /**
   * 일정 확정 ↔ 후보 원탭 0ms 낙관적 토글
   */
  async toggleScheduleStatus(id) {
    const existing = this.state.data.schedule.find((s) => s.id === id);
    if (!existing) return { ok: false };
    const nextStatus = existing.status === 'confirmed' ? 'candidate' : 'confirmed';
    return this.upsertSchedule(
      { ...existing, status: nextStatus },
      { expectedVersion: existing.version }
    );
  }

  async deleteSchedule(id) {
    const prevList = [...this.state.data.schedule];
    this.state.data = { ...this.state.data, schedule: prevList.filter((s) => s.id !== id) };

    return this._runMutation(
      () => this.client.deleteSchedule({ id, user: this.state.userName, pin: this.state.pin }),
      {
        onRollback: () => {
          this.state.data = { ...this.state.data, schedule: prevList };
        }
      }
    );
  }

  async upsertRestaurant(item, { expectedVersion, force = false } = {}) {
    const prevList = [...this.state.data.restaurants];
    const existing = item.id ? prevList.find((r) => r.id === item.id) : null;
    const clientId = existing ? existing.id : (item.id || generateClientId('rest'));
    const optimisticVotes = existing
      ? [...(existing.votes || [])]
      : (item.autoVote ? [this.state.userName] : []);

    const optimisticItem = normalizeRestaurantItem({
      slot: 'place_food',
      name: '',
      menu: '',
      price: '',
      tags: [],
      mapUrl: '',
      memo: '',
      version: 1,
      ...(existing || {}),
      ...item,
      id: clientId,
      votes: optimisticVotes,
      updatedBy: this.state.userName,
      updatedAt: new Date().toISOString()
    });

    // 0ms 낙관적 반영
    this._mergeItem('restaurants', optimisticItem, { silent: true });

    const payloadItem = { ...item, id: clientId };

    return this._runMutation(
      () => this.client.upsertRestaurant({
        item: payloadItem,
        expectedVersion,
        force,
        user: this.state.userName,
        pin: this.state.pin
      }),
      {
        onSuccess: (res) => {
          if (res.item) {
            this._mergeItem('restaurants', res.item, { replaceId: clientId, silent: true });
          }
        },
        onConflict: (res) => {
          if (res.latestItem) {
            this._mergeItem('restaurants', res.latestItem, { replaceId: clientId, silent: true });
          } else {
            this.state.data = { ...this.state.data, restaurants: prevList };
          }
        },
        onRollback: () => {
          this.state.data = { ...this.state.data, restaurants: prevList };
        }
      }
    );
  }

  // 호환 별칭
  saveRestaurant(item, opts) {
    return this.upsertRestaurant(item, opts);
  }

  /**
   * 장소 투표 원탭 0ms 낙관적 토글 (서버에서는 락 내부 원자적 처리)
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

    this._mergeItem('restaurants', { ...existing, votes: optimisticVotes }, { silent: true });

    return this._runMutation(
      () => this.client.toggleVote({ id, user: me, pin: this.state.pin }),
      {
        onSuccess: (res) => {
          if (res.item) {
            this._mergeItem('restaurants', res.item, { silent: true });
          }
        },
        onRollback: () => {
          this._mergeItem('restaurants', snapshot, { silent: true });
        }
      }
    );
  }

  async deleteRestaurant(id) {
    const prevList = [...this.state.data.restaurants];
    this.state.data = { ...this.state.data, restaurants: prevList.filter((r) => r.id !== id) };

    return this._runMutation(
      () => this.client.deleteRestaurant({ id, user: this.state.userName, pin: this.state.pin }),
      {
        onRollback: () => {
          this.state.data = { ...this.state.data, restaurants: prevList };
        }
      }
    );
  }

  async promoteRestaurantToSchedule({ restaurantId, day, time, title, memo }) {
    const prevSchedule = [...this.state.data.schedule];
    const rest = this.state.data.restaurants.find((r) => r.id === restaurantId);
    const tempId = generateClientId('sch');
    const resolvedDay = clampTripDays(day || 1, 1);
    const rawMemo = memo !== undefined ? memo : (rest?.memo || '');
    const wireMemo = encodeScheduleMemoWithDay(rawMemo, resolvedDay);

    if (rest) {
      const optimisticSchedule = normalizeScheduleItem({
        id: tempId,
        day: resolvedDay,
        time: time || '12:30',
        category: rest.slot === 'cafe' || rest.slot === 'place_cafe' ? 'cafe' : 'meal',
        status: 'confirmed',
        title: title || rest.name,
        place: rest.name,
        mapUrl: rest.mapUrl || '',
        memo: wireMemo,
        version: 1,
        updatedBy: this.state.userName,
        updatedAt: new Date().toISOString()
      });
      this._mergeItem('schedule', optimisticSchedule, { silent: true });
    }

    return this._runMutation(
      () => this.client.promoteRestaurantToSchedule({
        restaurantId,
        day: resolvedDay,
        time,
        title,
        memo: wireMemo,
        user: this.state.userName,
        pin: this.state.pin
      }),
      {
        onSuccess: (res) => {
          if (res.item) {
            this._mergeItem('schedule', res.item, { replaceId: tempId, silent: true });
          }
        },
        onRollback: () => {
          this.state.data = { ...this.state.data, schedule: prevSchedule };
        }
      }
    );
  }

  async upsertChecklist(item, { expectedVersion, force = false } = {}) {
    const prevList = [...this.state.data.checklist];
    const existing = item.id ? prevList.find((c) => c.id === item.id) : null;
    const clientId = existing ? existing.id : (item.id || generateClientId('chk'));

    const optimisticItem = {
      category: 'memo',
      text: '',
      checked: false,
      checkedBy: '',
      version: 1,
      ...(existing || {}),
      ...item,
      id: clientId,
      updatedBy: this.state.userName,
      updatedAt: new Date().toISOString()
    };

    // 0ms 낙관적 반영
    this._mergeItem('checklist', optimisticItem, { silent: true });

    const payloadItem = { ...item, id: clientId };

    return this._runMutation(
      () => this.client.upsertChecklist({
        item: payloadItem,
        expectedVersion,
        force,
        user: this.state.userName,
        pin: this.state.pin
      }),
      {
        onSuccess: (res) => {
          if (res.item) {
            this._mergeItem('checklist', res.item, { replaceId: clientId, silent: true });
          }
        },
        onConflict: (res) => {
          if (res.latestItem) {
            this._mergeItem('checklist', res.latestItem, { replaceId: clientId, silent: true });
          } else {
            this.state.data = { ...this.state.data, checklist: prevList };
          }
        },
        onRollback: () => {
          this.state.data = { ...this.state.data, checklist: prevList };
        }
      }
    );
  }

  // 호환 별칭
  saveChecklist(item, opts) {
    return this.upsertChecklist(item, opts);
  }

  /**
   * 체크리스트 원탭 0ms 낙관적 토글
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
    }, { silent: true });

    return this._runMutation(
      () => this.client.toggleChecklist({ id, checked: nextChecked, user: me, pin: this.state.pin }),
      {
        onSuccess: (res) => {
          if (res.item) {
            this._mergeItem('checklist', res.item, { silent: true });
          }
        },
        onRollback: () => {
          this._mergeItem('checklist', snapshot, { silent: true });
        }
      }
    );
  }

  async deleteChecklist(id) {
    const prevList = [...this.state.data.checklist];
    this.state.data = { ...this.state.data, checklist: prevList.filter((c) => c.id !== id) };

    return this._runMutation(
      () => this.client.deleteChecklist({ id, user: this.state.userName, pin: this.state.pin }),
      {
        onRollback: () => {
          this.state.data = { ...this.state.data, checklist: prevList };
        }
      }
    );
  }

  _mergeItem(collection, item, { replaceId = null, silent = false } = {}) {
    const normalizedItem = collection === 'schedule'
      ? normalizeScheduleItem(item)
      : collection === 'restaurants'
        ? normalizeRestaurantItem(item)
        : item;
    let list = [...(this.state.data[collection] || [])];
    if (replaceId && replaceId !== normalizedItem.id) {
      list = list.filter((x) => x.id !== replaceId);
    }
    const idx = list.findIndex((x) => x.id === normalizedItem.id);
    if (idx >= 0) {
      list[idx] = normalizedItem;
    } else {
      list.push(normalizedItem);
    }
    this.state.data = { ...this.state.data, [collection]: list };
    if (!silent) {
      this.emit();
    }
  }
}

function normalizeMeta(rawMeta) {
  const m = rawMeta || {};
  const parsed = parseMetaNoticeAndDays(m.notice, m.days);
  return {
    title: m.title || APP_NAME,
    startDate: normalizeDate(m.startDate),
    days: parsed.days,
    notice: parsed.notice,
    updatedAt: m.updatedAt || '',
    updatedBy: m.updatedBy || ''
  };
}

function normalizeScheduleItem(item) {
  if (!item) return item;
  const parsed = parseScheduleMemoAndDay(item.memo, item.day);
  return {
    ...item,
    day: parsed.day,
    memo: parsed.memo,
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
