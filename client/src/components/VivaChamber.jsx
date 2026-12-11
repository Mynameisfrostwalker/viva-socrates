import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  Mic,
  MicOff,
  Square,
  RotateCcw,
  HelpCircle,
  Keyboard,
  ScrollText,
  FileText,
  Send,
  Volume2,
  X,
  AlertCircle,
  Zap,
  ChevronRight,
  MoreHorizontal,
  LogOut,
} from 'lucide-react';
import { ArterialOscilloscope } from './AnatomicalPlates.jsx';
import { respondViva } from '../utils/api.js';
import { playExamBell } from '../utils/soundscape.js';

function getExhibitHeader(type, department) {
  if (type === 'microbiology') {
    return department === 'chem-path'
      ? 'IMMUNOLOGY & SEROLOGY'
      : 'MICROBIOLOGY NOTES';
  }
  const headers = {
    lab_panel: 'BIOCHEMISTRY PANEL',
    blood_film: 'BLOOD FILM',
    specimen: 'PATHOLOGY SPECIMEN',
    drug_chart: 'PRESCRIPTION CHART',
  };
  return headers[type] || 'CASE NOTES';
}

function exhibitFlagClass(flag) {
  const f = (flag || 'NORMAL').toUpperCase();
  if (f === 'CRITICAL') return 'bg-vermilion text-paper';
  if (f === 'KEY') return 'bg-sage text-paper';
  if (f === 'HIGH' || f === 'LOW') return 'border border-ink/35 text-ink';
  return 'text-ink-faint';
}

function formatExternalParts(ext, fallbackName = '', fallbackInst = '') {
  const rawName = ext?.name || ext?.shortName || fallbackName || '';
  const displayName = rawName
    .replace(/\s*\([^)]*External[^)]*\)\s*/i, '')
    .trim();
  const instSource = ext?.institution || fallbackInst || rawName;
  const parenMatch = instSource.match(/\(([^)]+)\)/);
  let shortInst = parenMatch
    ? parenMatch[1].replace(/^External\s*·\s*/i, '').trim()
    : '';
  shortInst = shortInst.replace(/\s*\/\s*/g, '/');
  if (!shortInst && (ext?.institution || fallbackInst)) {
    shortInst = (ext?.institution || fallbackInst).split(',')[0].trim();
  }
  return { displayName: displayName || 'External Examiner', shortInst };
}

function getRedFlagLabel(rf) {
  if (!rf) return '';
  if (typeof rf === 'string') return rf;
  return rf.label || rf.clinicalConsequence || rf.id || 'Safety alert';
}

const EASE = [0.19, 1, 0.22, 1];

export default function VivaChamber({
  initialSession,
  voice,
  prefs,
  onUpdatePrefs,
  onConcludeViva,
  onExitToBoard,
  concluding,
}) {
  const lecturer = initialSession.lecturer;
  const externalExaminer = initialSession.externalExaminer || null;
  const panelMode =
    initialSession.panelMode || initialSession.sessionState?.panelMode || 'internal';
  const slide = initialSession.slide;
  const exhibit = initialSession.exhibit || slide?.exhibit || null;
  const difficulty = initialSession.difficulty || 'normal';
  const isImpossible = difficulty === 'impossible';

  const [sessionState, setSessionState] = useState(initialSession.sessionState);
  const [examinerMessage, setExaminerMessage] = useState(initialSession.examinerMessage);
  const [telemetry, setTelemetry] = useState(() => ({
    stressIndex:
      initialSession.telemetry?.stressIndex ??
      (initialSession.difficulty === 'impossible'
        ? 58
        : initialSession.difficulty === 'hard'
        ? 34
        : 18),
    turnCount: initialSession.telemetry?.turnCount ?? 0,
    maxTurns:
      initialSession.telemetry?.maxTurns ??
      (initialSession.difficulty === 'impossible'
        ? 9
        : initialSession.difficulty === 'hard'
        ? 8
        : 6),
    activeSpeaker:
      initialSession.telemetry?.activeSpeaker ||
      initialSession.examinerMessage?.activeSpeaker ||
      (panelMode === 'external' ? 'external' : 'internal'),
  }));

  const openingSpeaker =
    initialSession.examinerMessage?.activeSpeaker ||
    (panelMode === 'external' ? 'external' : 'internal');
  const openingExtParts = formatExternalParts(
    externalExaminer,
    initialSession.examinerMessage?.speakerName,
    initialSession.examinerMessage?.speakerInstitution
  );

  const [transcriptLog, setTranscriptLog] = useState(() => [
    {
      id: 'turn-0',
      role: 'examiner',
      text: initialSession.examinerMessage?.text || '',
      activeSpeaker: openingSpeaker,
      speakerName:
        openingSpeaker === 'external'
          ? openingExtParts.displayName
          : initialSession.examinerMessage?.speakerName || lecturer?.name || 'Examiner',
      redFlagTriggered: initialSession.examinerMessage?.redFlagTriggered || null,
      timestamp: Date.now(),
    },
  ]);

  const [isDeliberating, setIsDeliberating] = useState(false);
  const [apiError, setApiError] = useState('');
  const [pendingFailedAnswer, setPendingFailedAnswer] = useState(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [showTypeDrawer, setShowTypeDrawer] = useState(false);
  const [typedAnswer, setTypedAnswer] = useState('');
  const [voiceDraft, setVoiceDraft] = useState('');
  const [voiceDraftSec, setVoiceDraftSec] = useState(5);
  const [showTranscriptDrawer, setShowTranscriptDrawer] = useState(false);
  // Desk Exhibit / Case Notes HIDDEN by default so student focuses 100% on the spoken question
  const [showCaseNotes, setShowCaseNotes] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [examinerTurnSeq, setExaminerTurnSeq] = useState(0);
  const [revealState, setRevealState] = useState({ seq: 0, count: 9999 });

  const prefersReduced = useReducedMotion();

  const resolveVoiceProfileForMessage = useCallback(
    (msg) => {
      if (msg?.voiceProfile) return msg.voiceProfile;
      const role = msg?.activeSpeaker || (panelMode === 'external' ? 'external' : 'internal');
      if (role === 'external' && externalExaminer?.voiceProfile) {
        return externalExaminer.voiceProfile;
      }
      return lecturer?.voiceProfile || null;
    },
    [externalExaminer, lecturer, panelMode]
  );

  const sessionStateRef = useRef(sessionState);
  const inFlightRef = useRef(false);
  const isDeliberatingRef = useRef(isDeliberating);
  const concludingRef = useRef(concluding);
  const concludingInFlightRef = useRef(false);
  const handsFreeRef = useRef(prefs.handsFree);
  const showTypeDrawerRef = useRef(showTypeDrawer);
  const voiceRef = useRef(voice);
  const autoListenTimeoutRef = useRef(null);
  const submitAnswerRef = useRef(null);
  const typedInputRef = useRef(null);
  const voiceDraftInputRef = useRef(null);
  const moreMenuRef = useRef(null);
  const lastSpaceToggleRef = useRef(0);
  const mountedRef = useRef(true);

  sessionStateRef.current = sessionState;
  isDeliberatingRef.current = isDeliberating;
  concludingRef.current = concluding;
  handsFreeRef.current = prefs.handsFree;
  showTypeDrawerRef.current = showTypeDrawer;
  voiceRef.current = voice;

  useEffect(() => {
    if (!concluding) {
      concludingInFlightRef.current = false;
    }
  }, [concluding]);

  useEffect(() => {
    if (!showMoreMenu) return undefined;
    const onPointerDown = (e) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target)) {
        setShowMoreMenu(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [showMoreMenu]);

  const medicalContext = `${lecturer?.departmentLabel || ''} - ${slide?.title || ''}: ${(
    slide?.keyFormulasOrCutoffs || []
  ).join(', ')}`;

  const cancelPendingAutoListen = useCallback(() => {
    if (autoListenTimeoutRef.current) {
      clearTimeout(autoListenTimeoutRef.current);
      autoListenTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    const id = setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const words = (examinerMessage?.text || '').split(/\s+/).filter(Boolean);
    if (prefersReduced || words.length <= 6) {
      setRevealState({ seq: examinerTurnSeq, count: words.length });
      return undefined;
    }

    setRevealState({ seq: examinerTurnSeq, count: 6 });

    const interval = setInterval(() => {
      setRevealState((prev) => {
        if (prev.seq !== examinerTurnSeq) return prev;
        if (prev.count >= words.length) {
          clearInterval(interval);
          return { seq: examinerTurnSeq, count: words.length };
        }
        return { seq: examinerTurnSeq, count: Math.min(words.length, prev.count + 3) };
      });
    }, 55);

    const fallbackTimer = setTimeout(() => {
      clearInterval(interval);
      setRevealState({ seq: examinerTurnSeq, count: words.length });
    }, Math.min(2200, words.length * 45 + 300));

    return () => {
      clearInterval(interval);
      clearTimeout(fallbackTimer);
    };
  }, [examinerTurnSeq, examinerMessage?.text, prefersReduced]);

  const scheduleAutoListen = useCallback(() => {
    cancelPendingAutoListen();
    if (
      !handsFreeRef.current ||
      !mountedRef.current ||
      inFlightRef.current ||
      isDeliberatingRef.current ||
      concludingRef.current ||
      showTypeDrawerRef.current
    ) {
      return;
    }
    autoListenTimeoutRef.current = setTimeout(() => {
      autoListenTimeoutRef.current = null;
      if (
        !mountedRef.current ||
        inFlightRef.current ||
        isDeliberatingRef.current ||
        concludingRef.current ||
        !handsFreeRef.current ||
        showTypeDrawerRef.current
      ) {
        return;
      }
      voiceRef.current.startListening({
        onCommit: (text, sec) => submitAnswerRef.current?.(text, sec),
        onDraftReady: (text, sec) => {
          setVoiceDraft(text);
          setVoiceDraftSec(sec || 5);
          setTimeout(() => voiceDraftInputRef.current?.focus(), 40);
        },
        medicalContext,
        autoCommitOnSilence: true,
      });
    }, 550);
  }, [cancelPendingAutoListen, medicalContext]);

  // Speak opening question on mount
  useEffect(() => {
    mountedRef.current = true;
    const openingMsg = initialSession.examinerMessage;
    const openingText = openingMsg?.text;
    if (openingText) {
      const openingRole =
        openingMsg?.activeSpeaker || (panelMode === 'external' ? 'external' : 'internal');
      voiceRef.current.speak({
        text: openingText,
        lecturer,
        voiceProfileOverride: resolveVoiceProfileForMessage(openingMsg),
        speakerRole: openingRole,
        difficulty,
        onEnd: () => {
          if (!openingMsg?.shouldConclude) {
            scheduleAutoListen();
          }
        },
      });
    }
    return () => {
      mountedRef.current = false;
      cancelPendingAutoListen();
      voiceRef.current.stopAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitAnswer = useCallback(
    async (rawText, responseTimeSec = 5, requestedAction = undefined) => {
      const clean = (rawText || '').trim();
      if (!clean && !requestedAction) return;
      if (inFlightRef.current || concludingRef.current) return;

      inFlightRef.current = true;
      isDeliberatingRef.current = true;

      cancelPendingAutoListen();
      voiceRef.current.stopAll();
      setApiError('');
      setPendingFailedAnswer(null);
      setIsDeliberating(true);
      setShowMoreMenu(false);

      const studentDisplay =
        clean ||
        (requestedAction === 'dont_know'
          ? "I'm not sure — could you break that down?"
          : requestedAction === 'repeat'
          ? 'Could you repeat the question, please?'
          : '');

      const optimisticId = `stu-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      setTranscriptLog((prev) => [
        ...prev,
        {
          id: optimisticId,
          role: 'student',
          text: studentDisplay,
          timestamp: Date.now(),
        },
      ]);

      try {
        const res = await respondViva({
          sessionState: sessionStateRef.current,
          studentAnswer: studentDisplay,
          responseTimeSec,
          requestedAction,
        });

        if (!mountedRef.current) return;

        if (res.sessionState) setSessionState(res.sessionState);
        if (res.examinerMessage) {
          setExaminerMessage(res.examinerMessage);
          setExaminerTurnSeq((n) => n + 1);
        }
        if (res.telemetry) {
          setTelemetry((prev) => ({ ...prev, ...res.telemetry }));
        }

        setTypedAnswer('');
        setVoiceDraft('');
        setPendingFailedAnswer(null);

        const msg = res.examinerMessage || {};
        const turnSpeaker =
          msg.activeSpeaker ||
          res.telemetry?.activeSpeaker ||
          (panelMode === 'external' ? 'external' : 'internal');
        const turnExtParts = formatExternalParts(
          externalExaminer,
          msg.speakerName,
          msg.speakerInstitution
        );

        setTranscriptLog((prev) => [
          ...prev,
          {
            id: `ex-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            role: 'examiner',
            text: msg.text || '',
            activeSpeaker: turnSpeaker,
            speakerName:
              turnSpeaker === 'external'
                ? turnExtParts.displayName
                : msg.speakerName || lecturer?.name || 'Examiner',
            redFlagTriggered: msg.redFlagTriggered || null,
            timestamp: Date.now(),
          },
        ]);

        inFlightRef.current = false;
        isDeliberatingRef.current = false;
        setIsDeliberating(false);

        if (msg.text) {
          voiceRef.current.speak({
            text: msg.text,
            lecturer,
            voiceProfileOverride: resolveVoiceProfileForMessage(msg),
            speakerRole: turnSpeaker,
            difficulty,
            onEnd: () => {
              if (!msg.shouldConclude) {
                scheduleAutoListen();
              }
            },
          });
        }
      } catch (err) {
        inFlightRef.current = false;
        isDeliberatingRef.current = false;
        if (!mountedRef.current) return;

        setTranscriptLog((prev) => prev.filter((entry) => entry.id !== optimisticId));
        setPendingFailedAnswer({
          text: clean || studentDisplay,
          responseTimeSec,
          requestedAction,
        });
        if (!requestedAction && (clean || studentDisplay)) {
          setTypedAnswer(clean || studentDisplay);
        }
        setIsDeliberating(false);
        setApiError(
          err?.message || 'Connection interrupted. Retry your answer below.'
        );
      }
    },
    [
      cancelPendingAutoListen,
      lecturer,
      externalExaminer,
      panelMode,
      difficulty,
      scheduleAutoListen,
      resolveVoiceProfileForMessage,
    ]
  );

  submitAnswerRef.current = submitAnswer;

  const handleOpenTypeDrawer = useCallback(() => {
    cancelPendingAutoListen();
    voiceRef.current.stopListening({ commit: false });
    voiceRef.current.clearMicError();
    showTypeDrawerRef.current = true;
    setShowTypeDrawer(true);
    setShowMoreMenu(false);
    setTimeout(() => {
      typedInputRef.current?.focus();
    }, 40);
  }, [cancelPendingAutoListen]);

  const handleToggleTypeDrawer = useCallback(() => {
    if (showTypeDrawerRef.current) {
      showTypeDrawerRef.current = false;
      setShowTypeDrawer(false);
      return;
    }
    handleOpenTypeDrawer();
  }, [handleOpenTypeDrawer]);

  const handleRetrySubmission = useCallback(() => {
    if (!pendingFailedAnswer || inFlightRef.current || concludingRef.current) return;
    const { text, responseTimeSec, requestedAction } = pendingFailedAnswer;
    submitAnswer(text, responseTimeSec, requestedAction);
  }, [pendingFailedAnswer, submitAnswer]);

  const handleToggleMic = useCallback(() => {
    if (
      inFlightRef.current ||
      isDeliberatingRef.current ||
      concludingRef.current ||
      voiceRef.current.voiceState === 'transcribing'
    ) {
      return;
    }

    cancelPendingAutoListen();
    setShowMoreMenu(false);

    if (voiceRef.current.voiceState === 'listening') {
      voiceRef.current.stopListening({ commit: true, sendImmediately: true });
      return;
    }

    if (showTypeDrawerRef.current) {
      showTypeDrawerRef.current = false;
      setShowTypeDrawer(false);
    }
    setVoiceDraft('');

    if (voiceRef.current.voiceState === 'speaking') {
      voiceRef.current.stopSpeaking();
    }

    voiceRef.current.startListening({
      onCommit: (text, sec) => submitAnswerRef.current?.(text, sec),
      onDraftReady: (text, sec) => {
        setVoiceDraft(text);
        setVoiceDraftSec(sec || 5);
        setTimeout(() => voiceDraftInputRef.current?.focus(), 40);
      },
      medicalContext,
      autoCommitOnSilence: handsFreeRef.current,
    });
  }, [cancelPendingAutoListen, medicalContext]);

  const handleStopAndEditVoice = useCallback(() => {
    if (voiceRef.current.voiceState !== 'listening') return;
    voiceRef.current.stopListening({ commit: true, sendImmediately: false });
  }, []);

  const handleDiscardVoice = useCallback(() => {
    voiceRef.current.stopListening({ commit: false });
    setVoiceDraft('');
  }, []);

  const handleSubmitVoiceDraft = useCallback(
    (e) => {
      e?.preventDefault?.();
      if (inFlightRef.current || isDeliberatingRef.current || concludingRef.current) return;
      if (voiceRef.current.voiceState === 'listening') {
        voiceRef.current.stopListening({ commit: true, sendImmediately: true });
        return;
      }
      const clean = voiceDraft.trim();
      if (!clean) return;
      submitAnswer(clean, voiceDraftSec || 5);
    },
    [voiceDraft, voiceDraftSec, submitAnswer]
  );

  // Spacebar speaks/stops; Escape closes drawers/menus
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setShowTranscriptDrawer(false);
        setShowCaseNotes(false);
        setShowMoreMenu(false);
        return;
      }
      if (e.code !== 'Space' || e.repeat) return;
      const tag = document.activeElement?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button') {
        return;
      }
      e.preventDefault();
      if (inFlightRef.current || concludingRef.current) return;
      const now = Date.now();
      if (now - lastSpaceToggleRef.current < 280) return;
      lastSpaceToggleRef.current = now;
      handleToggleMic();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleToggleMic]);

  const handleConclude = () => {
    if (concludingRef.current || concludingInFlightRef.current) return;
    concludingInFlightRef.current = true;
    cancelPendingAutoListen();
    voiceRef.current.stopAll();
    playExamBell(difficulty, prefs.soundEnabled);
    onConcludeViva({
      sessionState: sessionStateRef.current,
      elapsedSeconds,
      lecturer,
      slide,
      difficulty,
      panelMode,
      externalExaminer,
    });
  };

  const handleRepeat = () => {
    if (inFlightRef.current || isDeliberatingRef.current || concludingRef.current) return;
    cancelPendingAutoListen();
    setShowMoreMenu(false);
    const totalWords = (examinerMessage?.text || '').split(/\s+/).filter(Boolean).length;
    setRevealState({ seq: examinerTurnSeq, count: totalWords });
    voiceRef.current.replayLast(() => {
      if (!examinerMessage?.shouldConclude) scheduleAutoListen();
    });
  };

  const handleDontKnow = () => {
    if (inFlightRef.current || isDeliberatingRef.current || concludingRef.current) return;
    submitAnswer(
      "I'm not sure — I need to reason this through from first principles.",
      4,
      'dont_know'
    );
  };

  const handleTypedSubmit = (e) => {
    e.preventDefault();
    if (inFlightRef.current || isDeliberatingRef.current || concludingRef.current) return;
    if (!typedAnswer.trim()) return;
    submitAnswer(typedAnswer, 6);
  };

  const words = (examinerMessage?.text || '').split(/\s+/).filter(Boolean);
  const activeRevealedCount =
    prefersReduced
      ? words.length
      : revealState.seq === examinerTurnSeq
      ? Math.min(words.length, Math.max(revealState.count, 6))
      : Math.min(words.length, 6);
  const visibleSubtitle = words.slice(0, activeRevealedCount).join(' ');

  const showWaveform =
    voice.voiceState === 'listening' ||
    voice.voiceState === 'speaking' ||
    voice.voiceState === 'transcribing';

  const activeSpeaker =
    examinerMessage?.activeSpeaker ||
    telemetry.activeSpeaker ||
    (panelMode === 'external' ? 'external' : 'internal');
  const isExternalSpeaking = activeSpeaker === 'external';
  const isDualPanel = panelMode === 'panel' && Boolean(externalExaminer);
  const externalParts = formatExternalParts(
    externalExaminer,
    isExternalSpeaking ? examinerMessage?.speakerName : '',
    isExternalSpeaking ? examinerMessage?.speakerInstitution : ''
  );

  const activeRedFlag = examinerMessage?.redFlagTriggered || null;
  const activeRedFlagLabel = getRedFlagLabel(activeRedFlag);
  const activeExaminerName = isExternalSpeaking
    ? externalParts.displayName
    : lecturer?.name || 'Examiner';

  const highlightTarget = (examinerMessage?.exhibitHighlight || '').trim().toLowerCase();
  const currentTurn = Math.min(telemetry.turnCount + 1, telemetry.maxTurns);

  const renderCaseNotesSheet = () => {
    if (!exhibit) return null;
    return (
      <div className="flex h-full flex-col bg-paper text-ink shadow-exhibit">
        <div className="border-b-2 border-ink px-5 pt-4 pb-3.5">
          <div className="font-mono text-[10px] font-medium tracking-[0.12em] text-vermilion uppercase">
            {getExhibitHeader(exhibit.type, lecturer?.department)}
          </div>
          <h3 className="mt-1 font-display text-2xl leading-tight text-ink">
            {exhibit.title}
          </h3>
        </div>

        {exhibit.caption && (
          <p className="border-b border-ink/15 bg-paper-alt/65 px-5 py-2.5 font-editorial text-[13px] italic leading-relaxed text-ink-muted">
            {exhibit.caption}
          </p>
        )}

        <div className="flex-1 divide-y divide-ink/15 overflow-y-auto px-5 py-1.5">
          {(exhibit.items || []).map((item, idx) => {
            const labelLower = (item.label || '').trim().toLowerCase();
            const combinedLower = `${item.label || ''} ${item.value || ''}`.toLowerCase();
            const isSpotlighted =
              Boolean(highlightTarget) &&
              (combinedLower.includes(highlightTarget) ||
                (labelLower.length >= 3 && highlightTarget.includes(labelLower)));
            return (
              <div
                key={`${item.label}-${idx}`}
                className={`py-3.5 transition-colors ${
                  isSpotlighted
                    ? '-mx-5 border-l-[3px] border-vermilion bg-paper-alt px-5'
                    : ''
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-mono text-[10px] tracking-[0.08em] text-ink-muted uppercase">
                    {item.label}
                  </span>
                  {item.flag && (
                    <span
                      className={`shrink-0 px-1.5 py-0.5 font-mono text-[9px] font-medium tracking-[0.12em] uppercase ${exhibitFlagClass(
                        item.flag
                      )}`}
                    >
                      {item.flag}
                    </span>
                  )}
                </div>
                <div className="mt-1 font-mono text-xs font-medium tabular-nums text-ink">
                  {item.value}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-[calc(100vh-3.5rem)] flex-col bg-chamber text-paper">
      {/* SINGLE MINIMALIST TOP BAR: [Examiner · Turn X/Y] --- [Case Notes] [End & Grade] */}
      <div className="sticky top-14 z-30 border-b border-paper/15 bg-chamber">
        <div className="mx-auto flex max-w-[1040px] items-center justify-between gap-4 px-5 py-3 sm:px-8">
          <div className="flex min-w-0 items-baseline gap-2.5 truncate">
            <span className="truncate font-display text-lg text-paper sm:text-xl">
              {isDualPanel ? `${lecturer?.name} + ${externalParts.displayName}` : activeExaminerName}
            </span>
            <span className="text-paper/30" aria-hidden="true">
              ·
            </span>
            <span className="shrink-0 font-mono text-xs tabular-nums text-paper/65">
              Turn {currentTurn}/{telemetry.maxTurns}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-4">
            {exhibit && (
              <button
                type="button"
                onClick={() => setShowCaseNotes((v) => !v)}
                className={`inline-flex items-center gap-1.5 text-xs transition-colors ${
                  showCaseNotes ? 'text-paper underline underline-offset-4' : 'text-paper/65 hover:text-paper'
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Case Notes</span>
              </button>
            )}

            <button
              type="button"
              disabled={concluding}
              onClick={handleConclude}
              className={`px-3 py-1.5 font-mono text-[11px] font-medium transition-colors ${
                examinerMessage?.shouldConclude
                  ? 'bg-paper text-ink hover:bg-paper-alt'
                  : 'border border-paper/25 text-paper/85 hover:border-vermilion-bright hover:text-vermilion-bright'
              }`}
            >
              {concluding ? 'Grading...' : 'End & Grade'}
            </button>
          </div>
        </div>
      </div>

      {/* CALM CENTERED LIVE VIVA STAGE */}
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-between px-5 py-8 sm:px-8 sm:py-10">
        {/* CENTERED SPOKEN QUESTION AREA */}
        <div className="my-auto py-4">
          {/* Subtle Voice Waveform ONLY while listening, speaking, or transcribing */}
          <div className="mb-6 min-h-[44px]">
            {showWaveform ? (
              <div className="mx-auto max-w-md">
                <ArterialOscilloscope
                  state={voice.voiceState}
                  difficulty={difficulty}
                  stressIndex={telemetry.stressIndex ?? 20}
                  getAudioData={voice.getAudioData}
                  height={44}
                  theme="dark"
                />
              </div>
            ) : isDeliberating ? (
              <div className="text-center font-mono text-xs text-paper/50">
                Thinking...
              </div>
            ) : null}
          </div>

          {/* Safety Alert (only when triggered) */}
          {activeRedFlag && (
            <div className="mb-6 border-l-2 border-vermilion-bright bg-chamber-alt px-4 py-2.5 text-xs leading-relaxed text-paper/90">
              <span className="font-mono font-semibold text-vermilion-bright uppercase">
                Safety Alert · {activeRedFlagLabel}
              </span>
              <span className="text-paper/70"> — State the safe approach before moving on.</span>
            </div>
          )}

          {/* Crisp Centered Spoken Question */}
          <motion.div
            key={`examiner-turn-${examinerTurnSeq}`}
            initial={prefersReduced ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, ease: EASE }}
            className="text-center"
          >
            <p className="mx-auto max-w-2xl font-editorial text-2xl font-normal leading-[1.45] text-paper sm:text-[1.95rem]">
              &ldquo;{visibleSubtitle}&rdquo;
            </p>

            <div className="mt-5 flex items-center justify-center gap-4 font-mono text-xs text-paper/50">
              <span>{activeExaminerName}</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={handleRepeat}
                aria-label="Replay question"
                className="inline-flex items-center gap-1.5 text-paper/75 transition-colors hover:text-paper"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>Replay</span>
              </button>
            </div>

            {examinerMessage?.shouldConclude && (
              <div className="mx-auto mt-8 flex max-w-xl flex-wrap items-center justify-between gap-4 border border-sage-bright/50 bg-chamber-alt px-5 py-3.5 text-left">
                <span className="text-sm text-paper/90">
                  Viva complete. Review your score and what to fix.
                </span>
                <button
                  type="button"
                  disabled={concluding}
                  onClick={handleConclude}
                  className="inline-flex items-center gap-1.5 bg-paper px-4 py-2 text-xs font-medium text-ink hover:bg-paper-alt"
                >
                  <span>View Summary</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </motion.div>

          {/* Live Editable Voice Transcript Bar */}
          <AnimatePresence>
            {!showTypeDrawer &&
              (voice.voiceState === 'listening' ||
                voice.voiceState === 'transcribing' ||
                voice.interimTranscript ||
                voiceDraft) && (
                <motion.form
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  onSubmit={handleSubmitVoiceDraft}
                  className="mx-auto mt-8 max-w-2xl border-l-2 border-sage-bright bg-chamber-alt px-5 py-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] tracking-[0.1em] uppercase">
                    <span className="text-sage-bright">
                      {voice.voiceState === 'transcribing'
                        ? 'Transcribing...'
                        : voice.voiceState === 'listening'
                        ? `${voice.activeSttLabel} · ${voice.recordingSeconds}s`
                        : 'Edit before sending'}
                    </span>

                    <div className="flex items-center gap-3">
                      {voice.voiceState === 'listening' && (
                        <button
                          type="button"
                          onClick={handleStopAndEditVoice}
                          className="border-b border-paper/35 pb-0.5 text-paper/80 transition-colors hover:border-paper hover:text-paper"
                        >
                          Edit
                        </button>
                      )}
                      {voice.voiceState !== 'transcribing' && (
                        <>
                          <button
                            type="submit"
                            disabled={
                              isDeliberating ||
                              (voice.voiceState !== 'listening' && !voiceDraft.trim())
                            }
                            className="bg-paper px-3 py-1 font-mono text-[10px] font-medium text-ink uppercase transition-colors hover:bg-paper-alt disabled:opacity-40"
                          >
                            Send Answer
                          </button>
                          <button
                            type="button"
                            onClick={handleDiscardVoice}
                            className="text-paper/55 transition-colors hover:text-vermilion-bright"
                          >
                            Discard
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {voice.voiceState === 'listening' ? (
                    <p className="mt-2 text-sm leading-relaxed text-paper/90">
                      {voice.interimTranscript || 'Speak your answer naturally...'}
                    </p>
                  ) : voice.voiceState === 'transcribing' ? (
                    <p className="mt-2 text-sm leading-relaxed text-paper/75">
                      {voice.interimTranscript || 'Refining medical terms...'}
                    </p>
                  ) : (
                    <input
                      ref={voiceDraftInputRef}
                      type="text"
                      value={voiceDraft}
                      onChange={(e) => setVoiceDraft(e.target.value)}
                      disabled={isDeliberating}
                      aria-label="Edit spoken answer before sending"
                      placeholder="Edit your spoken answer and press Enter..."
                      className="mt-2 w-full border-b border-paper/25 bg-transparent py-1 text-sm leading-relaxed text-paper placeholder-paper/40 focus:border-sage-bright focus:outline-none"
                    />
                  )}
                </motion.form>
              )}
          </AnimatePresence>

          {/* Mic / Network Error Strip */}
          {(voice.micError || apiError) && (
            <div
              role="alert"
              className="mx-auto mt-6 flex max-w-2xl flex-wrap items-center justify-between gap-4 border-l-2 border-vermilion-bright bg-chamber-alt px-4 py-3 text-xs text-paper/90"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-vermilion-bright" />
                <span>{voice.micError || apiError}</span>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                {pendingFailedAnswer && (
                  <button
                    type="button"
                    disabled={isDeliberating}
                    onClick={handleRetrySubmission}
                    className="bg-paper px-3 py-1.5 font-mono text-[10px] font-medium text-ink uppercase hover:bg-paper-alt disabled:opacity-45"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setApiError('');
                    setPendingFailedAnswer(null);
                    handleOpenTypeDrawer();
                  }}
                  className="border-b border-paper/40 font-mono text-[10px] text-paper uppercase hover:border-paper"
                >
                  Type Instead
                </button>
              </div>
            </div>
          )}
        </div>

        {/* BOTTOM VOICE DOCK */}
        <div className="border-t border-paper/15 pt-4">
          <AnimatePresence>
            {showTypeDrawer && (
              <motion.form
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2, ease: EASE }}
                onSubmit={handleTypedSubmit}
                className="mb-4 flex items-center gap-3 overflow-hidden"
              >
                <input
                  ref={typedInputRef}
                  type="text"
                  value={typedAnswer}
                  onChange={(e) => setTypedAnswer(e.target.value)}
                  disabled={isDeliberating}
                  placeholder="Type your answer..."
                  className="flex-1 border-b border-paper/30 bg-transparent py-2 text-sm text-paper placeholder-paper/40 focus:border-paper focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isDeliberating || !typedAnswer.trim()}
                  className="inline-flex items-center gap-1.5 bg-paper px-4 py-2 text-xs font-medium text-ink transition-colors hover:bg-paper-alt disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Send</span>
                </button>
              </motion.form>
            )}
          </AnimatePresence>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={isDeliberating || voice.voiceState === 'transcribing'}
                onClick={handleToggleMic}
                className={`inline-flex h-12 items-center gap-2.5 rounded-full px-6 text-sm font-medium transition-colors disabled:opacity-45 ${
                  voice.voiceState === 'listening'
                    ? 'bg-sage-bright text-chamber'
                    : isImpossible
                    ? 'bg-vermilion-bright text-paper hover:bg-vermilion'
                    : 'bg-paper text-ink hover:bg-paper-alt'
                }`}
              >
                {voice.voiceState === 'listening' ? (
                  <>
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>Stop &amp; Send</span>
                  </>
                ) : (
                  <>
                    <Mic className="h-4 w-4" />
                    <span>Speak</span>
                  </>
                )}
              </button>

              {voice.voiceState === 'speaking' && (
                <button
                  type="button"
                  onClick={handleToggleMic}
                  className="inline-flex items-center gap-1.5 px-2 py-1 text-xs text-vermilion-bright hover:text-paper"
                >
                  <Zap className="h-3.5 w-3.5" />
                  <span>Interrupt</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-5 text-xs text-paper/70">
              <button
                type="button"
                onClick={handleDontKnow}
                disabled={isDeliberating}
                className="inline-flex items-center gap-1.5 transition-colors hover:text-paper disabled:opacity-40"
              >
                <HelpCircle className="h-3.5 w-3.5" />
                <span>I Don&apos;t Know</span>
              </button>

              <button
                type="button"
                onClick={handleToggleTypeDrawer}
                className={`inline-flex items-center gap-1.5 transition-colors ${
                  showTypeDrawer ? 'text-paper underline underline-offset-4' : 'hover:text-paper'
                }`}
              >
                <Keyboard className="h-3.5 w-3.5" />
                <span>Type</span>
              </button>

              {/* Tiny ⋯ Menu */}
              <div ref={moreMenuRef} className="relative">
                <button
                  type="button"
                  aria-label="More options"
                  aria-haspopup="menu"
                  aria-expanded={showMoreMenu}
                  onClick={() => setShowMoreMenu((v) => !v)}
                  className={`inline-flex items-center justify-center p-1.5 transition-colors ${
                    showMoreMenu ? 'text-paper' : 'hover:text-paper'
                  }`}
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>

                {showMoreMenu && (
                  <div
                    role="menu"
                    className="absolute right-0 bottom-full z-40 mb-3 w-48 border border-paper/20 bg-chamber-elevated py-1.5 text-xs text-paper shadow-exhibit"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      disabled={isDeliberating}
                      onClick={handleRepeat}
                      className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-paper/85 transition-colors hover:bg-chamber-alt hover:text-paper disabled:opacity-40"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Repeat</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onUpdatePrefs({ handsFree: !prefs.handsFree });
                        setShowMoreMenu(false);
                      }}
                      className="flex w-full items-center justify-between gap-2.5 px-4 py-2.5 text-left text-paper/85 transition-colors hover:bg-chamber-alt hover:text-paper"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        {prefs.handsFree ? (
                          <Mic className="h-3.5 w-3.5 text-sage-bright" />
                        ) : (
                          <MicOff className="h-3.5 w-3.5 text-paper/55" />
                        )}
                        <span>Hands-Free</span>
                      </span>
                      <span
                        className={`font-mono text-[10px] uppercase ${
                          prefs.handsFree ? 'text-sage-bright' : 'text-paper/45'
                        }`}
                      >
                        {prefs.handsFree ? 'On' : 'Off'}
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowMoreMenu(false);
                        setShowTranscriptDrawer(true);
                      }}
                      className="flex w-full items-center justify-between gap-2.5 px-4 py-2.5 text-left text-paper/85 transition-colors hover:bg-chamber-alt hover:text-paper"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <ScrollText className="h-3.5 w-3.5" />
                        <span>Transcript</span>
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-paper/50">
                        {transcriptLog.length}
                      </span>
                    </button>

                    <div className="my-1 border-t border-paper/15" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowMoreMenu(false);
                        cancelPendingAutoListen();
                        voiceRef.current.stopAll();
                        onExitToBoard();
                      }}
                      className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-paper/65 transition-colors hover:bg-chamber-alt hover:text-vermilion-bright"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Exit</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* CASE NOTES SLIDE-OVER DRAWER (Hidden by default) */}
      <AnimatePresence>
        {showCaseNotes && exhibit && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] flex justify-end bg-black/70"
            onClick={() => setShowCaseNotes(false)}
          >
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.25, ease: EASE }}
              onClick={(e) => e.stopPropagation()}
              className="flex h-full w-full max-w-md flex-col bg-chamber p-4"
            >
              <div className="mb-3 flex items-center justify-between">
                <span className="font-mono text-[10px] tracking-[0.14em] text-paper/60 uppercase">
                  Case Notes
                </span>
                <button
                  type="button"
                  onClick={() => setShowCaseNotes(false)}
                  aria-label="Close case notes"
                  className="inline-flex items-center gap-1 text-xs text-paper/80 hover:text-paper"
                >
                  <X className="h-4 w-4" />
                  <span>Close</span>
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">
                {renderCaseNotesSheet()}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* TRANSCRIPT SLIDE-OVER DRAWER */}
      <AnimatePresence>
        {showTranscriptDrawer && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] flex justify-end bg-black/70"
            onClick={() => setShowTranscriptDrawer(false)}
          >
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.25, ease: EASE }}
              onClick={(e) => e.stopPropagation()}
              className="chamber-scroll flex h-full w-full max-w-lg flex-col border-l border-paper/15 bg-chamber text-paper"
            >
              <div className="flex items-center justify-between border-b border-paper/15 px-6 py-4">
                <div className="font-display text-2xl text-paper">Transcript</div>
                <button
                  type="button"
                  onClick={() => setShowTranscriptDrawer(false)}
                  aria-label="Close transcript"
                  className="p-1.5 text-paper/65 hover:text-paper"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="chamber-scroll flex-1 divide-y divide-paper/10 overflow-y-auto px-6">
                {transcriptLog.map((entry) => {
                  const isEx = entry.role === 'examiner';
                  const isExt = isEx && entry.activeSpeaker === 'external';
                  const rfLabel = getRedFlagLabel(entry.redFlagTriggered);
                  return (
                    <div key={entry.id} className="py-4">
                      <div className="mb-1 font-mono text-[10px] tracking-[0.1em] uppercase">
                        <span
                          className={
                            !isEx
                              ? 'text-sage-bright'
                              : isExt
                              ? 'text-vermilion-bright'
                              : 'text-paper/85'
                          }
                        >
                          {isEx ? entry.speakerName || lecturer?.name : 'You'}
                        </span>
                      </div>

                      {rfLabel && (
                        <div className="mb-2 border-l-2 border-vermilion-bright pl-2.5 font-mono text-[10px] text-vermilion-bright uppercase">
                          Safety Alert · {rfLabel}
                        </div>
                      )}

                      <p
                        className={
                          isEx
                            ? 'font-editorial text-lg leading-relaxed text-paper'
                            : 'text-sm leading-relaxed text-paper/80'
                        }
                      >
                        {entry.text}
                      </p>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
