import { useState, useRef, useEffect, useCallback } from 'react';
import { speakVoice, transcribeVivaAudio } from '../utils/api.js';
import {
  countMeaningfulSpokenWords,
  normalizeMedicalSpeech,
  pickBestMedicalAlternative,
} from '../utils/medicalSpeechNormalizer.js';
import { playMicCue } from '../utils/soundscape.js';

const MAX_RECORDING_MS = 45000;
const VALID_SPEECH_LANGS = new Set(['en-NG', 'en-GB', 'en-US']);

function base64ToArrayBuffer(base64) {
  const binary = window.atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function pickBestBrowserVoice(
  voices,
  preferredURI,
  gender = 'male',
  { preferAlternate = false, excludeURI = '' } = {}
) {
  if (!voices || voices.length === 0) return null;

  if (preferredURI && !preferAlternate) {
    const explicit = voices.find((v) => v.voiceURI === preferredURI);
    if (explicit) return explicit;
  }

  const english = voices.filter((v) => /^en(-|_|$)/i.test(v.lang));
  const pool = english.length > 0 ? english : voices;

  const maleHints = [
    'ryan',
    'daniel',
    'george',
    'arthur',
    'guy',
    'christopher',
    'oliver',
    'thomas',
    'uk english male',
    'male',
    'davis',
    'andrew',
  ];
  const femaleHints = [
    'sonia',
    'libby',
    'samantha',
    'serena',
    'martha',
    'kate',
    'aria',
    'jenny',
    'uk english female',
    'female',
    'hazel',
    'emma',
  ];
  const targetHints = gender === 'female' ? femaleHints : maleHints;

  const scoreVoice = (v) => {
    const name = `${v.name} ${v.voiceURI}`.toLowerCase();
    let score = 0;
    if (/natural|neural|online/i.test(name)) score += 35;
    if (/google uk|microsoft .* (sonia|ryan|libby|george|hazel)/i.test(name)) score += 28;
    if (/en-gb|en_gb/i.test(v.lang)) score += 16;
    if (/en-ng|en_ng/i.test(v.lang)) score += 18;
    if (/en-us|en_us/i.test(v.lang)) score += 10;
    if (targetHints.some((h) => name.includes(h))) score += 24;
    if (/espeak|compact/i.test(name)) score -= 25;
    return score;
  };

  const sorted = [...pool].sort((a, b) => scoreVoice(b) - scoreVoice(a));

  if (preferAlternate && sorted.length > 1) {
    const skip = excludeURI || preferredURI;
    const distinct = sorted.find((v) => v.voiceURI !== skip);
    if (distinct) return distinct;
    return sorted[1] || sorted[0];
  }

  return sorted[0] || null;
}

export function useVoiceViva({ prefs, serverHasGeminiKey, clientApiKey }) {
  const [voiceState, setVoiceState] = useState('idle'); // 'idle' | 'speaking' | 'listening' | 'transcribing'
  const [interimTranscript, setInterimTranscript] = useState('');
  const [finalTranscript, setFinalTranscript] = useState('');
  const [micError, setMicError] = useState('');
  const [activeTtsEngine, setActiveTtsEngine] = useState(null); // 'gemini' | 'browser' | null
  const [availableVoices, setAvailableVoices] = useState([]);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  const SpeechRecognitionCtor =
    typeof window !== 'undefined'
      ? window.SpeechRecognition || window.webkitSpeechRecognition || null
      : null;

  const mediaRecorderSupported =
    typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined';

  // Lifecycle & token refs (prevent stale async/barge-in/unmount callbacks)
  const mountedRef = useRef(true);
  const speakTokenRef = useRef(0);
  const listenTokenRef = useRef(0);

  // Internal audio & session refs
  const audioCtxRef = useRef(null);
  const ttsSourceRef = useRef(null);
  const ttsAnalyserRef = useRef(null);
  const activeUtteranceRef = useRef(null);
  const micAnalyserRef = useRef(null);
  const micStreamRef = useRef(null);
  const recognitionRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);

  const lastSpokenRef = useRef(null);
  const primaryBrowserVoiceURIRef = useRef('');
  const browserSpeakingRef = useRef(false);
  const browserEnergyRef = useRef(0);
  const speechWatchdogRef = useRef(null);

  const listenStartRef = useRef(0);
  const silenceTimerRef = useRef(null);
  const maxDurationTimerRef = useRef(null);
  const recordingIntervalRef = useRef(null);
  const transcribeTimeoutRef = useRef(null);
  const accumulatedFinalRef = useRef('');
  const latestInterimRef = useRef('');
  const onCommitRef = useRef(null);
  const onDraftReadyRef = useRef(null);
  const medicalContextRef = useRef('');
  const listenActiveRef = useRef(false);
  const listenStartingRef = useRef(false);
  const usingMediaRecorderRef = useRef(false);

  // Pre-allocated waveform scratch buffer (zero GC per frame)
  const sampleBufferRef = useRef(new Float32Array(64));
  const rawByteBufRef = useRef(new Uint8Array(256));

  const hasAnyGeminiKey = Boolean(serverHasGeminiKey || (clientApiKey && clientApiKey.trim()));
  const speechLang = VALID_SPEECH_LANGS.has(prefs?.speechLang) ? prefs.speechLang : 'en-NG';
  const willUseGeminiStt =
    Boolean(hasAnyGeminiKey && mediaRecorderSupported) && prefs?.sttMode !== 'browser';
  const activeSttLabel = willUseGeminiStt ? 'Gemini Audio STT' : `Browser STT (${speechLang})`;

  // Load browser speech synthesis voices
  useEffect(() => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return undefined;
    const updateVoices = () => {
      if (!mountedRef.current) return;
      const list = window.speechSynthesis.getVoices() || [];
      setAvailableVoices(list);
    };
    updateVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', updateVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', updateVoices);
    };
  }, []);

  const ensureAudioContext = useCallback(() => {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = new AudioCtx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const cleanupMicStream = useCallback(() => {
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      micStreamRef.current = null;
    }
    micAnalyserRef.current = null;
  }, []);

  const clearListenTimers = useCallback(() => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (maxDurationTimerRef.current) {
      clearTimeout(maxDurationTimerRef.current);
      maxDurationTimerRef.current = null;
    }
    if (recordingIntervalRef.current) {
      clearInterval(recordingIntervalRef.current);
      recordingIntervalRef.current = null;
    }
    if (transcribeTimeoutRef.current) {
      clearTimeout(transcribeTimeoutRef.current);
      transcribeTimeoutRef.current = null;
    }
  }, []);

  const detachAndStopRecognition = useCallback(() => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (!rec) return;
    try {
      rec.onend = null;
      rec.onerror = null;
      rec.onresult = null;
      rec.stop();
    } catch {
      try {
        rec.abort?.();
      } catch {
        // Ignore
      }
    }
  }, []);

  const detachAndStopRecorder = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    usingMediaRecorderRef.current = false;
    if (!recorder) return;
    try {
      recorder.onstop = null;
      recorder.onerror = null;
      recorder.ondataavailable = null;
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    } catch {
      // Ignore
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    // Invalidate token FIRST so any cancelled utterance/source callbacks are ignored
    speakTokenRef.current += 1;
    browserSpeakingRef.current = false;
    browserEnergyRef.current = 0;

    if (speechWatchdogRef.current) {
      clearTimeout(speechWatchdogRef.current);
      speechWatchdogRef.current = null;
    }

    if (activeUtteranceRef.current) {
      try {
        activeUtteranceRef.current.onend = null;
        activeUtteranceRef.current.onerror = null;
        activeUtteranceRef.current.onboundary = null;
      } catch {
        // Ignore
      }
      activeUtteranceRef.current = null;
    }

    if (ttsSourceRef.current) {
      const source = ttsSourceRef.current;
      ttsSourceRef.current = null;
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // Ignore
      }
    }
    ttsAnalyserRef.current = null;

    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }

    if (mountedRef.current) {
      setVoiceState((prev) => (prev === 'speaking' ? 'idle' : prev));
    }
  }, []);

  const speakWithBrowser = useCallback(
    ({ text, lecturer, voiceProfileOverride, speakerRole, onEnd, token }) => {
      if (!mountedRef.current || speakTokenRef.current !== token) return;

      if (typeof window === 'undefined' || !window.speechSynthesis || !text) {
        if (mountedRef.current && speakTokenRef.current === token) {
          setVoiceState('idle');
          onEnd?.();
        }
        return;
      }

      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }

      const activeProfile = voiceProfileOverride || lecturer?.voiceProfile || {};
      const internalProfile = lecturer?.voiceProfile || {};
      const isDistinctExternal =
        speakerRole === 'external' ||
        (Boolean(voiceProfileOverride) &&
          Boolean(internalProfile.geminiVoice) &&
          voiceProfileOverride.geminiVoice &&
          voiceProfileOverride.geminiVoice !== internalProfile.geminiVoice);

      const utter = new SpeechSynthesisUtterance(text);
      const voices = window.speechSynthesis.getVoices() || availableVoices;
      const chosen = pickBestBrowserVoice(
        voices,
        prefs?.browserVoiceURI,
        activeProfile.gender || internalProfile.gender || 'male',
        {
          preferAlternate: isDistinctExternal,
          excludeURI: isDistinctExternal ? primaryBrowserVoiceURIRef.current : '',
        }
      );
      if (chosen) {
        if (!isDistinctExternal) {
          primaryBrowserVoiceURIRef.current = chosen.voiceURI;
        }
        utter.voice = chosen;
        utter.lang = chosen.lang;
      } else {
        utter.lang = 'en-GB';
      }

      let basePitch = activeProfile.pitch ?? internalProfile.pitch ?? 0.96;
      const baseRate = activeProfile.rate ?? internalProfile.rate ?? 0.98;
      // Guarantee an audible pitch contrast if browser only offers one voice and both speakers collide
      if (
        isDistinctExternal &&
        chosen &&
        chosen.voiceURI === primaryBrowserVoiceURIRef.current &&
        Math.abs(basePitch - (internalProfile.pitch ?? 0.96)) < 0.05
      ) {
        basePitch = basePitch >= 0.95 ? basePitch - 0.09 : basePitch + 0.09;
      }

      const userRate = prefs?.speechRate ?? 1.0;

      utter.pitch = Math.min(1.4, Math.max(0.65, basePitch));
      utter.rate = Math.min(1.5, Math.max(0.7, baseRate * userRate));

      activeUtteranceRef.current = utter;
      setActiveTtsEngine('browser');
      setVoiceState('speaking');
      browserSpeakingRef.current = true;
      browserEnergyRef.current = 0.55;

      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        // Strict token & mount guard: NEVER mutate newer speech state or fire onEnd after barge-in/unmount
        if (!mountedRef.current || speakTokenRef.current !== token) return;

        if (speechWatchdogRef.current) {
          clearTimeout(speechWatchdogRef.current);
          speechWatchdogRef.current = null;
        }
        if (activeUtteranceRef.current === utter) {
          activeUtteranceRef.current = null;
        }
        browserSpeakingRef.current = false;
        browserEnergyRef.current = 0;
        setVoiceState('idle');
        onEnd?.();
      };

      utter.onboundary = () => {
        if (!mountedRef.current || speakTokenRef.current !== token) return;
        browserEnergyRef.current = 0.52 + Math.random() * 0.45;
      };
      utter.onend = finish;
      utter.onerror = finish;

      // Safety watchdog in case browser speechSynthesis stalls without firing onend
      const estDurationMs = Math.max(4500, Math.min(45000, text.length * 92));
      speechWatchdogRef.current = setTimeout(finish, estDurationMs);

      try {
        window.speechSynthesis.speak(utter);
      } catch {
        finish();
      }
    },
    [availableVoices, prefs?.browserVoiceURI, prefs?.speechRate]
  );

  const speak = useCallback(
    async ({
      text,
      lecturer,
      voiceProfileOverride,
      speakerRole,
      difficulty = 'normal',
      onEnd,
    }) => {
      if (!text || !text.trim()) {
        onEnd?.();
        return;
      }

      stopSpeaking();
      const token = speakTokenRef.current;
      lastSpokenRef.current = {
        text,
        lecturer,
        voiceProfileOverride,
        speakerRole,
        difficulty,
      };

      const activeProfile = voiceProfileOverride || lecturer?.voiceProfile || {};
      const shouldTryGemini = prefs?.voiceEngine !== 'browser' && hasAnyGeminiKey;

      if (shouldTryGemini) {
        if (!mountedRef.current || speakTokenRef.current !== token) return;
        setVoiceState('speaking');
        setActiveTtsEngine('gemini');
        browserSpeakingRef.current = true;
        browserEnergyRef.current = 0.25;

        try {
          const res = await speakVoice({
            text,
            voiceName: activeProfile.geminiVoice || lecturer?.voiceProfile?.geminiVoice,
            toneDescription:
              activeProfile.toneDescription || lecturer?.voiceProfile?.toneDescription,
            difficulty,
          });

          // Aborted / barged-in / unmounted while fetching
          if (!mountedRef.current || speakTokenRef.current !== token) return;

          if (res?.audioBase64 && !res?.fallbackToBrowserTTS) {
            const ctx = ensureAudioContext();
            if (ctx) {
              const arrayBuf = base64ToArrayBuffer(res.audioBase64);
              const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
              if (!mountedRef.current || speakTokenRef.current !== token) return;

              const source = ctx.createBufferSource();
              source.buffer = decoded;
              source.playbackRate.value = Math.min(1.35, Math.max(0.75, prefs?.speechRate ?? 1.0));

              const analyser = ctx.createAnalyser();
              analyser.fftSize = 256;
              analyser.smoothingTimeConstant = 0.78;

              source.connect(analyser);
              analyser.connect(ctx.destination);

              ttsSourceRef.current = source;
              ttsAnalyserRef.current = analyser;
              browserSpeakingRef.current = false;

              source.onended = () => {
                if (!mountedRef.current || speakTokenRef.current !== token) return;
                ttsSourceRef.current = null;
                ttsAnalyserRef.current = null;
                setVoiceState('idle');
                onEnd?.();
              };

              source.start(0);
              return;
            }
          }
        } catch {
          if (!mountedRef.current || speakTokenRef.current !== token) return;
        }
      }

      if (!mountedRef.current || speakTokenRef.current !== token) return;
      speakWithBrowser({
        text,
        lecturer,
        voiceProfileOverride,
        speakerRole,
        onEnd,
        token,
      });
    },
    [
      stopSpeaking,
      prefs?.voiceEngine,
      prefs?.speechRate,
      hasAnyGeminiKey,
      ensureAudioContext,
      speakWithBrowser,
    ]
  );

  const replayLast = useCallback(
    (onEnd) => {
      if (!lastSpokenRef.current) return;
      speak({ ...lastSpokenRef.current, onEnd });
    },
    [speak]
  );

  const stopListening = useCallback(
    ({ commit = false, sendImmediately = true } = {}) => {
      if (!commit) {
        // Unconditional cancel: invalidates pending getUserMedia, active capture, AND in-flight transcription
        listenTokenRef.current += 1;
        listenActiveRef.current = false;
        listenStartingRef.current = false;
        clearListenTimers();
        detachAndStopRecorder();
        detachAndStopRecognition();
        recordedChunksRef.current = [];
        accumulatedFinalRef.current = '';
        latestInterimRef.current = '';
        cleanupMicStream();
        if (mountedRef.current) {
          setInterimTranscript('');
          setVoiceState((prev) =>
            prev === 'listening' || prev === 'transcribing' ? 'idle' : prev
          );
        }
        return;
      }

      if (!listenActiveRef.current) return;
      const activeToken = listenTokenRef.current;
      listenActiveRef.current = false;
      listenStartingRef.current = false;
      clearListenTimers();

      const elapsedSec = Math.max(1, Math.round((Date.now() - listenStartRef.current) / 1000));

      // Capture normalized Web Speech transcript right away as instant fallback!
      const webSpeechFallback = normalizeMedicalSpeech(
        `${accumulatedFinalRef.current} ${latestInterimRef.current}`
          .replace(/\s+/g, ' ')
          .trim()
      );
      accumulatedFinalRef.current = '';
      latestInterimRef.current = '';
      detachAndStopRecognition();

      const deliverTranscript = (text) => {
        const clean = normalizeMedicalSpeech(text || '').trim();
        if (!mountedRef.current || listenTokenRef.current !== activeToken) return;
        setInterimTranscript('');
        setVoiceState('idle');
        if (clean) {
          setFinalTranscript(clean);
          if (sendImmediately) {
            onCommitRef.current?.(clean, elapsedSec);
          } else {
            onDraftReadyRef.current?.(clean, elapsedSec);
          }
        } else {
          setMicError(
            'No clear speech detected. Speak closer to the microphone or use Type below.'
          );
        }
      };

      if (usingMediaRecorderRef.current && mediaRecorderRef.current) {
        const recorder = mediaRecorderRef.current;
        mediaRecorderRef.current = null;
        usingMediaRecorderRef.current = false;

        playMicCue(false, prefs?.soundEnabled);
        if (mountedRef.current) {
          setVoiceState('transcribing');
        }

        // Watchdog guarantees we can never hang in 'transcribing' — falls back to Web Speech instantly!
        transcribeTimeoutRef.current = setTimeout(() => {
          if (!mountedRef.current || listenTokenRef.current !== activeToken) return;
          cleanupMicStream();
          if (webSpeechFallback) {
            deliverTranscript(webSpeechFallback);
          } else {
            listenTokenRef.current += 1;
            setInterimTranscript('');
            setVoiceState('idle');
            setMicError(
              'Audio transcription timed out. Speak again or click Switch to Type below.'
            );
          }
        }, 20000);

        recorder.onstop = async () => {
          const chunks = recordedChunksRef.current;
          recordedChunksRef.current = [];
          const mimeType = recorder.mimeType || 'audio/webm';
          cleanupMicStream();

          if (!mountedRef.current || listenTokenRef.current !== activeToken) {
            if (transcribeTimeoutRef.current) {
              clearTimeout(transcribeTimeoutRef.current);
              transcribeTimeoutRef.current = null;
            }
            return;
          }

          if (!chunks.length) {
            if (transcribeTimeoutRef.current) {
              clearTimeout(transcribeTimeoutRef.current);
              transcribeTimeoutRef.current = null;
            }
            deliverTranscript(webSpeechFallback);
            return;
          }

          try {
            const blob = new Blob(chunks, { type: mimeType });
            const audioBase64 = await blobToBase64(blob);
            if (!mountedRef.current || listenTokenRef.current !== activeToken) return;

            const data = await transcribeVivaAudio({
              audioBase64,
              mimeType,
              topicHint: medicalContextRef.current,
            });
            if (!mountedRef.current || listenTokenRef.current !== activeToken) return;

            const geminiText = (data?.transcript || '').trim();
            // Prefer Gemini multimodal medical transcript; fall back instantly to normalized Web Speech!
            deliverTranscript(geminiText || webSpeechFallback);
          } catch {
            if (!mountedRef.current || listenTokenRef.current !== activeToken) return;
            // Instant silent fallback to normalized Web Speech transcript when offline/unavailable
            if (webSpeechFallback) {
              deliverTranscript(webSpeechFallback);
            } else {
              setInterimTranscript('');
              setVoiceState('idle');
              setMicError(
                'Audio transcription unavailable. Speak again or click Switch to Type below.'
              );
            }
          } finally {
            if (transcribeTimeoutRef.current) {
              clearTimeout(transcribeTimeoutRef.current);
              transcribeTimeoutRef.current = null;
            }
          }
        };

        try {
          if (recorder.state !== 'inactive') {
            recorder.stop();
          } else {
            clearListenTimers();
            cleanupMicStream();
            deliverTranscript(webSpeechFallback);
          }
        } catch {
          clearListenTimers();
          cleanupMicStream();
          deliverTranscript(webSpeechFallback);
        }
        return;
      }

      // Pure Browser Web Speech Recognition path
      cleanupMicStream();
      playMicCue(false, prefs?.soundEnabled);
      deliverTranscript(webSpeechFallback);
    },
    [
      clearListenTimers,
      cleanupMicStream,
      detachAndStopRecorder,
      detachAndStopRecognition,
      prefs?.soundEnabled,
    ]
  );

  const startListening = useCallback(
    async ({
      onCommit,
      onDraftReady,
      medicalContext = '',
      autoCommitOnSilence = false,
    } = {}) => {
      if (listenActiveRef.current || listenStartingRef.current) return;

      // Ensure any stray prior input engine is torn down cleanly first
      clearListenTimers();
      detachAndStopRecorder();
      detachAndStopRecognition();
      cleanupMicStream();
      stopSpeaking();

      listenStartingRef.current = true;
      const listenToken = ++listenTokenRef.current;

      setMicError('');
      setInterimTranscript('');
      setFinalTranscript('');
      setRecordingSeconds(0);

      accumulatedFinalRef.current = '';
      latestInterimRef.current = '';
      onCommitRef.current = onCommit || null;
      onDraftReadyRef.current = onDraftReady || null;
      medicalContextRef.current = medicalContext;
      listenStartRef.current = Date.now();

      // Acquire live microphone stream for oscilloscope visualizer + parallel MediaRecorder STT
      let stream = null;
      let gumError = null;
      try {
        if (navigator.mediaDevices?.getUserMedia) {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });

          // Guard if stopListening/stopAll/unmount fired while awaiting permission dialog
          if (!mountedRef.current || listenTokenRef.current !== listenToken) {
            stream.getTracks().forEach((t) => {
              try {
                t.stop();
              } catch {
                // Ignore
              }
            });
            listenStartingRef.current = false;
            return;
          }

          micStreamRef.current = stream;

          try {
            const ctx = ensureAudioContext();
            if (ctx) {
              const source = ctx.createMediaStreamSource(stream);
              const analyser = ctx.createAnalyser();
              analyser.fftSize = 256;
              analyser.smoothingTimeConstant = 0.72;
              source.connect(analyser);
              micAnalyserRef.current = analyser;
            }
          } catch {
            micAnalyserRef.current = null;
          }
        }
      } catch (err) {
        if (!mountedRef.current || listenTokenRef.current !== listenToken) {
          listenStartingRef.current = false;
          return;
        }
        gumError = err;
        stream = null;
      }

      if (!mountedRef.current || listenTokenRef.current !== listenToken) {
        listenStartingRef.current = false;
        cleanupMicStream();
        return;
      }

      const canRecordForGemini =
        Boolean(stream) &&
        hasAnyGeminiKey &&
        mediaRecorderSupported &&
        prefs?.sttMode !== 'browser';

      const isExplicitMicDeny =
        gumError?.name === 'NotAllowedError' || gumError?.name === 'PermissionDeniedError';

      if (gumError && (!SpeechRecognitionCtor || prefs?.sttMode === 'gemini')) {
        listenStartingRef.current = false;
        cleanupMicStream();
        setVoiceState('idle');
        setMicError(
          isExplicitMicDeny
            ? 'Microphone permission was denied. Enable mic access in your browser bar or click Switch to Type below.'
            : 'No active microphone detected. You can type your defence using Switch to Type below.'
        );
        return;
      }

      if (!SpeechRecognitionCtor && !canRecordForGemini) {
        listenStartingRef.current = false;
        cleanupMicStream();
        setVoiceState('idle');
        setMicError(
          'Live browser speech recognition is unavailable here. Add a Gemini API key in Settings for medical audio transcription, or click Switch to Type.'
        );
        return;
      }

      listenStartingRef.current = false;
      listenActiveRef.current = true;
      setVoiceState('listening');
      playMicCue(true, prefs?.soundEnabled);

      recordingIntervalRef.current = setInterval(() => {
        if (!mountedRef.current || listenTokenRef.current !== listenToken) return;
        setRecordingSeconds(Math.floor((Date.now() - listenStartRef.current) / 1000));
      }, 400);

      // Parallel MediaRecorder (max 45s) whenever Gemini key is present — gives ~99% Nigerian English medical STT
      if (canRecordForGemini && stream) {
        try {
          const mimeCandidates = [
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/mp4',
            'audio/ogg',
          ];
          const chosenMime =
            mimeCandidates.find((m) => window.MediaRecorder.isTypeSupported?.(m)) || '';
          const recorder = chosenMime
            ? new window.MediaRecorder(stream, { mimeType: chosenMime })
            : new window.MediaRecorder(stream);

          recordedChunksRef.current = [];
          recorder.ondataavailable = (ev) => {
            if (listenTokenRef.current !== listenToken) return;
            if (ev.data && ev.data.size > 0) {
              recordedChunksRef.current.push(ev.data);
            }
          };
          recorder.onerror = () => {
            // Non-fatal if Web Speech is running in parallel; fall back silently
            usingMediaRecorderRef.current = false;
            mediaRecorderRef.current = null;
          };

          usingMediaRecorderRef.current = true;
          mediaRecorderRef.current = recorder;
          recorder.start(250);

          // Enforce 45s lightweight clip cap
          maxDurationTimerRef.current = setTimeout(() => {
            if (
              mountedRef.current &&
              listenTokenRef.current === listenToken &&
              listenActiveRef.current
            ) {
              stopListening({ commit: true, sendImmediately: autoCommitOnSilence });
            }
          }, MAX_RECORDING_MS);
        } catch {
          usingMediaRecorderRef.current = false;
          mediaRecorderRef.current = null;
        }
      }

      // If no browser SpeechRecognition available, MediaRecorder alone handles capture
      if (!SpeechRecognitionCtor) {
        if (!usingMediaRecorderRef.current) {
          stopListening({ commit: false });
          setMicError('Audio recorder could not start. Click Switch to Type below.');
        }
        return;
      }

      // Live Web Speech Recognition (runs standalone OR in parallel with Gemini MediaRecorder for live captions!)
      try {
        const rec = new SpeechRecognitionCtor();
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 3;
        rec.lang = speechLang;

        let silentRestartCount = 0;

        const armSilenceCommit = () => {
          // NEVER auto-submit in standard (non-Hands-Free) mode!
          if (!autoCommitOnSilence) return;
          if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
          // Hands-Free silence window >= 2.8s so natural pauses while thinking never cut off mid-sentence
          const delay = Math.max(2800, Math.min(4800, prefs?.silenceTimeoutMs ?? 2800));
          silenceTimerRef.current = setTimeout(() => {
            if (
              !mountedRef.current ||
              listenTokenRef.current !== listenToken ||
              !listenActiveRef.current
            ) {
              return;
            }
            const text = normalizeMedicalSpeech(
              `${accumulatedFinalRef.current} ${latestInterimRef.current}`
                .replace(/\s+/g, ' ')
                .trim()
            );
            // Require at least 2 meaningful words (ignoring background clicks, "um", "uh", "sir")
            if (countMeaningfulSpokenWords(text) >= 2) {
              stopListening({ commit: true, sendImmediately: true });
            }
          }, delay);
        };

        rec.onresult = (event) => {
          if (
            !mountedRef.current ||
            listenTokenRef.current !== listenToken ||
            !listenActiveRef.current
          ) {
            return;
          }
          let interim = '';
          let newlyFinal = '';
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const result = event.results[i];
            const bestPiece = pickBestMedicalAlternative(result, medicalContextRef.current);
            if (result.isFinal) {
              newlyFinal += `${bestPiece} `;
            } else {
              interim += `${bestPiece} `;
            }
          }

          if (newlyFinal) {
            accumulatedFinalRef.current = normalizeMedicalSpeech(
              `${accumulatedFinalRef.current} ${newlyFinal}`.replace(/\s+/g, ' ').trim()
            );
          }
          latestInterimRef.current = normalizeMedicalSpeech(interim.trim());

          const liveCombined = normalizeMedicalSpeech(
            `${accumulatedFinalRef.current} ${latestInterimRef.current}`
              .replace(/\s+/g, ' ')
              .trim()
          );
          setInterimTranscript(liveCombined);

          if (liveCombined.length > 0) {
            silentRestartCount = 0;
            armSilenceCommit();
          }
        };

        rec.onerror = (event) => {
          if (
            !mountedRef.current ||
            listenTokenRef.current !== listenToken ||
            !listenActiveRef.current
          ) {
            return;
          }
          if (event.error === 'no-speech' || event.error === 'aborted') return;
          // If Gemini MediaRecorder is running in parallel, keep recording even if browser STT hiccups!
          if (usingMediaRecorderRef.current) return;

          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            stopListening({ commit: false });
            setMicError(
              'Microphone permission was denied. Enable mic access in your browser bar or click Switch to Type below.'
            );
            return;
          }
          if (event.error === 'audio-capture') {
            stopListening({ commit: false });
            setMicError(
              'No working microphone detected. Click Switch to Type to continue your viva.'
            );
            return;
          }
          if (event.error === 'network') {
            stopListening({ commit: false });
            setMicError(
              'Speech recognition network service was interrupted. Retry speaking or click Switch to Type.'
            );
            return;
          }
          stopListening({ commit: false });
          setMicError(
            'Live speech capture stopped unexpectedly. Retry speaking or click Switch to Type.'
          );
        };

        rec.onend = () => {
          if (
            !mountedRef.current ||
            listenTokenRef.current !== listenToken ||
            !listenActiveRef.current
          ) {
            return;
          }
          const text = normalizeMedicalSpeech(
            `${accumulatedFinalRef.current} ${latestInterimRef.current}`
              .replace(/\s+/g, ' ')
              .trim()
          );

          // In Hands-Free mode, commit only if >= 2 meaningful words; otherwise restart silently
          if (autoCommitOnSilence && countMeaningfulSpokenWords(text) >= 2) {
            stopListening({ commit: true, sendImmediately: true });
            return;
          }

          // In standard mode (or before >=2 meaningful words), keep listening seamlessly across pauses!
          if (silentRestartCount < 8) {
            silentRestartCount += 1;
            try {
              rec.start();
              return;
            } catch {
              // Fall through only if browser refuses restart
            }
          }
          // If MediaRecorder is active, stay listening until user taps Stop
          if (usingMediaRecorderRef.current) return;
          stopListening({ commit: text.length > 0, sendImmediately: autoCommitOnSilence });
        };

        recognitionRef.current = rec;
        rec.start();
      } catch {
        if (usingMediaRecorderRef.current) {
          // Parallel Gemini MediaRecorder is already recording cleanly
          return;
        }
        stopListening({ commit: false });
        setMicError(
          isExplicitMicDeny
            ? 'Microphone permission was denied. Enable mic access or click Switch to Type below.'
            : 'Could not initialize live speech recognition. Click Switch to Type below.'
        );
      }
    },
    [
      clearListenTimers,
      detachAndStopRecorder,
      detachAndStopRecognition,
      cleanupMicStream,
      stopSpeaking,
      ensureAudioContext,
      prefs?.sttMode,
      prefs?.soundEnabled,
      prefs?.silenceTimeoutMs,
      speechLang,
      hasAnyGeminiKey,
      mediaRecorderSupported,
      SpeechRecognitionCtor,
      stopListening,
    ]
  );

  // Real-time 60fps audio sampler for the Arterial Oscilloscope (zero React re-renders!)
  const getAudioData = useCallback(() => {
    const out = sampleBufferRef.current;
    const raw = rawByteBufRef.current;

    const activeAnalyser = micAnalyserRef.current || ttsAnalyserRef.current || null;

    if (activeAnalyser) {
      activeAnalyser.getByteTimeDomainData(raw);
      let sumSq = 0;
      const step = Math.floor(raw.length / out.length) || 1;
      for (let i = 0; i < out.length; i += 1) {
        const v = (raw[i * step] - 128) / 128;
        out[i] = v;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / out.length);
      return {
        level: Math.min(1, rms * 3.4),
        samples: out,
      };
    }

    // Organic synthetic speech envelope when browser SpeechSynthesis is active
    if (browserSpeakingRef.current) {
      const t = performance.now() * 0.008;
      browserEnergyRef.current = Math.max(0.28, browserEnergyRef.current * 0.96);
      const env =
        browserEnergyRef.current *
        (0.65 + 0.35 * Math.sin(t * 1.7) * Math.cos(t * 0.63));
      for (let i = 0; i < out.length; i += 1) {
        const u = i / out.length;
        const win = Math.sin(u * Math.PI);
        out[i] =
          win *
          env *
          (0.6 * Math.sin(u * 14 + t * 2.1) +
            0.3 * Math.sin(u * 29 - t * 3.4) +
            0.15 * Math.cos(u * 7 + t));
      }
      return {
        level: Math.min(1, env * 0.9),
        samples: out,
      };
    }

    // Idle gentle ambient arterial micro-pulse
    const t = performance.now() * 0.0022;
    for (let i = 0; i < out.length; i += 1) {
      const u = i / out.length;
      out[i] = Math.sin(u * Math.PI) * Math.sin(u * 6 + t) * 0.06;
    }
    return {
      level: 0.05,
      samples: out,
    };
  }, []);

  const stopAll = useCallback(() => {
    stopSpeaking();
    stopListening({ commit: false });
  }, [stopSpeaking, stopListening]);

  const clearMicError = useCallback(() => setMicError(''), []);

  // Clean mount/unmount teardown (React 18 StrictMode safe)
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      speakTokenRef.current += 1;
      listenTokenRef.current += 1;
      listenActiveRef.current = false;
      listenStartingRef.current = false;

      if (speechWatchdogRef.current) {
        clearTimeout(speechWatchdogRef.current);
        speechWatchdogRef.current = null;
      }
      clearListenTimers();

      if (activeUtteranceRef.current) {
        try {
          activeUtteranceRef.current.onend = null;
          activeUtteranceRef.current.onerror = null;
          activeUtteranceRef.current.onboundary = null;
        } catch {
          // Ignore
        }
        activeUtteranceRef.current = null;
      }

      if (ttsSourceRef.current) {
        try {
          ttsSourceRef.current.onended = null;
          ttsSourceRef.current.stop();
          ttsSourceRef.current.disconnect();
        } catch {
          // Ignore
        }
        ttsSourceRef.current = null;
      }

      try {
        window.speechSynthesis?.cancel();
      } catch {
        // Ignore
      }

      detachAndStopRecognition();
      detachAndStopRecorder();
      cleanupMicStream();

      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [clearListenTimers, cleanupMicStream, detachAndStopRecognition, detachAndStopRecorder]);

  return {
    voiceState,
    interimTranscript,
    finalTranscript,
    micError,
    clearMicError,
    activeTtsEngine,
    availableVoices,
    recordingSeconds,
    speechLang,
    speechSupported: Boolean(SpeechRecognitionCtor),
    mediaRecorderSupported,
    usingGeminiStt: willUseGeminiStt,
    activeSttLabel,
    speak,
    stopSpeaking,
    replayLast,
    startListening,
    stopListening,
    stopAll,
    getAudioData,
  };
}
