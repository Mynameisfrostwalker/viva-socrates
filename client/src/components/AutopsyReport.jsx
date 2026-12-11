import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  RotateCcw,
  Flame,
  ArrowLeft,
  Download,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { playStampThud, playExamBell } from '../utils/soundscape.js';

const BASE_AXIS_DEFS = [
  { key: 'recallAccuracy', label: 'Recall' },
  { key: 'mechanisticDepth', label: 'Mechanisms' },
  { key: 'clinicalReasoning', label: 'Clinical Reasoning' },
  { key: 'poiseUnderPressure', label: 'Composure' },
  { key: 'synthesis', label: 'Synthesis' },
];

const V2_EXTRA_AXIS_DEFS = [
  { key: 'clinicalSafety', label: 'Patient Safety' },
  { key: 'classificationDiscipline', label: 'Structure' },
];

const REPORT_TABS = [
  { id: 'fix', label: 'What to Fix' },
  { id: 'replay', label: 'Q&A Replay' },
  { id: 'summary', label: 'Summary' },
];

const EASE = [0.19, 1, 0.22, 1];

function extractCompetencies(raw) {
  if (!raw) {
    return BASE_AXIS_DEFS.map((a) => ({ ...a, score: 50 }));
  }
  const defs = [
    ...BASE_AXIS_DEFS,
    ...V2_EXTRA_AXIS_DEFS.filter((a) => raw[a.key] !== undefined && raw[a.key] !== null),
  ];
  return defs.map((a) => {
    let val = raw[a.key];
    if (typeof val === 'object' && val !== null) {
      val = val.score ?? val.value ?? 50;
    }
    const num = Number.isFinite(Number(val)) ? Math.max(0, Math.min(100, Number(val))) : 50;
    return { ...a, score: Math.round(num) };
  });
}

function formatExternalCleanName(raw = '') {
  return raw.replace(/\s*\([^)]*External[^)]*\)\s*/i, '').trim();
}

function normalizeTextKey(str = '') {
  return String(str)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenJaccard(a, b) {
  const tokA = new Set(normalizeTextKey(a).split(' ').filter((w) => w.length > 2));
  const tokB = new Set(normalizeTextKey(b).split(' ').filter((w) => w.length > 2));
  if (tokA.size === 0 || tokB.size === 0) return 0;
  let inter = 0;
  tokA.forEach((w) => {
    if (tokB.has(w)) inter += 1;
  });
  return inter / (tokA.size + tokB.size - inter);
}

function dedupeByText(items, getText) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = normalizeTextKey(getText(item));
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function normalizeRedFlagAudit(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList.map((rf, idx) => {
    const turnNum =
      rf.turnNumber ??
      (Number.isFinite(Number(rf.turnIndex)) ? Number(rf.turnIndex) : null);
    const recovered =
      typeof rf.recovered === 'boolean'
        ? rf.recovered
        : `${rf.status || ''}`.toLowerCase() === 'recovered';
    return {
      id: rf.id || `rf-${idx}`,
      label: rf.label || rf.id || 'Safety Alert',
      severity: (rf.severity || 'critical').toLowerCase(),
      turnNum,
      recovered,
      correctionNote: rf.correctionNote || '',
      scoreCapApplied: rf.scoreCapApplied || '',
    };
  });
}

function normalizeFactMastery(report, factsNailed, factsMissed) {
  const audit = report?.factMasteryAudit;
  const getFactLabel = (item) =>
    typeof item === 'string' ? item : item?.fact || item?.gap || item?.text || '';

  if (!audit || typeof audit !== 'object') {
    const cleanDefended = dedupeByText(factsNailed, getFactLabel);
    const cleanMissed = dedupeByText(factsMissed, getFactLabel);
    return {
      defendedCount: cleanDefended.length,
      partialCount: 0,
      missedCount: cleanMissed.length,
      defendedItems: cleanDefended,
      partialItems: [],
      missedItems: cleanMissed,
    };
  }

  const defendedArr = Array.isArray(audit.defended) ? audit.defended : null;
  const partialArr = Array.isArray(audit.partial)
    ? audit.partial
    : Array.isArray(audit.mentioned)
    ? audit.mentioned
    : null;
  const missedArr = Array.isArray(audit.missed)
    ? audit.missed
    : Array.isArray(audit.untouched)
    ? audit.untouched
    : null;

  const defendedItems = dedupeByText(defendedArr || factsNailed, getFactLabel);
  const partialItems = dedupeByText(partialArr || [], getFactLabel);
  const missedItems = dedupeByText(missedArr || factsMissed, getFactLabel);

  return {
    defendedCount: audit.defendedCount ?? defendedItems.length,
    partialCount: audit.mentionedCount ?? audit.partialCount ?? partialItems.length,
    missedCount: audit.untouchedCount ?? audit.missedCount ?? missedItems.length,
    defendedItems,
    partialItems,
    missedItems,
  };
}

function prepareAnnotatedTurns(rawTurns) {
  if (!Array.isArray(rawTurns)) return [];
  const seenPivots = [];
  const seenNotes = [];

  return rawTurns.map((t, idx) => {
    const rawNote = String(
      t.coachingNote || t.note || t.critique || t.feedback || ''
    ).trim();
    const rawPivot = String(t.distinctionPivot || t.idealPivot || '').trim();

    let uniquePivot = rawPivot;
    if (uniquePivot) {
      const norm = normalizeTextKey(uniquePivot);
      const isDup = seenPivots.some(
        (prev) => prev.norm === norm || tokenJaccard(prev.raw, uniquePivot) >= 0.72
      );
      if (isDup) {
        uniquePivot = '';
      } else {
        seenPivots.push({ raw: uniquePivot, norm });
      }
    }

    let uniqueNote = rawNote;
    if (uniqueNote) {
      const norm = normalizeTextKey(uniqueNote);
      const isDup = seenNotes.some((prev) => prev === norm);
      if (isDup) {
        uniqueNote = '';
      } else {
        seenNotes.push(norm);
      }
    }

    return {
      ...t,
      turnNum: t.turnNumber ?? t.turn ?? idx + 1,
      displayNote: uniqueNote,
      displayPivot: uniquePivot,
    };
  });
}

function stampColor(band = '', score = 50) {
  const b = `${band}`.toLowerCase();
  if (b.includes('distinction') || score >= 70) return 'text-sage border-sage';
  if (b.includes('credit') || b.includes('upper') || score >= 60) return 'text-ink border-ink';
  if (b.includes('pass') || score >= 50) return 'text-ink-muted border-ink-muted';
  return 'text-vermilion border-vermilion';
}

export default function AutopsyReport({
  report,
  meta,
  studentName,
  soundEnabled,
  onReExamine,
  onEscalateImpossible,
  onReturnBoard,
}) {
  const [activeTab, setActiveTab] = useState('fix');

  useEffect(() => {
    const t = setTimeout(() => playStampThud(soundEnabled), 340);
    return () => clearTimeout(t);
  }, [soundEnabled]);

  const score = Math.round(Number(report?.overallScore ?? 0));
  const band = report?.band || 'Pass';
  const axes = useMemo(() => extractCompetencies(report?.competencies), [report?.competencies]);

  const factsNailed = Array.isArray(report?.factsNailed) ? report.factsNailed : [];
  const factsMissed = Array.isArray(report?.factsMissed) ? report.factsMissed : [];
  const traps = useMemo(
    () =>
      dedupeByText(
        Array.isArray(report?.trapsEncountered) ? report.trapsEncountered : [],
        (t) => (typeof t === 'string' ? t : t?.trap || t?.description || '')
      ),
    [report?.trapsEncountered]
  );
  const formulas = useMemo(
    () =>
      dedupeByText(
        Array.isArray(report?.keyFormulasToMemorize) ? report.keyFormulasToMemorize : [],
        (f) => String(f || '')
      ),
    [report?.keyFormulasToMemorize]
  );
  const turns = useMemo(
    () => prepareAnnotatedTurns(report?.annotatedTurns),
    [report?.annotatedTurns]
  );
  const followUps = useMemo(
    () =>
      dedupeByText(
        Array.isArray(report?.followUpQuestions) ? report.followUpQuestions : [],
        (q) => String(q || '')
      ),
    [report?.followUpQuestions]
  );

  const defaultOpenTurnIdx = useMemo(() => {
    if (!turns.length) return -1;
    const priorityIdx = turns.findIndex(
      (t) =>
        Boolean(t.redFlagId || t.redFlag) ||
        ['wrong_direction', 'dont_know', 'begs_for_answer', 'partial'].includes(t.assessment)
    );
    return priorityIdx >= 0 ? priorityIdx : 0;
  }, [turns]);

  const [expandedTurn, setExpandedTurn] = useState(defaultOpenTurnIdx);
  const [expandAllTurns, setExpandAllTurns] = useState(false);

  useEffect(() => {
    setExpandedTurn(defaultOpenTurnIdx);
    setExpandAllTurns(false);
  }, [defaultOpenTurnIdx]);

  const resolvedPanelMode =
    report?.panelDeliberation?.panelMode ||
    report?.meta?.panelMode ||
    meta?.panelMode ||
    'internal';
  const internalDelib =
    report?.panelDeliberation?.internal ||
    report?.panelDeliberation?.internalExaminer ||
    null;
  const externalDelib =
    report?.panelDeliberation?.external ||
    report?.panelDeliberation?.externalExaminer ||
    null;
  const hasDualDeliberation =
    resolvedPanelMode === 'panel' &&
    Boolean(externalDelib && (internalDelib || report?.verdict));
  const isSoloExternal = resolvedPanelMode === 'external' && Boolean(externalDelib);

  const redFlagsAudit = useMemo(
    () => normalizeRedFlagAudit(report?.redFlagsAudit),
    [report?.redFlagsAudit]
  );
  const scoreCapNotice =
    report?.meta?.scoreCapApplied ||
    redFlagsAudit.find((r) => r.scoreCapApplied)?.scoreCapApplied ||
    null;

  const factMastery = useMemo(
    () => normalizeFactMastery(report, factsNailed, factsMissed),
    [report, factsNailed, factsMissed]
  );

  const externalDisplayName =
    formatExternalCleanName(
      externalDelib?.name ||
        report?.meta?.externalExaminerName ||
        meta?.externalExaminer?.name ||
        ''
    ) || null;

  const primaryVerdict = isSoloExternal
    ? externalDelib?.remark || report?.verdict || ''
    : report?.verdict || '';

  const subtitleLine = useMemo(() => {
    const parts = [];
    if (resolvedPanelMode === 'external' && externalDisplayName) {
      parts.push(externalDisplayName);
    } else if (resolvedPanelMode === 'panel' && externalDisplayName) {
      parts.push(`${meta?.lecturer?.name || 'UI'} + ${externalDisplayName}`);
    } else if (meta?.lecturer?.name) {
      parts.push(meta.lecturer.name);
    }
    const diffLabel = (meta?.difficulty || 'normal').replace(/^./, (c) => c.toUpperCase());
    parts.push(diffLabel);
    if (studentName && studentName.trim()) {
      parts.push(studentName.trim());
    }
    return parts.join(' · ');
  }, [resolvedPanelMode, externalDisplayName, meta?.lecturer?.name, meta?.difficulty, studentName]);

  const fixCount = factMastery.missedItems.length + redFlagsAudit.length;

  const handleExportNotes = () => {
    const lines = [
      'VIVA SOCRATES — STUDY NOTES',
      '===========================',
      `Topic: ${meta?.slide?.title || ''}`,
      `Examiner: ${subtitleLine}`,
      `Score: ${score}/100 (${band})`,
      ...(scoreCapNotice ? [`Safety Notice: ${scoreCapNotice}`] : []),
      '',
      'VERDICT:',
      primaryVerdict,
      '',
      ...(redFlagsAudit.length > 0
        ? [
            'RED-FLAG ALERTS:',
            ...redFlagsAudit.map(
              (rf) =>
                `  [!] ${rf.label}${rf.correctionNote ? ` — Safe protocol: ${rf.correctionNote}` : ''}`
            ),
            '',
          ]
        : []),
      'WHAT TO FIX (MISSED CONCEPTS):',
      ...(factMastery.missedItems.length
        ? factMastery.missedItems.map((m) =>
            typeof m === 'string'
              ? `  - ${m}`
              : `  - ${m.fact || m.gap || ''}\n    Answer: ${m.modelAnswer || ''}`
          )
        : ['  None missed.']),
      '',
      ...(formulas.length
        ? ['KEY CUTOFFS & FORMULAS:', ...formulas.map((f) => `  * ${f}`), '']
        : []),
      'WHAT YOU NAILED:',
      ...(factMastery.defendedItems.length
        ? factMastery.defendedItems.map(
            (f) => `  + ${typeof f === 'string' ? f : f.fact || f.text || ''}`
          )
        : ['  None recorded.']),
      ...(turns.length
        ? [
            '',
            'Q&A REPLAY:',
            ...turns.flatMap((t) => [
              `  Q${t.turnNum}: ${t.examinerQuestion || ''}`,
              `  You: ${t.studentAnswer || ''}`,
              ...(t.displayNote ? [`  Correction: ${t.displayNote}`] : []),
              ...(t.displayPivot ? [`  Distinction Tip: ${t.displayPivot}`] : []),
            ]),
          ]
        : []),
      ...(followUps.length
        ? ['', 'PRACTICE QUESTIONS FOR NEXT TIME:', ...followUps.map((q, i) => `  ${i + 1}. ${q}`)]
        : []),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `viva-notes-${meta?.slide?.id || 'session'}-${score}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-[calc(100vh-3.5rem)] bg-paper pb-24 text-ink">
      <div className="mx-auto max-w-[960px] px-5 pt-8 sm:px-8 lg:pt-10">
        {/* COMPACT SCORE + VERDICT HEADER */}
        <header className="pb-7">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-3xl leading-tight tracking-[-0.02em] text-ink sm:text-[2.4rem]">
                {meta?.slide?.title || 'Session Results'}
              </h1>
              <p className="mt-1.5 font-mono text-xs text-ink-muted">{subtitleLine}</p>
            </div>

            <div className="flex shrink-0 items-end gap-4">
              <div className="font-display text-5xl leading-none tabular-nums text-ink sm:text-6xl">
                {score}
                <span className="text-xl text-ink-faint">/100</span>
              </div>

              <motion.div
                initial={{ scale: 1.3, opacity: 0, rotate: -8 }}
                animate={{ scale: 1, opacity: 1, rotate: -3 }}
                transition={{ delay: 0.15, type: 'spring', stiffness: 260, damping: 20 }}
                className={`exam-stamp px-3 py-1 font-mono text-[11px] font-semibold ${stampColor(
                  band,
                  score
                )}`}
              >
                {band}
              </motion.div>
            </div>
          </div>

          {scoreCapNotice && (
            <div className="mt-4 border-l-2 border-vermilion pl-3.5 font-mono text-xs text-vermilion">
              {scoreCapNotice}
            </div>
          )}

          {primaryVerdict && (
            <blockquote className="mt-5 max-w-3xl border-l-2 border-ink pl-4 font-editorial text-lg italic leading-relaxed text-ink">
              &ldquo;{primaryVerdict}&rdquo;
            </blockquote>
          )}

          {/* Clean Action Bar */}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                playExamBell(meta?.difficulty || 'normal', soundEnabled);
                onReExamine();
              }}
              className="inline-flex items-center gap-2 bg-ink px-4 py-2.5 text-sm font-medium text-paper transition-colors hover:bg-vermilion"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Practice Again</span>
            </button>

            {meta?.difficulty !== 'impossible' && (
              <button
                type="button"
                onClick={() => {
                  playExamBell('impossible', soundEnabled);
                  onEscalateImpossible();
                }}
                className="inline-flex items-center gap-2 border border-vermilion px-4 py-2.5 text-sm font-medium text-vermilion transition-colors hover:bg-vermilion hover:text-paper"
              >
                <Flame className="h-4 w-4" />
                <span>Try Impossible</span>
              </button>
            )}

            <button
              type="button"
              onClick={onReturnBoard}
              className="ml-1 inline-flex items-center gap-1.5 border-b border-ink/35 pb-0.5 text-sm font-medium text-ink transition-colors hover:border-vermilion hover:text-vermilion"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Back to Topics</span>
            </button>
          </div>
        </header>

        {/* 3 CLEAN TABS */}
        <div
          role="tablist"
          aria-label="Session results"
          className="flex flex-wrap items-center gap-x-8 gap-y-2 border-b border-ink/15"
        >
          {REPORT_TABS.map((tab) => {
            const active = activeTab === tab.id;
            const badge =
              tab.id === 'fix' && fixCount > 0
                ? fixCount
                : tab.id === 'replay' && turns.length > 0
                ? turns.length
                : null;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`-mb-px border-b-2 pb-3 text-sm transition-colors ${
                  active
                    ? 'border-ink font-medium text-ink'
                    : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                <span>{tab.label}</span>
                {badge !== null && (
                  <span className="ml-1.5 font-mono text-[11px] tabular-nums text-ink-faint">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* TAB 1: WHAT TO FIX (DEFAULT) */}
        {activeTab === 'fix' && (
          <div className="mt-8 max-w-3xl space-y-9">
            {/* Red-Flag Alerts (only shown if triggered) */}
            {redFlagsAudit.length > 0 && (
              <section className="space-y-4">
                <h2 className="border-b border-ink/15 pb-2 font-display text-2xl text-vermilion">
                  Red-Flag Alerts
                </h2>
                {redFlagsAudit.map((rf, idx) => (
                  <div
                    key={`${rf.id}-${rf.turnNum ?? idx}-${idx}`}
                    className="border-l-2 border-vermilion pl-4"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2 font-mono text-[10px] tracking-[0.08em] uppercase">
                      <span className="text-ink-faint">
                        {rf.turnNum !== null ? `Turn ${rf.turnNum}` : 'Safety Alert'}
                      </span>
                      <span className={rf.recovered ? 'text-sage' : 'font-semibold text-vermilion'}>
                        {rf.recovered ? 'Corrected' : 'Needs Review'}
                      </span>
                    </div>
                    <div className="mt-1 font-display text-xl text-ink">{rf.label}</div>
                    {rf.correctionNote && (
                      <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
                        <strong className="text-ink">Safe answer: </strong>
                        {rf.correctionNote}
                      </p>
                    )}
                  </div>
                ))}
              </section>
            )}

            {/* Missed Concepts + Concise Answers */}
            <section>
              <div className="flex items-baseline justify-between border-b border-ink/15 pb-2">
                <h2 className="font-display text-2xl text-ink">Missed Concepts</h2>
                <span className="font-mono text-xs tabular-nums text-ink-muted">
                  {factMastery.missedItems.length}{' '}
                  {factMastery.missedItems.length === 1 ? 'item' : 'items'}
                </span>
              </div>

              {factMastery.missedItems.length > 0 ? (
                <div className="mt-5 space-y-5">
                  {factMastery.missedItems.map((item, idx) => {
                    const isStr = typeof item === 'string';
                    return (
                      <div key={idx} className="border-l-2 border-vermilion pl-4">
                        <div className="text-sm font-semibold leading-snug text-ink">
                          {isStr ? item : item.fact || item.gap || 'Missed point'}
                        </div>
                        {!isStr && item.modelAnswer && (
                          <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
                            {item.modelAnswer}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-4 font-editorial text-base italic text-sage">
                  You covered all core concepts for this topic.
                </p>
              )}

              {factMastery.partialItems.length > 0 && (
                <div className="mt-7 border-t border-ink/15 pt-5">
                  <h3 className="font-display text-xl text-ink">Almost There</h3>
                  <div className="mt-3 space-y-3.5">
                    {factMastery.partialItems.map((item, idx) => {
                      const isStr = typeof item === 'string';
                      return (
                        <div key={idx} className="border-l-2 border-ink/30 pl-4">
                          <div className="text-sm font-medium text-ink">
                            {isStr ? item : item.fact || item.text || ''}
                          </div>
                          {!isStr && item.modelAnswer && (
                            <p className="mt-1 text-sm leading-relaxed text-ink-muted">
                              {item.modelAnswer}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* Key Cutoffs & Values */}
            {formulas.length > 0 && (
              <section>
                <h2 className="border-b border-ink/15 pb-2 font-display text-2xl text-ink">
                  Key Cutoffs &amp; Values
                </h2>
                <ul className="mt-4 space-y-2">
                  {formulas.map((f, idx) => (
                    <li
                      key={idx}
                      className="bg-paper-alt px-4 py-2.5 font-mono text-xs leading-relaxed text-ink"
                    >
                      {f}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Common Traps (if any) */}
            {traps.length > 0 && (
              <section>
                <h2 className="border-b border-ink/15 pb-2 font-display text-2xl text-ink">
                  Watch Out For
                </h2>
                <ul className="mt-3 divide-y divide-ink/10">
                  {traps.map((t, idx) => {
                    const isStr = typeof t === 'string';
                    return (
                      <li key={idx} className="py-3">
                        <div className="text-sm font-medium text-ink">
                          {isStr ? t : t.trap || t.description || ''}
                        </div>
                        {!isStr && t.distinctionInsight && (
                          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                            {t.distinctionInsight}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </div>
        )}

        {/* TAB 2: Q&A REPLAY */}
        {activeTab === 'replay' && (
          <div className="mt-8 max-w-3xl">
            {turns.length === 0 ? (
              <p className="py-8 font-editorial text-lg italic text-ink-muted">
                No turns were recorded before grading.
              </p>
            ) : (
              <>
                <div className="flex items-baseline justify-between pb-3">
                  <span className="font-mono text-xs tabular-nums text-ink-faint">
                    {turns.length} {turns.length === 1 ? 'question' : 'questions'}
                  </span>
                  {turns.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setExpandAllTurns((v) => !v)}
                      className="border-b border-ink/30 pb-0.5 font-mono text-[11px] text-ink-muted hover:border-ink hover:text-ink"
                    >
                      {expandAllTurns ? 'Collapse all' : 'Expand all'}
                    </button>
                  )}
                </div>

                <div className="divide-y divide-ink/15 border-y border-ink/15">
                  {turns.map((t, idx) => {
                    const isOpen = expandAllTurns || expandedTurn === idx;
                    const isExt = t.activeSpeaker === 'external';
                    return (
                      <div key={idx}>
                        <button
                          type="button"
                          onClick={() => {
                            if (expandAllTurns) {
                              setExpandAllTurns(false);
                              setExpandedTurn(idx);
                            } else {
                              setExpandedTurn(isOpen ? -1 : idx);
                            }
                          }}
                          aria-expanded={isOpen}
                          className="flex w-full items-baseline justify-between gap-4 py-4 text-left transition-colors hover:bg-paper-alt/55 sm:px-2"
                        >
                          <div className="flex min-w-0 items-baseline gap-3">
                            <span className="shrink-0 font-mono text-xs tabular-nums text-ink-faint">
                              Q{t.turnNum}
                            </span>
                            <span className="truncate font-editorial text-lg text-ink">
                              {t.examinerQuestion || t.question || 'Examiner question'}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-2.5">
                            {(t.redFlagId || t.redFlag) && (
                              <span className="font-mono text-[10px] font-semibold text-vermilion uppercase">
                                Safety Alert
                              </span>
                            )}
                            {isOpen ? (
                              <ChevronUp className="h-4 w-4 text-ink-muted" />
                            ) : (
                              <ChevronDown className="h-4 w-4 text-ink-faint" />
                            )}
                          </div>
                        </button>

                        {isOpen && (
                          <div className="space-y-4 bg-paper-alt/55 px-4 py-5 sm:pl-10">
                            {t.examinerQuestion && (
                              <div>
                                <div className="font-mono text-[10px] tracking-[0.08em] text-ink-faint uppercase">
                                  {isExt
                                    ? t.speakerName || externalDisplayName || 'External Examiner'
                                    : t.speakerName || meta?.lecturer?.name || 'Examiner'}
                                </div>
                                <p className="mt-1 font-editorial text-lg leading-relaxed text-ink">
                                  &ldquo;{t.examinerQuestion}&rdquo;
                                </p>
                              </div>
                            )}

                            {t.studentAnswer && (
                              <div>
                                <div className="font-mono text-[10px] tracking-[0.08em] text-ink-faint uppercase">
                                  Your Answer
                                </div>
                                <p className="mt-1 text-sm leading-relaxed text-ink">
                                  {t.studentAnswer}
                                </p>
                              </div>
                            )}

                            {t.displayNote && (
                              <p className="border-l-2 border-ink pl-3.5 text-sm leading-relaxed text-ink-muted">
                                <strong className="font-mono text-[10px] tracking-[0.08em] text-ink uppercase">
                                  Correction:{' '}
                                </strong>
                                {t.displayNote}
                              </p>
                            )}

                            {t.displayPivot && (
                              <p className="border-l-2 border-sage pl-3.5 text-sm leading-relaxed text-ink">
                                <strong className="font-mono text-[10px] tracking-[0.08em] text-sage uppercase">
                                  Distinction Tip:{' '}
                                </strong>
                                {t.displayPivot}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 3: SUMMARY (STRENGTHS · FOLLOW-UP QUESTIONS · EXPORT NOTES) */}
        {activeTab === 'summary' && (
          <div className="mt-8 max-w-3xl space-y-10">
            {/* What You Nailed */}
            <section className="border-b border-ink/15 pb-8">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-2xl text-ink">Strengths</h2>
                <span className="font-mono text-xs tabular-nums text-ink-muted">
                  <span className="text-sage">{factMastery.defendedCount} nailed</span>
                  {' · '}
                  <span className="text-vermilion">{factMastery.missedCount} to fix</span>
                </span>
              </div>

              {factMastery.defendedItems.length > 0 ? (
                <ul className="mt-4 space-y-3">
                  {factMastery.defendedItems.map((item, idx) => {
                    const isStr = typeof item === 'string';
                    return (
                      <li key={idx} className="border-l-2 border-sage pl-4">
                        <p className="text-sm leading-relaxed text-ink">
                          {isStr ? item : item.fact || item.text || ''}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-4 font-editorial text-base italic text-ink-muted">
                  Review the &ldquo;What to Fix&rdquo; tab and try another quick round.
                </p>
              )}
            </section>

            {/* Simple Breakdown Bars */}
            <section className="border-b border-ink/15 pb-8">
              <h2 className="font-display text-2xl text-ink">Breakdown</h2>
              <div className="mt-4 space-y-3.5">
                {axes.map((a) => (
                  <div key={a.key}>
                    <div className="flex items-baseline justify-between gap-4">
                      <span className="text-sm text-ink">{a.label}</span>
                      <span className="font-mono text-xs tabular-nums text-ink-muted">
                        {a.score}%
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full bg-paper-alt">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${a.score}%` }}
                        transition={{ duration: 0.55, ease: EASE }}
                        className={`h-full ${
                          a.score >= 70
                            ? 'bg-sage'
                            : a.score >= 50
                            ? 'bg-ink'
                            : 'bg-vermilion'
                        }`}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Panel Remarks (only in dual panel mode) */}
            {hasDualDeliberation && (
              <section className="border-b border-ink/15 pb-8">
                <h2 className="font-display text-2xl text-ink">Examiner Notes</h2>
                <div className="mt-4 grid grid-cols-1 gap-6 sm:grid-cols-2">
                  <div className="border-l-2 border-ink pl-4">
                    <div className="font-mono text-[10px] tracking-[0.08em] text-ink-faint uppercase">
                      {internalDelib?.name || meta?.lecturer?.name || 'UI Examiner'}
                    </div>
                    <p className="mt-1.5 font-editorial text-base italic leading-relaxed text-ink">
                      &ldquo;{internalDelib?.remark || report?.verdict}&rdquo;
                    </p>
                  </div>

                  <div className="border-l-2 border-vermilion pl-4">
                    <div className="font-mono text-[10px] tracking-[0.08em] text-vermilion uppercase">
                      {externalDisplayName || externalDelib?.name || 'External Examiner'}
                    </div>
                    <p className="mt-1.5 font-editorial text-base italic leading-relaxed text-ink">
                      &ldquo;{externalDelib?.remark}&rdquo;
                    </p>
                  </div>
                </div>
              </section>
            )}

            {/* Follow-Up Study Questions */}
            {followUps.length > 0 && (
              <section className="border-b border-ink/15 pb-8">
                <h2 className="font-display text-2xl text-ink">
                  Follow-Up Study Questions
                </h2>
                <ol className="mt-4 space-y-2.5 pl-5">
                  {followUps.map((q, idx) => (
                    <li
                      key={idx}
                      className="list-decimal pl-1.5 font-editorial text-lg leading-relaxed text-ink"
                    >
                      {q}
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {/* Export Notes */}
            <div>
              <button
                type="button"
                onClick={handleExportNotes}
                className="inline-flex items-center gap-2 border border-ink/25 px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:border-ink"
              >
                <Download className="h-4 w-4" />
                <span>Export Notes</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
