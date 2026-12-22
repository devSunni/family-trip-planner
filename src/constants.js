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
  if (!startDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(startDateStr)) {
    return `${day}일차`;
  }
  const [y, m, d] = startDateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d + (day - 1));
  if (Number.isNaN(date.getTime())) {
    return `${day}일차`;
  }
  const weekday = KOREAN_WEEKDAYS[date.getDay()];
  return `${day}일차 (${weekday}) ${date.getMonth() + 1}/${date.getDate()}`;
}

export function formatTripDateRange(startDateStr) {
  if (!startDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(startDateStr)) {
    return '날짜 미정 · 2박 3일';
  }
  const [y, m, d] = startDateStr.split('-').map(Number);
  const start = new Date(y, m - 1, d);
  const end = new Date(y, m - 1, d + 2);
  if (Number.isNaN(start.getTime())) return '날짜 미정 · 2박 3일';
  const sW = KOREAN_WEEKDAYS[start.getDay()];
  const eW = KOREAN_WEEKDAYS[end.getDay()];
  return `${start.getFullYear()}.${start.getMonth() + 1}.${start.getDate()}(${sW}) ~ ${end.getMonth() + 1}.${end.getDate()}(${eW}) · 2박 3일`;
}

export function buildNaverMapUrl(query, directUrl) {
  if (directUrl && /naver\.me|map\.naver\.com/i.test(directUrl)) {
    return directUrl;
  }
  return `https://map.naver.com/p/search/${encodeURIComponent(query || '')}`;
}

export function buildKakaoMapUrl(query, directUrl) {
  if (directUrl && /kko\.to|map\.kakao\.com|place\.map\.kakao\.com/i.test(directUrl)) {
    return directUrl;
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
