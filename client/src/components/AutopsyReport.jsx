import React, { useEffect, useState } from 'react';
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
  if (mode === 'panel') return 'UI + Visiting External';
  if (mode === 'external') return 'Visiting External';
  return 'Solo UI';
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
  if (!audit || typeof audit !== 'object') {
    return {
      defendedCount: factsNailed.length,
      partialCount: 0,
      missedCount: factsMissed.length,
      defendedItems: factsNailed,
      partialItems: [],
      missedItems: factsMissed,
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

  const defendedItems = defendedArr || factsNailed;
  const partialItems = partialArr || [];
  const missedItems = missedArr || factsMissed;

  const defendedCount =
    audit.defendedCount ??
    (defendedArr
      ? defendedArr.length
      : typeof audit.defended === 'number'
      ? audit.defended
      : factsNailed.length);
  const partialCount =
    audit.mentionedCount ??
    audit.partialCount ??
    (partialArr
      ? partialArr.length
      : typeof audit.partial === 'number'
      ? audit.partial
      : 0);
  const missedCount =
    audit.untouchedCount ??
    audit.missedCount ??
    (missedArr
      ? missedArr.length
      : typeof audit.missed === 'number'
      ? audit.missed
      : factsMissed.length);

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
  const height = 156;
  const padL = 34;
  const padR = 84;
  const padT = 16;
  const padB = 26;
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
        {/* Top & Bottom Hairlines */}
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

        {/* 70% Distinction Reference Rule */}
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

        {/* 50% Pass Reference Rule */}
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

        {/* Y-Axis Bounds */}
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

        {/* Single-Stroke Ability Curve */}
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

        {/* Turn Nodes & Turn Labels */}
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

      {/* Quiet Swiss Figure Legend */}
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

const EASE = [0.19, 1, 0.22, 1];

export default function AutopsyReport({
  report,
  meta,
  studentName,
  soundEnabled,
  onReExamine,
  onEscalateImpossible,
  onReturnBoard,
}) {
  const [expandedTurn, setExpandedTurn] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => playStampThud(soundEnabled), 340);
    return () => clearTimeout(t);
  }, [soundEnabled]);

  const score = Math.round(Number(report?.overallScore ?? 0));
  const band = report?.band || 'Pass';
  const axes = extractCompetencies(report?.competencies);

  const factsNailed = Array.isArray(report?.factsNailed) ? report.factsNailed : [];
  const factsMissed = Array.isArray(report?.factsMissed) ? report.factsMissed : [];
  const traps = Array.isArray(report?.trapsEncountered) ? report.trapsEncountered : [];
  const formulas = Array.isArray(report?.keyFormulasToMemorize)
    ? report.keyFormulasToMemorize
    : [];
  const turns = Array.isArray(report?.annotatedTurns) ? report.annotatedTurns : [];
  const followUps = Array.isArray(report?.followUpQuestions)
    ? report.followUpQuestions
    : [];

  // Additive v2 fields with clean fallback for v1 payloads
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

  const hasRedFlagAuditField =
    Array.isArray(report?.redFlagsAudit) ||
    report?.meta?.algorithmVersion === '2.0' ||
    Number.isFinite(report?.meta?.redFlagsTriggeredCount);
  const redFlagsAudit = normalizeRedFlagAudit(report?.redFlagsAudit);
  const scoreCapNotice =
    report?.meta?.scoreCapApplied ||
    redFlagsAudit.find((r) => r.scoreCapApplied)?.scoreCapApplied ||
    null;

  const trajectory = Array.isArray(report?.vivaArcTrajectory)
    ? report.vivaArcTrajectory
    : [];
  const factMastery = normalizeFactMastery(report, factsNailed, factsMissed);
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
      isSoloExternal ? "VISITING EXTERNAL EXAMINER'S VERDICT:" : 'EXAMINER VERDICT:',
      isSoloExternal ? externalDelib?.remark || report?.verdict || '' : report?.verdict || '',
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
      ...(hasRedFlagAuditField
        ? [
            '',
            'CLINICAL SAFETY & RED-FLAG AUDIT:',
            ...(redFlagsAudit.length === 0
              ? ['  [OK] Clinical Safety Clear — Zero patient-killer traps triggered']
              : redFlagsAudit.map(
                  (rf) =>
                    `  [!] ${rf.label} (${rf.severity.toUpperCase()}${
                      rf.turnNum !== null ? `, Turn ${rf.turnNum}` : ''
                    }) — ${rf.recovered ? 'Recovered' : 'Unrecovered (Score Cap Applied)'}${
                      rf.correctionNote ? `\n      Correction: ${rf.correctionNote}` : ''
                    }`
                )),
          ]
        : []),
      '',
      'COMPETENCY PROFILE:',
      ...axes.map((a) => `  - ${a.label}: ${a.score}%`),
      '',
      `FACT MASTERY SUMMARY: Defended ${factMastery.defendedCount} · Partially Mentioned ${factMastery.partialCount} · Exposed Gaps ${factMastery.missedCount}`,
      '',
      'FACTS DEFENDED:',
      ...(factsNailed.length
        ? factsNailed.map((f) => `  [+] ${typeof f === 'string' ? f : f.fact || f.text || ''}`)
        : ['  (None recorded)']),
      '',
      'EXPOSED GAPS & UNSEALED MODEL ANSWERS:',
      ...(factsMissed.length
        ? factsMissed.map((m) =>
            typeof m === 'string'
              ? `  [!] ${m}`
              : `  [!] ${m.fact || m.gap || ''}\n      Model Answer: ${m.modelAnswer || ''}\n      Slide: ${m.slideCitation || ''}`
          )
        : ['  (No major gaps recorded)']),
      '',
      'KEY FORMULAS & CUTOFFS:',
      ...formulas.map((f) => `  * ${f}`),
      '',
      'NEXT STUDY QUESTIONS:',
      ...followUps.map((q, i) => `  ${i + 1}. ${q}`),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `viva-marking-sheet-${meta?.slide?.id || 'report'}-${score}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-paper text-ink pb-24">
      <div className="mx-auto max-w-[1160px] px-5 pt-10 sm:px-8 lg:px-12 lg:pt-14">
        {/* PRINTED UNIVERSITY MARK SHEET MASTHEAD */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink pb-3 font-mono text-[11px] tracking-[0.1em] uppercase">
          <span className="text-ink-muted">
            University of Ibadan · MB II Clinical Examination Mark Sheet
          </span>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-ink-faint">
              Panel: {formatPanelModeLabel(resolvedPanelMode)}
            </span>
            <span className="text-ink/25">·</span>
            <span
              className={
                meta?.difficulty === 'impossible'
                  ? 'font-semibold text-vermilion'
                  : 'text-ink-muted'
              }
            >
              Mode: {(meta?.difficulty || 'normal').toUpperCase()}
            </span>
          </div>
        </div>

        {/* HERO SCORE & STAMP ROW */}
        <section className="grid grid-cols-1 items-end gap-10 border-b border-ink/15 py-10 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <p className="font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
              {meta?.lecturer?.departmentLabel || 'MB II Oral Viva'}
            </p>
            <h1 className="mt-2 font-display text-4xl leading-[0.98] tracking-[-0.025em] text-ink sm:text-5xl">
              {meta?.slide?.title || 'Oral Examination Debrief'}
            </h1>

            <dl className="mt-6 grid grid-cols-1 gap-x-8 gap-y-2.5 text-sm sm:grid-cols-2">
              <div>
                <dt className="font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                  Candidate
                </dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {studentName || 'MB II Candidate'}
                </dd>
              </div>
              <div>
                <dt className="font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                  {resolvedPanelMode === 'external'
                    ? 'UI Slide Author'
                    : externalDisplayName
                    ? 'Internal Chair (UI)'
                    : 'Presiding Examiner'}
                </dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {meta?.lecturer?.name}
                </dd>
              </div>
              {externalDisplayName && (
                <div className="sm:col-span-2">
                  <dt className="font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                    {resolvedPanelMode === 'external'
                      ? 'Presiding External Examiner'
                      : 'Visiting External Examiner'}
                  </dt>
                  <dd className="mt-0.5 text-ink">
                    <span className="font-medium">{externalDisplayName}</span>
                    {externalInstitution && (
                      <span className="text-ink-muted"> · {externalInstitution}</span>
                    )}
                  </dd>
                </div>
              )}
              <div className="sm:col-span-2">
                <dt className="font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                  Lecture Deck
                </dt>
                <dd className="mt-0.5 font-mono text-xs text-ink-muted">
                  {meta?.slide?.sourceFile || meta?.slide?.block}
                </dd>
              </div>
            </dl>
          </div>

          <div className="border-t border-ink/15 pt-6 lg:col-span-5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-10">
            <div className="flex flex-wrap items-end justify-between gap-6 lg:justify-end">
              <div>
                <div className="font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
                  Composite Mark
                </div>
                <div className="mt-1 font-display text-7xl leading-none tabular-nums text-ink sm:text-[5.25rem]">
                  {score}
                  <span className="text-3xl text-ink-faint"> / 100</span>
                </div>
              </div>

              <motion.div
                initial={{ scale: 1.5, opacity: 0, rotate: -10 }}
                animate={{ scale: 1, opacity: 1, rotate: -3 }}
                transition={{ delay: 0.2, type: 'spring', stiffness: 260, damping: 20 }}
                className={`exam-stamp px-4 py-2 font-mono text-xs font-semibold ${stampColor(
                  band,
                  score
                )}`}
              >
                {band}
              </motion.div>
            </div>

            {scoreCapNotice && (
              <div className="mt-4 border-l-2 border-vermilion pl-3 font-mono text-[11px] leading-snug text-vermilion">
                {scoreCapNotice}
              </div>
            )}
          </div>
        </section>

        {/* JOINT PANEL DELIBERATION (DUAL EXAMINERS) OR SINGLE EXAMINER VERDICT */}
        {hasDualDeliberation ? (
          <section className="border-b border-ink/15 py-10">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div className="font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
                Joint Panel Deliberation
              </div>
              {consensusNote && (
                <div className="font-mono text-[11px] text-ink-muted">
                  {consensusNote}
                </div>
              )}
            </div>

            <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-2 lg:gap-0 lg:divide-x lg:divide-ink/15">
              {/* Internal UI Examiner Signed Remark */}
              <div className="lg:pr-8">
                <div className="font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                  Internal Examiner · University of Ibadan
                </div>
                <blockquote className="mt-3 border-l-2 border-ink pl-5 font-editorial text-xl italic leading-[1.45] text-ink">
                  &ldquo;{internalDelib?.remark || report?.verdict}&rdquo;
                </blockquote>
                <div className="mt-3 pl-5 font-mono text-[11px] text-ink-muted">
                  — {internalDelib?.name || meta?.lecturer?.name}
                  {internalDelib?.title
                    ? ` · ${internalDelib.title}`
                    : meta?.lecturer?.hallRoom
                    ? ` (${meta.lecturer.hallRoom})`
                    : ''}
                </div>
              </div>

              {/* Visiting External Examiner Signed Remark */}
              <div className="border-t border-ink/15 pt-8 lg:border-t-0 lg:pt-0 lg:pl-8">
                <div className="font-mono text-[10px] tracking-[0.12em] text-vermilion uppercase">
                  Visiting External Examiner
                </div>
                <blockquote className="mt-3 border-l-2 border-vermilion pl-5 font-editorial text-xl italic leading-[1.45] text-ink">
                  &ldquo;{externalDelib?.remark}&rdquo;
                </blockquote>
                <div className="mt-3 pl-5 font-mono text-[11px] text-ink-muted">
                  — {externalDisplayName || externalDelib?.name}
                  {externalInstitution ? ` · ${externalInstitution}` : ''}
                </div>
              </div>
            </div>
          </section>
        ) : isSoloExternal ? (
          <section className="border-b border-ink/15 py-10">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div className="font-mono text-[10px] tracking-[0.14em] text-vermilion uppercase">
                Visiting External Examiner&apos;s Verdict
              </div>
              {consensusNote && (
                <div className="font-mono text-[11px] text-ink-muted">
                  {consensusNote}
                </div>
              )}
            </div>
            <blockquote className="mt-4 max-w-4xl border-l-2 border-vermilion pl-6 font-editorial text-2xl italic leading-[1.45] text-ink sm:text-[1.7rem]">
              &ldquo;{externalDelib.remark || report?.verdict}&rdquo;
            </blockquote>
            <div className="mt-4 pl-6 font-mono text-[11px] text-ink-faint">
              — {externalDisplayName || externalDelib.name}
              {externalInstitution ? ` (${externalInstitution})` : ''}
            </div>
          </section>
        ) : (
          report?.verdict && (
            <section className="border-b border-ink/15 py-10">
              <div className="font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
                Examiner&apos;s Verbatim Verdict
              </div>
              <blockquote className="mt-4 max-w-4xl border-l-2 border-ink pl-6 font-editorial text-2xl italic leading-[1.45] text-ink sm:text-[1.7rem]">
                &ldquo;{report.verdict}&rdquo;
              </blockquote>
              <div className="mt-4 pl-6 font-mono text-[11px] text-ink-faint">
                — {meta?.lecturer?.name} ({meta?.lecturer?.hallRoom})
              </div>
            </section>
          )
        )}

        {/* CLINICAL SAFETY & RED-FLAG AUDIT */}
        {hasRedFlagAuditField && (
          <section className="border-b border-ink/15 py-10">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
                  Patient-Killer Gate
                </p>
                <h2 className="mt-1 font-display text-3xl text-ink">
                  Clinical Safety &amp; Red-Flag Audit
                </h2>
              </div>
              <span
                className={`font-mono text-xs tabular-nums ${
                  redFlagsAudit.length === 0 ? 'text-sage' : 'text-vermilion'
                }`}
              >
                {redFlagsAudit.length === 0
                  ? '0 traps triggered'
                  : `${redFlagsAudit.length} ${
                      redFlagsAudit.length === 1 ? 'trap' : 'traps'
                    } triggered`}
              </span>
            </div>

            {redFlagsAudit.length === 0 ? (
              <div className="mt-5 border-l-2 border-sage pl-4 py-1 text-sm font-medium text-sage">
                Clinical Safety Clear — Zero patient-killer traps triggered
              </div>
            ) : (
              <div className="mt-6 space-y-6">
                {redFlagsAudit.map((rf) => (
                  <div key={rf.id} className="border-l-2 border-vermilion pl-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 font-mono text-[10px] tracking-[0.1em] uppercase">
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
                        {rf.recovered
                          ? 'Recovered'
                          : 'Unrecovered — Score Cap Applied'}
                      </span>
                    </div>

                    <div className="mt-1.5 font-display text-2xl leading-snug text-ink">
                      {rf.label}
                    </div>

                    {rf.correctionNote && (
                      <p className="mt-2 text-sm leading-relaxed text-ink">
                        <span className="font-mono text-[10px] font-semibold tracking-[0.1em] text-ink uppercase">
                          Safe Protocol:{' '}
                        </span>
                        {rf.correctionNote}
                      </p>
                    )}

                    {rf.scoreCapApplied && (
                      <p className="mt-1.5 font-mono text-[11px] text-vermilion">
                        {rf.scoreCapApplied}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* VIVA TRAJECTORY SPARKLINE (SINGLE-STROKE SWISS CHART) */}
        {trajectory.length > 0 && (
          <section className="grid grid-cols-1 gap-8 border-b border-ink/15 py-10 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <p className="font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
                Adaptive Arc
              </p>
              <h2 className="mt-1 font-display text-3xl text-ink">
                Viva Trajectory
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                Turn-by-turn ability estimate (&theta;) plotted against Nigerian MB II
                Pass (50%) and Distinction (70%) thresholds across examiner seats.
              </p>
            </div>
            <div className="lg:col-span-8">
              <VivaTrajectorySparkline trajectory={trajectory} />
            </div>
          </section>
        )}

        {/* SWISS HORIZONTAL COMPETENCY BAR CHART */}
        <section className="grid grid-cols-1 gap-12 border-b border-ink/15 py-12 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <p className="font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
              Marking Rubric
            </p>
            <h2 className="mt-1 font-display text-3xl text-ink">
              {axes.length > 5 ? 'Competency Breakdown' : 'Five-Axis Breakdown'}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              Scored against your spoken defence, mechanistic reasoning, clinical
              safety, and poise under cross-examination.
            </p>
          </div>

          <div className="space-y-5 lg:col-span-8">
            {axes.map((a) => (
              <div key={a.key}>
                <div className="flex items-baseline justify-between gap-4">
                  <span className="text-sm font-medium text-ink">{a.label}</span>
                  <span className="font-mono text-xs font-medium tabular-nums text-ink">
                    {a.score}%
                  </span>
                </div>
                <div className="mt-2 h-2 w-full bg-paper-alt">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${a.score}%` }}
                    transition={{ duration: 0.7, ease: EASE }}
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

        {/* TWO-COLUMN AUDIT: FACTS DEFENDED / PARTIALLY MENTIONED VS EXPOSED GAPS */}
        <section className="border-b border-ink/15 py-12">
          {factMastery.hasAudit && (
            <div className="mb-8 flex flex-wrap items-baseline gap-x-6 gap-y-2 border-b border-ink/15 pb-3 font-mono text-[11px] tracking-[0.08em] uppercase tabular-nums">
              <span className="text-ink-faint">Slide Fact Audit</span>
              <span className="text-sage">
                Defended: {factMastery.defendedCount}
              </span>
              <span className="text-ink-muted">
                Partially Mentioned: {factMastery.partialCount}
              </span>
              <span className="text-vermilion">
                Exposed Gaps: {factMastery.missedCount}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-12 lg:grid-cols-2">
            {/* Column 1: Facts Defended (+ Partially Mentioned if present) */}
            <div>
              <div className="flex items-baseline justify-between border-b border-ink/15 pb-3">
                <h2 className="font-display text-3xl text-ink">Facts Defended</h2>
                <span className="font-mono text-xs tabular-nums text-sage">
                  {factMastery.defendedItems.length} verified
                </span>
              </div>

              {factMastery.defendedItems.length > 0 ? (
                <ul className="mt-6 space-y-5">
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
                <p className="mt-6 font-editorial text-base italic text-ink-muted">
                  No core slide facts were fully defended aloud during this sitting.
                </p>
              )}

              {factMastery.partialItems.length > 0 && (
                <div className="mt-8 border-t border-ink/15 pt-6">
                  <div className="flex items-baseline justify-between">
                    <h3 className="font-display text-2xl text-ink">
                      Partially Mentioned
                    </h3>
                    <span className="font-mono text-xs tabular-nums text-ink-muted">
                      {factMastery.partialItems.length} partial
                    </span>
                  </div>
                  <ul className="mt-4 space-y-4">
                    {factMastery.partialItems.map((item, idx) => {
                      const isStr = typeof item === 'string';
                      return (
                        <li key={idx} className="border-l-2 border-ink/35 pl-4">
                          <p className="text-sm font-medium leading-relaxed text-ink">
                            {isStr ? item : item.fact || item.text || ''}
                          </p>
                          {!isStr && item.modelAnswer && (
                            <p className="mt-1.5 font-editorial text-[14px] leading-relaxed text-ink-muted">
                              <span className="font-mono text-[10px] font-medium tracking-[0.08em] text-ink uppercase">
                                Complete Anchor:{' '}
                              </span>
                              {item.modelAnswer}
                            </p>
                          )}
                          {!isStr && item.slideCitation && (
                            <div className="mt-1 font-mono text-[10px] text-ink-faint">
                              Slide: {item.slideCitation}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>

            {/* Column 2: Exposed Gaps & Unsealed Model Answers */}
            <div>
              <div className="flex items-baseline justify-between border-b border-ink/15 pb-3">
                <h2 className="font-display text-3xl text-ink">
                  Exposed Gaps &amp; Model Answers
                </h2>
                <span className="font-mono text-xs tabular-nums text-vermilion">
                  {factMastery.missedItems.length} unsealed
                </span>
              </div>

              {factMastery.missedItems.length > 0 ? (
                <div className="mt-6 space-y-6">
                  {factMastery.missedItems.map((item, idx) => {
                    const isStr = typeof item === 'string';
                    return (
                      <div key={idx} className="border-l-2 border-vermilion pl-4">
                        <div className="text-sm font-semibold text-ink">
                          {isStr ? item : item.fact || item.gap || 'Missed clinical concept'}
                        </div>
                        {!isStr && item.modelAnswer && (
                          <p className="mt-2 font-editorial text-[15px] leading-relaxed text-ink-muted">
                            <span className="font-mono text-[10px] font-medium tracking-[0.1em] text-ink uppercase">
                              Model Answer:{' '}
                            </span>
                            {item.modelAnswer}
                          </p>
                        )}
                        {!isStr && item.slideCitation && (
                          <div className="mt-1.5 font-mono text-[10px] text-ink-faint">
                            Slide: {item.slideCitation}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-6 font-editorial text-base italic text-sage">
                  No core slide concepts were left unaddressed.
                </p>
              )}
            </div>
          </div>
        </section>

        {/* DISTINCTION TRAPS + KEY FORMULAS & CUTOFFS */}
        {(traps.length > 0 || formulas.length > 0) && (
          <section className="grid grid-cols-1 gap-12 border-b border-ink/15 py-12 lg:grid-cols-2">
            {traps.length > 0 && (
              <div>
                <h2 className="border-b border-ink/15 pb-3 font-display text-3xl text-ink">
                  Distinction Traps Encountered
                </h2>
                <ul className="mt-6 divide-y divide-ink/10">
                  {traps.map((t, idx) => {
                    const isStr = typeof t === 'string';
                    const status = isStr ? '' : (t.status || '').toLowerCase();
                    return (
                      <li key={idx} className="py-4 first:pt-0">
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
              </div>
            )}

            {formulas.length > 0 && (
              <div>
                <h2 className="border-b border-ink/15 pb-3 font-display text-3xl text-ink">
                  Key Formulas &amp; Cutoffs
                </h2>
                <ul className="mt-6 space-y-3">
                  {formulas.map((f, idx) => (
                    <li
                      key={idx}
                      className="bg-paper-alt px-4 py-3 font-mono text-xs leading-relaxed text-ink"
                    >
                      {f}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {/* TURN-BY-TURN SOCRATIC DISSECTION */}
        {turns.length > 0 && (
          <section className="border-b border-ink/15 py-12">
            <div className="flex items-baseline justify-between pb-6">
              <h2 className="font-display text-3xl text-ink">
                Turn-by-Turn Socratic Dissection
              </h2>
              <span className="font-mono text-xs tabular-nums text-ink-faint">
                {turns.length} exchanges
              </span>
            </div>

            <div className="divide-y divide-ink/15 border-y border-ink/15">
              {turns.map((t, idx) => {
                const open = expandedTurn === idx;
                return (
                  <div key={idx}>
                    <button
                      type="button"
                      onClick={() => setExpandedTurn(open ? -1 : idx)}
                      aria-expanded={open}
                      className="flex w-full items-baseline justify-between gap-4 py-4 text-left transition-colors hover:bg-paper-alt/65 sm:px-2"
                    >
                      <div className="flex min-w-0 items-baseline gap-4">
                        <span className="shrink-0 font-mono text-xs tabular-nums text-ink-faint">
                          {String(t.turnNumber ?? t.turn ?? idx + 1).padStart(2, '0')}
                        </span>
                        <span className="truncate font-editorial text-lg text-ink">
                          {t.examinerQuestion || t.question || 'Examiner prompt'}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        {t.activeSpeaker && (
                          <span
                            className={`hidden font-mono text-[10px] tracking-[0.08em] uppercase md:inline ${
                              t.activeSpeaker === 'external'
                                ? 'text-vermilion'
                                : 'text-ink-faint'
                            }`}
                          >
                            {t.activeSpeaker === 'external' ? 'External' : 'UI'}
                          </span>
                        )}
                        {(t.redFlagId || t.redFlag) && (
                          <span className="font-mono text-[10px] font-semibold tracking-[0.08em] text-vermilion uppercase">
                            Red Flag
                          </span>
                        )}
                        {(t.moveLabel || t.move) && (
                          <span className="hidden font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase sm:inline">
                            {t.moveLabel || t.move}
                          </span>
                        )}
                        {open ? (
                          <ChevronUp className="h-4 w-4 text-ink-muted" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-ink-faint" />
                        )}
                      </div>
                    </button>

                    {open && (
                      <div className="space-y-4 bg-paper-alt/55 px-4 py-5 sm:pl-12">
                        {t.examinerQuestion && (
                          <div>
                            <div className="font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                              Examiner Question
                            </div>
                            <p className="mt-1 font-editorial text-lg text-ink">
                              &ldquo;{t.examinerQuestion}&rdquo;
                            </p>
                          </div>
                        )}
                        {t.studentAnswer && (
                          <div>
                            <div className="font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                              Your Response
                            </div>
                            <p className="mt-1 text-sm leading-relaxed text-ink">
                              {t.studentAnswer}
                            </p>
                          </div>
                        )}
                        {(t.note || t.critique || t.feedback) && (
                          <p className="border-l-2 border-ink pl-3 text-sm leading-relaxed text-ink-muted">
                            <strong className="font-mono text-[10px] uppercase text-ink">
                              Margin Note:{' '}
                            </strong>
                            {t.note || t.critique || t.feedback}
                          </p>
                        )}
                        {t.idealPivot && (
                          <p className="border-l-2 border-sage pl-3 text-sm leading-relaxed text-ink">
                            <strong className="font-mono text-[10px] uppercase text-sage">
                              Distinction Pivot:{' '}
                            </strong>
                            {t.idealPivot}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* NEXT STUDY QUESTIONS */}
        {followUps.length > 0 && (
          <section className="border-b border-ink/15 py-12">
            <h2 className="font-display text-3xl text-ink">Next Study Questions</h2>
            <ol className="mt-6 space-y-3 pl-5">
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

        {/* CRISP ACTION BAR */}
        <div className="mt-10 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                playExamBell(meta?.difficulty || 'normal', soundEnabled);
                onReExamine();
              }}
              className="inline-flex items-center gap-2 bg-ink px-5 py-3 text-sm font-medium text-paper transition-colors hover:bg-vermilion"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Re-Examine This Slide</span>
            </button>

            {meta?.difficulty !== 'impossible' && (
              <button
                type="button"
                onClick={() => {
                  playExamBell('impossible', soundEnabled);
                  onEscalateImpossible();
                }}
                className="inline-flex items-center gap-2 bg-vermilion px-5 py-3 text-sm font-medium text-paper transition-colors hover:bg-vermilion-dark"
              >
                <Flame className="h-4 w-4" />
                <span>Attempt in Impossible</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={handleExportTxt}
              className="inline-flex items-center gap-2 border border-ink/25 px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:border-ink"
            >
              <Download className="h-4 w-4" />
              <span>Download Transcript (.txt)</span>
            </button>

            <button
              type="button"
              onClick={onReturnBoard}
              className="inline-flex items-center gap-1.5 border-b border-ink/40 pb-0.5 text-sm font-medium text-ink transition-colors hover:border-vermilion hover:text-vermilion"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Back to Board</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
