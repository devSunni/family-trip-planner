/**
 * 장소 좌표 번들(경주 21곳), 네이버 Place ID / 장소명 매칭,
 * 신규 장소 자동 클라이언트 지오코딩(localStorage 캐시 + Nominatim 단계적 폴백),
 * 일차별 동선 폴리라인 정렬 유틸리티
 */

import {
  DEFAULT_TRIP_DAYS,
  clampTripDays,
  normalizeTime,
  getScheduledDaysForPlace
} from './constants.js?v=15';
import { extractFirstUrl } from './share.js?v=15';

export const GEOCODE_CACHE_KEY = 'ftp_geocode_cache_v1';
const GEOCODE_MISS_TTL_MS = 10 * 60 * 1000; // 10분

export const DAY_ROUTE_COLORS = {
  1: '#007AFF', // Apple Blue
  2: '#34C759', // Apple Green
  3: '#FF9500', // Apple Orange
  4: '#AF52DE', // Apple Purple
  5: '#FF2D55', // Apple Pink
  6: '#5856D6', // Apple Indigo
  7: '#32ADE6'  // Apple Cyan
};

const DAY_ROUTE_PALETTE = [
  '#007AFF',
  '#34C759',
  '#FF9500',
  '#AF52DE',
  '#FF2D55',
  '#5856D6',
  '#32ADE6'
];

export function getDayRouteColor(day) {
  const idx = Math.max(1, Number(day) || 1) - 1;
  return DAY_ROUTE_PALETTE[idx % DAY_ROUTE_PALETTE.length];
}

export const BUNDLED_PLACE_COORDS = [
  { name: '교리김밥보문점', sid: '1388331037', lat: 35.84385, lng: 129.2861297, address: '경북 경주시 보문로 422' },
  { name: '월정교', sid: '1458915658', lat: 35.8293005, lng: 129.2181515, address: '경북 경주시 교동' },
  { name: '불국사', sid: '11663971', lat: 35.7903819, lng: 129.3318695, address: '경북 경주시 불국로 385' },
  { name: '천마총', sid: '19810426', lat: 35.8385919, lng: 129.2105398, address: '경북 경주시 황남동 262' },
  { name: '동궁과 월지', sid: '13490982', lat: 35.8347938, lng: 129.2265702, address: '경북 경주시 원화로 102' },
  { name: '첨성대', sid: '13491802', lat: 35.8347062, lng: 129.2189968, address: '경북 경주시 인왕동 839-1' },
  { name: '아덴', sid: '671279368', lat: 35.8431367, lng: 129.2836246, address: '경북 경주시 한국관광1번로 34' },
  { name: '두낫디스터브 경주본점', sid: '1412715086', lat: 35.8332105, lng: 129.2101468, address: '경북 경주시 첨성로 71-1' },
  { name: '황남우엉김밥', sid: '1022663959', lat: 35.8366917, lng: 129.2097251, address: '경북 경주시 포석로 1074' },
  { name: '보문갈비', sid: '1306682069', lat: 35.8369587, lng: 129.2853649, address: '경북 경주시 보문로 529' },
  { name: '토박이식당', sid: '1217713221', lat: 35.8523481, lng: 129.2634469, address: '경북 경주시 북군길 21' },
  { name: '효은옥 경주분점', sid: '1096040914', lat: 35.852513, lng: 129.2647527, address: '경북 경주시 북군3길 12-6' },
  { name: '호랑이카츠', sid: '1801637161', lat: 35.8377307, lng: 129.209397, address: '경북 경주시 사정로57번길 14' },
  { name: '교동집밥 경주황리단길본점', sid: '38462771', lat: 35.8343069, lng: 129.2152767, address: '경북 경주시 첨성로 127' },
  { name: '외가 황리단길본점', sid: '1712968835', lat: 35.8370587, lng: 129.2092402, address: '경북 경주시 사정로57번길 7' },
  { name: '소향몽 경주본점', sid: '1805878558', lat: 35.8378528, lng: 129.209364, address: '경북 경주시 사정로57번길 16' },
  { name: '범외양간 황리단길본점', sid: '1568699875', lat: 35.8372927, lng: 129.2093825, address: '경북 경주시 사정로57번길 10' },
  { name: '경주황리단길쌀십원빵', sid: '1076697407', lat: 35.8340766, lng: 129.2095739, address: '경북 경주시 포석로 1044' },
  { name: '황리단길', sid: '677355362', lat: 35.8363343, lng: 129.2096064, address: '경북 경주시 포석로 1080' },
  { name: '국립경주박물관', sid: '11620556', lat: 35.8294254, lng: 129.2278958, address: '경북 경주시 일정로 186' },
  { name: '소노캄 경주', sid: '11728135', lat: 35.8465757, lng: 129.2818548, address: '경북 경주시 보문로 402-12' }
];

const PROVINCE_EXPANSIONS = {
  서울: '서울특별시',
  부산: '부산광역시',
  대구: '대구광역시',
  인천: '인천광역시',
  광주: '광주광역시',
  대전: '대전광역시',
  울산: '울산광역시',
  세종: '세종특별자치시',
  경기: '경기도',
  강원: '강원특별자치도',
  충북: '충청북도',
  충남: '충청남도',
  전북: '전라북도',
  전남: '전라남도',
  경북: '경상북도',
  경남: '경상남도',
  제주: '제주특별자치도'
};

const KOREAN_REGION_START_RE = /^(?:서울특별시|부산광역시|대구광역시|인천광역시|광주광역시|대전광역시|울산광역시|세종특별자치시|경기도|강원특별자치도|강원도|충청북도|충청남도|전북특별자치도|전라북도|전라남도|경상북도|경상남도|제주특별자치도|서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)\s+\S+/;

export function normalizePlaceName(name) {
  return String(name === undefined || name === null ? '' : name)
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function isKoreanCoord(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 32.5 &&
    lat <= 39.0 &&
    lng >= 124.0 &&
    lng <= 132.5
  );
}

export function isValidWorldCoord(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -85 &&
    lat <= 85 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * 구글맵 URL 등 지도 링크에 좌표(@lat,lng / !3dlat!4dlng / ?q=lat,lng)가 들어 있으면 0ms 즉시 추출
 */
export function extractLatLngFromMapUrl(mapUrl) {
  const s = String(mapUrl || '').trim();
  if (!s) return null;

  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,|\b)/,
    /[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:&|$)/i
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (isValidWorldCoord(lat, lng)) {
        return { lat, lng, approx: false, source: 'url' };
      }
    }
  }
  return null;
}

export function extractNaverPlaceId(mapUrl) {
  const s = String(mapUrl || '').trim();
  if (!s) return '';
  const placeMatch = s.match(/\/place\/(\d+)/i);
  if (placeMatch) return placeMatch[1];
  const pinMatch = s.match(/[?&]pinId=(\d+)/i);
  if (pinMatch) return pinMatch[1];
  return '';
}

const BUNDLED_BY_SID = new Map();
const BUNDLED_BY_NAME = new Map();
const BUNDLED_BY_COMPACT = new Map();

for (const entry of BUNDLED_PLACE_COORDS) {
  BUNDLED_BY_SID.set(String(entry.sid), entry);
  const norm = normalizePlaceName(entry.name);
  BUNDLED_BY_NAME.set(norm, entry);
  BUNDLED_BY_COMPACT.set(norm.replace(/\s+/g, ''), entry);
}

/**
 * 1) mapUrl의 Naver Place ID (/place/(\d+))
 * 2) 정규화된 장소명(trim + 공백 축약)
 * 순으로 번들 좌표 조회
 */
export function lookupBundledCoords(place) {
  if (!place) return null;

  const sid = extractNaverPlaceId(place.mapUrl);
  if (sid && BUNDLED_BY_SID.has(sid)) {
    const match = BUNDLED_BY_SID.get(sid);
    return {
      lat: match.lat,
      lng: match.lng,
      approx: false,
      source: 'bundled',
      sid: match.sid,
      address: match.address
    };
  }

  const candidates = [place.name, place.place, place.title].filter(Boolean);
  for (const rawName of candidates) {
    const norm = normalizePlaceName(rawName);
    if (!norm) continue;
    const match = BUNDLED_BY_NAME.get(norm) || BUNDLED_BY_COMPACT.get(norm.replace(/\s+/g, ''));
    if (match) {
      return {
        lat: match.lat,
        lng: match.lng,
        approx: false,
        source: 'bundled',
        sid: match.sid,
        address: match.address
      };
    }
  }

  return null;
}

/**
 * 메모 문자열에서 깔끔한 한국어 주소 추출
 * 예: "주차 넓음\n주소: 경북 경주시 경감로 142-3 · 예약 필수" -> "경북 경주시 경감로 142-3"
 */
export function extractAddressFromMemo(memo) {
  const raw = String(memo === undefined || memo === null ? '' : memo).replace(/\r\n?/g, '\n').trim();
  if (!raw) return '';

  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  let candidate = '';

  for (const line of lines) {
    const labeled = line.match(/^(?:주소|위치|도로명\s*주소|지번\s*주소|address)\s*[:：]\s*(.+)$/i);
    if (labeled) {
      candidate = labeled[1].trim();
      break;
    }
  }

  if (!candidate) {
    for (const line of lines) {
      const cleanedLine = line.replace(/^📍\s*/, '').trim();
      if (KOREAN_REGION_START_RE.test(cleanedLine)) {
        candidate = cleanedLine;
        break;
      }
    }
  }

  if (!candidate) return '';

  // URL 제거 및 후행 메모 구분자(·, |, /, 괄호 부가설명 등) 제거
  candidate = candidate
    .replace(/https?:\/\/\S+/gi, '')
    .split(/\s*[·|•]\s*|\s+\/\s+/)[0]
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .replace(/\s+(?:지하\s*\d+층|\d+층|B\d+층?|\d+호).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  return candidate;
}

export function expandKoreanProvince(address) {
  const clean = String(address || '').trim();
  if (!clean) return '';
  const m = clean.match(/^([가-힣]+)\s+(.+)$/);
  if (!m) return clean;
  const expanded = PROVINCE_EXPANSIONS[m[1]];
  return expanded ? `${expanded} ${m[2]}` : clean;
}

/**
 * 단계적 Nominatim 지오코딩 쿼리 생성 (한국 주소 + 해외 주소/장소명 모두 지원)
 * - 한국 주소(한글 + 시/도 포함): countryBias: 'kr' 우선 시도
 * - 해외/영문/일문 주소 또는 한국 지역 없는 장소명: 글로벌 검색(countryBias: '') 병행
 */
export function buildGeocodeQueries(place) {
  if (!place) return [];
  const address = extractAddressFromMemo(place.memo || place.address || '');
  const cleanName = String(place.name || place.place || '').trim().replace(/\s+/g, ' ');
  const queries = [];
  const seen = new Set();

  const hasHangul = (s) => /[가-힣]/.test(String(s || ''));
  const isKoreaAddress = Boolean(address && (KOREAN_REGION_START_RE.test(address) || hasHangul(address)));

  const pushQuery = (q, approx = false, countryBias = '') => {
    const trimmed = String(q || '').trim().replace(/\s+/g, ' ');
    if (!trimmed || trimmed.length < 2) return;
    const key = `${trimmed.toLowerCase()}|${countryBias}`;
    if (seen.has(key)) return;
    seen.add(key);
    queries.push({ query: trimmed, approx, countryBias });
  };

  if (address && isKoreaAddress) {
    const expanded = expandKoreanProvince(address);
    if (expanded !== address) {
      pushQuery(expanded, false, 'kr');
    }
    pushQuery(address, false, 'kr');

    if (/\d+-\d+$/.test(address)) {
      const noSub = address.replace(/-\d+$/, '');
      const expandedNoSub = expandKoreanProvince(noSub);
      if (expandedNoSub !== noSub) {
        pushQuery(expandedNoSub, false, 'kr');
      }
      pushQuery(noSub, false, 'kr');
    }

    const cityMatch = address.match(/([가-힣]+(?:시|군|구))/);
    const cityToken = cityMatch ? cityMatch[1] : '';
    const roadMatch = address.match(/([가-힣0-9]+(?:대로|번길|로|길))/);
    if (roadMatch) {
      if (cityToken) {
        pushQuery(`${cityToken} ${roadMatch[1]}`, false, 'kr');
      } else {
        pushQuery(roadMatch[1], false, 'kr');
      }
    }

    if (cleanName) {
      const regionHint = cityToken ? cityToken.replace(/(시|군|구)$/, '') : '';
      if (regionHint && !cleanName.includes(regionHint)) {
        pushQuery(`${cleanName} ${regionHint}`, false, 'kr');
      } else if (cityToken) {
        pushQuery(`${cleanName} ${cityToken}`, false, 'kr');
      }
    }

    const dongMatch = address.match(/([가-힣0-9]+(?:읍|면|동|가|리))(?:\s|$)/);
    if (dongMatch) {
      if (cityToken) {
        pushQuery(`${cityToken} ${dongMatch[1]}`, true, 'kr');
      } else {
        pushQuery(dongMatch[1], true, 'kr');
      }
    }
  } else if (address) {
    // 해외 주소 (영문·일문·유럽 등) -> 글로벌 검색
    pushQuery(address, false, '');
    if (cleanName) {
      pushQuery(`${cleanName} ${address}`, false, '');
      pushQuery(cleanName, false, '');
    }
  } else if (cleanName) {
    if (hasHangul(cleanName)) {
      // 한글 장소명: 한국 우선 검색 후 미매칭 시 해외(도쿄타워·오사카성 등) 글로벌 폴백
      pushQuery(cleanName, false, 'kr');
      pushQuery(cleanName, false, '');
    } else {
      // 영문/일문 등 해외 장소명: 글로벌 직접 검색
      pushQuery(cleanName, false, '');
    }
  }

  return queries;
}

export function getGeocodeCacheEntryKey(place) {
  const nameKey = normalizePlaceName(place?.name || place?.place || '');
  const addrKey = normalizePlaceName(extractAddressFromMemo(place?.memo || place?.address || ''));
  return `${nameKey}|${addrKey}`;
}

export function readGeocodeCache(storage, cacheKey = GEOCODE_CACHE_KEY) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return {};
  try {
    const raw = store.getItem(cacheKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeGeocodeCache(cache, storage, cacheKey = GEOCODE_CACHE_KEY) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return;
  try {
    store.setItem(cacheKey, JSON.stringify(cache));
  } catch {
    // ignore quota errors
  }
}

/**
 * 동기 좌표 조회 (번들 -> 지도 URL 내 좌표 -> localStorage 캐시 순, 0ms)
 */
export function resolvePlaceCoordsSync(place, { storage, cacheKey = GEOCODE_CACHE_KEY } = {}) {
  if (!place) return null;
  const bundled = lookupBundledCoords(place);
  if (bundled) return bundled;

  const fromUrl = extractLatLngFromMapUrl(place.mapUrl);
  if (fromUrl) return fromUrl;

  const cache = readGeocodeCache(storage, cacheKey);
  const key = getGeocodeCacheEntryKey(place);
  const hit = cache[key];
  if (hit && !hit.miss && isValidWorldCoord(Number(hit.lat), Number(hit.lng))) {
    return {
      lat: Number(hit.lat),
      lng: Number(hit.lng),
      approx: Boolean(hit.approx),
      source: 'cache',
      query: hit.query || ''
    };
  }
  return null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 비동기 지오코딩: 번들 -> URL 좌표 -> 캐시 -> Nominatim 단계적 쿼리(국내/해외) -> 캐시 저장
 */
export async function geocodePlace(place, { fetchImpl, storage, delayMs = 450, cacheKey = GEOCODE_CACHE_KEY } = {}) {
  if (!place) return null;

  const bundled = lookupBundledCoords(place);
  if (bundled) return bundled;

  const fromUrl = extractLatLngFromMapUrl(place.mapUrl);
  if (fromUrl) return fromUrl;

  const cache = readGeocodeCache(storage, cacheKey);
  const key = getGeocodeCacheEntryKey(place);
  const cached = cache[key];
  if (cached) {
    if (!cached.miss && isValidWorldCoord(Number(cached.lat), Number(cached.lng))) {
      return {
        lat: Number(cached.lat),
        lng: Number(cached.lng),
        approx: Boolean(cached.approx),
        source: 'cache',
        query: cached.query || ''
      };
    }
    if (cached.miss && Date.now() - Number(cached.cachedAt || 0) < GEOCODE_MISS_TTL_MS) {
      return null;
    }
  }

  const queries = buildGeocodeQueries(place);
  if (queries.length === 0) return null;

  const fetcher = fetchImpl || (typeof fetch !== 'undefined' ? (...args) => fetch(...args) : null);
  if (!fetcher) return null;

  let hadSuccessfulHttpResponse = false;

  for (let i = 0; i < queries.length; i += 1) {
    if (i > 0 && delayMs > 0) {
      await sleep(delayMs);
    }
    const q = queries[i];
    const countryParam = q.countryBias ? `&countrycodes=${encodeURIComponent(q.countryBias)}` : '';
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1${countryParam}&accept-language=ko&q=${encodeURIComponent(q.query)}`;

    try {
      const res = await fetcher(url, { method: 'GET' });
      if (!res || !res.ok) continue;
      hadSuccessfulHttpResponse = true;
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        const lat = Number(data[0].lat);
        const lng = Number(data[0].lon);
        if (isValidWorldCoord(lat, lng)) {
          const resolved = {
            lat,
            lng,
            approx: Boolean(q.approx),
            query: q.query,
            cachedAt: Date.now()
          };
          const latestCache = readGeocodeCache(storage, cacheKey);
          latestCache[key] = resolved;
          writeGeocodeCache(latestCache, storage, cacheKey);
          return {
            lat,
            lng,
            approx: Boolean(q.approx),
            source: 'nominatim',
            query: q.query
          };
        }
      }
    } catch {
      // 개별 쿼리 실패 시 다음 폴백 계속 시도
    }
  }

  if (hadSuccessfulHttpResponse) {
    const latestCache = readGeocodeCache(storage, cacheKey);
    latestCache[key] = { miss: true, cachedAt: Date.now() };
    writeGeocodeCache(latestCache, storage, cacheKey);
  }
  return null;
}

/**
 * 일차별(1~N일차) 일정 시간순 동선 폴리라인 데이터 생성
 * resolveCoordsFn: (itemOrPlace) => { lat, lng, approx } | null
 */
export function buildDayRoutePolylines(
  scheduleList,
  placesList = [],
  resolveCoordsFn = resolvePlaceCoordsSync,
  tripDays = DEFAULT_TRIP_DAYS
) {
  const schedules = Array.isArray(scheduleList) ? scheduleList : [];
  const places = Array.isArray(placesList) ? placesList : [];
  const maxScheduleDay = schedules.reduce((m, s) => Math.max(m, Number(s.day) || 1), 1);
  const totalDays = clampTripDays(Math.max(clampTripDays(tripDays), maxScheduleDay));
  const days = Array.from({ length: totalDays }, (_, i) => i + 1);

  const findMatchingPlace = (sch) => {
    const schUrl = extractFirstUrl(sch.mapUrl);
    const schSid = extractNaverPlaceId(schUrl);
    const schPlaceNorm = normalizePlaceName(sch.place);
    const schTitleNorm = normalizePlaceName(sch.title);

    for (const p of places) {
      const pUrl = extractFirstUrl(p.mapUrl);
      if (schUrl && pUrl && schUrl === pUrl) return p;
      const pSid = extractNaverPlaceId(pUrl);
      if (schSid && pSid && schSid === pSid) return p;
      const pNorm = normalizePlaceName(p.name);
      if (pNorm.length >= 2) {
        if (schPlaceNorm && (schPlaceNorm === pNorm || schPlaceNorm.includes(pNorm))) return p;
        if (schTitleNorm && (schTitleNorm === pNorm || schTitleNorm.includes(pNorm))) return p;
      }
    }
    return null;
  };

  return days.map((day) => {
    const dayItems = schedules
      .filter((item) => Number(item.day) === day)
      .sort((a, b) => (normalizeTime(a.time) || '99:99').localeCompare(normalizeTime(b.time) || '99:99'));

    const stops = [];
    for (const item of dayItems) {
      const matchedPlace = findMatchingPlace(item);
      const coords =
        resolveCoordsFn(item) ||
        (matchedPlace ? resolveCoordsFn(matchedPlace) : null);

      if (!coords || !Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) {
        continue;
      }

      const prev = stops[stops.length - 1];
      const samePoint =
        prev &&
        Math.abs(prev.lat - coords.lat) < 0.00001 &&
        Math.abs(prev.lng - coords.lng) < 0.00001;

      if (!samePoint) {
        stops.push({
          id: item.id || '',
          placeId: matchedPlace?.id || '',
          day,
          time: normalizeTime(item.time) || '',
          title: item.title || item.place || '',
          place: item.place || item.title || '',
          lat: coords.lat,
          lng: coords.lng,
          approx: Boolean(coords.approx)
        });
      }
    }

    return {
      day,
      label: `${day}일차`,
      color: getDayRouteColor(day),
      stops,
      latLngs: stops.map((s) => [s.lat, s.lng])
    };
  });
}

export function getPlaceScheduledDays(place, scheduleList) {
  return getScheduledDaysForPlace(place, scheduleList);
}
