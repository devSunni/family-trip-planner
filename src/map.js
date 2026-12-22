/**
 * Apple Maps 스타일 인터랙티브 지도 컨트롤러 (Leaflet + VWorld 한국어 지도 / OSM 폴백)
 * - 백그라운드 5초 폴링·검색·필터 변경 시에도 지도 인스턴스(팬/줌)를 파괴하지 않고 핀만 부드럽게 갱신
 * - 핀 선택 시 하단 프리뷰 카드 위쪽 가시 영역 중앙으로 부드럽게 포커스 + 플로팅 장소명 콜아웃 + 펄스 링
 * - 목록 -> 지도 바로가기 포커스 지원
 * - 신규 장소 자동 백그라운드 지오코딩 + localStorage 캐시
 * - Apple Maps 기하학적 미니멀 핀, 글래스 컨트롤, 일차별 동선(1~14일), 하단 프리뷰 카드
 */

import {
  DEFAULT_TRIP_DAYS,
  getPlaceCategoryGroup,
  getPlaceCategoryMeta,
  getPlaceDisplayBadge,
  isDirectNaverUrl,
  isDirectKakaoUrl,
  isDirectGoogleUrl,
  buildNaverMapUrl,
  buildKakaoMapUrl,
  buildGoogleMapUrl
} from './constants.js?v=11';
import { escapeHtml, extractFirstUrl, getTripCacheKey } from './share.js?v=11';
import {
  GEOCODE_CACHE_KEY,
  isKoreanCoord,
  resolvePlaceCoordsSync,
  geocodePlace,
  buildDayRoutePolylines,
  extractAddressFromMemo
} from './map-coords.js?v=11';

const VWORLD_TILE_URL = 'https://xdworld.vworld.kr/2d/Base/service/{z}/{x}/{y}.png';
const VWORLD_ATTRIBUTION = '&copy; <a href="https://www.vworld.kr" target="_blank" rel="noopener">VWorld</a>';
const CARTO_VOYAGER_URL = 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';
const CARTO_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OSM</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>';
const OSM_FALLBACK_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

export function shouldUseGlobalBasemap(lat, lng) {
  return !isKoreanCoord(Number(lat), Number(lng));
}

// 기본 중심 (경주 시내·보문단지 중앙)
const DEFAULT_CENTER = [35.8365, 129.245];
const DEFAULT_ZOOM = 12;

function pinGlyphSvg(group) {
  const attrs = 'width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  switch (group) {
    case 'place_food':
      return `<svg ${attrs}><path d="M5 2.5v4.5M3.5 2.5v3a1.5 1.5 0 0 0 3 0v-3M5 7v6.5M11 2.5v11M11 2.5c1.6.4 2.2 1.8 2.2 3.5S12.6 8.5 11 8.5"/></svg>`;
    case 'place_cafe':
      return `<svg ${attrs}><path d="M3 5.5h8v4.2a3.3 3.3 0 0 1-3.3 3.3H6.3A3.3 3.3 0 0 1 3 9.7V5.5Z"/><path d="M11 6.5h1.5a1.5 1.5 0 0 1 0 3H11"/></svg>`;
    case 'place_tour':
      return `<svg ${attrs}><circle cx="8" cy="8" r="5.5"/><polygon points="10.4,5.6 8.9,8.9 5.6,10.4 7.1,7.1" fill="currentColor" stroke="none"/></svg>`;
    case 'place_stay':
      return `<svg ${attrs}><path d="M2.5 8 8 3.2 13.5 8"/><path d="M4.2 7.2V13h7.6V7.2"/></svg>`;
    default:
      return `<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="3" fill="currentColor"/></svg>`;
  }
}

function heartIconSvg(filled = false, size = 15) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z"/></svg>`;
}

function closeIconSvg(size = 14) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>`;
}

export const PLACE_PIN_STYLES = {
  place_food: { bg: '#FF6B35', label: '식당' },
  place_cafe: { bg: '#AF7A4B', label: '카페' },
  place_tour: { bg: '#007AFF', label: '관광' },
  place_stay: { bg: '#5856D6', label: '숙소' },
  place_etc: { bg: '#6E6E73', label: '기타' }
};

function createApplePinIcon(L, { group, scheduledDays, isSelected, name }) {
  const style = PLACE_PIN_STYLES[group] || PLACE_PIN_STYLES.place_etc;
  const hasDays = Array.isArray(scheduledDays) && scheduledDays.length > 0;
  const dayLabel = hasDays ? `${scheduledDays.join('·')}일` : '';

  const html = `
    <div class="apple-map-pin ${isSelected ? 'is-selected' : ''} ${hasDays ? 'is-scheduled' : ''}" style="--pin-bg:${style.bg};" aria-label="${escapeHtml(name || '')}">
      ${isSelected ? '<span class="apple-map-pin-pulse" aria-hidden="true"></span>' : ''}
      <span class="apple-map-pin-circle">${pinGlyphSvg(group)}</span>
      <span class="apple-map-pin-tail"></span>
      ${hasDays ? `<span class="apple-map-pin-day">${escapeHtml(dayLabel)}</span>` : ''}
    </div>
  `;

  return L.divIcon({
    className: 'apple-map-pin-wrapper',
    html,
    iconSize: [32, 38],
    iconAnchor: [16, 36],
    popupAnchor: [0, -34]
  });
}

function createRouteStopIcon(L, { order, color }) {
  return L.divIcon({
    className: 'route-stop-badge-wrapper',
    html: `<span class="route-stop-badge" style="background:${color};">${order}</span>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9]
  });
}

/**
 * Apple Maps 하단 프리뷰 카드 HTML 렌더링 (이모지 제거, 타이포그래피·미니멀 SVG 중심)
 */
export function renderMapPreviewCard(place, coords, userName) {
  if (!place) return '';

  const catMeta = getPlaceCategoryMeta(place.slot);
  const badgeText = getPlaceDisplayBadge(place.slot);
  const votes = Array.isArray(place.votes) ? place.votes : [];
  const hasVoted = votes.includes(userName);
  const scheduledDays = Array.isArray(place._scheduledDays) ? place._scheduledDays : [];
  const isScheduled = scheduledDays.length > 0;
  const cleanMap = extractFirstUrl(place.mapUrl);
  const extractedAddr = extractAddressFromMemo(place.memo);
  const googleQuery = extractedAddr ? `${place.name} ${extractedAddr}` : place.name;
  const naverUrl = buildNaverMapUrl(place.name, cleanMap);
  const kakaoUrl = buildKakaoMapUrl(place.name, cleanMap);
  const googleUrl = buildGoogleMapUrl(googleQuery, cleanMap, coords);
  const directNaver = isDirectNaverUrl(cleanMap);
  const directKakao = isDirectKakaoUrl(cleanMap);
  const directGoogle = isDirectGoogleUrl(cleanMap);
  const subtitleParts = [];
  if (place.menu) subtitleParts.push(place.menu);
  if (place.price) subtitleParts.push(place.price);

  return `
    <article class="map-preview-card" data-testid="map-preview-card" data-place-id="${escapeHtml(place.id)}">
      <div class="map-preview-head">
        <div class="map-preview-badges">
          <span class="slot-badge">
            <span class="cat-dot" style="background:${catMeta.color};"></span>
            ${escapeHtml(badgeText)}
          </span>
          ${isScheduled ? `<span class="scheduled-badge">${escapeHtml(scheduledDays.join('·'))}일차 반영</span>` : ''}
          ${coords?.approx ? `<span class="map-approx-badge">근사 위치</span>` : ''}
        </div>
        <div class="map-preview-head-right">
          <button
            type="button"
            class="map-preview-vote-btn ${hasVoted ? 'is-voted' : ''}"
            data-action="toggle-vote"
            data-id="${escapeHtml(place.id)}"
            aria-pressed="${hasVoted ? 'true' : 'false'}"
            title="${hasVoted ? '투표 취소' : '투표하기'}"
          >
            ${heartIconSvg(hasVoted, 14)}
            <span>${votes.length}</span>
          </button>
          <button
            type="button"
            class="map-preview-close"
            data-action="map-close-preview"
            aria-label="미리보기 닫기"
            title="닫기"
          >${closeIconSvg(14)}</button>
        </div>
      </div>

      <h3 class="map-preview-title">${escapeHtml(place.name)}</h3>
      ${subtitleParts.length > 0 ? `<div class="map-preview-sub">${escapeHtml(subtitleParts.join(' · '))}</div>` : ''}
      ${place.memo ? `<p class="map-preview-memo">${escapeHtml(extractedAddr && place.memo.trim() === `주소: ${extractedAddr}` ? extractedAddr : place.memo)}</p>` : ''}

      <div class="map-preview-actions">
        <button
          type="button"
          class="btn btn-sm ${isScheduled ? 'btn-secondary' : 'btn-primary'}"
          data-action="open-promote-modal"
          data-id="${escapeHtml(place.id)}"
        >
          일정에 반영
        </button>
        <a
          class="map-link naver map-preview-link ${directNaver ? 'is-direct' : ''}"
          href="${escapeHtml(naverUrl)}"
          target="_blank"
          rel="noopener noreferrer"
        >
          네이버지도${directNaver ? ' ↗' : ''}
        </a>
        <a
          class="map-link kakao map-preview-link ${directKakao ? 'is-direct' : ''}"
          href="${escapeHtml(kakaoUrl)}"
          target="_blank"
          rel="noopener noreferrer"
        >
          카카오맵${directKakao ? ' ↗' : ''}
        </a>
        <a
          class="map-link google map-preview-link ${directGoogle ? 'is-direct' : ''}"
          href="${escapeHtml(googleUrl)}"
          target="_blank"
          rel="noopener noreferrer"
        >
          구글맵${directGoogle ? ' ↗' : ''}
        </a>
        <button
          type="button"
          class="btn btn-sm btn-secondary"
          data-action="edit-restaurant"
          data-id="${escapeHtml(place.id)}"
        >
          편집
        </button>
      </div>
    </article>
  `;
}

function renderUnlocatedDrawer(unlocatedPlaces) {
  if (!unlocatedPlaces || unlocatedPlaces.length === 0) return '';
  return `
    <div class="map-unlocated-panel" data-testid="map-unlocated-panel">
      <div class="map-unlocated-head">
        <strong>위치 미확인 장소 (${unlocatedPlaces.length}곳)</strong>
        <button type="button" class="btn btn-sm btn-secondary" data-action="map-toggle-unlocated">닫기</button>
      </div>
      <div class="map-unlocated-list">
        ${unlocatedPlaces.map((p) => {
          const cleanMap = extractFirstUrl(p.mapUrl);
          const naverUrl = buildNaverMapUrl(p.name, cleanMap);
          const googleUrl = buildGoogleMapUrl(p.name, cleanMap);
          return `
            <div class="map-unlocated-item">
              <div class="map-unlocated-info">
                <span class="map-unlocated-name">${escapeHtml(p.name)}</span>
                ${p.memo ? `<span class="map-unlocated-memo">${escapeHtml(p.memo)}</span>` : ''}
              </div>
              <div class="map-unlocated-actions">
                <a class="map-link naver" href="${escapeHtml(naverUrl)}" target="_blank" rel="noopener noreferrer">네이버지도</a>
                <a class="map-link google" href="${escapeHtml(googleUrl)}" target="_blank" rel="noopener noreferrer">구글맵</a>
                <button type="button" class="btn btn-sm btn-secondary" data-action="edit-restaurant" data-id="${escapeHtml(p.id)}">편집</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

export class PlacesMapController {
  constructor({ onPreviewChange } = {}) {
    this.map = null;
    this.canvasEl = null;
    this.rootEl = null;
    this.tileLayer = null;
    this.basemapMode = 'vworld'; // 'vworld' | 'carto' | 'osm'
    this.vworldFailed = false;
    this.cartoFailed = false;
    this.cacheKey = GEOCODE_CACHE_KEY;
    this.markersById = new Map();
    this.routeLayerGroup = null;
    this.selectedPlaceId = '';
    this.pendingFocusPlaceId = '';
    this.onPreviewChange = typeof onPreviewChange === 'function' ? onPreviewChange : null;
    this.showRoute = false;
    this.showUnlocatedList = false;
    this.hasAutoFitted = false;
    this.lastView = null;
    this.lastState = null;
    this.lastFilteredPlaces = [];
    this.lastLocatedCount = 0;
    this.lastUnlocatedPlaces = [];
    this.geocodeInProgress = false;
    this.geocodeAttemptedKeys = new Set();
    this.geocodeToken = 0;
  }

  hasOpenPreview() {
    return Boolean(this.selectedPlaceId && this.markersById.has(this.selectedPlaceId));
  }

  isMountedIn(containerEl) {
    return Boolean(this.map && this.canvasEl && containerEl && containerEl.contains(this.canvasEl));
  }

  mount(rootEl, state, filteredPlaces) {
    const canvasEl = rootEl?.querySelector?.('#places-map-canvas');
    if (!canvasEl) return false;

    if (this.isMountedIn(rootEl)) {
      this.sync(state, filteredPlaces);
      return true;
    }

    this.unmount({ preserveView: true });
    this.rootEl = rootEl;
    this.canvasEl = canvasEl;

    const L = typeof window !== 'undefined' ? window.L : null;
    if (!L) {
      canvasEl.innerHTML = `
        <div class="map-fallback-notice">
          지도 라이브러리를 불러오는 중이거나 오프라인 상태입니다. 잠시 후 다시 시도하거나 목록 보기를 이용해 주세요.
        </div>
      `;
      return false;
    }

    const initCenter = this.lastView?.center || DEFAULT_CENTER;
    const initZoom = this.lastView?.zoom || DEFAULT_ZOOM;

    this.map = L.map(canvasEl, {
      center: initCenter,
      zoom: initZoom,
      zoomControl: false,
      attributionControl: true,
      tapTolerance: 18
    });

    L.control.zoom({ position: 'bottomright' }).addTo(this.map);

    this.vworldFailed = false;
    this.cartoFailed = false;
    this.basemapMode = '';
    this._attachBaseTileLayer(L, shouldUseGlobalBasemap(initCenter[0], initCenter[1]) ? 'carto' : 'vworld');

    this.routeLayerGroup = L.layerGroup().addTo(this.map);

    // 지도 빈 배경 탭 시 하단 프리뷰 카드 닫기
    this.map.on('click', () => {
      if (this.selectedPlaceId) {
        this.closePreview();
      }
    });

    this.map.on('moveend zoomend', () => {
      if (!this.map) return;
      const c = this.map.getCenter();
      this.lastView = { center: [c.lat, c.lng], zoom: this.map.getZoom() };
      this._syncBasemapForView();
    });

    this.hasAutoFitted = Boolean(this.lastView) || Boolean(this.pendingFocusPlaceId);
    this.sync(state, filteredPlaces);

    // 컨테이너 레이아웃 확정 직후 타일 크기 보정
    requestAnimationFrame(() => {
      if (this.map) {
        this.map.invalidateSize({ animate: false });
        if (this.selectedPlaceId && this.markersById.has(this.selectedPlaceId)) {
          const rec = this.markersById.get(this.selectedPlaceId);
          this._focusMarkerAbovePreview(rec.marker, { minZoom: Math.max(this.map.getZoom(), 14), animate: false });
        }
      }
    });

    return true;
  }

  _syncBasemapForView() {
    if (!this.map || !window.L) return;
    const c = this.map.getCenter();
    const needsGlobal = shouldUseGlobalBasemap(c.lat, c.lng) || this.vworldFailed;
    const desired = needsGlobal ? (this.cartoFailed ? 'osm' : 'carto') : 'vworld';
    if (desired !== this.basemapMode) {
      this._attachBaseTileLayer(window.L, desired);
    }
  }

  _attachBaseTileLayer(L, mode = 'vworld') {
    if (!this.map) return;
    if (this.tileLayer) {
      this.map.removeLayer(this.tileLayer);
      this.tileLayer = null;
    }

    this.basemapMode = mode;
    let tileLoadCount = 0;
    let tileErrorCount = 0;

    let layer;
    if (mode === 'vworld') {
      layer = L.tileLayer(VWORLD_TILE_URL, {
        minZoom: 6,
        maxZoom: 18,
        attribution: VWORLD_ATTRIBUTION
      });
      layer.on('tileload', () => { tileLoadCount += 1; });
      layer.on('tileerror', () => {
        tileErrorCount += 1;
        if (this.basemapMode === 'vworld' && tileLoadCount === 0 && tileErrorCount >= 4 && this.map) {
          this.vworldFailed = true;
          this._attachBaseTileLayer(L, this.cartoFailed ? 'osm' : 'carto');
        }
      });
    } else if (mode === 'carto') {
      layer = L.tileLayer(CARTO_VOYAGER_URL, {
        subdomains: 'abcd',
        maxZoom: 19,
        attribution: CARTO_ATTRIBUTION
      });
      layer.on('tileload', () => { tileLoadCount += 1; });
      layer.on('tileerror', () => {
        tileErrorCount += 1;
        if (this.basemapMode === 'carto' && tileLoadCount === 0 && tileErrorCount >= 4 && this.map) {
          this.cartoFailed = true;
          this._attachBaseTileLayer(L, 'osm');
        }
      });
    } else {
      layer = L.tileLayer(OSM_FALLBACK_URL, {
        maxZoom: 19,
        attribution: OSM_ATTRIBUTION
      });
    }

    this.tileLayer = layer.addTo(this.map);
  }

  resetForTripSwitch() {
    this.selectedPlaceId = '';
    this.pendingFocusPlaceId = '';
    this.hasAutoFitted = false;
    this.lastView = null;
    this.geocodeAttemptedKeys.clear();
  }

  unmount({ preserveView = false } = {}) {
    this.geocodeToken += 1;
    this.geocodeInProgress = false;
    if (this.map) {
      if (preserveView) {
        const c = this.map.getCenter();
        this.lastView = { center: [c.lat, c.lng], zoom: this.map.getZoom() };
      }
      this.map.remove();
      this.map = null;
    }
    this.tileLayer = null;
    this.routeLayerGroup = null;
    this.canvasEl = null;
    this.rootEl = null;
    this.markersById.clear();
  }

  sync(state, filteredPlaces) {
    this.lastState = state;
    this.lastFilteredPlaces = Array.isArray(filteredPlaces) ? filteredPlaces : [];

    if (!this.map || !window.L) return;
    const L = window.L;

    const visibleIds = new Set(this.lastFilteredPlaces.map((p) => p.id));

    // 선택된 장소가 필터에서 사라졌으면 프리뷰 닫기
    if (this.selectedPlaceId && !visibleIds.has(this.selectedPlaceId)) {
      const hadOpen = Boolean(this.selectedPlaceId);
      this.selectedPlaceId = '';
      if (hadOpen && this.onPreviewChange) {
        this.onPreviewChange(false);
      }
    }

    this.cacheKey = state?.tripId || state?.apiUrl
      ? getTripCacheKey(GEOCODE_CACHE_KEY, state.apiUrl, state.tripId)
      : GEOCODE_CACHE_KEY;

    const located = [];
    const unlocated = [];

    for (const place of this.lastFilteredPlaces) {
      const coords = resolvePlaceCoordsSync(place, { cacheKey: this.cacheKey });
      if (coords) {
        located.push({ place, coords });
      } else {
        unlocated.push(place);
      }
    }

    this.lastLocatedCount = located.length;
    this.lastUnlocatedPlaces = unlocated;

    // 1) 더 이상 보이지 않는 마커 제거
    const locatedIds = new Set(located.map((entry) => entry.place.id));
    for (const [id, rec] of this.markersById.entries()) {
      if (!locatedIds.has(id)) {
        this.map.removeLayer(rec.marker);
        this.markersById.delete(id);
      }
    }

    // 2) 보이는 마커 추가 또는 변경된 마커만 갱신 (전체 재생성 금지 -> 깜빡임 0)
    for (const { place, coords } of located) {
      const group = getPlaceCategoryGroup(place.slot);
      const days = Array.isArray(place._scheduledDays) ? place._scheduledDays : [];
      const isSelected = place.id === this.selectedPlaceId;
      const sig = `${coords.lat.toFixed(6)},${coords.lng.toFixed(6)}|${group}|${days.join(',')}|${isSelected ? '1' : '0'}|${place.name}`;

      const existing = this.markersById.get(place.id);
      if (existing) {
        if (existing.signature !== sig) {
          existing.marker.setLatLng([coords.lat, coords.lng]);
          existing.marker.setIcon(createApplePinIcon(L, { group, scheduledDays: days, isSelected, name: place.name }));
          existing.marker.setZIndexOffset(isSelected ? 1200 : (days.length > 0 ? 200 : 0));
          existing.signature = sig;
        }
        existing.place = place;
        existing.coords = coords;
        this._syncMarkerCallout(existing.marker, place.name, isSelected);
      } else {
        const marker = L.marker([coords.lat, coords.lng], {
          icon: createApplePinIcon(L, { group, scheduledDays: days, isSelected, name: place.name }),
          title: place.name,
          zIndexOffset: isSelected ? 1200 : (days.length > 0 ? 200 : 0),
          riseOnHover: true
        }).addTo(this.map);

        marker.on('click', (e) => {
          if (e && e.originalEvent) {
            L.DomEvent.stopPropagation(e);
          }
          this.selectPlace(place.id, { focus: true, minZoom: 14 });
        });

        this._syncMarkerCallout(marker, place.name, isSelected);
        this.markersById.set(place.id, { marker, signature: sig, place, coords });
      }
    }

    // 3) 목록 -> 지도 바로가기 대기 대상이 있으면 즉시 포커스
    if (this.pendingFocusPlaceId) {
      const targetId = this.pendingFocusPlaceId;
      if (this.markersById.has(targetId)) {
        this.pendingFocusPlaceId = '';
        this.hasAutoFitted = true;
        this.selectPlace(targetId, { focus: true, minZoom: 15 });
      }
    } else if (!this.hasAutoFitted && located.length > 0) {
      // 최초 마운트 시에만 자동 전체 맞춤 (폴링/검색 중에는 절대 팬/줌 리셋 금지)
      this.hasAutoFitted = true;
      this.fitAllBounds({ animate: false });
    }

    // 4) 동선 폴리라인, 오버레이 컨트롤, 프리뷰 카드 갱신
    this._renderRoutes();
    this._updateOverlayChrome();
    this._renderPreviewSlot();

    // 5) 미확인 장소가 있으면 백그라운드에서 순차 지오코딩 시작
    if (unlocated.length > 0) {
      this._enqueueGeocoding(unlocated);
    }
  }

  /**
   * 선택된 마커 위에 Apple Maps 스타일 장소명 플로팅 콜아웃 라벨 표시
   */
  _syncMarkerCallout(marker, name, isSelected) {
    if (!marker) return;
    const existingTooltip = marker.getTooltip ? marker.getTooltip() : null;
    if (isSelected) {
      const content = `<span class="map-callout-label">${escapeHtml(name || '')}</span>`;
      if (existingTooltip) {
        if (existingTooltip.getContent() !== content) {
          existingTooltip.setContent(content);
        }
        if (!marker.isTooltipOpen()) {
          marker.openTooltip();
        }
      } else {
        marker.bindTooltip(content, {
          permanent: true,
          direction: 'top',
          offset: [0, -40],
          className: 'map-selected-callout',
          opacity: 1
        }).openTooltip();
      }
    } else if (existingTooltip) {
      marker.unbindTooltip();
    }
  }

  /**
   * 선택된 핀을 하단 프리뷰 카드 위쪽 가시 영역 중앙에 위치하도록 부드럽게 팬/플라이
   */
  _focusMarkerAbovePreview(marker, { minZoom = 14, animate = true } = {}) {
    if (!this.map || !marker || !window.L) return;
    const L = window.L;
    const latLng = marker.getLatLng();

    const applyShift = () => {
      if (!this.map || !this.canvasEl) return;
      const mapH = this.canvasEl.clientHeight || 440;
      const cardEl = this.rootEl?.querySelector?.('[data-testid="map-preview-card"]');
      const cardH = cardEl ? (cardEl.offsetHeight + 14) : 180;

      // 상단 글래스 바(~52px) + 콜아웃 높이(~36px) 아래, 프리뷰 카드 위 가시 영역 중앙 계산
      const visibleTop = 88;
      const visibleBottom = Math.max(visibleTop + 60, mapH - cardH);
      const targetPinY = Math.round((visibleTop + visibleBottom) / 2);
      const offsetY = Math.round(mapH / 2 - targetPinY);

      const currentZoom = this.map.getZoom();
      const targetZoom = Math.max(currentZoom, minZoom);
      const pinPx = this.map.project(latLng, targetZoom);
      const shiftedCenter = this.map.unproject(L.point(pinPx.x, pinPx.y + offsetY), targetZoom);

      if (animate && targetZoom !== currentZoom) {
        this.map.flyTo(shiftedCenter, targetZoom, { animate: true, duration: 0.45 });
      } else if (animate) {
        this.map.panTo(shiftedCenter, { animate: true, duration: 0.38 });
      } else {
        this.map.setView(shiftedCenter, targetZoom, { animate: false });
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(applyShift);
    } else {
      applyShift();
    }
  }

  /**
   * 목록 카드의 '지도' 버튼에서 호출: 해당 핀을 즉시 선택하고 가시 영역에 포커스
   */
  focusPlaceById(placeId) {
    if (!placeId) return false;
    if (this.map && this.markersById.has(placeId)) {
      this.pendingFocusPlaceId = '';
      this.selectPlace(placeId, { focus: true, minZoom: 15 });
      return true;
    }
    this.pendingFocusPlaceId = placeId;
    return false;
  }

  selectPlace(placeId, { focus = true, minZoom = 14, silent = false } = {}) {
    const wasOpen = Boolean(this.selectedPlaceId);
    this.selectedPlaceId = placeId || '';
    this._refreshMarkerSelectionOnly();
    this._renderPreviewSlot();

    const rec = this.markersById.get(this.selectedPlaceId);
    if (rec && this.map && focus) {
      this._focusMarkerAbovePreview(rec.marker, { minZoom, animate: true });
    }

    const isOpenNow = Boolean(rec);
    if (!silent && isOpenNow !== wasOpen && this.onPreviewChange) {
      this.onPreviewChange(isOpenNow);
    }
  }

  closePreview({ silent = false } = {}) {
    if (!this.selectedPlaceId) return;
    this.selectedPlaceId = '';
    this._refreshMarkerSelectionOnly();
    this._renderPreviewSlot();
    if (!silent && this.onPreviewChange) {
      this.onPreviewChange(false);
    }
  }

  fitAllBounds({ animate = true } = {}) {
    if (!this.map || !window.L) return;
    const L = window.L;
    const points = [];
    for (const rec of this.markersById.values()) {
      points.push(rec.marker.getLatLng());
    }
    if (points.length === 0) {
      this.map.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate });
      return;
    }
    if (points.length === 1) {
      this.map.setView(points[0], Math.max(this.map.getZoom(), 15), { animate });
      return;
    }
    const bounds = L.latLngBounds(points);
    this.map.fitBounds(bounds, {
      paddingTopLeft: [36, 56],
      paddingBottomRight: [36, 44],
      maxZoom: 16,
      animate
    });
  }

  toggleRoute() {
    this.showRoute = !this.showRoute;
    this._renderRoutes();
    this._updateOverlayChrome();
    return this.showRoute;
  }

  toggleUnlocatedPanel() {
    this.showUnlocatedList = !this.showUnlocatedList;
    this._updateOverlayChrome();
  }

  _refreshMarkerSelectionOnly() {
    if (!window.L) return;
    const L = window.L;
    for (const [id, rec] of this.markersById.entries()) {
      const isSelected = id === this.selectedPlaceId;
      const group = getPlaceCategoryGroup(rec.place.slot);
      const days = Array.isArray(rec.place._scheduledDays) ? rec.place._scheduledDays : [];
      const sig = `${rec.coords.lat.toFixed(6)},${rec.coords.lng.toFixed(6)}|${group}|${days.join(',')}|${isSelected ? '1' : '0'}|${rec.place.name}`;
      if (rec.signature !== sig) {
        rec.marker.setIcon(createApplePinIcon(L, { group, scheduledDays: days, isSelected, name: rec.place.name }));
        rec.marker.setZIndexOffset(isSelected ? 1200 : (days.length > 0 ? 200 : 0));
        rec.signature = sig;
      }
      this._syncMarkerCallout(rec.marker, rec.place.name, isSelected);
    }
  }

  _renderRoutes() {
    if (!this.routeLayerGroup || !window.L) return;
    const L = window.L;
    this.routeLayerGroup.clearLayers();

    const legendEl = this.rootEl?.querySelector?.('[data-map-route-legend="1"]');
    if (!this.showRoute || !this.lastState) {
      if (legendEl) legendEl.hidden = true;
      return;
    }

    const tripDays = this.lastState.data?.meta?.days || DEFAULT_TRIP_DAYS;
    const routes = buildDayRoutePolylines(
      this.lastState.data?.schedule || [],
      this.lastState.data?.restaurants || [],
      (item) => resolvePlaceCoordsSync(item, { cacheKey: this.cacheKey }),
      tripDays
    );

    let drawnLineCount = 0;

    for (const route of routes) {
      if (route.latLngs.length >= 2) {
        drawnLineCount += 1;
        L.polyline(route.latLngs, {
          color: route.color,
          weight: 3.5,
          opacity: 0.85,
          dashArray: '7, 7',
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false
        }).addTo(this.routeLayerGroup);

        route.stops.forEach((stop, idx) => {
          L.marker([stop.lat, stop.lng], {
            icon: createRouteStopIcon(L, { order: idx + 1, color: route.color }),
            interactive: false,
            zIndexOffset: 350
          }).addTo(this.routeLayerGroup);
        });
      }
    }

    if (legendEl) {
      legendEl.hidden = false;
      legendEl.innerHTML = `
        <div class="map-route-legend-items">
          ${routes.map((r) => `
            <span class="map-route-legend-item ${r.stops.length >= 2 ? 'has-route' : 'is-empty'}">
              <span class="map-route-dot" style="background:${r.color};"></span>
              <span>${escapeHtml(r.label)}</span>
              ${r.stops.length > 0 ? `<span class="map-route-count">${r.stops.length}</span>` : ''}
            </span>
          `).join('')}
        </div>
        ${drawnLineCount === 0 ? `<div class="map-route-hint">같은 날 2곳 이상 일정 반영 시 동선이 연결돼요</div>` : ''}
      `;
    }
  }

  _updateOverlayChrome() {
    if (!this.rootEl) return;

    const countEl = this.rootEl.querySelector('[data-map-count-pill="1"]');
    if (countEl) {
      countEl.innerHTML = this.geocodeInProgress
        ? `<strong>${this.lastLocatedCount}곳</strong> 표시 · <span class="map-geo-spinner">위치 찾는 중</span>`
        : `<strong>${this.lastLocatedCount}곳</strong> 표시`;
    }

    const routeBtn = this.rootEl.querySelector('[data-action="map-toggle-route"]');
    if (routeBtn) {
      routeBtn.classList.toggle('is-active', this.showRoute);
      routeBtn.setAttribute('aria-pressed', this.showRoute ? 'true' : 'false');
    }

    const unlocatedBtn = this.rootEl.querySelector('[data-map-unlocated-btn="1"]');
    const unlocatedSlot = this.rootEl.querySelector('#places-map-unlocated-slot');
    const unlocatedCount = this.lastUnlocatedPlaces.length;

    if (unlocatedBtn) {
      unlocatedBtn.hidden = unlocatedCount === 0;
      unlocatedBtn.textContent = `위치 미확인 ${unlocatedCount}곳`;
    }

    if (unlocatedCount === 0) {
      this.showUnlocatedList = false;
    }

    if (unlocatedSlot) {
      unlocatedSlot.innerHTML = this.showUnlocatedList
        ? renderUnlocatedDrawer(this.lastUnlocatedPlaces)
        : '';
    }
  }

  _renderPreviewSlot() {
    const slot = this.rootEl?.querySelector?.('#places-map-preview-slot');
    const frame = this.rootEl?.querySelector?.('.places-map-frame');
    if (!slot) return;
    if (!this.selectedPlaceId) {
      slot.innerHTML = '';
      if (frame) frame.classList.remove('has-preview-card');
      return;
    }
    const rec = this.markersById.get(this.selectedPlaceId);
    if (!rec) {
      slot.innerHTML = '';
      if (frame) frame.classList.remove('has-preview-card');
      return;
    }
    const userName = this.lastState?.userName || '가족';
    slot.innerHTML = renderMapPreviewCard(rec.place, rec.coords, userName);
    if (frame) frame.classList.add('has-preview-card');
  }

  async _enqueueGeocoding(places) {
    const pending = places.filter((p) => {
      const key = `${p.id}|${p.name}|${p.memo || ''}`;
      return !this.geocodeAttemptedKeys.has(key);
    });
    if (pending.length === 0 || this.geocodeInProgress) return;

    const myToken = this.geocodeToken;
    this.geocodeInProgress = true;
    this._updateOverlayChrome();

    try {
      for (let i = 0; i < pending.length; i += 1) {
        if (myToken !== this.geocodeToken || !this.map) break;
        const place = pending[i];
        const key = `${place.id}|${place.name}|${place.memo || ''}`;
        this.geocodeAttemptedKeys.add(key);

        const resolved = await geocodePlace(place, { delayMs: 1100, cacheKey: this.cacheKey });
        if (myToken !== this.geocodeToken || !this.map) break;

        if (resolved && this.lastState) {
          // 지오코딩 완료 즉시 핀 추가 (사용자 팬/줌은 건드리지 않음)
          this.sync(this.lastState, this.lastFilteredPlaces);
        }

        if (i < pending.length - 1) {
          await new Promise((r) => setTimeout(r, 1100));
        }
      }
    } finally {
      if (myToken === this.geocodeToken) {
        this.geocodeInProgress = false;
        this._updateOverlayChrome();
      }
    }
  }
}
