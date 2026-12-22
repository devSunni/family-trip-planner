/**
 * 상수, 카테고리, 식사 슬롯, 날짜/지도 유틸리티, 2박 3일 한국 가족여행 샘플 데이터
 */

export const DEFAULT_USER_NAME = '가족';

/**
 * 추후 가족 공용 Google Apps Script 웹 앱 URL(/exec)이 확정되면 여기에 입력해 두면
 * 별도 설정이나 해시(#api=...) 없이도 모든 가족이 바로 공용 시트에 자동 연결됩니다.
 */
export const DEFAULT_API_URL = 'https://script.google.com/macros/s/AKfycbzGg_DWhj-eK_NORDbk58CLrlhjQoMq-9bDKQggdCJSmsnAx70g7WxNbupvbSCmfgdaoQ/exec';

export const QUICK_NICKNAMES = ['아빠', '엄마', '우리집', '큰집', '작은집', '민수네', '지영네'];

export const TIME_PRESETS = ['08:30', '10:00', '12:00', '15:00', '18:30', '20:00'];

export const SCHEDULE_CATEGORIES = [
  { id: 'move', label: '이동', icon: '🚗' },
  { id: 'tour', label: '관광', icon: '🏖️' },
  { id: 'meal', label: '식사', icon: '🍽️' },
  { id: 'stay', label: '숙소', icon: '🏨' },
  { id: 'cafe', label: '카페', icon: '☕' },
  { id: 'etc', label: '기타', icon: '📌' }
];

export const PLACE_CATEGORIES = [
  { id: 'all', label: '전체', short: '전체', icon: '📋', scheduleCategory: 'tour', defaultTime: '10:00' },
  { id: 'place_food', label: '식당', short: '식당', icon: '🍽️', scheduleCategory: 'meal', defaultTime: '12:30' },
  { id: 'place_cafe', label: '카페·간식', short: '카페·간식', icon: '☕', scheduleCategory: 'cafe', defaultTime: '15:00' },
  { id: 'place_tour', label: '관광·여행', short: '관광·여행', icon: '🏖️', scheduleCategory: 'tour', defaultTime: '10:00' },
  { id: 'place_stay', label: '숙소', short: '숙소', icon: '🏨', scheduleCategory: 'stay', defaultTime: '15:00' },
  { id: 'place_etc', label: '기타', short: '기타', icon: '📌', scheduleCategory: 'etc', defaultTime: '10:00' }
];

export const MEAL_SLOTS = [
  { id: 'all', label: '전체', short: '전체' },
  { id: 'd1_lunch', label: '1일차 점심', short: '1일 점심', day: 1, time: '12:30' },
  { id: 'd1_dinner', label: '1일차 저녁', short: '1일 저녁', day: 1, time: '18:30' },
  { id: 'd2_breakfast', label: '2일차 아침', short: '2일 아침', day: 2, time: '08:30' },
  { id: 'd2_lunch', label: '2일차 점심', short: '2일 점심', day: 2, time: '12:30' },
  { id: 'd2_dinner', label: '2일차 저녁', short: '2일 저녁', day: 2, time: '18:30' },
  { id: 'd3_breakfast', label: '3일차 아침', short: '3일 아침', day: 3, time: '08:30' },
  { id: 'd3_lunch', label: '3일차 점심', short: '3일 점심', day: 3, time: '12:30' },
  { id: 'cafe', label: '카페/간식', short: '카페/간식', day: 1, time: '15:00' }
];

const LEGACY_FOOD_SLOTS = new Set([
  'place_food',
  'd1_lunch',
  'd1_dinner',
  'd2_breakfast',
  'd2_lunch',
  'd2_dinner',
  'd3_breakfast',
  'd3_lunch'
]);

const PLACE_CATEGORY_ORDER = {
  place_food: 1,
  place_cafe: 2,
  place_tour: 3,
  place_stay: 4,
  place_etc: 5
};

/**
 * 기존 Restaurants 시트의 slot(mealSlot) 값을 장소 대분류로 100% 호환 매핑
 */
export function getPlaceCategoryGroup(slot) {
  const s = String(slot || '').trim();
  if (LEGACY_FOOD_SLOTS.has(s)) return 'place_food';
  if (s === 'place_cafe' || s === 'cafe') return 'place_cafe';
  if (s === 'place_tour') return 'place_tour';
  if (s === 'place_stay') return 'place_stay';
  if (s === 'place_etc') return 'place_etc';
  return 'place_food';
}

export function getPlaceCategoryOrder(slot) {
  return PLACE_CATEGORY_ORDER[getPlaceCategoryGroup(slot)] || 99;
}

export function getPlaceCategoryMeta(slot) {
  const group = getPlaceCategoryGroup(slot);
  return PLACE_CATEGORIES.find((c) => c.id === group) || PLACE_CATEGORIES[PLACE_CATEGORIES.length - 1];
}

export function getPlaceDisplayBadge(slot) {
  const s = String(slot || '').trim();
  const cat = getPlaceCategoryMeta(s);
  const legacyMeal = MEAL_SLOTS.find((m) => m.id === s && m.id !== 'all' && m.id !== 'cafe');
  if (legacyMeal) {
    return `${cat.icon} ${legacyMeal.label}`;
  }
  return `${cat.icon} ${cat.label}`;
}

/**
 * 장소가 현재 일정(schedule)에 어느 일차로 이미 반영되어 있는지 탐색
 */
export function getScheduledDaysForPlace(place, scheduleList) {
  if (!place || !Array.isArray(scheduleList) || scheduleList.length === 0) return [];
  const placeName = String(place.name || '').trim().toLowerCase();
  const placeUrl = cleanDirectUrl(place.mapUrl);
  const days = new Set();

  for (const item of scheduleList) {
    const schUrl = cleanDirectUrl(item.mapUrl);
    if (placeUrl && schUrl && placeUrl === schUrl) {
      days.add(Number(item.day) || 1);
      continue;
    }
    if (placeName.length >= 2) {
      const schPlace = String(item.place || '').trim().toLowerCase();
      const schTitle = String(item.title || '').trim().toLowerCase();
      if (
        (schPlace && (schPlace === placeName || schPlace.includes(placeName) || placeName.includes(schPlace))) ||
        (schTitle && (schTitle === placeName || schTitle.includes(placeName)))
      ) {
        days.add(Number(item.day) || 1);
      }
    }
  }
  return Array.from(days).sort((a, b) => a - b);
}

/**
 * 장소 카드에서 '일정에 반영' 클릭 시 일정 추가 모달에 자동 채울 초기값 생성
 */
export function buildScheduleDraftFromPlace(place, defaultDay = 1) {
  const catMeta = getPlaceCategoryMeta(place.slot);
  const legacyMeal = MEAL_SLOTS.find((m) => m.id === place.slot && m.day);
  const day = legacyMeal ? legacyMeal.day : (Number(defaultDay) || 1);
  const time = legacyMeal ? legacyMeal.time : catMeta.defaultTime;

  const memoParts = [];
  if (place.menu) memoParts.push(`메뉴/특징: ${place.menu}`);
  if (place.price) memoParts.push(`가격: ${place.price}`);
  if (Array.isArray(place.tags) && place.tags.length > 0) memoParts.push(`#${place.tags.join(' #')}`);
  if (place.memo) memoParts.push(place.memo);

  return {
    day,
    time,
    category: catMeta.scheduleCategory,
    status: 'confirmed',
    title: place.name || '',
    place: place.name || '',
    mapUrl: cleanDirectUrl(place.mapUrl || ''),
    memo: memoParts.join('\n')
  };
}

export const RESTAURANT_TAG_PRESETS = [
  '아이동반 좋음',
  '주차 가능',
  '예약 필수',
  '룸/단체석',
  '웨이팅 있음',
  '오션뷰'
];

export const CHECKLIST_CATEGORIES = [
  { id: 'all', label: '전체', icon: '📋' },
  { id: 'stay', label: '숙소/예약', icon: '🏨' },
  { id: 'packing', label: '준비물', icon: '🎒' },
  { id: 'car', label: '차량/이동', icon: '🚗' },
  { id: 'budget', label: '회비/정산', icon: '💰' },
  { id: 'memo', label: '자유 메모', icon: '💬' }
];

const KOREAN_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const ENGLISH_MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
};

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Google Sheets Date 문자열 / ISO 문자열 / "6:00" / "17:00:00" 등을 모두 "HH:MM"으로 정규화
 * 예: "Sat Dec 30 1899 17:00:00 GMT+0827 (한국 표준시)" -> "17:00"
 * 예: "1899-12-30T08:32:08.000Z" -> "17:00" (Asia/Seoul 1899년 오프셋 GMT+08:27:52 반영)
 */
export function normalizeTime(value) {
  if (value === undefined || value === null) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatDateObjToKstTime(value);
  }
  const s = String(value).trim().replace(/^'/, '');
  if (!s) return '';

  // 1) 이미 HH:MM 또는 H:MM 또는 HH:MM:SS 형식
  const simple = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (simple) {
    const h = Number(simple[1]);
    const m = Number(simple[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${pad2(h)}:${pad2(m)}`;
    }
    return '';
  }

  // 2) JS/Apps Script Date.toString() 문자열: "Sat Dec 30 1899 17:00:00 GMT+0827 (한국 표준시)"
  // 문자열 안에 이미 현지 시:분이 들어 있으므로 타임존 변환 없이 직접 추출
  const dateStrMatch = s.match(/\b\d{4}\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*(?:GMT|UTC)/i);
  if (dateStrMatch) {
    const h = Number(dateStrMatch[1]);
    const m = Number(dateStrMatch[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${pad2(h)}:${pad2(m)}`;
    }
  }

  // 3) UTC ISO 문자열 (예: "1899-12-30T08:32:08.000Z") -> Asia/Seoul 기준 시·분 추출
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z$/i.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      return formatDateObjToKstTime(d);
    }
  }

  // 4) 오프셋 포함 또는 로컬 ISO 문자열 (예: "1899-12-30T17:00:00+09:00")
  const isoLocalMatch = s.match(/^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})/);
  if (isoLocalMatch) {
    const h = Number(isoLocalMatch[1]);
    const m = Number(isoLocalMatch[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${pad2(h)}:${pad2(m)}`;
    }
  }

  // 5) 기타 Date 문자열에서 1899 또는 GMT가 포함된 경우 시:분 보조 추출
  if (/1899|GMT|UTC/i.test(s)) {
    const fallbackHm = s.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\b/);
    if (fallbackHm) {
      const h = Number(fallbackHm[1]);
      const m = Number(fallbackHm[2]);
      if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        return `${pad2(h)}:${pad2(m)}`;
      }
    }
  }

  return '';
}

function formatDateObjToKstTime(date) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Seoul',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(date);
    const h = parts.find((p) => p.type === 'hour')?.value;
    const m = parts.find((p) => p.type === 'minute')?.value;
    if (h !== undefined && m !== undefined) {
      return `${h === '24' ? '00' : h.padStart(2, '0')}:${m.padStart(2, '0')}`;
    }
  } catch {
    // fallback to local time
  }
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Google Sheets Date 문자열 / ISO / YYYY.MM.DD 등을 "YYYY-MM-DD"로 정규화
 * 예: "Fri May 01 2026 00:00:00 GMT+0900 (한국 표준시)" -> "2026-05-01"
 */
export function normalizeDate(value) {
  if (value === undefined || value === null) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatDateObjToKstDate(value);
  }
  const s = String(value).trim().replace(/^'/, '');
  if (!s) return '';

  // 1) YYYY-MM-DD, YYYY.MM.DD, YYYY/MM/DD
  const simple = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
  if (simple) {
    return `${simple[1]}-${pad2(simple[2])}-${pad2(simple[3])}`;
  }

  // 2) JS/Apps Script Date 문자열: "Fri May 01 2026 00:00:00 GMT+0900..."
  const jsDateMatch = s.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\s+(\d{4})\b/i);
  if (jsDateMatch) {
    const month = ENGLISH_MONTHS[jsDateMatch[1].toLowerCase()];
    if (month) {
      return `${jsDateMatch[3]}-${pad2(month)}-${pad2(jsDateMatch[2])}`;
    }
  }

  // 3) UTC ISO 문자열 -> Asia/Seoul 기준 날짜 추출
  if (/^\d{4}-\d{2}-\d{2}T.*Z$/i.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      return formatDateObjToKstDate(d);
    }
  }

  // 4) 일반 ISO 문자열 앞부분 YYYY-MM-DD 추출
  const isoPrefix = s.match(/^(\d{4})-(\d{2})-(\d{2})T/);
  if (isoPrefix) {
    return `${isoPrefix[1]}-${isoPrefix[2]}-${isoPrefix[3]}`;
  }

  return '';
}

function formatDateObjToKstDate(date) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback
  }
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function getCategoryMeta(id) {
  return SCHEDULE_CATEGORIES.find((c) => c.id === id) || SCHEDULE_CATEGORIES[SCHEDULE_CATEGORIES.length - 1];
}

export function getSlotMeta(id) {
  return MEAL_SLOTS.find((s) => s.id === id) || { id: 'd1_lunch', label: '1일차 점심', short: '1일 점심', day: 1, time: '12:30' };
}

export function getChecklistCategoryMeta(id) {
  return CHECKLIST_CATEGORIES.find((c) => c.id === id) || CHECKLIST_CATEGORIES[CHECKLIST_CATEGORIES.length - 1];
}

/**
 * 시작일(YYYY-MM-DD)과 일차(1,2,3)로 한국어 라벨 생성
 * 예: "1일차 (금) 5/1"
 */
export function formatDayLabel(startDateStr, dayNum) {
  const day = Number(dayNum) || 1;
  const normalized = normalizeDate(startDateStr);
  if (!normalized) {
    return `${day}일차`;
  }
  const [y, m, d] = normalized.split('-').map(Number);
  const date = new Date(y, m - 1, d + (day - 1));
  if (Number.isNaN(date.getTime())) {
    return `${day}일차`;
  }
  const weekday = KOREAN_WEEKDAYS[date.getDay()];
  return `${day}일차 (${date.getMonth() + 1}/${date.getDate()} ${weekday})`;
}

export function formatTripDateRange(startDateStr) {
  const normalized = normalizeDate(startDateStr);
  if (!normalized) {
    return '날짜 미정 · 2박 3일';
  }
  const [y, m, d] = normalized.split('-').map(Number);
  const start = new Date(y, m - 1, d);
  const end = new Date(y, m - 1, d + 2);
  if (Number.isNaN(start.getTime())) return '날짜 미정 · 2박 3일';
  const sW = KOREAN_WEEKDAYS[start.getDay()];
  const eW = KOREAN_WEEKDAYS[end.getDay()];
  return `${start.getFullYear()}.${start.getMonth() + 1}.${start.getDate()}(${sW}) ~ ${end.getMonth() + 1}.${end.getDate()}(${eW}) · 2박 3일`;
}

function cleanDirectUrl(raw) {
  const m = String(raw || '').trim().match(/https?:\/\/[^\s<>"'`]+/i);
  return m ? m[0].replace(/[),.;]+$/, '') : '';
}

export function isDirectNaverUrl(url) {
  const clean = cleanDirectUrl(url);
  return Boolean(clean && /naver\.me|map\.naver\.com/i.test(clean));
}

export function isDirectKakaoUrl(url) {
  const clean = cleanDirectUrl(url);
  return Boolean(clean && /kko\.to|map\.kakao\.com|place\.map\.kakao\.com/i.test(clean));
}

export function buildNaverMapUrl(query, directUrl) {
  const clean = cleanDirectUrl(directUrl);
  if (clean && /naver\.me|map\.naver\.com/i.test(clean)) {
    return clean;
  }
  return `https://map.naver.com/p/search/${encodeURIComponent(query || '')}`;
}

export function buildKakaoMapUrl(query, directUrl) {
  const clean = cleanDirectUrl(directUrl);
  if (clean && /kko\.to|map\.kakao\.com|place\.map\.kakao\.com/i.test(clean)) {
    return clean;
  }
  return `https://map.kakao.com/?q=${encodeURIComponent(query || '')}`;
}

export function getNextFridayDateStr() {
  const now = new Date();
  const dayOfWeek = now.getDay();
  const diff = (5 - dayOfWeek + 7) % 7 || 7;
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
  const yyyy = target.getFullYear();
  const mm = String(target.getMonth() + 1).padStart(2, '0');
  const dd = String(target.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function createInitialData() {
  return {
    meta: {
      title: '우리 가족 2박 3일 여행',
      startDate: '',
      notice: '',
      updatedAt: '',
      updatedBy: ''
    },
    schedule: [],
    restaurants: [],
    checklist: []
  };
}

// 하위 호환용 별칭 (빈 초기 상태 반환)
export const createSampleData = createInitialData;
