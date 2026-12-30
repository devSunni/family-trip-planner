import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

import {
  buildShareLink,
  parseShareHash,
  parseShareHashParams,
  hasAdminUrlTrigger,
  stripAdminFromUrl,
  normalizeTripId,
  getTripCacheKey,
  isFirebaseUrl,
  isValidBackendUrl,
  isValidAppsScriptUrl,
  escapeHtml,
  extractFirstUrl,
  parseMapShareText,
  inferPlaceCategory,
  mergeAddressIntoMemo,
  STORAGE_KEYS
} from '../src/share.js';
import {
  DEFAULT_API_URL,
  DEFAULT_FIREBASE_API_KEY,
  DEFAULT_ADMIN_PIN,
  getEffectiveAdminPin,
  verifyAdminPin,
  createMultiTapDetector,
  LEGACY_DEFAULT_APPS_SCRIPT_URL,
  isLegacyDefaultAppsScriptUrl,
  createInitialData,
  clampTripDays,
  parseMetaNoticeAndDays,
  encodeMetaNoticeWithDays,
  parseScheduleMemoAndDay,
  encodeScheduleMemoWithDay,
  formatTripDuration,
  calculateEndDate,
  calculateTripDaysFromRange,
  normalizeTime,
  normalizeDate,
  formatDayLabel,
  formatTripDateRange,
  buildNaverMapUrl,
  buildKakaoMapUrl,
  buildGoogleMapUrl,
  isDirectGoogleUrl,
  getPlaceCategoryGroup,
  getScheduledDaysForPlace,
  buildScheduleDraftFromPlace
} from '../src/constants.js';
import {
  FirebaseRealtimeClient,
  AppsScriptClient,
  applyFirebaseSseEvent,
  normalizeFirebaseTripSnapshot,
  encodeFirebaseVoteKey,
  PRESENCE_TTL_MS
} from '../src/api.js';
import { TripStore, resolveBackNavigation } from '../src/store.js';
import {
  renderApp,
  renderPlacesResults,
  renderPlacesMapShell,
  renderRestaurantModal,
  renderScheduleModal,
  renderMetaModal,
  renderAdminUnlockModal
} from '../src/ui.js';
import {
  BUNDLED_PLACE_COORDS,
  GEOCODE_CACHE_KEY,
  extractNaverPlaceId,
  extractLatLngFromMapUrl,
  isKoreanCoord,
  normalizePlaceName,
  lookupBundledCoords,
  extractAddressFromMemo,
  buildGeocodeQueries,
  geocodePlace,
  resolvePlaceCoordsSync,
  buildDayRoutePolylines
} from '../src/map-coords.js';
import {
  renderMapPreviewCard,
  shouldUseGlobalBasemap,
  GLOBAL_PRIMARY_TILE_URL,
  GLOBAL_FALLBACK_TILE_URL
} from '../src/map.js';

test('가족 공유 링크: 기본 시트는 짧은 주소 반환, 커스텀 시트는 #api=... 인코딩(PIN 미포함)', () => {
  const customApiUrl = 'https://script.google.com/macros/s/AKfycbx12345/exec';
  const page = 'https://devsunni.github.io/family-trip-planner/?foo=bar#old';

  // 기본 시트와 같으면 깔끔한 짧은 주소 반환
  const shortLink = buildShareLink(page, DEFAULT_API_URL, DEFAULT_API_URL);
  assert.equal(shortLink, 'https://devsunni.github.io/family-trip-planner/');
  assert.ok(!shortLink.includes('#api='));

  // 커스텀 시트는 #api=... 포함
  const link = buildShareLink(page, customApiUrl, DEFAULT_API_URL);
  assert.equal(
    link,
    `https://devsunni.github.io/family-trip-planner/#api=${encodeURIComponent(customApiUrl)}`
  );
  assert.ok(!link.includes('pin='));

  const hash = link.slice(link.indexOf('#'));
  assert.equal(parseShareHash(hash), customApiUrl);
  assert.equal(parseShareHash('#invalid=1'), null);
  assert.equal(isValidAppsScriptUrl(customApiUrl), true);
  assert.equal(isValidAppsScriptUrl('javascript:alert(1)'), false);
});

test('날짜·요일 포맷 및 네이버/카카오 지도 링크 생성', () => {
  // 2026-05-01은 금요일, 2026-12-25도 금요일
  assert.equal(formatDayLabel('2026-05-01', 1), '1일차 (5/1 금)');
  assert.equal(formatDayLabel('2026-05-01', 2), '2일차 (5/2 토)');
  assert.equal(formatDayLabel('2026-05-01', 3), '3일차 (5/3 일)');
  assert.equal(formatTripDateRange('2026-05-01'), '2026.5.1(금) ~ 5.3(일) · 2박 3일');

  // 실제 Google Sheets Date 문자열로 들어온 startDate 자동 계산 검증
  const sheetStartDate = 'Fri Dec 25 2026 00:00:00 GMT+0900 (한국 표준시)';
  assert.equal(normalizeDate(sheetStartDate), '2026-12-25');
  assert.equal(normalizeDate('2026.12.25'), '2026-12-25');
  assert.equal(normalizeDate('2026-12-25T00:00:00.000Z'), '2026-12-25');
  assert.equal(formatTripDateRange(sheetStartDate), '2026.12.25(금) ~ 12.27(일) · 2박 3일');
  assert.equal(formatDayLabel(sheetStartDate, 1), '1일차 (12/25 금)');
  assert.equal(formatDayLabel(sheetStartDate, 2), '2일차 (12/26 토)');
  assert.equal(formatDayLabel(sheetStartDate, 3), '3일차 (12/27 일)');

  assert.equal(buildNaverMapUrl('초당순두부', ''), 'https://map.naver.com/p/search/%EC%B4%88%EB%8B%B9%EC%88%9C%EB%91%90%EB%B6%80');
  assert.equal(buildNaverMapUrl('초당순두부', 'https://naver.me/xyz'), 'https://naver.me/xyz');
  assert.equal(buildKakaoMapUrl('초당순두부', ''), 'https://map.kakao.com/?q=%EC%B4%88%EB%8B%B9%EC%88%9C%EB%91%90%EB%B6%80');
  assert.equal(escapeHtml('<script>"&\'</script>'), '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;');
});

test('Google Sheets 시간 포맷 정규화(normalizeTime): 1899 Date 문자열·ISO·H:MM·HH:MM:SS 모두 HH:MM 변환', () => {
  assert.equal(normalizeTime('Sat Dec 30 1899 17:00:00 GMT+0827 (한국 표준시)'), '17:00');
  assert.equal(normalizeTime('Sat Dec 30 1899 06:00:00 GMT+0827 (Korean Standard Time)'), '06:00');
  assert.equal(normalizeTime('1899-12-30T08:32:08.000Z'), '17:00');
  assert.equal(normalizeTime('6:00'), '06:00');
  assert.equal(normalizeTime('17:00:00'), '17:00');
  assert.equal(normalizeTime("'09:30"), '09:30');
  assert.equal(normalizeTime(''), '');
  assert.equal(normalizeTime('invalid'), '');
});

test('네이버지도·카카오맵 공유 문구 통째로 붙여넣기 파싱(parseMapShareText)', () => {
  const naverRaw = `[네이버지도]
황리단길 공영주차장
경북 경주시 사정동 175-2
https://naver.me/GkIB1j1N`;
  const parsedNaver = parseMapShareText(naverRaw);
  assert.equal(parsedNaver.isMapShare, true);
  assert.equal(parsedNaver.provider, 'naver');
  assert.equal(parsedNaver.placeName, '황리단길 공영주차장');
  assert.equal(parsedNaver.address, '경북 경주시 사정동 175-2');
  assert.equal(parsedNaver.mapUrl, 'https://naver.me/GkIB1j1N');

  const kakaoRaw = `[카카오맵] 보문갈비
경북 경주시 보문로 123
https://kko.to/abcDEF123`;
  const parsedKakao = parseMapShareText(kakaoRaw);
  assert.equal(parsedKakao.isMapShare, true);
  assert.equal(parsedKakao.provider, 'kakao');
  assert.equal(parsedKakao.placeName, '보문갈비');
  assert.equal(parsedKakao.address, '경북 경주시 보문로 123');
  assert.equal(parsedKakao.mapUrl, 'https://kko.to/abcDEF123');

  // 띄어쓰기가 포함된 모바일 앱 공유 헤더([네이버 지도], [카카오 맵], [구글 지도]) 파싱
  const spacedNaver = parseMapShareText(`[네이버 지도]\n보문뜰\n경북 경주시 경감로 142-3\nhttps://naver.me/Gabc1234`);
  assert.equal(spacedNaver.isMapShare, true);
  assert.equal(spacedNaver.provider, 'naver');
  assert.equal(spacedNaver.placeName, '보문뜰');
  assert.equal(spacedNaver.address, '경북 경주시 경감로 142-3');

  // 한 줄 결합 형식
  const singleLine = parseMapShareText('[네이버지도] 황리단길 공영주차장 https://naver.me/GkIB1j1N');
  assert.equal(singleLine.isMapShare, true);
  assert.equal(singleLine.placeName, '황리단길 공영주차장');
  assert.equal(singleLine.mapUrl, 'https://naver.me/GkIB1j1N');

  // 순수 URL만 붙여넣은 경우
  const pureUrl = parseMapShareText('https://naver.me/GkIB1j1N');
  assert.equal(pureUrl.isMapShare, true);
  assert.equal(pureUrl.placeName, '');
  assert.equal(pureUrl.mapUrl, 'https://naver.me/GkIB1j1N');

  // 일반 장소명은 자동 파싱 미동작
  assert.equal(parseMapShareText('황리단길 공영주차장').isMapShare, false);

  // 메모 주소 중복 방지
  const memo1 = mergeAddressIntoMemo('주차 넓음', '경북 경주시 사정동 175-2');
  assert.equal(memo1, '주차 넓음\n주소: 경북 경주시 사정동 175-2');
  assert.equal(mergeAddressIntoMemo(memo1, '경북 경주시 사정동 175-2'), memo1);

  assert.equal(extractFirstUrl('참고 https://naver.me/GkIB1j1N 입니다'), 'https://naver.me/GkIB1j1N');
});

test('장소 탭 분류 매핑(Restaurants 시트 호환), 일정 반영 상태 감지 및 일정 드래프트 생성', () => {
  assert.equal(getPlaceCategoryGroup('d1_lunch'), 'place_food');
  assert.equal(getPlaceCategoryGroup('d2_dinner'), 'place_food');
  assert.equal(getPlaceCategoryGroup('place_food'), 'place_food');
  assert.equal(getPlaceCategoryGroup('cafe'), 'place_cafe');
  assert.equal(getPlaceCategoryGroup('place_cafe'), 'place_cafe');
  assert.equal(getPlaceCategoryGroup('place_tour'), 'place_tour');
  assert.equal(getPlaceCategoryGroup('place_stay'), 'place_stay');
  assert.equal(getPlaceCategoryGroup('place_etc'), 'place_etc');

  const place = {
    id: 'p1',
    slot: 'place_tour',
    name: '불국사',
    menu: '석가탑·다보탑',
    mapUrl: 'https://naver.me/bulguksa',
    memo: '주차장 넓음'
  };
  const draft = buildScheduleDraftFromPlace(place, 2);
  assert.equal(draft.day, 2);
  assert.equal(draft.category, 'tour');
  assert.equal(draft.title, '불국사');
  assert.equal(draft.place, '불국사');
  assert.equal(draft.mapUrl, 'https://naver.me/bulguksa');
  assert.match(draft.memo, /석가탑·다보탑/);

  const days = getScheduledDaysForPlace(place, [
    { day: 1, title: '소노캄 경주', place: '소노캄 경주', mapUrl: '' },
    { day: 2, title: '불국사 관람', place: '불국사', mapUrl: 'https://naver.me/bulguksa' }
  ]);
  assert.deepEqual(days, [2]);

  // 넓은 지역명('황리단길') 일정이 '교동집밥 경주황리단길본점'을 오탐하지 않아야 함
  const falsePositiveCheck = getScheduledDaysForPlace(
    { name: '교동집밥 경주황리단길본점', mapUrl: 'https://naver.me/gyodong' },
    [{ day: 1, title: '점심', place: '황리단길', mapUrl: 'https://naver.me/hwangridangil' }]
  );
  assert.deepEqual(falsePositiveCheck, []);
});

test('AppsScriptClient: CORS-safe text/plain 헤더 사용 및 일시적 락/네트워크 오류 3회 자동 재시도', async () => {
  const calls = [];
  let attempt = 0;

  const mockFetch = async (url, options) => {
    calls.push({ url, options });
    attempt += 1;
    if (attempt === 1) {
      throw new Error('Temporary network glitch');
    }
    if (attempt === 2) {
      return {
        ok: true,
        text: async () => JSON.stringify({ ok: false, retryable: true, error: 'LOCK_TIMEOUT' })
      };
    }
    return {
      ok: true,
      text: async () => JSON.stringify({ ok: true, rev: 7, voted: true, item: { id: 'r1', votes: ['아빠'] } })
    };
  };

  const client = new AppsScriptClient({
    apiUrl: 'https://script.google.com/macros/s/test/exec',
    fetchImpl: mockFetch,
    maxRetries: 3,
    baseDelayMs: 5
  });

  const res = await client.toggleVote({ id: 'r1', user: '아빠', pin: '' });
  assert.equal(res.ok, true);
  assert.equal(res.rev, 7);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].options.headers['Content-Type'], 'text/plain;charset=utf-8');
});

test('AppsScriptClient: 배포 권한 오류(구글 로그인 HTML 반환) 시 친절한 한글 안내 반환', async () => {
  const client = new AppsScriptClient({
    apiUrl: 'https://script.google.com/macros/s/test/exec',
    fetchImpl: async () => ({
      ok: true,
      text: async () => '<html><body>https://accounts.google.com/ServiceLogin</body></html>'
    }),
    maxRetries: 1,
    baseDelayMs: 1
  });

  const res = await client.getAll({ user: '가족' });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'AUTH_HTML_RESPONSE');
  assert.match(res.message, /모든 사용자/);
});

test('초기 상태는 일정·식당·메모가 모두 비어 있고 기본 Firebase RTDB(DEFAULT_API_URL)에 자동 연결됨', async () => {
  assert.equal(STORAGE_KEYS.DEMO_DATA, 'ftp_demo_data_v2');
  assert.equal(
    DEFAULT_API_URL,
    'https://jtravel-66d59-default-rtdb.asia-southeast1.firebasedatabase.app'
  );
  assert.equal(isFirebaseUrl(DEFAULT_API_URL), true);

  const initial = createInitialData();
  assert.deepEqual(initial.schedule, []);
  assert.deepEqual(initial.restaurants, []);
  assert.deepEqual(initial.checklist, []);

  // 빈 localStorage + 해시 없음 -> 기본 Firebase 실시간 DB로 자동 remote 모드 시작
  const autoStore = new TripStore();
  assert.equal(autoStore.state.mode, 'remote');
  assert.equal(autoStore.state.backendType, 'firebase');
  assert.equal(autoStore.state.apiUrl, DEFAULT_API_URL);
  assert.equal(autoStore.state.isDefaultSheet, true);
  assert.equal(autoStore.isFirebaseBackend(), true);
  autoStore.stopPolling();
});

test('TripStore: 체험 모드(defaultApiUrl 비활성)에서 빈 초기 상태 무로그인 즉시 편집', async () => {
  const store = new TripStore({ defaultApiUrl: '' });
  await store.init('');

  assert.equal(store.state.mode, 'demo');
  assert.equal(store.state.userName, '가족');
  assert.equal(store.state.data.schedule.length, 0);
  assert.equal(store.state.data.restaurants.length, 0);
  assert.equal(store.state.data.checklist.length, 0);

  // 최소 입력(시간+제목)으로 일정 추가
  const addSch = await store.upsertSchedule({ day: 2, time: '14:00', title: '바다 산책' });
  assert.equal(addSch.ok, true);
  assert.equal(addSch.item.status, 'confirmed');

  // 원탭 확정 ↔ 후보 전환
  const toggled = await store.toggleScheduleStatus(addSch.item.id);
  assert.equal(toggled.ok, true);
  assert.equal(toggled.item.status, 'candidate');

  // 최소 입력(식당 이름)으로 식당 추가 및 투표 토글
  const addRest = await store.upsertRestaurant({ name: '강릉 칼국수' });
  assert.equal(addRest.ok, true);
  const voteOn = await store.toggleVote(addRest.item.id);
  assert.equal(voteOn.ok, true);
  assert.deepEqual(voteOn.item.votes, ['가족']);

  // 일정에 확정 반영
  const promoted = await store.promoteRestaurantToSchedule({ restaurantId: addRest.item.id, day: 3, time: '12:00' });
  assert.equal(promoted.ok, true);
  assert.equal(promoted.item.place, '강릉 칼국수');

  // 체크리스트 빠른 추가 및 체크 토글
  const chk = await store.upsertChecklist({ category: 'packing', text: '보조배터리' });
  assert.equal(chk.ok, true);
  const chkDone = await store.toggleChecklist(chk.item.id);
  assert.equal(chkDone.ok, true);
  assert.equal(chkDone.item.checked, true);
  assert.equal(chkDone.item.checkedBy, '가족');

  store.stopPolling();
});

test('장소 분류 자동 추론(inferPlaceCategory): 카페·숙소·관광·식당·기타 키워드 정확 매핑', () => {
  // 카페·간식
  assert.equal(inferPlaceCategory('올리브 베이커리 카페', '경북 경주시'), 'place_cafe');
  assert.equal(inferPlaceCategory('경주 십원빵 본점'), 'place_cafe');
  assert.equal(inferPlaceCategory('황남빵'), 'place_cafe');
  assert.equal(inferPlaceCategory('스타벅스 경주대릉원점'), 'place_cafe');
  assert.equal(inferPlaceCategory('블루보틀 커피'), 'place_cafe');

  // 숙소
  assert.equal(inferPlaceCategory('소노캄 경주', '경북 경주시 보문로 402-12'), 'place_stay');
  assert.equal(inferPlaceCategory('라한셀렉트 경주 호텔'), 'place_stay');
  assert.equal(inferPlaceCategory('경주 한옥 스테이'), 'place_stay');
  assert.equal(inferPlaceCategory('바다뷰 펜션'), 'place_stay');

  // 관광·여행
  assert.equal(inferPlaceCategory('황리단길 공영주차장', '경북 경주시 사정동 175-2'), 'place_tour');
  assert.equal(inferPlaceCategory('불국사'), 'place_tour');
  assert.equal(inferPlaceCategory('월정교'), 'place_tour');
  assert.equal(inferPlaceCategory('첨성대'), 'place_tour');
  assert.equal(inferPlaceCategory('천마총'), 'place_tour');
  assert.equal(inferPlaceCategory('동궁과 월지'), 'place_tour');
  assert.equal(inferPlaceCategory('국립경주박물관'), 'place_tour');
  assert.equal(inferPlaceCategory('감포항 전망대'), 'place_tour');
  assert.equal(inferPlaceCategory('경주엑스포대공원'), 'place_tour');

  // 식당 (지점명에 황리단길 등 관광명이 섞여도 식당 우선 인식)
  assert.equal(inferPlaceCategory('교동집밥 경주황리단길본점', '경북 경주시 포석로 1050'), 'place_food');
  assert.equal(inferPlaceCategory('보문갈비'), 'place_food');
  assert.equal(inferPlaceCategory('교리김밥 본점'), 'place_food');
  assert.equal(inferPlaceCategory('료미 카츠'), 'place_food');
  assert.equal(inferPlaceCategory('진미옥'), 'place_food');
  assert.equal(inferPlaceCategory('경주국밥'), 'place_food');
  assert.equal(inferPlaceCategory('할매국수 맛집'), 'place_food');

  // 기타 (도로명 주소의 '공원로' 등에 의한 오분류 방지 포함)
  assert.equal(inferPlaceCategory('경주 중앙우체국', '경북 경주시 보문공원로 12'), 'place_etc');
  assert.equal(inferPlaceCategory(''), 'place_etc');
});

test('UI 라벨 일관성 및 Smart Paste 모달 마크업 검증: 장소 용어 통일 & 식당 투표 문구 제거', () => {
  const store = new TripStore({ defaultApiUrl: '' });
  store.setUI({ activeTab: 'restaurants' });
  const appHtml = renderApp(store.state);

  assert.ok(!appHtml.includes('식당 투표'), '앱 HTML에 오래된 "식당 투표" 문구가 없어야 함');
  assert.ok(!appHtml.includes('식당 추가'), '앱 HTML에 오래된 "식당 추가" 문구가 없어야 함');
  assert.match(appHtml, /장소 추가/);
  assert.match(appHtml, /<span>장소<\/span>/);
  assert.match(appHtml, /<span>일정<\/span>/);
  assert.match(appHtml, /<span>메모<\/span>/);
  assert.ok(!appHtml.includes('data-tab="setup"'), '기본 가족 모드에서는 설정 탭이 숨겨져야 함');

  const modalHtml = renderRestaurantModal(null, 'all', { autoAdd: false });
  assert.ok(!modalHtml.includes('식당 추가'), '모달에 "식당 추가" 문구가 없어야 함');
  assert.ok(!modalHtml.includes('식당 투표'), '모달에 "식당 투표" 문구가 없어야 함');
  assert.match(modalHtml, /<h2 class="modal-title">장소 추가<\/h2>/);
  assert.match(modalHtml, /네이버·카카오·구글지도에서 복사한 내용을 붙여넣으세요/);
  assert.match(modalHtml, /클립보드 붙여넣기/);
  assert.match(modalHtml, /붙여넣으면 바로 추가/);
  assert.match(modalHtml, /붙여넣은 장소 바로 추가/);
  assert.match(modalHtml, /<button type="submit" class="btn btn-primary">장소 추가<\/button>/);

  const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(!indexHtml.includes('식당 투표'), 'index.html에 "식당 투표" 문구가 없어야 함');
  assert.match(indexHtml, /<title>jTravel<\/title>/);
  assert.match(indexHtml, /apple-mobile-web-app-title" content="jTravel"/);
  assert.match(indexHtml, /styles\.css\?v=18/);
  assert.match(indexHtml, /src\/main\.js\?v=18/);
  assert.match(indexHtml, /icon-180\.png\?v=18/);
  assert.match(indexHtml, /icon\.svg\?v=18/);
  assert.match(indexHtml, /manifest\.webmanifest\?v=18/);
  assert.ok(!indexHtml.includes('</script></script>'), 'index.html에 중복 </script> 닫는 태그가 없어야 함');
  assert.match(indexHtml, /leaflet@1\.9\.4|leaflet\/1\.9\.4/);
  assert.match(indexHtml, /theme-color" content="#F7F7F8"/);

  const codeGs = readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
  assert.ok(!codeGs.includes('식당 투표'), '설정 탭에 노출되는 Code.gs에도 오래된 "식당 투표" 문구가 없어야 함');
  assert.ok(!codeGs.includes('식당 추가'), 'Code.gs에 오래된 "식당 추가" 문구가 없어야 함');

  const stylesCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(stylesCss, /\.setup-card\s*\{[^}]*min-width:\s*0;/s, 'CSS Grid 내부 .setup-card는 코드 블록 가로 넘침 방지를 위해 min-width: 0을 가져야 함');
  assert.match(stylesCss, /\.code-pre\s*\{[^}]*max-width:\s*100%;/s, '.code-pre는 부모 너비를 넘지 않도록 max-width: 100%를 가져야 함');
  assert.match(stylesCss, /\.day-column\s*\{[^}]*min-width:\s*0;/s, '.day-column은 Grid 가로 넘침 방지를 위해 min-width: 0을 가져야 함');
  assert.match(stylesCss, /\.restaurant-card\s*\{[^}]*min-width:\s*0;/s, '.restaurant-card는 Grid 가로 넘침 방지를 위해 min-width: 0을 가져야 함');

  store.stopPolling();
});

test('0ms 낙관적 저장 & Stale Poll 역전 차단: POST 완료 전 즉시 반영 + 먼저 출발한 구버전 폴링 무시', async () => {
  let resolvePoll;
  let resolvePost;
  let pollCalls = 0;

  const initialSchedule = [
    { id: 'sch_1', day: 1, time: '09:00', category: 'tour', status: 'confirmed', title: '이전 일정 제목', place: '불국사', mapUrl: '', memo: '', version: 1 }
  ];

  const mockFetch = async (url, options = {}) => {
    const method = (options.method || 'GET').toUpperCase();
    if (method === 'GET') {
      pollCalls += 1;
      if (pollCalls === 1) {
        // 초기 로드 (rev: 10)
        return {
          ok: true,
          text: async () => JSON.stringify({
            ok: true,
            rev: 10,
            activeUsers: ['아빠'],
            data: {
              meta: { title: '가족 여행', startDate: '2026-12-25', notice: '' },
              schedule: initialSchedule,
              restaurants: [],
              checklist: []
            }
          })
        };
      }
      // 두 번째 GET: 쓰기 직전에 출발해서 쓰기 도중/이후에 뒤늦게 도착하는 구버전 폴링 (rev: 10)
      return new Promise((resolve) => {
        resolvePoll = () => resolve({
          ok: true,
          text: async () => JSON.stringify({
            ok: true,
            rev: 10,
            unchanged: false,
            activeUsers: ['아빠'],
            data: {
              meta: { title: '가족 여행', startDate: '2026-12-25', notice: '' },
              schedule: initialSchedule,
              restaurants: [],
              checklist: []
            }
          })
        });
      });
    }

    // POST 쓰기: 느린 네트워크 시뮬레이션
    const body = JSON.parse(options.body || '{}');
    return new Promise((resolve) => {
      resolvePost = () => resolve({
        ok: true,
        text: async () => JSON.stringify({
          ok: true,
          rev: 11,
          item: {
            ...body.item,
            id: body.item.id || 'sch_1',
            version: 2,
            updatedBy: '아빠'
          }
        })
      });
    });
  };

  const store = new TripStore({
    defaultApiUrl: 'https://script.google.com/macros/s/test/exec',
    fetchImpl: mockFetch
  });

  // 초기 동기화 완료 (rev = 10)
  await store.syncNow({ forceFull: true });
  assert.equal(store.state.rev, 10);
  assert.equal(store.state.data.schedule[0].title, '이전 일정 제목');

  // 1) 구버전 폴링이 먼저 출발해 진행 중인 상황
  const stalePollPromise = store.syncNow({ forceFull: false, silent: true });
  assert.equal(store.pollInFlight, true);

  // 2) 사용자가 일정을 수정·저장 -> POST 완료 전(0ms)에 즉시 새 제목 반영 + saving 상태!
  const writePromise = store.upsertSchedule(
    { id: 'sch_1', day: 1, time: '10:30', category: 'tour', status: 'confirmed', title: '방금 수정한 새 제목', place: '불국사' },
    { expectedVersion: 1 }
  );

  assert.equal(store.state.data.schedule[0].title, '방금 수정한 새 제목', 'POST 응답 전 0ms에 즉시 반영되어야 함');
  assert.equal(store.state.data.schedule[0].time, '10:30');
  assert.equal(store.state.syncStatus, 'saving');
  assert.equal(store.pendingWrites, 1);

  // 3) 쓰기 진행 중 먼저 출발했던 구버전 폴링(rev: 10, '이전 일정 제목')이 뒤늦게 도착!
  resolvePoll();
  const pollRes = await stalePollPromise;
  assert.equal(pollRes.staleIgnored, true, '쓰기 중 도착한 구버전 폴링은 무시되어야 함');
  assert.equal(store.state.data.schedule[0].title, '방금 수정한 새 제목', '구버전 폴링이 낙관적 상태를 역전시키면 안 됨');

  // 4) POST 응답 완료 (rev: 11) -> synced 복귀 & 최신 데이터 유지
  resolvePost();
  const writeRes = await writePromise;
  assert.equal(writeRes.ok, true);
  assert.equal(store.pendingWrites, 0);
  assert.equal(store.state.rev, 11);
  assert.equal(store.state.syncStatus, 'synced');
  assert.equal(store.state.data.schedule[0].title, '방금 수정한 새 제목');
  assert.equal(store.state.data.schedule[0].version, 2);

  // 5) unchanged: true 폴링 시 불필요한 리렌더(emit)가 발생하지 않는지 검증
  let emitCount = 0;
  store.subscribe(() => { emitCount += 1; });
  store.remoteClient.fetchImpl = async () => ({
    ok: true,
    text: async () => JSON.stringify({
      ok: true,
      rev: 11,
      unchanged: true,
      activeUsers: ['아빠'],
      pinProtected: false
    })
  });
  await store.syncNow({ forceFull: false, silent: true });
  assert.equal(emitCount, 0, 'unchanged: true 폴링에서는 불필요한 DOM 리렌더를 유발하지 않아야 함');

  // 6) 신규 추가 시에도 클라이언트 UUID로 0ms 즉시 반영 확인
  store.remoteClient.fetchImpl = async (_u, opts) => {
    const body = JSON.parse(opts.body || '{}');
    return {
      ok: true,
      text: async () => JSON.stringify({
        ok: true,
        rev: 12,
        item: { ...body.item, version: 1 }
      })
    };
  };
  const createPromise = store.upsertRestaurant({ name: '경주 십원빵', slot: 'place_cafe', autoVote: true });
  assert.equal(store.state.data.restaurants.length, 1, '신규 장소도 POST 완료 전 0ms 즉시 표시');
  assert.equal(store.state.data.restaurants[0].name, '경주 십원빵');
  assert.ok(store.state.data.restaurants[0].id.startsWith('rest_'));
  await createPromise;
  assert.equal(store.state.rev, 12);

  store.stopPolling();
});

test('장소 검색창 한글 IME 보호: silent setUI로 전체 리렌더 없이 #places-results-region만 부분 필터링', () => {
  const store = new TripStore({ defaultApiUrl: '' });
  store.state.data.restaurants = [
    { id: 'r1', slot: 'place_tour', name: '불국사', menu: '석가탑', memo: '경북 경주시', tags: ['주차 가능'], votes: [] },
    { id: 'r2', slot: 'place_food', name: '교동집밥 경주황리단길본점', menu: '한정식', memo: '황리단길 맛집', tags: ['아이동반 좋음'], votes: ['아빠'] },
    { id: 'r3', slot: 'place_cafe', name: '경주 십원빵', menu: '치즈빵', memo: '황남동 간식', tags: [], votes: [] }
  ];
  store.setUI({ activeTab: 'restaurants' });

  const fullHtml = renderApp(store.state);
  assert.match(fullHtml, /id="places-results-region"/, '결과 리스트가 독립 컨테이너(#places-results-region)로 분리되어야 함');
  assert.match(fullHtml, /data-action="clear-place-search"/, '검색어 원탭 지우기 버튼이 있어야 함');

  // silent setUI 호출 시 전체 앱 리렌더(emit)가 발생하지 않아야 함 (한글 IME 조합 보호)
  let emitCount = 0;
  store.subscribe(() => { emitCount += 1; });

  store.setUI({ placeSearch: '황리단길' }, { silent: true });
  assert.equal(emitCount, 0, '검색어 입력 시 silent 모드는 전체 앱 emit을 호출하지 않아야 함');
  const filtered1 = renderPlacesResults(store.state);
  assert.match(filtered1, /검색 결과 <strong>1곳<\/strong>/);
  assert.match(filtered1, /교동집밥 경주황리단길본점/);
  assert.ok(!filtered1.includes('불국사'));

  // 태그 한글 검색 검증
  store.setUI({ placeSearch: '주차' }, { silent: true });
  const filtered2 = renderPlacesResults(store.state);
  assert.match(filtered2, /검색 결과 <strong>1곳<\/strong>/);
  assert.match(filtered2, /불국사/);

  // 검색어 지우기 시 전체 복원
  store.setUI({ placeSearch: '' }, { silent: true });
  const filteredAll = renderPlacesResults(store.state);
  assert.ok(!filteredAll.includes('places-search-meta'));
  assert.match(filteredAll, /불국사/);
  assert.match(filteredAll, /교동집밥/);
  assert.match(filteredAll, /경주 십원빵/);

  store.stopPolling();
});

test('지도 번들 좌표 조회(src/map-coords.js): 경주 21곳 전부 Naver Place sid 및 정규화 이름 매칭', () => {
  assert.equal(BUNDLED_PLACE_COORDS.length, 21, '경주 번들 좌표는 정확히 21곳이어야 함');

  for (const entry of BUNDLED_PLACE_COORDS) {
    // 1) Naver Place sid로 조회
    const bySid = lookupBundledCoords({
      name: '임시 이름',
      mapUrl: `https://map.naver.com/p/entry/place/${entry.sid}`
    });
    assert.ok(bySid, `sid ${entry.sid}(${entry.name}) 매칭 실패`);
    assert.equal(bySid.lat, entry.lat);
    assert.equal(bySid.lng, entry.lng);
    assert.equal(bySid.source, 'bundled');

    // 2) 앞뒤 공백·다중 공백이 섞인 장소명으로 조회
    const messyName = `  ${entry.name.replace(/ /g, '   ')}  `;
    const byName = lookupBundledCoords({ name: messyName, mapUrl: '' });
    assert.ok(byName, `정규화 이름 '${messyName}' 매칭 실패`);
    assert.equal(byName.lat, entry.lat);
    assert.equal(byName.lng, entry.lng);
  }

  assert.equal(extractNaverPlaceId('https://map.naver.com/p/entry/place/1388331037?c=15'), '1388331037');
  assert.equal(extractNaverPlaceId('https://naver.me/abc'), '');
  assert.equal(normalizePlaceName('  동궁과   월지 '), '동궁과 월지');
  assert.equal(lookupBundledCoords({ name: '보문뜰', mapUrl: '' }), null);
});

test('신규 장소 주소 추출 및 단계적 지오코딩 쿼리 생성: 보문뜰("주소: 경북 경주시 경감로 142-3") 검증', () => {
  const bomuntteul = {
    name: '보문뜰',
    memo: '주차 편함\n주소: 경북 경주시 경감로 142-3 · 예약 추천'
  };

  assert.equal(extractAddressFromMemo(bomuntteul.memo), '경북 경주시 경감로 142-3');
  assert.equal(extractAddressFromMemo('주소: 경북 경주시 사정동 175-2 (황남동)'), '경북 경주시 사정동 175-2');
  assert.equal(extractAddressFromMemo('경북 경주시 포석로 1044 1층'), '경북 경주시 포석로 1044');

  const queries = buildGeocodeQueries(bomuntteul).map((q) => q.query);
  assert.equal(queries[0], '경상북도 경주시 경감로 142-3', '도 약어 확장 주소가 첫 쿼리로 우선 시도되어야 함');
  assert.ok(queries.includes('경북 경주시 경감로 142-3'), '원본 추출 주소 쿼리가 포함되어야 함');
  assert.ok(queries.includes('경북 경주시 경감로 142'), '건물 부번 제거 쿼리가 포함되어야 함');
  assert.ok(queries.includes('경주시 경감로'), '도로명 단위 폴백 쿼리가 포함되어야 함');
  assert.ok(queries.includes('보문뜰 경주'), '장소명 + 지역 힌트 폴백 쿼리가 포함되어야 함');

  // 행정동 폴백 approx 플래그 검증
  const dongQueries = buildGeocodeQueries({
    name: '황남 주차장',
    memo: '주소: 경북 경주시 사정동 175-2'
  });
  const dongFallback = dongQueries.find((q) => q.query === '경주시 사정동');
  assert.ok(dongFallback, '행정동 단위 폴백 쿼리가 생성되어야 함');
  assert.equal(dongFallback.approx, true);
});

test('지오코딩 캐시(ftp_geocode_cache_v1) 히트/미스 및 Nominatim 단계적 폴백(fetch mock)', async () => {
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  };

  const fetchedQueries = [];
  const mockFetch = async (url) => {
    const q = new URL(url).searchParams.get('q');
    fetchedQueries.push(q);
    // 첫 쿼리('경상북도 경주시 경감로 142-3') 미스 시 다음 단계 폴백('경북 경주시 경감로 142-3') 성공 시뮬레이션
    if (q === '경북 경주시 경감로 142-3') {
      return {
        ok: true,
        json: async () => [{ lat: '35.8151594', lon: '129.3560130' }]
      };
    }
    return { ok: true, json: async () => [] };
  };

  const place = { id: 'p_bomun', name: '보문뜰', memo: '주소: 경북 경주시 경감로 142-3' };

  // 1) 캐시 미스 -> Nominatim 폴백 성공 -> localStorage 저장
  assert.equal(resolvePlaceCoordsSync(place, { storage: mockStorage }), null);
  const res1 = await geocodePlace(place, { fetchImpl: mockFetch, storage: mockStorage, delayMs: 0 });
  assert.ok(res1);
  assert.equal(res1.source, 'nominatim');
  assert.equal(res1.lat, 35.8151594);
  assert.equal(res1.lng, 129.3560130);
  assert.equal(res1.approx, false);
  assert.equal(fetchedQueries.length, 2);
  assert.ok(mockStorage.getItem(GEOCODE_CACHE_KEY), '지오코딩 결과가 캐시에 저장되어야 함');

  // 2) 두 번째 호출은 네트워크 없이 0ms 캐시 히트
  const syncHit = resolvePlaceCoordsSync(place, { storage: mockStorage });
  assert.ok(syncHit);
  assert.equal(syncHit.source, 'cache');
  assert.equal(syncHit.lat, 35.8151594);

  const res2 = await geocodePlace(place, {
    fetchImpl: async () => { throw new Error('캐시 히트 시 fetch를 호출하면 안 됨'); },
    storage: mockStorage,
    delayMs: 0
  });
  assert.equal(res2.source, 'cache');
  assert.equal(res2.lat, 35.8151594);
});

test('일차별 동선 폴리라인 시간순 정렬 및 지도 탭 UI 마크업(목록|지도 세그먼트 + 프리뷰 카드)', () => {
  const schedule = [
    { id: 's2', day: 1, time: '18:00', title: '동궁과 월지 야경', place: '동궁과 월지', mapUrl: '' },
    { id: 's1', day: 1, time: '12:00', title: '황리단길 점심', place: '교동집밥 경주황리단길본점', mapUrl: '' },
    { id: 's3', day: 1, time: '15:00', title: '첨성대 산책', place: '첨성대', mapUrl: '' },
    { id: 's4', day: 2, time: '10:00', title: '불국사 관람', place: '불국사', mapUrl: '' },
    { id: 's5', day: 2, time: '14:30', title: '체크인', place: '소노캄 경주', mapUrl: '' }
  ];

  const routes = buildDayRoutePolylines(schedule, []);
  assert.equal(routes.length, 3);

  // 1일차: 12:00 -> 15:00 -> 18:00 시간순 정렬 확인
  assert.deepEqual(routes[0].stops.map((s) => s.place), [
    '교동집밥 경주황리단길본점',
    '첨성대',
    '동궁과 월지'
  ]);
  assert.equal(routes[0].latLngs.length, 3);
  assert.equal(routes[0].color, '#007AFF');

  // 2일차: 불국사 -> 소노캄 경주
  assert.deepEqual(routes[1].stops.map((s) => s.place), ['불국사', '소노캄 경주']);
  assert.equal(routes[1].color, '#34C759');
  assert.equal(routes[2].stops.length, 0);

  // 장소 탭 세그먼트 컨트롤 & 지도 셸 & 프리뷰 카드 마크업 확인
  const store = new TripStore({ defaultApiUrl: '' });
  store.state.data.restaurants = [
    { id: 'r1', slot: 'place_tour', name: '불국사', menu: '유네스코 유산', memo: '주소: 경북 경주시 불국로 385', mapUrl: 'https://map.naver.com/p/entry/place/11663971', votes: ['아빠'] }
  ];
  store.setUI({ activeTab: 'restaurants', placeViewMode: 'map' });

  const appHtml = renderApp(store.state);
  assert.match(appHtml, /data-view="list"[^>]*>\s*목록\s*<\/button>/);
  assert.match(appHtml, /data-view="map"[^>]*>\s*지도\s*<\/button>/);
  assert.match(appHtml, /id="places-map-canvas"/);
  assert.match(appHtml, /전체 맞춤/);
  assert.match(appHtml, /동선 보기/);

  const mapShellHtml = renderPlacesMapShell(store.state);
  assert.match(mapShellHtml, /data-map-count-pill="1"/);
  assert.match(mapShellHtml, /id="places-map-preview-slot"/);

  const previewHtml = renderMapPreviewCard(
    { ...store.state.data.restaurants[0], _scheduledDays: [2] },
    { lat: 35.7903819, lng: 129.3318695, approx: false },
    '아빠'
  );
  assert.match(previewHtml, /불국사/);
  assert.match(previewHtml, /2일차 반영/);
  assert.match(previewHtml, /일정에 반영/);
  assert.match(previewHtml, /네이버지도/);
  assert.match(previewHtml, /카카오맵/);
  assert.match(previewHtml, /aria-pressed="true"/);
  assert.match(previewHtml, /편집/);

  store.stopPolling();
});

test('유연한 여행 일수(1~14일): 기간 라벨, 시작일/종료일 연동, 구버전 Code.gs 무재배포 마커 인코딩/디코딩', async () => {
  assert.equal(clampTripDays(0), 1);
  assert.equal(clampTripDays(1), 1);
  assert.equal(clampTripDays(14), 14);
  assert.equal(clampTripDays(30), 14);
  assert.equal(clampTripDays(undefined), 3);

  assert.equal(formatTripDuration(1), '당일치기');
  assert.equal(formatTripDuration(2), '1박 2일');
  assert.equal(formatTripDuration(3), '2박 3일');
  assert.equal(formatTripDuration(4), '3박 4일');
  assert.equal(formatTripDuration(14), '13박 14일');

  assert.equal(formatTripDateRange('2026-05-01', 1), '2026.5.1(금) · 당일치기');
  assert.equal(formatTripDateRange('2026-05-01', 2), '2026.5.1(금) ~ 5.2(토) · 1박 2일');
  assert.equal(formatTripDateRange('2026-05-01', 4), '2026.5.1(금) ~ 5.4(월) · 3박 4일');
  assert.equal(formatTripDateRange('', 5), '날짜 미정 · 4박 5일');

  assert.equal(calculateEndDate('2026-05-01', 1), '2026-05-01');
  assert.equal(calculateEndDate('2026-05-01', 4), '2026-05-04');
  assert.equal(calculateTripDaysFromRange('2026-05-01', '2026-05-04'), 4);
  assert.equal(calculateTripDaysFromRange('2026-05-01', '2026-05-01'), 1);

  // Meta notice [[days:N]] 인코딩/디코딩: 기본 3일은 마커 미삽입, 그 외 일수는 마커 보존 & UI 깔끔 스트립
  assert.equal(encodeMetaNoticeWithDays('우산 챙기기', 3), '우산 챙기기');
  assert.equal(encodeMetaNoticeWithDays('우산 챙기기', 5), '우산 챙기기\n[[days:5]]');
  assert.equal(encodeMetaNoticeWithDays('', 1), '[[days:1]]');
  assert.deepEqual(parseMetaNoticeAndDays('우산 챙기기\n[[days:5]]', undefined), { notice: '우산 챙기기', days: 5 });
  assert.deepEqual(parseMetaNoticeAndDays('[[days:1]]', undefined), { notice: '', days: 1 });
  assert.deepEqual(parseMetaNoticeAndDays('평범한 공지', undefined), { notice: '평범한 공지', days: 3 });

  // Schedule memo [[day:N]] 인코딩/디코딩: 1~3일차는 마커 없음, 4일차 이상은 구버전 Code.gs의 day=1 클램핑 복원
  assert.equal(encodeScheduleMemoWithDay('주차장 넓음', 2), '주차장 넓음');
  assert.equal(encodeScheduleMemoWithDay('주차장 넓음', 5), '주차장 넓음\n[[day:5]]');
  assert.equal(encodeScheduleMemoWithDay('', 4), '[[day:4]]');
  assert.deepEqual(parseScheduleMemoAndDay('주차장 넓음\n[[day:5]]', 1), { memo: '주차장 넓음', day: 5 });
  assert.deepEqual(parseScheduleMemoAndDay('[[day:4]]', 1), { memo: '', day: 4 });
  assert.deepEqual(parseScheduleMemoAndDay('일반 메모', 2), { memo: '일반 메모', day: 2 });

  // 구버전 라이브 Code.gs(days 컬럼 미지원, schedule.day 1..3 클램핑) 시뮬레이션으로 왕복 호환성 검증
  let storedNotice = '';
  let storedSchedule = null;
  const legacyMockFetch = async (_url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    if (method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      if (body.action === 'saveMeta') {
        storedNotice = body.meta.notice || '';
        return {
          ok: true,
          text: async () => JSON.stringify({
            ok: true,
            rev: 2,
            meta: { title: body.meta.title, startDate: body.meta.startDate, notice: storedNotice }
          })
        };
      }
      if (body.action === 'upsertSchedule') {
        // 구버전 Code.gs처럼 day > 3을 1로 클램핑
        const clampedLegacyDay = body.item.day === 2 ? 2 : body.item.day === 3 ? 3 : 1;
        storedSchedule = {
          ...body.item,
          day: clampedLegacyDay,
          version: 1
        };
        return {
          ok: true,
          text: async () => JSON.stringify({ ok: true, rev: 3, item: storedSchedule })
        };
      }
    }
    return {
      ok: true,
      text: async () => JSON.stringify({
        ok: true,
        rev: 3,
        activeUsers: ['아빠'],
        data: {
          meta: { title: '제주 4박 5일', startDate: '2026-07-01', notice: storedNotice },
          schedule: storedSchedule ? [storedSchedule] : [],
          restaurants: [],
          checklist: []
        }
      })
    };
  };

  const store = new TripStore({
    defaultApiUrl: 'https://script.google.com/macros/s/legacy/exec',
    fetchImpl: legacyMockFetch
  });
  await store.saveMeta({ title: '제주 4박 5일', startDate: '2026-07-01', days: 5, notice: '렌터카 예약 완료' });
  assert.equal(storedNotice, '렌터카 예약 완료\n[[days:5]]');
  assert.equal(store.state.data.meta.days, 5);
  assert.equal(store.state.data.meta.notice, '렌터카 예약 완료');

  await store.upsertSchedule({ day: 5, time: '11:00', title: '공항 출발', memo: '면세점 픽업' });
  assert.equal(storedSchedule.day, 1, '구버전 서버는 day=1로 클램핑하지만');
  assert.match(storedSchedule.memo, /\[\[day:5\]\]/);
  assert.equal(store.state.data.schedule[0].day, 5, '클라이언트는 5일차로 복원해야 함');
  assert.equal(store.state.data.schedule[0].memo, '면세점 픽업', '화면에 마커가 노출되지 않아야 함');

  // 전체 새로고침 후에도 5일 여행 & 5일차 일정이 그대로 복원됨
  await store.syncNow({ forceFull: true });
  assert.equal(store.state.data.meta.days, 5);
  assert.equal(store.state.data.meta.notice, '렌터카 예약 완료');
  assert.equal(store.state.data.schedule[0].day, 5);
  assert.equal(store.state.data.schedule[0].memo, '면세점 픽업');

  // 5일 여행 UI 렌더링(1일차~5일차 탭, Meta 모달 종료일/기간, Schedule 모달 5일차 선택지)
  const html = renderApp(store.state);
  assert.match(html, /4박 5일/);
  assert.match(html, /5일차/);
  assert.match(html, /timeline-rail/);

  const metaModalHtml = renderMetaModal(store.state.data.meta);
  assert.match(metaModalHtml, /name="endDate"/);
  assert.match(metaModalHtml, /name="days"/);
  assert.match(metaModalHtml, /4박 5일 \(5일\)/);

  const schModalHtml = renderScheduleModal(null, 5, 5, '2026-07-01');
  assert.match(schModalHtml, /value="5" selected/);

  // 5일 여행 동선 폴리라인도 5일치 동적 생성
  const routes5 = buildDayRoutePolylines(store.state.data.schedule, [], undefined, 5);
  assert.equal(routes5.length, 5);

  store.stopPolling();
});

test('Apple 스타일 뒤로가기 상태 전이(resolveBackNavigation): 종료 팝업 없이 계층별 자연 복귀', () => {
  // 1) 모달이 열려 있으면 모달만 닫기
  assert.equal(
    resolveBackNavigation({ modalOpen: true, pinRequired: false, activeTab: 'restaurants', placeViewMode: 'map', mapPreviewOpen: true }),
    'close-modal'
  );
  // PIN 필수 모달은 뒤로가기로 임의 닫기 불가
  assert.equal(
    resolveBackNavigation({ modalOpen: true, pinRequired: true, activeTab: 'schedule' }),
    'native-exit'
  );
  // 2) 지도 하단 프리뷰 카드가 열려 있으면 프리뷰만 닫기
  assert.equal(
    resolveBackNavigation({ modalOpen: false, activeTab: 'restaurants', placeViewMode: 'map', mapPreviewOpen: true }),
    'close-map-preview'
  );
  // 3) 장소 지도 모드면 목록 모드로 복귀
  assert.equal(
    resolveBackNavigation({ modalOpen: false, activeTab: 'restaurants', placeViewMode: 'map', mapPreviewOpen: false }),
    'exit-map-view'
  );
  // 4) 비홈 탭(장소/메모/설정)이면 홈 탭(일정)으로 복귀
  assert.equal(resolveBackNavigation({ activeTab: 'restaurants', placeViewMode: 'list' }), 'go-home-tab');
  assert.equal(resolveBackNavigation({ activeTab: 'checklist' }), 'go-home-tab');
  assert.equal(resolveBackNavigation({ activeTab: 'setup' }), 'go-home-tab');
  // 5) 홈 탭(일정) + 모달 없음 -> 네이티브 뒤로가기 허용 (종료 확인 팝업 없음)
  assert.equal(resolveBackNavigation({ modalOpen: false, activeTab: 'schedule' }), 'native-exit');
});

test('새 실행 시 항상 홈 탭(일정)에서 시작 & Apple × Threads 미니멀 UI(이모지 제거 + 5슬롯 하단 바 + 지도 보기 점프)', () => {
  const mem = new Map([
    [STORAGE_KEYS.USER_NAME, '엄마'],
    [STORAGE_KEYS.USER_PICKED, '1'],
    ['ftp_last_tab', 'restaurants']
  ]);
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  };

  // 이전 실행에서 다른 탭으로 전환했더라도 새 인스턴스(새 실행)는 항상 schedule 탭으로 시작
  const firstStore = new TripStore({ storage, defaultApiUrl: '' });
  firstStore.setUI({ activeTab: 'setup' });
  firstStore.stopPolling();

  const freshStore = new TripStore({ storage, defaultApiUrl: '' });
  assert.equal(freshStore.state.ui.activeTab, 'schedule', '새 실행 시 항상 홈 탭(schedule)으로 시작해야 함');

  // Threads 5슬롯 하단 바 & 플로팅 FAB 제거 & 장식 이모지 제거 검증
  freshStore.state.data.schedule = [
    { id: 's1', day: 1, time: '10:00', category: 'tour', status: 'confirmed', title: '불국사 관람', place: '불국사', mapUrl: '', memo: '' }
  ];
  freshStore.state.data.restaurants = [
    { id: 'r1', slot: 'place_tour', name: '불국사', menu: '유네스코', price: '', tags: [], mapUrl: '', memo: '', votes: ['엄마'] }
  ];
  freshStore.state.data.checklist = [
    { id: 'c1', category: 'packing', text: '보조배터리', checked: false, updatedBy: '엄마' }
  ];

  const decorativeEmojiRe = /[🗓🍽☕🏖🏨📌📋🗺👥✅✏🔄🔗📍👍✨🎒🚗💰💬📅⏳📢👋🔒📝🗑]/u;

  for (const tab of ['schedule', 'restaurants', 'checklist', 'setup']) {
    if (tab === 'setup') {
      assert.equal(freshStore.unlockAdmin(DEFAULT_ADMIN_PIN).ok, true);
    }
    freshStore.setUI({ activeTab: tab });
    const html = renderApp(freshStore.state);
    assert.ok(!html.includes('class="fab-btn"'), `${tab} 탭에 플로팅 FAB가 없어야 함`);
    assert.match(html, /data-testid="threads-bottom-nav"/, `${tab} 탭에 Threads 하단 바가 있어야 함`);
    assert.match(html, /data-action="quick-add"/, `${tab} 탭 하단 바 중앙에 + 빠른 추가 버튼이 있어야 함`);
    assert.ok(!decorativeEmojiRe.test(html), `${tab} 탭 UI 크롬에 장식용 이모지가 남아 있으면 안 됨`);
    if (tab === 'restaurants') {
      assert.match(html, /data-action="focus-place-on-map"/, '장소 목록 카드에 지도 보기 점프 버튼이 있어야 함');
      assert.match(html, /구글맵/, '장소 목록 카드에 구글맵 버튼이 있어야 함');
    }
    if (tab === 'schedule') {
      assert.match(html, /구글맵/, '일정 카드에 구글맵 버튼이 있어야 함');
    }
    if (tab === 'setup') {
      assert.match(html, /관리자 모드 활성/, '설정 탭 상단에 관리자 모드 배너가 있어야 함');
      assert.match(html, /여행 분리 · 관리/, '설정 탭에 여행 분리 관리 섹션이 있어야 함');
    }
  }

  freshStore.stopPolling();
});

test('타이포그래피 앱 아이콘: icon.svg + icon-180.png + icon-512.png 존재 및 manifest/HTML 연결 검증', () => {
  const svgUrl = new URL('../icon.svg', import.meta.url);
  const png180Url = new URL('../icon-180.png', import.meta.url);
  const png512Url = new URL('../icon-512.png', import.meta.url);
  const manifestUrl = new URL('../manifest.webmanifest', import.meta.url);

  assert.equal(existsSync(svgUrl), true);
  assert.equal(existsSync(png180Url), true, 'iOS 홈 화면용 icon-180.png 파일이 존재해야 함');
  assert.equal(existsSync(png512Url), true, 'PWA용 icon-512.png 파일이 존재해야 함');

  const svgText = readFileSync(svgUrl, 'utf8');
  assert.match(svgText, /fill="#FFFFFF"/, 'icon.svg는 순백(#FFFFFF) 배경이어야 함');
  assert.match(svgText, /<path[\s\S]*stroke="#000000"[\s\S]*stroke-linecap="round"/, 'icon.svg는 굵은 순흑(#000000) 단선 모노라인 벡터 path여야 함');

  // PNG 시그니처 및 IHDR 크기(180x180, 512x512) 검증
  const buf180 = readFileSync(png180Url);
  assert.equal(buf180.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(buf180.readUInt32BE(16), 180);
  assert.equal(buf180.readUInt32BE(20), 180);

  const buf512 = readFileSync(png512Url);
  assert.equal(buf512.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(buf512.readUInt32BE(16), 512);
  assert.equal(buf512.readUInt32BE(20), 512);

  const manifest = JSON.parse(readFileSync(manifestUrl, 'utf8'));
  assert.equal(manifest.name, 'jTravel');
  assert.equal(manifest.short_name, 'jTravel');
  assert.equal(manifest.background_color, '#FFFFFF');
  assert.ok(manifest.icons.some((i) => i.src.includes('icon.svg?v=18')));
  assert.ok(manifest.icons.some((i) => i.src.includes('icon-180.png?v=18') && i.sizes === '180x180'));
  assert.ok(manifest.icons.some((i) => i.src.includes('icon-512.png?v=18') && i.sizes === '512x512'));
});

test('구글맵 지원 & 해외여행 대응: URL 생성, 공유 문구 파싱, 좌표 추출, 글로벌 지오코딩 & 글로벌 타일 판별', async () => {
  // 1) 구글맵 URL 생성 및 직접 링크 감지
  assert.equal(isDirectGoogleUrl('https://maps.app.goo.gl/abc123'), true);
  assert.equal(isDirectGoogleUrl('https://www.google.com/maps/place/Senso-ji/@35.71476,139.79665,17z'), true);
  assert.equal(isDirectGoogleUrl('https://naver.me/xyz'), false);

  assert.equal(
    buildGoogleMapUrl('도쿄타워', 'https://maps.app.goo.gl/abc123'),
    'https://maps.app.goo.gl/abc123'
  );
  assert.equal(
    buildGoogleMapUrl('Senso-ji Tokyo', ''),
    'https://www.google.com/maps/search/?api=1&query=Senso-ji%20Tokyo'
  );
  assert.equal(
    buildGoogleMapUrl('', '', { lat: 35.65858, lng: 139.74543 }),
    'https://www.google.com/maps/search/?api=1&query=35.65858%2C139.74543'
  );

  // 2) 구글맵 공유 문구 파싱 (멀티라인 & URL 단독)
  const gShareMulti = parseMapShareText(`Ichiran Shibuya\n1-22-7 Jinnan, Shibuya City, Tokyo\nhttps://maps.app.goo.gl/tokyo123`);
  assert.equal(gShareMulti.isMapShare, true);
  assert.equal(gShareMulti.provider, 'google');
  assert.equal(gShareMulti.placeName, 'Ichiran Shibuya');
  assert.equal(gShareMulti.address, '1-22-7 Jinnan, Shibuya City, Tokyo');
  assert.equal(gShareMulti.mapUrl, 'https://maps.app.goo.gl/tokyo123');

  const gUrlOnly = parseMapShareText('https://www.google.com/maps/place/Osaka+Castle/@34.6873153,135.5262013,17z');
  assert.equal(gUrlOnly.isMapShare, true);
  assert.equal(gUrlOnly.provider, 'google');
  assert.equal(gUrlOnly.placeName, 'Osaka Castle');

  // 3) 구글맵 URL 내 좌표 0ms 추출
  const urlCoords = extractLatLngFromMapUrl('https://www.google.com/maps/place/Osaka+Castle/@34.6873153,135.5262013,17z');
  assert.ok(urlCoords);
  assert.equal(urlCoords.lat, 34.6873153);
  assert.equal(urlCoords.lng, 135.5262013);
  assert.equal(urlCoords.source, 'url');

  // 4) 한국 vs 해외 글로벌 타일 판별 및 키 불필요 글로벌 타일(OSM + Esri 폴백, CARTO API-KEY 차단 미사용) 검증
  assert.equal(isKoreanCoord(35.8365, 129.245), true);
  assert.equal(shouldUseGlobalBasemap(35.8365, 129.245), false); // 경주 -> VWorld
  assert.equal(shouldUseGlobalBasemap(35.6895, 139.6917), true);  // 도쿄 -> OSM / Esri
  assert.equal(shouldUseGlobalBasemap(48.8584, 2.2945), true);    // 파리 -> OSM / Esri
  assert.match(GLOBAL_PRIMARY_TILE_URL, /tile\.openstreetmap\.org/);
  assert.match(GLOBAL_FALLBACK_TILE_URL, /arcgisonline\.com/);
  assert.ok(!GLOBAL_PRIMARY_TILE_URL.includes('cartocdn.com'), 'CARTO API-KEY 차단 타일을 기본 글로벌 타일로 사용하면 안 됨');

  // 모바일 지도 프리뷰 카드 5개 버튼 한 줄 유지(줄바꿈 방지) 검증
  const stylesCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(stylesCss, /\.map-preview-actions\s*\{[^}]*flex-wrap:\s*nowrap/s);

  // 5) 해외 주소/장소명 글로벌 지오코딩 쿼리 (countrycodes=kr 제한 없이 글로벌 검색)
  const enQueries = buildGeocodeQueries({ name: 'Eiffel Tower', memo: 'Address: Champ de Mars, Paris' });
  assert.ok(enQueries.length >= 1);
  assert.equal(enQueries[0].countryBias, '');

  const koOverseasQueries = buildGeocodeQueries({ name: '도쿄타워', memo: '' });
  assert.ok(koOverseasQueries.some((q) => q.countryBias === 'kr'));
  assert.ok(koOverseasQueries.some((q) => q.countryBias === ''), '한글 해외 명소는 글로벌 폴백 쿼리를 포함해야 함');

  const fetchedUrls = [];
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const resolvedTokyo = await geocodePlace(
    { name: 'Tokyo Tower', memo: 'Address: 4-2-8 Shibakoen, Minato City, Tokyo' },
    {
      storage,
      delayMs: 0,
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        return { ok: true, json: async () => [{ lat: '35.6585805', lon: '139.7454329' }] };
      }
    }
  );
  assert.ok(resolvedTokyo);
  assert.equal(resolvedTokyo.lat, 35.6585805);
  assert.equal(resolvedTokyo.lng, 139.7454329);
  assert.ok(!fetchedUrls[0].includes('countrycodes=kr'), '해외 주소 검색에는 countrycodes=kr을 강제하지 않아야 함');

  // 6) 지도 미리보기 카드에도 구글맵 버튼 포함 확인
  const previewHtml = renderMapPreviewCard(
    { id: 'r_tokyo', slot: 'place_tour', name: 'Tokyo Tower', mapUrl: '', memo: '', votes: [] },
    { lat: 35.6585805, lng: 139.7454329, approx: false },
    '아빠'
  );
  assert.match(previewHtml, /구글맵/);
  assert.match(previewHtml, /google\.com\/maps\/search/);
});

test('여행별 데이터 분리(tripId & 공유 링크 & 캐시 격리): 기본 경주 여행과 신규 해외 여행 완벽 분리', async () => {
  assert.equal(normalizeTripId('osaka_2026!@#'), 'osaka_2026');
  assert.equal(normalizeTripId(''), '');

  const page = 'https://devsunni.github.io/family-trip-planner/';
  // 기본 시트 + 빈 tripId -> 짧은 기본 주소 (기존 경주 여행 하위 호환)
  assert.equal(buildShareLink(page, DEFAULT_API_URL, DEFAULT_API_URL, ''), page);
  // 기본 시트 + tripId -> #trip=...
  const tripOnlyLink = buildShareLink(page, DEFAULT_API_URL, DEFAULT_API_URL, 'osaka2026');
  assert.equal(tripOnlyLink, `${page}#trip=osaka2026`);
  assert.deepEqual(parseShareHashParams('#trip=osaka2026'), { apiUrl: null, tripId: 'osaka2026' });

  // 커스텀 시트 + tripId -> #api=...&trip=...
  const customApi = 'https://script.google.com/macros/s/AKfycb_osaka/exec';
  const bothLink = buildShareLink(page, customApi, DEFAULT_API_URL, 'osaka2026');
  assert.equal(bothLink, `${page}#api=${encodeURIComponent(customApi)}&trip=osaka2026`);
  assert.deepEqual(parseShareHashParams(bothLink.slice(bothLink.indexOf('#'))), {
    apiUrl: customApi,
    tripId: 'osaka2026'
  });

  // 여행별 캐시 키 격리 확인
  const keyA = getTripCacheKey(GEOCODE_CACHE_KEY, DEFAULT_API_URL, '');
  const keyB = getTripCacheKey(GEOCODE_CACHE_KEY, DEFAULT_API_URL, 'osaka2026');
  const keyC = getTripCacheKey(GEOCODE_CACHE_KEY, customApi, '');
  assert.notEqual(keyA, keyB);
  assert.notEqual(keyA, keyC);

  // TripStore: 새 분리 여행 추가 및 전환 시 Firebase /trips/<tripId>.json 경로 분리 및 목록 관리 확인
  const seenRequests = [];
  const store = new TripStore({
    defaultApiUrl: DEFAULT_API_URL,
    eventSourceImpl: null,
    fetchImpl: async (url) => {
      if (url.includes('identitytoolkit.googleapis.com')) {
        return {
          ok: true,
          text: async () => JSON.stringify({
            idToken: 'mock_anon_tok',
            refreshToken: 'mock_ref_tok',
            expiresIn: '3600',
            localId: 'mock_uid_1'
          })
        };
      }
      seenRequests.push(url);
      const isOsaka = url.includes('/trips/osaka2026');
      return {
        ok: true,
        text: async () => JSON.stringify({
          meta: { title: isOsaka ? '오사카 가족여행' : '준소시지 2박 3일 여행', startDate: '', days: 3, notice: '', pin: '' },
          schedule: {},
          restaurants: {},
          checklist: {}
        })
      };
    }
  });

  const addRes = await store.addAndSwitchTripWorkspace({
    label: '오사카 가족여행',
    apiUrl: DEFAULT_API_URL,
    tripId: 'osaka2026'
  });
  assert.equal(addRes.ok, true);
  assert.equal(store.state.tripId, 'osaka2026');
  assert.equal(store.state.isDefaultSheet, false);
  assert.ok(seenRequests.some((u) => u.includes('/trips/osaka2026.json?auth=mock_anon_tok')));
  assert.equal(store.state.savedTrips.length, 2);

  // 기본 경주 여행으로 복귀 시 /trips/default.json 경로 확인
  const backRes = await store.restoreDefaultSheet();
  assert.equal(backRes.ok, true);
  assert.equal(store.state.tripId, '');
  assert.equal(store.state.isDefaultSheet, true);
  assert.ok(seenRequests.some((u) => u.includes('/trips/default.json?auth=mock_anon_tok')));

  store.stopPolling();
});

test('Firebase URL 판별(isFirebaseUrl) 및 백엔드 URL 검증 + 구 기본 Apps Script 자동 마이그레이션', () => {
  assert.equal(isFirebaseUrl('https://jtravel-66d59-default-rtdb.asia-southeast1.firebasedatabase.app'), true);
  assert.equal(isFirebaseUrl('https://my-app.firebaseio.com/'), true);
  assert.equal(isFirebaseUrl('https://script.google.com/macros/s/AKfycb123/exec'), false);
  assert.equal(isFirebaseUrl('not-a-url'), false);

  assert.equal(isValidBackendUrl(DEFAULT_API_URL), true);
  assert.equal(isValidBackendUrl(LEGACY_DEFAULT_APPS_SCRIPT_URL), true);
  assert.equal(isValidBackendUrl('javascript:alert(1)'), false);

  // 기존 기본 Apps Script URL이 localStorage(API_URL 및 수동 저장된 savedTrips 포함)에 저장되어 있으면 기본 Firebase로 자동 전환 및 영속화
  assert.equal(isLegacyDefaultAppsScriptUrl(LEGACY_DEFAULT_APPS_SCRIPT_URL), true);
  assert.equal(isLegacyDefaultAppsScriptUrl(`${LEGACY_DEFAULT_APPS_SCRIPT_URL}?foo=1`), true);
  assert.equal(isLegacyDefaultAppsScriptUrl('https://script.google.com/macros/s/AKfycb_other/exec'), false);

  const mem = new Map([
    [STORAGE_KEYS.API_URL, `${LEGACY_DEFAULT_APPS_SCRIPT_URL}/`],
    [STORAGE_KEYS.SAVED_TRIPS, JSON.stringify([
      { id: 'trip_manual_123', label: '경주 여행', apiUrl: LEGACY_DEFAULT_APPS_SCRIPT_URL, tripId: '', isDefault: false },
      { id: 'trip_legacy_osaka', label: '오사카 분리', apiUrl: LEGACY_DEFAULT_APPS_SCRIPT_URL, tripId: 'osaka', isDefault: false },
      { id: 'trip_custom_sheet', label: '별도 개인 시트', apiUrl: 'https://script.google.com/macros/s/AKfycb_custom_keep/exec', tripId: '', isDefault: false }
    ])]
  ]);
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  };
  const migratedStore = new TripStore({ storage });
  assert.equal(migratedStore.state.apiUrl, DEFAULT_API_URL);
  assert.equal(migratedStore.state.backendType, 'firebase');
  assert.equal(migratedStore.isFirebaseBackend(), true);
  assert.equal(storage.getItem(STORAGE_KEYS.API_URL), null, '구 기본 API_URL 키는 정리되어야 함');

  // savedTrips 내 수동 저장 구 URL 항목이 모두 Firebase로 업그레이드·중복 제거되고 즉시 localStorage에 영속화되어야 함
  const persistedTrips = JSON.parse(storage.getItem(STORAGE_KEYS.SAVED_TRIPS));
  assert.equal(persistedTrips.length, 3);
  assert.equal(persistedTrips.filter((t) => t.apiUrl === DEFAULT_API_URL && !t.tripId).length, 1);
  assert.equal(persistedTrips.some((t) => t.apiUrl === DEFAULT_API_URL && t.tripId === 'osaka'), true);
  assert.equal(persistedTrips.some((t) => t.apiUrl === 'https://script.google.com/macros/s/AKfycb_custom_keep/exec'), true);
  assert.equal(persistedTrips.some((t) => isLegacyDefaultAppsScriptUrl(t.apiUrl)), false, '구 기본 Apps Script URL이 savedTrips에 남아 있으면 안 됨');

  // 구 기본 공유 링크(#api=<LEGACY_URL>) 진입 시에도 Firebase로 자동 업그레이드
  const hashMem = new Map();
  const hashStorage = {
    getItem: (k) => (hashMem.has(k) ? hashMem.get(k) : null),
    setItem: (k, v) => hashMem.set(k, String(v)),
    removeItem: (k) => hashMem.delete(k)
  };
  const hashStore = new TripStore({ storage: hashStorage });
  hashStore.applyShareHash(`#api=${encodeURIComponent(LEGACY_DEFAULT_APPS_SCRIPT_URL)}`);
  assert.equal(hashStore.state.apiUrl, DEFAULT_API_URL);
  assert.equal(hashStore.state.backendType, 'firebase');
  assert.equal(hashStore.isFirebaseBackend(), true);
  assert.equal(hashStorage.getItem(STORAGE_KEYS.API_URL), null);
  hashStore.stopPolling();
  migratedStore.stopPolling();

  // 사용자가 직접 입력한 커스텀 Apps Script URL은 AppsScriptClient로 그대로 유지
  const customAppsScript = 'https://script.google.com/macros/s/AKfycb_custom_user_sheet/exec';
  const memCustom = new Map([[STORAGE_KEYS.API_URL, customAppsScript]]);
  const storageCustom = {
    getItem: (k) => (memCustom.has(k) ? memCustom.get(k) : null),
    setItem: (k, v) => memCustom.set(k, String(v)),
    removeItem: (k) => memCustom.delete(k)
  };
  const customStore = new TripStore({ storage: storageCustom });
  assert.equal(customStore.state.apiUrl, customAppsScript);
  assert.equal(customStore.state.backendType, 'apps_script');
  assert.equal(customStore.isFirebaseBackend(), false);
  customStore.stopPolling();
});

test('Firebase SSE put/patch 병합(applyFirebaseSseEvent): 루트·일정·4명 동시 투표·접속자 45초 만료·PIN 검사', () => {
  const now = 1_700_000_100_000;
  // 1) Root put
  let mirror = applyFirebaseSseEvent({}, 'put', {
    path: '/',
    data: {
      meta: { title: '준소시지 2박 3일 여행', startDate: '2026-12-25', days: 3, notice: '', pin: '' },
      schedule: {
        sch_1: { id: 'sch_1', day: 1, time: '06:00', category: 'move', status: 'confirmed', title: '출발', place: '소노캄 경주', version: 1 }
      },
      restaurants: {
        rest_1: { id: 'rest_1', slot: 'place_food', name: '보문갈비', menu: '갈비', votes: {}, version: 1 }
      },
      presence: {
        tab_active: { name: '아빠', lastSeen: now - 10_000 },
        tab_stale: { name: '옛접속자', lastSeen: now - PRESENCE_TTL_MS - 5_000 }
      }
    }
  });

  // 2) Nested /schedule/<id> add, update, delete
  mirror = applyFirebaseSseEvent(mirror, 'put', {
    path: '/schedule/sch_2',
    data: { id: 'sch_2', day: 2, time: '10:00', category: 'tour', status: 'confirmed', title: '불국사', place: '불국사', version: 1 }
  });
  mirror = applyFirebaseSseEvent(mirror, 'patch', {
    path: '/schedule/sch_2',
    data: { title: '불국사 산책', version: 2 }
  });
  mirror = applyFirebaseSseEvent(mirror, 'put', { path: '/schedule/sch_1', data: null });

  // 3) Nested /restaurants/<id>/votes/<encodedUser> 4명 동시 투표 추가 및 1명 취소
  const voters = ['아빠', '엄마', '큰딸.민지', '작은아들'];
  for (const v of voters) {
    const k = encodeFirebaseVoteKey(v);
    assert.ok(!k.includes('.'), 'Firebase 투표 키에는 점(.)이 포함되면 안 됨');
    mirror = applyFirebaseSseEvent(mirror, 'put', {
      path: `/restaurants/rest_1/votes/${k}`,
      data: v
    });
  }
  // 엄마 투표 취소
  mirror = applyFirebaseSseEvent(mirror, 'put', {
    path: `/restaurants/rest_1/votes/${encodeFirebaseVoteKey('엄마')}`,
    data: null
  });

  // 4) Nested /presence/<clientId> 신규 접속자 추가
  mirror = applyFirebaseSseEvent(mirror, 'put', {
    path: '/presence/tab_mom',
    data: { name: '엄마', lastSeen: now - 2_000 }
  });

  const normalized = normalizeFirebaseTripSnapshot(mirror, { now });
  assert.equal(normalized.ok, true);
  assert.equal(normalized.data.meta.title, '준소시지 2박 3일 여행');
  assert.equal(normalized.data.schedule.length, 1);
  assert.equal(normalized.data.schedule[0].id, 'sch_2');
  assert.equal(normalized.data.schedule[0].title, '불국사 산책');
  assert.equal(normalized.data.schedule[0].version, 2);
  assert.deepEqual(normalized.data.restaurants[0].votes, ['아빠', '큰딸.민지', '작은아들']);
  assert.deepEqual(normalized.activeUsers, ['아빠', '엄마'], '45초 지난 접속자는 자동 제외되어야 함');

  // 5) PIN 보호 검증
  const pinMirror = applyFirebaseSseEvent(mirror, 'patch', {
    path: '/meta',
    data: { pin: '4321' }
  });
  const denied = normalizeFirebaseTripSnapshot(pinMirror, { now, pin: '' });
  assert.equal(denied.ok, false);
  assert.equal(denied.error, 'PIN_REQUIRED');
  assert.equal(denied.pinProtected, true);
  const allowed = normalizeFirebaseTripSnapshot(pinMirror, { now, pin: '4321' });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.pinProtected, true);
});

test('FirebaseRealtimeClient: 항목별 원자적 쓰기, 4명 동시 toggleVote 무충돌, expectedVersion 충돌 감지, tripId 격리', async () => {
  // 가상 Firebase RTDB 인메모리 서버 (REST PUT/PATCH/DELETE/GET 정확 모사)
  const db = {
    trips: {
      default: {
        meta: { title: '준소시지 2박 3일 여행', startDate: '2026-12-25', days: 3, notice: '', pin: '9999' },
        schedule: {
          sch_1: { id: 'sch_1', day: 1, time: '09:00', category: 'tour', status: 'confirmed', title: '원래 일정', place: '첨성대', version: 2 }
        },
        restaurants: {
          rest_1: { id: 'rest_1', slot: 'place_food', name: '보문갈비', menu: '갈비', price: '', tags: [], mapUrl: '', memo: '', votes: {}, version: 1 }
        }
      },
      osaka: {
        meta: { title: '오사카 여행', startDate: '2027-01-10', days: 4, notice: '', pin: '' }
      }
    }
  };

  const getNode = (segs) => {
    let cur = db;
    for (const s of segs) {
      if (!cur || typeof cur !== 'object') return null;
      cur = cur[s];
    }
    return cur === undefined ? null : JSON.parse(JSON.stringify(cur));
  };

  const setNode = (segs, val) => {
    let cur = db;
    for (let i = 0; i < segs.length - 1; i += 1) {
      if (!cur[segs[i]] || typeof cur[segs[i]] !== 'object') cur[segs[i]] = {};
      cur = cur[segs[i]];
    }
    const leaf = segs[segs.length - 1];
    if (val === null) delete cur[leaf];
    else cur[leaf] = JSON.parse(JSON.stringify(val));
  };

  const patchNode = (segs, patchObj) => {
    let cur = db;
    for (const s of segs) {
      if (!cur[s] || typeof cur[s] !== 'object') cur[s] = {};
      cur = cur[s];
    }
    for (const [k, v] of Object.entries(patchObj)) {
      if (v === null) delete cur[k];
      else cur[k] = JSON.parse(JSON.stringify(v));
    }
  };

  const requests = [];
  const mockFirebaseFetch = async (url, options = {}) => {
    const method = (options.method || 'GET').toUpperCase();
    const u = new URL(url);
    const rawPath = u.pathname.replace(/\.json$/, '');
    const segs = rawPath.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
    const body = options.body ? JSON.parse(options.body) : undefined;
    requests.push({ method, segs, body });

    if (method === 'GET') {
      return { ok: true, text: async () => JSON.stringify(getNode(segs)) };
    }
    if (method === 'PUT') {
      setNode(segs, body);
      return { ok: true, text: async () => JSON.stringify(body) };
    }
    if (method === 'PATCH') {
      patchNode(segs, body);
      return { ok: true, text: async () => JSON.stringify(body) };
    }
    if (method === 'DELETE') {
      setNode(segs, null);
      return { ok: true, text: async () => 'null' };
    }
    return { ok: false, status: 405, text: async () => '' };
  };

  const clientDefault = new FirebaseRealtimeClient({
    apiUrl: DEFAULT_API_URL,
    tripId: '',
    fetchImpl: mockFirebaseFetch
  });
  const clientOsaka = new FirebaseRealtimeClient({
    apiUrl: DEFAULT_API_URL,
    tripId: 'osaka',
    fetchImpl: mockFirebaseFetch
  });

  // 1) tripId 격리: /trips/default vs /trips/osaka
  assert.equal(clientDefault.getTripPath(), `${DEFAULT_API_URL}/trips/default`);
  assert.equal(clientOsaka.getTripPath(), `${DEFAULT_API_URL}/trips/osaka`);
  const osakaAll = await clientOsaka.getAll();
  assert.equal(osakaAll.ok, true);
  assert.equal(osakaAll.data.meta.title, '오사카 여행');

  // 2) saveMeta는 pinChanged !== true일 때 서버의 pin을 보존해야 함
  await clientDefault.saveMeta({ meta: { title: '수정된 경주 여행', days: 4, notice: '공지' }, pinChanged: false, user: '아빠' });
  assert.equal(db.trips.default.meta.pin, '9999', 'pinChanged=false일 때 기존 PIN이 유지되어야 함');
  assert.equal(db.trips.default.meta.title, '수정된 경주 여행');
  assert.equal(db.trips.default.meta.days, 4);

  // 3) expectedVersion 충돌 감지
  const conflictRes = await clientDefault.upsertSchedule({
    item: { id: 'sch_1', day: 1, time: '10:00', title: '충돌 수정', place: '첨성대' },
    expectedVersion: 1, // 서버는 version 2!
    user: '엄마'
  });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.conflict, true);
  assert.equal(conflictRes.entity, 'schedule');
  assert.equal(conflictRes.latestItem.version, 2);

  // 정상 version으로 업데이트 시 version 3 + 해당 항목만 PUT
  const okUpdate = await clientDefault.upsertSchedule({
    item: { id: 'sch_1', day: 1, time: '10:30', title: '정상 수정', place: '첨성대' },
    expectedVersion: 2,
    user: '엄마'
  });
  assert.equal(okUpdate.ok, true);
  assert.equal(okUpdate.item.version, 3);
  assert.equal(db.trips.default.schedule.sch_1.title, '정상 수정');

  // 4) 4명이 동시에 같은 식당에 투표 -> 각자 고유 키로 원자적 PUT, 4표 전부 보존!
  await Promise.all([
    clientDefault.toggleVote({ id: 'rest_1', user: '아빠' }),
    clientDefault.toggleVote({ id: 'rest_1', user: '엄마' }),
    clientDefault.toggleVote({ id: 'rest_1', user: '큰딸.1' }),
    clientDefault.toggleVote({ id: 'rest_1', user: '막내' })
  ]);
  const afterVotes = await clientDefault.getAll({ pin: '9999' });
  assert.equal(afterVotes.ok, true);
  assert.equal(afterVotes.data.restaurants[0].votes.length, 4);
  assert.deepEqual(new Set(afterVotes.data.restaurants[0].votes), new Set(['아빠', '엄마', '큰딸.1', '막내']));

  // 5) 식당 상세 수정(PATCH) 시 기존 4표가 절대 덮어씌워지지 않고 보존되어야 함
  const editRest = await clientDefault.upsertRestaurant({
    item: { id: 'rest_1', name: '보문갈비 본점', menu: '한우갈비', slot: 'place_food' },
    expectedVersion: 1,
    user: '아빠'
  });
  assert.equal(editRest.ok, true);
  assert.equal(editRest.item.name, '보문갈비 본점');
  assert.equal(editRest.item.votes.length, 4, '식당 수정 시 기존 가족 투표가 100% 보존되어야 함');

  // 6) 한 명이 투표 취소 -> 나머지 3표 유지
  const cancelRes = await clientDefault.toggleVote({ id: 'rest_1', user: '엄마' });
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.voted, false);
  const afterCancel = await clientDefault.getAll({ pin: '9999' });
  assert.deepEqual(new Set(afterCancel.data.restaurants[0].votes), new Set(['아빠', '큰딸.1', '막내']));
});

test('TripStore + Firebase SSE(EventSource): 0.2초 실시간 푸시 반영, pendingWrites 역전 차단, 설정 UI 문구 검증', async () => {
  const createdSources = [];
  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      this.closed = false;
      createdSources.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, payload) {
      const list = this.listeners.get(type) || [];
      for (const fn of list) fn({ data: JSON.stringify(payload) });
    }
    close() {
      this.closed = true;
    }
  }

  let resolveWrite;
  let getCount = 0;
  let refreshCalls = 0;
  const mockFetch = async (url, opts = {}) => {
    if (url.includes('identitytoolkit.googleapis.com')) {
      return {
        ok: true,
        text: async () => JSON.stringify({
          idToken: 'sse_tok_1',
          refreshToken: 'sse_ref_1',
          expiresIn: '3600',
          localId: 'sse_uid_1'
        })
      };
    }
    if (url.includes('securetoken.googleapis.com')) {
      refreshCalls += 1;
      return {
        ok: true,
        text: async () => JSON.stringify({
          id_token: `sse_tok_${1 + refreshCalls}`,
          refresh_token: 'sse_ref_1',
          expires_in: '3600',
          user_id: 'sse_uid_1'
        })
      };
    }
    const method = (opts.method || 'GET').toUpperCase();
    const u = new URL(url);
    if (method === 'GET' && u.pathname.endsWith('/trips/default.json')) {
      getCount += 1;
      return {
        ok: true,
        text: async () => JSON.stringify({
          meta: { title: '경주 가족여행', startDate: '2026-12-25', days: 3, notice: '', pin: '' },
          schedule: {
            sch_1: { id: 'sch_1', day: 1, time: '09:00', title: '초기 일정', place: '불국사', version: 1 }
          },
          restaurants: {}
        })
      };
    }
    if (url.includes('/presence/')) {
      return { ok: true, text: async () => '{}' };
    }
    if (method === 'PUT' && url.includes('/schedule/')) {
      return new Promise((resolve) => {
        resolveWrite = () => resolve({ ok: true, text: async () => opts.body || '{}' });
      });
    }
    return { ok: true, text: async () => 'null' };
  };

  const store = new TripStore({
    defaultApiUrl: DEFAULT_API_URL,
    fetchImpl: mockFetch,
    eventSourceImpl: MockEventSource
  });

  await store.init('');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(createdSources.length, 1);
  assert.equal(createdSources[0].url, `${DEFAULT_API_URL}/trips/default.json?auth=sse_tok_1`);
  assert.equal(getCount, 1);
  assert.ok(DEFAULT_FIREBASE_API_KEY.startsWith('AIza'));

  const es = createdSources[0];
  es.onopen?.();
  assert.equal(store.state.realtimeStatus, 'connected');
  assert.equal(store.pollTimer, null, 'Firebase SSE 연결 시 5초 Apps Script 폴링 타이머를 돌리지 않아야 함');
  assert.equal(store.fallbackPollTimer, null, 'SSE 연결 중에는 폴백 폴링도 꺼져 있어야 함');

  // 1) 다른 가족이 원격에서 일정을 추가하면 SSE put으로 즉시 반영
  es.emit('put', {
    path: '/',
    data: {
      meta: { title: '경주 가족여행', startDate: '2026-12-25', days: 3, notice: '', pin: '' },
      schedule: {
        sch_1: { id: 'sch_1', day: 1, time: '09:00', title: '초기 일정', place: '불국사', version: 1 }
      }
    }
  });
  es.emit('put', {
    path: '/schedule/sch_remote',
    data: { id: 'sch_remote', day: 2, time: '14:00', title: '엄마가 추가한 카페', place: '아덴', version: 1 }
  });
  assert.equal(store.state.data.schedule.length, 2);
  assert.ok(store.state.data.schedule.some((s) => s.title === '엄마가 추가한 카페'));

  // 2) 로컬 낙관적 쓰기 진행 중(pendingWrites > 0)에는 SSE 스냅샷이 로컬 변경을 덮어쓰지 않아야 함
  const writePromise = store.upsertSchedule({ id: 'sch_local', day: 1, time: '11:00', title: '내가 방금 추가한 일정' });
  assert.equal(store.pendingWrites, 1);
  assert.ok(store.state.data.schedule.some((s) => s.id === 'sch_local'));

  // 쓰기 완료 전에 구 스냅샷 기반 SSE가 도착해도 sch_local이 사라지면 안 됨
  es.emit('put', {
    path: '/meta/notice',
    data: '다른 가족 공지'
  });
  assert.ok(store.state.data.schedule.some((s) => s.id === 'sch_local'), 'pendingWrites > 0 동안 SSE가 로컬 낙관적 추가를 되돌리면 안 됨');

  await new Promise((r) => setTimeout(r, 10));
  resolveWrite();
  await writePromise;
  assert.equal(store.pendingWrites, 0);

  // 3) SSE auth_revoked 이벤트 수신 시 익명 토큰 즉시 갱신 후 재연결
  es.emit('auth_revoked', {});
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(refreshCalls, 1, 'SSE auth_revoked 시 즉시 토큰 갱신 호출');
  assert.equal(createdSources.length, 2);
  assert.equal(createdSources[1].url, `${DEFAULT_API_URL}/trips/default.json?auth=sse_tok_2`);

  // 4) UI 검증: 헤더에 'Firebase 실시간', 관리자 모드에서 설정 탭 'Firebase 실시간 연결됨' + 접이식 '구글 시트로 직접 연동하기 (선택)'
  assert.equal(store.unlockAdmin(DEFAULT_ADMIN_PIN).ok, true);
  store.setUI({ activeTab: 'setup' });
  const setupHtml = renderApp(store.state);
  assert.match(setupHtml, /Firebase 실시간/);
  assert.match(setupHtml, /Firebase 실시간 연결됨/);
  assert.match(setupHtml, /구글 시트로 직접 연동하기 \(선택\)/);
  assert.match(setupHtml, /<details class="setup-accordion"/);

  store.stopPolling();
  assert.equal(createdSources[1].closed, true, 'stopPolling 호출 시 SSE EventSource가 깔끔하게 종료되어야 함');
});

test('관리자 전용 설정 보호: 비관리자 4슬롯 모바일/3탭 데스크톱 + setup 라우팅 차단 + 관리자 진입/종료', () => {
  const localMap = new Map();
  const sessionMap = new Map();
  const makeStorage = (m) => ({
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k)
  });
  const localSt = makeStorage(localMap);
  const sessionSt = makeStorage(sessionMap);

  const store = new TripStore({ storage: localSt, sessionStorage: sessionSt, defaultApiUrl: '' });
  assert.equal(store.state.isAdmin, false, '기본 상태는 비관리자(isAdmin=false)여야 함');

  // 1) 비관리자 UI: 모바일 4슬롯(일정·장소·[+]·메모), 데스크톱 3탭(일정·장소·메모), setup 탭 0개
  const familyHtml = renderApp(store.state);
  assert.ok(!familyHtml.includes('data-tab="setup"'), '비관리자 화면에 setup 탭 버튼이 없어야 함');
  assert.ok(!familyHtml.includes('여행 분리 · 관리'), '비관리자 화면에 설정 내용이 렌더링되면 안 됨');
  assert.ok(!familyHtml.includes('class="mobile-nav is-admin"'), '비관리자 모바일 바는 4슬롯(is-admin 미부여)이어야 함');

  const desktopTabMatches = familyHtml.match(/class="desktop-tab-btn/g) || [];
  const mobileTabMatches = familyHtml.match(/class="mobile-nav-btn/g) || [];
  assert.equal(desktopTabMatches.length, 3, '비관리자 데스크톱 탭은 정확히 3개(일정·장소·메모)여야 함');
  assert.equal(mobileTabMatches.length, 3, '비관리자 모바일 하단 바는 탭 3개 + 중앙 + 버튼 = 4슬롯이어야 함');
  assert.match(familyHtml, /data-action="admin-title-tap"/, '제목 텍스트 영역에 5탭 관리자 진입 훅이 있어야 함');
  assert.match(familyHtml, /data-action="open-meta-modal"/, '연필 편집 버튼은 가족 누구나 계속 접근 가능해야 함');

  // 2) 비관리자가 setup 탭 전환 시도 -> schedule로 안전 리다이렉트 + 강제 상태 주입 시에도 설정 렌더링 차단
  store.setUI({ activeTab: 'setup' });
  assert.equal(store.state.ui.activeTab, 'schedule', '비관리자의 setup 전환은 schedule로 리다이렉트되어야 함');
  const forcedStateHtml = renderApp({ ...store.state, isAdmin: false, ui: { ...store.state.ui, activeTab: 'setup' } });
  assert.ok(!forcedStateHtml.includes('여행 분리 · 관리'), 'isAdmin=false이면 activeTab=setup이어도 설정 내용을 렌더링하면 안 됨');

  // 3) 관리자 해제(sessionStorage 모드: remember=false)
  const failRes = store.unlockAdmin('0000', { remember: false });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.message, '관리자 암호가 올바르지 않아요.');
  assert.equal(store.state.isAdmin, false);

  const sessionUnlock = store.unlockAdmin(DEFAULT_ADMIN_PIN, { remember: false });
  assert.equal(sessionUnlock.ok, true);
  assert.equal(store.state.isAdmin, true);
  assert.equal(localSt.getItem(STORAGE_KEYS.ADMIN_MODE), null);
  assert.equal(sessionSt.getItem(STORAGE_KEYS.ADMIN_MODE), '1');

  // 관리자 모드 UI: 모바일 5슬롯(is-admin) + 데스크톱 4탭 + 설정 탭 상단 관리자 배너 카드
  store.setUI({ activeTab: 'setup' });
  assert.equal(store.state.ui.activeTab, 'setup');
  const adminHtml = renderApp(store.state);
  assert.match(adminHtml, /class="mobile-nav is-admin"/);
  assert.equal((adminHtml.match(/class="desktop-tab-btn/g) || []).length, 4);
  assert.equal((adminHtml.match(/class="mobile-nav-btn/g) || []).length, 4);
  assert.match(adminHtml, /data-testid="admin-mode-banner"/);
  assert.match(adminHtml, /관리자 모드 활성/);
  assert.match(adminHtml, /여행 제목 5번 연속 탭 또는 #admin/);
  assert.match(adminHtml, /data-form="update-admin-pin"/);
  assert.match(adminHtml, /data-action="exit-admin-mode"/);

  // 4) 기기 유지(localStorage jtravel_admin_v1) 검증
  const persistUnlock = store.unlockAdmin(DEFAULT_ADMIN_PIN, { remember: true });
  assert.equal(persistUnlock.ok, true);
  assert.equal(localSt.getItem(STORAGE_KEYS.ADMIN_MODE), '1');
  assert.equal(STORAGE_KEYS.ADMIN_MODE, 'jtravel_admin_v1');

  const reloadedStore = new TripStore({ storage: localSt, sessionStorage: makeStorage(new Map()), defaultApiUrl: '' });
  assert.equal(reloadedStore.state.isAdmin, true, 'localStorage jtravel_admin_v1=1이면 새 세션에서도 관리자 유지');
  reloadedStore.stopPolling();

  // 5) 관리자 모드 종료: localStorage & sessionStorage 모두 정리, 설정 탭 즉시 숨김, schedule 복귀
  store.exitAdmin();
  assert.equal(store.state.isAdmin, false);
  assert.equal(store.state.ui.activeTab, 'schedule');
  assert.equal(localSt.getItem(STORAGE_KEYS.ADMIN_MODE), null);
  assert.equal(sessionSt.getItem(STORAGE_KEYS.ADMIN_MODE), null);
  const afterExitHtml = renderApp(store.state);
  assert.ok(!afterExitHtml.includes('data-tab="setup"'));

  // 6) 관리자 암호 입력 모달 마크업 & 뒤로가기 모달만 닫기 검증
  const modalHtml = renderAdminUnlockModal('관리자 암호가 올바르지 않아요.', { remember: true });
  assert.match(modalHtml, /data-testid="admin-unlock-modal"/);
  assert.match(modalHtml, /type="password"/);
  assert.match(modalHtml, /inputmode="numeric"/);
  assert.match(modalHtml, /이 기기에서 관리자 유지/);
  assert.match(modalHtml, /관리자 암호가 올바르지 않아요\./);
  assert.equal(
    resolveBackNavigation({ modalOpen: true, pinRequired: false, activeTab: 'schedule' }),
    'close-modal'
  );

  store.stopPolling();
});

test('관리자 암호 검증(기본값 4741, 커스텀 meta.adminPin) & Firebase PATCH 무손상 검증', async () => {
  assert.equal(DEFAULT_ADMIN_PIN, '4741');
  assert.equal(getEffectiveAdminPin(null), '4741');
  assert.equal(getEffectiveAdminPin({ adminPin: '' }), '4741');
  assert.equal(verifyAdminPin('4741', {}), true);
  assert.equal(verifyAdminPin('1225', {}), false);
  assert.equal(verifyAdminPin('', {}), false);

  // 커스텀 meta.adminPin 적용 시 기본 PIN 거부 & 커스텀 PIN 승인
  assert.equal(getEffectiveAdminPin({ adminPin: '9080' }), '9080');
  assert.equal(verifyAdminPin('9080', { adminPin: '9080' }), true);
  assert.equal(verifyAdminPin('4741', { adminPin: '9080' }), false);

  // Firebase updateAdminPin은 /meta PATCH로 adminPin만 갱신하고 schedule/restaurants/pin을 건드리지 않아야 함
  const patches = [];
  const db = {
    meta: { title: '경주 여행', startDate: '2026-12-25', days: 3, notice: '공지', pin: '7777' },
    schedule: { sch_1: { id: 'sch_1', day: 1, time: '10:00', title: '불국사', version: 1 } },
    restaurants: { rest_1: { id: 'rest_1', slot: 'place_food', name: '보문갈비', votes: { '%EC%95%84%EB%B9%A0': '아빠' }, version: 1 } }
  };

  const store = new TripStore({
    defaultApiUrl: DEFAULT_API_URL,
    eventSourceImpl: null,
    fetchImpl: async (url, opts = {}) => {
      if (url.includes('identitytoolkit.googleapis.com')) {
        return {
          ok: true,
          text: async () => JSON.stringify({
            idToken: 'pin_tok_1',
            refreshToken: 'pin_ref_1',
            expiresIn: '3600',
            localId: 'pin_uid_1'
          })
        };
      }
      const method = (opts.method || 'GET').toUpperCase();
      const u = new URL(url);
      if (method === 'GET') {
        return { ok: true, text: async () => JSON.stringify(db) };
      }
      if (method === 'PATCH' && u.pathname.endsWith('/meta.json')) {
        const body = JSON.parse(opts.body);
        patches.push(body);
        db.meta = { ...db.meta, ...body };
        return { ok: true, text: async () => JSON.stringify(body) };
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    }
  });

  store.setPin('7777');
  await store.syncNow({ forceFull: true });
  assert.equal(store.unlockAdmin('4741').ok, true);

  const changeRes = await store.updateAdminPin('2027');
  assert.equal(changeRes.ok, true);
  assert.equal(patches.length, 1);
  assert.equal(patches[0].adminPin, '2027');
  assert.equal(patches[0].title, undefined, '관리자 암호 변경 PATCH가 title을 덮어쓰지 않아야 함');
  assert.equal(patches[0].pin, undefined, '관리자 암호 변경 PATCH가 가족 PIN을 덮어쓰지 않아야 함');
  assert.equal(db.meta.pin, '7777');
  assert.equal(Object.keys(db.schedule).length, 1);
  assert.equal(Object.keys(db.restaurants).length, 1);
  assert.equal(store.checkAdminPin('2027'), true);
  assert.equal(store.checkAdminPin('4741'), false);

  // 빈 문자열로 저장 시 기본값(4741)으로 복원
  await store.updateAdminPin('');
  assert.equal(store.checkAdminPin('4741'), true);
  assert.equal(store.checkAdminPin('2027'), false);

  store.stopPolling();
});

test('#admin URL 단축키 감지, admin 파라미터 제거, 공유 링크 유출 차단 및 5회 연속 탭 감지기', () => {
  // 1) #admin / admin=1 감지
  assert.equal(hasAdminUrlTrigger('#admin'), true);
  assert.equal(hasAdminUrlTrigger('#ADMIN'), true);
  assert.equal(hasAdminUrlTrigger('#admin=1'), true);
  assert.equal(hasAdminUrlTrigger('#trip=osaka&admin=1'), true);
  assert.equal(hasAdminUrlTrigger('#trip=osaka&admin'), true);
  assert.equal(hasAdminUrlTrigger('', '?admin=1'), true);
  assert.equal(hasAdminUrlTrigger('#admin=0'), false);
  assert.equal(hasAdminUrlTrigger('#trip=osaka'), false);
  assert.equal(hasAdminUrlTrigger(''), false);

  // 2) stripAdminFromUrl: admin만 제거하고 trip/api는 보존
  assert.equal(
    stripAdminFromUrl('https://devsunni.github.io/family-trip-planner/#admin'),
    'https://devsunni.github.io/family-trip-planner/'
  );
  assert.equal(
    stripAdminFromUrl('https://devsunni.github.io/family-trip-planner/#trip=osaka2026&admin=1'),
    'https://devsunni.github.io/family-trip-planner/#trip=osaka2026'
  );
  assert.equal(
    stripAdminFromUrl('https://devsunni.github.io/family-trip-planner/?admin=1#trip=osaka2026'),
    'https://devsunni.github.io/family-trip-planner/#trip=osaka2026'
  );

  // 3) buildShareLink는 현재 페이지가 #admin 또는 ?admin=1이어도 가족 공유 링크에 절대 admin을 포함하지 않음
  const share1 = buildShareLink(
    'https://devsunni.github.io/family-trip-planner/?admin=1#admin',
    DEFAULT_API_URL,
    DEFAULT_API_URL,
    ''
  );
  assert.equal(share1, 'https://devsunni.github.io/family-trip-planner/');
  assert.ok(!share1.includes('admin'));

  const share2 = buildShareLink(
    'https://devsunni.github.io/family-trip-planner/#trip=osaka2026&admin=1',
    DEFAULT_API_URL,
    DEFAULT_API_URL,
    'osaka2026'
  );
  assert.equal(share2, 'https://devsunni.github.io/family-trip-planner/#trip=osaka2026');
  assert.ok(!share2.includes('admin'));

  // 4) 2.5초 이내 5회 연속 탭 감지기(createMultiTapDetector)
  const detector = createMultiTapDetector({ requiredTaps: 5, windowMs: 2500 });
  // 느린 탭(1초 간격)은 2.5초 창을 초과하므로 5번 눌러도 트리거되지 않음
  assert.equal(detector.tap(0), false);
  assert.equal(detector.tap(1000), false);
  assert.equal(detector.tap(2000), false);
  assert.equal(detector.tap(3000), false);
  assert.equal(detector.tap(4000), false);

  // 빠른 5회 연속 탭(300ms 간격, 총 1.2초 <= 2.5초) -> 정확히 5번째에 트리거!
  detector.reset();
  assert.equal(detector.tap(10000), false);
  assert.equal(detector.tap(10300), false);
  assert.equal(detector.tap(10600), false);
  assert.equal(detector.tap(10900), false);
  assert.equal(detector.tap(11200), true, '2.5초 이내 5번째 탭에서 관리자 모달이 트리거되어야 함');
  // 트리거 후 카운트 자동 리셋 -> 1회 추가 탭은 트리거 안 됨
  assert.equal(detector.tap(11400), false);
});
