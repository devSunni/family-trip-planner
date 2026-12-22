import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildShareLink,
  parseShareHash,
  isValidAppsScriptUrl,
  escapeHtml,
  STORAGE_KEYS
} from '../src/share.js';
import {
  DEFAULT_API_URL,
  createInitialData,
  formatDayLabel,
  formatTripDateRange,
  buildNaverMapUrl,
  buildKakaoMapUrl
} from '../src/constants.js';
import { AppsScriptClient } from '../src/api.js';
import { TripStore } from '../src/store.js';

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
  // 2026-05-01은 금요일
  assert.equal(formatDayLabel('2026-05-01', 1), '1일차 (금) 5/1');
  assert.equal(formatDayLabel('2026-05-01', 2), '2일차 (토) 5/2');
  assert.equal(formatDayLabel('2026-05-01', 3), '3일차 (일) 5/3');
  assert.equal(formatTripDateRange('2026-05-01'), '2026.5.1(금) ~ 5.3(일) · 2박 3일');

  assert.equal(buildNaverMapUrl('초당순두부', ''), 'https://map.naver.com/p/search/%EC%B4%88%EB%8B%B9%EC%88%9C%EB%91%90%EB%B6%80');
  assert.equal(buildNaverMapUrl('초당순두부', 'https://naver.me/xyz'), 'https://naver.me/xyz');
  assert.equal(buildKakaoMapUrl('초당순두부', ''), 'https://map.kakao.com/?q=%EC%B4%88%EB%8B%B9%EC%88%9C%EB%91%90%EB%B6%80');
  assert.equal(escapeHtml('<script>"&\'</script>'), '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;');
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
