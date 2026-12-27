import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FirebaseRealtimeClient } from '../src/api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RULES_PATH = path.resolve(__dirname, '../database.rules.json');
const RULES_DOC = JSON.parse(fs.readFileSync(RULES_PATH, 'utf8'));

/**
 * 경량 Firebase Realtime Database Security Rules 시뮬레이터
 * - .read / .write 는 상위 -> 하위 캐스케이딩(OR) 평가
 * - .validate 는 쓰기 결과(newData)가 존재할 때 조상·대상·하위 노드에 대해 AND 평가
 */
function makeSnapshot(val) {
  return {
    exists() {
      return val !== null && val !== undefined;
    },
    val() {
      return val === undefined ? null : val;
    },
    isString() {
      return typeof val === 'string';
    },
    isNumber() {
      return typeof val === 'number' && Number.isFinite(val);
    },
    isBoolean() {
      return typeof val === 'boolean';
    },
    hasChildren(keys) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
      return keys.every((k) => val[k] !== null && val[k] !== undefined);
    },
    child(k) {
      if (!val || typeof val !== 'object') return makeSnapshot(null);
      return makeSnapshot(val[k]);
    }
  };
}

function evalExpr(expr, { data, newData, vars }) {
  if (typeof expr === 'boolean') return expr;
  if (typeof expr !== 'string') return false;

  // Firebase RTDB String.prototype.matches 호환 helper
  const patchedString = (str) => ({
    length: str.length,
    matches: (re) => re.test(str),
    valueOf: () => str,
    toString: () => str
  });

  const envNames = ['data', 'newData', ...Object.keys(vars)];
  const envVals = [
    data,
    newData,
    ...Object.values(vars).map((v) => patchedString(String(v)))
  ];

  // newData.val().matches(...) 지원을 위해 String.prototype.matches 일시 바인딩
  const prevMatches = String.prototype.matches;
  String.prototype.matches = function matches(re) {
    return re.test(String(this));
  };
  try {
    // RTDB 규칙에서 $var === newData.val() 비교 시 primitive 비교가 되도록 $var는 문자열 그대로 넘기고
    // String.prototype.matches 를 통해 $var.matches(...) 지원
    const primitiveVals = [data, newData, ...Object.values(vars).map((v) => String(v))];
    const fn = new Function(...envNames, `"use strict"; return Boolean(${expr});`);
    return fn(...primitiveVals);
  } finally {
    if (prevMatches === undefined) delete String.prototype.matches;
    else String.prototype.matches = prevMatches;
  }
}

function matchRuleChild(ruleNode, seg) {
  if (!ruleNode || typeof ruleNode !== 'object') return null;
  if (Object.prototype.hasOwnProperty.call(ruleNode, seg) && !seg.startsWith('.')) {
    return { node: ruleNode[seg], wildcardName: null };
  }
  const wildcardKey = Object.keys(ruleNode).find((k) => k.startsWith('$'));
  if (wildcardKey) {
    return { node: ruleNode[wildcardKey], wildcardName: wildcardKey };
  }
  return null;
}

function getAt(root, segments) {
  let cur = root;
  for (const seg of segments) {
    if (!cur || typeof cur !== 'object') return null;
    cur = cur[seg];
  }
  return cur === undefined ? null : cur;
}

function clone(val) {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(clone);
  const out = {};
  for (const [k, v] of Object.entries(val)) out[k] = clone(v);
  return out;
}

function pruneEmpty(val) {
  if (val === null || val === undefined) return null;
  if (typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    const obj = {};
    val.forEach((v, i) => {
      const p = pruneEmpty(v);
      if (p !== null && p !== undefined) obj[String(i)] = p;
    });
    return Object.keys(obj).length ? obj : null;
  }
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    const p = pruneEmpty(v);
    if (p !== null && p !== undefined) out[k] = p;
  }
  return Object.keys(out).length ? out : null;
}

function applyMutation(db, segments, value, method) {
  const next = clone(db) || {};
  if (segments.length === 0) {
    if (method === 'DELETE' || value === null) return null;
    if (method === 'PATCH' && typeof value === 'object') {
      return pruneEmpty({ ...next, ...value });
    }
    return pruneEmpty(value);
  }

  let cur = next;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i];
    if (!cur[seg] || typeof cur[seg] !== 'object') cur[seg] = {};
    cur = cur[seg];
  }
  const leaf = segments[segments.length - 1];
  if (method === 'DELETE' || value === null) {
    delete cur[leaf];
  } else if (method === 'PATCH' && typeof value === 'object' && !Array.isArray(value)) {
    const existing = cur[leaf] && typeof cur[leaf] === 'object' ? cur[leaf] : {};
    cur[leaf] = { ...existing };
    for (const [k, v] of Object.entries(value)) {
      if (v === null || v === undefined) delete cur[leaf][k];
      else cur[leaf][k] = clone(v);
    }
  } else {
    cur[leaf] = clone(value);
  }
  return pruneEmpty(next);
}

function checkRead(rulesRoot, db, segments) {
  let node = rulesRoot;
  const vars = {};
  for (let i = 0; i <= segments.length; i += 1) {
    if (node && Object.prototype.hasOwnProperty.call(node, '.read')) {
      const subPath = segments.slice(0, i);
      const data = makeSnapshot(getAt(db, subPath));
      if (evalExpr(node['.read'], { data, newData: data, vars })) {
        return true;
      }
    }
    if (i === segments.length) break;
    const matched = matchRuleChild(node, segments[i]);
    if (!matched) return false;
    if (matched.wildcardName) vars[matched.wildcardName] = segments[i];
    node = matched.node;
  }
  return false;
}

function validateTree(ruleNode, oldVal, newVal, vars) {
  if (newVal === null || newVal === undefined) return true;
  if (!ruleNode) return true;

  if (Object.prototype.hasOwnProperty.call(ruleNode, '.validate')) {
    const ok = evalExpr(ruleNode['.validate'], {
      data: makeSnapshot(oldVal),
      newData: makeSnapshot(newVal),
      vars
    });
    if (!ok) return false;
  }

  if (newVal && typeof newVal === 'object') {
    for (const [k, childNewVal] of Object.entries(newVal)) {
      const matched = matchRuleChild(ruleNode, k);
      if (!matched) continue;
      const nextVars = matched.wildcardName ? { ...vars, [matched.wildcardName]: k } : vars;
      const childOldVal = oldVal && typeof oldVal === 'object' ? oldVal[k] : null;
      if (!validateTree(matched.node, childOldVal, childNewVal, nextVars)) {
        return false;
      }
    }
  }
  return true;
}

function checkWrite(rulesRoot, db, segments, value, method) {
  const nextDb = applyMutation(db, segments, value, method);

  // 1) .write 캐스케이드 체크 (루트 -> 대상 경로)
  let node = rulesRoot;
  const vars = {};
  let writeAllowed = false;
  const chain = [];

  for (let i = 0; i <= segments.length; i += 1) {
    const subPath = segments.slice(0, i);
    chain.push({ node, subPath, vars: { ...vars } });
    if (node && Object.prototype.hasOwnProperty.call(node, '.write')) {
      const ok = evalExpr(node['.write'], {
        data: makeSnapshot(getAt(db, subPath)),
        newData: makeSnapshot(getAt(nextDb, subPath)),
        vars
      });
      if (ok) writeAllowed = true;
    }
    if (i === segments.length) break;
    const matched = matchRuleChild(node, segments[i]);
    if (!matched) {
      node = null;
      break;
    }
    if (matched.wildcardName) vars[matched.wildcardName] = segments[i];
    node = matched.node;
  }

  if (!writeAllowed) return { ok: false, reason: 'WRITE_DENIED', nextDb: db };

  // 2) 조상 노드의 .validate 체크 (newData.exists() 인 경우)
  for (let i = 0; i < chain.length - 1; i += 1) {
    const { node: ancNode, subPath, vars: ancVars } = chain[i];
    if (!ancNode || !Object.prototype.hasOwnProperty.call(ancNode, '.validate')) continue;
    const ancNewVal = getAt(nextDb, subPath);
    if (ancNewVal === null || ancNewVal === undefined) continue;
    const ok = evalExpr(ancNode['.validate'], {
      data: makeSnapshot(getAt(db, subPath)),
      newData: makeSnapshot(ancNewVal),
      vars: ancVars
    });
    if (!ok) return { ok: false, reason: `ANCESTOR_VALIDATE_DENIED:${subPath.join('/')}`, nextDb: db };
  }

  // 3) 대상 노드 및 하위 트리 .validate 체크
  const targetEntry = chain[chain.length - 1];
  const targetOld = getAt(db, segments);
  const targetNew = getAt(nextDb, segments);
  if (targetNew !== null && targetNew !== undefined) {
    if (!validateTree(targetEntry.node, targetOld, targetNew, targetEntry.vars)) {
      return { ok: false, reason: `VALIDATE_DENIED:${segments.join('/')}`, nextDb: db };
    }
  }

  return { ok: true, nextDb };
}

function createRuleEnforcedMockServer(initialDb = {}) {
  let db = pruneEmpty(clone(initialDb)) || {};
  const rulesRoot = RULES_DOC.rules;

  const parseSegments = (urlStr) => {
    const u = new URL(urlStr);
    const cleanPath = u.pathname.replace(/\.json$/i, '');
    return cleanPath.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  };

  const fetchImpl = async (urlStr, options = {}) => {
    const method = String(options.method || 'GET').toUpperCase();
    const segments = parseSegments(urlStr);

    if (method === 'GET') {
      if (!checkRead(rulesRoot, db, segments)) {
        return { ok: false, status: 401, text: async () => JSON.stringify({ error: 'Permission denied' }) };
      }
      const data = getAt(db, segments);
      return { ok: true, status: 200, text: async () => JSON.stringify(data) };
    }

    const body = options.body !== undefined ? JSON.parse(options.body) : null;
    const res = checkWrite(rulesRoot, db, segments, body, method);
    if (!res.ok) {
      return { ok: false, status: 401, text: async () => JSON.stringify({ error: 'Permission denied', detail: res.reason }) };
    }
    db = res.nextDb || {};
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };

  return {
    fetchImpl,
    getDb: () => clone(db)
  };
}

test('database.rules.json: 루트와 /trips 목록 읽기·쓰기가 모두 명시적으로 차단되어 있음', () => {
  assert.equal(RULES_DOC.rules['.read'], false);
  assert.equal(RULES_DOC.rules['.write'], false);
  assert.equal(RULES_DOC.rules.trips['.read'], false);
  assert.equal(RULES_DOC.rules.trips['.write'], false);
  assert.equal(RULES_DOC.rules.trips.$tripId['.write'], false);
  assert.equal(RULES_DOC.rules.trips.$tripId.schedule['.write'], false);
  assert.equal(RULES_DOC.rules.trips.$tripId.restaurants['.write'], false);
  assert.equal(RULES_DOC.rules.trips.$tripId.checklist['.write'], false);
  assert.equal(RULES_DOC.rules.trips.$tripId.presence['.write'], false);
});

test('database.rules.json: FirebaseRealtimeClient의 모든 정상 CRUD·투표·체크·접속자·여행분리 동작 허용', async () => {
  const server = createRuleEnforcedMockServer();
  const baseUrl = 'https://jtravel-66d59-default-rtdb.asia-southeast1.firebasedatabase.app';

  const client = new FirebaseRealtimeClient({
    apiUrl: baseUrl,
    tripId: '',
    fetchImpl: server.fetchImpl,
    maxRetries: 1
  });

  // 1) 빈 여행 조회
  const initial = await client.getAll();
  assert.equal(initial.ok, true);

  // 2) 메타 저장 (신규 생성 + 부분 PATCH + PIN/관리자 PIN)
  const metaRes1 = await client.saveMeta({
    meta: { title: '경주 가족여행', startDate: '2026-05-01', days: 3, notice: '즐거운 여행' },
    user: '아빠'
  });
  assert.equal(metaRes1.ok, true);

  const metaRes2 = await client.saveMeta({
    meta: { pin: '1234' },
    pinChanged: true,
    user: '엄마'
  });
  assert.equal(metaRes2.ok, true);

  const metaRes3 = await client.saveMeta({
    meta: { adminPin: '9999' },
    adminPinChanged: true,
    user: '아빠'
  });
  assert.equal(metaRes3.ok, true);

  // 3) 일정 추가 · 수정 · 삭제
  const schAdd = await client.upsertSchedule({
    item: {
      day: 1,
      time: '10:30',
      category: 'tour',
      status: 'confirmed',
      title: '불국사 관람',
      place: '불국사',
      mapUrl: 'https://naver.me/example',
      memo: '주차장 확인'
    },
    user: '아빠'
  });
  assert.equal(schAdd.ok, true);

  const schEdit = await client.upsertSchedule({
    item: { ...schAdd.item, title: '불국사 & 석굴암', status: 'candidate' },
    expectedVersion: schAdd.item.version,
    user: '엄마'
  });
  assert.equal(schEdit.ok, true);

  // 4) 장소 추가(autoVote + tags) · 수정(PATCH 투표 보존) · 투표 토글(한글 닉네임) · 일정 반영 · 삭제
  const restAdd = await client.upsertRestaurant({
    item: {
      slot: 'place_food',
      name: '함양집 보문점',
      menu: '한우물회',
      price: '16,000원',
      tags: ['주차 가능', '아이동반 좋음'],
      mapUrl: 'https://naver.me/hamyang',
      memo: '오픈런 추천',
      autoVote: true
    },
    user: '아빠'
  });
  assert.equal(restAdd.ok, true);

  const voteMom = await client.toggleVote({ id: restAdd.item.id, user: '엄마' });
  assert.equal(voteMom.ok, true);
  assert.equal(voteMom.voted, true);

  const restEdit = await client.upsertRestaurant({
    item: { id: restAdd.item.id, memo: '대기표 미리 받기' },
    expectedVersion: restAdd.item.version,
    user: '민수네'
  });
  assert.equal(restEdit.ok, true);
  assert.equal(restEdit.item.votes.length, 2);

  const unvoteMom = await client.toggleVote({ id: restAdd.item.id, user: '엄마' });
  assert.equal(unvoteMom.ok, true);
  assert.equal(unvoteMom.voted, false);

  const promoted = await client.promoteRestaurantToSchedule({
    restaurantId: restAdd.item.id,
    day: 2,
    time: '12:00',
    user: '아빠'
  });
  assert.equal(promoted.ok, true);

  // 5) 체크리스트 추가 · 토글(PATCH) · 수정 · 삭제
  const chkAdd = await client.upsertChecklist({
    item: { category: 'packing', text: '보조배터리 챙기기' },
    user: '엄마'
  });
  assert.equal(chkAdd.ok, true);

  const chkToggle = await client.toggleChecklist({ id: chkAdd.item.id, user: '아빠' });
  assert.equal(chkToggle.ok, true);
  assert.equal(chkToggle.item.checked, true);

  const chkDel = await client.deleteChecklist({ id: chkAdd.item.id });
  assert.equal(chkDel.ok, true);

  // 6) 접속자 하트비트 & 해제
  const hb = await client.heartbeatPresence({ user: '아빠' });
  assert.equal(hb.ok, true);
  client.clearPresence();

  // 7) 일정 · 장소 삭제
  const schDel = await client.deleteSchedule({ id: schAdd.item.id });
  assert.equal(schDel.ok, true);
  const restDel = await client.deleteRestaurant({ id: restAdd.item.id });
  assert.equal(restDel.ok, true);

  // 8) 커스텀 tripId 여행 격리
  const tokyoClient = new FirebaseRealtimeClient({
    apiUrl: baseUrl,
    tripId: 'tokyo-2026',
    fetchImpl: server.fetchImpl,
    maxRetries: 1
  });
  const tokyoMeta = await tokyoClient.saveMeta({
    meta: { title: '도쿄 가족여행', days: 5 },
    user: '아빠'
  });
  assert.equal(tokyoMeta.ok, true);
});

test('database.rules.json: 루트 덤프 · 전체 삭제 · 임의 필드 주입 · 대용량 스팸 차단', async () => {
  const server = createRuleEnforcedMockServer({
    trips: {
      default: {
        meta: {
          title: '경주 여행',
          startDate: '2026-05-01',
          days: 3,
          notice: '',
          pin: '',
          updatedAt: '2026-05-01T00:00:00.000Z',
          updatedBy: '아빠'
        }
      }
    }
  });
  const baseUrl = 'https://jtravel-66d59-default-rtdb.asia-southeast1.firebasedatabase.app';
  const req = (pathSuffix, method = 'GET', body) =>
    server.fetchImpl(`${baseUrl}${pathSuffix}.json`, {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });

  // 1) 전체 DB / 여행 목록 읽기 차단
  assert.equal((await req('', 'GET')).status, 401);
  assert.equal((await req('/trips', 'GET')).status, 401);
  assert.equal((await req('/trips/invalid_trip_id_that_is_way_too_long_12345', 'GET')).status, 401);

  // 2) 루트 / 여행 전체 / 컬렉션 전체 삭제 및 덮어쓰기 차단
  assert.equal((await req('', 'DELETE')).status, 401);
  assert.equal((await req('/trips', 'DELETE')).status, 401);
  assert.equal((await req('/trips/default', 'DELETE')).status, 401);
  assert.equal((await req('/trips/default/meta', 'DELETE')).status, 401);
  assert.equal((await req('/trips/default/schedule', 'DELETE')).status, 401);
  assert.equal((await req('/trips/default/restaurants', 'DELETE')).status, 401);
  assert.equal((await req('/trips/default/checklist', 'DELETE')).status, 401);
  assert.equal((await req('/trips/default/presence', 'DELETE')).status, 401);

  // 3) 허용되지 않은 경로 및 임의 필드 주입 차단
  assert.equal((await req('/spam', 'PUT', { hello: 'world' })).status, 401);
  assert.equal((await req('/trips/default/evil', 'PUT', { hack: true })).status, 401);
  assert.equal((await req('/trips/default/meta', 'PATCH', {
    updatedAt: '2026-05-01T00:00:00.000Z',
    updatedBy: '해커',
    injectedField: 'bad'
  })).status, 401);

  // 4) 스키마 위반 (ID 불일치, 잘못된 시간, 범위 초과 일수, 대용량 메모, 없는 식당 투표) 차단
  assert.equal((await req('/trips/default/schedule/sch_1', 'PUT', {
    id: 'different_id',
    day: 1,
    time: '10:00',
    category: 'tour',
    status: 'confirmed',
    title: '불국사',
    version: 1,
    updatedAt: '2026-05-01T00:00:00.000Z',
    updatedBy: '아빠'
  })).status, 401);

  assert.equal((await req('/trips/default/schedule/sch_2', 'PUT', {
    id: 'sch_2',
    day: 99,
    time: '10:00',
    category: 'tour',
    status: 'confirmed',
    title: '불국사',
    version: 1,
    updatedAt: '2026-05-01T00:00:00.000Z',
    updatedBy: '아빠'
  })).status, 401);

  assert.equal((await req('/trips/default/schedule/sch_3', 'PUT', {
    id: 'sch_3',
    day: 1,
    time: '10:00',
    category: 'tour',
    status: 'confirmed',
    title: '불국사',
    memo: 'A'.repeat(2500),
    version: 1,
    updatedAt: '2026-05-01T00:00:00.000Z',
    updatedBy: '아빠'
  })).status, 401);

  assert.equal((await req('/trips/default/restaurants/nonexistent_rest/votes/user1', 'PUT', '해커')).status, 401);
});
