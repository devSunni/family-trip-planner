/**
 * 상수, 카테고리, 식사 슬롯, 날짜/지도 유틸리티, 2박 3일 한국 가족여행 샘플 데이터
 */

export const DEFAULT_USER_NAME = '가족';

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

export function createSampleData() {
  const startDate = getNextFridayDateStr();
  const now = new Date().toISOString();
  return {
    meta: {
      title: '강릉·속초 2박 3일 가족 여행',
      startDate,
      notice: '출발 전날까지 식당 투표 마감! 아이들 간식·수영복 꼭 챙겨요 😊',
      updatedAt: now,
      updatedBy: '아빠'
    },
    schedule: [
      {
        id: 'sample-sch-1',
        day: 1,
        time: '09:00',
        category: 'move',
        status: 'confirmed',
        title: '서울 출발 → 강릉 이동',
        place: '가평휴게소(춘천방향)',
        mapUrl: '',
        memo: '휴게소에서 10시 30분쯤 만나서 커피 한 잔 후 함께 출발',
        version: 1,
        updatedAt: now,
        updatedBy: '아빠'
      },
      {
        id: 'sample-sch-2',
        day: 1,
        time: '12:30',
        category: 'meal',
        status: 'confirmed',
        title: '1일차 점심 - 초당순두부',
        place: '강릉 초당순두부마을',
        mapUrl: '',
        memo: '아이들은 하얀 순두부, 어른들은 짬뽕순두부!',
        version: 1,
        updatedAt: now,
        updatedBy: '엄마'
      },
      {
        id: 'sample-sch-3',
        day: 1,
        time: '15:00',
        category: 'stay',
        status: 'confirmed',
        title: '리조트 체크인 & 휴식',
        place: '경포대 해변 리조트',
        mapUrl: '',
        memo: '오션뷰 2객실 붙은 방으로 요청 완료',
        version: 1,
        updatedAt: now,
        updatedBy: '민수네'
      },
      {
        id: 'sample-sch-4',
        day: 1,
        time: '16:30',
        category: 'tour',
        status: 'candidate',
        title: '경포해변 산책 & 모래놀이',
        place: '경포해수욕장',
        mapUrl: '',
        memo: '날씨 흐리면 아르떼뮤지엄으로 변경 가능',
        version: 1,
        updatedAt: now,
        updatedBy: '지영네'
      },
      {
        id: 'sample-sch-5',
        day: 2,
        time: '10:00',
        category: 'tour',
        status: 'confirmed',
        title: '속초 바다향기로 & 외옹치 해변',
        place: '속초 외옹치 바다향기로',
        mapUrl: '',
        memo: '유모차/어르신 걷기 편한 데크길',
        version: 1,
        updatedAt: now,
        updatedBy: '아빠'
      },
      {
        id: 'sample-sch-6',
        day: 2,
        time: '15:00',
        category: 'cafe',
        status: 'confirmed',
        title: '오션뷰 베이커리 카페 휴식',
        place: '속초 바다정원',
        mapUrl: '',
        memo: '주차 넓고 야외 정원 있어서 아이들이 뛰어놀기 좋음',
        version: 1,
        updatedAt: now,
        updatedBy: '지영네'
      },
      {
        id: 'sample-sch-7',
        day: 3,
        time: '10:30',
        category: 'stay',
        status: 'confirmed',
        title: '체크아웃 & 중앙시장 장보기',
        place: '속초관광수산시장',
        mapUrl: '',
        memo: '닭강정·오징어순대 포장해서 집으로 출발',
        version: 1,
        updatedAt: now,
        updatedBy: '엄마'
      }
    ],
    restaurants: [
      {
        id: 'sample-rest-1',
        slot: 'd1_dinner',
        name: '강릉 사천진항 물회·생선구이',
        menu: '모둠생선구이, 전복물회, 미역국',
        price: '1인 2만원대',
        tags: ['아이동반 좋음', '주차 가능', '룸/단체석'],
        mapUrl: '',
        memo: '아이들 먹을 가자미구이 & 미역국 잘 나옴',
        votes: ['아빠', '엄마', '지영네'],
        version: 1,
        updatedAt: now,
        updatedBy: '아빠'
      },
      {
        id: 'sample-rest-2',
        slot: 'd1_dinner',
        name: '경포대 대게·회 정식',
        menu: '대게 세트, 모둠회, 매운탕',
        price: '4인 20만원대',
        tags: ['오션뷰', '예약 필수'],
        mapUrl: '',
        memo: '창가 자리 미리 전화 예약 필요',
        votes: ['민수네'],
        version: 1,
        updatedAt: now,
        updatedBy: '민수네'
      },
      {
        id: 'sample-rest-3',
        slot: 'd2_lunch',
        name: '속초 청초수물회 & 섭국',
        menu: '해전물회, 전복죽, 섭국',
        price: '1인 1.8만원',
        tags: ['주차 가능', '아이동반 좋음'],
        mapUrl: '',
        memo: '주차장 넓고 키오스크 회전 빠름. 아이용 전복죽 있음',
        votes: ['엄마', '민수네'],
        version: 1,
        updatedAt: now,
        updatedBy: '엄마'
      },
      {
        id: 'sample-rest-4',
        slot: 'cafe',
        name: '안목해변 순두부젤라또',
        menu: '순두부 젤라또, 인절미 젤라또',
        price: '4,500원',
        tags: ['아이동반 좋음', '오션뷰'],
        mapUrl: '',
        memo: '점심 먹고 산책하면서 후식으로 딱!',
        votes: ['지영네', '엄마', '아빠'],
        version: 1,
        updatedAt: now,
        updatedBy: '지영네'
      }
    ],
    checklist: [
      {
        id: 'sample-chk-1',
        category: 'stay',
        text: '리조트 2박 예약 확인서 저장 (체크인 15:00)',
        checked: true,
        checkedBy: '아빠',
        version: 1,
        updatedAt: now,
        updatedBy: '아빠'
      },
      {
        id: 'sample-chk-2',
        category: 'packing',
        text: '아이들 여벌 옷, 바람막이, 모래놀이 세트',
        checked: false,
        checkedBy: '',
        version: 1,
        updatedAt: now,
        updatedBy: '엄마'
      },
      {
        id: 'sample-chk-3',
        category: 'car',
        text: '차량 2대 무전기 / 하이패스 카드 & 카시트 점검',
        checked: false,
        checkedBy: '',
        version: 1,
        updatedAt: now,
        updatedBy: '민수네'
      },
      {
        id: 'sample-chk-4',
        category: 'budget',
        text: '가족 공동 회비 통장에 1가구당 25만원씩 입금',
        checked: true,
        checkedBy: '지영네',
        version: 1,
        updatedAt: now,
        updatedBy: '지영네'
      }
    ]
  };
}
