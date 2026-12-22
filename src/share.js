/**
 * 가족 공유 링크 인코딩/디코딩 및 Apps Script URL 검증
 * 보안 원칙: 공유 링크 해시(#api=...)에는 절대 PIN을 포함하지 않음!
 */

export const STORAGE_KEYS = {
  API_URL: 'ftp_api_url_v1',
  USER_NAME: 'ftp_user_name_v1',
  USER_PICKED: 'ftp_user_picked_v1',
  PIN: 'ftp_pin_v1',
  DEMO_DATA: 'ftp_demo_data_v2',
  MAP_AUTO_ADD: 'ftp_map_auto_add_v1'
};

/**
 * 구글 Apps Script 웹 앱 URL 유효성 검사
 * 예: https://script.google.com/macros/s/AKfy.../exec
 */
export function isValidAppsScriptUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    // 실제 Google Apps Script URL 또는 테스트/프록시 HTTP URL 허용 (script.google.com 권장 표시)
    return Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function isOfficialAppsScriptHost(url) {
  try {
    const parsed = new URL(String(url || '').trim());
    return parsed.hostname === 'script.google.com' || parsed.hostname === 'script.googleusercontent.com';
  } catch {
    return false;
  }
}

/**
 * 가족 공유 링크 생성:
 * - 현재 연결된 시트가 기본 공유 시트(defaultApiUrl)와 같으면 카톡 공유용 짧은 기본 주소 반환
 * - 다른 커스텀 시트 URL에 연결된 경우에만 #api=<encodedUrl> 포함
 * - PIN은 절대 링크에 포함하지 않음.
 */
export function buildShareLink(pageUrl, apiUrl, defaultApiUrl = '') {
  const base = String(pageUrl || '').split('#')[0].split('?')[0];
  const cleanApi = String(apiUrl || '').trim();
  const cleanDefault = String(defaultApiUrl || '').trim();
  if (!cleanApi) return base;
  if (cleanDefault && cleanApi === cleanDefault) return base;
  return `${base}#api=${encodeURIComponent(cleanApi)}`;
}

/**
 * URL 해시(#api=...)에서 Apps Script URL 추출
 */
export function parseShareHash(hashString) {
  const raw = String(hashString || '').replace(/^#/, '');
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const api = params.get('api');
  if (!api) return null;
  const trimmed = api.trim();
  return isValidAppsScriptUrl(trimmed) ? trimmed : null;
}

/**
 * 간단한 HTML 이스케이프 (XSS 방지)
 */
export function escapeHtml(str) {
  return String(str === undefined || str === null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 문자열에서 첫 번째 유효한 http(s) URL만 안전하게 추출
 */
export function extractFirstUrl(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!s) return '';
  const m = s.match(/https?:\/\/[^\s<>"'`]+/i);
  if (!m) return '';
  return m[0].replace(/[),.;]+$/, '');
}

/**
 * 네이버지도 / 카카오맵 / 티맵 등 공유 문구를 자동 파싱
 * 예:
 * [네이버지도]
 * 황리단길 공영주차장
 * 경북 경주시 사정동 175-2
 * https://naver.me/GkIB1j1N
 */
export function parseMapShareText(rawText) {
  const raw = String(rawText === undefined || rawText === null ? '' : rawText).replace(/\r\n?/g, '\n').trim();
  if (!raw) {
    return { isMapShare: false, provider: '', placeName: '', address: '', mapUrl: '' };
  }

  const headerRegex = /^\[(네이버지도|카카오맵|카카오지도|티맵|TMAP|구글지도|지도)\]\s*/i;
  const hasHeader = headerRegex.test(raw);
  const mapUrl = extractFirstUrl(raw);
  const hasUrl = Boolean(mapUrl);

  let provider = '';
  if (/naver\.me|map\.naver\.com|\[네이버지도\]/i.test(raw)) {
    provider = 'naver';
  } else if (/kko\.to|map\.kakao\.com|place\.map\.kakao\.com|\[카카오맵\]|\[카카오지도\]/i.test(raw)) {
    provider = 'kakao';
  } else if (/tmap|\[티맵\]/i.test(raw)) {
    provider = 'tmap';
  } else if (hasUrl) {
    provider = 'web';
  }

  if (!hasHeader && !hasUrl) {
    return { isMapShare: false, provider: '', placeName: '', address: '', mapUrl: '' };
  }

  // URL과 헤더 태그를 제거해 장소명·주소 후보 줄 추출
  const lines = raw
    .split('\n')
    .map((line) => line.replace(headerRegex, '').replace(/https?:\/\/[^\s<>"'`]+/gi, '').trim())
    .filter(Boolean);

  let placeName = '';
  let address = '';
  if (lines.length >= 1) {
    placeName = lines[0];
  }
  if (lines.length >= 2) {
    address = lines.slice(1).join(' ');
  }

  return {
    isMapShare: true,
    provider,
    placeName,
    address,
    mapUrl
  };
}

/**
 * 장소명·주소 키워드로 장소 분류 자동 추론
 * 반환값: 'place_stay' | 'place_cafe' | 'place_food' | 'place_tour' | 'place_etc'
 */
export function inferPlaceCategory(name, address = '') {
  const cleanName = String(name || '').trim();
  const cleanAddr = String(address || '').trim();
  const nameLower = cleanName.toLowerCase();
  const combined = `${cleanName} ${cleanAddr}`.toLowerCase();

  if (!cleanName && !cleanAddr) return 'place_etc';

  // 1) 숙소 (호텔·리조트·소노캄·펜션·스테이 등)
  const stayRe = /(호텔|리조트|소노캄|라한|힐튼|코오롱|켄싱턴|한화리조트|펜션|숙소|스테이|풀빌라|글램핑|캠핑장|게스트하우스|민박|모텔|콘도|hotel|resort|stay|pension)/i;
  if (stayRe.test(nameLower) || /(호텔|리조트|소노캄|펜션|스테이|풀빌라)/.test(cleanAddr)) {
    return 'place_stay';
  }

  // 2) 카페·간식 (카페·커피·빵·베이커리·십원빵·디저트 등)
  const cafeRe = /(카페|커피|베이커리|제과|십원빵|황남빵|경주빵|찰보리빵|단팥빵|소금빵|빵집|빵(\s|$|\()|디저트|젤라또|아이스크림|빙수|도넛|와플|케이크|마카롱|타르트|티하우스|찻집|로스터|에스프레소|스타벅스|투썸|이디야|메가커피|컴포즈|빽다방|할리스|폴바셋|cafe|coffee|bakery|dessert)/i;
  if (cafeRe.test(nameLower)) {
    return 'place_cafe';
  }

  // 3) 식당 (지점명에 '황리단길' 등 관광 키워드가 섞여도 식당 우선 인식)
  const foodRe = /(식당|맛집|갈비|김밥|카츠|돈까스|돈카츠|집밥|국밥|국수|냉면|막국수|칼국수|밀면|우동|라멘|소바|초밥|스시|횟집|물회|해물|삼겹살|한우|불고기|곱창|막창|닭갈비|치킨|피자|파스타|버거|스테이크|비빔밥|쌈밥|백반|한정식|순두부|두부|해장국|설렁탕|곰탕|추어탕|삼계탕|전골|찌개|보쌈|족발|만두|떡볶이|분식|포차|이자카야|반점|중화|샤브|화로|구이|수산|전복|장어|카레|쌀국수|양꼬치|함양집|교리김밥|향화정|요석궁|온천집|솥밥|돌솥|콩국)/i;
  const foodOkSuffixRe = /(^|[\s(])[가-힣]{1,6}(?<!한)옥(?=$|[\s(])/;
  if (foodRe.test(nameLower) || foodOkSuffixRe.test(cleanName)) {
    return 'place_food';
  }

  // 4) 관광·여행 (주차장·박물관·월지·공원·전망대 및 사/교/대/길/총 등 유적·명소)
  // 도로명 주소('보문공원로' 등)로 인한 오분류를 막기 위해 장소명 중심으로 판별
  const tourStrongRe = /(주차장|박물관|미술관|기념관|전시관|과학관|수목원|식물원|동물원|아쿠아리움|공원|전망대|해수욕장|해변|폭포|계곡|호수|마을|유적|사적|왕릉|고분|월지|동궁|대릉원|천마총|첨성대|불국사|석굴암|월정교|황리단길|보문단지|보문호|경주월드|테마파크|워터파크|케이블카|루지|유람선|스카이워크|산책로|둘레길|타워|성당|서원|향교|사지|휴게소|터미널|museum|park|tower|beach)/i;
  // 단어 끝이 사/교/대/길/총/릉/궁 으로 끝나는 명소 (예: 불국사, 월정교, 첨성대, 황리단길, 천마총)
  const tourSuffixRe = /(^|[\s(])[가-힣]{2,10}[사교대길총릉궁](?=$|[\s(])/;
  if (tourStrongRe.test(nameLower) || tourSuffixRe.test(cleanName)) {
    return 'place_tour';
  }
  if (!cleanName && /(주차장|박물관|공원|해수욕장|전망대)/.test(cleanAddr)) {
    return 'place_tour';
  }

  return 'place_etc';
}

/**
 * 메모에 주소를 중복 없이 자연스럽게 추가
 */
export function mergeAddressIntoMemo(currentMemo, address) {
  const cleanAddr = String(address || '').trim();
  const cleanMemo = String(currentMemo || '').trim();
  if (!cleanAddr) return cleanMemo;
  if (cleanMemo.includes(cleanAddr)) return cleanMemo;
  const addrLine = `주소: ${cleanAddr}`;
  return cleanMemo ? `${cleanMemo}\n${addrLine}` : addrLine;
}

