import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Mic,
  MicOff,
  Square,
  RotateCcw,
  HelpCircle,
  Keyboard,
  ScrollText,
  FlaskConical,
  Flag,
  Send,
  Volume2,
  X,
  AlertCircle,
  Sparkles,
  Zap,
  ChevronRight,
} from 'lucide-react';
import {
  AnatomicalPlate,
  ArterialOscilloscope,
  LiveECGMonitor,
} from './AnatomicalPlates.jsx';
import { respondViva } from '../utils/api.js';
import { playExamBell } from '../utils/soundscape.js';

const LADDER_NODES = [
  { id: 'opening', label: 'Opening' },
  { id: 'clarifying', label: 'Clarifying' },
  { id: 'probing', label: 'Probing' },
  { id: 'connecting', label: 'Connecting' },
  { id: 'counter', label: 'Counter' },
  { id: 'hypothetical', label: 'Hypothetical' },
  { id: 'summarize', label: 'Synthesis' },
];

const EXHIBIT_HEADERS = {
  lab_panel: 'CLINICAL BIOCHEMISTRY PANEL',
  blood_film: 'PERIPHERAL BLOOD FILM',
  specimen: 'PATHOLOGY MUSEUM SPECIMEN POT',
  microbiology: 'MICROBIOLOGY & IMMUNOLOGY BENCH',
  drug_chart: 'PHARMACOLOGY & PRESCRIPTION CHART',
};

function normalizeMoveKey(move) {
  const m = (move || 'opening').toLowerCase();
  if (m === 'simplify' || m === 'redirect') return 'clarifying';
  if (m === 'synthesis' || m === 'conclude') return 'summarize';
  if (LADDER_NODES.some((n) => n.id === m)) return m;
  return 'probing';
}

function formatClock(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function flagStyle(flag) {
  const f = (flag || 'NORMAL').toUpperCase();
  if (f === 'CRITICAL') {
    return 'border-arterial-500/60 bg-arterial-900/45 text-arterial-400';
  }
  if (f === 'HIGH' || f === 'LOW') {
    return 'border-brass-400/50 bg-brass-500/15 text-brass-300';
  }
  if (f === 'KEY') {
    return 'border-formalin-400/50 bg-formalin-500/15 text-formalin-400';
  }
  return 'border-obsidian-600 bg-obsidian-900/70 text-vellum-400';
}

export default function VivaChamber({
  initialSession,
  voice,
  prefs,
  onUpdatePrefs,
  onConcludeViva,
  onExitToBoard,
  concluding,
}) {
  const [sessionState, setSessionState] = useState(initialSession.sessionState);
  const [examinerMessage, setExaminerMessage] = useState(initialSession.examinerMessage);
  const [telemetry, setTelemetry] = useState(() => ({
    stressIndex:
      initialSession.difficulty === 'impossible'
        ? 58
        : initialSession.difficulty === 'hard'
        ? 34
        : 18,
    ladderLevel: 0,
    turnCount: 0,
    maxTurns:
      initialSession.difficulty === 'impossible'
        ? 9
        : initialSession.difficulty === 'hard'
        ? 8
        : 6,
    factCoveragePct: 0,
  }));
  const [engineMode, setEngineMode] = useState(initialSession.engineMode || 'gemini');

  const [transcriptLog, setTranscriptLog] = useState(() => [
    {
      id: 'turn-0',
      role: 'examiner',
      text: initialSession.examinerMessage?.text || '',
      move: initialSession.examinerMessage?.move || 'opening',
      moveLabel: initialSession.examinerMessage?.moveLabel || 'Opening Vignette',
      expression: initialSession.examinerMessage?.expression || 'Composed',
      timestamp: Date.now(),
    },
  ]);

  const [isDeliberating, setIsDeliberating] = useState(false);
  const [apiError, setApiError] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [showTypeDrawer, setShowTypeDrawer] = useState(false);
  const [typedAnswer, setTypedAnswer] = useState('');
  const [showTranscriptDrawer, setShowTranscriptDrawer] = useState(false);
  const [showMobileExhibit, setShowMobileExhibit] = useState(false);
  const [revealedWordCount, setRevealedWordCount] = useState(999);

  const lecturer = initialSession.lecturer;
  const slide = initialSession.slide;
  const exhibit = initialSession.exhibit || slide?.exhibit || null;
  const difficulty = initialSession.difficulty || 'normal';
  const isImpossible = difficulty === 'impossible';

  // Refs to avoid stale closures in auto-listen / spacebar handlers
  const sessionStateRef = useRef(sessionState);
  const isDeliberatingRef = useRef(isDeliberating);
  const handsFreeRef = useRef(prefs.handsFree);
  const autoListenTimeoutRef = useRef(null);
  const submitAnswerRef = useRef(null);
  const mountedRef = useRef(true);

  sessionStateRef.current = sessionState;
  isDeliberatingRef.current = isDeliberating;
  handsFreeRef.current = prefs.handsFree;

  const medicalContext = `${lecturer?.departmentLabel || ''} - ${slide?.title || ''}: ${(
    slide?.keyFormulasOrCutoffs || []
  ).join(', ')}`;

  // Live Viva Clock
  useEffect(() => {
    const id = setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, []);

  // Subtitle progressive word reveal whenever examiner speaks a new line
  useEffect(() => {
    const words = (examinerMessage?.text || '').split(/\s+/).filter(Boolean);
    if (words.length <= 4) {
      setRevealedWordCount(words.length);
      return undefined;
    }
    setRevealedWordCount(4);
    const interval = setInterval(() => {
      setRevealedWordCount((prev) => {
        if (prev >= words.length) {
          clearInterval(interval);
          return words.length;
        }
        return prev + 2;
      });
    }, 65);
    return () => clearInterval(interval);
  }, [examinerMessage?.text]);

  const scheduleAutoListen = useCallback(() => {
    if (autoListenTimeoutRef.current) clearTimeout(autoListenTimeoutRef.current);
    if (!handsFreeRef.current || !mountedRef.current || isDeliberatingRef.current) return;
    autoListenTimeoutRef.current = setTimeout(() => {
      if (!mountedRef.current || isDeliberatingRef.current || !handsFreeRef.current) return;
      voice.startListening({
        onCommit: (text, sec) => submitAnswerRef.current?.(text, sec),
        medicalContext,
        autoCommitOnSilence: true,
      });
    }, 550);
  }, [voice, medicalContext]);

  // Speak opening vignette on mount
  useEffect(() => {
    mountedRef.current = true;
    const openingText = initialSession.examinerMessage?.text;
    if (openingText) {
      voice.speak({
        text: openingText,
        lecturer,
        difficulty,
        onEnd: () => {
          if (!initialSession.examinerMessage?.shouldConclude) {
            scheduleAutoListen();
          }
        },
      });
    }
    return () => {
      mountedRef.current = false;
      if (autoListenTimeoutRef.current) clearTimeout(autoListenTimeoutRef.current);
      voice.stopAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitAnswer = useCallback(
    async (rawText, responseTimeSec = 5, requestedAction = undefined) => {
      const clean = (rawText || '').trim();
      if (!clean && !requestedAction) return;
      if (isDeliberatingRef.current) return;

      if (autoListenTimeoutRef.current) clearTimeout(autoListenTimeoutRef.current);
      voice.stopAll();
      setApiError('');
      setIsDeliberating(true);
      setTypedAnswer('');

      const studentDisplay =
        clean ||
        (requestedAction === 'dont_know'
          ? "I'm not sure — could you break that down?"
          : requestedAction === 'repeat'
          ? 'Could you repeat the question, please?'
          : '');

      setTranscriptLog((prev) => [
        ...prev,
        {
          id: `stu-${Date.now()}`,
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
        if (res.examinerMessage) setExaminerMessage(res.examinerMessage);
        if (res.telemetry) {
          setTelemetry((prev) => ({ ...prev, ...res.telemetry }));
        }
        if (res.engineMode) setEngineMode(res.engineMode);

        setTranscriptLog((prev) => [
          ...prev,
          {
            id: `ex-${Date.now()}`,
            role: 'examiner',
            text: res.examinerMessage?.text || '',
            move: res.examinerMessage?.move || 'probing',
            moveLabel: res.examinerMessage?.moveLabel || 'Socratic Follow-up',
            expression: res.examinerMessage?.expression || 'Probing',
            assessment: res.examinerMessage?.assessment,
            timestamp: Date.now(),
          },
        ]);

        setIsDeliberating(false);

        if (res.examinerMessage?.text) {
          voice.speak({
            text: res.examinerMessage.text,
            lecturer,
            difficulty,
            onEnd: () => {
              if (!res.examinerMessage?.shouldConclude) {
                scheduleAutoListen();
              }
            },
          });
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setIsDeliberating(false);
        setApiError(
          err?.message || 'The examiner momentarily lost connection. Try submitting again.'
        );
      }
    },
    [voice, lecturer, difficulty, scheduleAutoListen]
  );

  submitAnswerRef.current = submitAnswer;

  const handleToggleMic = useCallback(() => {
    if (isDeliberating || concluding) return;

    if (voice.voiceState === 'listening') {
      voice.stopListening({ commit: true });
      return;
    }

    if (voice.voiceState === 'speaking') {
      // Barge-in: cut examiner immediately & open mic
      voice.stopSpeaking();
    }

    voice.startListening({
      onCommit: (text, sec) => submitAnswerRef.current?.(text, sec),
      medicalContext,
      autoCommitOnSilence: prefs.handsFree,
    });
  }, [isDeliberating, concluding, voice, medicalContext, prefs.handsFree]);

  // Desktop Spacebar shortcut + Escape closes drawers
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setShowTranscriptDrawer(false);
        setShowMobileExhibit(false);
        return;
      }
      if (e.code !== 'Space' || e.repeat) return;
      const tag = document.activeElement?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button') {
        return;
      }
      e.preventDefault();
      handleToggleMic();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleToggleMic]);

  const handleConclude = () => {
    if (concluding) return;
    if (autoListenTimeoutRef.current) clearTimeout(autoListenTimeoutRef.current);
    voice.stopAll();
    playExamBell(difficulty, prefs.soundEnabled);
    onConcludeViva({
      sessionState: sessionStateRef.current,
      elapsedSeconds,
      lecturer,
      slide,
      difficulty,
    });
  };

  const handleRepeat = () => {
    if (isDeliberating) return;
    if (autoListenTimeoutRef.current) clearTimeout(autoListenTimeoutRef.current);
    voice.replayLast(() => {
      if (!examinerMessage?.shouldConclude) scheduleAutoListen();
    });
  };

  const handleDontKnow = () => {
    if (isDeliberating) return;
    submitAnswer("I'm not sure — I need to reason this through from first principles.", 4, 'dont_know');
  };

  const handleTypedSubmit = (e) => {
    e.preventDefault();
    if (!typedAnswer.trim()) return;
    submitAnswer(typedAnswer, 6);
  };

  // Compute live cardiac telemetry BPM from difficulty & stressIndex
  const stress = telemetry.stressIndex ?? 20;
  const liveBpm =
    difficulty === 'impossible'
      ? Math.round(104 + stress * 0.42)
      : difficulty === 'hard'
      ? Math.round(82 + stress * 0.34)
      : Math.round(68 + stress * 0.24);

  const activeMoveKey = normalizeMoveKey(examinerMessage?.move);
  const words = (examinerMessage?.text || '').split(/\s+/).filter(Boolean);
  const visibleSubtitle = words.slice(0, revealedWordCount).join(' ');

  const oscState = isDeliberating
    ? 'deliberating'
    : voice.voiceState === 'transcribing'
    ? 'transcribing'
    : voice.voiceState;

  const statusHeadline =
    isDeliberating
      ? 'EXAMINER DELIBERATING'
      : voice.voiceState === 'transcribing'
      ? 'TRANSCRIBING MEDICAL AUDIO'
      : voice.voiceState === 'speaking'
      ? 'EXAMINER SPEAKING'
      : voice.voiceState === 'listening'
      ? 'LISTENING — SPEAK YOUR DEFENCE'
      : 'YOUR TURN — TAP MIC OR PRESS SPACE';

  const highlightTarget = (examinerMessage?.exhibitHighlight || '').trim().toLowerCase();

  const renderExhibitCard = () => {
    if (!exhibit) return null;
    return (
      <div
        className={`flex h-full flex-col border ${
          isImpossible
            ? 'border-arterial-500/35 bg-obsidian-950/90'
            : 'border-brass-500/22 bg-obsidian-950/85'
        }`}
      >
        <div className="flex items-center justify-between border-b border-brass-500/20 px-4 py-3">
          <div>
            <div className="font-mono text-[9px] tracking-[0.22em] text-brass-400 uppercase">
              {EXHIBIT_HEADERS[exhibit.type] || 'EXAMINATION DESK EXHIBIT'}
            </div>
            <h3 className="mt-0.5 font-serif text-xl font-medium text-vellum-100">
              {exhibit.title}
            </h3>
          </div>
          <FlaskConical className="h-4 w-4 shrink-0 text-brass-400/75" />
        </div>

        {exhibit.caption && (
          <p className="border-b border-brass-500/15 bg-obsidian-900/60 px-4 py-2.5 text-xs italic leading-relaxed text-vellum-300/85">
            {exhibit.caption}
          </p>
        )}

        <div className="relative flex-1 divide-y divide-brass-500/12 overflow-y-auto px-4 py-2">
          {(exhibit.items || []).map((item, idx) => {
            const isSpotlighted =
              Boolean(highlightTarget) &&
              (`${item.label} ${item.value}`.toLowerCase().includes(highlightTarget) ||
                highlightTarget.includes((item.label || '').toLowerCase()));
            return (
              <div
                key={`${item.label}-${idx}`}
                className={`py-3 transition-all duration-300 ${
                  isSpotlighted
                    ? isImpossible
                      ? '-mx-2 border-l-2 border-arterial-400 bg-arterial-900/30 px-3'
                      : '-mx-2 border-l-2 border-brass-300 bg-brass-500/12 px-3'
                    : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-mono text-[10px] tracking-[0.14em] text-vellum-400 uppercase">
                    {item.label}
                  </span>
                  {item.flag && (
                    <span
                      className={`shrink-0 border px-1.5 py-0.5 font-mono text-[9px] tracking-[0.16em] uppercase ${flagStyle(
                        item.flag
                      )} ${
                        item.flag.toUpperCase() === 'CRITICAL' ? 'animate-pulse' : ''
                      }`}
                    >
                      {item.flag}
                    </span>
                  )}
                </div>
                <div className="mt-1 font-mono text-xs font-medium text-vellum-100">
                  {item.value}
                </div>
                {isSpotlighted && (
                  <div className="mt-1 font-mono text-[9px] tracking-[0.18em] text-brass-300 uppercase">
                    ● EXAMINER SPOTLIGHT
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Desk Footer with Slide Citation + Watermark */}
        <div className="relative overflow-hidden border-t border-brass-500/20 bg-obsidian-900/75 px-4 py-3">
          <div className="font-mono text-[9px] tracking-[0.18em] text-vellum-500 uppercase">
            GROUNDED SLIDE DECK
          </div>
          <div className="mt-0.5 truncate font-mono text-[10px] text-vellum-300">
            {slide?.sourceFile || slide?.title}
          </div>
          <div className="pointer-events-none absolute -right-4 -bottom-6 h-20 w-20 text-brass-400/15">
            <AnatomicalPlate
              motif={lecturer?.anatomyMotif || 'heart'}
              animated={false}
              compact
              showCaption={false}
            />
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      className={`relative flex min-h-[calc(100vh-3.5rem)] flex-col transition-all duration-700 ${
        isImpossible
          ? 'theatre-impossible'
          : difficulty === 'hard'
          ? 'theatre-hard'
          : 'theatre-normal'
      }`}
    >
      {/* Impossible Mode Subtle Arterial Edge Stress Vignette */}
      {isImpossible && (
        <div
          className="pointer-events-none fixed inset-0 z-10 transition-opacity duration-700"
          style={{
            boxShadow: `inset 0 0 ${75 + stress * 0.9}px rgba(181, 23, 42, ${(
              0.22 +
              (stress / 100) * 0.25
            ).toFixed(2)})`,
          }}
        />
      )}

      {/* TOP TELEMETRY STRIP */}
      <div
        className={`relative z-20 border-b backdrop-blur-md ${
          isImpossible
            ? 'border-arterial-500/30 bg-obsidian-950/85'
            : 'border-brass-500/20 bg-obsidian-950/80'
        }`}
      >
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6 lg:px-8">
          {/* Examiner Brass Nameplate */}
          <div className="flex min-w-0 items-center gap-3">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center border font-serif text-sm font-semibold ${
                isImpossible
                  ? 'border-arterial-400/60 bg-arterial-900/40 text-arterial-400'
                  : 'border-brass-400/50 bg-obsidian-900 text-brass-300'
              }`}
            >
              {lecturer?.monogram || 'UI'}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate font-serif text-lg font-medium text-vellum-50">
                  {lecturer?.name}
                </span>
                <span
                  className={`shrink-0 border px-1.5 py-0.5 font-mono text-[9px] tracking-[0.18em] uppercase ${
                    isImpossible
                      ? 'border-arterial-400/75 bg-arterial-600/25 text-arterial-400'
                      : difficulty === 'hard'
                      ? 'border-brass-300/60 bg-brass-500/15 text-brass-300'
                      : 'border-formalin-400/50 bg-formalin-500/10 text-formalin-400'
                  }`}
                >
                  {isImpossible ? 'IMPOSSIBLE' : difficulty}
                </span>
              </div>
              <div className="truncate font-mono text-[10px] text-vellum-400">
                {lecturer?.departmentCode} · {slide?.title}
              </div>
            </div>
          </div>

          {/* Center-Right: Live ECG Monitor + Viva Clock + Turn Telemetry */}
          <div className="flex flex-wrap items-center gap-3 sm:gap-5">
            <div className="hidden md:block">
              <LiveECGMonitor
                bpm={liveBpm}
                mode={difficulty}
                stressIndex={stress}
                audioEnabled={prefs.ecgAudioEnabled && prefs.soundEnabled}
                width={128}
                height={30}
              />
            </div>

            <div className="flex items-center gap-3 border-l border-brass-500/20 pl-3 font-mono text-[10px]">
              <div>
                <div className="text-vellum-500">CLOCK</div>
                <div className="tabular-nums text-vellum-100">
                  {formatClock(elapsedSeconds)}
                </div>
              </div>
              <div>
                <div className="text-vellum-500">TURN</div>
                <div className="tabular-nums text-brass-300">
                  {Math.min(telemetry.turnCount + 1, telemetry.maxTurns)}/{telemetry.maxTurns}
                </div>
              </div>
              <div className="hidden sm:block">
                <div className="text-vellum-500">COVERAGE</div>
                <div className="tabular-nums text-formalin-400">
                  {Math.round(telemetry.factCoveragePct || 0)}%
                </div>
              </div>
            </div>

            {/* Mobile Exhibit Button */}
            {exhibit && (
              <button
                type="button"
                onClick={() => setShowMobileExhibit(true)}
                className="inline-flex items-center gap-1.5 border border-brass-500/30 bg-obsidian-900 px-2.5 py-1.5 font-mono text-[10px] tracking-[0.14em] text-brass-300 uppercase lg:hidden"
              >
                <FlaskConical className="h-3.5 w-3.5" />
                Exhibit
              </button>
            )}

            {/* Conclude & Grade CTA */}
            <button
              type="button"
              disabled={concluding}
              onClick={handleConclude}
              className={`inline-flex items-center gap-1.5 border px-3 py-1.5 font-mono text-[10px] tracking-[0.18em] uppercase transition ${
                examinerMessage?.shouldConclude
                  ? 'border-brass-300 bg-brass-500 text-obsidian-950 font-semibold shadow-brass'
                  : 'border-brass-500/35 bg-obsidian-900/90 text-vellum-200 hover:border-arterial-400 hover:text-arterial-400'
              }`}
            >
              <Flag className="h-3 w-3" />
              {concluding ? 'Grading...' : 'Conclude & Grade'}
            </button>
          </div>
        </div>
      </div>

      {/* MAIN CHAMBER STAGE */}
      <div className="relative z-20 mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 gap-6 px-4 py-5 sm:px-6 lg:grid-cols-12 lg:px-8">
        {/* LEFT / CENTER THEATER (8 cols on desktop) */}
        <div className="flex flex-col justify-between lg:col-span-8">
          {/* LIVE SOCRATIC LADDER TRACK */}
          <div className="border border-brass-500/20 bg-obsidian-900/65 px-4 py-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[9px] tracking-[0.2em] uppercase">
              <span className="text-vellum-500">SOCRATIC INTERROGATION LADDER</span>
              <div className="flex items-center gap-2">
                <span className={isImpossible ? 'text-arterial-400' : 'text-brass-300'}>
                  {examinerMessage?.moveLabel || 'Active Interrogation'}
                </span>
                <span className="text-brass-600/50">·</span>
                <span className="text-vellum-400">
                  Demeanor: {examinerMessage?.expression || 'Composed'}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-7 gap-1">
              {LADDER_NODES.map((node, idx) => {
                const isCurrent = node.id === activeMoveKey;
                const activeIdx = LADDER_NODES.findIndex((n) => n.id === activeMoveKey);
                const isPast = idx < activeIdx;
                return (
                  <div key={node.id} className="flex flex-col items-center">
                    <div
                      className={`h-1 w-full transition-all duration-500 ${
                        isCurrent
                          ? isImpossible
                            ? 'bg-arterial-400 shadow-[0_0_10px_#F04458]'
                            : 'bg-brass-300 shadow-[0_0_10px_#E2C687]'
                          : isPast
                          ? 'bg-brass-500/45'
                          : 'bg-obsidian-700'
                      }`}
                    />
                    <span
                      className={`mt-1.5 hidden truncate font-mono text-[9px] tracking-[0.1em] uppercase sm:block ${
                        isCurrent
                          ? isImpossible
                            ? 'text-arterial-400 font-semibold'
                            : 'text-brass-300 font-semibold'
                          : isPast
                          ? 'text-vellum-400'
                          : 'text-vellum-500/50'
                      }`}
                    >
                      {node.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* CENTERPIECE OSCILLOSCOPE + SPOKEN SUBTITLE PLATE */}
          <div className="my-2.5 flex flex-1 flex-col items-center justify-center">
            {/* Oscilloscope Container */}
            <div className="relative flex flex-col items-center">
              <ArterialOscilloscope
                state={oscState}
                difficulty={difficulty}
                stressIndex={stress}
                getAudioData={voice.getAudioData}
                size={196}
              />

              {/* Voice State Status Tag */}
              <div className="-mt-2 flex items-center gap-2 border border-brass-500/25 bg-obsidian-950/90 px-3.5 py-1 font-mono text-[10px] tracking-[0.22em] uppercase">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    voice.voiceState === 'listening'
                      ? 'animate-ping bg-formalin-400'
                      : isDeliberating || voice.voiceState === 'transcribing'
                      ? 'animate-pulse bg-brass-300'
                      : voice.voiceState === 'speaking'
                      ? isImpossible
                        ? 'animate-pulse bg-arterial-400'
                        : 'animate-pulse bg-brass-300'
                      : 'bg-vellum-500'
                  }`}
                />
                <span
                  className={
                    voice.voiceState === 'listening'
                      ? 'text-formalin-400'
                      : isImpossible
                      ? 'text-arterial-400'
                      : 'text-brass-300'
                  }
                >
                  {statusHeadline}
                </span>
              </div>
            </div>

            {/* Examiner Spoken Subtitle Plaque */}
            <motion.div
              key={examinerMessage?.text}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35 }}
              className={`corner-brackets mt-3.5 w-full max-w-3xl p-4 sm:p-5 ${
                isImpossible
                  ? 'plaque-surface-impossible corner-brackets-crimson'
                  : 'plaque-surface'
              }`}
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] tracking-[0.18em] text-vellum-400 uppercase">
                <span>
                  {lecturer?.name} ·{' '}
                  <span className={isImpossible ? 'text-arterial-400' : 'text-brass-300'}>
                    {examinerMessage?.expression || 'Composed'}
                  </span>
                </span>
                <div className="flex items-center gap-3">
                  <span className="text-[9px] text-vellum-500">
                    {voice.activeTtsEngine === 'gemini'
                      ? 'GEMINI NEURAL VOICE'
                      : 'BROWSER VOICE'}
                    {' · '}
                    {engineMode === 'gemini' ? 'SOCRATIC AI' : 'SLIDE ENGINE'}
                  </span>
                  <button
                    type="button"
                    onClick={handleRepeat}
                    title="Replay examiner speech"
                    className="inline-flex items-center gap-1 text-brass-300 hover:text-vellum-50"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Replay</span>
                  </button>
                </div>
              </div>

              <p className="font-serif text-2xl font-normal leading-snug text-vellum-50 sm:text-[1.75rem]">
                &ldquo;{visibleSubtitle}&rdquo;
              </p>

              {/* Should Conclude Examiner Banner */}
              {examinerMessage?.shouldConclude && (
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border border-brass-300/50 bg-brass-500/12 px-4 py-3">
                  <div className="flex items-center gap-2 text-xs text-brass-300">
                    <Sparkles className="h-4 w-4 shrink-0" />
                    <span>
                      The examiner has concluded this station. Reveal your Autopsy
                      Marking Sheet now.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={concluding}
                    onClick={handleConclude}
                    className="inline-flex items-center gap-1.5 border border-brass-300 bg-brass-500 px-4 py-2 font-mono text-[10px] font-semibold tracking-[0.18em] text-obsidian-950 uppercase hover:bg-brass-300"
                  >
                    Open Marking Sheet
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </motion.div>

            {/* LIVE CANDIDATE INTERIM UTTERANCE BAR */}
            <AnimatePresence>
              {(voice.voiceState === 'listening' ||
                voice.voiceState === 'transcribing' ||
                voice.interimTranscript) && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  className="mt-3 w-full max-w-3xl border border-formalin-400/40 bg-formalin-500/10 px-4 py-3"
                >
                  <div className="flex items-center justify-between font-mono text-[9px] tracking-[0.2em] text-formalin-400 uppercase">
                    <span>
                      {voice.voiceState === 'transcribing'
                        ? 'TRANSCRIBING MEDICAL TERMINOLOGY...'
                        : voice.usingGeminiStt
                        ? `RECORDING MEDICAL AUDIO (${voice.recordingSeconds}s) — TAP MIC TO SUBMIT`
                        : 'LIVE SPEECH CAPTURE'}
                    </span>
                    {voice.voiceState === 'listening' && (
                      <button
                        type="button"
                        onClick={() => voice.stopListening({ commit: true })}
                        className="border border-formalin-400/60 px-2 py-0.5 text-vellum-100 hover:bg-formalin-500/30"
                      >
                        SEND NOW
                      </button>
                    )}
                  </div>
                  <p className="mt-1.5 font-mono text-xs text-vellum-100">
                    {voice.interimTranscript ||
                      (voice.usingGeminiStt
                        ? 'Speak clearly — tap the mic ring again when finished to transcribe...'
                        : 'Listening... speak your defence naturally.')}
                  </p>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Mic / API Errors */}
            {(voice.micError || apiError) && (
              <div className="mt-3 flex w-full max-w-3xl items-start justify-between gap-3 border border-arterial-500/45 bg-arterial-900/25 px-4 py-2.5 text-xs text-arterial-400">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{voice.micError || apiError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    voice.clearMicError();
                    setApiError('');
                    setShowTypeDrawer(true);
                  }}
                  className="shrink-0 font-mono text-[10px] underline uppercase"
                >
                  Type Instead
                </button>
              </div>
            )}
          </div>

          {/* BOTTOM VOICE COMMAND DOCK */}
          <div
            className={`border p-4 backdrop-blur-md ${
              isImpossible
                ? 'border-arterial-500/30 bg-obsidian-950/90'
                : 'border-brass-500/22 bg-obsidian-950/90'
            }`}
          >
            {/* Optional Quiet-Library Type Input Bar */}
            <AnimatePresence>
              {showTypeDrawer && (
                <motion.form
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  onSubmit={handleTypedSubmit}
                  className="mb-3 flex gap-2 overflow-hidden border-b border-brass-500/18 pb-3"
                >
                  <input
                    type="text"
                    value={typedAnswer}
                    onChange={(e) => setTypedAnswer(e.target.value)}
                    disabled={isDeliberating}
                    placeholder="Type your oral defence (for quiet library study)..."
                    className="flex-1 border border-brass-500/25 bg-obsidian-900 px-3.5 py-2.5 text-xs text-vellum-100 placeholder-vellum-500 focus:border-brass-300 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isDeliberating || !typedAnswer.trim()}
                    className="inline-flex items-center gap-1.5 border border-brass-400/60 bg-brass-500/20 px-4 py-2.5 font-mono text-[10px] tracking-[0.18em] text-brass-300 uppercase hover:bg-brass-500 hover:text-obsidian-950 disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Defend
                  </button>
                </motion.form>
              )}
            </AnimatePresence>

            <div className="flex flex-wrap items-center justify-between gap-4">
              {/* Left Oral Utilities */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleRepeat}
                  disabled={isDeliberating}
                  className="inline-flex items-center gap-1.5 border border-brass-500/25 bg-obsidian-900 px-3 py-2 font-mono text-[10px] tracking-[0.15em] text-vellum-300 uppercase transition hover:border-brass-400/60 hover:text-vellum-50 disabled:opacity-40"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Repeat
                </button>

                <button
                  type="button"
                  onClick={handleDontKnow}
                  disabled={isDeliberating}
                  className="inline-flex items-center gap-1.5 border border-brass-500/25 bg-obsidian-900 px-3 py-2 font-mono text-[10px] tracking-[0.15em] text-vellum-300 uppercase transition hover:border-brass-400/60 hover:text-vellum-50 disabled:opacity-40"
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                  I Don&apos;t Know
                </button>

                <button
                  type="button"
                  onClick={() => setShowTypeDrawer((s) => !s)}
                  className={`inline-flex items-center gap-1.5 border px-3 py-2 font-mono text-[10px] tracking-[0.15em] uppercase transition ${
                    showTypeDrawer
                      ? 'border-brass-300 bg-brass-500/15 text-brass-300'
                      : 'border-brass-500/25 bg-obsidian-900 text-vellum-300 hover:border-brass-400/60'
                  }`}
                >
                  <Keyboard className="h-3.5 w-3.5" />
                  Type
                </button>
              </div>

              {/* Center Primary Tactile Voice Trigger Ring */}
              <div className="flex items-center gap-3">
                {voice.voiceState === 'speaking' && (
                  <button
                    type="button"
                    onClick={handleToggleMic}
                    className="inline-flex items-center gap-1.5 border border-arterial-400/60 bg-arterial-900/35 px-3 py-2 font-mono text-[10px] tracking-[0.15em] text-arterial-400 uppercase hover:bg-arterial-600 hover:text-vellum-50"
                  >
                    <Zap className="h-3.5 w-3.5" />
                    Interrupt
                  </button>
                )}

                <button
                  type="button"
                  disabled={isDeliberating || voice.voiceState === 'transcribing'}
                  onClick={handleToggleMic}
                  className={`group relative flex h-14 items-center gap-3 rounded-full border-2 px-6 font-mono text-xs font-semibold tracking-[0.2em] uppercase transition-all duration-300 disabled:opacity-50 ${
                    voice.voiceState === 'listening'
                      ? 'border-formalin-400 bg-formalin-500/25 text-vellum-50 shadow-[0_0_32px_rgba(130,168,150,0.45)]'
                      : isImpossible
                      ? 'border-arterial-400 bg-arterial-600/90 text-vellum-50 shadow-arterial hover:bg-arterial-500'
                      : 'border-brass-300 bg-brass-500/20 text-brass-300 shadow-brass hover:bg-brass-500 hover:text-obsidian-950'
                  }`}
                >
                  {voice.voiceState === 'listening' ? (
                    <>
                      <Square className="h-4 w-4 fill-current text-formalin-400" />
                      <span>Send Defence</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-4 w-4" />
                      <span>Speak Defence</span>
                    </>
                  )}
                </button>
              </div>

              {/* Right: Hands-Free Toggle & Stenographer Log */}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onUpdatePrefs({ handsFree: !prefs.handsFree })}
                  title="Automatically open microphone after examiner finishes speaking"
                  className={`inline-flex items-center gap-2 border px-3 py-2 font-mono text-[10px] tracking-[0.14em] uppercase transition ${
                    prefs.handsFree
                      ? 'border-formalin-400/60 bg-formalin-500/15 text-formalin-400'
                      : 'border-brass-500/20 bg-obsidian-900 text-vellum-400'
                  }`}
                >
                  {prefs.handsFree ? (
                    <Mic className="h-3 w-3" />
                  ) : (
                    <MicOff className="h-3 w-3" />
                  )}
                  Hands-Free: {prefs.handsFree ? 'ON' : 'OFF'}
                </button>

                <button
                  type="button"
                  onClick={() => setShowTranscriptDrawer(true)}
                  className="inline-flex items-center gap-1.5 border border-brass-500/25 bg-obsidian-900 px-3 py-2 font-mono text-[10px] tracking-[0.14em] text-vellum-300 uppercase hover:border-brass-400/60 hover:text-vellum-50"
                >
                  <ScrollText className="h-3.5 w-3.5" />
                  Log ({transcriptLog.length})
                </button>
              </div>
            </div>

            <div className="mt-2.5 flex items-center justify-between font-mono text-[9px] tracking-[0.16em] text-vellum-500 uppercase">
              <span>SHORTCUT: PRESS SPACEBAR TO SPEAK / SEND</span>
              <button
                type="button"
                onClick={() => {
                  voice.stopAll();
                  onExitToBoard();
                }}
                className="text-vellum-500 hover:text-arterial-400"
              >
                Abandon Station
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT EXAMINATION DESK EXHIBIT PANEL (4 cols, pinned on desktop) */}
        <aside className="hidden lg:col-span-4 lg:block">
          <div className="sticky top-20 max-h-[calc(100vh-8.5rem)] overflow-hidden">
            {renderExhibitCard()}
          </div>
        </aside>
      </div>

      {/* MOBILE EXHIBIT SLIDE-OVER DRAWER */}
      <AnimatePresence>
        {showMobileExhibit && exhibit && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex justify-end bg-obsidian-950/80 backdrop-blur-sm lg:hidden"
            onClick={() => setShowMobileExhibit(false)}
          >
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'tween', duration: 0.25 }}
              onClick={(e) => e.stopPropagation()}
              className="relative h-full w-full max-w-md bg-obsidian-950 p-4"
            >
              <button
                type="button"
                onClick={() => setShowMobileExhibit(false)}
                className="mb-3 inline-flex items-center gap-1.5 font-mono text-[10px] tracking-[0.18em] text-brass-300 uppercase"
              >
                <X className="h-4 w-4" /> Close Exhibit Desk
              </button>
              <div className="h-[calc(100%-2.5rem)]">{renderExhibitCard()}</div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* STENOGRAPHER LOG SLIDE-OVER DRAWER */}
      <AnimatePresence>
        {showTranscriptDrawer && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex justify-end bg-obsidian-950/80 backdrop-blur-sm"
            onClick={() => setShowTranscriptDrawer(false)}
          >
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'tween', duration: 0.25 }}
              onClick={(e) => e.stopPropagation()}
              className="flex h-full w-full max-w-lg flex-col border-l border-brass-500/25 bg-obsidian-950"
            >
              <div className="flex items-center justify-between border-b border-brass-500/20 px-5 py-4">
                <div>
                  <div className="font-mono text-[10px] tracking-[0.22em] text-brass-400 uppercase">
                    STENOGRAPHER LOG
                  </div>
                  <div className="font-serif text-xl text-vellum-100">
                    Examination Transcript
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTranscriptDrawer(false)}
                  className="border border-brass-500/25 p-1.5 text-vellum-300 hover:border-brass-300 hover:text-vellum-50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto p-5">
                {transcriptLog.map((entry) => (
                  <div
                    key={entry.id}
                    className={`border p-4 ${
                      entry.role === 'examiner'
                        ? 'border-brass-500/25 bg-obsidian-900/80'
                        : 'border-formalin-400/30 bg-formalin-500/10'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between font-mono text-[9px] tracking-[0.18em] uppercase">
                      <span
                        className={
                          entry.role === 'examiner'
                            ? 'text-brass-300'
                            : 'text-formalin-400'
                        }
                      >
                        {entry.role === 'examiner' ? lecturer?.name : 'Candidate'}
                      </span>
                      {entry.moveLabel && (
                        <span className="text-vellum-500">{entry.moveLabel}</span>
                      )}
                    </div>
                    <p
                      className={
                        entry.role === 'examiner'
                          ? 'font-serif text-lg leading-snug text-vellum-100'
                          : 'text-xs leading-relaxed text-vellum-200'
                      }
                    >
                      {entry.text}
                    </p>
                  </div>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
