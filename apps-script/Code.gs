/**
 * 2박 3일 가족 여행 공유 플래너 — Google Apps Script 백엔드 (Code.gs)
 *
 * 4명 이상 동시 편집 안전 설계:
 * 1. 모든 쓰기 작업은 LockService.getScriptLock().waitLock(20000)으로 직렬화
 * 2. 전체 덮어쓰기 금지 — UUID 기준 행 단위(row-level) 원자적 삽입/수정/삭제
 * 3. version 기반 낙관적 동시성 제어(expectedVersion 불일치 시 충돌 반환)
 * 4. 장소 투표(toggleVote)는 락 내부에서 해당 행의 votes JSON만 원자적 토글
 * 5. rev 카운터(PropertiesService)로 변경 없을 때 시트 읽기 생략(고속 폴링)
 * 6. CacheService 기반 실시간 접속자(최근 30초) 표시
 * 7. 선택적 가족 비밀번호(PIN) 인증 지원
 *
 * 배포 방법:
 * 1. Google Sheets 새 문서 생성 → [확장 프로그램] > [Apps Script]
 * 2. 이 코드 전체를 붙여넣고 저장
 * 3. [배포] > [새 배포] > 유형: [웹 앱]
 *    - 다음 사용자 권한으로 실행: 나(본인 계정)
 *    - 액세스 권한이 있는 사용자: 모든 사용자
 * 4. 생성된 웹 앱 URL(/exec)을 앱의 [설정] 탭에 붙여넣기
 */

var SHEET_META = 'Meta';
var SHEET_SCHEDULE = 'Schedule';
var SHEET_RESTAURANTS = 'Restaurants';
var SHEET_CHECKLIST = 'Checklist';

var HEADERS = {
  Meta: ['key', 'value', 'updatedAt', 'updatedBy'],
  Schedule: ['id', 'day', 'time', 'category', 'status', 'title', 'place', 'mapUrl', 'memo', 'version', 'updatedAt', 'updatedBy'],
  Restaurants: ['id', 'slot', 'name', 'menu', 'price', 'tags', 'mapUrl', 'memo', 'votes', 'version', 'updatedAt', 'updatedBy'],
  Checklist: ['id', 'category', 'text', 'checked', 'checkedBy', 'version', 'updatedAt', 'updatedBy']
};

var PROP_REV = 'TRIP_PLANNER_REV';
var PROP_PIN = 'TRIP_PLANNER_PIN';
var PROP_PIN_LOADED = 'TRIP_PLANNER_PIN_LOADED';
var CACHE_PRESENCE = 'TRIP_PLANNER_ACTIVE_USERS';
var PRESENCE_TTL_MS = 30000; // 30초 이내 활동한 사용자
var LOCK_TIMEOUT_MS = 20000;

var SLOT_DEFAULTS = {
  d1_lunch: { day: 1, time: '12:30', label: '1일차 점심' },
  d1_dinner: { day: 1, time: '18:30', label: '1일차 저녁' },
  d2_breakfast: { day: 2, time: '08:30', label: '2일차 아침' },
  d2_lunch: { day: 2, time: '12:30', label: '2일차 점심' },
  d2_dinner: { day: 2, time: '18:30', label: '2일차 저녁' },
  d3_breakfast: { day: 3, time: '08:30', label: '3일차 아침' },
  d3_lunch: { day: 3, time: '12:30', label: '3일차 점심' },
  cafe: { day: 1, time: '15:00', label: '카페/간식' }
};

/**
 * GET 요청 핸들러 (폴링 및 상태 조회)
 * 예: ?action=getAll&since=12&user=아빠&pin=1234
 */
function doGet(e) {
  try {
    var params = (e && e.parameter) ? e.parameter : {};
    var action = params.action || 'getAll';
    var user = sanitizeText_(params.user || '', 40);
    var pin = params.pin !== undefined ? String(params.pin) : '';

    if (action === 'ping') {
      return jsonResponse_({ ok: true, pong: true, serverTime: nowIso_() });
    }

    if (action === 'getAll') {
      return jsonResponse_(handleGetAll_(params.since, user, pin));
    }

    return jsonResponse_({ ok: false, error: 'UNKNOWN_ACTION', message: '지원하지 않는 요청입니다: ' + action });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: 'SERVER_ERROR',
      message: err && err.message ? String(err.message) : String(err)
    });
  }
}

/**
 * POST 요청 핸들러 (모든 쓰기 작업)
 * CORS 프리플라이트 방지를 위해 Content-Type: text/plain;charset=utf-8 로 JSON 문자열 수신
 */
function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var payload = JSON.parse(raw);
    var action = payload.action || '';
    var user = sanitizeText_(payload.user || '가족', 40) || '가족';
    var pin = payload.pin !== undefined ? String(payload.pin) : '';

    if (action === 'getAll') {
      return jsonResponse_(handleGetAll_(payload.since, user, pin));
    }

    var lock = LockService.getScriptLock();
    try {
      lock.waitLock(LOCK_TIMEOUT_MS);
    } catch (lockErr) {
      return jsonResponse_({
        ok: false,
        retryable: true,
        error: 'LOCK_TIMEOUT',
        message: '다른 가족이 저장 중이에요. 잠시 후 자동으로 다시 시도합니다.'
      });
    }

    try {
      var ss = SpreadsheetApp.getActiveSpreadsheet();
      ensureSheets_(ss);

      var authErr = verifyPin_(ss, pin);
      if (authErr) {
        return jsonResponse_(authErr);
      }

      var activeUsers = touchPresence_(user);
      var result;

      switch (action) {
        case 'saveMeta':
          result = handleSaveMeta_(ss, payload, user);
          break;
        case 'upsertSchedule':
          result = handleUpsertSchedule_(ss, payload, user);
          break;
        case 'deleteSchedule':
          result = handleDeleteById_(ss, SHEET_SCHEDULE, payload.id);
          break;
        case 'upsertRestaurant':
          result = handleUpsertRestaurant_(ss, payload, user);
          break;
        case 'toggleVote':
          result = handleToggleVote_(ss, payload.id, user);
          break;
        case 'deleteRestaurant':
          result = handleDeleteById_(ss, SHEET_RESTAURANTS, payload.id);
          break;
        case 'upsertChecklist':
          result = handleUpsertChecklist_(ss, payload, user);
          break;
        case 'toggleChecklist':
          result = handleToggleChecklist_(ss, payload, user);
          break;
        case 'deleteChecklist':
          result = handleDeleteById_(ss, SHEET_CHECKLIST, payload.id);
          break;
        case 'promoteRestaurantToSchedule':
          result = handlePromoteRestaurant_(ss, payload, user);
          break;
        default:
          return jsonResponse_({ ok: false, error: 'UNKNOWN_ACTION', message: '지원하지 않는 작업입니다: ' + action });
      }

      if (result && result.ok) {
        SpreadsheetApp.flush();
        result.activeUsers = activeUsers;
      }
      return jsonResponse_(result);
    } finally {
      try {
        lock.releaseLock();
      } catch (e2) {
        // ignore release error
      }
    }
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: 'SERVER_ERROR',
      message: err && err.message ? String(err.message) : String(err)
    });
  }
}

/* ===========================
 * Read Handler
 * =========================== */

function handleGetAll_(sinceParam, user, pin) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var storedPin = getStoredPinFast_(ss);
  var authErr = checkPinMatch_(storedPin, pin);
  if (authErr) {
    return authErr;
  }

  var activeUsers = touchPresence_(user);
  var rev = getRev_();
  var pinProtected = Boolean(storedPin);

  if (sinceParam !== undefined && sinceParam !== null && String(sinceParam) !== '') {
    var sinceNum = Number(sinceParam);
    if (!isNaN(sinceNum) && sinceNum === rev) {
      return {
        ok: true,
        unchanged: true,
        rev: rev,
        activeUsers: activeUsers,
        pinProtected: pinProtected
      };
    }
  }

  ensureSheets_(ss);
  var metaResult = readMeta_(ss);
  // 동기화 시 혹시 시트에서 직접 PIN이 수정되었을 경우 속성 캐시 갱신
  syncPinProperty_(metaResult.pin);
  var recheckErr = checkPinMatch_(metaResult.pin, pin);
  if (recheckErr) {
    return recheckErr;
  }

  return {
    ok: true,
    unchanged: false,
    rev: rev,
    activeUsers: activeUsers,
    pinProtected: Boolean(metaResult.pin),
    data: {
      meta: metaResult.publicMeta,
      schedule: readSchedule_(ss),
      restaurants: readRestaurants_(ss),
      checklist: readChecklist_(ss)
    }
  };
}

/* ===========================
 * Write Handlers (Inside Lock)
 * =========================== */

function handleSaveMeta_(ss, payload, user) {
  var metaInput = payload.meta || {};
  var now = nowIso_();
  var sheet = ss.getSheetByName(SHEET_META);
  var existing = readMeta_(ss);

  var updates = {
    title: metaInput.title !== undefined ? sanitizeText_(metaInput.title, 80) : existing.publicMeta.title,
    startDate: metaInput.startDate !== undefined ? sanitizeText_(metaInput.startDate, 20) : existing.publicMeta.startDate,
    notice: metaInput.notice !== undefined ? sanitizeText_(metaInput.notice, 500) : existing.publicMeta.notice
  };

  if (metaInput.days !== undefined && metaInput.days !== null && metaInput.days !== '') {
    updates.days = String(clampDay_(metaInput.days));
  }

  if (!updates.title) {
    updates.title = '우리 가족 여행';
  }

  var newPin = existing.pin;
  if (payload.pinChanged === true || metaInput.pin !== undefined) {
    newPin = sanitizeText_(metaInput.pin !== undefined ? metaInput.pin : '', 30);
    updates.pin = newPin;
    syncPinProperty_(newPin);
  }

  var keys = Object.keys(updates);
  var values = sheet.getDataRange().getValues();
  var keyToRow = {};
  for (var i = 1; i < values.length; i++) {
    var k = String(values[i][0] || '');
    if (k) keyToRow[k] = i + 1;
  }

  for (var j = 0; j < keys.length; j++) {
    var key = keys[j];
    var rowData = [key, updates[key], now, user];
    var targetRow = keyToRow[key] || (sheet.getLastRow() + 1);
    setPlainTextFormat_(sheet, targetRow, 2);
    sheet.getRange(targetRow, 1, 1, 4).setValues([rowData]);
  }

  var rev = bumpRev_();
  var fresh = readMeta_(ss);
  return {
    ok: true,
    rev: rev,
    meta: fresh.publicMeta,
    pinProtected: Boolean(fresh.pin)
  };
}

function handleUpsertSchedule_(ss, payload, user) {
  var item = payload.item || {};
  var force = Boolean(payload.force);
  var expectedVersion = payload.expectedVersion;
  var sheet = ss.getSheetByName(SHEET_SCHEDULE);
  var found = findRowById_(sheet, item.id);
  var now = nowIso_();

  if (found) {
    var existing = rowToSchedule_(found.row);
    if (!force && expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== existing.version) {
      return {
        ok: false,
        conflict: true,
        entity: 'schedule',
        latestItem: existing,
        rev: getRev_(),
        message: '다른 가족(' + (existing.updatedBy || '가족') + ')이 방금 수정했어요.'
      };
    }

    var updated = {
      id: existing.id,
      day: clampDay_(item.day !== undefined ? item.day : existing.day),
      time: formatSheetTime_(item.time !== undefined ? item.time : existing.time) || '10:00',
      category: sanitizeText_(item.category !== undefined ? item.category : existing.category, 20) || 'etc',
      status: item.status === 'candidate' ? 'candidate' : (item.status === 'confirmed' ? 'confirmed' : existing.status),
      title: sanitizeText_(item.title !== undefined ? item.title : existing.title, 100),
      place: sanitizeText_(item.place !== undefined ? item.place : existing.place, 120),
      mapUrl: sanitizeUrl_(item.mapUrl !== undefined ? item.mapUrl : existing.mapUrl),
      memo: sanitizeText_(item.memo !== undefined ? item.memo : existing.memo, 600),
      version: existing.version + 1,
      updatedAt: now,
      updatedBy: user
    };

    if (!updated.title) {
      return { ok: false, error: 'VALIDATION_ERROR', message: '일정 제목을 입력해 주세요.' };
    }

    setPlainTextFormat_(sheet, found.rowIndex, 3);
    sheet.getRange(found.rowIndex, 1, 1, HEADERS.Schedule.length).setValues([scheduleToRow_(updated)]);
    var rev = bumpRev_();
    return { ok: true, item: updated, rev: rev };
  }

  var created = {
    id: sanitizeText_(item.id || '', 64) || generateId_(),
    day: clampDay_(item.day || 1),
    time: formatSheetTime_(item.time || '10:00') || '10:00',
    category: sanitizeText_(item.category || 'tour', 20) || 'tour',
    status: item.status === 'candidate' ? 'candidate' : 'confirmed',
    title: sanitizeText_(item.title || '', 100),
    place: sanitizeText_(item.place || '', 120),
    mapUrl: sanitizeUrl_(item.mapUrl || ''),
    memo: sanitizeText_(item.memo || '', 600),
    version: 1,
    updatedAt: now,
    updatedBy: user
  };

  if (!created.title) {
    return { ok: false, error: 'VALIDATION_ERROR', message: '일정 제목을 입력해 주세요.' };
  }

  var nextRow = sheet.getLastRow() + 1;
  setPlainTextFormat_(sheet, nextRow, 3);
  sheet.getRange(nextRow, 1, 1, HEADERS.Schedule.length).setValues([scheduleToRow_(created)]);
  var newRev = bumpRev_();
  return { ok: true, item: created, rev: newRev };
}

function handleUpsertRestaurant_(ss, payload, user) {
  var item = payload.item || {};
  var force = Boolean(payload.force);
  var expectedVersion = payload.expectedVersion;
  var sheet = ss.getSheetByName(SHEET_RESTAURANTS);
  var found = findRowById_(sheet, item.id);
  var now = nowIso_();

  var tags = normalizeStringArray_(item.tags, 10, 30);

  if (found) {
    var existing = rowToRestaurant_(found.row);
    if (!force && expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== existing.version) {
      return {
        ok: false,
        conflict: true,
        entity: 'restaurant',
        latestItem: existing,
        rev: getRev_(),
        message: '다른 가족(' + (existing.updatedBy || '가족') + ')이 방금 수정했어요.'
      };
    }

    // 중요: 식당 정보 수정 시 기존의 votes 배열은 서버 값을 그대로 보존!
    var updated = {
      id: existing.id,
      slot: sanitizeText_(item.slot !== undefined ? item.slot : existing.slot, 30) || 'd1_lunch',
      name: sanitizeText_(item.name !== undefined ? item.name : existing.name, 100),
      menu: sanitizeText_(item.menu !== undefined ? item.menu : existing.menu, 150),
      price: sanitizeText_(item.price !== undefined ? item.price : existing.price, 60),
      tags: item.tags !== undefined ? tags : existing.tags,
      mapUrl: sanitizeUrl_(item.mapUrl !== undefined ? item.mapUrl : existing.mapUrl),
      memo: sanitizeText_(item.memo !== undefined ? item.memo : existing.memo, 600),
      votes: existing.votes,
      version: existing.version + 1,
      updatedAt: now,
      updatedBy: user
    };

    if (!updated.name) {
      return { ok: false, error: 'VALIDATION_ERROR', message: '식당 이름을 입력해 주세요.' };
    }

    sheet.getRange(found.rowIndex, 1, 1, HEADERS.Restaurants.length).setValues([restaurantToRow_(updated)]);
    var rev = bumpRev_();
    return { ok: true, item: updated, rev: rev };
  }

  var initialVotes = item.autoVote ? [user] : [];
  var created = {
    id: sanitizeText_(item.id || '', 64) || generateId_(),
    slot: sanitizeText_(item.slot || 'd1_lunch', 30) || 'd1_lunch',
    name: sanitizeText_(item.name || '', 100),
    menu: sanitizeText_(item.menu || '', 150),
    price: sanitizeText_(item.price || '', 60),
    tags: tags,
    mapUrl: sanitizeUrl_(item.mapUrl || ''),
    memo: sanitizeText_(item.memo || '', 600),
    votes: initialVotes,
    version: 1,
    updatedAt: now,
    updatedBy: user
  };

  if (!created.name) {
    return { ok: false, error: 'VALIDATION_ERROR', message: '식당 이름을 입력해 주세요.' };
  }

  sheet.appendRow(restaurantToRow_(created));
  var newRev = bumpRev_();
  return { ok: true, item: created, rev: newRev };
}

function handleToggleVote_(ss, id, user) {
  var sheet = ss.getSheetByName(SHEET_RESTAURANTS);
  var found = findRowById_(sheet, id);
  if (!found) {
    return { ok: false, error: 'NOT_FOUND', message: '해당 식당을 찾을 수 없습니다.' };
  }

  var existing = rowToRestaurant_(found.row);
  var votes = existing.votes.slice();
  var idx = votes.indexOf(user);
  var voted;
  if (idx >= 0) {
    votes.splice(idx, 1);
    voted = false;
  } else {
    votes.push(user);
    voted = true;
  }

  existing.votes = votes;
  existing.version = existing.version + 1;
  existing.updatedAt = nowIso_();
  existing.updatedBy = user;

  sheet.getRange(found.rowIndex, 1, 1, HEADERS.Restaurants.length).setValues([restaurantToRow_(existing)]);
  var rev = bumpRev_();
  return { ok: true, item: existing, voted: voted, rev: rev };
}

function handleUpsertChecklist_(ss, payload, user) {
  var item = payload.item || {};
  var force = Boolean(payload.force);
  var expectedVersion = payload.expectedVersion;
  var sheet = ss.getSheetByName(SHEET_CHECKLIST);
  var found = findRowById_(sheet, item.id);
  var now = nowIso_();

  if (found) {
    var existing = rowToChecklist_(found.row);
    if (!force && expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== existing.version) {
      return {
        ok: false,
        conflict: true,
        entity: 'checklist',
        latestItem: existing,
        rev: getRev_(),
        message: '다른 가족(' + (existing.updatedBy || '가족') + ')이 방금 수정했어요.'
      };
    }

    var nextChecked = item.checked !== undefined ? Boolean(item.checked) : existing.checked;
    var nextCheckedBy = existing.checkedBy;
    if (item.checked !== undefined && Boolean(item.checked) !== existing.checked) {
      nextCheckedBy = nextChecked ? user : '';
    }

    var updated = {
      id: existing.id,
      category: sanitizeText_(item.category !== undefined ? item.category : existing.category, 30) || 'memo',
      text: sanitizeText_(item.text !== undefined ? item.text : existing.text, 500),
      checked: nextChecked,
      checkedBy: nextCheckedBy,
      version: existing.version + 1,
      updatedAt: now,
      updatedBy: user
    };

    if (!updated.text) {
      return { ok: false, error: 'VALIDATION_ERROR', message: '메모 내용을 입력해 주세요.' };
    }

    sheet.getRange(found.rowIndex, 1, 1, HEADERS.Checklist.length).setValues([checklistToRow_(updated)]);
    var rev = bumpRev_();
    return { ok: true, item: updated, rev: rev };
  }

  var checked = Boolean(item.checked);
  var created = {
    id: sanitizeText_(item.id || '', 64) || generateId_(),
    category: sanitizeText_(item.category || 'memo', 30) || 'memo',
    text: sanitizeText_(item.text || '', 500),
    checked: checked,
    checkedBy: checked ? user : '',
    version: 1,
    updatedAt: now,
    updatedBy: user
  };

  if (!created.text) {
    return { ok: false, error: 'VALIDATION_ERROR', message: '메모 내용을 입력해 주세요.' };
  }

  sheet.appendRow(checklistToRow_(created));
  var newRev = bumpRev_();
  return { ok: true, item: created, rev: newRev };
}

function handleToggleChecklist_(ss, payload, user) {
  var sheet = ss.getSheetByName(SHEET_CHECKLIST);
  var found = findRowById_(sheet, payload.id);
  if (!found) {
    return { ok: false, error: 'NOT_FOUND', message: '해당 항목을 찾을 수 없습니다.' };
  }

  var existing = rowToChecklist_(found.row);
  var nextChecked = payload.checked !== undefined ? Boolean(payload.checked) : !existing.checked;
  existing.checked = nextChecked;
  existing.checkedBy = nextChecked ? user : '';
  existing.version = existing.version + 1;
  existing.updatedAt = nowIso_();
  existing.updatedBy = user;

  sheet.getRange(found.rowIndex, 1, 1, HEADERS.Checklist.length).setValues([checklistToRow_(existing)]);
  var rev = bumpRev_();
  return { ok: true, item: existing, rev: rev };
}

function handlePromoteRestaurant_(ss, payload, user) {
  var restSheet = ss.getSheetByName(SHEET_RESTAURANTS);
  var found = findRowById_(restSheet, payload.restaurantId);
  if (!found) {
    return { ok: false, error: 'NOT_FOUND', message: '식당 정보를 찾을 수 없습니다.' };
  }

  var rest = rowToRestaurant_(found.row);
  var slotInfo = SLOT_DEFAULTS[rest.slot] || { day: 1, time: '12:30', label: '식사' };
  var day = clampDay_(payload.day !== undefined ? payload.day : slotInfo.day);
  var time = sanitizeText_(payload.time || slotInfo.time, 10) || slotInfo.time;
  var category = rest.slot === 'cafe' ? 'cafe' : 'meal';
  var title = sanitizeText_(payload.title || (slotInfo.label + ' - ' + rest.name), 100);

  var memoParts = [];
  if (rest.menu) memoParts.push('대표메뉴: ' + rest.menu);
  if (rest.price) memoParts.push('가격대: ' + rest.price);
  if (rest.tags && rest.tags.length > 0) memoParts.push('특징: ' + rest.tags.join(', '));
  if (rest.memo) memoParts.push(rest.memo);
  if (rest.votes && rest.votes.length > 0) memoParts.push('투표 ' + rest.votes.length + '표 (' + rest.votes.join(', ') + ')');

  var schedulePayload = {
    item: {
      day: day,
      time: time,
      category: category,
      status: 'confirmed',
      title: title,
      place: rest.name,
      mapUrl: rest.mapUrl,
      memo: payload.memo !== undefined ? payload.memo : memoParts.join(' / ')
    }
  };

  return handleUpsertSchedule_(ss, schedulePayload, user);
}

function handleDeleteById_(ss, sheetName, id) {
  if (!id) {
    return { ok: false, error: 'VALIDATION_ERROR', message: '삭제할 항목 ID가 없습니다.' };
  }
  var sheet = ss.getSheetByName(sheetName);
  var found = findRowById_(sheet, id);
  if (!found) {
    // 이미 다른 가족이 삭제한 경우 멱등하게 성공 처리
    return { ok: true, deletedId: String(id), alreadyDeleted: true, rev: getRev_() };
  }

  sheet.deleteRow(found.rowIndex);
  var rev = bumpRev_();
  return { ok: true, deletedId: String(id), rev: rev };
}

/* ===========================
 * Sheet Helpers & Mappers
 * =========================== */

function ensureSheets_(ss) {
  var names = [SHEET_META, SHEET_SCHEDULE, SHEET_RESTAURANTS, SHEET_CHECKLIST];
  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    var sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
    }
    var headers = HEADERS[name];
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(headers);
      try {
        sheet.setFrozenRows(1);
        sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      } catch (e) {
        // 테스트 환경 또는 스타일 제한 시 무시
      }
    }
  }
}

function findRowById_(sheet, id) {
  if (!id) return null;
  var target = String(id);
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]) === target) {
      return { rowIndex: i + 1, row: values[i] };
    }
  }
  return null;
}

function readMeta_(ss) {
  var sheet = ss.getSheetByName(SHEET_META);
  var values = sheet.getDataRange().getValues();
  var map = {};
  var latestUpdatedAt = '';
  var latestUpdatedBy = '';

  for (var i = 1; i < values.length; i++) {
    var k = String(values[i][0] || '');
    if (!k) continue;
    var rawVal = values[i][1];
    if (k === 'startDate') {
      map[k] = formatSheetDate_(rawVal);
    } else {
      map[k] = rawVal !== undefined && rawVal !== null ? String(rawVal) : '';
    }
    var uAt = String(values[i][2] || '');
    if (uAt && uAt >= latestUpdatedAt) {
      latestUpdatedAt = uAt;
      latestUpdatedBy = String(values[i][3] || '');
    }
  }

  var publicMeta = {
    title: map.title || '우리 가족 여행',
    startDate: map.startDate || '',
    notice: map.notice || '',
    updatedAt: latestUpdatedAt,
    updatedBy: latestUpdatedBy
  };
  if (map.days !== undefined && map.days !== '') {
    publicMeta.days = clampDay_(map.days);
  }

  return {
    pin: map.pin || '',
    publicMeta: publicMeta
  };
}

function readSchedule_(ss) {
  var sheet = ss.getSheetByName(SHEET_SCHEDULE);
  var values = sheet.getDataRange().getValues();
  var list = [];
  for (var i = 1; i < values.length; i++) {
    if (!values[i][0]) continue;
    list.push(rowToSchedule_(values[i]));
  }
  return list;
}

function readRestaurants_(ss) {
  var sheet = ss.getSheetByName(SHEET_RESTAURANTS);
  var values = sheet.getDataRange().getValues();
  var list = [];
  for (var i = 1; i < values.length; i++) {
    if (!values[i][0]) continue;
    list.push(rowToRestaurant_(values[i]));
  }
  return list;
}

function readChecklist_(ss) {
  var sheet = ss.getSheetByName(SHEET_CHECKLIST);
  var values = sheet.getDataRange().getValues();
  var list = [];
  for (var i = 1; i < values.length; i++) {
    if (!values[i][0]) continue;
    list.push(rowToChecklist_(values[i]));
  }
  return list;
}

function rowToSchedule_(row) {
  return {
    id: String(row[0] || ''),
    day: clampDay_(row[1]),
    time: formatSheetTime_(row[2]) || '10:00',
    category: String(row[3] || 'etc'),
    status: String(row[4] || 'confirmed') === 'candidate' ? 'candidate' : 'confirmed',
    title: String(row[5] || ''),
    place: String(row[6] || ''),
    mapUrl: String(row[7] || ''),
    memo: String(row[8] || ''),
    version: Math.max(1, Number(row[9]) || 1),
    updatedAt: String(row[10] || ''),
    updatedBy: String(row[11] || '')
  };
}

function setPlainTextFormat_(sheet, rowIndex, colIndex) {
  try {
    var range = sheet.getRange(rowIndex, colIndex, 1, 1);
    if (range && range.setNumberFormat) {
      range.setNumberFormat('@');
    }
  } catch (e) {
    // 테스트 환경 무시
  }
}

function getScriptTimeZone_() {
  try {
    if (typeof Session !== 'undefined' && Session.getScriptTimeZone) {
      return Session.getScriptTimeZone();
    }
  } catch (e) {}
  return 'Asia/Seoul';
}

function formatSheetTime_(val) {
  if (val === undefined || val === null || val === '') return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    if (typeof Utilities !== 'undefined' && Utilities.formatDate) {
      return Utilities.formatDate(val, getScriptTimeZone_(), 'HH:mm');
    }
    var hh = String(val.getHours());
    var mm = String(val.getMinutes());
    return (hh.length < 2 ? '0' + hh : hh) + ':' + (mm.length < 2 ? '0' + mm : mm);
  }
  var s = String(val).trim().replace(/^'/, '');
  if (!s) return '';
  var simple = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (simple) {
    var h = Number(simple[1]);
    var m = Number(simple[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
    }
  }
  var dateStr = s.match(/\b\d{4}\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*(?:GMT|UTC)/i);
  if (dateStr) {
    var dh = Number(dateStr[1]);
    var dm = Number(dateStr[2]);
    if (dh >= 0 && dh <= 23 && dm >= 0 && dm <= 59) {
      return (dh < 10 ? '0' : '') + dh + ':' + (dm < 10 ? '0' : '') + dm;
    }
  }
  return s;
}

function formatSheetDate_(val) {
  if (val === undefined || val === null || val === '') return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    if (typeof Utilities !== 'undefined' && Utilities.formatDate) {
      return Utilities.formatDate(val, getScriptTimeZone_(), 'yyyy-MM-dd');
    }
    var y = val.getFullYear();
    var mo = val.getMonth() + 1;
    var d = val.getDate();
    return y + '-' + (mo < 10 ? '0' : '') + mo + '-' + (d < 10 ? '0' : '') + d;
  }
  var s = String(val).trim().replace(/^'/, '');
  var simple = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
  if (simple) {
    return simple[1] + '-' + (Number(simple[2]) < 10 ? '0' : '') + Number(simple[2]) + '-' + (Number(simple[3]) < 10 ? '0' : '') + Number(simple[3]);
  }
  var months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  var jsDate = s.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\s+(\d{4})\b/i);
  if (jsDate) {
    var mNum = months[jsDate[1].toLowerCase()];
    if (mNum) {
      return jsDate[3] + '-' + (mNum < 10 ? '0' : '') + mNum + '-' + (Number(jsDate[2]) < 10 ? '0' : '') + Number(jsDate[2]);
    }
  }
  return s;
}

function scheduleToRow_(item) {
  return [
    item.id,
    item.day,
    item.time,
    item.category,
    item.status,
    item.title,
    item.place,
    item.mapUrl,
    item.memo,
    item.version,
    item.updatedAt,
    item.updatedBy
  ];
}

function rowToRestaurant_(row) {
  return {
    id: String(row[0] || ''),
    slot: String(row[1] || 'd1_lunch'),
    name: String(row[2] || ''),
    menu: String(row[3] || ''),
    price: String(row[4] || ''),
    tags: parseJsonArray_(row[5]),
    mapUrl: String(row[6] || ''),
    memo: String(row[7] || ''),
    votes: parseJsonArray_(row[8]),
    version: Math.max(1, Number(row[9]) || 1),
    updatedAt: String(row[10] || ''),
    updatedBy: String(row[11] || '')
  };
}

function restaurantToRow_(item) {
  return [
    item.id,
    item.slot,
    item.name,
    item.menu,
    item.price,
    JSON.stringify(item.tags || []),
    item.mapUrl,
    item.memo,
    JSON.stringify(item.votes || []),
    item.version,
    item.updatedAt,
    item.updatedBy
  ];
}

function rowToChecklist_(row) {
  var rawChecked = row[3];
  var checked = rawChecked === true || String(rawChecked).toLowerCase() === 'true';
  return {
    id: String(row[0] || ''),
    category: String(row[1] || 'memo'),
    text: String(row[2] || ''),
    checked: checked,
    checkedBy: String(row[4] || ''),
    version: Math.max(1, Number(row[5]) || 1),
    updatedAt: String(row[6] || ''),
    updatedBy: String(row[7] || '')
  };
}

function checklistToRow_(item) {
  return [
    item.id,
    item.category,
    item.text,
    Boolean(item.checked),
    item.checkedBy || '',
    item.version,
    item.updatedAt,
    item.updatedBy
  ];
}

/* ===========================
 * Rev, PIN & Presence Helpers
 * =========================== */

function getRev_() {
  var props = PropertiesService.getScriptProperties();
  var val = props.getProperty(PROP_REV);
  var num = Number(val);
  return isNaN(num) || num < 0 ? 0 : num;
}

function bumpRev_() {
  var props = PropertiesService.getScriptProperties();
  var next = getRev_() + 1;
  props.setProperty(PROP_REV, String(next));
  return next;
}

function syncPinProperty_(pin) {
  var props = PropertiesService.getScriptProperties();
  props.setProperty(PROP_PIN, pin || '');
  props.setProperty(PROP_PIN_LOADED, '1');
}

function getStoredPinFast_(ss) {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty(PROP_PIN_LOADED) === '1') {
    return props.getProperty(PROP_PIN) || '';
  }
  ensureSheets_(ss);
  var meta = readMeta_(ss);
  syncPinProperty_(meta.pin);
  return meta.pin;
}

function verifyPin_(ss, providedPin) {
  var storedPin = getStoredPinFast_(ss);
  return checkPinMatch_(storedPin, providedPin);
}

function checkPinMatch_(storedPin, providedPin) {
  if (!storedPin) return null;
  var provided = String(providedPin || '').trim();
  if (!provided) {
    return {
      ok: false,
      pinRequired: true,
      error: 'PIN_REQUIRED',
      message: '가족 비밀번호(PIN)를 입력해 주세요.'
    };
  }
  if (provided !== String(storedPin).trim()) {
    return {
      ok: false,
      pinRequired: true,
      error: 'PIN_INVALID',
      message: '가족 비밀번호(PIN)가 일치하지 않습니다.'
    };
  }
  return null;
}

function touchPresence_(user) {
  var cache = CacheService.getScriptCache();
  var now = Date.now();
  var map = {};
  try {
    var raw = cache.get(CACHE_PRESENCE);
    if (raw) {
      map = JSON.parse(raw) || {};
    }
  } catch (e) {
    map = {};
  }

  var cleaned = {};
  var keys = Object.keys(map);
  for (var i = 0; i < keys.length; i++) {
    var name = keys[i];
    var ts = Number(map[name]) || 0;
    if (now - ts <= PRESENCE_TTL_MS) {
      cleaned[name] = ts;
    }
  }

  if (user) {
    cleaned[user] = now;
  }

  try {
    cache.put(CACHE_PRESENCE, JSON.stringify(cleaned), 120);
  } catch (e2) {
    // ignore cache error
  }

  return Object.keys(cleaned).sort();
}

/* ===========================
 * Utilities
 * =========================== */

function generateId_() {
  if (typeof Utilities !== 'undefined' && Utilities.getUuid) {
    return Utilities.getUuid();
  }
  return 'id_' + Date.now() + '_' + Math.floor(Math.random() * 1000000);
}

function nowIso_() {
  return new Date().toISOString();
}

function clampDay_(d) {
  var n = Math.round(Number(d));
  if (isNaN(n) || n < 1) return 1;
  if (n > 14) return 14;
  return n;
}

function sanitizeText_(val, maxLen) {
  var s = String(val === undefined || val === null ? '' : val).trim();
  if (maxLen && s.length > maxLen) {
    return s.slice(0, maxLen);
  }
  return s;
}

function sanitizeUrl_(val) {
  var s = sanitizeText_(val, 500);
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function parseJsonArray_(val) {
  if (Array.isArray(val)) return val.map(String);
  var s = String(val || '').trim();
  if (!s) return [];
  try {
    var parsed = JSON.parse(s);
    if (Array.isArray(parsed)) {
      return parsed.map(function (x) { return String(x); }).filter(Boolean);
    }
  } catch (e) {
    // fallback: comma-separated
    return s.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
  }
  return [];
}

function normalizeStringArray_(arr, maxItems, maxLen) {
  if (!Array.isArray(arr)) return [];
  var out = [];
  var seen = {};
  for (var i = 0; i < arr.length && out.length < (maxItems || 10); i++) {
    var s = sanitizeText_(arr[i], maxLen || 30);
    if (s && !seen[s]) {
      seen[s] = true;
      out.push(s);
    }
  }
  return out;
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
