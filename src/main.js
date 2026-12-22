/**
 * 앱 진입점 (부트스트랩, 이벤트 위임, 가시성 기반 실시간 동기화, Code.gs 로드 & 복사)
 */

import { TripStore } from './store.js?v=3';
import { DEFAULT_API_URL } from './constants.js?v=3';
import { buildShareLink, isValidAppsScriptUrl } from './share.js?v=3';
import {
  renderApp,
  renderScheduleModal,
  renderRestaurantModal,
  renderPromoteModal,
  renderChecklistEditModal,
  renderMetaModal,
  renderNicknameModal,
  renderConflictModal,
  renderPinPromptModal,
  showToast
} from './ui.js?v=3';

const store = new TripStore();
const appRoot = document.getElementById('app');
const modalRoot = document.getElementById('modal-root');

let codeGsText = '';
let codeGsLoaded = false;
let pendingConflict = null;
let currentModalOpen = false;

async function loadCodeGsSource() {
  if (codeGsLoaded) return codeGsText;
  try {
    const res = await fetch('./apps-script/Code.gs', { cache: 'no-store' });
    if (res.ok) {
      codeGsText = await res.text();
      codeGsLoaded = true;
      render();
      return codeGsText;
    }
  } catch {
    // fallback handled below
  }
  codeGsText = '// apps-script/Code.gs 파일을 불러오지 못했습니다. 저장소의 apps-script/Code.gs 파일을 직접 확인해 주세요.';
  codeGsLoaded = true;
  render();
  return codeGsText;
}

function render() {
  // 체크리스트 빠른 입력창 포커스 유지: 입력 중일 때 불필요한 포커스 끊김 방지
  const activeEl = document.activeElement;
  const activeForm = activeEl?.closest?.('[data-form="quick-checklist"], [data-form="inline-nickname"]');
  const savedInputValue = activeForm ? activeEl.value : null;
  const savedInputName = activeForm ? activeEl.name : null;
  const savedFormType = activeForm ? activeForm.getAttribute('data-form') : null;

  appRoot.innerHTML = renderApp(store.state, { codeGsText, codeGsLoaded });

  if (savedFormType && savedInputName) {
    const restored = appRoot.querySelector(`[data-form="${savedFormType}"] [name="${savedInputName}"]`);
    if (restored && savedInputValue !== null) {
      restored.value = savedInputValue;
      restored.focus();
    }
  }

  // PIN 필요 시 자동으로 PIN 모달 표시
  if (store.state.pinRequired && !currentModalOpen) {
    openModal(renderPinPromptModal(store.state.pinError));
  } else if (!store.state.pinRequired && modalRoot.querySelector('[data-form="submit-pin"]')) {
    closeModal();
  }
}

function openModal(html) {
  currentModalOpen = true;
  modalRoot.innerHTML = html;
  const focusTarget = modalRoot.querySelector('[autofocus], input:not([type="hidden"]), textarea');
  if (focusTarget) {
    setTimeout(() => focusTarget.focus(), 30);
  }
}

function closeModal() {
  currentModalOpen = false;
  pendingConflict = null;
  modalRoot.innerHTML = '';
}

async function copyToClipboard(text, successMsg) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast(successMsg, 'success');
  } catch {
    showToast('복사에 실패했어요. 직접 선택해서 복사해 주세요.', 'error');
  }
}

/* ===========================
 * Click Event Delegation
 * =========================== */

document.addEventListener('click', async (event) => {
  const stopEl = event.target.closest('[data-stop-prop="1"]');
  const actionEl = event.target.closest('[data-action]');

  // 모달 배경 클릭 시 닫기
  if (event.target.matches('[data-modal-backdrop="1"]')) {
    closeModal();
    return;
  }

  if (!actionEl) return;

  // 링크 클릭(네이버/카카오맵)이면 카드 편집으로 버블링 방지
  if (stopEl && stopEl.tagName === 'A') {
    return;
  }

  const action = actionEl.getAttribute('data-action');
  if (stopEl) {
    event.stopPropagation();
  }

  switch (action) {
    case 'switch-tab': {
      const tab = actionEl.getAttribute('data-tab');
      store.setUI({ activeTab: tab });
      if (tab === 'setup' && !codeGsLoaded) {
        loadCodeGsSource();
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
      break;
    }

    case 'filter-day': {
      const day = actionEl.getAttribute('data-day');
      store.setUI({ dayFilter: day === 'all' ? 'all' : Number(day) });
      break;
    }

    case 'filter-slot': {
      store.setUI({ slotFilter: actionEl.getAttribute('data-slot') });
      break;
    }

    case 'sort-restaurants': {
      store.setUI({ restaurantSort: actionEl.getAttribute('data-sort') });
      break;
    }

    case 'filter-checklist': {
      store.setUI({ checklistFilter: actionEl.getAttribute('data-category') });
      break;
    }

    case 'pick-nickname': {
      const name = actionEl.getAttribute('data-name');
      store.setUserName(name, { hideBar: true });
      showToast(`'${name}'님으로 설정되었어요!`, 'success');
      break;
    }

    case 'pick-nickname-modal': {
      const name = actionEl.getAttribute('data-name');
      store.setUserName(name, { hideBar: true });
      closeModal();
      showToast(`'${name}'님으로 변경했어요!`, 'success');
      break;
    }

    case 'dismiss-nickname-bar': {
      store.dismissNicknameBar();
      break;
    }

    case 'open-nickname-modal': {
      openModal(renderNicknameModal(store.state.userName));
      break;
    }

    case 'open-meta-modal': {
      openModal(renderMetaModal(store.state.data.meta));
      break;
    }

    case 'refresh-now': {
      const res = await store.syncNow({ forceFull: true });
      if (res && res.ok) showToast('최신 내용으로 동기화했어요!', 'success');
      break;
    }

    case 'copy-share-link': {
      const url = buildShareLink(window.location.href, store.state.apiUrl, store.state.defaultApiUrl || DEFAULT_API_URL);
      const msg = store.state.mode === 'remote'
        ? '가족 공유 링크를 복사했어요! 카톡방에 붙여넣으면 로그인 없이 바로 함께 편집돼요.'
        : '현재 앱 주소를 복사했어요! (실시간 공유는 시트 연동 후 가능)';
      await copyToClipboard(url, msg);
      break;
    }

    case 'open-schedule-modal': {
      const day = Number(actionEl.getAttribute('data-day')) || 1;
      openModal(renderScheduleModal(null, day));
      break;
    }

    case 'edit-schedule': {
      const id = actionEl.getAttribute('data-id');
      const item = store.state.data.schedule.find((s) => s.id === id);
      if (item) openModal(renderScheduleModal(item, item.day));
      break;
    }

    case 'toggle-schedule-status': {
      const id = actionEl.getAttribute('data-id');
      const res = await store.toggleScheduleStatus(id);
      if (res?.conflict) {
        showToast('다른 가족이 방금 수정해서 최신 내용으로 갱신했어요.', 'error');
      } else if (res?.ok) {
        const label = res.item?.status === 'confirmed' ? '확정으로 변경했어요!' : '후보로 전환했어요!';
        showToast(label, 'success');
      }
      break;
    }

    case 'delete-schedule': {
      const id = actionEl.getAttribute('data-id');
      if (!confirm('이 일정을 삭제할까요?')) return;
      closeModal();
      const res = await store.deleteSchedule(id);
      if (res?.ok) showToast('일정을 삭제했어요.', 'success');
      else showToast(res?.message || '삭제에 실패했어요.', 'error');
      break;
    }

    case 'open-restaurant-modal': {
      openModal(renderRestaurantModal(null, store.state.ui.slotFilter));
      break;
    }

    case 'edit-restaurant': {
      const id = actionEl.getAttribute('data-id');
      const item = store.state.data.restaurants.find((r) => r.id === id);
      if (item) openModal(renderRestaurantModal(item));
      break;
    }

    case 'toggle-vote': {
      const id = actionEl.getAttribute('data-id');
      const res = await store.toggleVote(id);
      if (!res?.ok) {
        showToast(res?.message || '투표 반영에 실패했어요.', 'error');
      }
      break;
    }

    case 'delete-restaurant': {
      const id = actionEl.getAttribute('data-id');
      if (!confirm('이 식당 후보를 삭제할까요?')) return;
      closeModal();
      const res = await store.deleteRestaurant(id);
      if (res?.ok) showToast('식당 후보를 삭제했어요.', 'success');
      else showToast(res?.message || '삭제에 실패했어요.', 'error');
      break;
    }

    case 'open-promote-modal': {
      const id = actionEl.getAttribute('data-id');
      const rest = store.state.data.restaurants.find((r) => r.id === id);
      if (rest) openModal(renderPromoteModal(rest));
      break;
    }

    case 'toggle-checklist': {
      const id = actionEl.getAttribute('data-id');
      const res = await store.toggleChecklist(id);
      if (!res?.ok) showToast(res?.message || '체크 반영에 실패했어요.', 'error');
      break;
    }

    case 'edit-checklist': {
      const id = actionEl.getAttribute('data-id');
      const item = store.state.data.checklist.find((c) => c.id === id);
      if (item) openModal(renderChecklistEditModal(item));
      break;
    }

    case 'delete-checklist': {
      const id = actionEl.getAttribute('data-id');
      closeModal();
      const res = await store.deleteChecklist(id);
      if (res?.ok) showToast('항목을 삭제했어요.', 'success');
      else showToast(res?.message || '삭제에 실패했어요.', 'error');
      break;
    }

    case 'set-time-preset': {
      const targetId = actionEl.getAttribute('data-target');
      const timeVal = actionEl.getAttribute('data-time');
      const input = document.getElementById(targetId);
      if (input) input.value = timeVal;
      break;
    }

    case 'toggle-tag-chip': {
      actionEl.classList.toggle('selected');
      break;
    }

    case 'copy-code-gs': {
      const text = await loadCodeGsSource();
      await copyToClipboard(text, 'Code.gs 전체 코드를 복사했어요! Apps Script 편집기에 붙여넣어 주세요.');
      break;
    }

    case 'restore-default-sheet': {
      showToast('기본 공유 시트에 연결 중...', 'default');
      const res = await store.restoreDefaultSheet();
      if (res?.ok) {
        if (window.location.hash.includes('api=')) {
          history.replaceState(null, '', window.location.pathname + window.location.search);
        }
        showToast('기본 공유 시트로 복원했어요!', 'success');
      } else if (res?.pinRequired) {
        openModal(renderPinPromptModal(res.message));
      } else {
        showToast(res?.message || '기본 시트 연결에 실패했어요.', 'error');
      }
      break;
    }

    case 'disconnect-sheet': {
      closeModal();
      if (window.location.hash.includes('api=')) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      await store.disconnectToDemo();
      showToast('체험 모드로 전환했어요.', 'success');
      break;
    }

    case 'reset-demo': {
      if (!confirm('이 기기에 저장된 로컬 일정·식당·메모를 모두 비울까요?')) return;
      store.resetDemoData();
      showToast('모든 로컬 데이터를 깔끔하게 비웠어요!', 'success');
      break;
    }

    case 'conflict-use-latest': {
      closeModal();
      await store.syncNow({ forceFull: true });
      showToast('최신 내용으로 업데이트했어요.', 'success');
      break;
    }

    case 'conflict-force-save': {
      if (!pendingConflict) {
        closeModal();
        return;
      }
      const { entity, myDraft } = pendingConflict;
      closeModal();
      let res;
      if (entity === 'schedule') {
        res = await store.upsertSchedule(myDraft, { force: true });
      } else if (entity === 'restaurant') {
        res = await store.upsertRestaurant(myDraft, { force: true });
      } else if (entity === 'checklist') {
        res = await store.upsertChecklist(myDraft, { force: true });
      }
      if (res?.ok) showToast('내 내용으로 덮어써서 저장했어요!', 'success');
      else showToast(res?.message || '저장에 실패했어요.', 'error');
      break;
    }

    case 'close-modal': {
      closeModal();
      break;
    }
  }
});

/* ===========================
 * Form Submit Delegation
 * =========================== */

document.addEventListener('submit', async (event) => {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();

  const formType = form.getAttribute('data-form');
  const fd = new FormData(form);

  switch (formType) {
    case 'inline-nickname': {
      const nick = String(fd.get('nickname') || '').trim();
      if (!nick) return;
      store.setUserName(nick, { hideBar: true });
      showToast(`'${nick}'님으로 설정되었어요!`, 'success');
      break;
    }

    case 'save-nickname': {
      const nick = String(fd.get('nickname') || '').trim();
      if (!nick) return;
      store.setUserName(nick, { hideBar: true });
      closeModal();
      showToast(`'${nick}'님으로 변경했어요!`, 'success');
      break;
    }

    case 'save-meta': {
      const meta = {
        title: String(fd.get('title') || '').trim() || '우리 가족 2박 3일 여행',
        startDate: String(fd.get('startDate') || '').trim(),
        notice: String(fd.get('notice') || '').trim()
      };
      closeModal();
      const res = await store.saveMeta(meta);
      if (res?.ok) showToast('여행 정보를 저장했어요!', 'success');
      else showToast(res?.message || '저장에 실패했어요.', 'error');
      break;
    }

    case 'save-schedule': {
      const id = String(fd.get('id') || '').trim();
      const versionStr = String(fd.get('version') || '').trim();
      const expectedVersion = id && versionStr ? Number(versionStr) : undefined;
      const item = {
        id: id || undefined,
        day: Number(fd.get('day')) || 1,
        time: String(fd.get('time') || '10:00'),
        category: String(fd.get('category') || 'tour'),
        status: String(fd.get('status') || 'confirmed'),
        title: String(fd.get('title') || '').trim(),
        place: String(fd.get('place') || '').trim(),
        mapUrl: String(fd.get('mapUrl') || '').trim(),
        memo: String(fd.get('memo') || '').trim()
      };
      if (!item.title) {
        showToast('일정 제목을 입력해 주세요.', 'error');
        return;
      }
      closeModal();
      const res = await store.upsertSchedule(item, { expectedVersion });
      if (res?.conflict) {
        pendingConflict = { entity: 'schedule', latestItem: res.latestItem, myDraft: item };
        openModal(renderConflictModal(pendingConflict));
      } else if (res?.ok) {
        showToast(id ? '일정을 수정했어요!' : '새 일정을 추가했어요!', 'success');
      } else {
        showToast(res?.message || '일정 저장에 실패했어요.', 'error');
      }
      break;
    }

    case 'save-restaurant': {
      const id = String(fd.get('id') || '').trim();
      const versionStr = String(fd.get('version') || '').trim();
      const expectedVersion = id && versionStr ? Number(versionStr) : undefined;

      const selectedChips = Array.from(form.querySelectorAll('[data-action="toggle-tag-chip"].selected'))
        .map((btn) => btn.getAttribute('data-tag'));
      const extraRaw = String(fd.get('extraTags') || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const tags = Array.from(new Set([...selectedChips, ...extraRaw]));

      const item = {
        id: id || undefined,
        slot: String(fd.get('slot') || 'd1_lunch'),
        name: String(fd.get('name') || '').trim(),
        menu: String(fd.get('menu') || '').trim(),
        price: String(fd.get('price') || '').trim(),
        tags,
        mapUrl: String(fd.get('mapUrl') || '').trim(),
        memo: String(fd.get('memo') || '').trim(),
        autoVote: !id && fd.get('autoVote') === 'on'
      };
      if (!item.name) {
        showToast('식당 이름을 입력해 주세요.', 'error');
        return;
      }
      closeModal();
      const res = await store.upsertRestaurant(item, { expectedVersion });
      if (res?.conflict) {
        pendingConflict = { entity: 'restaurant', latestItem: res.latestItem, myDraft: item };
        openModal(renderConflictModal(pendingConflict));
      } else if (res?.ok) {
        showToast(id ? '식당 정보를 수정했어요!' : '식당 후보를 추가했어요!', 'success');
      } else {
        showToast(res?.message || '저장에 실패했어요.', 'error');
      }
      break;
    }

    case 'confirm-promote': {
      const payload = {
        restaurantId: String(fd.get('restaurantId') || ''),
        day: Number(fd.get('day')) || 1,
        time: String(fd.get('time') || '12:30'),
        title: String(fd.get('title') || '').trim(),
        memo: String(fd.get('memo') || '').trim()
      };
      closeModal();
      const res = await store.promoteRestaurantToSchedule(payload);
      if (res?.ok) {
        showToast(`${payload.day}일차 확정 일정에 반영했어요!`, 'success');
        store.setUI({ activeTab: 'schedule', dayFilter: payload.day });
      } else {
        showToast(res?.message || '일정 반영에 실패했어요.', 'error');
      }
      break;
    }

    case 'quick-checklist': {
      const text = String(fd.get('text') || '').trim();
      const category = String(fd.get('category') || 'memo');
      if (!text) return;
      const input = form.querySelector('input[name="text"]');
      if (input) input.value = '';
      const res = await store.upsertChecklist({ category, text, checked: false });
      if (res?.ok) showToast('메모를 추가했어요!', 'success');
      else showToast(res?.message || '추가에 실패했어요.', 'error');
      break;
    }

    case 'save-checklist-edit': {
      const id = String(fd.get('id') || '').trim();
      const versionStr = String(fd.get('version') || '').trim();
      const expectedVersion = id && versionStr ? Number(versionStr) : undefined;
      const item = {
        id,
        category: String(fd.get('category') || 'memo'),
        text: String(fd.get('text') || '').trim()
      };
      if (!item.text) return;
      closeModal();
      const res = await store.upsertChecklist(item, { expectedVersion });
      if (res?.conflict) {
        pendingConflict = { entity: 'checklist', latestItem: res.latestItem, myDraft: item };
        openModal(renderConflictModal(pendingConflict));
      } else if (res?.ok) {
        showToast('메모를 수정했어요!', 'success');
      } else {
        showToast(res?.message || '수정에 실패했어요.', 'error');
      }
      break;
    }

    case 'connect-sheet': {
      const apiUrl = String(fd.get('apiUrl') || '').trim();
      const pin = String(fd.get('pin') || '').trim();
      if (!isValidAppsScriptUrl(apiUrl)) {
        showToast('올바른 웹 앱 URL(https://script.google.com/...)을 입력해 주세요.', 'error');
        return;
      }
      showToast('구글 시트 연결 테스트 중...', 'default');
      const res = await store.connectRemote(apiUrl, pin);
      if (res?.ok) {
        const isDefault = Boolean(store.state.defaultApiUrl && apiUrl === store.state.defaultApiUrl);
        if (isDefault) {
          history.replaceState(null, '', window.location.pathname + window.location.search);
        } else {
          const shareHash = `#api=${encodeURIComponent(apiUrl)}`;
          history.replaceState(null, '', window.location.pathname + window.location.search + shareHash);
        }
        showToast('구글 시트 연결 완료! 이제 가족과 실시간 동기화됩니다.', 'success');
        store.setUI({ activeTab: 'schedule' });
      } else if (res?.pinRequired) {
        openModal(renderPinPromptModal(res.message));
      } else {
        showToast(res?.message || '연결에 실패했어요.', 'error');
      }
      break;
    }

    case 'update-sheet-pin': {
      const newPin = String(fd.get('newPin') || '').trim();
      const res = await store.saveMeta({ pin: newPin }, { pinChanged: true });
      if (res?.ok) {
        showToast(newPin ? '가족 PIN 보호를 설정했어요!' : '가족 PIN 보호를 해제했어요 (링크 클릭 즉시 입장).', 'success');
      } else {
        showToast(res?.message || 'PIN 변경에 실패했어요.', 'error');
      }
      break;
    }

    case 'submit-pin': {
      const pin = String(fd.get('pin') || '').trim();
      store.setPin(pin);
      const res = await store.syncNow({ forceFull: true });
      if (res?.ok) {
        closeModal();
        showToast('가족 여행 플래너에 입장했어요!', 'success');
      } else {
        openModal(renderPinPromptModal(res?.message || '비밀번호가 일치하지 않습니다.'));
      }
      break;
    }
  }
});

// ESC 키로 모달 닫기
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && currentModalOpen && !store.state.pinRequired) {
    closeModal();
  }
});

// 탭이 다시 보일 때 / 온라인 복귀 시 즉시 동기화
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && store.state.mode === 'remote' && !store.state.pinRequired) {
    store.syncNow({ forceFull: false, silent: true });
  }
});

window.addEventListener('online', () => {
  if (store.state.mode === 'remote') {
    store.syncNow({ forceFull: false });
  }
});

window.addEventListener('hashchange', async () => {
  if (store.applyShareHash(window.location.hash)) {
    await store.syncNow({ forceFull: true });
    store.startPolling();
    showToast('공유된 가족 시트에 자동 연결되었어요!', 'success');
  }
});

// 초기 부트스트랩
store.subscribe(render);
render();
store.init(window.location.hash).then(() => {
  if (store.state.ui.activeTab === 'setup') {
    loadCodeGsSource();
  }
});
