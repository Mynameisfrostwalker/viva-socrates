import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X,
  KeyRound,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Volume2,
  Mic,
  MicOff,
  Download,
  RefreshCw,
  Monitor,
} from 'lucide-react';
import { fetchHealth } from '../utils/api.js';
import { playExamBell } from '../utils/soundscape.js';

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

  // Live microphone test meter state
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
            ? `Verified · ${data?.lecturerCount || 0} consultants & ${data?.slideCount || 0} slides ready · Gemini Live (${data?.model || '2.5 Flash'}) active.`
            : `Connected · ${data?.lecturerCount || 0} consultants & ${data?.slideCount || 0} slides ready · Running Slide-Grounded Offline Socratic Engine.`,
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
      text: 'Good morning, candidate. Take a breath, examine the anion gap on your sheet, and defend your biochemical reasoning.',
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
    ? 'Gemini Live (Personal BYOK)'
    : 'Offline Socratic Engine (No Gemini Key)';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-obsidian-950/85 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.25 }}
            onClick={(e) => e.stopPropagation()}
            className="corner-brackets plaque-surface flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-brass-500/20 px-6 py-4">
              <div>
                <div className="font-mono text-[10px] tracking-[0.24em] text-brass-400 uppercase">
                  STUDIO &amp; ENGINE CALIBRATION
                </div>
                <h2 className="mt-0.5 font-serif text-2xl font-medium text-vellum-50">
                  Voice Studio, Gemini API &amp; App Setup
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="border border-brass-500/25 p-2 text-vellum-300 hover:border-brass-300 hover:text-vellum-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="space-y-6 overflow-y-auto px-6 py-5">
              {/* 1. Live Backend Status Banner */}
              <div className="flex flex-wrap items-center justify-between gap-3 border border-brass-500/20 bg-obsidian-950/80 p-4">
                <div className="flex items-center gap-3">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      serverHasKey || clientHasKey
                        ? 'bg-formalin-400 shadow-[0_0_10px_#82A896]'
                        : 'bg-brass-400'
                    }`}
                  />
                  <div>
                    <div className="font-mono text-[10px] tracking-[0.18em] text-vellum-400 uppercase">
                      ENGINE STATUS
                    </div>
                    <div className="text-xs font-medium text-vellum-100">
                      {statusLabel}
                    </div>
                  </div>
                </div>
                <div className="font-mono text-[10px] text-vellum-500">
                  {health?.lecturerCount ?? '—'} Lecturers · {health?.slideCount ?? '—'} Slides
                </div>
              </div>

              {/* 2. Personal Gemini API Key (BYOK) */}
              <div>
                <div className="mb-2 flex items-center gap-2 font-mono text-[10px] tracking-[0.2em] text-brass-300 uppercase">
                  <KeyRound className="h-3.5 w-3.5" />
                  GEMINI API KEY (OPTIONAL PERSONAL BYOK)
                </div>
                <p className="mb-3 text-xs leading-relaxed text-vellum-400">
                  Stored locally in your browser only and forwarded via{' '}
                  <code className="font-mono text-[11px] text-vellum-200">
                    x-gemini-api-key
                  </code>
                  . Enables Gemini 2.5 Flash Socratic reasoning, Gemini Neural Examiner
                  Voices, and Gemini medical audio transcription. Without a key, the
                  built-in slide-grounded Socratic engine still works 100% offline.
                </p>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={keyDraft}
                      onChange={(e) => setKeyDraft(e.target.value)}
                      placeholder="AIzaSy..."
                      className="w-full border border-brass-500/25 bg-obsidian-950 py-2.5 pl-3 pr-9 font-mono text-xs text-vellum-100 placeholder-vellum-500/60 focus:border-brass-300 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((s) => !s)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-vellum-500 hover:text-vellum-200"
                    >
                      {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={testingConn}
                    onClick={handleSaveAndTestKey}
                    className="inline-flex items-center justify-center gap-1.5 border border-brass-300/70 bg-brass-500/15 px-4 py-2.5 font-mono text-[10px] tracking-[0.18em] text-brass-300 uppercase hover:bg-brass-500 hover:text-obsidian-950 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${testingConn ? 'animate-spin' : ''}`} />
                    Save &amp; Test
                  </button>

                  {clientHasKey && (
                    <button
                      type="button"
                      onClick={() => {
                        setKeyDraft('');
                        onSaveApiKey('');
                        setConnFeedback({ ok: true, text: 'Personal API key cleared from browser.' });
                      }}
                      className="border border-arterial-500/35 px-3 py-2.5 font-mono text-[10px] tracking-[0.15em] text-arterial-400 uppercase hover:bg-arterial-900/30"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {connFeedback && (
                  <div
                    className={`mt-2.5 flex items-center gap-2 border px-3 py-2 text-xs ${
                      connFeedback.ok
                        ? 'border-formalin-500/40 bg-formalin-500/10 text-formalin-400'
                        : 'border-arterial-500/40 bg-arterial-900/25 text-arterial-400'
                    }`}
                  >
                    {connFeedback.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{connFeedback.text}</span>
                  </div>
                )}
              </div>

              {/* 3. Voice Synthesis & Speech Recognition */}
              <div className="space-y-4 border-t border-brass-500/18 pt-5">
                <div className="font-mono text-[10px] tracking-[0.2em] text-brass-300 uppercase">
                  EXAMINER VOICE &amp; LISTENING STUDIO
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {/* TTS Engine */}
                  <div>
                    <label className="block font-mono text-[10px] tracking-[0.16em] text-vellum-400 uppercase">
                      EXAMINER VOICE ENGINE
                    </label>
                    <select
                      value={prefs.voiceEngine}
                      onChange={(e) => onUpdatePrefs({ voiceEngine: e.target.value })}
                      className="mt-1.5 w-full border border-brass-500/25 bg-obsidian-950 px-3 py-2 text-xs text-vellum-100 focus:border-brass-300 focus:outline-none"
                    >
                      <option value="auto">Auto (Gemini Neural → Browser Fallback)</option>
                      <option value="browser">Browser Speech Only (Zero Latency)</option>
                    </select>
                  </div>

                  {/* STT Engine */}
                  <div>
                    <label className="block font-mono text-[10px] tracking-[0.16em] text-vellum-400 uppercase">
                      SPEECH RECOGNITION (STT)
                    </label>
                    <select
                      value={prefs.sttMode}
                      onChange={(e) => onUpdatePrefs({ sttMode: e.target.value })}
                      className="mt-1.5 w-full border border-brass-500/25 bg-obsidian-950 px-3 py-2 text-xs text-vellum-100 focus:border-brass-300 focus:outline-none"
                    >
                      <option value="auto">Auto (Live Web Speech → Gemini Fallback)</option>
                      <option value="gemini">Gemini Medical Audio STT (Highest Medical Accuracy)</option>
                    </select>
                  </div>
                </div>

                {/* Browser Voice Selector + Sample Button */}
                <div>
                  <div className="flex items-center justify-between">
                    <label className="font-mono text-[10px] tracking-[0.16em] text-vellum-400 uppercase">
                      BROWSER FALLBACK VOICE
                    </label>
                    <button
                      type="button"
                      onClick={handleTestVoice}
                      className="inline-flex items-center gap-1 font-mono text-[10px] tracking-[0.14em] text-brass-300 hover:text-vellum-50 uppercase"
                    >
                      <Volume2 className="h-3 w-3" />
                      Sample Examiner Voice
                    </button>
                  </div>
                  <select
                    value={prefs.browserVoiceURI}
                    onChange={(e) => onUpdatePrefs({ browserVoiceURI: e.target.value })}
                    className="mt-1.5 w-full border border-brass-500/25 bg-obsidian-950 px-3 py-2 text-xs text-vellum-100 focus:border-brass-300 focus:outline-none"
                  >
                    <option value="">Auto-Match Lecturer Gender (Recommended)</option>
                    {voiceList.map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.name} ({v.lang})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Speech Rate & Auto-Silence Sliders */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <div className="flex justify-between font-mono text-[10px] text-vellum-400 uppercase">
                      <span>SPEECH CADENCE</span>
                      <span className="text-brass-300">{prefs.speechRate.toFixed(2)}x</span>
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
                      className="brass-slider mt-2 w-full"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between font-mono text-[10px] text-vellum-400 uppercase">
                      <span>HANDS-FREE PAUSE COMMIT</span>
                      <span className="text-brass-300">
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
                      className="brass-slider mt-2 w-full"
                    />
                  </div>
                </div>

                {/* Acoustic & Hands-Free Switches */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <label className="flex cursor-pointer items-center justify-between border border-brass-500/20 bg-obsidian-950/70 px-3 py-2.5 text-xs">
                    <span className="text-vellum-200">Hands-Free Listen</span>
                    <input
                      type="checkbox"
                      checked={prefs.handsFree}
                      onChange={(e) => onUpdatePrefs({ handsFree: e.target.checked })}
                      className="accent-brass-500"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center justify-between border border-brass-500/20 bg-obsidian-950/70 px-3 py-2.5 text-xs">
                    <span className="text-vellum-200">Brass Bell &amp; Cues</span>
                    <input
                      type="checkbox"
                      checked={prefs.soundEnabled}
                      onChange={(e) => onUpdatePrefs({ soundEnabled: e.target.checked })}
                      className="accent-brass-500"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center justify-between border border-brass-500/20 bg-obsidian-950/70 px-3 py-2.5 text-xs">
                    <span className="text-vellum-200">Bedside ECG Pip</span>
                    <input
                      type="checkbox"
                      checked={prefs.ecgAudioEnabled}
                      onChange={(e) =>
                        onUpdatePrefs({ ecgAudioEnabled: e.target.checked })
                      }
                      className="accent-brass-500"
                    />
                  </label>
                </div>
              </div>

              {/* 4. Live Microphone Calibration Meter */}
              <div className="border-t border-brass-500/18 pt-5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] tracking-[0.2em] text-brass-300 uppercase">
                    MICROPHONE CALIBRATION CHECK
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleMicCheck}
                    className={`inline-flex items-center gap-1.5 border px-3 py-1.5 font-mono text-[10px] tracking-[0.16em] uppercase ${
                      micTesting
                        ? 'border-formalin-400 bg-formalin-500/20 text-formalin-400'
                        : 'border-brass-500/30 bg-obsidian-950 text-vellum-200 hover:border-brass-300'
                    }`}
                  >
                    {micTesting ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                    {micTesting ? 'Stop Check' : 'Test Microphone'}
                  </button>
                </div>
                <div className="mt-3 h-2 w-full overflow-hidden bg-obsidian-800">
                  <div
                    className="h-full bg-gradient-to-r from-formalin-500 via-brass-400 to-arterial-500 transition-all duration-75"
                    style={{ width: `${micLevel}%` }}
                  />
                </div>
                {micTestError && (
                  <p className="mt-2 text-xs text-arterial-400">{micTestError}</p>
                )}
              </div>

              {/* 5. PWA & Native Desktop App Installation */}
              <div className="border-t border-brass-500/18 pt-5">
                <div className="flex flex-wrap items-center justify-between gap-4 border border-brass-500/20 bg-obsidian-950/75 p-4">
                  <div className="flex items-start gap-3">
                    <Monitor className="mt-0.5 h-4 w-4 shrink-0 text-brass-400" />
                    <div>
                      <div className="font-mono text-[10px] tracking-[0.18em] text-vellum-200 uppercase">
                        INSTALLABLE APP (MOBILE PWA &amp; WINDOWS DESKTOP)
                      </div>
                      <p className="mt-1 text-xs text-vellum-400">
                        {isStandalone
                          ? 'Running in installed standalone app mode.'
                          : canInstallPWA
                          ? 'Install Viva Socrates directly to your home screen or desktop taskbar.'
                          : 'On iOS Safari tap Share → Add to Home Screen. On Windows, run desktop/build-desktop.ps1 for a native VivaSocrates.exe launcher.'}
                      </p>
                    </div>
                  </div>
                  {canInstallPWA && (
                    <button
                      type="button"
                      onClick={onInstallPWA}
                      className="inline-flex items-center gap-1.5 border border-brass-300 bg-brass-500 px-4 py-2 font-mono text-[10px] font-semibold tracking-[0.18em] text-obsidian-950 uppercase hover:bg-brass-300"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Install App
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex justify-end border-t border-brass-500/20 px-6 py-3.5">
              <button
                type="button"
                onClick={onClose}
                className="border border-brass-400/60 bg-brass-500/15 px-5 py-2 font-mono text-[11px] tracking-[0.2em] text-brass-300 uppercase hover:bg-brass-500 hover:text-obsidian-950"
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
