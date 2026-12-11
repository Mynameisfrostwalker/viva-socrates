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
  { key: 'recallAccuracy', label: 'Recall Accuracy' },
  { key: 'mechanisticDepth', label: 'Mechanistic Depth' },
  { key: 'clinicalReasoning', label: 'Clinical Reasoning' },
  { key: 'poiseUnderPressure', label: 'Poise Under Pressure' },
  { key: 'synthesis', label: 'Synthesis' },
];

const V2_EXTRA_AXIS_DEFS = [
  { key: 'clinicalSafety', label: 'Clinical Safety' },
  { key: 'classificationDiscipline', label: 'Oral Classification' },
];

const REPORT_TABS = [
  { id: 'corrections', label: 'Corrections' },
  { id: 'turns', label: 'Turn-by-Turn' },
  { id: 'breakdown', label: 'Score Breakdown' },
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

function formatPanelModeLabel(mode) {
  if (mode === 'panel') return 'Panel';
  if (mode === 'external') return 'External';
  return 'Solo UI';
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
      label: rf.label || rf.id || 'Clinical Safety Violation',
      severity: (rf.severity || 'fatal').toLowerCase(),
      turnNum,
      recovered,
      studentQuote: rf.studentQuote || '',
      clinicalConsequence: rf.clinicalConsequence || '',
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
      hasAudit: false,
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

  const defendedCount =
    audit.defendedCount ??
    (defendedArr
      ? defendedItems.length
      : typeof audit.defended === 'number'
      ? audit.defended
      : defendedItems.length);
  const partialCount =
    audit.mentionedCount ??
    audit.partialCount ??
    (partialArr
      ? partialItems.length
      : typeof audit.partial === 'number'
      ? audit.partial
      : 0);
  const missedCount =
    audit.untouchedCount ??
    audit.missedCount ??
    (missedArr
      ? missedItems.length
      : typeof audit.missed === 'number'
      ? audit.missed
      : missedItems.length);

  return {
    defendedCount,
    partialCount,
    missedCount,
    defendedItems,
    partialItems,
    missedItems,
    hasAudit: true,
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

    // Defensive UI guard: never display duplicate pivot copy across turns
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
      if (!isDup) {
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

function VivaTrajectorySparkline({ trajectory }) {
  if (!Array.isArray(trajectory) || trajectory.length === 0) return null;

  const points = trajectory.map((pt, idx) => {
    const rawTheta = pt.thetaAfter ?? pt.theta ?? 50;
    const theta = Math.max(0, Math.min(100, Math.round(Number(rawTheta) || 50)));
    const speaker = (pt.activeSpeaker || pt.speaker || 'internal').toLowerCase();
    const hasRedFlag = Boolean(pt.redFlagId || pt.redFlag);
    const turn = pt.turnNumber ?? pt.turn ?? idx + 1;
    return { turn, theta, speaker, hasRedFlag };
  });

  const width = 640;
  const height = 148;
  const padL = 34;
  const padR = 82;
  const padT = 14;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const yFor = (val) => padT + plotH - (val / 100) * plotH;
  const xFor = (idx) =>
    points.length === 1
      ? padL + plotW / 2
      : padL + (idx / (points.length - 1)) * plotW;

  const pathD = points
    .map(
      (p, idx) =>
        `${idx === 0 ? 'M' : 'L'} ${xFor(idx).toFixed(1)} ${yFor(p.theta).toFixed(1)}`
    )
    .join(' ');

  const y50 = yFor(50);
  const y70 = yFor(70);
  const y0 = yFor(0);
  const y100 = yFor(100);

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Viva ability trajectory across turns"
        className="h-auto w-full overflow-visible"
      >
        <line
          x1={padL}
          x2={width - padR}
          y1={y100}
          y2={y100}
          stroke="rgba(20, 19, 17, 0.08)"
          strokeWidth="1"
        />
        <line
          x1={padL}
          x2={width - padR}
          y1={y0}
          y2={y0}
          stroke="rgba(20, 19, 17, 0.18)"
          strokeWidth="1"
        />

        <line
          x1={padL}
          x2={width - padR}
          y1={y70}
          y2={y70}
          stroke="rgba(28, 92, 69, 0.42)"
          strokeWidth="1"
          strokeDasharray="3 4"
        />
        <text
          x={width - padR + 8}
          y={y70 + 3}
          fill="#1C5C45"
          fontFamily='"IBM Plex Mono", monospace'
          fontSize="9"
        >
          70% Dist.
        </text>

        <line
          x1={padL}
          x2={width - padR}
          y1={y50}
          y2={y50}
          stroke="rgba(20, 19, 17, 0.28)"
          strokeWidth="1"
          strokeDasharray="3 4"
        />
        <text
          x={width - padR + 8}
          y={y50 + 3}
          fill="#5E584F"
          fontFamily='"IBM Plex Mono", monospace'
          fontSize="9"
        >
          50% Pass
        </text>

        <text
          x={padL - 8}
          y={y100 + 3}
          textAnchor="end"
          fill="#8F887D"
          fontFamily='"IBM Plex Mono", monospace'
          fontSize="9"
        >
          100
        </text>
        <text
          x={padL - 8}
          y={y50 + 3}
          textAnchor="end"
          fill="#8F887D"
          fontFamily='"IBM Plex Mono", monospace'
          fontSize="9"
        >
          50
        </text>
        <text
          x={padL - 8}
          y={y0 + 3}
          textAnchor="end"
          fill="#8F887D"
          fontFamily='"IBM Plex Mono", monospace'
          fontSize="9"
        >
          0
        </text>

        {points.length > 1 && (
          <path
            d={pathD}
            fill="none"
            stroke="#141311"
            strokeWidth="1.75"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}

        {points.map((p, idx) => {
          const cx = xFor(idx);
          const cy = yFor(p.theta);
          const isExt = p.speaker === 'external';
          return (
            <g key={`${p.turn}-${idx}`}>
              {p.hasRedFlag ? (
                <circle cx={cx} cy={cy} r="4.5" fill="#B81D24" />
              ) : isExt ? (
                <circle cx={cx} cy={cy} r="4" fill="#141311" />
              ) : (
                <circle
                  cx={cx}
                  cy={cy}
                  r="3.5"
                  fill="#F5F1E8"
                  stroke="#141311"
                  strokeWidth="1.5"
                />
              )}
              <text
                x={cx}
                y={height - 6}
                textAnchor="middle"
                fill={p.hasRedFlag ? '#B81D24' : '#8F887D'}
                fontFamily='"IBM Plex Mono", monospace'
                fontSize="9"
              >
                T{p.turn}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 font-mono text-[10px] text-ink-faint">
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-2 w-2 rounded-full border border-ink bg-paper"
          />
          <span>Internal UI</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-2 w-2 rounded-full bg-ink"
          />
          <span>Visiting External</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-2 w-2 rounded-full bg-vermilion"
          />
          <span>Red Flag Turn</span>
        </span>
      </div>
    </div>
  );
}

function stampColor(band = '', score = 50) {
  const b = `${band}`.toLowerCase();
  if (b.includes('distinction') || score >= 70) {
    return 'text-sage border-sage';
  }
  if (b.includes('credit') || b.includes('upper') || score >= 60) {
    return 'text-ink border-ink';
  }
  if (b.includes('pass') || score >= 50) {
    return 'text-ink-muted border-ink-muted';
  }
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
  const [activeTab, setActiveTab] = useState('corrections');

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

  // Pick most actionable turn open by default in Turn-by-Turn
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
  const consensusNote =
    report?.panelDeliberation?.consensusNote ||
    report?.panelDeliberation?.moderationNote ||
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

  const trajectory = Array.isArray(report?.vivaArcTrajectory)
    ? report.vivaArcTrajectory
    : [];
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
  const externalInstitution =
    externalDelib?.institution ||
    report?.meta?.externalInstitution ||
    meta?.externalExaminer?.institution ||
    null;

  const primaryVerdict = isSoloExternal
    ? externalDelib?.remark || report?.verdict || ''
    : report?.verdict || '';

  const examinerLine = useMemo(() => {
    const parts = [];
    if (resolvedPanelMode === 'external' && externalDisplayName) {
      parts.push(`${externalDisplayName} (External)`);
    } else if (resolvedPanelMode === 'panel' && externalDisplayName) {
      parts.push(`${meta?.lecturer?.name || 'UI Chair'} + ${externalDisplayName}`);
    } else if (meta?.lecturer?.name) {
      parts.push(meta.lecturer.name);
    }
    const diffLabel = (meta?.difficulty || 'normal').replace(/^./, (c) => c.toUpperCase());
    parts.push(diffLabel);
    parts.push(formatPanelModeLabel(resolvedPanelMode));
    if (studentName && studentName.trim()) {
      parts.push(studentName.trim());
    }
    return parts.join(' · ');
  }, [
    resolvedPanelMode,
    externalDisplayName,
    meta?.lecturer?.name,
    meta?.difficulty,
    studentName,
  ]);

  const correctionsCount = factMastery.missedItems.length + redFlagsAudit.length;

  const handleExportTxt = () => {
    const lines = [
      'UNIVERSITY OF IBADAN · COLLEGE OF MEDICINE · MB II ORAL EXAMINATION MARK SHEET',
      '==============================================================================',
      `Candidate: ${studentName || 'MB II Candidate'}`,
      `Panel Format: ${formatPanelModeLabel(resolvedPanelMode)}`,
      `${resolvedPanelMode === 'external' ? 'UI Slide Author' : 'Internal Examiner'}: ${meta?.lecturer?.name || 'UI Consultant'} (${meta?.lecturer?.departmentLabel || ''})`,
      ...(externalDisplayName
        ? [
            `${resolvedPanelMode === 'external' ? 'Presiding External' : 'Visiting External'}: ${externalDisplayName}${
              externalInstitution ? ` (${externalInstitution})` : ''
            }`,
          ]
        : []),
      `Slide Deck: ${meta?.slide?.title || ''} [${meta?.slide?.sourceFile || ''}]`,
      `Difficulty: ${(meta?.difficulty || 'normal').toUpperCase()}`,
      `Composite Score: ${score}/100 · Band: ${band}`,
      ...(scoreCapNotice ? [`Safety Score Cap: ${scoreCapNotice}`] : []),
      '',
      'EXAMINER VERDICT:',
      primaryVerdict,
      ...(hasDualDeliberation
        ? [
            '',
            'JOINT PANEL DELIBERATION:',
            `  Internal (${internalDelib?.name || meta?.lecturer?.name || 'UI Chair'}): ${
              internalDelib?.remark || report?.verdict || ''
            }`,
            `  External (${externalDisplayName || 'Visiting External'}): ${
              externalDelib?.remark || ''
            }`,
            ...(consensusNote ? [`  Consensus: ${consensusNote}`] : []),
          ]
        : []),
      '',
      'CLINICAL SAFETY AUDIT:',
      ...(redFlagsAudit.length === 0
        ? ['  [OK] Zero clinical safety errors']
        : redFlagsAudit.map(
            (rf) =>
              `  [!] ${rf.label} (${rf.severity.toUpperCase()}${
                rf.turnNum !== null ? `, Turn ${rf.turnNum}` : ''
              }) — ${rf.recovered ? 'Recovered' : 'Unrecovered (Score Cap Applied)'}${
                rf.correctionNote ? `\n      Safe Protocol: ${rf.correctionNote}` : ''
              }`
          )),
      '',
      'COMPETENCY PROFILE:',
      ...axes.map((a) => `  - ${a.label}: ${a.score}%`),
      '',
      `FACT MASTERY: Defended ${factMastery.defendedCount} · Partial ${factMastery.partialCount} · Missed ${factMastery.missedCount}`,
      '',
      'MISSED CONCEPTS & MODEL ANSWERS:',
      ...(factMastery.missedItems.length
        ? factMastery.missedItems.map((m) =>
            typeof m === 'string'
              ? `  [!] ${m}`
              : `  [!] ${m.fact || m.gap || ''}\n      Model Answer: ${m.modelAnswer || ''}\n      Slide: ${m.slideCitation || ''}`
          )
        : ['  (No missed core concepts)']),
      '',
      'CONCEPTS DEFENDED:',
      ...(factMastery.defendedItems.length
        ? factMastery.defendedItems.map(
            (f) => `  [+] ${typeof f === 'string' ? f : f.fact || f.text || ''}`
          )
        : ['  (None recorded)']),
      ...(turns.length
        ? [
            '',
            'TURN-BY-TURN REVIEW:',
            ...turns.flatMap((t) => [
              `  Turn ${t.turnNum} [${t.activeSpeaker === 'external' ? 'External' : 'UI'}] — ${t.moveLabel || t.move || ''}`,
              `    Q: ${t.examinerQuestion || ''}`,
              `    A: ${t.studentAnswer || ''}`,
              ...(t.displayNote ? [`    Note: ${t.displayNote}`] : []),
              ...(t.displayPivot ? [`    Distinction Pivot: ${t.displayPivot}`] : []),
            ]),
          ]
        : []),
      ...(formulas.length
        ? ['', 'KEY FORMULAS & CUTOFFS:', ...formulas.map((f) => `  * ${f}`)]
        : []),
      ...(followUps.length
        ? ['', 'FOLLOW-UP STUDY QUESTIONS:', ...followUps.map((q, i) => `  ${i + 1}. ${q}`)]
        : []),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `viva-docket-${meta?.slide?.id || 'report'}-${score}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-paper text-ink pb-24">
      <div className="mx-auto max-w-[1040px] px-5 pt-8 sm:px-8 lg:px-12 lg:pt-12">
        {/* COMPACT EDITORIAL HEADER (ALWAYS VISIBLE) */}
        <header className="pb-8">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-3xl leading-[1.02] tracking-[-0.025em] text-ink sm:text-[2.65rem]">
                {meta?.slide?.title || 'Oral Examination Debrief'}
              </h1>
              <p className="mt-2 font-mono text-xs text-ink-muted">{examinerLine}</p>
            </div>

            <div className="flex shrink-0 items-end gap-5">
              <div>
                <div className="font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
                  Composite Mark
                </div>
                <div className="mt-1 font-display text-6xl leading-none tabular-nums text-ink sm:text-[4.5rem]">
                  {score}
                  <span className="text-2xl text-ink-faint"> / 100</span>
                </div>
              </div>

              <motion.div
                initial={{ scale: 1.4, opacity: 0, rotate: -10 }}
                animate={{ scale: 1, opacity: 1, rotate: -3 }}
                transition={{ delay: 0.18, type: 'spring', stiffness: 260, damping: 20 }}
                className={`exam-stamp px-3.5 py-1.5 font-mono text-[11px] font-semibold ${stampColor(
                  band,
                  score
                )}`}
              >
                {band}
              </motion.div>
            </div>
          </div>

          {scoreCapNotice && (
            <div className="mt-5 border-l-2 border-vermilion pl-3.5 font-mono text-xs leading-snug text-vermilion">
              {scoreCapNotice}
            </div>
          )}

          {primaryVerdict && (
            <blockquote className="mt-6 max-w-3xl border-l-2 border-ink pl-5 font-editorial text-lg italic leading-[1.45] text-ink sm:text-xl">
              &ldquo;{primaryVerdict}&rdquo;
            </blockquote>
          )}

          {/* Crisp Top Action Bar */}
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
              <span>Re-Examine</span>
            </button>

            {meta?.difficulty !== 'impossible' && (
              <button
                type="button"
                onClick={() => {
                  playExamBell('impossible', soundEnabled);
                  onEscalateImpossible();
                }}
                className="inline-flex items-center gap-2 bg-vermilion px-4 py-2.5 text-sm font-medium text-paper transition-colors hover:bg-vermilion-dark"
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
              <span>Back to Board</span>
            </button>
          </div>
        </header>

        {/* CLEAN 3-TAB BAR */}
        <div
          role="tablist"
          aria-label="Correction sheet sections"
          className="flex flex-wrap items-center gap-x-8 gap-y-2 border-b border-ink/15"
        >
          {REPORT_TABS.map((tab) => {
            const active = activeTab === tab.id;
            const badge =
              tab.id === 'corrections' && correctionsCount > 0
                ? correctionsCount
                : tab.id === 'turns' && turns.length > 0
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

        {/* TAB 1: CORRECTIONS (DEFAULT — ACTIONABLE STUDY PRIORITIES) */}
        {activeTab === 'corrections' && (
          <div className="mt-8 max-w-3xl space-y-10">
            {/* Clinical Safety Status */}
            <section>
              {redFlagsAudit.length === 0 ? (
                <div className="border-l-2 border-sage pl-4 py-1 text-sm font-medium text-sage">
                  Zero clinical safety errors
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="flex items-baseline justify-between border-b border-ink/15 pb-2.5">
                    <h2 className="font-display text-2xl text-vermilion">
                      Clinical Safety Alerts
                    </h2>
                    <span className="font-mono text-xs tabular-nums text-vermilion">
                      {redFlagsAudit.length} triggered
                    </span>
                  </div>

                  {redFlagsAudit.map((rf, idx) => (
                    <div
                      key={`${rf.id}-${rf.turnNum ?? idx}-${idx}`}
                      className="border-l-2 border-vermilion pl-4"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2 font-mono text-[10px] tracking-[0.08em] uppercase">
                        <span className="text-ink-faint">
                          {rf.turnNum !== null ? `Turn ${rf.turnNum} · ` : ''}
                          {rf.severity} safety trap
                        </span>
                        <span
                          className={
                            rf.recovered
                              ? 'font-medium text-sage'
                              : 'font-semibold text-vermilion'
                          }
                        >
                          {rf.recovered ? 'Recovered' : 'Unrecovered — Score Cap'}
                        </span>
                      </div>
                      <div className="mt-1 font-display text-2xl leading-snug text-ink">
                        {rf.label}
                      </div>
                      {rf.correctionNote && (
                        <p className="mt-2 text-sm leading-relaxed text-ink">
                          <span className="font-mono text-[10px] font-semibold tracking-[0.08em] text-ink uppercase">
                            Safe Protocol:{' '}
                          </span>
                          {rf.correctionNote}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Missed Concepts & Model Answers */}
            <section>
              <div className="flex items-baseline justify-between border-b border-ink/15 pb-2.5">
                <h2 className="font-display text-3xl text-ink">
                  Missed Concepts &amp; Model Answers
                </h2>
                <span className="font-mono text-xs tabular-nums text-vermilion">
                  {factMastery.missedItems.length}{' '}
                  {factMastery.missedItems.length === 1 ? 'gap' : 'gaps'}
                </span>
              </div>

              {factMastery.missedItems.length > 0 ? (
                <div className="mt-6 space-y-6">
                  {factMastery.missedItems.map((item, idx) => {
                    const isStr = typeof item === 'string';
                    return (
                      <div key={idx} className="border-l-2 border-vermilion pl-4">
                        <div className="text-[15px] font-semibold leading-snug text-ink">
                          {isStr ? item : item.fact || item.gap || 'Missed clinical concept'}
                        </div>
                        {!isStr && item.modelAnswer && (
                          <p className="mt-2 font-editorial text-[15px] leading-relaxed text-ink-muted">
                            <span className="font-mono text-[10px] font-medium tracking-[0.08em] text-ink uppercase">
                              Model Answer:{' '}
                            </span>
                            {item.modelAnswer}
                          </p>
                        )}
                        {!isStr && item.slideCitation && (
                          <div className="mt-1.5 font-mono text-[11px] text-ink-faint">
                            Slide: {item.slideCitation}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-5 font-editorial text-base italic text-sage">
                  No core slide concepts were missed in this sitting.
                </p>
              )}

              {/* Partially Mentioned (subtle, only if present) */}
              {factMastery.partialItems.length > 0 && (
                <div className="mt-8 border-t border-ink/15 pt-6">
                  <div className="flex items-baseline justify-between">
                    <h3 className="font-display text-2xl text-ink">
                      Partially Mentioned
                    </h3>
                    <span className="font-mono text-xs tabular-nums text-ink-muted">
                      {factMastery.partialItems.length}
                    </span>
                  </div>
                  <div className="mt-4 space-y-4">
                    {factMastery.partialItems.map((item, idx) => {
                      const isStr = typeof item === 'string';
                      return (
                        <div key={idx} className="border-l-2 border-ink/35 pl-4">
                          <div className="text-sm font-medium leading-snug text-ink">
                            {isStr ? item : item.fact || item.text || ''}
                          </div>
                          {!isStr && item.modelAnswer && (
                            <p className="mt-1.5 font-editorial text-sm leading-relaxed text-ink-muted">
                              {item.modelAnswer}
                            </p>
                          )}
                          {!isStr && item.slideCitation && (
                            <div className="mt-1 font-mono text-[10px] text-ink-faint">
                              Slide: {item.slideCitation}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* Distinction Traps (only if present) */}
            {traps.length > 0 && (
              <section>
                <h2 className="border-b border-ink/15 pb-2.5 font-display text-3xl text-ink">
                  Distinction Traps
                </h2>
                <ul className="mt-4 divide-y divide-ink/10">
                  {traps.map((t, idx) => {
                    const isStr = typeof t === 'string';
                    const status = isStr ? '' : (t.status || '').toLowerCase();
                    return (
                      <li key={idx} className="py-4 first:pt-2">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-sm font-medium text-ink">
                            {isStr ? t : t.trap || t.description || ''}
                          </span>
                          {status && (
                            <span
                              className={`shrink-0 font-mono text-[10px] font-medium tracking-[0.1em] uppercase ${
                                status === 'defended'
                                  ? 'text-sage'
                                  : status === 'exposed'
                                  ? 'text-vermilion'
                                  : 'text-ink-faint'
                              }`}
                            >
                              {status}
                            </span>
                          )}
                        </div>
                        {!isStr && t.distinctionInsight && (
                          <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                            {t.distinctionInsight}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {/* Key Formulas & Cutoffs (only if present) */}
            {formulas.length > 0 && (
              <section>
                <h2 className="border-b border-ink/15 pb-2.5 font-display text-3xl text-ink">
                  Key Formulas &amp; Cutoffs
                </h2>
                <ul className="mt-5 space-y-2.5">
                  {formulas.map((f, idx) => (
                    <li
                      key={idx}
                      className="bg-paper-alt px-4 py-3 font-mono text-xs leading-relaxed text-ink"
                    >
                      {f}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {/* TAB 2: TURN-BY-TURN SOCRATIC REPLAY */}
        {activeTab === 'turns' && (
          <div className="mt-8 max-w-3xl">
            {turns.length === 0 ? (
              <p className="py-10 font-editorial text-lg italic text-ink-muted">
                No spoken exchanges were recorded before grading.
              </p>
            ) : (
              <>
                <div className="flex items-baseline justify-between pb-4">
                  <span className="font-mono text-xs tabular-nums text-ink-faint">
                    {turns.length} {turns.length === 1 ? 'exchange' : 'exchanges'}
                  </span>
                  {turns.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setExpandAllTurns((v) => !v)}
                      className="border-b border-ink/30 pb-0.5 font-mono text-[11px] text-ink-muted transition-colors hover:border-ink hover:text-ink"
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
                          <div className="flex min-w-0 items-baseline gap-3.5">
                            <span className="shrink-0 font-mono text-xs tabular-nums text-ink-faint">
                              {String(t.turnNum).padStart(2, '0')}
                            </span>
                            <span className="truncate font-editorial text-lg text-ink">
                              {t.examinerQuestion || t.question || 'Examiner prompt'}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-3">
                            {t.activeSpeaker && (
                              <span
                                className={`font-mono text-[10px] tracking-[0.08em] uppercase ${
                                  isExt ? 'text-vermilion' : 'text-ink-faint'
                                }`}
                              >
                                {isExt ? 'External' : 'UI'}
                              </span>
                            )}
                            {(t.redFlagId || t.redFlag) && (
                              <span className="font-mono text-[10px] font-semibold tracking-[0.08em] text-vermilion uppercase">
                                Red Flag
                              </span>
                            )}
                            {(t.moveLabel || t.move) && (
                              <span className="hidden font-mono text-[10px] tracking-[0.08em] text-ink-faint uppercase sm:inline">
                                {t.moveLabel || t.move}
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
                          <div className="space-y-4 bg-paper-alt/55 px-4 py-5 sm:pl-11">
                            {t.examinerQuestion && (
                              <div>
                                <div className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                                  {isExt
                                    ? `${t.speakerName || externalDisplayName || 'External'} (External)`
                                    : t.speakerName || meta?.lecturer?.name || 'Examiner'}
                                </div>
                                <p className="mt-1 font-editorial text-lg leading-relaxed text-ink">
                                  &ldquo;{t.examinerQuestion}&rdquo;
                                </p>
                              </div>
                            )}

                            {t.studentAnswer && (
                              <div>
                                <div className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                                  Your Response
                                </div>
                                <p className="mt-1 text-sm leading-relaxed text-ink">
                                  {t.studentAnswer}
                                </p>
                              </div>
                            )}

                            {t.displayNote && (
                              <p className="border-l-2 border-ink pl-3.5 text-sm leading-relaxed text-ink-muted">
                                <strong className="font-mono text-[10px] tracking-[0.08em] text-ink uppercase">
                                  Coaching Note:{' '}
                                </strong>
                                {t.displayNote}
                              </p>
                            )}

                            {t.displayPivot && (
                              <p className="border-l-2 border-sage pl-3.5 text-sm leading-relaxed text-ink">
                                <strong className="font-mono text-[10px] tracking-[0.08em] text-sage uppercase">
                                  Distinction Pivot:{' '}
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

        {/* TAB 3: SCORE BREAKDOWN (SUMMATIVE ANALYTICS & EXPORT) */}
        {activeTab === 'breakdown' && (
          <div className="mt-8 space-y-12">
            {/* Joint Panel Deliberation (only in Dual Panel mode) */}
            {hasDualDeliberation && (
              <section className="border-b border-ink/15 pb-10">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-display text-3xl text-ink">
                    Joint Panel Deliberation
                  </h2>
                  {consensusNote && (
                    <span className="font-mono text-xs text-ink-muted">
                      {consensusNote}
                    </span>
                  )}
                </div>

                <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-2 lg:gap-0 lg:divide-x lg:divide-ink/15">
                  <div className="lg:pr-8">
                    <div className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                      Internal Chair · UI
                    </div>
                    <blockquote className="mt-3 border-l-2 border-ink pl-4 font-editorial text-lg italic leading-relaxed text-ink">
                      &ldquo;{internalDelib?.remark || report?.verdict}&rdquo;
                    </blockquote>
                    <div className="mt-2.5 pl-4 font-mono text-[11px] text-ink-muted">
                      — {internalDelib?.name || meta?.lecturer?.name}
                    </div>
                  </div>

                  <div className="border-t border-ink/15 pt-8 lg:border-t-0 lg:pt-0 lg:pl-8">
                    <div className="font-mono text-[10px] tracking-[0.1em] text-vermilion uppercase">
                      Visiting External
                    </div>
                    <blockquote className="mt-3 border-l-2 border-vermilion pl-4 font-editorial text-lg italic leading-relaxed text-ink">
                      &ldquo;{externalDelib?.remark}&rdquo;
                    </blockquote>
                    <div className="mt-2.5 pl-4 font-mono text-[11px] text-ink-muted">
                      — {externalDisplayName || externalDelib?.name}
                      {externalInstitution ? ` · ${externalInstitution}` : ''}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Competency Horizontal Bars */}
            <section className="grid grid-cols-1 gap-8 border-b border-ink/15 pb-10 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <h2 className="font-display text-3xl text-ink">Competencies</h2>
                <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                  Scored across recall, mechanistic depth, clinical reasoning, safety, and
                  poise under cross-examination.
                </p>
              </div>
              <div className="space-y-4 lg:col-span-8">
                {axes.map((a) => (
                  <div key={a.key}>
                    <div className="flex items-baseline justify-between gap-4">
                      <span className="text-sm font-medium text-ink">{a.label}</span>
                      <span className="font-mono text-xs font-medium tabular-nums text-ink">
                        {a.score}%
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 w-full bg-paper-alt">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${a.score}%` }}
                        transition={{ duration: 0.65, ease: EASE }}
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

            {/* Viva Trajectory Sparkline */}
            {trajectory.length > 0 && (
              <section className="grid grid-cols-1 gap-8 border-b border-ink/15 pb-10 lg:grid-cols-12">
                <div className="lg:col-span-4">
                  <h2 className="font-display text-3xl text-ink">Viva Trajectory</h2>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                    Turn-by-turn standing against MB II Pass (50%) and Distinction (70%)
                    thresholds.
                  </p>
                </div>
                <div className="lg:col-span-8">
                  <VivaTrajectorySparkline trajectory={trajectory} />
                </div>
              </section>
            )}

            {/* Concepts Defended */}
            <section className="max-w-3xl border-b border-ink/15 pb-10">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <h2 className="font-display text-3xl text-ink">Concepts Defended</h2>
                <span className="font-mono text-xs tabular-nums text-ink-muted">
                  <span className="text-sage">{factMastery.defendedCount} defended</span>
                  {factMastery.partialCount > 0 && (
                    <> · {factMastery.partialCount} partial</>
                  )}{' '}
                  ·{' '}
                  <span className="text-vermilion">{factMastery.missedCount} missed</span>
                </span>
              </div>

              {factMastery.defendedItems.length > 0 ? (
                <ul className="mt-5 space-y-4">
                  {factMastery.defendedItems.map((item, idx) => {
                    const isStr = typeof item === 'string';
                    return (
                      <li key={idx} className="border-l-2 border-sage pl-4">
                        <p className="text-sm leading-relaxed text-ink">
                          {isStr ? item : item.fact || item.text || ''}
                        </p>
                        {!isStr && item.evidence && (
                          <p className="mt-1 font-mono text-[11px] text-sage">
                            Evidence: {item.evidence}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-4 font-editorial text-base italic text-ink-muted">
                  No core slide concepts were fully defended aloud in this sitting.
                </p>
              )}
            </section>

            {/* Follow-Up Study Questions */}
            {followUps.length > 0 && (
              <section className="max-w-3xl border-b border-ink/15 pb-10">
                <h2 className="font-display text-3xl text-ink">
                  Follow-Up Study Questions
                </h2>
                <ol className="mt-5 space-y-3 pl-5">
                  {followUps.map((q, idx) => (
                    <li
                      key={idx}
                      className="list-decimal pl-2 font-editorial text-lg leading-relaxed text-ink"
                    >
                      {q}
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {/* Export Docket Action */}
            <div>
              <button
                type="button"
                onClick={handleExportTxt}
                className="inline-flex items-center gap-2 border border-ink/25 px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:border-ink"
              >
                <Download className="h-4 w-4" />
                <span>Export Docket (.txt)</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
