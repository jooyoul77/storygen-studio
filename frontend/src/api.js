// StoryGenApp/frontend/src/api.js
const API_BASE_URL = import.meta.env?.VITE_API_BASE_URL || 'http://127.0.0.1:3005/api';

const storyboardRequest = async (route, data) => {
  const response = await fetch(API_BASE_URL + '/storyboard/' + route, data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || '요청에 실패했습니다 (' + response.status + ')');
  return result;
};

export const loadConfig = () => storyboardRequest('config');
export const generateStoryboardApi = async (sentence, shotCount, style, references, planOnly, targetDuration, manual, aspect) =>
  (await storyboardRequest('generate', { sentence, shotCount, style, references, planOnly, targetDuration, manual, aspect })).storyboard;
export const previewApi = async (storyboard, aspect) => (await storyboardRequest('preview', { storyboard, aspect })).clips;
export const generateVideoApi = (storyboard, index, expectedKeys, aspect) =>
  storyboardRequest('generate-video', { storyboard, index, expectedKeys, aspect });
export const regenerateShotImageApi = data => storyboardRequest('regenerate-shot', data);
export const getProgressApi = async id => {
  const response = await fetch(`${API_BASE_URL}/progress/${encodeURIComponent(id)}`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '진행률을 불러오지 못했습니다 (' + response.status + ')');
  return data.job || data;
};
export const cancelProgressApi = async id => {
  const response = await fetch(`${API_BASE_URL}/progress/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '작업을 중지하지 못했습니다 (' + response.status + ')');
  return data;
};
export const activeProgressApi = async () => {
  const response = await fetch(`${API_BASE_URL}/progress?active=1`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '진행률을 불러오지 못했습니다');
  return data.jobs || [];
};
export const importBridgeApi = (bridge, assets) => bridgeRequest('import', { bridge, assets });
export const exportBridgeApi = project => bridgeRequest('export', { project });
export const exportSianApi = payload => bridgeRequest('export-sian', payload);
const projectRequest = async (route, method = 'GET', data) => {
  const response = await fetch(API_BASE_URL + '/projects/' + route, data === undefined ? { method } : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || '프로젝트 요청 실패 (' + response.status + ')');
  return result;
};
export const getProjectApi = async id => (await projectRequest(encodeURIComponent(id))).story;
export const startAutopilotApi = (projectId, options = {}) => projectRequest(encodeURIComponent(projectId) + '/autopilot', 'POST', options);
export const getAutopilotApi = async id => (await projectRequest(encodeURIComponent(id) + '/autopilot')).run;
export const bakeProjectApi = (projectId, options = {}) => projectRequest(encodeURIComponent(projectId) + '/bake', 'POST', options);
export const getBakeApi = async id => (await projectRequest(encodeURIComponent(id) + '/bake')).run;
// 등록된 굽기 스킬(렌더러) 카탈로그
const bakeSkillsCache = { promise: null };
export const listBakeSkillsApi = async ({ refresh = false } = {}) => {
  if (!bakeSkillsCache.promise || refresh) {
    bakeSkillsCache.promise = fetch(`${API_BASE_URL}/bake/skills`)
      .then(async response => {
        if (!response.ok) throw new Error('렌더러 목록을 읽지 못했습니다');
        const data = await response.json();
        return data.skills || [];
      })
      .catch(error => { bakeSkillsCache.promise = null; throw error; });
  }
  return bakeSkillsCache.promise;
};
const bridgeRequest = async (route, data) => {
  const response = await fetch(API_BASE_URL + '/bridge/' + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || '브리지 요청 실패 (' + response.status + ')');
  return result;
};
export const reviewApi = (storyboard, index, key) => storyboardRequest('review', { storyboard, index, key });
export const importImage = image => storyboardRequest('asset', { image });
export const assetUrl = id => new URL('/assets/' + id, new URL(API_BASE_URL, window.location.href)).href;
export const uploadImage = async file => {
  if (file.size > 14 * 1024 * 1024) throw new Error('14 MiB보다 작은 이미지를 선택하세요');
  const image = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('이미지를 읽지 못했습니다'));
    reader.readAsDataURL(file);
  });
  return importImage(image);
};

// Gallery APIs
export const listGalleryApi = async () => {
  const response = await fetch(`${API_BASE_URL}/gallery`);
  if (!response.ok) throw new Error('프로젝트 보관함을 읽지 못했습니다. 다시 시도하세요.');
  const data = await response.json();
  return data.stories || [];
};

export const saveGalleryApi = async (story) => {
  const response = await fetch(`${API_BASE_URL}/gallery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(story),
  });
  if (!response.ok) throw new Error('저장하지 못했습니다. 변경 사항은 현재 페이지에 남아 있습니다. 연결을 확인한 뒤 다시 저장하세요.');
  const data = await response.json();
  return data.story;
};

export const deleteGalleryApi = async (id) => {
  const response = await fetch(`${API_BASE_URL}/gallery/${id}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('프로젝트를 삭제하지 못했습니다. 다시 시도하세요.');
  const data = await response.json();
  return data.stories || [];
};

// Video Logs APIs
export const listVideoLogsApi = async () => {
  const response = await fetch(`${API_BASE_URL}/video-logs`);
  if (!response.ok) throw new Error('영상 로그를 읽지 못했습니다. 다시 시도하세요.');
  const data = await response.json();
  return data.logs || [];
};

export const getVideoLogApi = async (id) => {
  const response = await fetch(`${API_BASE_URL}/video-logs/${id}`);
  if (!response.ok) throw new Error('영상 로그를 읽지 못했습니다. 다시 시도하세요.');
  const data = await response.json();
  return data.log;
};

export const deleteVideoLogApi = async (id) => {
  const response = await fetch(`${API_BASE_URL}/video-logs/${id}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('영상 로그를 삭제하지 못했습니다. 다시 시도하세요.');
  return true;
};

export const clearVideoLogsApi = async () => {
  const response = await fetch(`${API_BASE_URL}/video-logs`, { method: 'DELETE' });
  if (!response.ok) throw new Error('영상 로그를 비우지 못했습니다. 다시 시도하세요.');
  return true;
};

// Storyboard Logs APIs
export const listStoryboardLogsApi = async () => {
  const response = await fetch(`${API_BASE_URL}/storyboard-logs`);
  if (!response.ok) throw new Error('스토리보드 로그를 읽지 못했습니다. 다시 시도하세요.');
  const data = await response.json();
  return data.logs || [];
};

export const getStoryboardLogApi = async (id) => {
  const response = await fetch(`${API_BASE_URL}/storyboard-logs/${id}`);
  if (!response.ok) throw new Error('스토리보드 로그를 읽지 못했습니다. 다시 시도하세요.');
  const data = await response.json();
  return data.log;
};

export const deleteStoryboardLogApi = async (id) => {
  const response = await fetch(`${API_BASE_URL}/storyboard-logs/${id}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('스토리보드 로그를 삭제하지 못했습니다. 다시 시도하세요.');
  return true;
};

export const clearStoryboardLogsApi = async () => {
  const response = await fetch(`${API_BASE_URL}/storyboard-logs`, { method: 'DELETE' });
  if (!response.ok) throw new Error('스토리보드 로그를 비우지 못했습니다. 다시 시도하세요.');
  return true;
};

export const dubApi = (shots, mapping, allowPaid) => storyboardRequest('dub', { shots, mapping, allowPaid });

export async function mixApi(url, tracks, sourceGain, narration) {
  const uploads = narration ? [narration] : [];
  for (const { file, gain } of tracks) {
    if (!file) continue;
    if (file.size > 32 * 1024 ** 2) throw new Error('음원 크기는 최대 32 MiB입니다');
    const res = await fetch(API_BASE_URL + '/storyboard/audio', {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    uploads.push({ id: data.id, gain });
  }
  return storyboardRequest('mix', { url, tracks: uploads, sourceGain });
}
