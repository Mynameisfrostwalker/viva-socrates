import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  BookOpen,
  RotateCcw,
  Flame,
  ArrowLeft,
  Download,
  ChevronDown,
  ChevronUp,
  HelpCircle,
} from 'lucide-react';
import { playStampThud, playExamBell } from '../utils/soundscape.js';

const AXIS_DEFS = [
  { key: 'recallAccuracy', label: 'Recall Accuracy', short: 'Recall' },
  { key: 'mechanisticDepth', label: 'Mechanistic Depth', short: 'Mechanism' },
  { key: 'clinicalReasoning', label: 'Clinical Reasoning', short: 'Reasoning' },
  { key: 'poiseUnderPressure', label: 'Poise Under Pressure', short: 'Poise' },
  { key: 'synthesis', label: 'Synthesis', short: 'Synthesis' },
];

function extractCompetencies(raw) {
  if (!raw) {
    return AXIS_DEFS.map((a) => ({ ...a, score: 50 }));
  }
  return AXIS_DEFS.map((a) => {
    let val = raw[a.key];
    if (typeof val === 'object' && val !== null) {
      val = val.score ?? val.value ?? 50;
    }
    const num = Number.isFinite(Number(val)) ? Math.max(0, Math.min(100, Number(val))) : 50;
    return { ...a, score: Math.round(num) };
  });
}

function bandVisual(band = '', score = 50) {
  const b = `${band}`.toLowerCase();
  if (b.includes('distinction') || score >= 70) {
    return {
      color: 'text-brass-300 border-brass-300 bg-brass-500/15',
      accent: '#E2C687',
    };
  }
  if (b.includes('credit') || b.includes('upper') || score >= 60) {
    return {
      color: 'text-formalin-400 border-formalin-400 bg-formalin-500/15',
      accent: '#82A896',
    };
  }
  if (b.includes('pass') || score >= 50) {
    return {
      color: 'text-vellum-200 border-vellum-300/70 bg-obsidian-800',
      accent: '#E5DCCB',
    };
  }
  return {
    color: 'text-arterial-400 border-arterial-500 bg-arterial-900/30',
    accent: '#F04458',
  };
}

function CompetencyRadar({ axes, accentColor }) {
  const size = 260;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 88;
  const count = axes.length;

  const pointAt = (idx, pct) => {
    const angle = -Math.PI / 2 + (idx / count) * Math.PI * 2;
    const r = (pct / 100) * maxR;
    return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
  };

  const gridRings = [25, 50, 75, 100];
  const polyPoints = axes.map((a, i) => pointAt(i, a.score).join(',')).join(' ');

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="mx-auto w-full max-w-[260px]">
      {gridRings.map((pct) => (
        <polygon
          key={pct}
          points={axes.map((_, i) => pointAt(i, pct).join(',')).join(' ')}
          fill="none"
          stroke="rgba(196,154,76,0.18)"
          strokeWidth="0.8"
          strokeDasharray={pct === 100 ? undefined : '2 3'}
        />
      ))}

      {axes.map((_, i) => {
        const [x, y] = pointAt(i, 100);
        return (
          <line
            key={i}
            x1={cx}
            y1={cy}
            x2={x}
            y2={y}
            stroke="rgba(196,154,76,0.18)"
            strokeWidth="0.8"
          />
        );
      })}

      <motion.polygon
        initial={{ opacity: 0, scale: 0.5 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        style={{ transformOrigin: `${cx}px ${cy}px` }}
        points={polyPoints}
        fill={accentColor}
        fillOpacity="0.18"
        stroke={accentColor}
        strokeWidth="1.8"
      />

      {axes.map((a, i) => {
        const [px, py] = pointAt(i, a.score);
        const [lx, ly] = pointAt(i, 122);
        return (
          <g key={a.key}>
            <circle cx={px} cy={py} r="3.2" fill={accentColor} />
            <text
              x={lx}
              y={ly}
              textAnchor="middle"
              dominantBaseline="middle"
              fill="#D2C5AD"
              fontSize="9"
              fontFamily="JetBrains Mono, monospace"
            >
              {a.short.toUpperCase()}
            </text>
          </g>
        );
      })}
    </svg>
  );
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
  const [expandedTurn, setExpandedTurn] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => playStampThud(soundEnabled), 380);
    return () => clearTimeout(t);
  }, [soundEnabled]);

  const score = Math.round(Number(report?.overallScore ?? 0));
  const band = report?.band || 'Pass';
  const style = bandVisual(band, score);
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

  const handleExportTxt = () => {
    const lines = [
      'UNIVERSITY OF IBADAN · COLLEGE OF MEDICINE · MB II ORAL VIVA AUTOPSY SHEET',
      '========================================================================',
      `Candidate: ${studentName || 'MB II Candidate'}`,
      `Examiner: ${meta?.lecturer?.name || 'UI Consultant'} (${meta?.lecturer?.departmentLabel || ''})`,
      `Slide Deck: ${meta?.slide?.title || ''} [${meta?.slide?.sourceFile || ''}]`,
      `Atmosphere: ${(meta?.difficulty || 'normal').toUpperCase()}`,
      `Overall Score: ${score}/100 · Band: ${band}`,
      '',
      'EXAMINER VERDICT:',
      report?.verdict || '',
      '',
      'COMPETENCY PROFILE:',
      ...axes.map((a) => `  - ${a.label}: ${a.score}%`),
      '',
      'FACTS DEFENDED:',
      ...(factsNailed.length
        ? factsNailed.map((f) => `  [+] ${typeof f === 'string' ? f : f.fact || f.text || ''}`)
        : ['  (None recorded)']),
      '',
      'EXPOSED GAPS & MODEL DISTINCTION ANSWERS:',
      ...(factsMissed.length
        ? factsMissed.map((m) =>
            typeof m === 'string'
              ? `  [!] ${m}`
              : `  [!] ${m.fact || m.gap || ''}\n      Model Answer: ${m.modelAnswer || ''}\n      Slide: ${m.slideCitation || ''}`
          )
        : ['  (No major gaps recorded)']),
      '',
      'KEY FORMULAS & CUTOFFS TO MEMORIZE:',
      ...formulas.map((f) => `  * ${f}`),
      '',
      'INDEPENDENT FOLLOW-UP QUESTIONS:',
      ...followUps.map((q, i) => `  ${i + 1}. ${q}`),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `viva-autopsy-${meta?.slide?.id || 'report'}-${score}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-[calc(100vh-3.5rem)] theatre-normal pb-20">
      <div className="mx-auto max-w-[1280px] px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
        {/* ARCHIVAL DOCKET HEADER */}
        <div className="corner-brackets plaque-surface p-6 sm:p-9">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-brass-500/20 pb-4 font-mono text-[10px] tracking-[0.22em] text-vellum-400 uppercase">
            <span>UNIVERSITY OF IBADAN · MB II ORAL EXAMINATION DOCKET</span>
            <span>
              DIFFICULTY:{' '}
              <strong
                className={
                  meta?.difficulty === 'impossible'
                    ? 'text-arterial-400'
                    : 'text-brass-300'
                }
              >
                {(meta?.difficulty || 'normal').toUpperCase()}
              </strong>
            </span>
          </div>

          <div className="mt-7 grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
            {/* Left Dossier Details */}
            <div className="lg:col-span-7">
              <div className="font-mono text-[10px] tracking-[0.22em] text-brass-400 uppercase">
                POST-VIVA AUTOPSY &amp; MARKING SHEET
              </div>
              <h1 className="mt-2 font-serif text-4xl font-light text-vellum-50 sm:text-5xl">
                {meta?.slide?.title || 'Oral Examination Debrief'}
              </h1>

              <div className="mt-4 grid grid-cols-1 gap-2 font-mono text-xs text-vellum-300 sm:grid-cols-2">
                <div>
                  <span className="text-vellum-500">CANDIDATE: </span>
                  {studentName || 'MB II Candidate'}
                </div>
                <div>
                  <span className="text-vellum-500">EXAMINER: </span>
                  {meta?.lecturer?.name}
                </div>
                <div>
                  <span className="text-vellum-500">DEPARTMENT: </span>
                  {meta?.lecturer?.departmentLabel}
                </div>
                <div className="truncate">
                  <span className="text-vellum-500">SLIDE: </span>
                  {meta?.slide?.sourceFile || meta?.slide?.block}
                </div>
              </div>
            </div>

            {/* Right Animated Band Stamp + Monumental Score */}
            <div className="flex flex-col items-start justify-between gap-4 border-t border-brass-500/20 pt-6 sm:flex-row sm:items-center lg:col-span-5 lg:justify-end lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
              <div>
                <div className="font-mono text-[10px] tracking-[0.22em] text-vellum-500 uppercase">
                  COMPOSITE MARK
                </div>
                <div className="font-serif text-6xl font-light leading-none text-vellum-50 sm:text-7xl">
                  {score}
                  <span className="text-2xl text-vellum-500">/100</span>
                </div>
              </div>

              <motion.div
                initial={{ scale: 1.75, opacity: 0, rotate: -14 }}
                animate={{ scale: 1, opacity: 1, rotate: -4 }}
                transition={{
                  delay: 0.25,
                  type: 'spring',
                  stiffness: 260,
                  damping: 18,
                }}
                className={`exam-stamp px-4 py-2.5 text-center font-mono text-xs font-semibold ${style.color}`}
              >
                {band}
              </motion.div>
            </div>
          </div>

          {/* Examiner's Signed Verdict */}
          {report?.verdict && (
            <div className="mt-7 border-t border-brass-500/20 pt-6">
              <div className="font-mono text-[10px] tracking-[0.22em] text-brass-400 uppercase">
                EXAMINER&apos;S VERBATIM VERDICT
              </div>
              <blockquote className="mt-2 font-serif text-xl italic leading-relaxed text-vellum-100 sm:text-2xl">
                &ldquo;{report.verdict}&rdquo;
              </blockquote>
              <div className="mt-2 font-mono text-[10px] tracking-[0.18em] text-vellum-500 uppercase">
                — SIGNED, {meta?.lecturer?.name} ({meta?.lecturer?.hallRoom})
              </div>
            </div>
          )}
        </div>

        {/* 5-AXIS COMPETENCY PROFILE + KEY FORMULAS */}
        <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Radar + Bars (7 cols) */}
          <div className="border border-brass-500/20 bg-obsidian-900/70 p-6 lg:col-span-7">
            <div className="mb-5 font-mono text-[10px] tracking-[0.22em] text-brass-400 uppercase">
              FIVE-AXIS CLINICAL COMPETENCY DISSECTION
            </div>
            <div className="grid grid-cols-1 items-center gap-6 sm:grid-cols-12">
              <div className="sm:col-span-5">
                <CompetencyRadar axes={axes} accentColor={style.accent} />
              </div>
              <div className="space-y-3.5 sm:col-span-7">
                {axes.map((a) => (
                  <div key={a.key}>
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="text-vellum-200">{a.label}</span>
                      <span className="tabular-nums text-brass-300">{a.score}%</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full bg-obsidian-800">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${a.score}%` }}
                        transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
                        className={`h-full ${
                          a.score >= 70
                            ? 'bg-formalin-400'
                            : a.score >= 50
                            ? 'bg-brass-400'
                            : 'bg-arterial-500'
                        }`}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Key Formulas & Cutoffs Reference Plaque (5 cols) */}
          <div className="border border-brass-500/20 bg-obsidian-900/70 p-6 lg:col-span-5">
            <div className="mb-4 flex items-center gap-2 font-mono text-[10px] tracking-[0.22em] text-brass-400 uppercase">
              <BookOpen className="h-3.5 w-3.5" />
              HIGH-YIELD FORMULAS, CUTOFFS &amp; RULES
            </div>
            {formulas.length > 0 ? (
              <ul className="space-y-2.5">
                {formulas.map((f, idx) => (
                  <li
                    key={idx}
                    className="border-l-2 border-brass-400/60 bg-obsidian-950/75 px-3.5 py-2.5 font-mono text-xs leading-relaxed text-vellum-100"
                  >
                    {f}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-vellum-500">
                Review the slide-grounded gaps below for high-yield values from this deck.
              </p>
            )}

            {traps.length > 0 && (
              <div className="mt-6 border-t border-brass-500/18 pt-4">
                <div className="mb-2.5 flex items-center gap-2 font-mono text-[10px] tracking-[0.2em] text-arterial-400 uppercase">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  DISTINCTION TRAPS ENCOUNTERED
                </div>
                <ul className="space-y-2.5">
                  {traps.map((t, idx) => {
                    const isStr = typeof t === 'string';
                    const status = isStr ? '' : (t.status || '').toLowerCase();
                    const statusBadge =
                      status === 'defended'
                        ? 'border-formalin-400/50 bg-formalin-500/15 text-formalin-400'
                        : status === 'exposed'
                        ? 'border-arterial-500/50 bg-arterial-900/35 text-arterial-400'
                        : 'border-brass-500/30 bg-obsidian-900 text-vellum-400';
                    return (
                      <li
                        key={idx}
                        className="border border-arterial-500/25 bg-arterial-900/15 px-3 py-2.5 text-xs leading-relaxed text-vellum-200"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-medium text-vellum-100">
                            {isStr ? t : t.trap || t.description || ''}
                          </span>
                          {status && (
                            <span
                              className={`shrink-0 border px-1.5 py-0.5 font-mono text-[9px] tracking-[0.14em] uppercase ${statusBadge}`}
                            >
                              {status}
                            </span>
                          )}
                        </div>
                        {!isStr && t.distinctionInsight && (
                          <p className="mt-1.5 text-[11px] leading-relaxed text-vellum-400">
                            {t.distinctionInsight}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        </div>

        {/* SLIDE-FACT AUDIT: DEFENDED VS EXPOSED GAPS (MODEL ANSWERS NOW REVEALED!) */}
        <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Column 1: Facts Defended */}
          <div className="border border-formalin-500/30 bg-obsidian-900/70 p-6">
            <div className="mb-4 flex items-center justify-between font-mono text-[10px] tracking-[0.22em] text-formalin-400 uppercase">
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4" />
                FACTS DEFENDED ({factsNailed.length})
              </span>
              <span>VERIFIED</span>
            </div>
            {factsNailed.length > 0 ? (
              <ul className="space-y-3">
                {factsNailed.map((item, idx) => {
                  const isStr = typeof item === 'string';
                  return (
                    <li
                      key={idx}
                      className="border-l-2 border-formalin-400/70 bg-formalin-500/8 px-4 py-3 text-xs leading-relaxed text-vellum-100"
                    >
                      <div>{isStr ? item : item.fact || item.text || ''}</div>
                      {!isStr && item.evidence && (
                        <div className="mt-1.5 font-mono text-[10px] text-formalin-400/90">
                          Evidence: {item.evidence}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="py-4 text-xs italic text-vellum-500">
                Few core slide mechanisms were explicitly nailed aloud during this sitting.
              </p>
            )}
          </div>

          {/* Column 2: Exposed Gaps & Distinction Model Answers */}
          <div className="border border-arterial-500/35 bg-obsidian-900/70 p-6">
            <div className="mb-4 flex items-center justify-between font-mono text-[10px] tracking-[0.22em] text-arterial-400 uppercase">
              <span className="inline-flex items-center gap-2">
                <XCircle className="h-4 w-4" />
                EXPOSED GAPS &amp; MODEL ANSWERS ({factsMissed.length})
              </span>
              <span>NOW UNSEALED</span>
            </div>
            {factsMissed.length > 0 ? (
              <div className="space-y-4">
                {factsMissed.map((item, idx) => {
                  const isStr = typeof item === 'string';
                  return (
                    <div
                      key={idx}
                      className="border border-arterial-500/25 bg-obsidian-950/80 p-4"
                    >
                      <div className="text-xs font-semibold text-vellum-100">
                        {isStr ? item : item.fact || item.gap || 'Missed Clinical Concept'}
                      </div>
                      {!isStr && item.modelAnswer && (
                        <p className="mt-2 border-l-2 border-brass-400/60 pl-3 text-xs leading-relaxed text-vellum-200">
                          <span className="font-mono text-[9px] tracking-[0.16em] text-brass-300 uppercase">
                            DISTINCTION ANSWER:{' '}
                          </span>
                          {item.modelAnswer}
                        </p>
                      )}
                      {!isStr && item.slideCitation && (
                        <div className="mt-2 font-mono text-[10px] text-vellum-500">
                          Source: {item.slideCitation}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="py-4 text-xs italic text-formalin-400">
                Remarkable — no core slide facts were left unaddressed.
              </p>
            )}
          </div>
        </div>

        {/* ANNOTATED SOCRATIC TURN REPLAY */}
        {turns.length > 0 && (
          <div className="mt-8 border border-brass-500/20 bg-obsidian-900/70 p-6">
            <div className="mb-4 font-mono text-[10px] tracking-[0.22em] text-brass-400 uppercase">
              ANNOTATED SOCRATIC TURN DISSECTION ({turns.length} EXCHANGES)
            </div>
            <div className="divide-y divide-brass-500/15 border border-brass-500/15">
              {turns.map((t, idx) => {
                const open = expandedTurn === idx;
                return (
                  <div key={idx} className="bg-obsidian-950/55">
                    <button
                      type="button"
                      onClick={() => setExpandedTurn(open ? -1 : idx)}
                      className="flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left hover:bg-obsidian-900/70"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="font-mono text-[10px] text-brass-400">
                          TURN {t.turnNumber ?? t.turn ?? idx + 1}
                        </span>
                        {(t.moveLabel || t.move) && (
                          <span className="border border-brass-500/25 px-1.5 py-0.5 font-mono text-[9px] text-vellum-400 uppercase">
                            {t.moveLabel || t.move}
                          </span>
                        )}
                        <span className="truncate font-serif text-base text-vellum-100">
                          {t.examinerQuestion || t.question || 'Examiner prompt'}
                        </span>
                      </div>
                      {open ? (
                        <ChevronUp className="h-4 w-4 shrink-0 text-brass-400" />
                      ) : (
                        <ChevronDown className="h-4 w-4 shrink-0 text-vellum-500" />
                      )}
                    </button>
                    {open && (
                      <div className="space-y-3 border-t border-brass-500/12 px-4 py-4 text-xs">
                        {t.examinerQuestion && (
                          <div>
                            <div className="font-mono text-[9px] tracking-[0.18em] text-brass-400 uppercase">
                              EXAMINER PROMPT
                            </div>
                            <p className="mt-1 font-serif text-base text-vellum-100">
                              &ldquo;{t.examinerQuestion}&rdquo;
                            </p>
                          </div>
                        )}
                        {t.studentAnswer && (
                          <div>
                            <div className="font-mono text-[9px] tracking-[0.18em] text-formalin-400 uppercase">
                              YOUR DEFENCE
                            </div>
                            <p className="mt-1 text-vellum-200">{t.studentAnswer}</p>
                          </div>
                        )}
                        {(t.note || t.critique || t.feedback) && (
                          <div className="border-l-2 border-brass-400/50 bg-obsidian-900/80 px-3 py-2 text-vellum-300">
                            <span className="font-mono text-[9px] tracking-[0.16em] text-brass-300 uppercase">
                              EXAMINER MARGIN NOTE:{' '}
                            </span>
                            {t.note || t.critique || t.feedback}
                          </div>
                        )}
                        {t.idealPivot && (
                          <div className="border-l-2 border-formalin-400/55 bg-formalin-500/10 px-3 py-2 text-vellum-200">
                            <span className="font-mono text-[9px] tracking-[0.16em] text-formalin-400 uppercase">
                              DISTINCTION PIVOT:{' '}
                            </span>
                            {t.idealPivot}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* INDEPENDENT FOLLOW-UP STUDY QUESTIONS */}
        {followUps.length > 0 && (
          <div className="mt-8 border border-brass-500/20 bg-obsidian-900/70 p-6">
            <div className="mb-3 flex items-center gap-2 font-mono text-[10px] tracking-[0.22em] text-brass-400 uppercase">
              <HelpCircle className="h-3.5 w-3.5" />
              INDEPENDENT FOLLOW-UP QUESTIONS FOR NEXT REVISION
            </div>
            <ol className="space-y-2.5 pl-4">
              {followUps.map((q, idx) => (
                <li
                  key={idx}
                  className="list-decimal font-serif text-lg text-vellum-200 pl-1"
                >
                  {q}
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* ACTION BAR */}
        <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-brass-500/20 pt-8">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                playExamBell(meta?.difficulty || 'normal', soundEnabled);
                onReExamine();
              }}
              className="inline-flex items-center gap-2 border border-brass-300/75 bg-brass-500/15 px-5 py-3 font-mono text-xs tracking-[0.18em] text-brass-300 uppercase transition hover:bg-brass-500 hover:text-obsidian-950"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Re-Examine This Slide
            </button>

            {meta?.difficulty !== 'impossible' && (
              <button
                type="button"
                onClick={() => {
                  playExamBell('impossible', soundEnabled);
                  onEscalateImpossible();
                }}
                className="inline-flex items-center gap-2 border border-arterial-400 bg-arterial-600/85 px-5 py-3 font-mono text-xs tracking-[0.18em] text-vellum-50 uppercase shadow-arterial transition hover:bg-arterial-500"
              >
                <Flame className="h-3.5 w-3.5" />
                Escalate to IMPOSSIBLE
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleExportTxt}
              className="inline-flex items-center gap-2 border border-brass-500/25 bg-obsidian-900 px-4 py-3 font-mono text-[11px] tracking-[0.16em] text-vellum-300 uppercase hover:border-brass-400/60 hover:text-vellum-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export Sheet (.txt)
            </button>

            <button
              type="button"
              onClick={onReturnBoard}
              className="inline-flex items-center gap-2 border border-brass-500/30 bg-obsidian-900 px-5 py-3 font-mono text-[11px] tracking-[0.16em] text-vellum-200 uppercase hover:border-brass-300 hover:text-brass-300"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Return to Examination Board
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
