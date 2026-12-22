/**
 * 가족 공유 링크 인코딩/디코딩 및 Apps Script URL 검증
 * 보안 원칙: 공유 링크 해시(#api=...)에는 절대 PIN을 포함하지 않음!
 */

export const STORAGE_KEYS = {
  API_URL: 'ftp_api_url_v1',
  USER_NAME: 'ftp_user_name_v1',
  USER_PICKED: 'ftp_user_picked_v1',
  PIN: 'ftp_pin_v1',
  DEMO_DATA: 'ftp_demo_data_v2'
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
