/**
 * 앱 진입점 (부트스트랩, 이벤트 위임, Apple 뒤로가기, 스크롤 컴팩트 헤더, 실시간 동기화)
 */

import { TripStore, resolveBackNavigation } from './store.js?v=17';
import {
  APP_NAME,
  DEFAULT_API_URL,
  DEFAULT_TRIP_DAYS,
  isFirebaseUrl,
  clampTripDays,
  calculateEndDate,
  calculateTripDaysFromRange,
  normalizeTime,
  normalizeDate,
  buildScheduleDraftFromPlace,
  getPlaceCategoryMeta,
  createMultiTapDetector
} from './constants.js?v=17';
import {
  STORAGE_KEYS,
  buildShareLink,
  isValidBackendUrl,
  normalizeTripId,
  parseMapShareText,
  inferPlaceCategory,
  extractFirstUrl,
  mergeAddressIntoMemo,
  hasAdminUrlTrigger,
  stripAdminFromUrl
} from './share.js?v=17';
import {
  renderApp,
  renderPlacesResults,
  renderPlacesMapShell,
  getFilteredPlaces,
  renderScheduleModal,
  renderRestaurantModal,
  renderChecklistEditModal,
  renderMetaModal,
  renderNicknameModal,
  renderConflictModal,
  renderPinPromptModal,
  renderAdminUnlockModal,
  showToast
} from './ui.js?v=17';
import { PlacesMapController } from './map.js?v=17';

const store = new TripStore();
const appRoot = document.getElementById('app');
const modalRoot = document.getElementById('modal-root');

let codeGsText = '';
let codeGsLoaded = false;
let pendingConflict = null;
let currentModalOpen = false;
let lastRenderedHtml = '';
let isComposing = false;
let pendingDeferredRender = false;
const adminTitleTapDetector = createMultiTapDetector({ requiredTaps: 5, windowMs: 2500 });

// Apple 스타일 뒤로가기 히스토리 상태 동기화 (종료 확인 팝업 없음)
let navDepth = 0;
let programmaticPopPending = false;
let programmaticPopTimer = null;
let pendingUrlAfterPop = '';

const placesMap = new PlacesMapController({
  onPreviewChange: () => {
    reconcileHistoryDepth();
  }
});

function initHistoryBase() {
  try {
    history.replaceState({ ftpNav: true, depth: 0 }, '', window.location.href);
  } catch {
    // ignore restricted history environments
  }
}

function computeTargetNavDepth() {
  let depth = 0;
  const { activeTab, placeViewMode } = store.state.ui;
  if (activeTab !== 'schedule') depth += 1;
  if (activeTab === 'restaurants' && placeViewMode === 'map') {
    depth += 1;
    if (placesMap.hasOpenPreview()) depth += 1;
  }
  if (currentModalOpen && !store.state.pinRequired) {
    depth += 1;
  }
  return depth;
}

function reconcileHistoryDepth() {
  const target = computeTargetNavDepth();
  if (target > navDepth) {
    while (navDepth < target) {
      navDepth += 1;
      try {
        history.pushState({ ftpNav: true, depth: navDepth }, '', window.location.href);
      } catch {
        break;
      }
    }
  } else if (target < navDepth) {
    const delta = navDepth - target;
    navDepth = target;
    programmaticPopPending = true;
    clearTimeout(programmaticPopTimer);
    programmaticPopTimer = setTimeout(() => {
      programmaticPopPending = false;
      if (pendingUrlAfterPop) {
        const targetUrl = pendingUrlAfterPop;
        pendingUrlAfterPop = '';
        replaceUrlPreservingHistory(targetUrl);
      }
    }, 450);
    try {
      history.go(-delta);
    } catch {
      programmaticPopPending = false;
    }
  }
}

function replaceUrlPreservingHistory(nextUrl) {
  if (programmaticPopPending) {
    pendingUrlAfterPop = nextUrl;
  }
  try {
    history.replaceState(history.state || { ftpNav: true, depth: navDepth }, '', nextUrl);
  } catch {
    // ignore
  }
}

function getTripMetaContext() {
  const meta = store.state.data?.meta || {};
  return {
    tripDays: clampTripDays(meta.days ?? DEFAULT_TRIP_DAYS),
    startDate: normalizeDate(meta.startDate)
  };
}

async function loadCodeGsSource() {
  if (codeGsLoaded) return codeGsText;
  try {
    const res = await fetch('./apps-script/Code.gs', { cache: 'no-store' });
    if (res.ok) {
      codeGsText = await res.text();
      codeGsLoaded = true;
      const pre = document.getElementById('code-gs-preview');
      if (pre) pre.textContent = codeGsText;
      return codeGsText;
    }
  } catch {
    // fallback handled below
  }
  codeGsText = '// apps-script/Code.gs 파일을 불러오지 못했습니다. 저장소의 apps-script/Code.gs 파일을 직접 확인해 주세요.';
  codeGsLoaded = true;
  const pre = document.getElementById('code-gs-preview');
  if (pre) pre.textContent = codeGsText;
  return codeGsText;
}

/**
 * 지도 모드에서 검색 결과 카운트 배너만 안전하게 갱신 (지도 캔버스 DOM 보존)
 */
function syncMapSearchCountBanner(filteredCount) {
  const region = document.getElementById('places-results-region');
  if (!region) return;
  const q = String(store.state.ui.placeSearch || '').trim();
  const existing = region.querySelector('[data-testid="places-search-count"]');
  if (q) {
    const html = `검색 결과 <strong>${filteredCount}곳</strong>`;
    if (existing) {
      existing.innerHTML = html;
    } else {
      const div = document.createElement('div');
      div.className = 'places-search-meta';
      div.setAttribute('data-testid', 'places-search-count');
      div.innerHTML = html;
      region.prepend(div);
    }
  } else if (existing) {
    existing.remove();
  }
}

/**
 * 검색 <input> DOM을 절대 교체하지 않고 결과 리스트(#places-results-region)와 지우기 버튼만 부분 업데이트
 */
function updatePlacesResultsOnly() {
  const region = document.getElementById('places-results-region');
  const clearBtn = appRoot.querySelector('[data-action="clear-place-search"]');
  if (clearBtn) {
    const hasText = Boolean(String(store.state.ui.placeSearch || '').trim());
    clearBtn.hidden = !hasText;
    clearBtn.classList.toggle('is-visible', hasText);
  }

  if (store.state.ui.placeViewMode === 'map' && placesMap.isMountedIn(appRoot)) {
    const filtered = getFilteredPlaces(store.state);
    syncMapSearchCountBanner(filtered.length);
    placesMap.sync(store.state, filtered);
    return;
  }

  if (region) {
    region.innerHTML = renderPlacesResults(store.state);
  }
}

/**
 * 지도 모드가 이미 마운트된 상태에서 백그라운드 폴링·필터·투표 변경 시
 * 지도 캔버스와 검색 <input> DOM을 파괴하지 않고 주변 크롬과 핀만 외과적으로 동기화
 */
function patchMountedPlacesMapChrome(nextHtml) {
  const temp = document.createElement('div');
  temp.innerHTML = nextHtml;

  const currHeader = appRoot.querySelector('.top-header');
  const nextHeader = temp.querySelector('.top-header');
  if (currHeader && nextHeader && currHeader.innerHTML !== nextHeader.innerHTML) {
    currHeader.innerHTML = nextHeader.innerHTML;
  }

  const currNick = appRoot.querySelector('.nickname-bar');
  const nextNick = temp.querySelector('.nickname-bar');
  if (currNick && !nextNick) {
    currNick.remove();
  } else if (!currNick && nextNick && currHeader) {
    currHeader.insertAdjacentElement('afterend', nextNick);
  } else if (currNick && nextNick && currNick.innerHTML !== nextNick.innerHTML) {
    const activeNickInput = document.activeElement?.closest?.('[data-form="inline-nickname"]');
    if (!activeNickInput) {
      currNick.innerHTML = nextNick.innerHTML;
    }
  }

  const currBanner = appRoot.querySelector('.banner-wrap');
  const nextBanner = temp.querySelector('.banner-wrap');
  if (currBanner && nextBanner && currBanner.innerHTML !== nextBanner.innerHTML) {
    currBanner.innerHTML = nextBanner.innerHTML;
  }

  const currTabs = appRoot.querySelector('.desktop-tabs');
  const nextTabs = temp.querySelector('.desktop-tabs');
  if (currTabs && nextTabs && currTabs.innerHTML !== nextTabs.innerHTML) {
    currTabs.innerHTML = nextTabs.innerHTML;
  }

  const currPills = appRoot.querySelector('.places-cat-toolbar .filter-pills');
  const nextPills = temp.querySelector('.places-cat-toolbar .filter-pills');
  if (currPills && nextPills && currPills.innerHTML !== nextPills.innerHTML) {
    const prevLeft = currPills.scrollLeft;
    currPills.innerHTML = nextPills.innerHTML;
    currPills.scrollLeft = prevLeft;
  }

  const currUnsched = appRoot.querySelector('[data-action="toggle-unscheduled-only"]');
  const nextUnsched = temp.querySelector('[data-action="toggle-unscheduled-only"]');
  if (currUnsched && nextUnsched) {
    currUnsched.className = nextUnsched.className;
    currUnsched.innerHTML = nextUnsched.innerHTML;
  }

  const currSearch = appRoot.querySelector('[data-action-input="place-search"]');
  const nextSearch = temp.querySelector('[data-action-input="place-search"]');
  if (currSearch && nextSearch) {
    const nextPh = nextSearch.getAttribute('placeholder') || '';
    if (currSearch.getAttribute('placeholder') !== nextPh) {
      currSearch.setAttribute('placeholder', nextPh);
    }
  }

  const filtered = getFilteredPlaces(store.state);
  syncMapSearchCountBanner(filtered.length);
  placesMap.sync(store.state, filtered);
}

function syncDocumentTitle() {
  const tripTitle = String(store.state.data?.meta?.title || '').trim();
  const nextTitle = tripTitle && tripTitle !== APP_NAME ? `${tripTitle} · ${APP_NAME}` : APP_NAME;
  if (document.title !== nextTitle) {
    document.title = nextTitle;
  }
}

function syncPinModalState() {
  syncDocumentTitle();
  if (store.state.pinRequired && !currentModalOpen) {
    openModal(renderPinPromptModal(store.state.pinError), { pushHistory: false });
  } else if (!store.state.pinRequired && modalRoot.querySelector('[data-form="submit-pin"]')) {
    closeModal({ fromPopstate: true });
  }
}

function render() {
  if (isComposing) {
    pendingDeferredRender = true;
    return;
  }
  pendingDeferredRender = false;

  const activeEl = document.activeElement;
  const isPlaceSearch = Boolean(activeEl?.matches?.('[data-action-input="place-search"]'));
  const isPlacesMapActive =
    store.state.ui.activeTab === 'restaurants' &&
    store.state.ui.placeViewMode === 'map';

  if (isPlacesMapActive && placesMap.isMountedIn(appRoot)) {
    const nextHtml = renderApp(store.state, { codeGsText, codeGsLoaded });
    patchMountedPlacesMapChrome(nextHtml);
    lastRenderedHtml = nextHtml;
    syncPinModalState();
    return;
  }

  if (isPlaceSearch && store.state.ui.activeTab === 'restaurants' && document.getElementById('places-results-region')) {
    updatePlacesResultsOnly();
    const nextHtml = renderApp(store.state, { codeGsText, codeGsLoaded });
    const temp = document.createElement('div');
    temp.innerHTML = nextHtml;
    const nextSyncEl = temp.querySelector('[data-testid="sync-status"]');
    const currSyncEl = appRoot.querySelector('[data-testid="sync-status"]');
    if (nextSyncEl && currSyncEl) {
      currSyncEl.className = nextSyncEl.className;
      currSyncEl.innerHTML = nextSyncEl.innerHTML;
    }
    const nextPresEl = temp.querySelector('[data-testid="presence-pill"]');
    const currPresEl = appRoot.querySelector('[data-testid="presence-pill"]');
    if (nextPresEl && currPresEl) {
      currPresEl.textContent = nextPresEl.textContent;
    }
    syncPinModalState();
    return;
  }

  const nextHtml = renderApp(store.state, { codeGsText, codeGsLoaded });

  if (nextHtml !== lastRenderedHtml) {
    if (!isPlacesMapActive && placesMap.map) {
      placesMap.unmount({ preserveView: true });
    }

    const prevScrollY = window.scrollY;
    const prevHorizontalScrolls = Array.from(
      appRoot.querySelectorAll('.filter-pills, .segmented-control')
    ).map((el) => el.scrollLeft);

    const activeForm = activeEl?.closest?.('[data-form="quick-checklist"], [data-form="inline-nickname"]');
    const savedInputValue = activeForm ? activeEl.value : null;
    const savedInputName = activeForm ? activeEl.name : null;
    const savedFormType = activeForm ? activeForm.getAttribute('data-form') : null;

    appRoot.innerHTML = nextHtml;
    lastRenderedHtml = nextHtml;

    const nextHorizontalEls = appRoot.querySelectorAll('.filter-pills, .segmented-control');
    nextHorizontalEls.forEach((el, idx) => {
      if (prevHorizontalScrolls[idx]) {
        el.scrollLeft = prevHorizontalScrolls[idx];
      }
    });

    if (!currentModalOpen && Math.abs(window.scrollY - prevScrollY) > 1) {
      window.scrollTo({ top: prevScrollY, behavior: 'instant' });
    }

    if (savedFormType && savedInputName) {
      const restored = appRoot.querySelector(`[data-form="${savedFormType}"] [name="${savedInputName}"]`);
      if (restored && savedInputValue !== null) {
        restored.value = savedInputValue;
        restored.focus({ preventScroll: true });
      }
    }
  }

  if (isPlacesMapActive) {
    const region = document.getElementById('places-results-region');
    if (region) {
      placesMap.mount(region, store.state, getFilteredPlaces(store.state));
    }
  }

  syncPinModalState();
}

function openModal(html, { pushHistory = true } = {}) {
  currentModalOpen = true;
  document.body.classList.add('modal-open');
  modalRoot.innerHTML = html;
  const focusTarget = modalRoot.querySelector('[autofocus]');
  if (focusTarget) {
    setTimeout(() => focusTarget.focus({ preventScroll: true }), 40);
  }
  if (pushHistory) {
    reconcileHistoryDepth();
  }
}

function closeModal({ fromPopstate = false } = {}) {
  if (!currentModalOpen) return;
  currentModalOpen = false;
  pendingConflict = null;
  document.body.classList.remove('modal-open');
  modalRoot.innerHTML = '';
  if (!fromPopstate) {
    reconcileHistoryDepth();
  }
}

function switchPlaceView(view, { fromPopstate = false, focusPlaceId = '' } = {}) {
  const nextView = view === 'map' ? 'map' : 'list';
  const changed = store.state.ui.placeViewMode !== nextView;

  if (nextView === 'list') {
    placesMap.closePreview({ silent: true });
  }

  if (changed) {
    store.setUI({ placeViewMode: nextView }, { silent: true });
    document.body.classList.remove('header-compact');

    appRoot.querySelectorAll('[data-action="switch-place-view"]').forEach((btn) => {
      const isTarget = btn.getAttribute('data-view') === nextView;
      btn.classList.toggle('active', isTarget);
      btn.setAttribute('aria-selected', isTarget ? 'true' : 'false');
    });

    const sortControl = appRoot.querySelector('.places-sort-segmented');
    if (sortControl) {
      sortControl.hidden = nextView === 'map';
    }

    const region = document.getElementById('places-results-region');
    if (region) {
      if (nextView === 'map') {
        region.innerHTML = renderPlacesMapShell(store.state);
        if (focusPlaceId) {
          placesMap.focusPlaceById(focusPlaceId);
        }
        placesMap.mount(region, store.state, getFilteredPlaces(store.state));
      } else {
        placesMap.unmount({ preserveView: true });
        region.innerHTML = renderPlacesResults(store.state);
      }
    }
    lastRenderedHtml = '';
  } else if (nextView === 'map' && focusPlaceId) {
    placesMap.focusPlaceById(focusPlaceId);
  }

  if (!fromPopstate) {
    reconcileHistoryDepth();
  }
}

function switchTab(tab, { fromPopstate = false } = {}) {
  const safeTab = tab === 'setup' && !store.state.isAdmin ? 'schedule' : tab;
  if (store.state.ui.activeTab === safeTab) {
    document.body.classList.remove('header-compact');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }

  if (store.state.ui.activeTab === 'restaurants' && store.state.ui.placeViewMode === 'map') {
    placesMap.closePreview({ silent: true });
  }

  document.body.classList.remove('header-compact');
  store.setUI({ activeTab: safeTab });
  if (safeTab === 'setup' && !codeGsLoaded) {
    loadCodeGsSource();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (!fromPopstate) {
    reconcileHistoryDepth();
  }
}

function handleAdminEntryTrigger({ fromUrl = false } = {}) {
  if (fromUrl) {
    const cleanedUrl = stripAdminFromUrl(window.location.href);
    if (cleanedUrl && cleanedUrl !== window.location.href) {
      replaceUrlPreservingHistory(cleanedUrl);
    }
  }
  if (store.state.isAdmin) {
    switchTab('setup');
    return;
  }
  if (store.state.pinRequired) {
    return;
  }
  openModal(renderAdminUnlockModal('', { remember: true }));
}

function triggerVotePopAnimation(placeId) {
  requestAnimationFrame(() => {
    const selector = `[data-action="toggle-vote"][data-id="${CSS.escape(placeId)}"]`;
    document.querySelectorAll(selector).forEach((btn) => {
      btn.classList.remove('is-popping');
      void btn.offsetWidth;
      btn.classList.add('is-popping');
      setTimeout(() => btn.classList.remove('is-popping'), 380);
    });
  });
}

async function copyToClipboard(text, successMsg) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast(successMsg, 'success');
  } catch {
    showToast('복사에 실패했어요. 직접 선택해서 복사해 주세요.', 'error');
  }
}

function getMapAutoAddPref() {
  try {
    return localStorage.getItem(STORAGE_KEYS.MAP_AUTO_ADD) === '1';
  } catch {
    return false;
  }
}

function setMapAutoAddPref(enabled) {
  try {
    localStorage.setItem(STORAGE_KEYS.MAP_AUTO_ADD, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

function applyMapShareToForm(form, rawText, { clearPasteBox = true } = {}) {
  const parsed = parseMapShareText(rawText);
  if (!parsed.isMapShare) return false;

  const isRestaurant = form.getAttribute('data-form') === 'save-restaurant';
  const isEdit = Boolean(form.querySelector('input[name="id"]')?.value?.trim());
  const placeInput = form.querySelector(isRestaurant ? 'input[name="name"]' : 'input[name="place"]');
  const titleInput = !isRestaurant ? form.querySelector('input[name="title"]') : null;
  const slotSelect = isRestaurant ? form.querySelector('select[name="slot"]') : null;
  const schCatSelect = !isRestaurant ? form.querySelector('select[name="category"]') : null;
  const mapInput = form.querySelector('input[name="mapUrl"]');
  const memoInput = form.querySelector('textarea[name="memo"]');
  const pasteBox = form.querySelector('[data-map-paste-box="1"]');
  const statusEl = form.querySelector('[data-map-paste-status="1"]');
  const previewEl = form.querySelector('[data-map-paste-preview="1"]');
  const quickSubmitBtn = form.querySelector('[data-action="quick-submit-pasted-place"]');
  const autoAddToggle = form.querySelector('[data-map-auto-add="1"]');

  const filledParts = [];
  if (parsed.placeName && placeInput) {
    placeInput.value = parsed.placeName;
    filledParts.push('장소 이름');
  }
  if (!isRestaurant && parsed.placeName && titleInput && !titleInput.value.trim()) {
    titleInput.value = parsed.placeName;
    filledParts.push('일정 제목');
  }

  let inferredCatMeta = null;
  if (parsed.placeName || parsed.address) {
    const inferredSlot = inferPlaceCategory(parsed.placeName, parsed.address);
    inferredCatMeta = getPlaceCategoryMeta(inferredSlot);
    if (isRestaurant && slotSelect && !isEdit && form.dataset.slotManual !== '1') {
      slotSelect.value = inferredSlot;
      filledParts.push(`분류(${inferredCatMeta.label})`);
    } else if (!isRestaurant && schCatSelect && !isEdit && form.dataset.catManual !== '1') {
      schCatSelect.value = inferredCatMeta.scheduleCategory;
      filledParts.push(`분류(${inferredCatMeta.label})`);
    }
  }

  if (parsed.address && memoInput) {
    memoInput.value = mergeAddressIntoMemo(memoInput.value, parsed.address);
    filledParts.push('주소');
  }
  if (parsed.mapUrl && mapInput) {
    mapInput.value = parsed.mapUrl;
    filledParts.push('링크');
  }

  if (clearPasteBox && pasteBox) {
    pasteBox.value = '';
  }

  if (previewEl && (parsed.placeName || parsed.address)) {
    const summaryParts = [];
    if (parsed.placeName) summaryParts.push(parsed.placeName);
    if (inferredCatMeta) summaryParts.push(inferredCatMeta.label);
    if (parsed.address) summaryParts.push(parsed.address);
    previewEl.textContent = summaryParts.join(' · ');
    previewEl.classList.add('is-visible');
  }

  const label = filledParts.length > 0 ? filledParts.join('·') : '지도 정보';
  if (statusEl) {
    statusEl.textContent = `${label} 자동 입력 완료`;
    statusEl.classList.add('is-visible');
  }

  if (isRestaurant && !isEdit && parsed.placeName) {
    if (autoAddToggle?.checked) {
      form.dataset.autoAdded = '1';
      form.requestSubmit();
      return true;
    }
    if (quickSubmitBtn) {
      quickSubmitBtn.hidden = false;
    }
  }

  showToast(`${label} 자동 입력 완료`, 'success');
  return true;
}

/* ===========================
 * Apple-Style Back Navigation (popstate)
 * =========================== */

window.addEventListener('popstate', () => {
  if (programmaticPopPending) {
    programmaticPopPending = false;
    clearTimeout(programmaticPopTimer);
    if (pendingUrlAfterPop) {
      const targetUrl = pendingUrlAfterPop;
      pendingUrlAfterPop = '';
      replaceUrlPreservingHistory(targetUrl);
    }
    return;
  }

  navDepth = Math.max(0, navDepth - 1);

  const action = resolveBackNavigation({
    modalOpen: currentModalOpen,
    pinRequired: store.state.pinRequired,
    activeTab: store.state.ui.activeTab,
    placeViewMode: store.state.ui.placeViewMode,
    mapPreviewOpen: placesMap.hasOpenPreview()
  });

  switch (action) {
    case 'close-modal':
      closeModal({ fromPopstate: true });
      break;
    case 'close-map-preview':
      placesMap.closePreview({ silent: true });
      break;
    case 'exit-map-view':
      switchPlaceView('list', { fromPopstate: true });
      break;
    case 'go-home-tab':
      switchTab('schedule', { fromPopstate: true });
      break;
    default:
      // 홈 탭 + 모달 없음 -> 네이티브 뒤로가기 허용 (종료 팝업 없음)
      break;
  }
});

/* ===========================
 * Scroll-Aware Compact Header (Zero Jitter)
 * =========================== */

let lastScrollY = 0;
let scrollTicking = false;

window.addEventListener('scroll', () => {
  if (scrollTicking) return;
  scrollTicking = true;
  requestAnimationFrame(() => {
    scrollTicking = false;
    const y = window.scrollY || 0;
    const scrollableDistance = document.documentElement.scrollHeight - window.innerHeight;
    const isMapMode = store.state.ui.activeTab === 'restaurants' && store.state.ui.placeViewMode === 'map';

    if (isMapMode || scrollableDistance < 140) {
      document.body.classList.remove('header-compact');
      lastScrollY = y;
      return;
    }

    if (y <= 20) {
      document.body.classList.remove('header-compact');
    } else if (y > 60 && y - lastScrollY > 6) {
      document.body.classList.add('header-compact');
    } else if (lastScrollY - y > 18) {
      document.body.classList.remove('header-compact');
    }
    lastScrollY = y;
  });
}, { passive: true });

/* ===========================
 * Click Event Delegation
 * =========================== */

document.addEventListener('click', async (event) => {
  const stopEl = event.target.closest('[data-stop-prop="1"]');
  const actionEl = event.target.closest('[data-action]');

  if (event.target.matches('[data-modal-backdrop="1"]')) {
    closeModal();
    return;
  }

  if (!actionEl) return;

  if (stopEl && stopEl.tagName === 'A') {
    return;
  }

  const action = actionEl.getAttribute('data-action');
  if (stopEl) {
    event.stopPropagation();
  }

  switch (action) {
    case 'switch-tab': {
      const tab = actionEl.getAttribute('data-tab');
      switchTab(tab);
      break;
    }

    case 'quick-add': {
      const activeTab = store.state.ui.activeTab;
      if (activeTab === 'restaurants') {
        openModal(renderRestaurantModal(null, store.state.ui.slotFilter, { autoAdd: getMapAutoAddPref() }));
      } else if (activeTab === 'checklist') {
        const input = appRoot.querySelector('[data-form="quick-checklist"] input[name="text"]');
        if (input) {
          input.scrollIntoView({ behavior: 'smooth', block: 'center' });
          setTimeout(() => input.focus({ preventScroll: true }), 120);
        }
      } else {
        const { tripDays, startDate } = getTripMetaContext();
        const day = store.state.ui.dayFilter === 'all' ? 1 : Number(store.state.ui.dayFilter) || 1;
        openModal(renderScheduleModal(null, day, tripDays, startDate));
      }
      break;
    }

    case 'filter-day': {
      const day = actionEl.getAttribute('data-day');
      store.setUI({ dayFilter: day === 'all' ? 'all' : Number(day) });
      break;
    }

    case 'switch-place-view': {
      const view = actionEl.getAttribute('data-view') === 'map' ? 'map' : 'list';
      switchPlaceView(view);
      break;
    }

    case 'focus-place-on-map': {
      const id = actionEl.getAttribute('data-id');
      if (!id) break;
      switchPlaceView('map', { focusPlaceId: id });
      requestAnimationFrame(() => {
        const frame = document.querySelector('.places-map-frame') || document.getElementById('places-results-region');
        if (frame) {
          frame.scrollIntoView({
            behavior: 'smooth',
            block: window.innerWidth < 768 ? 'end' : 'nearest'
          });
        }
      });
      break;
    }

    case 'map-fit-bounds': {
      placesMap.fitAllBounds({ animate: true });
      break;
    }

    case 'map-toggle-route': {
      const isOn = placesMap.toggleRoute();
      showToast(isOn ? '일차별 동선을 지도에 표시했어요.' : '동선 표시를 껐어요.', 'default');
      break;
    }

    case 'map-close-preview': {
      placesMap.closePreview();
      break;
    }

    case 'map-toggle-unlocated': {
      placesMap.toggleUnlocatedPanel();
      break;
    }

    case 'filter-slot': {
      store.setUI({ slotFilter: actionEl.getAttribute('data-slot') });
      break;
    }

    case 'sort-restaurants': {
      store.setUI({ restaurantSort: actionEl.getAttribute('data-sort') });
      break;
    }

    case 'toggle-unscheduled-only': {
      store.setUI({ onlyUnscheduled: !store.state.ui.onlyUnscheduled });
      break;
    }

    case 'clear-place-search': {
      const searchInput = appRoot.querySelector('[data-action-input="place-search"]');
      if (searchInput) {
        searchInput.value = '';
      }
      store.setUI({ placeSearch: '' }, { silent: true });
      updatePlacesResultsOnly();
      if (searchInput) {
        searchInput.focus({ preventScroll: true });
      }
      break;
    }

    case 'filter-checklist': {
      store.setUI({ checklistFilter: actionEl.getAttribute('data-category') });
      break;
    }

    case 'pick-nickname': {
      const name = actionEl.getAttribute('data-name');
      store.setUserName(name, { hideBar: true });
      showToast(`'${name}'님으로 설정했어요.`, 'success');
      break;
    }

    case 'pick-nickname-modal': {
      const name = actionEl.getAttribute('data-name');
      store.setUserName(name, { hideBar: true });
      closeModal();
      showToast(`'${name}'님으로 변경했어요.`, 'success');
      break;
    }

    case 'dismiss-nickname-bar': {
      store.dismissNicknameBar();
      break;
    }

    case 'open-nickname-modal': {
      openModal(renderNicknameModal(store.state.userName));
      break;
    }

    case 'open-meta-modal': {
      openModal(renderMetaModal(store.state.data.meta));
      break;
    }

    case 'admin-title-tap': {
      if (adminTitleTapDetector.tap()) {
        handleAdminEntryTrigger({ fromUrl: false });
      }
      break;
    }

    case 'open-admin-modal': {
      handleAdminEntryTrigger({ fromUrl: false });
      break;
    }

    case 'exit-admin-mode': {
      store.exitAdmin();
      document.body.classList.remove('header-compact');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      reconcileHistoryDepth();
      showToast('관리자 모드를 종료했어요', 'default');
      break;
    }

    case 'refresh-now': {
      const res = await store.syncNow({ forceFull: true });
      if (res && res.ok) showToast('최신 내용으로 동기화했어요.', 'success');
      break;
    }

    case 'copy-share-link': {
      const url = buildShareLink(
        window.location.href,
        store.state.apiUrl,
        store.state.defaultApiUrl || DEFAULT_API_URL,
        store.state.tripId || ''
      );
      const msg = store.state.mode === 'remote'
        ? '가족 공유 링크를 복사했어요.'
        : '현재 앱 주소를 복사했어요. (실시간 공유는 백엔드 연동 후 가능)';
      await copyToClipboard(url, msg);
      break;
    }

    case 'switch-trip-workspace': {
      const id = actionEl.getAttribute('data-id');
      showToast('여행 데이터를 전환하는 중...', 'default');
      const res = await store.switchTripWorkspace(id);
      if (res?.ok) {
        placesMap.resetForTripSwitch();
        const nextUrl = buildShareLink(
          window.location.href,
          store.state.apiUrl,
          store.state.defaultApiUrl || DEFAULT_API_URL,
          store.state.tripId || ''
        );
        showToast('선택한 여행으로 전환했어요.', 'success');
        switchTab('schedule');
        replaceUrlPreservingHistory(nextUrl);
      } else if (res?.pinRequired) {
        openModal(renderPinPromptModal(res.message), { pushHistory: false });
      } else {
        showToast(res?.message || '여행 전환에 실패했어요.', 'error');
      }
      break;
    }

    case 'copy-trip-link': {
      const id = actionEl.getAttribute('data-id');
      const trip = (store.state.savedTrips || []).find((t) => t.id === id);
      if (!trip) break;
      const url = buildShareLink(
        window.location.href,
        trip.apiUrl,
        store.state.defaultApiUrl || DEFAULT_API_URL,
        trip.tripId || ''
      );
      await copyToClipboard(url, `'${trip.label}' 공유 링크를 복사했어요.`);
      break;
    }

    case 'remove-trip-workspace': {
      const id = actionEl.getAttribute('data-id');
      if (store.removeTripWorkspace(id)) {
        showToast('저장된 여행 목록에서 제거했어요.', 'success');
      }
      break;
    }

    case 'open-schedule-modal': {
      const day = Number(actionEl.getAttribute('data-day')) || 1;
      const { tripDays, startDate } = getTripMetaContext();
      openModal(renderScheduleModal(null, day, tripDays, startDate));
      break;
    }

    case 'edit-schedule': {
      const id = actionEl.getAttribute('data-id');
      const item = store.state.data.schedule.find((s) => s.id === id);
      if (item) {
        const { tripDays, startDate } = getTripMetaContext();
        openModal(renderScheduleModal(item, item.day, tripDays, startDate));
      }
      break;
    }

    case 'toggle-schedule-status': {
      const id = actionEl.getAttribute('data-id');
      const res = await store.toggleScheduleStatus(id);
      if (res?.conflict) {
        showToast('다른 가족이 방금 수정해서 최신 내용으로 갱신했어요.', 'error');
      } else if (res?.ok) {
        const label = res.item?.status === 'confirmed' ? '확정으로 변경했어요.' : '후보로 전환했어요.';
        showToast(label, 'success');
      }
      break;
    }

    case 'delete-schedule': {
      const id = actionEl.getAttribute('data-id');
      if (!confirm('이 일정을 삭제할까요?')) return;
      closeModal();
      const res = await store.deleteSchedule(id);
      if (res?.ok) showToast('일정을 삭제했어요.', 'success');
      else showToast(res?.message || '삭제에 실패했어요.', 'error');
      break;
    }

    case 'open-restaurant-modal': {
      openModal(renderRestaurantModal(null, store.state.ui.slotFilter, { autoAdd: getMapAutoAddPref() }));
      break;
    }

    case 'quick-submit-pasted-place': {
      const form = actionEl.closest('form[data-form="save-restaurant"]');
      if (form) {
        form.dataset.autoAdded = '1';
        form.requestSubmit();
      }
      break;
    }

    case 'edit-restaurant': {
      const id = actionEl.getAttribute('data-id');
      const item = store.state.data.restaurants.find((r) => r.id === id);
      if (item) openModal(renderRestaurantModal(item));
      break;
    }

    case 'toggle-vote': {
      const id = actionEl.getAttribute('data-id');
      const resPromise = store.toggleVote(id);
      triggerVotePopAnimation(id);
      const res = await resPromise;
      if (!res?.ok) {
        showToast(res?.message || '투표 반영에 실패했어요.', 'error');
      }
      break;
    }

    case 'delete-restaurant': {
      const id = actionEl.getAttribute('data-id');
      if (!confirm('이 장소를 삭제할까요?')) return;
      closeModal();
      const res = await store.deleteRestaurant(id);
      if (res?.ok) showToast('장소를 삭제했어요.', 'success');
      else showToast(res?.message || '삭제에 실패했어요.', 'error');
      break;
    }

    case 'open-promote-modal': {
      const id = actionEl.getAttribute('data-id');
      const rest = store.state.data.restaurants.find((r) => r.id === id);
      if (rest) {
        const { tripDays, startDate } = getTripMetaContext();
        const defaultDay = store.state.ui.dayFilter === 'all' ? 1 : Number(store.state.ui.dayFilter) || 1;
        const draft = buildScheduleDraftFromPlace(rest, Math.min(defaultDay, tripDays));
        openModal(renderScheduleModal(draft, draft.day, tripDays, startDate));
      }
      break;
    }

    case 'toggle-checklist': {
      const id = actionEl.getAttribute('data-id');
      const res = await store.toggleChecklist(id);
      if (!res?.ok) showToast(res?.message || '체크 반영에 실패했어요.', 'error');
      break;
    }

    case 'edit-checklist': {
      const id = actionEl.getAttribute('data-id');
      const item = store.state.data.checklist.find((c) => c.id === id);
      if (item) openModal(renderChecklistEditModal(item));
      break;
    }

    case 'delete-checklist': {
      const id = actionEl.getAttribute('data-id');
      closeModal();
      const res = await store.deleteChecklist(id);
      if (res?.ok) showToast('항목을 삭제했어요.', 'success');
      else showToast(res?.message || '삭제에 실패했어요.', 'error');
      break;
    }

    case 'set-time-preset': {
      const targetId = actionEl.getAttribute('data-target');
      const timeVal = actionEl.getAttribute('data-time');
      const input = document.getElementById(targetId);
      if (input) input.value = timeVal;
      break;
    }

    case 'toggle-tag-chip': {
      actionEl.classList.toggle('selected');
      break;
    }

    case 'paste-map-clipboard': {
      const form = actionEl.closest('form[data-form]');
      if (!form) break;
      try {
        if (!navigator.clipboard || !navigator.clipboard.readText) {
          throw new Error('NO_CLIPBOARD_API');
        }
        const text = await navigator.clipboard.readText();
        if (!text || !text.trim()) {
          showToast('클립보드가 비어 있어요. 지도 앱에서 먼저 주소를 복사해 주세요.', 'error');
          break;
        }
        const ok = applyMapShareToForm(form, text);
        if (!ok) {
          showToast('지도 공유 문구나 URL을 찾지 못했어요. 아래 칸에 직접 붙여넣어 보세요.', 'error');
        }
      } catch {
        const pasteBox = form.querySelector('[data-map-paste-box="1"]');
        if (pasteBox) pasteBox.focus();
        showToast('아래 입력칸을 길게 눌러 붙여넣기 해 주세요.', 'default');
      }
      break;
    }

    case 'copy-code-gs': {
      const text = await loadCodeGsSource();
      await copyToClipboard(text, 'Code.gs 전체 코드를 복사했어요.');
      break;
    }

    case 'restore-default-sheet': {
      const defaultIsFb = isFirebaseUrl(store.defaultApiUrl || DEFAULT_API_URL);
      showToast(defaultIsFb ? '기본 Firebase에 연결 중...' : '기본 공유 시트에 연결 중...', 'default');
      const res = await store.restoreDefaultSheet();
      if (res?.ok) {
        placesMap.resetForTripSwitch();
        if (window.location.hash.includes('api=') || window.location.hash.includes('trip=')) {
          replaceUrlPreservingHistory(window.location.pathname + window.location.search);
        }
        showToast(defaultIsFb ? '기본 Firebase로 복원했어요.' : '기본 공유 시트로 복원했어요.', 'success');
      } else if (res?.pinRequired) {
        openModal(renderPinPromptModal(res.message), { pushHistory: false });
      } else {
        showToast(res?.message || '기본 백엔드 연결에 실패했어요.', 'error');
      }
      break;
    }

    case 'disconnect-sheet': {
      closeModal();
      if (window.location.hash.includes('api=') || window.location.hash.includes('trip=')) {
        replaceUrlPreservingHistory(window.location.pathname + window.location.search);
      }
      await store.disconnectToDemo();
      showToast('체험 모드로 전환했어요.', 'success');
      break;
    }

    case 'reset-demo': {
      if (!confirm('이 기기에 저장된 로컬 일정·장소·메모를 모두 비울까요?')) return;
      store.resetDemoData();
      showToast('로컬 데이터를 비웠어요.', 'success');
      break;
    }

    case 'conflict-use-latest': {
      closeModal();
      await store.syncNow({ forceFull: true });
      showToast('최신 내용으로 업데이트했어요.', 'success');
      break;
    }

    case 'conflict-force-save': {
      if (!pendingConflict) {
        closeModal();
        return;
      }
      const { entity, myDraft } = pendingConflict;
      closeModal();
      let res;
      if (entity === 'schedule') {
        res = await store.upsertSchedule(myDraft, { force: true });
      } else if (entity === 'restaurant') {
        res = await store.upsertRestaurant(myDraft, { force: true });
      } else if (entity === 'checklist') {
        res = await store.upsertChecklist(myDraft, { force: true });
      }
      if (res?.ok) showToast('내 내용으로 덮어써서 저장했어요.', 'success');
      else showToast(res?.message || '저장에 실패했어요.', 'error');
      break;
    }

    case 'close-modal': {
      closeModal();
      break;
    }
  }
});

/* ===========================
 * Form Submit Delegation
 * =========================== */

document.addEventListener('submit', async (event) => {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();

  const formType = form.getAttribute('data-form');
  const fd = new FormData(form);

  switch (formType) {
    case 'inline-nickname': {
      const nick = String(fd.get('nickname') || '').trim();
      if (!nick) return;
      store.setUserName(nick, { hideBar: true });
      showToast(`'${nick}'님으로 설정했어요.`, 'success');
      break;
    }

    case 'save-nickname': {
      const nick = String(fd.get('nickname') || '').trim();
      if (!nick) return;
      store.setUserName(nick, { hideBar: true });
      closeModal();
      showToast(`'${nick}'님으로 변경했어요.`, 'success');
      break;
    }

    case 'save-meta': {
      const startDate = normalizeDate(fd.get('startDate'));
      const endDate = normalizeDate(fd.get('endDate'));
      let days = clampTripDays(fd.get('days') || DEFAULT_TRIP_DAYS);
      if (startDate && endDate) {
        days = calculateTripDaysFromRange(startDate, endDate, days);
      }
      const meta = {
        title: String(fd.get('title') || '').trim() || APP_NAME,
        startDate,
        days,
        notice: String(fd.get('notice') || '').trim()
      };
      closeModal();
      showToast('여행 정보를 반영했어요.', 'success');
      const res = await store.saveMeta(meta);
      if (!res?.ok) showToast(res?.message || '저장에 실패해 이전 상태로 되돌렸어요.', 'error');
      break;
    }

    case 'save-schedule': {
      const id = String(fd.get('id') || '').trim();
      const versionStr = String(fd.get('version') || '').trim();
      const expectedVersion = id && versionStr ? Number(versionStr) : undefined;
      let place = String(fd.get('place') || '').trim();
      let rawMap = String(fd.get('mapUrl') || '').trim();
      let memo = String(fd.get('memo') || '').trim();
      const parsedFallback = parseMapShareText(rawMap);
      if (parsedFallback.isMapShare) {
        if (!place && parsedFallback.placeName) place = parsedFallback.placeName;
        if (parsedFallback.address) memo = mergeAddressIntoMemo(memo, parsedFallback.address);
        rawMap = parsedFallback.mapUrl;
      }
      const item = {
        id: id || undefined,
        day: clampTripDays(fd.get('day') || 1, 1),
        time: normalizeTime(fd.get('time')) || '10:00',
        category: String(fd.get('category') || 'tour'),
        status: String(fd.get('status') || 'confirmed'),
        title: String(fd.get('title') || '').trim(),
        place,
        mapUrl: extractFirstUrl(rawMap),
        memo
      };
      if (!item.title) {
        showToast('일정 제목을 입력해 주세요.', 'error');
        return;
      }
      closeModal();
      showToast(id ? '일정을 수정했어요.' : '새 일정을 추가했어요.', 'success');
      const res = await store.upsertSchedule(item, { expectedVersion });
      if (res?.conflict) {
        pendingConflict = { entity: 'schedule', latestItem: res.latestItem, myDraft: item };
        openModal(renderConflictModal(pendingConflict));
      } else if (!res?.ok) {
        showToast(res?.message || '일정 저장에 실패해 이전 상태로 되돌렸어요.', 'error');
      }
      break;
    }

    case 'save-restaurant': {
      const id = String(fd.get('id') || '').trim();
      const versionStr = String(fd.get('version') || '').trim();
      const expectedVersion = id && versionStr ? Number(versionStr) : undefined;

      const selectedChips = Array.from(form.querySelectorAll('[data-action="toggle-tag-chip"].selected'))
        .map((btn) => btn.getAttribute('data-tag'));
      const extraRaw = String(fd.get('extraTags') || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const tags = Array.from(new Set([...selectedChips, ...extraRaw]));

      let name = String(fd.get('name') || '').trim();
      let slot = String(fd.get('slot') || 'place_food');
      let rawMap = String(fd.get('mapUrl') || '').trim();
      let memo = String(fd.get('memo') || '').trim();
      const parsedFallback = parseMapShareText(rawMap);
      if (parsedFallback.isMapShare) {
        if (!name && parsedFallback.placeName) name = parsedFallback.placeName;
        if (parsedFallback.address) memo = mergeAddressIntoMemo(memo, parsedFallback.address);
        if (!id && form.dataset.slotManual !== '1' && (parsedFallback.placeName || parsedFallback.address)) {
          slot = inferPlaceCategory(name, parsedFallback.address);
        }
        rawMap = parsedFallback.mapUrl;
      }

      const wasAutoAdded = form.dataset.autoAdded === '1';
      const item = {
        id: id || undefined,
        slot,
        name,
        menu: String(fd.get('menu') || '').trim(),
        price: String(fd.get('price') || '').trim(),
        tags,
        mapUrl: extractFirstUrl(rawMap),
        memo,
        autoVote: !id && fd.get('autoVote') === 'on'
      };
      if (!item.name) {
        showToast('장소 이름을 입력해 주세요.', 'error');
        return;
      }
      closeModal();
      if (!id && wasAutoAdded) {
        const catMeta = getPlaceCategoryMeta(item.slot);
        showToast(`'${item.name}' (${catMeta.label}) 바로 추가했어요.`, 'success');
      } else {
        showToast(id ? '장소 정보를 수정했어요.' : '새 장소를 추가했어요.', 'success');
      }
      const res = await store.upsertRestaurant(item, { expectedVersion });
      if (res?.conflict) {
        pendingConflict = { entity: 'restaurant', latestItem: res.latestItem, myDraft: item };
        openModal(renderConflictModal(pendingConflict));
      } else if (!res?.ok) {
        showToast(res?.message || '저장에 실패해 이전 상태로 되돌렸어요.', 'error');
      }
      break;
    }

    case 'confirm-promote': {
      const payload = {
        restaurantId: String(fd.get('restaurantId') || ''),
        day: clampTripDays(fd.get('day') || 1, 1),
        time: String(fd.get('time') || '12:30'),
        title: String(fd.get('title') || '').trim(),
        memo: String(fd.get('memo') || '').trim()
      };
      closeModal();
      store.setUI({ activeTab: 'schedule', dayFilter: payload.day });
      reconcileHistoryDepth();
      showToast(`${payload.day}일차 확정 일정에 반영했어요.`, 'success');
      const res = await store.promoteRestaurantToSchedule(payload);
      if (!res?.ok) {
        showToast(res?.message || '일정 반영에 실패해 이전 상태로 되돌렸어요.', 'error');
      }
      break;
    }

    case 'quick-checklist': {
      const text = String(fd.get('text') || '').trim();
      const category = String(fd.get('category') || 'memo');
      if (!text) return;
      const input = form.querySelector('input[name="text"]');
      if (input) input.value = '';
      const res = await store.upsertChecklist({ category, text, checked: false });
      if (!res?.ok) showToast(res?.message || '추가에 실패해 되돌렸어요.', 'error');
      break;
    }

    case 'save-checklist-edit': {
      const id = String(fd.get('id') || '').trim();
      const versionStr = String(fd.get('version') || '').trim();
      const expectedVersion = id && versionStr ? Number(versionStr) : undefined;
      const item = {
        id,
        category: String(fd.get('category') || 'memo'),
        text: String(fd.get('text') || '').trim()
      };
      if (!item.text) return;
      closeModal();
      showToast('메모를 수정했어요.', 'success');
      const res = await store.upsertChecklist(item, { expectedVersion });
      if (res?.conflict) {
        pendingConflict = { entity: 'checklist', latestItem: res.latestItem, myDraft: item };
        openModal(renderConflictModal(pendingConflict));
      } else if (!res?.ok) {
        showToast(res?.message || '수정에 실패해 이전 상태로 되돌렸어요.', 'error');
      }
      break;
    }

    case 'add-trip-workspace': {
      const label = String(fd.get('label') || '').trim();
      const splitMode = String(fd.get('splitMode') || 'namespace');
      const customApiUrl = String(fd.get('apiUrl') || '').trim();
      const rawTripId = normalizeTripId(fd.get('tripId') || '');

      if (!label) {
        showToast('여행 이름을 입력해 주세요.', 'error');
        return;
      }

      let targetApiUrl = '';
      let targetTripId = '';
      if (splitMode === 'sheet') {
        if (!isValidBackendUrl(customApiUrl)) {
          showToast('올바른 Firebase 또는 Apps Script URL을 입력해 주세요.', 'error');
          return;
        }
        targetApiUrl = customApiUrl;
      } else {
        targetApiUrl = store.state.apiUrl || store.state.defaultApiUrl || DEFAULT_API_URL;
        targetTripId = rawTripId || `trip_${Date.now().toString(36).slice(-5)}`;
      }

      showToast(`'${label}' 여행에 연결하는 중...`, 'default');
      const res = await store.addAndSwitchTripWorkspace({
        label,
        apiUrl: targetApiUrl,
        tripId: targetTripId
      });
      if (res?.ok) {
        // 새 여행 초기 제목이 비어 있으면 입력한 여행 이름으로 자동 저장
        if (isFirebaseUrl(targetApiUrl) && (!store.state.data.meta?.title || store.state.data.meta.title === APP_NAME)) {
          await store.saveMeta({ title: label });
        }
        placesMap.resetForTripSwitch();
        const nextUrl = buildShareLink(
          window.location.href,
          store.state.apiUrl,
          store.state.defaultApiUrl || DEFAULT_API_URL,
          store.state.tripId || ''
        );
        showToast(`'${label}' 여행을 분리 연결했어요.`, 'success');
        switchTab('schedule');
        replaceUrlPreservingHistory(nextUrl);
      } else if (res?.pinRequired) {
        openModal(renderPinPromptModal(res.message), { pushHistory: false });
      } else {
        showToast(res?.message || '새 여행 연결에 실패했어요.', 'error');
      }
      break;
    }

    case 'connect-sheet': {
      const apiUrl = String(fd.get('apiUrl') || '').trim();
      const pin = String(fd.get('pin') || '').trim();
      if (!isValidBackendUrl(apiUrl)) {
        showToast('올바른 Firebase RTDB 또는 Apps Script URL을 입력해 주세요.', 'error');
        return;
      }
      const targetIsFb = isFirebaseUrl(apiUrl);
      showToast(targetIsFb ? 'Firebase 실시간 연결 테스트 중...' : '구글 시트 연결 테스트 중...', 'default');
      const res = await store.connectRemote(apiUrl, pin);
      if (res?.ok) {
        placesMap.resetForTripSwitch();
        const nextUrl = buildShareLink(
          window.location.href,
          store.state.apiUrl,
          store.state.defaultApiUrl || DEFAULT_API_URL,
          store.state.tripId || ''
        );
        showToast(
          targetIsFb
            ? 'Firebase 실시간 연결 완료. 0.2초 실시간 동기화가 시작됩니다.'
            : '구글 시트 연결 완료. 실시간 동기화가 시작됩니다.',
          'success'
        );
        switchTab('schedule');
        replaceUrlPreservingHistory(nextUrl);
      } else if (res?.pinRequired) {
        openModal(renderPinPromptModal(res.message), { pushHistory: false });
      } else {
        showToast(res?.message || '연결에 실패했어요.', 'error');
      }
      break;
    }

    case 'update-sheet-pin': {
      const newPin = String(fd.get('newPin') || '').trim();
      const res = await store.saveMeta({ pin: newPin }, { pinChanged: true });
      if (res?.ok) {
        showToast(newPin ? '가족 PIN 보호를 설정했어요.' : '가족 PIN 보호를 해제했어요.', 'success');
      } else {
        showToast(res?.message || 'PIN 변경에 실패했어요.', 'error');
      }
      break;
    }

    case 'unlock-admin': {
      const inputPin = String(fd.get('adminPin') || '').trim();
      const remember = fd.get('rememberAdmin') === 'on';
      const res = store.unlockAdmin(inputPin, { remember });
      if (res.ok) {
        closeModal();
        switchTab('setup');
        showToast('관리자 모드가 켜졌습니다', 'success');
      } else {
        openModal(renderAdminUnlockModal(res.message, { remember }), { pushHistory: false });
      }
      break;
    }

    case 'update-admin-pin': {
      const newAdminPin = String(fd.get('newAdminPin') || '').trim();
      const inputEl = form.querySelector('input[name="newAdminPin"]');
      const res = await store.updateAdminPin(newAdminPin);
      if (res?.ok) {
        if (inputEl) inputEl.value = '';
        showToast(
          newAdminPin ? '관리자 암호를 변경했어요.' : '관리자 암호를 기본값으로 복원했어요.',
          'success'
        );
      } else {
        showToast(res?.message || '관리자 암호 변경에 실패했어요.', 'error');
      }
      break;
    }

    case 'submit-pin': {
      const pin = String(fd.get('pin') || '').trim();
      store.setPin(pin);
      const res = await store.syncNow({ forceFull: true });
      if (res?.ok) {
        closeModal({ fromPopstate: true });
        showToast(`${APP_NAME}에 입장했어요.`, 'success');
      } else {
        openModal(renderPinPromptModal(res?.message || '비밀번호가 일치하지 않습니다.'), { pushHistory: false });
      }
      break;
    }
  }
});

// 지도 공유 문구 자동 파싱
document.addEventListener('paste', (event) => {
  const target = event.target;
  if (!target || !(target.matches('[data-map-paste-box="1"], [data-map-smart-field]'))) return;
  const form = target.closest('form[data-form]');
  if (!form) return;

  if (target.matches('[data-trip-split-mode="1"]')) {
    const mode = target.value;
    const sheetField = form.querySelector('[data-trip-field="sheet"]');
    const nsField = form.querySelector('[data-trip-field="namespace"]');
    if (sheetField) sheetField.hidden = mode !== 'sheet';
    if (nsField) nsField.hidden = mode !== 'namespace';
    return;
  }
  const text = event.clipboardData?.getData('text') || '';
  if (!text) return;

  const parsed = parseMapShareText(text);
  if (!parsed.isMapShare) return;

  event.preventDefault();
  applyMapShareToForm(form, text, { clearPasteBox: true });
});

document.addEventListener('compositionstart', () => {
  isComposing = true;
});

document.addEventListener('compositionend', (event) => {
  isComposing = false;
  const target = event.target;
  if (target?.matches?.('[data-action-input="place-search"]')) {
    store.setUI({ placeSearch: target.value }, { silent: true });
    updatePlacesResultsOnly();
  }
  if (pendingDeferredRender) {
    pendingDeferredRender = false;
    render();
  }
});

document.addEventListener('input', (event) => {
  const target = event.target;
  if (!target) return;

  if (target.matches('[data-action-input="place-search"]')) {
    store.setUI({ placeSearch: target.value }, { silent: true });
    updatePlacesResultsOnly();
    return;
  }

  if (!target.matches('[data-map-paste-box="1"], [data-map-smart-field="url"]')) return;
  const form = target.closest('form[data-form]');
  if (!form) return;

  if (target.matches('[data-trip-split-mode="1"]')) {
    const mode = target.value;
    const sheetField = form.querySelector('[data-trip-field="sheet"]');
    const nsField = form.querySelector('[data-trip-field="namespace"]');
    if (sheetField) sheetField.hidden = mode !== 'sheet';
    if (nsField) nsField.hidden = mode !== 'namespace';
    return;
  }
  const val = target.value || '';
  if (!val.trim()) return;

  if (target.matches('[data-map-paste-box="1"]') || /\n|\[네이버\s*지도\]|\[카카오\s*맵\]|\[카카오\s*지도\]|\[구글\s*지도\]|\[구글\s*맵\]|maps\.app\.goo\.gl|google\.com\/maps/i.test(val)) {
    const parsed = parseMapShareText(val);
    if (parsed.isMapShare && (parsed.mapUrl || parsed.placeName)) {
      applyMapShareToForm(form, val, { clearPasteBox: true });
    }
  }
});

// 자동 추가 토글, 수동 분류 감지, 여행 기간(시작일 <-> 종료일 <-> 일수) 자동 연동
document.addEventListener('change', (event) => {
  const target = event.target;
  if (!target) return;

  if (target.matches('[data-map-auto-add="1"]')) {
    setMapAutoAddPref(Boolean(target.checked));
    if (target.checked) {
      showToast('이제 지도 문구를 붙여넣으면 바로 장소가 추가돼요.', 'default');
    }
    return;
  }

  const form = target.closest('form[data-form]');
  if (!form) return;

  if (target.matches('[data-trip-split-mode="1"]')) {
    const mode = target.value;
    const sheetField = form.querySelector('[data-trip-field="sheet"]');
    const nsField = form.querySelector('[data-trip-field="namespace"]');
    if (sheetField) sheetField.hidden = mode !== 'sheet';
    if (nsField) nsField.hidden = mode !== 'namespace';
    return;
  }

  if (form.getAttribute('data-form') === 'save-meta') {
    const startInput = form.querySelector('[data-meta-date="start"]');
    const endInput = form.querySelector('[data-meta-date="end"]');
    const daysSelect = form.querySelector('[data-meta-days="1"]');
    if (startInput && endInput && daysSelect) {
      const startVal = normalizeDate(startInput.value);
      if (target === startInput) {
        endInput.min = startVal || '';
        const days = clampTripDays(daysSelect.value);
        endInput.value = startVal ? calculateEndDate(startVal, days) : '';
      } else if (target === daysSelect) {
        const days = clampTripDays(daysSelect.value);
        if (startVal) {
          endInput.value = calculateEndDate(startVal, days);
        }
      } else if (target === endInput) {
        const endVal = normalizeDate(endInput.value);
        if (startVal && endVal) {
          const days = calculateTripDaysFromRange(startVal, endVal, clampTripDays(daysSelect.value));
          daysSelect.value = String(days);
          endInput.value = calculateEndDate(startVal, days);
        }
      }
    }
    return;
  }

  if (target.matches('select[name="slot"]')) {
    form.dataset.slotManual = '1';
  } else if (target.matches('select[name="category"]')) {
    form.dataset.catManual = '1';
  }
});

// ESC 키로 모달 닫기
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && currentModalOpen && !store.state.pinRequired) {
    closeModal();
  }
});

// 탭이 다시 보일 때 / 온라인 복귀 / 페이지 이탈 시 실시간 동기화 & 접속 상태 정리
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    store.handleVisibilityResume();
  }
});

window.addEventListener('online', () => {
  store.handleOnline();
});

window.addEventListener('pagehide', () => {
  store.clearPresence();
});

document.addEventListener('toggle', (event) => {
  const target = event.target;
  if (target?.matches?.('[data-setup-accordion="apps-script"]') && target.open && !codeGsLoaded) {
    loadCodeGsSource();
  }
}, true);

window.addEventListener('hashchange', async () => {
  const adminRequested = hasAdminUrlTrigger(window.location.hash, window.location.search);
  if (store.applyShareHash(window.location.hash)) {
    placesMap.resetForTripSwitch();
    await store.syncNow({ forceFull: true });
    store.startPolling();
    showToast('공유된 가족 여행에 자동 연결되었어요.', 'success');
  }
  if (adminRequested) {
    handleAdminEntryTrigger({ fromUrl: true });
  }
});

// 초기 부트스트랩 (6번 요구사항: 새 실행 시 항상 홈 탭 'schedule'에서 시작)
const initialHash = window.location.hash;
const initialAdminRequested = hasAdminUrlTrigger(initialHash, window.location.search);
initHistoryBase();
store.subscribe(render);
render();
if (initialAdminRequested) {
  handleAdminEntryTrigger({ fromUrl: true });
}
store.init(initialHash).then(() => {
  if (store.state.isAdmin && store.state.ui.activeTab === 'setup') {
    loadCodeGsSource();
  }
});
