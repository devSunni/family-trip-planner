/**
 * UI 렌더링 및 모달 관리 (Apple × Threads 미니멀리즘 + 타이포그래피 중심 + 모노크롬 SVG 아이콘)
 */

import {
  APP_NAME,
  DEFAULT_API_URL,
  DEFAULT_TRIP_DAYS,
  MIN_TRIP_DAYS,
  MAX_TRIP_DAYS,
  isFirebaseUrl,
  SCHEDULE_CATEGORIES,
  PLACE_CATEGORIES,
  MEAL_SLOTS,
  RESTAURANT_TAG_PRESETS,
  CHECKLIST_CATEGORIES,
  QUICK_NICKNAMES,
  TIME_PRESETS,
  clampTripDays,
  formatTripDuration,
  calculateEndDate,
  getCategoryMeta,
  getSlotMeta,
  getPlaceCategoryGroup,
  getPlaceCategoryMeta,
  getPlaceCategoryOrder,
  getPlaceDisplayBadge,
  getScheduledDaysForPlace,
  getChecklistCategoryMeta,
  formatDayLabel,
  formatTripDateRange,
  normalizeTime,
  normalizeDate,
  isDirectNaverUrl,
  isDirectKakaoUrl,
  isDirectGoogleUrl,
  buildNaverMapUrl,
  buildKakaoMapUrl,
  buildGoogleMapUrl
} from './constants.js?v=17';
import { escapeHtml, buildShareLink, extractFirstUrl } from './share.js?v=17';

/**
 * Apple SF Symbols × Threads 스타일 미니멀 모노크롬 SVG 아웃라인 아이콘
 */
export function sfIcon(name, size = 20, { filled = false } = {}) {
  const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  switch (name) {
    case 'calendar':
      return `<svg ${s}><rect x="3.5" y="4.5" width="17" height="16" rx="3"/><path d="M16 2.5v4M8 2.5v4M3.5 10h17"/></svg>`;
    case 'pin':
      return `<svg ${s}><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 1 1 13 0c0 5.4-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.3"/></svg>`;
    case 'checklist':
      return `<svg ${s}><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 9.5 10 11l3-3M8.5 15l1.5 1.5 3-3M14.8 9.5h1.7M14.8 15h1.7"/></svg>`;
    case 'settings':
      return `<svg ${s}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>`;
    case 'edit':
      return `<svg ${s}><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
    case 'user':
      return `<svg ${s}><circle cx="12" cy="8.5" r="3.5"/><path d="M5.5 19.5a6.5 6.5 0 0 1 13 0"/></svg>`;
    case 'refresh':
      return `<svg ${s}><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`;
    case 'share':
      return `<svg ${s}><path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M5 13v5a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3v-5"/></svg>`;
    case 'search':
      return `<svg ${s}><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;
    case 'plus':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;
    case 'close':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>`;
    case 'heart':
      return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z"/></svg>`;
    case 'trash':
      return `<svg ${s}><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13"/><path d="M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"/></svg>`;
    case 'lock':
      return `<svg ${s}><rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/></svg>`;
    default:
      return '';
  }
}

export function showToast(message, type = 'default') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type === 'success' ? 'toast-success' : type === 'error' ? 'toast-error' : ''}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 2600);
}

function getEffectiveTripDays(data) {
  const configured = clampTripDays(data?.meta?.days ?? DEFAULT_TRIP_DAYS);
  const maxItemDay = Array.isArray(data?.schedule)
    ? data.schedule.reduce((m, s) => Math.max(m, Number(s.day) || 1), 1)
    : 1;
  return clampTripDays(Math.max(configured, maxItemDay));
}

export function renderApp(state, { codeGsText = '', codeGsLoaded = false } = {}) {
  const { data, ui, mode, backendType, userName, showNicknameBar, activeUsers, syncStatus, pinProtected } = state;
  const isAdmin = Boolean(state.isAdmin);
  const effectiveTab = ui.activeTab === 'setup' && !isAdmin ? 'schedule' : ui.activeTab;
  const meta = data.meta || {};
  const tripDays = clampTripDays(meta.days ?? DEFAULT_TRIP_DAYS);
  const title = meta.title || APP_NAME;
  const dateRange = formatTripDateRange(meta.startDate, tripDays);
  const syncBadge = getSyncBadgeInfo(syncStatus, mode, backendType);
  const onlineList = activeUsers && activeUsers.length > 0 ? activeUsers : [userName];

  const scheduleCount = data.schedule.length;
  const restCount = data.restaurants.length;
  const chkPending = data.checklist.filter((c) => !c.checked).length;

  return `
    <header class="top-header">
      <div class="header-inner">
        <div class="header-row-top">
          <div class="trip-title-wrap">
            <div class="trip-title-group">
              <h1 class="trip-title" data-action="admin-title-tap" data-testid="trip-title-heading">${escapeHtml(title)}</h1>
              <button type="button" class="trip-edit-chip" data-action="open-meta-modal" title="여행 제목·날짜·공지 수정" aria-label="여행 제목·날짜·공지 수정">${sfIcon('edit', 13)}</button>
            </div>
          </div>
          <div class="header-actions">
            <button type="button" class="icon-btn user-pill" data-action="open-nickname-modal" title="내 별명 바꾸기">
              ${sfIcon('user', 15)}
              <span>${escapeHtml(userName)}</span>
            </button>
            ${mode === 'remote' ? `
              <button type="button" class="icon-btn icon-only" data-action="refresh-now" title="지금 새로고침" aria-label="새로고침">
                ${sfIcon('refresh', 15)}
              </button>
            ` : ''}
            <button type="button" class="icon-btn primary-tinted" data-action="copy-share-link" title="가족 공유 링크 복사">
              ${sfIcon('share', 15)}
              <span>공유</span>
            </button>
          </div>
        </div>

        <div class="header-row-sub">
          <div class="trip-subtitle">
            <span>${escapeHtml(dateRange)}</span>
          </div>
          <div class="status-row">
            <span class="pill ${syncBadge.className}" data-testid="sync-status">
              <span class="status-dot"></span>
              ${escapeHtml(syncBadge.label)}
            </span>
            ${mode === 'remote' ? `
              <span class="pill pill-presence" data-testid="presence-pill" title="현재 접속: ${escapeHtml(onlineList.join(', '))}">
                접속 ${onlineList.length}명
              </span>
            ` : `
              <span class="pill pill-presence">
                체험 모드
              </span>
            `}
            ${pinProtected ? `<span class="pill pill-sync-demo">PIN 보호</span>` : ''}
          </div>
        </div>
      </div>
    </header>

    ${showNicknameBar ? renderNicknameBar(userName) : ''}

    <div class="banner-wrap">
      ${mode === 'demo' ? `
        <div class="demo-banner" role="region" aria-label="체험 모드 안내">
          <div>
            <strong>체험 모드 (내 기기에만 저장됨)</strong> — Firebase 또는 구글 시트를 연결하면 로그인 없이 가족이 실시간 공유됩니다.
          </div>
          ${isAdmin ? `
            <button type="button" class="btn btn-sm btn-primary" data-action="switch-tab" data-tab="setup">
              연결 설정
            </button>
          ` : `
            <button type="button" class="btn btn-sm btn-primary" data-action="open-admin-modal">
              관리자 설정
            </button>
          `}
        </div>
      ` : ''}
      ${meta.notice ? `
        <div class="notice-banner">
          <div class="notice-banner-text">
            <span class="notice-label">공지</span>
            <span>${escapeHtml(meta.notice)}</span>
          </div>
          <button type="button" class="btn btn-sm btn-secondary" data-action="open-meta-modal">수정</button>
        </div>
      ` : ''}
    </div>

    <nav class="desktop-tabs" aria-label="주요 메뉴">
      <div class="desktop-tabs-track">
        <button type="button" class="desktop-tab-btn ${effectiveTab === 'schedule' ? 'active' : ''}" data-action="switch-tab" data-tab="schedule">
          <span>일정</span> <span class="tab-count">${scheduleCount}</span>
        </button>
        <button type="button" class="desktop-tab-btn ${effectiveTab === 'restaurants' ? 'active' : ''}" data-action="switch-tab" data-tab="restaurants">
          <span>장소</span> <span class="tab-count">${restCount}</span>
        </button>
        <button type="button" class="desktop-tab-btn ${effectiveTab === 'checklist' ? 'active' : ''}" data-action="switch-tab" data-tab="checklist">
          <span>메모</span> <span class="tab-count">${chkPending}</span>
        </button>
        ${isAdmin ? `
          <button type="button" class="desktop-tab-btn ${effectiveTab === 'setup' ? 'active' : ''}" data-action="switch-tab" data-tab="setup">
            <span>설정</span>
          </button>
        ` : ''}
      </div>
    </nav>

    <main class="main-content">
      ${effectiveTab === 'schedule' ? renderScheduleTab(state) : ''}
      ${effectiveTab === 'restaurants' ? renderRestaurantsTab(state) : ''}
      ${effectiveTab === 'checklist' ? renderChecklistTab(state) : ''}
      ${isAdmin && effectiveTab === 'setup' ? renderSetupTab(state, { codeGsText, codeGsLoaded }) : ''}
    </main>

    <nav class="mobile-nav ${isAdmin ? 'is-admin' : ''}" aria-label="하단 메뉴" data-testid="threads-bottom-nav">
      <button type="button" class="mobile-nav-btn ${effectiveTab === 'schedule' ? 'active' : ''}" data-action="switch-tab" data-tab="schedule" aria-current="${effectiveTab === 'schedule' ? 'page' : 'false'}">
        <span class="nav-icon">${sfIcon('calendar', 21)}</span>
        <span>일정</span>
      </button>
      <button type="button" class="mobile-nav-btn ${effectiveTab === 'restaurants' ? 'active' : ''}" data-action="switch-tab" data-tab="restaurants" aria-current="${effectiveTab === 'restaurants' ? 'page' : 'false'}">
        <span class="nav-icon">${sfIcon('pin', 21)}</span>
        <span>장소</span>
      </button>
      <div class="mobile-nav-center">
        <button type="button" class="mobile-nav-add-btn" data-action="quick-add" aria-label="빠른 추가" title="빠른 추가">
          ${sfIcon('plus', 20)}
        </button>
      </div>
      <button type="button" class="mobile-nav-btn ${effectiveTab === 'checklist' ? 'active' : ''}" data-action="switch-tab" data-tab="checklist" aria-current="${effectiveTab === 'checklist' ? 'page' : 'false'}">
        <span class="nav-icon">${sfIcon('checklist', 21)}</span>
        <span>메모</span>
      </button>
      ${isAdmin ? `
        <button type="button" class="mobile-nav-btn ${effectiveTab === 'setup' ? 'active' : ''}" data-action="switch-tab" data-tab="setup" aria-current="${effectiveTab === 'setup' ? 'page' : 'false'}">
          <span class="nav-icon">${sfIcon('settings', 21)}</span>
          <span>설정</span>
        </button>
      ` : ''}
    </nav>
  `;
}

function getSyncBadgeInfo(syncStatus, mode, backendType = 'firebase') {
  if (mode === 'demo') {
    return { label: '로컬 저장', className: 'pill-sync-demo' };
  }
  switch (syncStatus) {
    case 'saving':
      return { label: '저장 중', className: 'pill-sync-saving' };
    case 'syncing':
      return { label: '동기화 중', className: 'pill-sync-syncing' };
    case 'synced':
      return {
        label: backendType === 'firebase' ? 'Firebase 실시간' : '실시간 동기화',
        className: 'pill-sync-synced'
      };
    case 'offline':
      return { label: '오프라인', className: 'pill-sync-offline' };
    case 'error':
      return { label: '연결 확인', className: 'pill-sync-error' };
    default:
      return { label: '동기화 중', className: 'pill-sync-syncing' };
  }
}

function renderNicknameBar(currentName) {
  return `
    <div class="nickname-bar">
      <div class="nickname-bar-card">
        <div class="nickname-bar-head">
          <div>
            누가 보고 있나요?
            <span class="nickname-bar-sub">선택 안 해도 바로 편집 가능해요 (현재: ${escapeHtml(currentName)})</span>
          </div>
          <button type="button" class="btn btn-sm btn-secondary" data-action="dismiss-nickname-bar" aria-label="별명 선택 닫기">
            닫기
          </button>
        </div>
        <div class="nickname-chips">
          ${QUICK_NICKNAMES.map((name) => `
            <button type="button" class="chip-btn ${currentName === name ? 'active' : ''}" data-action="pick-nickname" data-name="${escapeHtml(name)}">
              ${escapeHtml(name)}
            </button>
          `).join('')}
          <form class="nickname-inline-form" data-form="inline-nickname">
            <input type="text" name="nickname" class="nickname-inline-input" placeholder="직접 입력 (예: 큰딸네)" maxlength="24" autocomplete="off">
            <button type="submit" class="btn btn-sm btn-primary">적용</button>
          </form>
        </div>
      </div>
    </div>
  `;
}

/* ===========================
 * Tab 1: 여행 일정 (유연한 1~14일 + Threads 타임라인 레일)
 * =========================== */

function renderScheduleTab(state) {
  const { data, ui } = state;
  const startDate = data.meta?.startDate || '';
  const totalDays = getEffectiveTripDays(data);
  const allDays = Array.from({ length: totalDays }, (_, i) => i + 1);
  const activeDayFilter = ui.dayFilter !== 'all' && Number(ui.dayFilter) <= totalDays
    ? Number(ui.dayFilter)
    : 'all';
  const daysToShow = activeDayFilter === 'all' ? allDays : [activeDayFilter];
  const colClass = activeDayFilter === 'all'
    ? (totalDays === 1 ? 'is-single-day' : totalDays === 2 ? 'is-two-days' : 'is-all-days')
    : '';

  return `
    <div class="section-toolbar">
      <div class="segmented-control" role="tablist" aria-label="일차 필터">
        <button type="button" class="segment-btn ${activeDayFilter === 'all' ? 'active' : ''}" data-action="filter-day" data-day="all">
          전체
        </button>
        ${allDays.map((d) => `
          <button type="button" class="segment-btn ${activeDayFilter === d ? 'active' : ''}" data-action="filter-day" data-day="${d}">
            ${escapeHtml(formatDayLabel(startDate, d))}
          </button>
        `).join('')}
      </div>
      <button type="button" class="btn btn-primary btn-sm desktop-only-btn" data-action="open-schedule-modal" data-day="${activeDayFilter === 'all' ? 1 : activeDayFilter}">
        ${sfIcon('plus', 15)} 일정 추가
      </button>
    </div>

    <div class="schedule-board ${colClass}">
      ${daysToShow.map((day) => renderDayColumn(day, startDate, data.schedule)).join('')}
    </div>
  `;
}

function renderDayColumn(day, startDate, allSchedule) {
  const items = allSchedule
    .filter((item) => Number(item.day) === day)
    .sort((a, b) => (normalizeTime(a.time) || '99:99').localeCompare(normalizeTime(b.time) || '99:99'));

  return `
    <section class="day-column" aria-label="${day}일차 일정">
      <div class="day-column-header">
        <div class="day-column-title">
          <span class="day-badge">${day}</span>
          <span>${escapeHtml(formatDayLabel(startDate, day))}</span>
        </div>
        <button type="button" class="btn btn-sm btn-secondary" data-action="open-schedule-modal" data-day="${day}">
          추가
        </button>
      </div>

      ${items.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state-title">등록된 일정이 없어요</div>
          <div class="empty-state-sub">하단 + 버튼이나 추가 버튼으로 첫 일정을 기록해 보세요.</div>
          <div style="margin-top:12px;">
            <button type="button" class="btn btn-sm btn-primary" data-action="open-schedule-modal" data-day="${day}">
              첫 일정 추가
            </button>
          </div>
        </div>
      ` : `
        <div class="timeline-list">
          ${items.map((item) => renderScheduleTimelineRow(item)).join('')}
        </div>
      `}
    </section>
  `;
}

function renderScheduleTimelineRow(item) {
  const isCandidate = item.status === 'candidate';
  return `
    <div class="timeline-row">
      <div class="timeline-rail" aria-hidden="true">
        <span class="timeline-node ${isCandidate ? 'is-candidate' : 'is-confirmed'}"></span>
        <span class="timeline-line"></span>
      </div>
      ${renderScheduleCard(item)}
    </div>
  `;
}

function renderScheduleCard(item) {
  const cat = getCategoryMeta(item.category);
  const isCandidate = item.status === 'candidate';
  const displayTime = normalizeTime(item.time) || '10:00';
  const cleanMap = extractFirstUrl(item.mapUrl);
  const query = item.place || item.title;
  const naverUrl = buildNaverMapUrl(query, cleanMap);
  const kakaoUrl = buildKakaoMapUrl(query, cleanMap);
  const googleUrl = buildGoogleMapUrl(query, cleanMap);
  const directNaver = isDirectNaverUrl(cleanMap);
  const directKakao = isDirectKakaoUrl(cleanMap);
  const directGoogle = isDirectGoogleUrl(cleanMap);

  return `
    <article class="card card-clickable schedule-card ${isCandidate ? 'is-candidate' : ''}" data-action="edit-schedule" data-id="${escapeHtml(item.id)}">
      <div class="card-top">
        <div class="card-badges">
          <span class="time-badge">${escapeHtml(displayTime)}</span>
          <span class="cat-badge">
            <span class="cat-dot" style="background:${cat.color};"></span>
            ${escapeHtml(cat.label)}
          </span>
        </div>
        <button
          type="button"
          class="status-toggle-btn ${isCandidate ? 'candidate' : 'confirmed'}"
          data-action="toggle-schedule-status"
          data-id="${escapeHtml(item.id)}"
          data-stop-prop="1"
          title="탭해서 확정/후보 전환"
        >
          <span class="status-pill-dot"></span>
          ${isCandidate ? '후보' : '확정'}
        </button>
      </div>

      <h3 class="card-title">${escapeHtml(item.title)}</h3>
      ${item.place ? `<div class="card-place">${escapeHtml(item.place)}</div>` : ''}
      ${item.memo ? `<p class="card-memo">${escapeHtml(item.memo)}</p>` : ''}

      <div class="card-footer">
        <div class="map-links">
          <a class="map-link naver ${directNaver ? 'is-direct' : ''}" href="${escapeHtml(naverUrl)}" target="_blank" rel="noopener noreferrer" data-stop-prop="1" title="${directNaver ? '저장된 네이버지도 링크 바로 열기' : '네이버지도 검색'}">
            네이버지도${directNaver ? ' ↗' : ''}
          </a>
          <a class="map-link kakao ${directKakao ? 'is-direct' : ''}" href="${escapeHtml(kakaoUrl)}" target="_blank" rel="noopener noreferrer" data-stop-prop="1" title="${directKakao ? '저장된 카카오맵 링크 바로 열기' : '카카오맵 검색'}">
            카카오맵${directKakao ? ' ↗' : ''}
          </a>
          <a class="map-link google ${directGoogle ? 'is-direct' : ''}" href="${escapeHtml(googleUrl)}" target="_blank" rel="noopener noreferrer" data-stop-prop="1" title="${directGoogle ? '저장된 구글맵 링크 바로 열기' : '구글맵 검색'}">
            구글맵${directGoogle ? ' ↗' : ''}
          </a>
        </div>
        <span class="meta-attr">
          ${item.updatedBy ? `${escapeHtml(item.updatedBy)} · ` : ''}편집
        </span>
      </div>
    </article>
  `;
}

/* ===========================
 * Tab 2: 장소 후보 & 투표 (기존 Restaurants 시트 100% 호환)
 * =========================== */

export function getFilteredPlaces(state) {
  const { data, ui } = state;
  const allPlaces = data.restaurants || [];
  const scheduleList = data.schedule || [];

  let list = allPlaces.map((p) => ({
    ...p,
    _scheduledDays: getScheduledDaysForPlace(p, scheduleList)
  }));

  if (ui.slotFilter !== 'all') {
    list = list.filter((p) => getPlaceCategoryGroup(p.slot) === ui.slotFilter);
  }

  if (ui.onlyUnscheduled) {
    list = list.filter((p) => p._scheduledDays.length === 0);
  }

  const q = String(ui.placeSearch || '').trim().toLowerCase();
  if (q) {
    list = list.filter((p) =>
      String(p.name || '').toLowerCase().includes(q) ||
      String(p.menu || '').toLowerCase().includes(q) ||
      String(p.memo || '').toLowerCase().includes(q) ||
      (Array.isArray(p.tags) && p.tags.some((t) => String(t).toLowerCase().includes(q)))
    );
  }

  if (ui.restaurantSort === 'votes') {
    list.sort((a, b) =>
      (b.votes?.length || 0) - (a.votes?.length || 0) ||
      getPlaceCategoryOrder(a.slot) - getPlaceCategoryOrder(b.slot) ||
      String(a.name || '').localeCompare(String(b.name || ''), 'ko')
    );
  } else if (ui.restaurantSort === 'category') {
    list.sort((a, b) =>
      getPlaceCategoryOrder(a.slot) - getPlaceCategoryOrder(b.slot) ||
      (b.votes?.length || 0) - (a.votes?.length || 0) ||
      String(a.name || '').localeCompare(String(b.name || ''), 'ko')
    );
  } else {
    list.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }

  return list;
}

/**
 * Apple Maps 스타일 지도 컨테이너 셸 렌더링 (지도 인스턴스는 PlacesMapController가 마운트/보존)
 */
export function renderPlacesMapShell(state) {
  const filtered = getFilteredPlaces(state);
  const q = String(state.ui.placeSearch || '').trim();
  const countBanner = q
    ? `<div class="places-search-meta" data-testid="places-search-count">검색 결과 <strong>${filtered.length}곳</strong></div>`
    : '';

  return `
    ${countBanner}
    <section class="places-map-section" data-testid="places-map-section" aria-label="장소 지도 보기">
      <div class="places-map-frame">
        <div id="places-map-canvas" class="places-map-canvas" role="application" aria-label="장소 인터랙티브 지도"></div>

        <div class="map-overlay-top">
          <div class="map-glass-pill map-count-pill" data-map-count-pill="1">
            <strong>${filtered.length}곳</strong> 표시
          </div>
          <div class="map-overlay-actions">
            <button type="button" class="map-glass-btn" data-action="map-fit-bounds" title="모든 핀이 보이도록 맞춤">
              전체 맞춤
            </button>
            <button type="button" class="map-glass-btn" data-action="map-toggle-route" aria-pressed="false" title="일차별 확정 동선 보기">
              동선 보기
            </button>
          </div>
        </div>

        <div class="map-overlay-bottom-left">
          <div class="map-route-legend" data-map-route-legend="1" hidden></div>
          <button
            type="button"
            class="map-glass-btn map-unlocated-pill"
            data-action="map-toggle-unlocated"
            data-map-unlocated-btn="1"
            hidden
          ></button>
        </div>

        <div id="places-map-preview-slot" class="map-preview-overlay-slot"></div>
      </div>

      <div id="places-map-unlocated-slot"></div>
    </section>
  `;
}

/**
 * 장소 검색/필터 결과 영역만 독립 렌더링 (검색 <input> DOM 유지 -> 한글 IME 조합 보호)
 */
export function renderPlacesResults(state) {
  const { data, ui, userName } = state;
  const allPlaces = data.restaurants || [];
  const list = getFilteredPlaces(state);
  const q = String(ui.placeSearch || '').trim();

  const countBanner = q
    ? `<div class="places-search-meta" data-testid="places-search-count">검색 결과 <strong>${list.length}곳</strong></div>`
    : '';

  if (list.length === 0) {
    return `
      ${countBanner}
      <div class="empty-state">
        <div class="empty-state-title">${allPlaces.length === 0 ? '등록된 장소가 없어요' : '조건에 맞는 장소가 없어요'}</div>
        <div class="empty-state-sub">${allPlaces.length === 0 ? '하단 + 버튼으로 첫 장소를 추가해 보세요.' : '검색어나 분류 필터를 변경해 보세요.'}</div>
        ${allPlaces.length === 0 ? `
          <div style="margin-top:12px;">
            <button type="button" class="btn btn-primary btn-sm" data-action="open-restaurant-modal">
              첫 장소 추가
            </button>
          </div>
        ` : ''}
      </div>
    `;
  }

  return `
    ${countBanner}
    <div class="restaurant-grid">
      ${list.map((r) => renderRestaurantCard(r, userName)).join('')}
    </div>
  `;
}

function renderRestaurantsTab(state) {
  const { data, ui } = state;
  const allPlaces = data.restaurants || [];
  const scheduleList = data.schedule || [];
  const viewMode = ui.placeViewMode === 'map' ? 'map' : 'list';

  const catCounts = { all: allPlaces.length };
  for (const p of allPlaces) {
    const g = getPlaceCategoryGroup(p.slot);
    catCounts[g] = (catCounts[g] || 0) + 1;
  }

  const scheduledTotal = allPlaces.filter((p) => getScheduledDaysForPlace(p, scheduleList).length > 0).length;
  const hasSearch = Boolean(String(ui.placeSearch || '').trim());

  return `
    <div class="places-view-bar">
      <div class="segmented-control places-view-segmented" role="tablist" aria-label="장소 보기 전환">
        <button
          type="button"
          class="segment-btn ${viewMode === 'list' ? 'active' : ''}"
          data-action="switch-place-view"
          data-view="list"
          role="tab"
          aria-selected="${viewMode === 'list' ? 'true' : 'false'}"
        >
          목록
        </button>
        <button
          type="button"
          class="segment-btn ${viewMode === 'map' ? 'active' : ''}"
          data-action="switch-place-view"
          data-view="map"
          role="tab"
          aria-selected="${viewMode === 'map' ? 'true' : 'false'}"
        >
          지도
        </button>
      </div>
      <button type="button" class="btn btn-primary btn-sm desktop-only-btn" data-action="open-restaurant-modal">
        ${sfIcon('plus', 15)} 장소 추가
      </button>
    </div>

    <div class="section-toolbar places-cat-toolbar">
      <div class="filter-pills" role="tablist" aria-label="장소 분류 필터">
        ${PLACE_CATEGORIES.map((cat) => {
          const cnt = catCounts[cat.id] || 0;
          return `
            <button type="button" class="filter-pill ${ui.slotFilter === cat.id ? 'active' : ''}" data-action="filter-slot" data-slot="${cat.id}">
              ${cat.id === 'all' ? '' : `<span class="cat-dot" style="background:${cat.color};"></span>`}${escapeHtml(cat.short)}${cnt > 0 ? ` <span class="pill-cnt">${cnt}</span>` : ''}
            </button>
          `;
        }).join('')}
      </div>
    </div>

    <div class="places-controls-row">
      <div class="place-search-wrap">
        <span class="search-field-icon">${sfIcon('search', 15)}</span>
        <input
          type="search"
          class="place-search-input"
          data-action-input="place-search"
          placeholder="장소 이름·메뉴·주소 검색 (${allPlaces.length}곳 중 ${scheduledTotal}곳 반영)"
          value="${escapeHtml(ui.placeSearch || '')}"
          autocomplete="off"
        >
        <button
          type="button"
          class="search-clear-btn ${hasSearch ? 'is-visible' : ''}"
          data-action="clear-place-search"
          aria-label="검색어 지우기"
          title="검색어 지우기"
          ${hasSearch ? '' : 'hidden'}
        >${sfIcon('close', 11)}</button>
      </div>
      <div class="places-sort-group">
        <button
          type="button"
          class="btn btn-sm ${ui.onlyUnscheduled ? 'btn-tinted-active' : 'btn-secondary'}"
          data-action="toggle-unscheduled-only"
          title="아직 일정에 넣지 않은 장소만 보기"
        >
          미반영만
        </button>
        <div class="segmented-control segmented-compact places-sort-segmented" role="tablist" aria-label="장소 정렬" ${viewMode === 'map' ? 'hidden' : ''}>
          <button type="button" class="segment-btn ${ui.restaurantSort === 'votes' ? 'active' : ''}" data-action="sort-restaurants" data-sort="votes">
            인기순
          </button>
          <button type="button" class="segment-btn ${ui.restaurantSort === 'category' ? 'active' : ''}" data-action="sort-restaurants" data-sort="category">
            분류순
          </button>
          <button type="button" class="segment-btn ${ui.restaurantSort === 'latest' ? 'active' : ''}" data-action="sort-restaurants" data-sort="latest">
            최신순
          </button>
        </div>
      </div>
    </div>

    <div id="places-results-region">
      ${viewMode === 'map' ? renderPlacesMapShell(state) : renderPlacesResults(state)}
    </div>
  `;
}

function renderRestaurantCard(rest, userName) {
  const catMeta = getPlaceCategoryMeta(rest.slot);
  const badgeText = getPlaceDisplayBadge(rest.slot);
  const votes = Array.isArray(rest.votes) ? rest.votes : [];
  const hasVoted = votes.includes(userName);
  const cleanMap = extractFirstUrl(rest.mapUrl);
  const naverUrl = buildNaverMapUrl(rest.name, cleanMap);
  const kakaoUrl = buildKakaoMapUrl(rest.name, cleanMap);
  const googleUrl = buildGoogleMapUrl(rest.name, cleanMap);
  const directNaver = isDirectNaverUrl(cleanMap);
  const directKakao = isDirectKakaoUrl(cleanMap);
  const directGoogle = isDirectGoogleUrl(cleanMap);
  const scheduledDays = Array.isArray(rest._scheduledDays) ? rest._scheduledDays : [];
  const isScheduled = scheduledDays.length > 0;
  const scheduledBadgeLabel = isScheduled
    ? `${scheduledDays.join('·')}일차 반영`
    : '';
  const subParts = [];
  if (rest.menu) subParts.push(rest.menu);
  if (rest.price) subParts.push(rest.price);

  return `
    <article class="card card-clickable restaurant-card ${isScheduled ? 'is-scheduled-place' : ''}" data-action="edit-restaurant" data-id="${escapeHtml(rest.id)}">
      <div class="restaurant-head">
        <div style="min-width:0;flex:1;">
          <div class="place-badge-row">
            <span class="slot-badge">
              <span class="cat-dot" style="background:${catMeta.color};"></span>
              ${escapeHtml(badgeText)}
            </span>
            ${isScheduled ? `<span class="scheduled-badge">${escapeHtml(scheduledBadgeLabel)}</span>` : ''}
          </div>
          <h3 class="card-title">${escapeHtml(rest.name)}</h3>
          ${subParts.length > 0 ? `<div class="card-place">${escapeHtml(subParts.join(' · '))}</div>` : ''}
        </div>
        <button
          type="button"
          class="vote-btn ${hasVoted ? 'voted' : ''}"
          data-action="toggle-vote"
          data-id="${escapeHtml(rest.id)}"
          data-stop-prop="1"
          aria-pressed="${hasVoted ? 'true' : 'false'}"
          title="${hasVoted ? '투표 취소' : '투표하기'}"
        >
          <span class="vote-heart">${sfIcon('heart', 17, { filled: hasVoted })}</span>
          <span class="vote-num">${votes.length}</span>
        </button>
      </div>

      ${rest.tags && rest.tags.length > 0 ? `
        <div class="tag-list">
          ${rest.tags.map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`).join('')}
        </div>
      ` : ''}

      ${rest.memo ? `<p class="card-memo">${escapeHtml(rest.memo)}</p>` : ''}

      ${votes.length > 0 ? `
        <div class="voter-row">
          ${votes.map((v) => `<span class="voter-pill">${escapeHtml(v)}</span>`).join('')}
        </div>
      ` : ''}

      <div class="card-footer">
        <div class="map-links">
          <button
            type="button"
            class="map-link map-focus-btn"
            data-action="focus-place-on-map"
            data-id="${escapeHtml(rest.id)}"
            data-stop-prop="1"
            title="지도에서 위치 보기"
          >
            지도 보기
          </button>
          <a class="map-link naver ${directNaver ? 'is-direct' : ''}" href="${escapeHtml(naverUrl)}" target="_blank" rel="noopener noreferrer" data-stop-prop="1">네이버지도${directNaver ? ' ↗' : ''}</a>
          <a class="map-link kakao ${directKakao ? 'is-direct' : ''}" href="${escapeHtml(kakaoUrl)}" target="_blank" rel="noopener noreferrer" data-stop-prop="1">카카오맵${directKakao ? ' ↗' : ''}</a>
          <a class="map-link google ${directGoogle ? 'is-direct' : ''}" href="${escapeHtml(googleUrl)}" target="_blank" rel="noopener noreferrer" data-stop-prop="1">구글맵${directGoogle ? ' ↗' : ''}</a>
        </div>
        <button
          type="button"
          class="btn btn-sm ${isScheduled ? 'btn-secondary' : 'btn-accent'}"
          data-action="open-promote-modal"
          data-id="${escapeHtml(rest.id)}"
          data-stop-prop="1"
        >
          ${isScheduled ? '일정에 추가' : '일정에 반영'}
        </button>
      </div>
    </article>
  `;
}

/* ===========================
 * Tab 3: 메모 & 체크리스트
 * =========================== */

function renderChecklistTab(state) {
  const { data, ui } = state;
  const all = data.checklist || [];
  const filtered = ui.checklistFilter === 'all'
    ? all
    : all.filter((c) => c.category === ui.checklistFilter);

  const doneCount = filtered.filter((c) => c.checked).length;
  const totalCount = filtered.length;
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  const sorted = [...filtered].sort((a, b) => Number(a.checked) - Number(b.checked));

  return `
    <div class="section-toolbar">
      <div class="filter-pills" role="tablist" aria-label="메모 분류 필터">
        ${CHECKLIST_CATEGORIES.map((cat) => `
          <button type="button" class="filter-pill ${ui.checklistFilter === cat.id ? 'active' : ''}" data-action="filter-checklist" data-category="${cat.id}">
            ${cat.id === 'all' ? '' : `<span class="cat-dot" style="background:${cat.color};"></span>`}${escapeHtml(cat.label)}
          </button>
        `).join('')}
      </div>
      <span class="meta-attr" style="font-weight:700;">완료 ${doneCount} / ${totalCount} (${pct}%)</span>
    </div>

    <div class="progress-bar-wrap" aria-label="체크리스트 진행률">
      <div class="progress-bar-fill" style="width:${pct}%"></div>
    </div>

    <form class="quick-add-box" data-form="quick-checklist">
      <select name="category" aria-label="분류">
        ${CHECKLIST_CATEGORIES.filter((c) => c.id !== 'all').map((cat) => `
          <option value="${cat.id}" ${ui.checklistFilter === cat.id ? 'selected' : ''}>${escapeHtml(cat.label)}</option>
        `).join('')}
      </select>
      <input
        type="text"
        name="text"
        placeholder="준비물, 숙소 메모, 회비 내역 입력 후 Enter"
        maxlength="400"
        required
        autocomplete="off"
      >
      <button type="submit" class="btn btn-primary">추가</button>
    </form>

    ${sorted.length === 0 ? `
      <div class="empty-state">
        <div class="empty-state-title">등록된 메모가 없어요</div>
        <div class="empty-state-sub">위 입력칸에서 준비물이나 메모를 바로 적어보세요.</div>
      </div>
    ` : `
      <div class="checklist-list">
        ${sorted.map((item) => {
          const cat = getChecklistCategoryMeta(item.category);
          return `
            <div class="checklist-item ${item.checked ? 'is-checked' : ''}">
              <button
                type="button"
                class="check-toggle-btn ${item.checked ? 'checked' : ''}"
                data-action="toggle-checklist"
                data-id="${escapeHtml(item.id)}"
                aria-label="완료 토글"
              >
                ${item.checked ? '✓' : ''}
              </button>
              <div class="checklist-body" data-action="edit-checklist" data-id="${escapeHtml(item.id)}">
                <div class="checklist-text">${escapeHtml(item.text)}</div>
                <div class="checklist-meta">
                  <span class="cat-badge">
                    <span class="cat-dot" style="background:${cat.color};"></span>
                    ${escapeHtml(cat.label)}
                  </span>
                  ${item.updatedBy ? `<span>작성: ${escapeHtml(item.updatedBy)}</span>` : ''}
                  ${item.checked && item.checkedBy ? `<span>· 체크: ${escapeHtml(item.checkedBy)}</span>` : ''}
                </div>
              </div>
              <button
                type="button"
                class="icon-btn icon-only checklist-delete-btn"
                data-action="delete-checklist"
                data-id="${escapeHtml(item.id)}"
                aria-label="삭제"
                title="삭제"
              >
                ${sfIcon('trash', 15)}
              </button>
            </div>
          `;
        }).join('')}
      </div>
    `}
  `;
}

/* ===========================
 * Tab 4: 시트 연동 & 설정
 * =========================== */

function renderSetupTab(state, { codeGsText, codeGsLoaded }) {
  const { data, mode, backendType, apiUrl, tripId = '', savedTrips = [], defaultApiUrl, isDefaultSheet, pin, pinProtected, errorMessage } = state;
  const pageUrl = typeof window !== 'undefined' ? window.location.href : '';
  const effectiveDefault = defaultApiUrl !== undefined ? defaultApiUrl : DEFAULT_API_URL;
  const shareUrl = buildShareLink(pageUrl, apiUrl, effectiveDefault, tripId);
  const isFirebase = mode === 'remote' && (backendType === 'firebase' || isFirebaseUrl(apiUrl));
  const isDefaultFirebase = isFirebaseUrl(effectiveDefault);
  const preferNamespaceSplit = isFirebase || (mode !== 'remote' && isDefaultFirebase);
  const hasCustomAdminPin = Boolean(String(data?.meta?.adminPin || '').trim());

  return `
    <section class="admin-banner-card" data-testid="admin-mode-banner" aria-label="관리자 모드">
      <div class="admin-banner-head">
        <div class="admin-banner-info">
          <div class="admin-banner-title-row">
            <span class="admin-status-badge">
              <span class="status-dot"></span>
              관리자 모드 활성
            </span>
            <h2 class="admin-banner-heading">관리자 모드</h2>
          </div>
          <p class="admin-banner-sub">진입 방법: 여행 제목 5번 연속 탭 또는 #admin</p>
        </div>
        <button type="button" class="btn btn-sm btn-danger" data-action="exit-admin-mode">
          관리자 모드 종료
        </button>
      </div>

      <form class="admin-pin-form" data-form="update-admin-pin">
        <div class="admin-pin-form-label">
          <label class="form-label" for="admin-new-pin">관리자 암호 변경</label>
          <span class="admin-pin-hint">${hasCustomAdminPin ? '사용자 지정 암호 사용 중' : '기본 암호 사용 중'} · 비우고 저장 시 기본 암호 복원</span>
        </div>
        <div class="admin-pin-form-row">
          <input
            id="admin-new-pin"
            name="newAdminPin"
            type="password"
            inputmode="numeric"
            class="form-input"
            placeholder="새 관리자 암호 입력 (비우면 기본값 복원)"
            maxlength="24"
            autocomplete="new-password"
          >
          <button type="submit" class="btn btn-secondary">암호 변경</button>
        </div>
      </form>
    </section>

    <div class="setup-grid">
      <section class="setup-card">
        <h2>여행 분리 · 관리</h2>
        <p class="setup-desc">
          ${preferNamespaceSplit
            ? '여행마다 독립된 <strong>Firebase 경로(<code>/trips/여행ID</code>)</strong>로 즉시 분리됩니다. 별도 서버 설정 없이 새 여행과 공유 링크를 바로 만들 수 있어요.'
            : '여행마다 <strong>별도 백엔드 URL</strong> 또는 <strong>독립 여행 ID(tripId)</strong>로 분리해 데이터가 섞이지 않게 관리합니다.'}
        </p>

        <div class="trip-workspace-list" data-testid="trip-workspace-list">
          ${savedTrips.map((trip) => {
            const isActive = mode === 'remote' && trip.apiUrl === apiUrl && (trip.tripId || '') === (tripId || '');
            const tripIsFb = isFirebaseUrl(trip.apiUrl);
            const modeLabel = trip.isDefault
              ? (tripIsFb ? '기본 Firebase 실시간 (/trips/default)' : '기본 공용 시트')
              : (trip.tripId
                ? (tripIsFb ? `Firebase 경로: /trips/${trip.tripId}` : `분리 ID: ${trip.tripId}`)
                : (tripIsFb ? '별도 Firebase DB' : '별도 구글 시트'));
            return `
              <div class="trip-workspace-item ${isActive ? 'is-active' : ''}">
                <div class="trip-workspace-info">
                  <div class="trip-workspace-name">
                    <span>${escapeHtml(trip.label)}</span>
                    ${isActive ? '<span class="trip-active-badge">현재 열림</span>' : ''}
                  </div>
                  <div class="trip-workspace-meta">${escapeHtml(modeLabel)}</div>
                </div>
                <div class="trip-workspace-actions">
                  ${!isActive ? `
                    <button type="button" class="btn btn-sm btn-primary" data-action="switch-trip-workspace" data-id="${escapeHtml(trip.id)}">전환</button>
                  ` : ''}
                  <button type="button" class="btn btn-sm btn-secondary" data-action="copy-trip-link" data-id="${escapeHtml(trip.id)}">링크</button>
                  ${!trip.isDefault ? `
                    <button type="button" class="btn btn-sm btn-danger" data-action="remove-trip-workspace" data-id="${escapeHtml(trip.id)}">제거</button>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>

        <form class="trip-add-box" data-form="add-trip-workspace">
          <div class="trip-add-title">새 여행 추가</div>
          <div class="form-group">
            <label class="form-label" for="new-trip-label">여행 이름 <span class="req">*</span></label>
            <input id="new-trip-label" name="label" type="text" class="form-input" placeholder="예: 오사카 가족여행" maxlength="40" required>
          </div>
          <div class="form-group">
            <label class="form-label" for="new-trip-mode">저장 분리 방식</label>
            <select id="new-trip-mode" name="splitMode" class="form-select" data-trip-split-mode="1">
              <option value="namespace" ${preferNamespaceSplit ? 'selected' : ''}>${preferNamespaceSplit ? 'Firebase 여행 ID로 즉시 분리 (권장 · 설정 불필요)' : '같은 백엔드 내 여행 ID 분리 (tripId)'}</option>
              <option value="sheet" ${!preferNamespaceSplit ? 'selected' : ''}>별도 백엔드 URL 연결 (Firebase / 구글 시트)</option>
            </select>
          </div>
          <div class="form-group" data-trip-field="namespace" ${preferNamespaceSplit ? '' : 'hidden'}>
            <label class="form-label" for="new-trip-id">여행 ID (영문·숫자) <span class="opt">비우면 자동 생성</span></label>
            <input id="new-trip-id" name="tripId" type="text" class="form-input" placeholder="예: osaka2026" maxlength="24" pattern="[A-Za-z0-9_-]*">
          </div>
          <div class="form-group" data-trip-field="sheet" ${preferNamespaceSplit ? 'hidden' : ''}>
            <label class="form-label" for="new-trip-url">백엔드 URL <span class="req">*</span></label>
            <input id="new-trip-url" name="apiUrl" type="url" class="form-input" placeholder="https://...firebasedatabase.app 또는 https://script.google.com/.../exec">
          </div>
          <button type="submit" class="btn btn-sm btn-primary">새 여행 만들기 & 전환</button>
        </form>

        <hr class="setup-divider">

        <h2>실시간 백엔드 연결</h2>
        <p class="setup-desc">
          별도 로그인 없이 링크 하나로 가족이 동시에 일정·장소·체크리스트를 실시간 편집합니다.
        </p>

        ${mode === 'remote' && isFirebase && isDefaultSheet ? `
          <div class="highlight-box highlight-success" data-testid="backend-status-box">
            <strong>Firebase 실시간 연결됨</strong> — 별도 설정 없이 기본 주소만으로 모든 가족이 0.2초 실시간 공유·편집 중입니다.
          </div>
        ` : mode === 'remote' && isFirebase ? `
          <div class="highlight-box highlight-info" data-testid="backend-status-box">
            <strong>Firebase 실시간 연결됨${tripId ? ` · 분리 여행 (${escapeHtml(tripId)})` : ' (커스텀 DB)'}</strong> — 다른 가족에게는 아래 공유 링크를 전달하세요.
          </div>
        ` : mode === 'remote' && isDefaultSheet ? `
          <div class="highlight-box highlight-success" data-testid="backend-status-box">
            <strong>기본 공유 시트에 자동 연결됨</strong> — 별도 설정 없이 기본 주소만으로 모든 가족이 실시간 공유·편집 중입니다.
          </div>
        ` : mode === 'remote' ? `
          <div class="highlight-box highlight-info" data-testid="backend-status-box">
            <strong>${tripId ? `분리 여행(${escapeHtml(tripId)}) 연결됨` : '커스텀 구글 시트에 연결됨'}</strong> — 다른 가족에게는 아래 공유 링크를 전달하세요.
          </div>
        ` : ''}

        ${errorMessage ? `
          <div class="highlight-box highlight-danger">
            ${escapeHtml(errorMessage)}
          </div>
        ` : ''}

        <form data-form="connect-sheet">
          <div class="form-group">
            <label class="form-label" for="setup-api-url">
              백엔드 URL <span class="opt">Firebase RTDB 또는 Google Apps Script</span>
            </label>
            <input
              id="setup-api-url"
              name="apiUrl"
              type="url"
              class="form-input"
              placeholder="https://...firebasedatabase.app 또는 https://script.google.com/macros/s/.../exec"
              value="${escapeHtml(apiUrl)}"
              required
            >
          </div>

          <div class="form-group">
            <label class="form-label" for="setup-pin">
              가족 비밀번호 (PIN) <span class="opt">선택 사항 · 기본 OFF</span>
            </label>
            <input
              id="setup-pin"
              name="pin"
              type="password"
              class="form-input"
              placeholder="설정된 경우에만 입력 (기본은 비워두기)"
              value="${escapeHtml(pin)}"
              autocomplete="off"
            >
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="submit" class="btn btn-primary">연결 테스트 & 저장</button>
            ${effectiveDefault && (!isDefaultSheet || mode !== 'remote') ? `
              <button type="button" class="btn btn-accent" data-action="restore-default-sheet">${isDefaultFirebase ? '기본 Firebase로 복원' : '기본 공유 시트로 복원'}</button>
            ` : ''}
            ${mode === 'remote' ? `
              <button type="button" class="btn btn-secondary" data-action="disconnect-sheet">체험 모드로 전환</button>
            ` : `
              <button type="button" class="btn btn-secondary" data-action="reset-demo">로컬 데이터 비우기</button>
            `}
          </div>
        </form>

        <hr class="setup-divider">

        <h2>가족 공유 링크</h2>
        <p class="setup-desc">
          ${mode === 'remote' && isDefaultSheet
            ? '기본 실시간 백엔드가 연결되어 있어 짧은 주소만 공유하면 모든 가족이 로그인 없이 바로 함께 편집할 수 있어요.'
            : mode === 'remote'
              ? '이 링크를 공유하면 다른 가족은 설정이나 로그인 없이 바로 이 여행에 입장해 함께 편집할 수 있어요.'
              : '먼저 위에서 Firebase 또는 구글 시트 URL을 연결하면 자동 연결 공유 링크가 생성됩니다.'}
          ${pinProtected ? '<br>보안상 링크에는 PIN이 포함되지 않으며, 접속 시 PIN만 한 번 입력합니다.' : ''}
        </p>

        <div class="share-box">
          <input
            type="text"
            class="form-input"
            readonly
            value="${escapeHtml(shareUrl || (typeof window !== 'undefined' ? window.location.href.split('#')[0] : ''))}"
            aria-label="공유 링크"
          >
          <button type="button" class="btn btn-accent" data-action="copy-share-link">
            링크 복사
          </button>
        </div>

        ${mode === 'remote' ? `
          <hr class="setup-divider">
          <h2>여행 PIN 보호 설정 <span class="setup-heading-opt">(선택 사항)</span></h2>
          <p class="setup-desc">
            현재 상태: <strong>${pinProtected ? 'PIN 보호 켜짐' : '꺼짐 (링크 클릭 즉시 입장)'}</strong>
          </p>
          <form data-form="update-sheet-pin" style="display:flex;gap:8px;flex-wrap:wrap;">
            <input type="text" name="newPin" class="form-input" style="flex:1;min-width:150px;" placeholder="새 PIN 입력 (비우고 저장하면 해제)" maxlength="20" autocomplete="off">
            <button type="submit" class="btn btn-secondary">PIN 저장/해제</button>
          </form>
        ` : ''}
      </section>

      <section class="setup-card setup-card-collapsible">
        <details class="setup-accordion" data-setup-accordion="apps-script">
          <summary class="setup-accordion-summary">
            <div>
              <div class="setup-accordion-title">구글 시트로 직접 연동하기 (선택)</div>
              <div class="setup-accordion-sub">Firebase 대신 개인 Google Sheets 백엔드를 쓰고 싶을 때</div>
            </div>
            <span class="setup-accordion-chevron" aria-hidden="true">›</span>
          </summary>

          <div class="setup-accordion-body">
            <ol class="step-list">
              <li><strong>구글 시트 새로 만들기:</strong> Google Drive에서 새 스프레드시트를 만듭니다. (탭/헤더는 자동 생성됩니다.)</li>
              <li><strong>Apps Script 붙여넣기:</strong> 상단 메뉴 <code>확장 프로그램 &gt; Apps Script</code>를 열고, 기본 코드를 모두 지운 뒤 아래 <strong>Code.gs</strong> 전체를 붙여넣고 저장합니다.</li>
              <li><strong>웹 앱으로 배포하기:</strong> 우측 상단 <code>배포 &gt; 새 배포</code> → 유형 <strong>웹 앱</strong> 선택 → URL(<code>.../exec</code>)을 복사해 위 백엔드 URL 칸에 붙여넣으세요.</li>
            </ol>

            <div class="highlight-box">
              <strong>무로그인 공유 핵심 설정:</strong><br>
              · <strong>다음 사용자 권한으로 실행:</strong> <code>나 (본인 계정)</code><br>
              · <strong>액세스 권한이 있는 사용자:</strong> 반드시 <code>모든 사용자 (Anyone)</code> 선택
            </div>

            <div class="code-viewer-head">
              <strong>apps-script/Code.gs</strong>
              <button type="button" class="btn btn-sm btn-primary" data-action="copy-code-gs">
                Code.gs 전체 복사
              </button>
            </div>
            <pre class="code-pre" id="code-gs-preview">${escapeHtml(codeGsLoaded ? codeGsText : 'Code.gs 불러오는 중...')}</pre>
          </div>
        </details>
      </section>
    </div>
  `;
}

/* ===========================
 * Modals
 * =========================== */

export function renderScheduleModal(item = null, defaultDay = 1, tripDays = DEFAULT_TRIP_DAYS, startDate = '') {
  const isEdit = Boolean(item && item.id);
  const data = item || {
    day: defaultDay,
    time: '10:00',
    category: 'tour',
    status: 'confirmed',
    title: '',
    place: '',
    mapUrl: '',
    memo: ''
  };
  const selectedDay = clampTripDays(data.day || defaultDay || 1, 1);
  const maxDayOption = clampTripDays(Math.max(clampTripDays(tripDays), selectedDay));
  const dayOptions = Array.from({ length: maxDayOption }, (_, i) => i + 1);

  return `
    <div class="modal-backdrop" data-modal-backdrop="1">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="${isEdit ? '일정 수정' : '새 일정 추가'}">
        <div class="modal-header">
          <h2 class="modal-title">${isEdit ? '일정 수정' : '새 일정 추가'}</h2>
          <button type="button" class="modal-close" data-action="close-modal" aria-label="닫기">${sfIcon('close', 15)}</button>
        </div>
        <form data-form="save-schedule">
          <input type="hidden" name="id" value="${escapeHtml(data.id || '')}">
          <input type="hidden" name="version" value="${escapeHtml(data.version || '')}">

          <div class="form-row-2">
            <div class="form-group">
              <label class="form-label" for="sch-day">일차</label>
              <select id="sch-day" name="day" class="form-select">
                ${dayOptions.map((d) => `
                  <option value="${d}" ${selectedDay === d ? 'selected' : ''}>${escapeHtml(formatDayLabel(startDate, d))}</option>
                `).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="sch-time">시간 <span class="req">*</span></label>
              <input id="sch-time" name="time" type="time" class="form-input" value="${escapeHtml(normalizeTime(data.time) || '10:00')}" required>
            </div>
          </div>

          <div class="preset-row" style="margin-top:-6px;margin-bottom:12px;">
            ${TIME_PRESETS.map((t) => `
              <button type="button" class="preset-chip" data-action="set-time-preset" data-target="sch-time" data-time="${t}">${t}</button>
            `).join('')}
          </div>

          <div class="form-group">
            <label class="form-label" for="sch-title">일정 제목 <span class="req">*</span></label>
            <input id="sch-title" name="title" type="text" class="form-input" placeholder="예: 경포해변 산책, 점심 식사" value="${escapeHtml(data.title || '')}" maxlength="100" required autofocus>
          </div>

          <div class="form-row-2">
            <div class="form-group">
              <label class="form-label" for="sch-cat">분류 <span class="opt">선택</span></label>
              <select id="sch-cat" name="category" class="form-select">
                ${SCHEDULE_CATEGORIES.map((c) => `
                  <option value="${c.id}" ${data.category === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>
                `).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="sch-status">상태</label>
              <select id="sch-status" name="status" class="form-select">
                <option value="confirmed" ${data.status !== 'candidate' ? 'selected' : ''}>확정</option>
                <option value="candidate" ${data.status === 'candidate' ? 'selected' : ''}>후보</option>
              </select>
            </div>
          </div>

          <div class="map-paste-card">
            <div class="map-paste-head">
              <span class="map-paste-title">지도 공유 붙여넣기</span>
              <button type="button" class="btn btn-sm btn-tinted" data-action="paste-map-clipboard">
                클립보드 붙여넣기
              </button>
            </div>
            <textarea
              class="map-paste-input"
              rows="2"
              data-map-paste-box="1"
              placeholder="네이버·카카오·구글지도에서 복사한 내용을 붙여넣으세요"
            ></textarea>
            <div class="map-paste-preview" data-map-paste-preview="1" aria-live="polite"></div>
            <div class="map-paste-status" data-map-paste-status="1" aria-live="polite"></div>
          </div>

          <div class="form-group">
            <label class="form-label" for="sch-place">장소 이름 <span class="opt">선택</span></label>
            <input id="sch-place" name="place" type="text" class="form-input" data-map-smart-field="place" placeholder="예: 황리단길 공영주차장" value="${escapeHtml(data.place || '')}" maxlength="120">
          </div>

          <div class="form-group">
            <label class="form-label" for="sch-map">지도 링크 <span class="opt">선택 (비워두면 자동 검색)</span></label>
            <input id="sch-map" name="mapUrl" type="text" inputmode="url" class="form-input" data-map-smart-field="url" placeholder="https://naver.me/... 또는 지도 공유 문구 붙여넣기" value="${escapeHtml(extractFirstUrl(data.mapUrl || ''))}">
          </div>

          <div class="form-group">
            <label class="form-label" for="sch-memo">메모 <span class="opt">선택</span></label>
            <textarea id="sch-memo" name="memo" class="form-textarea" placeholder="주차 팁, 예약 시간, 준비물 등" maxlength="580">${escapeHtml(data.memo || '')}</textarea>
          </div>

          <div class="modal-footer">
            ${isEdit ? `
              <button type="button" class="btn btn-danger btn-sm" data-action="delete-schedule" data-id="${escapeHtml(data.id)}">삭제</button>
            ` : '<span></span>'}
            <div class="modal-footer-right">
              <button type="button" class="btn btn-secondary" data-action="close-modal">취소</button>
              <button type="submit" class="btn btn-primary">저장</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function renderRestaurantModal(item = null, defaultSlot = 'place_food', { autoAdd = false } = {}) {
  const isEdit = Boolean(item && item.id);
  const data = item || {
    slot: defaultSlot === 'all' ? 'place_food' : defaultSlot,
    name: '',
    menu: '',
    price: '',
    tags: [],
    mapUrl: '',
    memo: ''
  };
  const selectedTags = new Set(Array.isArray(data.tags) ? data.tags : []);
  const extraTags = (data.tags || []).filter((t) => !RESTAURANT_TAG_PRESETS.includes(t));

  return `
    <div class="modal-backdrop" data-modal-backdrop="1">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="${isEdit ? '장소 정보 수정' : '장소 추가'}">
        <div class="modal-header">
          <h2 class="modal-title">${isEdit ? '장소 정보 수정' : '장소 추가'}</h2>
          <button type="button" class="modal-close" data-action="close-modal" aria-label="닫기">${sfIcon('close', 15)}</button>
        </div>
        <form data-form="save-restaurant">
          <input type="hidden" name="id" value="${escapeHtml(data.id || '')}">
          <input type="hidden" name="version" value="${escapeHtml(data.version || '')}">

          <div class="map-paste-card">
            <div class="map-paste-head">
              <span class="map-paste-title">지도 공유 붙여넣기</span>
              <button type="button" class="btn btn-sm btn-tinted" data-action="paste-map-clipboard">
                클립보드 붙여넣기
              </button>
            </div>
            <textarea
              class="map-paste-input"
              rows="2"
              data-map-paste-box="1"
              placeholder="네이버·카카오·구글지도에서 복사한 내용을 붙여넣으세요"
            ></textarea>
            ${!isEdit ? `
              <div class="map-paste-options">
                <label class="ios-switch-row">
                  <input type="checkbox" class="ios-switch-input" data-map-auto-add="1" ${autoAdd ? 'checked' : ''}>
                  <span class="ios-switch-track" aria-hidden="true"></span>
                  <span class="ios-switch-label">붙여넣으면 바로 추가</span>
                </label>
              </div>
            ` : ''}
            <div class="map-paste-preview" data-map-paste-preview="1" aria-live="polite"></div>
            <div class="map-paste-status" data-map-paste-status="1" aria-live="polite"></div>
            ${!isEdit ? `
              <button type="button" class="btn btn-primary map-quick-submit-btn" data-action="quick-submit-pasted-place" hidden>
                붙여넣은 장소 바로 추가
              </button>
            ` : ''}
          </div>

          <div class="form-group">
            <label class="form-label" for="rest-name">장소 이름 <span class="req">*</span> <span class="opt">지도 문구 붙여넣기 가능</span></label>
            <input id="rest-name" name="name" type="text" class="form-input" data-map-smart-field="place" placeholder="장소 이름만 입력해도 바로 저장돼요" value="${escapeHtml(data.name || '')}" maxlength="100" required autofocus>
          </div>

          <div class="form-group">
            <label class="form-label" for="rest-slot">장소 분류</label>
            <select id="rest-slot" name="slot" class="form-select">
              <optgroup label="장소 분류">
                ${PLACE_CATEGORIES.filter((c) => c.id !== 'all').map((c) => `
                  <option value="${c.id}" ${data.slot === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>
                `).join('')}
              </optgroup>
              <optgroup label="끼니별 지정 (선택)">
                ${MEAL_SLOTS.filter((s) => s.id !== 'all' && s.id !== 'cafe').map((s) => `
                  <option value="${s.id}" ${data.slot === s.id ? 'selected' : ''}>${escapeHtml(s.label)}</option>
                `).join('')}
              </optgroup>
            </select>
          </div>

          <div class="form-row-2">
            <div class="form-group">
              <label class="form-label" for="rest-menu">대표 메뉴 / 특징 <span class="opt">선택</span></label>
              <input id="rest-menu" name="menu" type="text" class="form-input" placeholder="예: 갈비, 국보 투어, 오션뷰" value="${escapeHtml(data.menu || '')}" maxlength="150">
            </div>
            <div class="form-group">
              <label class="form-label" for="rest-price">가격대 / 입장료 <span class="opt">선택</span></label>
              <input id="rest-price" name="price" type="text" class="form-input" placeholder="예: 1인 2만원, 무료" value="${escapeHtml(data.price || '')}" maxlength="60">
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">특징 태그 <span class="opt">선택</span></label>
            <div class="preset-row" style="margin-top:0;">
              ${RESTAURANT_TAG_PRESETS.map((tag) => `
                <button
                  type="button"
                  class="preset-chip ${selectedTags.has(tag) ? 'selected' : ''}"
                  data-action="toggle-tag-chip"
                  data-tag="${escapeHtml(tag)}"
                >
                  #${escapeHtml(tag)}
                </button>
              `).join('')}
            </div>
            <input type="text" name="extraTags" class="form-input" style="margin-top:8px;" placeholder="추가 태그 (쉼표로 구분, 선택)" value="${escapeHtml(extraTags.join(', '))}">
          </div>

          <div class="form-group">
            <label class="form-label" for="rest-map">지도 링크 <span class="opt">선택</span></label>
            <input id="rest-map" name="mapUrl" type="text" inputmode="url" class="form-input" data-map-smart-field="url" placeholder="https://naver.me/... 또는 지도 공유 문구 붙여넣기" value="${escapeHtml(extractFirstUrl(data.mapUrl || ''))}">
          </div>

          <div class="form-group">
            <label class="form-label" for="rest-memo">주소 / 추천 이유 / 메모 <span class="opt">선택</span></label>
            <textarea id="rest-memo" name="memo" class="form-textarea" placeholder="주소, 주차 팁, 웨이팅, 영업시간 등" maxlength="600">${escapeHtml(data.memo || '')}</textarea>
          </div>

          ${!isEdit ? `
            <label style="display:flex;align-items:center;gap:8px;font-size:0.86rem;font-weight:600;margin-bottom:8px;cursor:pointer;">
              <input type="checkbox" name="autoVote" checked>
              등록하면서 내 투표도 함께 추가하기
            </label>
          ` : `
            <div class="meta-attr">정보를 수정해도 가족들의 기존 투표 기록은 그대로 유지됩니다.</div>
          `}

          <div class="modal-footer">
            ${isEdit ? `
              <button type="button" class="btn btn-danger btn-sm" data-action="delete-restaurant" data-id="${escapeHtml(data.id)}">삭제</button>
            ` : '<span></span>'}
            <div class="modal-footer-right">
              <button type="button" class="btn btn-secondary" data-action="close-modal">취소</button>
              <button type="submit" class="btn btn-primary">${isEdit ? '저장' : '장소 추가'}</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function renderPromoteModal(rest, tripDays = DEFAULT_TRIP_DAYS, startDate = '') {
  const slot = getSlotMeta(rest.slot);
  const totalDays = clampTripDays(tripDays);
  const dayOptions = Array.from({ length: totalDays }, (_, i) => i + 1);
  const defaultDay = Math.min(slot.day || 1, totalDays);
  const memoParts = [];
  if (rest.menu) memoParts.push(`대표메뉴: ${rest.menu}`);
  if (rest.price) memoParts.push(`가격대: ${rest.price}`);
  if (rest.tags?.length) memoParts.push(`특징: ${rest.tags.join(', ')}`);
  if (rest.memo) memoParts.push(rest.memo);
  if (rest.votes?.length) memoParts.push(`투표 ${rest.votes.length}표 (${rest.votes.join(', ')})`);

  return `
    <div class="modal-backdrop" data-modal-backdrop="1">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="일정에 확정 반영">
        <div class="modal-header">
          <h2 class="modal-title">일정에 확정 반영</h2>
          <button type="button" class="modal-close" data-action="close-modal" aria-label="닫기">${sfIcon('close', 15)}</button>
        </div>
        <p class="setup-desc" style="margin-bottom:12px;">
          <strong>${escapeHtml(rest.name)}</strong>을(를) 확정 일정으로 추가합니다.
        </p>
        <form data-form="confirm-promote">
          <input type="hidden" name="restaurantId" value="${escapeHtml(rest.id)}">

          <div class="form-row-2">
            <div class="form-group">
              <label class="form-label" for="prom-day">일차</label>
              <select id="prom-day" name="day" class="form-select">
                ${dayOptions.map((d) => `
                  <option value="${d}" ${defaultDay === d ? 'selected' : ''}>${escapeHtml(formatDayLabel(startDate, d))}</option>
                `).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="prom-time">시간</label>
              <input id="prom-time" name="time" type="time" class="form-input" value="${escapeHtml(slot.time || '12:30')}" required>
            </div>
          </div>

          <div class="preset-row" style="margin-top:-6px;margin-bottom:12px;">
            ${TIME_PRESETS.map((t) => `
              <button type="button" class="preset-chip" data-action="set-time-preset" data-target="prom-time" data-time="${t}">${t}</button>
            `).join('')}
          </div>

          <div class="form-group">
            <label class="form-label" for="prom-title">일정 제목</label>
            <input id="prom-title" name="title" type="text" class="form-input" value="${escapeHtml(`${slot.label} - ${rest.name}`)}" required>
          </div>

          <div class="form-group">
            <label class="form-label" for="prom-memo">일정 메모</label>
            <textarea id="prom-memo" name="memo" class="form-textarea">${escapeHtml(memoParts.join(' / '))}</textarea>
          </div>

          <div class="modal-footer">
            <span></span>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-secondary" data-action="close-modal">취소</button>
              <button type="submit" class="btn btn-accent">확정 일정에 추가</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function renderChecklistEditModal(item) {
  return `
    <div class="modal-backdrop" data-modal-backdrop="1">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="메모 수정">
        <div class="modal-header">
          <h2 class="modal-title">메모 수정</h2>
          <button type="button" class="modal-close" data-action="close-modal" aria-label="닫기">${sfIcon('close', 15)}</button>
        </div>
        <form data-form="save-checklist-edit">
          <input type="hidden" name="id" value="${escapeHtml(item.id)}">
          <input type="hidden" name="version" value="${escapeHtml(item.version || '')}">

          <div class="form-group">
            <label class="form-label" for="chk-cat">분류</label>
            <select id="chk-cat" name="category" class="form-select">
              ${CHECKLIST_CATEGORIES.filter((c) => c.id !== 'all').map((c) => `
                <option value="${c.id}" ${item.category === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>
              `).join('')}
            </select>
          </div>

          <div class="form-group">
            <label class="form-label" for="chk-text">내용 <span class="req">*</span></label>
            <textarea id="chk-text" name="text" class="form-textarea" required autofocus>${escapeHtml(item.text || '')}</textarea>
          </div>

          <div class="modal-footer">
            <button type="button" class="btn btn-danger btn-sm" data-action="delete-checklist" data-id="${escapeHtml(item.id)}">삭제</button>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-secondary" data-action="close-modal">취소</button>
              <button type="submit" class="btn btn-primary">저장</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function renderMetaModal(meta) {
  const days = clampTripDays(meta?.days ?? DEFAULT_TRIP_DAYS);
  const startDate = normalizeDate(meta?.startDate);
  const endDate = calculateEndDate(startDate, days);
  const dayChoices = Array.from({ length: MAX_TRIP_DAYS - MIN_TRIP_DAYS + 1 }, (_, i) => i + MIN_TRIP_DAYS);

  return `
    <div class="modal-backdrop" data-modal-backdrop="1">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="여행 정보 수정">
        <div class="modal-header">
          <h2 class="modal-title">여행 정보 수정</h2>
          <button type="button" class="modal-close" data-action="close-modal" aria-label="닫기">${sfIcon('close', 15)}</button>
        </div>
        <form data-form="save-meta">
          <div class="form-group">
            <label class="form-label" for="meta-title">여행 제목 <span class="req">*</span></label>
            <input id="meta-title" name="title" type="text" class="form-input" value="${escapeHtml(meta?.title || '')}" maxlength="80" required>
          </div>

          <div class="form-row-2">
            <div class="form-group">
              <label class="form-label" for="meta-date">시작일 (1일차)</label>
              <input id="meta-date" name="startDate" type="date" class="form-input" data-meta-date="start" value="${escapeHtml(startDate)}">
            </div>
            <div class="form-group">
              <label class="form-label" for="meta-end-date">종료일</label>
              <input id="meta-end-date" name="endDate" type="date" class="form-input" data-meta-date="end" value="${escapeHtml(endDate)}" ${startDate ? `min="${escapeHtml(startDate)}"` : ''}>
            </div>
          </div>

          <div class="form-group">
            <label class="form-label" for="meta-days">여행 기간 <span class="opt">1일 ~ 14일 자유 설정</span></label>
            <select id="meta-days" name="days" class="form-select" data-meta-days="1">
              ${dayChoices.map((d) => `
                <option value="${d}" ${days === d ? 'selected' : ''}>${escapeHtml(formatTripDuration(d))} (${d}일)</option>
              `).join('')}
            </select>
          </div>

          <div class="form-group">
            <label class="form-label" for="meta-notice">상단 가족 공지 <span class="opt">선택</span></label>
            <textarea id="meta-notice" name="notice" class="form-textarea" placeholder="예: 출발 전날까지 장소 투표 마감" maxlength="480">${escapeHtml(meta?.notice || '')}</textarea>
          </div>
          <div class="modal-footer">
            <span></span>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-secondary" data-action="close-modal">취소</button>
              <button type="submit" class="btn btn-primary">저장</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function renderNicknameModal(currentName) {
  return `
    <div class="modal-backdrop" data-modal-backdrop="1">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="내 별명 설정">
        <div class="modal-header">
          <h2 class="modal-title">내 이름 / 가족 별명</h2>
          <button type="button" class="modal-close" data-action="close-modal" aria-label="닫기">${sfIcon('close', 15)}</button>
        </div>
        <p class="setup-desc">투표와 수정 내역에 표시되는 이름이에요. 로그인 없이 언제든 바꿀 수 있어요.</p>
        <div class="nickname-chips" style="margin-bottom:14px;">
          ${QUICK_NICKNAMES.map((name) => `
            <button type="button" class="chip-btn ${currentName === name ? 'active' : ''}" data-action="pick-nickname-modal" data-name="${escapeHtml(name)}">
              ${escapeHtml(name)}
            </button>
          `).join('')}
        </div>
        <form data-form="save-nickname">
          <div class="form-group">
            <label class="form-label" for="nick-input">직접 입력</label>
            <input id="nick-input" name="nickname" type="text" class="form-input" value="${escapeHtml(currentName)}" maxlength="24" placeholder="예: 우리집 아빠, 민수네 엄마" required>
          </div>
          <div class="modal-footer">
            <span></span>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-secondary" data-action="close-modal">취소</button>
              <button type="submit" class="btn btn-primary">저장</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function renderConflictModal({ entity, latestItem, myDraft }) {
  const editor = latestItem?.updatedBy || '다른 가족';
  const latestLabel = entity === 'schedule'
    ? `[${latestItem.day}일차 ${latestItem.time}] ${latestItem.title} ${latestItem.memo ? `(${latestItem.memo})` : ''}`
    : entity === 'restaurant'
      ? `${latestItem.name} ${latestItem.menu ? `- ${latestItem.menu}` : ''} ${latestItem.memo ? `(${latestItem.memo})` : ''}`
      : `${latestItem.text}`;

  const draftLabel = entity === 'schedule'
    ? `[${myDraft.day}일차 ${myDraft.time}] ${myDraft.title} ${myDraft.memo ? `(${myDraft.memo})` : ''}`
    : entity === 'restaurant'
      ? `${myDraft.name} ${myDraft.menu ? `- ${myDraft.menu}` : ''} ${myDraft.memo ? `(${myDraft.memo})` : ''}`
      : `${myDraft.text}`;

  return `
    <div class="modal-backdrop" data-modal-backdrop="1">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="동시 수정 충돌 알림">
        <div class="modal-header">
          <h2 class="modal-title">${escapeHtml(editor)}님이 방금 수정했어요</h2>
          <button type="button" class="modal-close" data-action="close-modal" aria-label="닫기">${sfIcon('close', 15)}</button>
        </div>
        <p class="setup-desc">같은 항목을 동시에 편집해서 덮어쓰기를 방지했어요. 어떤 내용으로 반영할까요?</p>

        <div class="conflict-diff">
          <strong>최신 저장 내용 (${escapeHtml(editor)}님 저장)</strong>
          <div>${escapeHtml(latestLabel)}</div>
        </div>
        <div class="conflict-diff">
          <strong>내가 입력한 내용</strong>
          <div>${escapeHtml(draftLabel)}</div>
        </div>

        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-action="conflict-use-latest">
            최신 내용 보기
          </button>
          <button type="button" class="btn btn-primary" data-action="conflict-force-save">
            내 내용으로 덮어쓰기
          </button>
        </div>
      </div>
    </div>
  `;
}

export function renderPinPromptModal(errorMessage) {
  return `
    <div class="modal-backdrop">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="가족 비밀번호 입력">
        <div class="modal-header">
          <h2 class="modal-title">가족 비밀번호(PIN) 입력</h2>
        </div>
        <p class="setup-desc">이 jTravel 여행은 가족 PIN으로 보호되어 있어요. PIN을 한 번만 입력하면 이 기기에 기억됩니다.</p>
        ${errorMessage ? `<div class="highlight-box highlight-danger">${escapeHtml(errorMessage)}</div>` : ''}
        <form data-form="submit-pin">
          <div class="form-group">
            <label class="form-label" for="pin-prompt-input">비밀번호 (PIN)</label>
            <input id="pin-prompt-input" name="pin" type="password" class="form-input" placeholder="가족에게 받은 PIN 입력" required autofocus>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary btn-sm" data-action="disconnect-sheet">체험 모드로 돌아가기</button>
            <button type="submit" class="btn btn-primary">입장하기</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function renderAdminUnlockModal(errorMessage = '', { remember = true } = {}) {
  return `
    <div class="modal-backdrop" data-modal-backdrop="1">
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label="관리자 모드" data-testid="admin-unlock-modal">
        <div class="modal-header">
          <h2 class="modal-title">관리자 모드</h2>
          <button type="button" class="modal-close" data-action="close-modal" aria-label="닫기">${sfIcon('close', 15)}</button>
        </div>
        <p class="setup-desc">여행 분리 및 백엔드 설정을 열려면 관리자 암호를 입력해 주세요.</p>
        ${errorMessage ? `<div class="highlight-box highlight-danger" role="alert" data-testid="admin-pin-error">${escapeHtml(errorMessage)}</div>` : ''}
        <form data-form="unlock-admin">
          <div class="form-group">
            <label class="form-label" for="admin-pin-input">관리자 암호</label>
            <input
              id="admin-pin-input"
              name="adminPin"
              type="password"
              inputmode="numeric"
              class="form-input"
              placeholder="관리자 암호 입력"
              maxlength="24"
              autocomplete="off"
              required
              autofocus
            >
          </div>
          <label class="admin-remember-row">
            <input type="checkbox" name="rememberAdmin" ${remember ? 'checked' : ''}>
            <span>이 기기에서 관리자 유지</span>
          </label>
          <div class="modal-footer">
            <span></span>
            <div class="modal-footer-right">
              <button type="button" class="btn btn-secondary" data-action="close-modal">취소</button>
              <button type="submit" class="btn btn-primary">확인</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `;
}
