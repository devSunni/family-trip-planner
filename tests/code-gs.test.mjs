import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE_GS_PATH = path.resolve(__dirname, '..', 'apps-script', 'Code.gs');
const CODE_GS_SRC = fs.readFileSync(CODE_GS_PATH, 'utf8');

function createAppsScriptSandbox({ lockShouldTimeout = false, initialNowMs } = {}) {
  const sheets = new Map();
  const scriptProps = new Map();
  const scriptCache = new Map();
  let lockCount = 0;
  let releaseCount = 0;
  let currentlyLocked = false;
  let sheetReadCount = 0;
  let nowMs = initialNowMs ?? Date.now();

  class MockRange {
    constructor(sheet, r, c, nr, nc) {
      this.sheet = sheet;
      this.r = r;
      this.c = c;
      this.nr = nr;
      this.nc = nc;
    }
    getValues() {
      sheetReadCount += 1;
      const out = [];
      for (let i = 0; i < this.nr; i++) {
        const row = this.sheet.rows[this.r - 1 + i] || [];
        out.push(row.slice(this.c - 1, this.c - 1 + this.nc));
      }
      return out;
    }
    setValues(matrix) {
      for (let i = 0; i < matrix.length; i++) {
        const rowIdx = this.r - 1 + i;
        while (this.sheet.rows.length <= rowIdx) this.sheet.rows.push([]);
        for (let j = 0; j < matrix[i].length; j++) {
          this.sheet.rows[rowIdx][this.c - 1 + j] = matrix[i][j];
        }
      }
      return this;
    }
    setFontWeight() {
      return this;
    }
  }

  class MockSheet {
    constructor(name) {
      this.name = name;
      this.rows = [];
    }
    getLastRow() {
      return this.rows.length;
    }
    appendRow(arr) {
      this.rows.push([...arr]);
    }
    getDataRange() {
      const nr = Math.max(1, this.rows.length);
      const nc = this.rows.reduce((m, r) => Math.max(m, r.length), 1);
      return new MockRange(this, 1, 1, this.rows.length, nc);
    }
    getRange(r, c, nr, nc) {
      return new MockRange(this, r, c, nr, nc);
    }
    deleteRow(rowIndex) {
      this.rows.splice(rowIndex - 1, 1);
    }
    setFrozenRows() {}
  }

  const ss = {
    getSheetByName(name) {
      return sheets.get(name) || null;
    },
    insertSheet(name) {
      const s = new MockSheet(name);
      sheets.set(name, s);
      return s;
    }
  };

  const sandbox = {
    Date: class extends Date {
      constructor(...args) {
        if (args.length === 0) super(nowMs);
        else super(...args);
      }
      static now() {
        return nowMs;
      }
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      flush: () => {}
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {
          if (lockShouldTimeout) throw new Error('Lock timeout');
          if (currentlyLocked) throw new Error('Nested lock detected');
          currentlyLocked = true;
          lockCount += 1;
        },
        releaseLock: () => {
          currentlyLocked = false;
          releaseCount += 1;
        }
      })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (scriptProps.has(k) ? scriptProps.get(k) : null),
        setProperty: (k, v) => scriptProps.set(k, String(v))
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (scriptCache.has(k) ? scriptCache.get(k) : null),
        put: (k, v) => scriptCache.set(k, String(v))
      })
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (txt) => ({
        _txt: txt,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._txt;
        }
      })
    },
    Utilities: {
      getUuid: () => crypto.randomUUID()
    }
  };

  vm.createContext(sandbox);
  vm.runInContext(CODE_GS_SRC, sandbox);

  function callGet(parameter) {
    const out = sandbox.doGet({ parameter });
    return JSON.parse(out.getContent());
  }

  function callPost(payload) {
    const out = sandbox.doPost({ postData: { contents: JSON.stringify(payload) } });
    return JSON.parse(out.getContent());
  }

  return {
    callGet,
    callPost,
    advanceTimeMs: (ms) => { nowMs += ms; },
    getStats: () => ({ lockCount, releaseCount, currentlyLocked, sheetReadCount }),
    resetSheetReadCount: () => { sheetReadCount = 0; }
  };
}

test('4명의 가족이 동시에 서로 다른 일정을 추가해도 데이터 유실 없이 모두 저장됨', async () => {
  const env = createAppsScriptSandbox();
  const users = ['아빠', '엄마', '민수네', '지영네'];

  const results = await Promise.all(
    users.map((user, idx) =>
      Promise.resolve().then(() =>
        env.callPost({
          action: 'upsertSchedule',
          user,
          item: {
            day: (idx % 3) + 1,
            time: `1${idx}:00`,
            title: `${user} 추천 일정`
          }
        })
      )
    )
  );

  results.forEach((res) => {
    assert.equal(res.ok, true);
    assert.equal(res.item.version, 1);
  });

  const all = env.callGet({ action: 'getAll', user: '아빠' });
  assert.equal(all.ok, true);
  assert.equal(all.data.schedule.length, 4);
  assert.deepEqual(
    all.data.schedule.map((s) => s.updatedBy).sort(),
    [...users].sort()
  );

  const stats = env.getStats();
  assert.equal(stats.lockCount, 4);
  assert.equal(stats.releaseCount, 4);
  assert.equal(stats.currentlyLocked, false);
});

test('4명이 같은 식당에 동시에 투표해도 4표 모두 보존되고, 수정 시에도 투표가 유지됨', async () => {
  const env = createAppsScriptSandbox();
  const created = env.callPost({
    action: 'upsertRestaurant',
    user: '아빠',
    item: { name: '강릉 물회 맛집' } // 식당 이름만으로 최소 입력 저장 테스트 포함
  });
  assert.equal(created.ok, true);
  const restId = created.item.id;
  assert.deepEqual(created.item.votes, []);

  const voters = ['아빠', '엄마', '민수네', '지영네'];
  const voteResults = await Promise.all(
    voters.map((user) =>
      Promise.resolve().then(() =>
        env.callPost({ action: 'toggleVote', id: restId, user })
      )
    )
  );

  voteResults.forEach((r) => assert.equal(r.ok, true));

  const stateAfterVotes = env.callGet({ action: 'getAll', user: '아빠' });
  const rest = stateAfterVotes.data.restaurants.find((r) => r.id === restId);
  assert.equal(rest.votes.length, 4);
  assert.deepEqual([...rest.votes].sort(), [...voters].sort());

  // 한 명이 투표를 취소해도 나머지 3표 유지
  const unvote = env.callPost({ action: 'toggleVote', id: restId, user: '민수네' });
  assert.equal(unvote.ok, true);
  assert.equal(unvote.voted, false);
  assert.equal(unvote.item.votes.length, 3);
  assert.ok(!unvote.item.votes.includes('민수네'));

  // 식당 메뉴/메모 수정 시 기존 3표 그대로 보존
  const edited = env.callPost({
    action: 'upsertRestaurant',
    user: '엄마',
    expectedVersion: unvote.item.version,
    item: {
      id: restId,
      name: '강릉 물회 맛집 (본점)',
      menu: '전복물회, 생선구이',
      memo: '주차장 넓음'
    }
  });
  assert.equal(edited.ok, true);
  assert.equal(edited.item.votes.length, 3);
  assert.deepEqual([...edited.item.votes].sort(), ['아빠', '엄마', '지영네'].sort());
});

test('동시 수정 시 expectedVersion 충돌 감지 및 force 덮어쓰기 동작', () => {
  const env = createAppsScriptSandbox();
  const created = env.callPost({
    action: 'upsertSchedule',
    user: '아빠',
    item: { day: 1, time: '12:00', title: '초당순두부' }
  });
  const id = created.item.id;
  assert.equal(created.item.version, 1);

  // 엄마가 version 1 기준으로 먼저 수정 -> version 2
  const editByMom = env.callPost({
    action: 'upsertSchedule',
    user: '엄마',
    expectedVersion: 1,
    item: { id, title: '초당순두부 (예약 완료)' }
  });
  assert.equal(editByMom.ok, true);
  assert.equal(editByMom.item.version, 2);

  // 민수네가 오래된 version 1 기준으로 수정 시도 -> conflict 반환, 엄마 수정 보존
  const conflictRes = env.callPost({
    action: 'upsertSchedule',
    user: '민수네',
    expectedVersion: 1,
    item: { id, title: '짬뽕순두부로 변경' }
  });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.conflict, true);
  assert.equal(conflictRes.latestItem.title, '초당순두부 (예약 완료)');
  assert.equal(conflictRes.latestItem.updatedBy, '엄마');
  assert.equal(conflictRes.latestItem.version, 2);

  // 민수네가 '내 내용으로 덮어쓰기(force: true)' 선택 -> version 3으로 저장
  const forced = env.callPost({
    action: 'upsertSchedule',
    user: '민수네',
    expectedVersion: 1,
    force: true,
    item: { id, title: '짬뽕순두부로 변경' }
  });
  assert.equal(forced.ok, true);
  assert.equal(forced.item.version, 3);
  assert.equal(forced.item.title, '짬뽕순두부로 변경');
});

test('since=<rev> 고속 폴링: 변경 없으면 시트 읽지 않고 unchanged: true 반환, 쓰기 후에는 전체 반환', () => {
  const env = createAppsScriptSandbox();
  const first = env.callGet({ action: 'getAll', user: '아빠' });
  assert.equal(first.ok, true);
  assert.equal(first.unchanged, false);
  const rev0 = first.rev;

  env.resetSheetReadCount();
  const pollUnchanged = env.callGet({ action: 'getAll', since: String(rev0), user: '엄마' });
  assert.equal(pollUnchanged.ok, true);
  assert.equal(pollUnchanged.unchanged, true);
  assert.equal(pollUnchanged.rev, rev0);
  assert.equal(env.getStats().sheetReadCount, 0, '변경이 없으면 시트 범위를 읽지 않아야 함');

  // 체크리스트 추가 후 다시 폴링
  const added = env.callPost({
    action: 'upsertChecklist',
    user: '지영네',
    item: { category: 'packing', text: '수영복 챙기기' }
  });
  assert.equal(added.ok, true);
  assert.equal(added.rev, rev0 + 1);

  const pollChanged = env.callGet({ action: 'getAll', since: String(rev0), user: '엄마' });
  assert.equal(pollChanged.ok, true);
  assert.equal(pollChanged.unchanged, false);
  assert.equal(pollChanged.rev, rev0 + 1);
  assert.equal(pollChanged.data.checklist.length, 1);
});

test('가족 PIN 보호: 기본 OFF(무로그인), 설정 시 인증 거부/통과, 응답에 PIN 미노출', () => {
  const env = createAppsScriptSandbox();

  // 기본 PIN 없음 -> 바로 조회/저장 가능
  const openRes = env.callGet({ action: 'getAll', user: '아빠' });
  assert.equal(openRes.ok, true);
  assert.equal(openRes.pinProtected, false);

  // PIN 설정
  const setPin = env.callPost({
    action: 'saveMeta',
    user: '아빠',
    pinChanged: true,
    meta: { title: '제주 가족여행', startDate: '2026-05-01', pin: '2468' }
  });
  assert.equal(setPin.ok, true);
  assert.equal(setPin.pinProtected, true);
  assert.equal(setPin.meta.pin, undefined);

  // PIN 없이 요청 -> PIN_REQUIRED 거부
  const noPin = env.callGet({ action: 'getAll', user: '엄마' });
  assert.equal(noPin.ok, false);
  assert.equal(noPin.pinRequired, true);
  assert.equal(noPin.error, 'PIN_REQUIRED');

  // 틀린 PIN으로 쓰기 시도 -> PIN_INVALID 거부
  const wrongPin = env.callPost({
    action: 'upsertChecklist',
    user: '엄마',
    pin: '9999',
    item: { text: '침입 테스트' }
  });
  assert.equal(wrongPin.ok, false);
  assert.equal(wrongPin.error, 'PIN_INVALID');

  // 올바른 PIN -> 성공 & 응답에 pin 미노출
  const valid = env.callGet({ action: 'getAll', user: '엄마', pin: '2468' });
  assert.equal(valid.ok, true);
  assert.equal(valid.pinProtected, true);
  assert.equal(valid.data.meta.title, '제주 가족여행');
  assert.equal(valid.data.meta.pin, undefined);

  // PIN 해제 -> 다시 무비밀번호 접근 가능
  const clearPin = env.callPost({
    action: 'saveMeta',
    user: '아빠',
    pin: '2468',
    pinChanged: true,
    meta: { pin: '' }
  });
  assert.equal(clearPin.ok, true);
  assert.equal(clearPin.pinProtected, false);
  const openAgain = env.callGet({ action: 'getAll', user: '민수네' });
  assert.equal(openAgain.ok, true);
});

test('실시간 접속자(activeUsers) 4명 추적 및 30초 경과 시 자동 정리', () => {
  const env = createAppsScriptSandbox({ initialNowMs: 1_000_000 });
  ['아빠', '엄마', '민수네', '지영네'].forEach((u) => {
    env.callGet({ action: 'getAll', user: u });
  });

  const res = env.callGet({ action: 'getAll', since: '0', user: '아빠' });
  assert.deepEqual(res.activeUsers, ['민수네', '아빠', '엄마', '지영네']);

  // 35초 경과 후 아빠만 폴링 -> 나머지 3명 정리
  env.advanceTimeMs(35000);
  const later = env.callGet({ action: 'getAll', since: '0', user: '아빠' });
  assert.deepEqual(later.activeUsers, ['아빠']);
});

test('식당 후보를 1클릭으로 확정 일정에 반영(promoteRestaurantToSchedule) 및 Lock 타임아웃 처리', () => {
  const env = createAppsScriptSandbox();
  const rest = env.callPost({
    action: 'upsertRestaurant',
    user: '엄마',
    item: { slot: 'd2_dinner', name: '속초 대게집', menu: '대게찜', autoVote: true }
  });
  env.callPost({ action: 'toggleVote', id: rest.item.id, user: '아빠' });

  const promoted = env.callPost({
    action: 'promoteRestaurantToSchedule',
    user: '엄마',
    restaurantId: rest.item.id
  });
  assert.equal(promoted.ok, true);
  assert.equal(promoted.item.day, 2);
  assert.equal(promoted.item.category, 'meal');
  assert.equal(promoted.item.status, 'confirmed');
  assert.equal(promoted.item.place, '속초 대게집');
  assert.match(promoted.item.memo, /투표 2표/);

  // 락 타임아웃 시 retryable: true 반환 확인
  const lockedEnv = createAppsScriptSandbox({ lockShouldTimeout: true });
  const timeoutRes = lockedEnv.callPost({
    action: 'upsertSchedule',
    user: '아빠',
    item: { title: '테스트' }
  });
  assert.equal(timeoutRes.ok, false);
  assert.equal(timeoutRes.retryable, true);
  assert.equal(timeoutRes.error, 'LOCK_TIMEOUT');
});

test('Code.gs: Google Sheets Date 객체/문자열 시간과 startDate를 HH:MM / YYYY-MM-DD로 안전하게 변환', () => {
  const env = createAppsScriptSandbox();
  const savedMeta = env.callPost({
    action: 'saveMeta',
    user: '아빠',
    meta: { title: '경주 가족 여행', startDate: 'Fri Dec 25 2026 00:00:00 GMT+0900 (한국 표준시)' }
  });
  assert.equal(savedMeta.ok, true);
  assert.equal(savedMeta.meta.startDate, '2026-12-25');

  const savedSch = env.callPost({
    action: 'upsertSchedule',
    user: '아빠',
    item: { day: 1, time: 'Sat Dec 30 1899 17:00:00 GMT+0827 (한국 표준시)', title: '보문갈비 석식' }
  });
  assert.equal(savedSch.ok, true);
  assert.equal(savedSch.item.time, '17:00');
});

test('Code.gs: 유연한 여행 일수(1~14일) clampDay_ 및 Meta.days 저장·조회 지원', () => {
  const env = createAppsScriptSandbox();

  const savedMeta = env.callPost({
    action: 'saveMeta',
    user: '아빠',
    meta: { title: '제주 5박 6일 여행', startDate: '2026-08-01', days: 6, notice: '항공권 확인' }
  });
  assert.equal(savedMeta.ok, true);
  assert.equal(savedMeta.meta.days, 6);

  const day4 = env.callPost({
    action: 'upsertSchedule',
    user: '아빠',
    item: { day: 4, time: '10:00', title: '우도 투어' }
  });
  assert.equal(day4.ok, true);
  assert.equal(day4.item.day, 4);

  const day14 = env.callPost({
    action: 'upsertSchedule',
    user: '엄마',
    item: { day: 14, time: '15:00', title: '귀국' }
  });
  assert.equal(day14.ok, true);
  assert.equal(day14.item.day, 14);

  // 범위 밖(0, 99)은 1..14로 안전하게 클램핑
  const clampedLow = env.callPost({
    action: 'upsertSchedule',
    user: '아빠',
    item: { day: 0, time: '09:00', title: '하한 테스트' }
  });
  assert.equal(clampedLow.item.day, 1);

  const clampedHigh = env.callPost({
    action: 'upsertSchedule',
    user: '아빠',
    item: { day: 99, time: '18:00', title: '상한 테스트' }
  });
  assert.equal(clampedHigh.item.day, 14);

  const all = env.callGet({ action: 'getAll', user: '아빠' });
  assert.equal(all.data.meta.days, 6);
  assert.deepEqual(
    all.data.schedule.map((s) => s.day).sort((a, b) => a - b),
    [1, 4, 14, 14]
  );
});

test('Code.gs: tripId 여행별 분리 저장(빈 tripId 기본 시트 100% 하위 호환 + 커스텀 tripId 완전 격리)', () => {
  const env = createAppsScriptSandbox();

  // 1) 기본 여행(tripId 없음 -> 기존 Meta/Schedule/Restaurants/Checklist 사용)
  const gyeongjuMeta = env.callPost({
    action: 'saveMeta',
    user: '아빠',
    meta: { title: '경주 가족여행', startDate: '2026-12-25' }
  });
  assert.equal(gyeongjuMeta.ok, true);

  const gyeongjuSch = env.callPost({
    action: 'upsertSchedule',
    user: '아빠',
    item: { day: 1, time: '10:00', title: '불국사 관람' }
  });
  assert.equal(gyeongjuSch.ok, true);

  // 2) 별도 여행(tripId: 'osaka2026' -> T_osaka2026_* 전용 분리 탭에 저장)
  const osakaMeta = env.callPost({
    action: 'saveMeta',
    tripId: 'osaka2026',
    user: '엄마',
    meta: { title: '오사카 3박 4일', startDate: '2027-03-01', days: 4 }
  });
  assert.equal(osakaMeta.ok, true);
  assert.equal(osakaMeta.tripId, 'osaka2026');

  const osakaSch = env.callPost({
    action: 'upsertSchedule',
    tripId: 'osaka2026',
    user: '엄마',
    item: { day: 1, time: '13:00', title: '도톤보리 점심' }
  });
  assert.equal(osakaSch.ok, true);

  // 동일 ID로 재저장 시 중복 행 생성 없이 업데이트(upsert)되는지 검증
  const osakaUpdated = env.callPost({
    action: 'upsertSchedule',
    tripId: 'osaka2026',
    user: '엄마',
    expectedVersion: 1,
    item: { id: osakaSch.item.id, day: 1, time: '13:30', title: '도톤보리 라멘' }
  });
  assert.equal(osakaUpdated.ok, true);

  // 3) 두 여행 데이터가 서로 완벽하게 격리되어 조회됨
  const defaultData = env.callGet({ action: 'getAll', user: '아빠' });
  assert.equal(defaultData.tripId, '');
  assert.equal(defaultData.data.meta.title, '경주 가족여행');
  assert.equal(defaultData.data.schedule.length, 1);
  assert.equal(defaultData.data.schedule[0].title, '불국사 관람');

  const osakaData = env.callGet({ action: 'getAll', tripId: 'osaka2026', user: '엄마' });
  assert.equal(osakaData.tripId, 'osaka2026');
  assert.equal(osakaData.data.meta.title, '오사카 3박 4일');
  assert.equal(osakaData.data.meta.days, 4);
  assert.equal(osakaData.data.schedule.length, 1, 'upsert는 중복 행을 누적하지 않아야 함');
  assert.equal(osakaData.data.schedule[0].title, '도톤보리 라멘');
});
