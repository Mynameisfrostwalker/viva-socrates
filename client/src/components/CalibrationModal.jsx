import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Volume2,
  Mic,
  MicOff,
  Download,
  RefreshCw,
} from 'lucide-react';
import { fetchHealth } from '../utils/api.js';
import { playExamBell } from '../utils/soundscape.js';

const EASE = [0.19, 1, 0.22, 1];

export default function CalibrationModal({
  open,
  onClose,
  health,
  onHealthUpdate,
  apiKey,
  onSaveApiKey,
  prefs,
  onUpdatePrefs,
  voice,
  canInstallPWA,
  isStandalone,
  onInstallPWA,
}) {
  const [keyDraft, setKeyDraft] = useState(apiKey || '');
  const [showKey, setShowKey] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [connFeedback, setConnFeedback] = useState(null);

  const [micTesting, setMicTesting] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micTestError, setMicTestError] = useState('');
  const micStreamRef = useRef(null);
  const micRafRef = useRef(0);
  const micCtxRef = useRef(null);

  useEffect(() => {
    setKeyDraft(apiKey || '');
  }, [apiKey, open]);

  const stopMicCheck = () => {
    if (micRafRef.current) cancelAnimationFrame(micRafRef.current);
    micRafRef.current = 0;
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (micCtxRef.current) {
      micCtxRef.current.close().catch(() => {});
      micCtxRef.current = null;
    }
    setMicTesting(false);
    setMicLevel(0);
  };

  useEffect(() => {
    if (!open) {
      stopMicCheck();
      return undefined;
    }
    const onEsc = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => {
      window.removeEventListener('keydown', onEsc);
      stopMicCheck();
    };
  }, [open, onClose]);

  const handleSaveAndTestKey = async () => {
    const clean = keyDraft.trim();
    onSaveApiKey(clean);
    setTestingConn(true);
    setConnFeedback(null);
    try {
      const data = await fetchHealth(clean, { verifyKey: Boolean(clean) });
      onHealthUpdate?.(data);
      const kv = data?.keyVerification;
      if (kv && kv.valid === false) {
        setConnFeedback({
          ok: false,
          text: `Key check failed: ${kv.error || kv.reason || 'Invalid or unauthorized Gemini API key.'}`,
        });
      } else {
        const hasKey = Boolean(data?.geminiReady || data?.serverHasGeminiKey || clean);
        setConnFeedback({
          ok: true,
          text: hasKey
            ? `Verified · ${data?.lecturerCount || 0} examiners & ${data?.slideCount || 0} slides ready · Gemini Live (${data?.model || '2.5 Flash'}) active.`
            : `Connected · ${data?.lecturerCount || 0} examiners & ${data?.slideCount || 0} slides ready · Running built-in slide-grounded engine.`,
        });
      }
    } catch (err) {
      setConnFeedback({
        ok: false,
        text: err?.message || 'Could not reach /api/health.',
      });
    } finally {
      setTestingConn(false);
    }
  };

  const handleTestVoice = () => {
    playExamBell('normal', prefs.soundEnabled);
    voice.speak({
      text: 'Good morning. Examine the anion gap on your sheet and defend your biochemical reasoning from first principles.',
      lecturer: {
        voiceProfile: {
          gender: 'male',
          geminiVoice: 'Charon',
          pitch: 0.94,
          rate: 0.98,
          toneDescription: 'Measured senior medical consultant',
        },
      },
      difficulty: 'normal',
    });
  };

  const handleToggleMicCheck = async () => {
    if (micTesting) {
      stopMicCheck();
      return;
    }
    setMicTestError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      micCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);

      const data = new Uint8Array(analyser.fftSize);
      setMicTesting(true);

      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        setMicLevel(Math.min(100, Math.round(rms * 380)));
        micRafRef.current = requestAnimationFrame(tick);
      };
      micRafRef.current = requestAnimationFrame(tick);
    } catch {
      setMicTestError(
        'Microphone access denied or unavailable. Check browser site permissions.'
      );
    }
  };

  const englishVoices = (voice.availableVoices || []).filter((v) =>
    /^en(-|_|$)/i.test(v.lang)
  );
  const voiceList = englishVoices.length > 0 ? englishVoices : voice.availableVoices || [];

  const serverHasKey = Boolean(health?.serverHasGeminiKey);
  const clientHasKey = Boolean(apiKey && apiKey.trim());
  const statusLabel = serverHasKey
    ? 'Gemini Live (Server Key)'
    : clientHasKey
    ? 'Gemini Live (Personal Key)'
    : 'Offline Slide-Grounded Engine';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-ink/55 p-4 backdrop-blur-[2px]"
        >
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.22, ease: EASE }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="calibration-title"
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden border border-ink/20 bg-paper text-ink shadow-sheet"
          >
            {/* Header */}
            <div className="flex items-start justify-between border-b border-ink/15 px-7 py-5">
              <div>
                <div className="font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
                  Settings
                </div>
                <h2
                  id="calibration-title"
                  className="mt-0.5 font-display text-3xl text-ink"
                >
                  Voice, Gemini API &amp; Audio
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close settings"
                className="p-1.5 text-ink-muted transition-colors hover:text-ink"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Body */}
            <div className="space-y-7 overflow-y-auto px-7 py-6">
              {/* 1. Live Backend Status */}
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-ink/15 pb-5">
                <div>
                  <div className="font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                    Backend Status
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-sm font-medium text-ink">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        serverHasKey || clientHasKey ? 'bg-sage' : 'bg-ink-faint'
                      }`}
                    />
                    <span>{statusLabel}</span>
                  </div>
                </div>
                <div className="font-mono text-xs tabular-nums text-ink-muted">
                  {health?.lecturerCount ?? '—'} Examiners · {health?.slideCount ?? '—'} Slides
                </div>
              </div>

              {/* 2. Personal Gemini API Key */}
              <div>
                <label
                  htmlFor="gemini-api-key-input"
                  className="block font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase"
                >
                  Gemini API Key (Optional BYOK)
                </label>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                  Stored locally in your browser only and sent via{' '}
                  <code className="font-mono text-ink">x-gemini-api-key</code>. Enables
                  Gemini 2.5 Flash reasoning, neural examiner voices, and medical audio
                  transcription. Without a key, the built-in slide engine still runs.
                </p>

                <div className="mt-3 flex flex-col gap-2.5 sm:flex-row">
                  <div className="relative flex-1">
                    <input
                      id="gemini-api-key-input"
                      type={showKey ? 'text' : 'password'}
                      value={keyDraft}
                      onChange={(e) => setKeyDraft(e.target.value)}
                      placeholder="AIzaSy..."
                      className="w-full border border-ink/25 bg-paper-bright py-2.5 pl-3 pr-9 font-mono text-xs text-ink placeholder-ink-faint focus:border-ink focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((s) => !s)}
                      aria-label={showKey ? 'Hide API key' : 'Show API key'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink"
                    >
                      {showKey ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={testingConn}
                    onClick={handleSaveAndTestKey}
                    className="inline-flex items-center justify-center gap-2 bg-ink px-4 py-2.5 text-xs font-medium text-paper transition-colors hover:bg-vermilion disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${testingConn ? 'animate-spin' : ''}`}
                    />
                    <span>Save &amp; Test</span>
                  </button>

                  {clientHasKey && (
                    <button
                      type="button"
                      onClick={() => {
                        setKeyDraft('');
                        onSaveApiKey('');
                        setConnFeedback({
                          ok: true,
                          text: 'Personal API key cleared from this browser.',
                        });
                      }}
                      className="border border-vermilion/40 px-3 py-2.5 text-xs font-medium text-vermilion hover:bg-vermilion hover:text-paper"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {connFeedback && (
                  <div
                    className={`mt-3 flex items-start gap-2 border-l-2 px-3 py-2 text-xs ${
                      connFeedback.ok
                        ? 'border-sage bg-sage-soft text-sage'
                        : 'border-vermilion bg-vermilion-soft text-vermilion'
                    }`}
                  >
                    {connFeedback.ok ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{connFeedback.text}</span>
                  </div>
                )}
              </div>

              {/* 3. Voice & Speech Recognition */}
              <div className="space-y-5 border-t border-ink/15 pt-6">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="voice-engine-select"
                      className="block font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase"
                    >
                      Voice Engine
                    </label>
                    <select
                      id="voice-engine-select"
                      value={prefs.voiceEngine}
                      onChange={(e) => onUpdatePrefs({ voiceEngine: e.target.value })}
                      className="mt-1.5 w-full border border-ink/25 bg-paper-bright px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
                    >
                      <option value="auto">Auto (Gemini → Browser fallback)</option>
                      <option value="browser">Browser Speech Only</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="stt-mode-select"
                      className="block font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase"
                    >
                      Speech Recognition (STT)
                    </label>
                    <select
                      id="stt-mode-select"
                      value={prefs.sttMode}
                      onChange={(e) => onUpdatePrefs({ sttMode: e.target.value })}
                      className="mt-1.5 w-full border border-ink/25 bg-paper-bright px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
                    >
                      <option value="auto">Auto (Web Speech → Gemini fallback)</option>
                      <option value="gemini">Gemini Medical Audio STT</option>
                    </select>
                  </div>
                </div>

                {/* Browser Voice + Sample */}
                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="browser-voice-select"
                      className="font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase"
                    >
                      Browser Voice
                    </label>
                    <button
                      type="button"
                      onClick={handleTestVoice}
                      className="inline-flex items-center gap-1.5 border-b border-ink/35 pb-0.5 text-xs font-medium text-ink hover:border-vermilion hover:text-vermilion"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      <span>Sample Voice</span>
                    </button>
                  </div>
                  <select
                    id="browser-voice-select"
                    value={prefs.browserVoiceURI}
                    onChange={(e) => onUpdatePrefs({ browserVoiceURI: e.target.value })}
                    className="mt-1.5 w-full border border-ink/25 bg-paper-bright px-3 py-2 text-xs text-ink focus:border-ink focus:outline-none"
                  >
                    <option value="">Auto-Match Examiner Gender (Recommended)</option>
                    {voiceList.map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.name} ({v.lang})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Speech Rate & Silence Pause */}
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                  <div>
                    <div className="flex justify-between font-mono text-[10px] text-ink-muted uppercase">
                      <span>Speech Rate</span>
                      <span className="tabular-nums text-ink">
                        {prefs.speechRate.toFixed(2)}x
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0.8"
                      max="1.25"
                      step="0.05"
                      value={prefs.speechRate}
                      onChange={(e) =>
                        onUpdatePrefs({ speechRate: parseFloat(e.target.value) })
                      }
                      className="ink-slider mt-3 w-full"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between font-mono text-[10px] text-ink-muted uppercase">
                      <span>Silence Pause</span>
                      <span className="tabular-nums text-ink">
                        {(prefs.silenceTimeoutMs / 1000).toFixed(1)}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min="1400"
                      max="3600"
                      step="200"
                      value={prefs.silenceTimeoutMs}
                      onChange={(e) =>
                        onUpdatePrefs({ silenceTimeoutMs: parseInt(e.target.value, 10) })
                      }
                      className="ink-slider mt-3 w-full"
                    />
                  </div>
                </div>

                {/* Toggles */}
                <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3">
                  <label className="flex cursor-pointer items-center justify-between bg-paper-alt px-3.5 py-2.5 text-xs font-medium text-ink">
                    <span>Hands-Free Listen</span>
                    <input
                      type="checkbox"
                      checked={prefs.handsFree}
                      onChange={(e) => onUpdatePrefs({ handsFree: e.target.checked })}
                      className="accent-ink"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center justify-between bg-paper-alt px-3.5 py-2.5 text-xs font-medium text-ink">
                    <span>Exam Bell &amp; Cues</span>
                    <input
                      type="checkbox"
                      checked={prefs.soundEnabled}
                      onChange={(e) => onUpdatePrefs({ soundEnabled: e.target.checked })}
                      className="accent-ink"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center justify-between bg-paper-alt px-3.5 py-2.5 text-xs font-medium text-ink">
                    <span>Bedside ECG Pip</span>
                    <input
                      type="checkbox"
                      checked={prefs.ecgAudioEnabled}
                      onChange={(e) =>
                        onUpdatePrefs({ ecgAudioEnabled: e.target.checked })
                      }
                      className="accent-ink"
                    />
                  </label>
                </div>
              </div>

              {/* 4. Live Microphone Test */}
              <div className="border-t border-ink/15 pt-6">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                    Live Microphone Check
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleMicCheck}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium transition-colors ${
                      micTesting
                        ? 'bg-sage text-paper'
                        : 'border border-ink/25 text-ink hover:border-ink'
                    }`}
                  >
                    {micTesting ? (
                      <MicOff className="h-3.5 w-3.5" />
                    ) : (
                      <Mic className="h-3.5 w-3.5" />
                    )}
                    <span>{micTesting ? 'Stop Check' : 'Test Microphone'}</span>
                  </button>
                </div>
                <div className="mt-3 h-2 w-full bg-paper-alt">
                  <div
                    className={`h-full transition-all duration-75 ${
                      micLevel > 80
                        ? 'bg-vermilion'
                        : micLevel > 20
                        ? 'bg-sage'
                        : 'bg-ink'
                    }`}
                    style={{ width: `${micLevel}%` }}
                  />
                </div>
                {micTestError && (
                  <p className="mt-2 text-xs text-vermilion">{micTestError}</p>
                )}
              </div>

              {/* 5. Installable App */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-ink/15 pt-6">
                <div className="max-w-md">
                  <div className="font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                    Installable App
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    {isStandalone
                      ? 'Running in installed standalone app mode.'
                      : canInstallPWA
                      ? 'Install Viva Socrates to your home screen or desktop taskbar.'
                      : 'On iOS Safari tap Share → Add to Home Screen. On Windows, run desktop/build-desktop.ps1 for a native launcher.'}
                  </p>
                </div>
                {canInstallPWA && (
                  <button
                    type="button"
                    onClick={onInstallPWA}
                    className="inline-flex items-center gap-1.5 bg-ink px-4 py-2 text-xs font-medium text-paper hover:bg-vermilion"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Install App</span>
                  </button>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="flex justify-end border-t border-ink/15 px-7 py-4">
              <button
                type="button"
                onClick={onClose}
                className="bg-ink px-6 py-2 text-xs font-medium text-paper transition-colors hover:bg-vermilion"
              >
                Done
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
