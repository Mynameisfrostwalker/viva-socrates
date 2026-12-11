const API_KEY_STORAGE = 'viva_socrates_gemini_key';
const PASSPHRASE_STORAGE = 'viva_socrates_access_phrase';
const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export const ACCESS_LOCKED_EVENT = 'viva:access-locked';

function buildApiUrl(path) {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE}${normalizedPath}`;
}

export function getStoredPassphrase() {
  try {
    return (localStorage.getItem(PASSPHRASE_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function setStoredPassphrase(phrase) {
  try {
    const clean = (phrase || '').trim();
    if (clean) {
      localStorage.setItem(PASSPHRASE_STORAGE, clean);
    } else {
      localStorage.removeItem(PASSPHRASE_STORAGE);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function clearStoredPassphrase() {
  try {
    localStorage.removeItem(PASSPHRASE_STORAGE);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getStoredApiKey() {
  try {
    return (localStorage.getItem(API_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function setStoredApiKey(key) {
  try {
    const clean = (key || '').trim();
    if (clean) {
      localStorage.setItem(API_KEY_STORAGE, clean);
    } else {
      localStorage.removeItem(API_KEY_STORAGE);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

async function requestJson(
  path,
  {
    method = 'GET',
    body,
    timeoutMs = 24000,
    apiKey,
    passphraseOverride,
    skipLockEvent = false,
  } = {}
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const key = apiKey !== undefined ? (apiKey || '').trim() : getStoredApiKey();
  if (key) {
    headers['x-gemini-api-key'] = key;
  }

  const passphrase =
    passphraseOverride !== undefined
      ? (passphraseOverride || '').trim()
      : getStoredPassphrase();
  if (passphrase) {
    headers['x-viva-passphrase'] = passphrase;
  }

  try {
    const res = await fetch(buildApiUrl(path), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text || `Unexpected response (${res.status})` };
    }

    if (!res.ok) {
      if (res.status === 401 && data?.code === 'ACCESS_LOCKED' && !skipLockEvent) {
        clearStoredPassphrase();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event(ACCESS_LOCKED_EVENT));
        }
      }
      const msg = data?.error || data?.message || `Request failed (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      err.code = data?.code;
      err.payload = data;
      throw err;
    }

    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      const timeoutErr = new Error('The examination server took too long to respond.');
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function verifyAccessPhrase(phrase) {
  return requestJson('/api/access/verify', {
    method: 'POST',
    body: { phrase: (phrase || '').trim() },
    timeoutMs: 12000,
    passphraseOverride: '',
    skipLockEvent: true,
  });
}

export function fetchHealth(apiKeyOverride, { verifyKey = false } = {}) {
  const qs = verifyKey ? '?verifyKey=1' : '';
  return requestJson(`/api/health${qs}`, {
    timeoutMs: verifyKey ? 14000 : 8000,
    apiKey: apiKeyOverride,
  });
}

export function fetchLecturers(department) {
  const query =
    department && department !== 'all'
      ? `?department=${encodeURIComponent(department)}`
      : '';
  return requestJson(`/api/lecturers${query}`, { timeoutMs: 10000 });
}

export function fetchLecturer(id) {
  return requestJson(`/api/lecturers/${encodeURIComponent(id)}`, { timeoutMs: 8000 });
}

export function fetchExternalExaminers(department) {
  const query =
    department && department !== 'all'
      ? `?department=${encodeURIComponent(department)}`
      : '';
  return requestJson(`/api/external-examiners${query}`, { timeoutMs: 10000 });
}

export function startViva({
  lecturerId,
  slideId,
  difficulty,
  studentName,
  panelMode,
  externalExaminerId,
  essayDefense = false,
  essayId,
}) {
  const body = { lecturerId, slideId, difficulty, studentName };
  if (panelMode) body.panelMode = panelMode;
  if (externalExaminerId) body.externalExaminerId = externalExaminerId;
  if (essayDefense) body.essayDefense = true;
  if (essayId) body.essayId = essayId;
  return requestJson('/api/viva/start', {
    method: 'POST',
    body,
    timeoutMs: 28000,
  });
}

export function respondViva({ sessionState, studentAnswer, responseTimeSec, requestedAction }) {
  return requestJson('/api/viva/respond', {
    method: 'POST',
    body: {
      sessionState,
      studentAnswer,
      responseTimeSec,
      requestedAction,
    },
    timeoutMs: 28000,
  });
}

export function debriefViva({ sessionState }) {
  return requestJson('/api/viva/debrief', {
    method: 'POST',
    body: { sessionState },
    timeoutMs: 32000,
  });
}

export function speakVoice({ text, voiceName, toneDescription, difficulty }) {
  return requestJson('/api/voice/speak', {
    method: 'POST',
    body: { text, voiceName, toneDescription, difficulty },
    timeoutMs: 13000,
  });
}

export function transcribeVoice({ audioBase64, mimeType, medicalContext }) {
  return requestJson('/api/voice/transcribe', {
    method: 'POST',
    body: { audioBase64, mimeType, medicalContext },
    timeoutMs: 22000,
  });
}

export function transcribeVivaAudio({ audioBase64, mimeType, topicHint }) {
  return requestJson('/api/viva/transcribe', {
    method: 'POST',
    body: { audioBase64, mimeType, topicHint },
    timeoutMs: 22000,
  });
}
