import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  buildShareLink,
  parseShareHash,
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
  createInitialData,
  normalizeTime,
  normalizeDate,
  formatDayLabel,
  formatTripDateRange,
  buildNaverMapUrl,
  buildKakaoMapUrl,
  getPlaceCategoryGroup,
  getScheduledDaysForPlace,
  buildScheduleDraftFromPlace
} from '../src/constants.js';
import { AppsScriptClient } from '../src/api.js';
import { TripStore } from '../src/store.js';
import { renderApp, renderRestaurantModal } from '../src/ui.js';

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

test('초기 상태는 일정·식당·메모가 모두 비어 있고 기본 시트(DEFAULT_API_URL)에 자동 연결됨', async () => {
  assert.equal(STORAGE_KEYS.DEMO_DATA, 'ftp_demo_data_v2');
  assert.equal(
    DEFAULT_API_URL,
    'https://script.google.com/macros/s/AKfycbzGg_DWhj-eK_NORDbk58CLrlhjQoMq-9bDKQggdCJSmsnAx70g7WxNbupvbSCmfgdaoQ/exec'
  );

  const initial = createInitialData();
  assert.deepEqual(initial.schedule, []);
  assert.deepEqual(initial.restaurants, []);
  assert.deepEqual(initial.checklist, []);

  // 빈 localStorage + 해시 없음 -> 기본 공유 시트로 자동 remote 모드 시작
  const autoStore = new TripStore();
  assert.equal(autoStore.state.mode, 'remote');
  assert.equal(autoStore.state.apiUrl, DEFAULT_API_URL);
  assert.equal(autoStore.state.isDefaultSheet, true);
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
  assert.match(appHtml, /<span>설정<\/span>/);

  const modalHtml = renderRestaurantModal(null, 'all', { autoAdd: false });
  assert.ok(!modalHtml.includes('식당 추가'), '모달에 "식당 추가" 문구가 없어야 함');
  assert.ok(!modalHtml.includes('식당 투표'), '모달에 "식당 투표" 문구가 없어야 함');
  assert.match(modalHtml, /<h2 class="modal-title">장소 추가<\/h2>/);
  assert.match(modalHtml, /네이버·카카오지도에서 복사한 내용을 붙여넣으세요/);
  assert.match(modalHtml, /클립보드 붙여넣기/);
  assert.match(modalHtml, /붙여넣으면 바로 추가/);
  assert.match(modalHtml, /붙여넣은 장소 바로 추가/);
  assert.match(modalHtml, /<button type="submit" class="btn btn-primary">장소 추가<\/button>/);

  const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(!indexHtml.includes('식당 투표'), 'index.html에 "식당 투표" 문구가 없어야 함');
  assert.match(indexHtml, /styles\.css\?v=6/);
  assert.match(indexHtml, /src\/main\.js\?v=6/);
  assert.match(indexHtml, /theme-color" content="#F2F2F7"/);

  store.stopPolling();
});
