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

const AXIS_DEFS = [
  { key: 'recallAccuracy', label: 'Recall Accuracy' },
  { key: 'mechanisticDepth', label: 'Mechanistic Depth' },
  { key: 'clinicalReasoning', label: 'Clinical Reasoning' },
  { key: 'poiseUnderPressure', label: 'Poise Under Pressure' },
  { key: 'synthesis', label: 'Synthesis' },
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

  const handleExportTxt = () => {
    const lines = [
      'UNIVERSITY OF IBADAN · COLLEGE OF MEDICINE · MB II ORAL EXAMINATION MARK SHEET',
      '==============================================================================',
      `Candidate: ${studentName || 'MB II Candidate'}`,
      `Examiner: ${meta?.lecturer?.name || 'UI Consultant'} (${meta?.lecturer?.departmentLabel || ''})`,
      `Slide Deck: ${meta?.slide?.title || ''} [${meta?.slide?.sourceFile || ''}]`,
      `Difficulty: ${(meta?.difficulty || 'normal').toUpperCase()}`,
      `Composite Score: ${score}/100 · Band: ${band}`,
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
                  Presiding Examiner
                </dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {meta?.lecturer?.name}
                </dd>
              </div>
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

          <div className="flex flex-wrap items-end justify-between gap-6 border-t border-ink/15 pt-6 lg:col-span-5 lg:justify-end lg:border-t-0 lg:border-l lg:pt-0 lg:pl-10">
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
        </section>

        {/* EXAMINER VERBATIM VERDICT */}
        {report?.verdict && (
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
        )}

        {/* 5-ROW SWISS HORIZONTAL COMPETENCY BAR CHART */}
        <section className="grid grid-cols-1 gap-12 border-b border-ink/15 py-12 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <p className="font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
              Marking Rubric
            </p>
            <h2 className="mt-1 font-display text-3xl text-ink">
              Five-Axis Breakdown
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              Scored against your spoken defence, mechanistic reasoning, and poise
              under cross-examination.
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

        {/* TWO-COLUMN AUDIT: FACTS DEFENDED VS EXPOSED GAPS & UNSEALED MODEL ANSWERS */}
        <section className="grid grid-cols-1 gap-12 border-b border-ink/15 py-12 lg:grid-cols-2">
          {/* Column 1: Facts Defended */}
          <div>
            <div className="flex items-baseline justify-between border-b border-ink/15 pb-3">
              <h2 className="font-display text-3xl text-ink">Facts Defended</h2>
              <span className="font-mono text-xs tabular-nums text-sage">
                {factsNailed.length} verified
              </span>
            </div>

            {factsNailed.length > 0 ? (
              <ul className="mt-6 space-y-5">
                {factsNailed.map((item, idx) => {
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
          </div>

          {/* Column 2: Exposed Gaps & Unsealed Model Answers */}
          <div>
            <div className="flex items-baseline justify-between border-b border-ink/15 pb-3">
              <h2 className="font-display text-3xl text-ink">
                Exposed Gaps &amp; Model Answers
              </h2>
              <span className="font-mono text-xs tabular-nums text-vermilion">
                {factsMissed.length} unsealed
              </span>
            </div>

            {factsMissed.length > 0 ? (
              <div className="mt-6 space-y-6">
                {factsMissed.map((item, idx) => {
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
