import { useState, useEffect, useCallback } from 'react';
import { getStoredApiKey, setStoredApiKey } from '../utils/api.js';

const PREFS_KEY = 'viva_socrates_prefs_v1';
const HISTORY_KEY = 'viva_socrates_history_v1';

const DEFAULT_PREFS = {
  voiceEngine: 'auto', // 'auto' (Gemini Neural -> Browser Fallback) | 'browser'
  sttMode: 'auto', // 'auto' (Parallel Gemini Audio + Web Speech) | 'gemini' | 'browser'
  speechLang: 'en-NG', // 'en-NG' | 'en-GB' | 'en-US'
  browserVoiceURI: '',
  speechRate: 1.0,
  handsFree: false,
  silenceTimeoutMs: 2800,
  soundEnabled: true,
  ecgAudioEnabled: false,
  studentName: '',
};

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function useSessionStore() {
  const [prefs, setPrefs] = useState(() => ({
    ...DEFAULT_PREFS,
    ...loadJSON(PREFS_KEY, {}),
  }));

  const [apiKey, setApiKeyState] = useState(() => getStoredApiKey());

  const [history, setHistory] = useState(() => {
    const loaded = loadJSON(HISTORY_KEY, []);
    return Array.isArray(loaded) ? loaded : [];
  });

  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState(null);
  const [isStandalone, setIsStandalone] = useState(false);

  // Detect standalone PWA mode & capture beforeinstallprompt
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
    setIsStandalone(standalone);

    const handleBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };

    const handleAppInstalled = () => {
      setDeferredInstallPrompt(null);
      setIsStandalone(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const updatePrefs = useCallback((patch) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const saveApiKey = useCallback((newKey) => {
    const clean = (newKey || '').trim();
    setStoredApiKey(clean);
    setApiKeyState(clean);
  }, []);

  const recordVivaResult = useCallback((entry) => {
    setHistory((prev) => {
      const next = [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: new Date().toISOString(),
          ...entry,
        },
        ...prev,
      ].slice(0, 30);
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
    try {
      localStorage.removeItem(HISTORY_KEY);
    } catch {
      // Ignore
    }
  }, []);

  const promptInstallPWA = useCallback(async () => {
    if (!deferredInstallPrompt) return false;
    try {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      if (outcome === 'accepted') {
        setDeferredInstallPrompt(null);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, [deferredInstallPrompt]);

  return {
    prefs,
    updatePrefs,
    apiKey,
    saveApiKey,
    history,
    recordVivaResult,
    clearHistory,
    canInstallPWA: Boolean(deferredInstallPrompt) && !isStandalone,
    isStandalone,
    promptInstallPWA,
  };
}
