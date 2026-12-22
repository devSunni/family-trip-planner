/**
 * Apple Maps 스타일 인터랙티브 지도 컨트롤러 (Leaflet + CartoDB Voyager / OSM 폴백)
 * - 백그라운드 5초 폴링·검색·필터 변경 시에도 지도 인스턴스(팬/줌)를 파괴하지 않고 핀만 부드럽게 갱신
 * - 신규 장소 자동 백그라운드 지오코딩 + localStorage 캐시
 * - Apple Maps 스타일 핀, 글래스 컨트롤, 일차별 동선 보기, 하단 프리뷰 카드
 */

import {
  getPlaceCategoryGroup,
  getPlaceDisplayBadge,
  isDirectNaverUrl,
  isDirectKakaoUrl,
  buildNaverMapUrl,
  buildKakaoMapUrl
} from './constants.js?v=9';
import { escapeHtml, extractFirstUrl } from './share.js?v=9';
import {
  resolvePlaceCoordsSync,
  geocodePlace,
  buildDayRoutePolylines,
  extractAddressFromMemo
} from './map-coords.js?v=9';

const CARTO_VOYAGER_URL = 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';
const CARTO_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OSM</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>';
const OSM_FALLBACK_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

// 기본 중심 (경주 시내·보문단지 중앙)
const DEFAULT_CENTER = [35.8365, 129.245];
const DEFAULT_ZOOM = 12;

export const PLACE_PIN_STYLES = {
  place_food: { bg: '#FF6B35', icon: '🍽️', label: '식당' },
  place_cafe: { bg: '#AF7A4B', icon: '☕', label: '카페·간식' },
  place_tour: { bg: '#007AFF', icon: '🏖️', label: '관광·여행' },
  place_stay: { bg: '#5856D6', icon: '🏨', label: '숙소' },
  place_etc: { bg: '#8E8E93', icon: '📌', label: '기타' }
};

function createApplePinIcon(L, { group, scheduledDays, isSelected, name }) {
  const style = PLACE_PIN_STYLES[group] || PLACE_PIN_STYLES.place_etc;
  const hasDays = Array.isArray(scheduledDays) && scheduledDays.length > 0;
  const dayLabel = hasDays ? `${scheduledDays.join('·')}일` : '';

  const html = `
    <div class="apple-map-pin ${isSelected ? 'is-selected' : ''} ${hasDays ? 'is-scheduled' : ''}" style="--pin-bg:${style.bg};" aria-label="${escapeHtml(name || '')}">
      <span class="apple-map-pin-circle">${style.icon}</span>
      <span class="apple-map-pin-tail"></span>
      ${hasDays ? `<span class="apple-map-pin-day">${escapeHtml(dayLabel)}</span>` : ''}
    </div>
  `;

  return L.divIcon({
    className: 'apple-map-pin-wrapper',
    html,
    iconSize: [36, 42],
    iconAnchor: [18, 40],
    popupAnchor: [0, -38]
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
 * Apple Maps 하단 프리뷰 카드 HTML 렌더링
 */
export function renderMapPreviewCard(place, coords, userName) {
  if (!place) return '';

  const badgeText = getPlaceDisplayBadge(place.slot);
  const votes = Array.isArray(place.votes) ? place.votes : [];
  const hasVoted = votes.includes(userName);
  const scheduledDays = Array.isArray(place._scheduledDays) ? place._scheduledDays : [];
  const isScheduled = scheduledDays.length > 0;
  const cleanMap = extractFirstUrl(place.mapUrl);
  const naverUrl = buildNaverMapUrl(place.name, cleanMap);
  const kakaoUrl = buildKakaoMapUrl(place.name, cleanMap);
  const directNaver = isDirectNaverUrl(cleanMap);
  const directKakao = isDirectKakaoUrl(cleanMap);
  const extractedAddr = extractAddressFromMemo(place.memo);
  const subtitleParts = [];
  if (place.menu) subtitleParts.push(`✨ ${place.menu}`);
  if (place.price) subtitleParts.push(`💵 ${place.price}`);

  return `
    <article class="map-preview-card" data-testid="map-preview-card" data-place-id="${escapeHtml(place.id)}">
      <div class="map-preview-head">
        <div class="map-preview-badges">
          <span class="slot-badge">${escapeHtml(badgeText)}</span>
          ${isScheduled ? `<span class="scheduled-badge">📅 ${escapeHtml(scheduledDays.join('·'))}일차 반영됨</span>` : ''}
          ${coords?.approx ? `<span class="map-approx-badge">~ 근사 위치</span>` : ''}
        </div>
        <div class="map-preview-head-right">
          <span class="map-preview-vote-pill">👍 ${votes.length}</span>
          <button
            type="button"
            class="map-preview-close"
            data-action="map-close-preview"
            aria-label="미리보기 닫기"
            title="닫기"
          >✕</button>
        </div>
      </div>

      <h3 class="map-preview-title">${escapeHtml(place.name)}</h3>
      ${subtitleParts.length > 0 ? `<div class="map-preview-sub">${escapeHtml(subtitleParts.join(' · '))}</div>` : ''}
      ${place.memo ? `<p class="map-preview-memo">${escapeHtml(extractedAddr && place.memo.trim() === `주소: ${extractedAddr}` ? `📍 ${extractedAddr}` : place.memo)}</p>` : ''}

      <div class="map-preview-actions">
        <button
          type="button"
          class="btn btn-sm ${isScheduled ? 'btn-secondary' : 'btn-primary'}"
          data-action="open-promote-modal"
          data-id="${escapeHtml(place.id)}"
        >
          🗓️ 일정에 반영
        </button>
        <button
          type="button"
          class="btn btn-sm ${hasVoted ? 'btn-tinted-active' : 'btn-tinted'}"
          data-action="toggle-vote"
          data-id="${escapeHtml(place.id)}"
          aria-pressed="${hasVoted ? 'true' : 'false'}"
        >
          👍 ${hasVoted ? `투표됨 (${votes.length})` : `투표 (${votes.length})`}
        </button>
        <a
          class="map-link naver map-preview-link ${directNaver ? 'is-direct' : ''}"
          href="${escapeHtml(naverUrl)}"
          target="_blank"
          rel="noopener noreferrer"
        >
          N 네이버지도${directNaver ? ' ↗' : ''}
        </a>
        <a
          class="map-link kakao map-preview-link ${directKakao ? 'is-direct' : ''}"
          href="${escapeHtml(kakaoUrl)}"
          target="_blank"
          rel="noopener noreferrer"
        >
          K 카카오맵${directKakao ? ' ↗' : ''}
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
          return `
            <div class="map-unlocated-item">
              <div class="map-unlocated-info">
                <span class="map-unlocated-name">${escapeHtml(p.name)}</span>
                ${p.memo ? `<span class="map-unlocated-memo">${escapeHtml(p.memo)}</span>` : ''}
              </div>
              <div class="map-unlocated-actions">
                <a class="map-link naver" href="${escapeHtml(naverUrl)}" target="_blank" rel="noopener noreferrer">N 네이버지도</a>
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
  constructor() {
    this.map = null;
    this.canvasEl = null;
    this.rootEl = null;
    this.tileLayer = null;
    this.usingOsmFallback = false;
    this.markersById = new Map();
    this.routeLayerGroup = null;
    this.selectedPlaceId = '';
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

    this.usingOsmFallback = false;
    this._attachBaseTileLayer(L);

    this.routeLayerGroup = L.layerGroup().addTo(this.map);

    // 지도 빈 배경 탭 시 하단 프리뷰 카드 닫기
    this.map.on('click', () => {
      if (this.selectedPlaceId) {
        this.selectedPlaceId = '';
        this._refreshMarkerSelectionOnly();
        this._renderPreviewSlot();
      }
    });

    this.map.on('moveend zoomend', () => {
      if (!this.map) return;
      const c = this.map.getCenter();
      this.lastView = { center: [c.lat, c.lng], zoom: this.map.getZoom() };
    });

    this.hasAutoFitted = Boolean(this.lastView);
    this.sync(state, filteredPlaces);

    // 컨테이너 레이아웃 확정 직후 타일 크기 보정
    requestAnimationFrame(() => {
      if (this.map) {
        this.map.invalidateSize({ animate: false });
      }
    });

    return true;
  }

  _attachBaseTileLayer(L) {
    if (!this.map) return;
    let tileLoadCount = 0;
    let tileErrorCount = 0;

    const cartoLayer = L.tileLayer(CARTO_VOYAGER_URL, {
      subdomains: 'abcd',
      maxZoom: 19,
      attribution: CARTO_ATTRIBUTION
    });

    cartoLayer.on('tileload', () => {
      tileLoadCount += 1;
    });

    cartoLayer.on('tileerror', () => {
      tileErrorCount += 1;
      if (!this.usingOsmFallback && tileLoadCount === 0 && tileErrorCount >= 4 && this.map) {
        this.usingOsmFallback = true;
        this.map.removeLayer(cartoLayer);
        this.tileLayer = L.tileLayer(OSM_FALLBACK_URL, {
          maxZoom: 19,
          attribution: OSM_ATTRIBUTION
        }).addTo(this.map);
      }
    });

    this.tileLayer = cartoLayer.addTo(this.map);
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
      this.selectedPlaceId = '';
    }

    const located = [];
    const unlocated = [];

    for (const place of this.lastFilteredPlaces) {
      const coords = resolvePlaceCoordsSync(place);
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
          existing.marker.setZIndexOffset(isSelected ? 1000 : (days.length > 0 ? 200 : 0));
          existing.signature = sig;
        }
        existing.place = place;
        existing.coords = coords;
      } else {
        const marker = L.marker([coords.lat, coords.lng], {
          icon: createApplePinIcon(L, { group, scheduledDays: days, isSelected, name: place.name }),
          title: place.name,
          zIndexOffset: isSelected ? 1000 : (days.length > 0 ? 200 : 0),
          riseOnHover: true
        }).addTo(this.map);

        marker.on('click', (e) => {
          if (e && e.originalEvent) {
            L.DomEvent.stopPropagation(e);
          }
          this.selectPlace(place.id);
        });

        this.markersById.set(place.id, { marker, signature: sig, place, coords });
      }
    }

    // 3) 최초 마운트 시에만 자동 전체 맞춤 (폴링/검색 중에는 절대 팬/줌 리셋 금지)
    if (!this.hasAutoFitted && located.length > 0) {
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

  selectPlace(placeId) {
    this.selectedPlaceId = placeId || '';
    this._refreshMarkerSelectionOnly();
    this._renderPreviewSlot();

    const rec = this.markersById.get(this.selectedPlaceId);
    if (rec && this.map) {
      const latLng = rec.marker.getLatLng();
      // 현재 화면 밖이면 부드럽게 팬 (줌은 유지)
      if (!this.map.getBounds().pad(-0.12).contains(latLng)) {
        this.map.panTo(latLng, { animate: true, duration: 0.35 });
      }
    }
  }

  closePreview() {
    if (!this.selectedPlaceId) return;
    this.selectedPlaceId = '';
    this._refreshMarkerSelectionOnly();
    this._renderPreviewSlot();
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
        rec.marker.setZIndexOffset(isSelected ? 1000 : (days.length > 0 ? 200 : 0));
        rec.signature = sig;
      }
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

    const routes = buildDayRoutePolylines(
      this.lastState.data?.schedule || [],
      this.lastState.data?.restaurants || [],
      resolvePlaceCoordsSync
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
        ? `지도에 <strong>${this.lastLocatedCount}곳</strong> 표시 · <span class="map-geo-spinner">위치 찾는 중</span>`
        : `지도에 <strong>${this.lastLocatedCount}곳</strong> 표시`;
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
    if (!slot) return;
    if (!this.selectedPlaceId) {
      slot.innerHTML = '';
      return;
    }
    const rec = this.markersById.get(this.selectedPlaceId);
    if (!rec) {
      slot.innerHTML = '';
      return;
    }
    const userName = this.lastState?.userName || '가족';
    slot.innerHTML = renderMapPreviewCard(rec.place, rec.coords, userName);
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

        const resolved = await geocodePlace(place, { delayMs: 550 });
        if (myToken !== this.geocodeToken || !this.map) break;

        if (resolved && this.lastState) {
          // 지오코딩 완료 즉시 핀 추가 (사용자 팬/줌은 건드리지 않음)
          this.sync(this.lastState, this.lastFilteredPlaces);
        }

        if (i < pending.length - 1) {
          await new Promise((r) => setTimeout(r, 650));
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
