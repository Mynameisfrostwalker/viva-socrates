import { useState, useRef, useEffect, useCallback } from 'react';
import { speakVoice, transcribeVoice } from '../utils/api.js';
import { playMicCue } from '../utils/soundscape.js';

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

  // Internal audio & session refs
  const audioCtxRef = useRef(null);
  const ttsSourceRef = useRef(null);
  const ttsAnalyserRef = useRef(null);
  const micAnalyserRef = useRef(null);
  const micStreamRef = useRef(null);
  const recognitionRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);

  const speakTokenRef = useRef(0);
  const lastSpokenRef = useRef(null);
  const primaryBrowserVoiceURIRef = useRef('');
  const browserSpeakingRef = useRef(false);
  const browserEnergyRef = useRef(0);
  const speechWatchdogRef = useRef(null);

  const listenStartRef = useRef(0);
  const silenceTimerRef = useRef(null);
  const recordingIntervalRef = useRef(null);
  const accumulatedFinalRef = useRef('');
  const latestInterimRef = useRef('');
  const onCommitRef = useRef(null);
  const medicalContextRef = useRef('');
  const listenActiveRef = useRef(false);
  const usingMediaRecorderRef = useRef(false);

  // Pre-allocated waveform scratch buffer (zero GC per frame)
  const sampleBufferRef = useRef(new Float32Array(64));
  const rawByteBufRef = useRef(new Uint8Array(256));

  const hasAnyGeminiKey = Boolean(serverHasGeminiKey || (clientApiKey && clientApiKey.trim()));

  // Load browser speech synthesis voices
  useEffect(() => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return undefined;
    const updateVoices = () => {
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
    if (!audioCtxRef.current) {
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
          // Ignore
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
    if (recordingIntervalRef.current) {
      clearInterval(recordingIntervalRef.current);
      recordingIntervalRef.current = null;
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    speakTokenRef.current += 1;
    browserSpeakingRef.current = false;
    browserEnergyRef.current = 0;

    if (speechWatchdogRef.current) {
      clearTimeout(speechWatchdogRef.current);
      speechWatchdogRef.current = null;
    }

    if (ttsSourceRef.current) {
      try {
        ttsSourceRef.current.onended = null;
        ttsSourceRef.current.stop();
      } catch {
        // Ignore
      }
      ttsSourceRef.current = null;
    }
    ttsAnalyserRef.current = null;

    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }

    setVoiceState((prev) => (prev === 'speaking' ? 'idle' : prev));
  }, []);

  const speakWithBrowser = useCallback(
    ({ text, lecturer, voiceProfileOverride, speakerRole, onEnd, token }) => {
      if (typeof window === 'undefined' || !window.speechSynthesis || !text) {
        setVoiceState('idle');
        onEnd?.();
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

      setActiveTtsEngine('browser');
      setVoiceState('speaking');
      browserSpeakingRef.current = true;
      browserEnergyRef.current = 0.55;

      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (speechWatchdogRef.current) {
          clearTimeout(speechWatchdogRef.current);
          speechWatchdogRef.current = null;
        }
        browserSpeakingRef.current = false;
        browserEnergyRef.current = 0;
        if (speakTokenRef.current === token) {
          setVoiceState('idle');
          onEnd?.();
        }
      };

      utter.onboundary = () => {
        browserEnergyRef.current = 0.52 + Math.random() * 0.45;
      };
      utter.onend = finish;
      utter.onerror = finish;

      // Safety watchdog in case browser speechSynthesis stalls without firing onend
      const estDurationMs = Math.max(4500, Math.min(45000, text.length * 92));
      speechWatchdogRef.current = setTimeout(finish, estDurationMs);

      window.speechSynthesis.speak(utter);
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

          // Aborted / barged-in while fetching
          if (speakTokenRef.current !== token) return;

          if (res?.audioBase64 && !res?.fallbackToBrowserTTS) {
            const ctx = ensureAudioContext();
            if (ctx) {
              const arrayBuf = base64ToArrayBuffer(res.audioBase64);
              const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
              if (speakTokenRef.current !== token) return;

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
                if (speakTokenRef.current !== token) return;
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
          if (speakTokenRef.current !== token) return;
        }
      }

      if (speakTokenRef.current !== token) return;
      speakWithBrowser({
        text,
        lecturer,
        voiceProfileOverride,
        speakerRole,
        onEnd,
        token,
      });
    },
    [stopSpeaking, prefs?.voiceEngine, prefs?.speechRate, hasAnyGeminiKey, ensureAudioContext, speakWithBrowser]
  );

  const replayLast = useCallback(
    (onEnd) => {
      if (!lastSpokenRef.current) return;
      speak({ ...lastSpokenRef.current, onEnd });
    },
    [speak]
  );

  const stopListening = useCallback(
    ({ commit = false } = {}) => {
      if (!listenActiveRef.current) return;
      listenActiveRef.current = false;
      clearListenTimers();

      const elapsedSec = Math.max(1, Math.round((Date.now() - listenStartRef.current) / 1000));

      if (usingMediaRecorderRef.current && mediaRecorderRef.current) {
        const recorder = mediaRecorderRef.current;
        mediaRecorderRef.current = null;
        usingMediaRecorderRef.current = false;

        if (!commit) {
          try {
            recorder.onstop = null;
            if (recorder.state !== 'inactive') recorder.stop();
          } catch {
            // Ignore
          }
          recordedChunksRef.current = [];
          cleanupMicStream();
          setVoiceState('idle');
          return;
        }

        playMicCue(false, prefs?.soundEnabled);
        setVoiceState('transcribing');

        recorder.onstop = async () => {
          const chunks = recordedChunksRef.current;
          recordedChunksRef.current = [];
          const mimeType = recorder.mimeType || 'audio/webm';
          cleanupMicStream();

          if (!chunks.length) {
            setVoiceState('idle');
            return;
          }

          try {
            const blob = new Blob(chunks, { type: mimeType });
            const audioBase64 = await blobToBase64(blob);
            const data = await transcribeVoice({
              audioBase64,
              mimeType,
              medicalContext: medicalContextRef.current,
            });
            const text = (data?.transcript || '').trim();
            setVoiceState('idle');
            if (text) {
              setFinalTranscript(text);
              onCommitRef.current?.(text, elapsedSec);
            } else {
              setMicError('No clear speech detected. Speak closer to the microphone or type your response.');
            }
          } catch (err) {
            setVoiceState('idle');
            setMicError(
              err?.message ||
                'Audio transcription unavailable. Add a Gemini API key in Calibration or use Chrome/Edge Web Speech.'
            );
          }
        };

        try {
          if (recorder.state !== 'inactive') recorder.stop();
        } catch {
          cleanupMicStream();
          setVoiceState('idle');
        }
        return;
      }

      // Web Speech Recognition path
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.onerror = null;
          recognitionRef.current.onresult = null;
          recognitionRef.current.stop();
        } catch {
          // Ignore
        }
        recognitionRef.current = null;
      }

      cleanupMicStream();

      const combined = `${accumulatedFinalRef.current} ${latestInterimRef.current}`
        .replace(/\s+/g, ' ')
        .trim();

      setInterimTranscript('');
      setVoiceState('idle');

      if (commit) {
        playMicCue(false, prefs?.soundEnabled);
        if (combined) {
          setFinalTranscript(combined);
          onCommitRef.current?.(combined, elapsedSec);
        }
      }
    },
    [clearListenTimers, cleanupMicStream, prefs?.soundEnabled]
  );

  const startListening = useCallback(
    async ({ onCommit, medicalContext = '', autoCommitOnSilence = true } = {}) => {
      if (listenActiveRef.current) return;

      stopSpeaking();
      setMicError('');
      setInterimTranscript('');
      setFinalTranscript('');
      setRecordingSeconds(0);

      accumulatedFinalRef.current = '';
      latestInterimRef.current = '';
      onCommitRef.current = onCommit || null;
      medicalContextRef.current = medicalContext;
      listenStartRef.current = Date.now();

      // Acquire live microphone stream for real-time oscilloscope visualizer + MediaRecorder fallback
      let stream = null;
      try {
        if (navigator.mediaDevices?.getUserMedia) {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          micStreamRef.current = stream;

          const ctx = ensureAudioContext();
          if (ctx) {
            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            analyser.smoothingTimeConstant = 0.72;
            source.connect(analyser);
            micAnalyserRef.current = analyser;
          }
        }
      } catch (err) {
        setMicError(
          err?.name === 'NotAllowedError'
            ? 'Microphone permission was denied. Enable mic access in your browser bar or use the Type toggle below.'
            : 'No active microphone detected. You can type your defence using the Type button below.'
        );
        return;
      }

      const preferGeminiSTT =
        (prefs?.sttMode === 'gemini' && hasAnyGeminiKey && mediaRecorderSupported) ||
        (!SpeechRecognitionCtor && mediaRecorderSupported && hasAnyGeminiKey);

      if (!SpeechRecognitionCtor && !preferGeminiSTT) {
        cleanupMicStream();
        setMicError(
          'Live browser speech recognition is unavailable here. Add a Gemini API key in Calibration for medical audio transcription, or use the Type button.'
        );
        return;
      }

      listenActiveRef.current = true;
      setVoiceState('listening');
      playMicCue(true, prefs?.soundEnabled);

      recordingIntervalRef.current = setInterval(() => {
        setRecordingSeconds(Math.floor((Date.now() - listenStartRef.current) / 1000));
      }, 400);

      // Mode A: MediaRecorder -> Gemini Medical Audio Transcription
      if (preferGeminiSTT && stream) {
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
            if (ev.data && ev.data.size > 0) {
              recordedChunksRef.current.push(ev.data);
            }
          };

          usingMediaRecorderRef.current = true;
          mediaRecorderRef.current = recorder;
          recorder.start(250);
          return;
        } catch {
          usingMediaRecorderRef.current = false;
          // Fall through to Web Speech if available
        }
      }

      // Mode B: Native Web Speech Recognition
      try {
        const rec = new SpeechRecognitionCtor();
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        rec.lang = 'en-GB';

        const armSilenceCommit = () => {
          if (!autoCommitOnSilence) return;
          if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
          const delay = Math.max(1200, Math.min(4500, prefs?.silenceTimeoutMs ?? 2200));
          silenceTimerRef.current = setTimeout(() => {
            const text = `${accumulatedFinalRef.current} ${latestInterimRef.current}`
              .replace(/\s+/g, ' ')
              .trim();
            if (listenActiveRef.current && text.length > 0) {
              stopListening({ commit: true });
            }
          }, delay);
        };

        rec.onresult = (event) => {
          let interim = '';
          let newlyFinal = '';
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const result = event.results[i];
            const piece = result[0]?.transcript || '';
            if (result.isFinal) {
              newlyFinal += `${piece} `;
            } else {
              interim += piece;
            }
          }

          if (newlyFinal) {
            accumulatedFinalRef.current = `${accumulatedFinalRef.current} ${newlyFinal}`
              .replace(/\s+/g, ' ')
              .trim();
          }
          latestInterimRef.current = interim.trim();

          const liveCombined = `${accumulatedFinalRef.current} ${latestInterimRef.current}`
            .replace(/\s+/g, ' ')
            .trim();
          setInterimTranscript(liveCombined);

          if (liveCombined.length > 0) {
            armSilenceCommit();
          }
        };

        rec.onerror = (event) => {
          if (!listenActiveRef.current) return;
          if (event.error === 'no-speech') return;
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            setMicError('Microphone speech permission was blocked. Use the Type toggle below.');
            stopListening({ commit: false });
          }
        };

        rec.onend = () => {
          if (!listenActiveRef.current) return;
          const text = `${accumulatedFinalRef.current} ${latestInterimRef.current}`
            .replace(/\s+/g, ' ')
            .trim();
          if (text.length > 0 && autoCommitOnSilence) {
            stopListening({ commit: true });
          } else {
            // Restart recognition seamlessly if browser timed out before user spoke
            try {
              rec.start();
            } catch {
              stopListening({ commit: text.length > 0 });
            }
          }
        };

        recognitionRef.current = rec;
        rec.start();
      } catch {
        listenActiveRef.current = false;
        clearListenTimers();
        cleanupMicStream();
        setVoiceState('idle');
        setMicError('Could not initialize live speech recognition. Try using the Type button.');
      }
    },
    [
      stopSpeaking,
      ensureAudioContext,
      prefs?.sttMode,
      prefs?.soundEnabled,
      prefs?.silenceTimeoutMs,
      hasAnyGeminiKey,
      mediaRecorderSupported,
      SpeechRecognitionCtor,
      cleanupMicStream,
      clearListenTimers,
      stopListening,
    ]
  );

  // Real-time 60fps audio sampler for the Arterial Oscilloscope (zero React re-renders!)
  const getAudioData = useCallback(() => {
    const out = sampleBufferRef.current;
    const raw = rawByteBufRef.current;

    const activeAnalyser =
      micAnalyserRef.current || ttsAnalyserRef.current || null;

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

  // Clean unmount teardown
  useEffect(() => {
    return () => {
      speakTokenRef.current += 1;
      if (speechWatchdogRef.current) clearTimeout(speechWatchdogRef.current);
      clearListenTimers();
      try {
        ttsSourceRef.current?.stop();
      } catch {
        // Ignore
      }
      try {
        window.speechSynthesis?.cancel();
      } catch {
        // Ignore
      }
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore
      }
      try {
        if (mediaRecorderRef.current?.state !== 'inactive') {
          mediaRecorderRef.current?.stop();
        }
      } catch {
        // Ignore
      }
      cleanupMicStream();
    };
  }, [clearListenTimers, cleanupMicStream]);

  return {
    voiceState,
    interimTranscript,
    finalTranscript,
    micError,
    clearMicError: () => setMicError(''),
    activeTtsEngine,
    availableVoices,
    recordingSeconds,
    speechSupported: Boolean(SpeechRecognitionCtor),
    mediaRecorderSupported,
    usingGeminiStt:
      (prefs?.sttMode === 'gemini' && hasAnyGeminiKey && mediaRecorderSupported) ||
      (!SpeechRecognitionCtor && hasAnyGeminiKey && mediaRecorderSupported),
    speak,
    stopSpeaking,
    replayLast,
    startListening,
    stopListening,
    stopAll,
    getAudioData,
  };
}
