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
  FileSpreadsheet,
  Flag,
  Send,
  Volume2,
  X,
  AlertCircle,
  Zap,
  ChevronRight,
  ChevronDown,
  PanelRightClose,
  PanelRightOpen,
  LogOut,
} from 'lucide-react';
import {
  ArterialOscilloscope,
  LiveECGMonitor,
} from './AnatomicalPlates.jsx';
import { respondViva } from '../utils/api.js';
import { playExamBell } from '../utils/soundscape.js';

function getExhibitHeader(type, department) {
  if (type === 'microbiology') {
    return department === 'chem-path'
      ? 'CLINICAL IMMUNOLOGY & SEROLOGY'
      : 'MICROBIOLOGY & PARASITOLOGY BENCH';
  }
  const headers = {
    lab_panel: 'CLINICAL BIOCHEMISTRY PANEL',
    blood_film: 'PERIPHERAL BLOOD FILM',
    specimen: 'PATHOLOGY MUSEUM SPECIMEN',
    drug_chart: 'PHARMACOLOGY PRESCRIPTION CHART',
  };
  return headers[type] || 'CLINICAL DESK EXHIBIT';
}

function formatClock(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function exhibitFlagClass(flag) {
  const f = (flag || 'NORMAL').toUpperCase();
  if (f === 'CRITICAL') {
    return 'bg-vermilion text-paper';
  }
  if (f === 'KEY') {
    return 'bg-sage text-paper';
  }
  if (f === 'HIGH' || f === 'LOW') {
    return 'border border-ink/35 text-ink';
  }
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
  return { displayName: displayName || 'Visiting External', shortInst };
}

function getRedFlagLabel(rf) {
  if (!rf) return '';
  if (typeof rf === 'string') return rf;
  return rf.label || rf.clinicalConsequence || rf.id || 'Clinical safety violation';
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
      moveLabel: initialSession.examinerMessage?.moveLabel || 'Opening Vignette',
      activeSpeaker: openingSpeaker,
      speakerName:
        openingSpeaker === 'external'
          ? openingExtParts.displayName
          : initialSession.examinerMessage?.speakerName || lecturer?.name || 'Internal Chair',
      speakerInstitution:
        openingSpeaker === 'external' ? openingExtParts.shortInst : 'UI',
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
  const [showTranscriptDrawer, setShowTranscriptDrawer] = useState(false);
  const [showMobileExhibit, setShowMobileExhibit] = useState(false);
  const [showDesktopExhibit, setShowDesktopExhibit] = useState(true);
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

  // Close More popover on outside click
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

  // Live Viva Clock
  useEffect(() => {
    const id = setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, []);

  // Synchronize progressive text reveal strictly to examinerTurnSeq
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
        medicalContext,
        autoCommitOnSilence: true,
      });
    }, 550);
  }, [cancelPendingAutoListen, medicalContext]);

  // Speak opening vignette on mount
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

        // Only clear typed draft once server accepted the turn
        setTypedAnswer('');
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
            moveLabel: msg.moveLabel || 'Socratic Follow-up',
            activeSpeaker: turnSpeaker,
            speakerName:
              turnSpeaker === 'external'
                ? turnExtParts.displayName
                : msg.speakerName || lecturer?.name || 'Internal Chair',
            speakerInstitution: turnSpeaker === 'external' ? turnExtParts.shortInst : 'UI',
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

        // Roll back optimistic student transcript entry so retry never duplicates it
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
          err?.message || 'Connection interrupted. Retry your submission below.'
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
      voiceRef.current.stopListening({ commit: true });
      return;
    }

    if (showTypeDrawerRef.current) {
      showTypeDrawerRef.current = false;
      setShowTypeDrawer(false);
    }

    if (voiceRef.current.voiceState === 'speaking') {
      voiceRef.current.stopSpeaking();
    }

    voiceRef.current.startListening({
      onCommit: (text, sec) => submitAnswerRef.current?.(text, sec),
      medicalContext,
      autoCommitOnSilence: handsFreeRef.current,
    });
  }, [cancelPendingAutoListen, medicalContext]);

  // Spacebar speaks/stops (debounced + locked); Escape closes drawers & popover
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setShowTranscriptDrawer(false);
        setShowMobileExhibit(false);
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

  const stress = telemetry.stressIndex ?? 20;
  const liveBpm =
    difficulty === 'impossible'
      ? Math.round(104 + stress * 0.42)
      : difficulty === 'hard'
      ? Math.round(82 + stress * 0.34)
      : Math.round(68 + stress * 0.24);

  const words = (examinerMessage?.text || '').split(/\s+/).filter(Boolean);
  const activeRevealedCount =
    prefersReduced
      ? words.length
      : revealState.seq === examinerTurnSeq
      ? Math.min(words.length, Math.max(revealState.count, 6))
      : Math.min(words.length, 6);
  const visibleSubtitle = words.slice(0, activeRevealedCount).join(' ');

  const oscState = isDeliberating
    ? 'deliberating'
    : voice.voiceState === 'transcribing'
    ? 'transcribing'
    : voice.voiceState;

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
  const handoffType = examinerMessage?.handoffType || 'none';
  const handoffNote = examinerMessage?.handoffNote || null;
  const showHandoffCue = Boolean(handoffNote && handoffType !== 'none');

  const isExternalHot =
    isExternalSpeaking &&
    (Boolean(activeRedFlag) ||
      handoffType === 'redFlag' ||
      handoffType === 'escalate' ||
      isImpossible);

  const stageCue = isDeliberating
    ? isDualPanel
      ? 'Panel deliberating...'
      : 'Examiner deliberating...'
    : voice.voiceState === 'transcribing'
    ? 'Transcribing...'
    : voice.voiceState === 'listening'
    ? 'Listening...'
    : voice.voiceState === 'speaking'
    ? 'Speaking'
    : 'Your turn';

  const activeAttribution = isExternalSpeaking
    ? `${externalParts.displayName} (External)`
    : lecturer?.name || 'Examiner';

  const handoffLabel =
    handoffType === 'return_chair'
      ? `${lecturer?.name || 'UI Chair'} resumes`
      : handoffType === 'closure'
      ? 'Panel closing remarks'
      : handoffType === 'redFlag'
      ? `External intervention · ${externalParts.displayName}`
      : `${externalParts.displayName} takes the floor`;

  const highlightTarget = (examinerMessage?.exhibitHighlight || '').trim().toLowerCase();
  const desktopExhibitVisible = Boolean(exhibit && showDesktopExhibit);

  // Clean Archival Paper Clinical Exhibit Sheet resting on the matte desk
  const renderExhibitSheet = () => {
    if (!exhibit) return null;
    return (
      <div className="flex h-full flex-col bg-paper text-ink shadow-exhibit">
        {/* Clean 2-Line Masthead */}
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

        {/* Airy Tabular Clinical Findings */}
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
    <div className="flex min-h-[calc(100vh-4rem)] flex-col bg-chamber text-paper">
      {/* ZONE 1: SINGLE QUIET TOP HEADER */}
      <div className="sticky top-16 z-30 border-b border-paper/15 bg-chamber/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-8 lg:px-12">
          {/* Left: Speaker Floor Indicator + Difficulty + Slide Title */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              {isDualPanel ? (
                <>
                  <span
                    className={`font-display text-xl leading-none transition-colors sm:text-2xl ${
                      !isExternalSpeaking ? 'text-paper' : 'text-paper/40'
                    }`}
                  >
                    {lecturer?.name}
                  </span>
                  <span className="font-mono text-xs text-paper/30" aria-hidden="true">
                    ·
                  </span>
                  <span
                    className={`font-display text-xl leading-none transition-colors sm:text-2xl ${
                      isExternalHot
                        ? 'text-vermilion-bright'
                        : isExternalSpeaking
                        ? 'text-paper'
                        : 'text-paper/40'
                    }`}
                  >
                    + {externalParts.displayName}
                  </span>
                </>
              ) : (
                <>
                  <span className="truncate font-display text-xl leading-none text-paper sm:text-2xl">
                    {panelMode === 'external' && externalExaminer
                      ? externalParts.displayName
                      : lecturer?.name}
                  </span>
                  {panelMode === 'external' && externalExaminer && (
                    <span className="font-mono text-[10px] tracking-[0.1em] text-paper/55 uppercase">
                      External
                    </span>
                  )}
                </>
              )}

              <span
                className={`shrink-0 font-mono text-[10px] font-medium tracking-[0.14em] uppercase ${
                  isImpossible
                    ? 'text-vermilion-bright'
                    : difficulty === 'hard'
                    ? 'text-paper/75'
                    : 'text-paper/50'
                }`}
              >
                {difficulty}
              </span>
            </div>

            <div className="mt-1 truncate font-mono text-[11px] text-paper/45">
              {slide?.title}
            </div>
          </div>

          {/* Right: Quiet ECG (lg+) + Clock & Turn + Exhibit Toggle + End & Grade */}
          <div className="flex items-center gap-4 sm:gap-5">
            <div className="hidden lg:block">
              <LiveECGMonitor
                bpm={liveBpm}
                mode={difficulty}
                stressIndex={stress}
                audioEnabled={prefs.ecgAudioEnabled && prefs.soundEnabled}
                width={92}
                height={22}
                theme="dark"
              />
            </div>

            <div className="flex items-center gap-2.5 font-mono text-[11px] tabular-nums text-paper/65">
              <span>{formatClock(elapsedSeconds)}</span>
              <span className="text-paper/25" aria-hidden="true">
                ·
              </span>
              <span>
                Turn{' '}
                <strong className="font-medium text-paper">
                  {Math.min(telemetry.turnCount + 1, telemetry.maxTurns)}/{telemetry.maxTurns}
                </strong>
              </span>
            </div>

            {exhibit && (
              <>
                <button
                  type="button"
                  onClick={() => setShowDesktopExhibit((v) => !v)}
                  className="hidden items-center gap-1.5 text-xs text-paper/65 transition-colors hover:text-paper lg:inline-flex"
                >
                  {showDesktopExhibit ? (
                    <PanelRightClose className="h-3.5 w-3.5" />
                  ) : (
                    <PanelRightOpen className="h-3.5 w-3.5" />
                  )}
                  <span>{showDesktopExhibit ? 'Hide Exhibit' : 'Show Exhibit'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowMobileExhibit(true)}
                  className="inline-flex items-center gap-1.5 border border-paper/25 px-2.5 py-1.5 font-mono text-[10px] tracking-[0.08em] text-paper uppercase lg:hidden"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>Exhibit</span>
                </button>
              </>
            )}

            <button
              type="button"
              disabled={concluding}
              onClick={handleConclude}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 font-mono text-[10px] font-medium tracking-[0.12em] uppercase transition-colors ${
                examinerMessage?.shouldConclude
                  ? 'bg-paper text-ink hover:bg-paper-alt'
                  : 'border border-paper/25 text-paper/85 hover:border-vermilion-bright hover:text-vermilion-bright'
              }`}
            >
              <Flag className="h-3 w-3" />
              <span>{concluding ? 'Grading...' : 'End & Grade'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* MAIN EXAMINATION STAGE (+ OPTIONAL ARCHIVAL PAPER DESK EXHIBIT) */}
      <div
        className={`mx-auto grid w-full max-w-[1360px] flex-1 grid-cols-1 gap-10 px-5 py-6 sm:px-8 lg:px-12 lg:py-8 ${
          desktopExhibitVisible ? 'lg:grid-cols-12' : ''
        }`}
      >
        {/* ZONE 2 & ZONE 3: OPEN BREATHING STAGE + CALM BOTTOM VOICE BAR */}
        <div
          className={`flex flex-col justify-between ${
            desktopExhibitVisible ? 'lg:col-span-8' : 'mx-auto w-full max-w-3xl'
          }`}
        >
          {/* ZONE 2: OPEN BREATHING STAGE */}
          <div className="my-auto py-6 sm:py-8">
            {/* Analog Clinical Oscillograph Ribbon */}
            <div className="max-w-2xl">
              <ArterialOscilloscope
                state={oscState}
                difficulty={difficulty}
                stressIndex={stress}
                getAudioData={voice.getAudioData}
                height={72}
                theme="dark"
              />
            </div>

            {/* Trigger-Only External Handoff & Clinical Safety Red-Flag Hairlines */}
            {(showHandoffCue || activeRedFlag) && (
              <div className="mt-6 space-y-2.5">
                {showHandoffCue && (
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-paper/15 pb-2 font-mono text-[10px] tracking-[0.1em]">
                    <span
                      className={`font-medium uppercase ${
                        handoffType === 'redFlag' || isExternalHot
                          ? 'text-vermilion-bright'
                          : 'text-paper/85'
                      }`}
                    >
                      {handoffLabel}
                    </span>
                    <span className="text-paper/55">{handoffNote}</span>
                  </div>
                )}

                {activeRedFlag && (
                  <div className="border-l-2 border-vermilion-bright bg-chamber-alt px-4 py-2.5 font-mono text-[11px] leading-relaxed text-paper/90">
                    <span className="font-semibold tracking-[0.08em] text-vermilion-bright uppercase">
                      Clinical Safety Alert · {activeRedFlagLabel}
                    </span>
                    <span className="text-paper/70">
                      {' '}
                      — Clarify the safe management before moving on
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Quiet 1-Line Move Cue */}
            <div className="mt-6 flex items-center justify-between gap-3 font-mono text-[10px] tracking-[0.12em] uppercase">
              <span
                className={
                  activeRedFlag || isImpossible
                    ? 'font-medium text-vermilion-bright'
                    : 'text-paper/60'
                }
              >
                {examinerMessage?.moveLabel || 'Opening Prompt'}
              </span>
              <span
                className={
                  voice.voiceState === 'listening'
                    ? 'font-medium text-sage-bright'
                    : 'text-paper/45'
                }
              >
                {stageCue}
              </span>
            </div>

            {/* Breathable Open-Air Newsreader Question (Zero enclosing box!) */}
            <motion.div
              key={`examiner-turn-${examinerTurnSeq}`}
              initial={prefersReduced ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, ease: EASE }}
              className={`mt-4 border-l-2 pl-6 ${
                activeRedFlag || isExternalHot || isImpossible
                  ? 'border-vermilion-bright'
                  : isExternalSpeaking
                  ? 'border-paper/65'
                  : 'border-paper/30'
              }`}
            >
              <p className="max-w-3xl font-editorial text-2xl font-normal leading-[1.4] text-paper sm:text-[1.85rem]">
                &ldquo;{visibleSubtitle}&rdquo;
              </p>

              <div className="mt-4 flex items-center gap-4 font-mono text-[11px] text-paper/50">
                <span className={isExternalHot ? 'text-vermilion-bright' : ''}>
                  — {activeAttribution}
                </span>
                <button
                  type="button"
                  onClick={handleRepeat}
                  aria-label="Replay examiner prompt"
                  title="Replay examiner prompt"
                  className="inline-flex items-center gap-1.5 text-paper/70 transition-colors hover:text-paper"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>Replay</span>
                </button>
              </div>

              {examinerMessage?.shouldConclude && (
                <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-l-2 border-sage-bright bg-chamber-alt px-4 py-3">
                  <span className="text-sm text-paper/90">
                    Station complete. Open your correction sheet to review missed concepts.
                  </span>
                  <button
                    type="button"
                    disabled={concluding}
                    onClick={handleConclude}
                    className="inline-flex items-center gap-1.5 bg-paper px-4 py-2 font-mono text-[11px] font-medium tracking-[0.08em] text-ink uppercase hover:bg-paper-alt"
                  >
                    <span>Open Correction Sheet</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </motion.div>

            {/* Live Candidate Speech Capture Strip */}
            <AnimatePresence>
              {!showTypeDrawer &&
                (voice.voiceState === 'listening' ||
                  voice.voiceState === 'transcribing' ||
                  voice.interimTranscript) && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="mt-6 border-l-2 border-sage-bright bg-chamber-alt px-5 py-3.5"
                  >
                    <div className="flex items-center justify-between font-mono text-[10px] tracking-[0.14em] text-sage-bright uppercase">
                      <span>
                        {voice.voiceState === 'transcribing'
                          ? 'Transcribing medical audio...'
                          : voice.usingGeminiStt
                          ? `Recording (${voice.recordingSeconds}s) — tap Stop to submit`
                          : 'Listening'}
                      </span>
                      {voice.voiceState === 'listening' && (
                        <button
                          type="button"
                          onClick={() => voice.stopListening({ commit: true })}
                          className="border-b border-sage-bright pb-0.5 text-paper hover:text-sage-bright"
                        >
                          Send now
                        </button>
                      )}
                    </div>
                    <p className="mt-1.5 text-sm leading-relaxed text-paper/90">
                      {voice.interimTranscript ||
                        (voice.usingGeminiStt
                          ? 'Speak clearly — press Stop when finished.'
                          : 'Speak your answer naturally...')}
                    </p>
                  </motion.div>
                )}
            </AnimatePresence>

            {/* Mic / Network Error Strip with Retry Recovery & Switch to Type */}
            {(voice.micError || apiError) && (
              <div
                role="alert"
                className="mt-5 flex flex-wrap items-center justify-between gap-4 border-l-2 border-vermilion-bright bg-chamber-alt px-4 py-3 text-xs text-paper/90"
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
                      className="bg-paper px-3 py-1.5 font-mono text-[10px] font-medium tracking-[0.08em] text-ink uppercase transition-colors hover:bg-paper-alt disabled:opacity-45"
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
                    className="border-b border-paper/40 font-mono text-[10px] tracking-[0.08em] text-paper uppercase hover:border-paper"
                  >
                    Switch to Type
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* ZONE 3: CALM BOTTOM VOICE BAR (1 Primary + 3 Quiet Controls) */}
          <div className="border-t border-paper/15 pt-4">
            {/* Inline Type Input */}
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
                    placeholder="Type your response..."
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
              {/* Control 1: Primary Speak / Stop Pill (+ contextual Interrupt while speaking) */}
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

              {/* Controls 2, 3, 4: I Don't Know, Type, More ▾ */}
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

                {/* Progressive Disclosure More Menu */}
                <div ref={moreMenuRef} className="relative">
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={showMoreMenu}
                    onClick={() => setShowMoreMenu((v) => !v)}
                    className={`inline-flex items-center gap-1 transition-colors ${
                      showMoreMenu ? 'text-paper' : 'hover:text-paper'
                    }`}
                  >
                    <span>More</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform ${
                        showMoreMenu ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {showMoreMenu && (
                    <div
                      role="menu"
                      className="absolute right-0 bottom-full z-40 mb-3 w-52 border border-paper/20 bg-chamber-elevated py-1.5 text-xs text-paper shadow-exhibit"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        disabled={isDeliberating}
                        onClick={handleRepeat}
                        className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-paper/85 transition-colors hover:bg-chamber-alt hover:text-paper disabled:opacity-40"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Repeat Question</span>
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
                        <span>Exit Station</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-3 font-mono text-[10px] tracking-[0.08em] text-paper/35">
              Space to speak or stop · Esc to close drawers
            </div>
          </div>
        </div>

        {/* RIGHT SIDE: ARCHIVAL PAPER DESK EXHIBIT (Desktop Collapsible) */}
        {desktopExhibitVisible && (
          <aside className="hidden lg:col-span-4 lg:block">
            <div className="sticky top-28 max-h-[calc(100vh-9rem)] overflow-hidden">
              {renderExhibitSheet()}
            </div>
          </aside>
        )}
      </div>

      {/* MOBILE DESK EXHIBIT SLIDE-OVER DRAWER (z-[70]) */}
      <AnimatePresence>
        {showMobileExhibit && exhibit && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] flex justify-end bg-black/70 lg:hidden"
            onClick={() => setShowMobileExhibit(false)}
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
                  Desk Exhibit
                </span>
                <button
                  type="button"
                  onClick={() => setShowMobileExhibit(false)}
                  aria-label="Close desk exhibit"
                  className="inline-flex items-center gap-1 text-xs text-paper/80 hover:text-paper"
                >
                  <X className="h-4 w-4" />
                  <span>Close</span>
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">
                {renderExhibitSheet()}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* STENOGRAPHER TRANSCRIPT SLIDE-OVER DRAWER (z-[70]) */}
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
              <div className="flex items-center justify-between border-b border-paper/15 px-6 py-5">
                <div>
                  <div className="font-mono text-[10px] tracking-[0.14em] text-paper/45 uppercase">
                    Oral Record
                  </div>
                  <div className="mt-0.5 font-display text-2xl text-paper">
                    Transcript
                  </div>
                </div>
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
                    <div key={entry.id} className="py-5">
                      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2 font-mono text-[10px] tracking-[0.1em] uppercase">
                        <span
                          className={
                            !isEx
                              ? 'text-sage-bright'
                              : isExt
                              ? 'text-vermilion-bright'
                              : 'text-paper/90'
                          }
                        >
                          {isEx ? entry.speakerName || lecturer?.name : 'Candidate'}
                        </span>
                        {entry.moveLabel && (
                          <span className="text-paper/40">{entry.moveLabel}</span>
                        )}
                      </div>

                      {rfLabel && (
                        <div className="mb-2 border-l-2 border-vermilion-bright pl-2.5 font-mono text-[10px] tracking-[0.08em] text-vermilion-bright uppercase">
                          Red Flag · {rfLabel}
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
