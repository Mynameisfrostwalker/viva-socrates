import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import {
  AnatomicalPlate,
  ArterialOscilloscope,
  LiveECGMonitor,
} from './AnatomicalPlates.jsx';
import { playExamBell } from '../utils/soundscape.js';

const DISCIPLINES = [
  {
    index: '01',
    id: 'chem-path',
    name: 'Chemical Pathology & Immunology',
    defaultExaminers: 5,
    topics: 'Renal, LFTs, Acid-Base, Endocrine, Clinical Immunology',
  },
  {
    index: '02',
    id: 'haematology',
    name: 'Haematology',
    defaultExaminers: 4,
    topics: 'Leukaemias, Enzymopathies, Transfusion, Haemoglobinopathies',
  },
  {
    index: '03',
    id: 'histopathology',
    name: 'Histopathology',
    defaultExaminers: 4,
    topics: 'Neoplasia, Shock, Granulomas, Organ Pathology',
  },
  {
    index: '04',
    id: 'mmp',
    name: 'Medical Microbiology & Parasitology',
    defaultExaminers: 4,
    topics: 'Bacteriology, Virology, Mycology, Parasitology',
  },
  {
    index: '05',
    id: 'pharmacology',
    name: 'Pharmacology',
    defaultExaminers: 4,
    topics: 'ANS, CVS, Endocrine, Antimicrobials, CNS, Toxicology',
  },
];

const DIFFICULTY_LEVELS = [
  {
    id: 'normal',
    label: 'Normal',
    table: 'Pass Table',
    turns: '6 Turns',
    bpm: 72,
    stress: 20,
    quote:
      '"Good morning. Take a breath, read the anion gap on your sheet, and walk me from first principles through what is consuming bicarbonate here."',
    examiner: 'Chemical Pathology & Immunology · UCH Ibadan',
    brief:
      'Foundational mechanisms, clear classifications, and structured clinical pacing. When you pause, the examiner narrows the frame without handing over the answer.',
  },
  {
    id: 'hard',
    label: 'Hard',
    table: 'Panel Viva',
    turns: '8 Turns',
    bpm: 94,
    stress: 54,
    quote:
      '"Every 300-level student can recite microcytic hypochromic. Look at the ferritin and RDW in front of you—why does that single result dismantle your iron-deficiency hypothesis?"',
    examiner: 'Haematology Dual Panel · UI Chair & Visiting External',
    brief:
      'Vignette-first cross-examination alongside a Visiting External Examiner. Vague buzzwords are cut short, lab discrepancies are pressed directly, and cross-disciplinary links are tested across every turn.',
  },
  {
    id: 'impossible',
    label: 'Impossible',
    table: 'No Mercy',
    turns: '9 Turns',
    bpm: 124,
    stress: 88,
    quote:
      '"Suppose I grant your mechanism—then explain why giving propranolol first in this phaeochromocytoma precipitates an alpha-mediated hypertensive crisis, and state the receptor kinetics."',
    examiner: 'Pharmacology Distinction Table · UI Chair & Visiting External',
    brief:
      'Relentless distinction-table interrogation by Internal and Visiting External examiners. Plays devil’s advocate even when you are right and enforces patient-killer clinical safety gates.',
  },
];

const SOCRATIC_STEPS = [
  {
    index: '01',
    title: 'Clarify',
    summary: 'Surfaces unexamined assumptions behind memorized clinical buzzwords.',
    sample:
      '"You said beta-blockers lower mortality—which exact receptor pathway and haemodynamic shift are you invoking?"',
  },
  {
    index: '02',
    title: 'Probe',
    summary: 'Drills down into pathophysiology, cellular morphology, or biochemical kinetics.',
    sample:
      '"Stay in the proximal convoluted tubule—what happens to bicarbonate reabsorption once volume contraction sets in?"',
  },
  {
    index: '03',
    title: 'Connect',
    summary: 'Links Chemical Pathology, Haematology, Histopathology, Microbiology, and Pharmacology.',
    sample:
      '"How does the peripheral blood film on your desk account for the renal specimen pot sitting beside it?"',
  },
  {
    index: '04',
    title: 'Contradict',
    summary: 'Exposes contradictions against your lab exhibit without correcting you directly.',
    sample:
      '"If this were pure peripheral haemolysis, why is the corrected reticulocyte index sitting at 0.4%?"',
  },
  {
    index: '05',
    title: 'Mutate Case',
    summary: 'Alters patient constraints mid-viva to test bedside judgment and contraindications.',
    sample:
      '"Now the patient is 14 weeks pregnant with G6PD deficiency—what cascade follows if you keep that drug?"',
  },
];

const EASE = [0.19, 1, 0.22, 1];

export default function FoyerLanding({
  stats,
  departmentCounts = {},
  onEnterBoard,
  onSelectDepartment,
  onQuickStartMode,
  onRandomViva,
  onOpenCalibration,
  soundEnabled,
}) {
  const [selectedMode, setSelectedMode] = useState('normal');
  const [openStep, setOpenStep] = useState(0);
  const [plateEnergy, setPlateEnergy] = useState(0);

  const activeLevel =
    DIFFICULTY_LEVELS.find((m) => m.id === selectedMode) || DIFFICULTY_LEVELS[0];
  const isImpossible = selectedMode === 'impossible';

  const handlePlateTap = () => {
    setPlateEnergy((prev) => (prev > 0.5 ? 0.15 : 0.95));
    playExamBell(selectedMode, soundEnabled);
  };

  return (
    <div className="bg-paper text-ink">
      {/* SECTION I — EDITORIAL BROADSHEET HERO */}
      <section className="mx-auto max-w-[1360px] px-5 pt-8 pb-20 sm:px-8 lg:px-12 lg:pt-12 lg:pb-28">
        {/* Quiet Hairline Masthead Rule */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/15 pb-3.5 font-mono text-[11px] tracking-[0.08em] text-ink-muted">
          <span>University of Ibadan · MB II Oral Practice</span>
          <span className="tabular-nums text-ink-faint">
            {stats?.totalLecturers || 21} UI Examiners ·{' '}
            {stats?.totalExternalExaminers || 10} Visiting Externals ·{' '}
            {stats?.totalSlides || 56} Slide Decks
          </span>
        </div>

        <div className="mt-12 grid grid-cols-1 items-center gap-14 lg:mt-16 lg:grid-cols-12 lg:gap-12">
          {/* Left Typographic Column */}
          <div className="lg:col-span-7">
            <motion.h1
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, ease: EASE }}
              className="font-display text-[clamp(3.35rem,7.4vw,6.9rem)] leading-[0.94] tracking-[-0.03em] text-ink"
            >
              Speak your medicine,{' '}
              <em className="italic text-vermilion">before the panel does.</em>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.65, delay: 0.12, ease: EASE }}
              className="mt-8 max-w-xl text-base leading-[1.68] text-ink-muted sm:text-[1.0625rem]"
            >
              Practice spoken oral vivas before simulated University of Ibadan consultants
              paired with Visiting External Examiners, grounded strictly in your lecture
              slides. Every answer is probed by the Socratic method with patient-killer
              clinical safety gates—never spoon-fed until the final marking sheet.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.22, ease: EASE }}
              className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-4"
            >
              <button
                type="button"
                onClick={() => {
                  playExamBell('normal', soundEnabled);
                  onEnterBoard();
                }}
                className="group inline-flex items-center gap-3 bg-ink px-7 py-4 text-sm font-medium tracking-[0.02em] text-paper transition-colors duration-200 hover:bg-vermilion"
              >
                <span>Open Examination Board</span>
                <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" />
              </button>

              <button
                type="button"
                onClick={onOpenCalibration}
                className="border-b border-ink/35 pb-0.5 text-sm font-medium text-ink transition-colors hover:border-vermilion hover:text-vermilion"
              >
                Configure Gemini Voice
              </button>
            </motion.div>
          </div>

          {/* Right Open-Air Copperplate Heart & Analog Oscillograph Baseline */}
          <div className="lg:col-span-5">
            <div
              role="button"
              tabIndex={0}
              onClick={handlePlateTap}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handlePlateTap();
                }
              }}
              onMouseEnter={() => setPlateEnergy(0.65)}
              onMouseLeave={() => setPlateEnergy(0)}
              aria-label="Anatomical heart engraving — activate to sound examination bell and excite oscillograph"
              className="group cursor-pointer focus:outline-none"
            >
              <div className="mx-auto w-full max-w-[360px] text-ink">
                <AnatomicalPlate
                  motif="heart"
                  animated
                  accentColor="#B81D24"
                  showCaption={false}
                />
              </div>

              <div className="mt-4">
                <ArterialOscilloscope
                  state={plateEnergy > 0.2 ? 'speaking' : 'idle'}
                  difficulty={selectedMode}
                  stressIndex={activeLevel.stress}
                  interactiveEnergy={plateEnergy}
                  height={62}
                  theme="light"
                />
                <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                  <span>Fig. 01 · Cor et Vasa Coronaria</span>
                  <span className="transition-colors group-hover:text-vermilion">
                    Click to sound bell
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION II — THE FIVE MB II DISCIPLINES (SWISS TYPOGRAPHIC LEDGER) */}
      <section className="border-t border-ink/15 py-20 lg:py-28">
        <div className="mx-auto max-w-[1360px] px-5 sm:px-8 lg:px-12">
          <div className="grid grid-cols-1 items-end gap-4 pb-10 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <p className="font-mono text-[11px] tracking-[0.12em] text-ink-faint uppercase">
                MB II Disciplines
              </p>
              <h2 className="mt-2 font-display text-4xl tracking-[-0.025em] text-ink sm:text-5xl">
                Five departments, grounded in your slides.
              </h2>
            </div>
            <p className="text-sm leading-relaxed text-ink-muted lg:col-span-5 lg:text-right">
              Select any department below to open its examiners and lecture decks directly.
            </p>
          </div>

          <div className="divide-y divide-ink/15 border-y border-ink/15">
            {DISCIPLINES.map((dept) => {
              const count = departmentCounts[dept.id] ?? dept.defaultExaminers;
              return (
                <button
                  key={dept.id}
                  type="button"
                  onClick={() => onSelectDepartment?.(dept.id)}
                  className="group grid w-full grid-cols-12 items-baseline gap-x-4 gap-y-2 py-6 text-left transition-colors duration-200 hover:bg-paper-alt sm:px-3"
                >
                  <span className="col-span-2 font-mono text-xs tabular-nums text-ink-faint transition-colors group-hover:text-vermilion sm:col-span-1">
                    {dept.index}
                  </span>
                  <span className="col-span-10 font-display text-2xl tracking-[-0.015em] text-ink sm:col-span-5 sm:text-[1.85rem]">
                    {dept.name}
                  </span>
                  <span className="col-span-10 col-start-3 text-sm text-ink-muted sm:col-span-5 sm:col-start-auto">
                    <span className="font-mono text-[11px] text-ink">
                      {count} UI · 2 External
                    </span>
                    <span className="mx-2 text-ink/30">·</span>
                    <span>{dept.topics}</span>
                  </span>
                  <span className="hidden justify-end sm:col-span-1 sm:flex">
                    <ArrowRight className="h-4 w-4 text-ink-faint transition-all duration-200 group-hover:translate-x-1 group-hover:text-vermilion" />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* SECTION III — THREE DIFFICULTY LEVELS (INTERACTIVE EDITORIAL SPECIMEN) */}
      <section className="border-t border-ink/15 py-20 lg:py-28">
        <div className="mx-auto max-w-[1360px] px-5 sm:px-8 lg:px-12">
          <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
            <div>
              <p className="font-mono text-[11px] tracking-[0.12em] text-ink-faint uppercase">
                Examination Pressure
              </p>
              <h2 className="mt-2 font-display text-4xl tracking-[-0.025em] text-ink sm:text-5xl">
                Three difficulty levels.
              </h2>
            </div>

            {/* Clean Underline Tab Strip */}
            <div
              role="tablist"
              aria-label="Difficulty levels"
              className="flex items-center gap-8 border-b border-ink/15"
            >
              {DIFFICULTY_LEVELS.map((level) => {
                const active = selectedMode === level.id;
                const imp = level.id === 'impossible';
                return (
                  <button
                    key={level.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSelectedMode(level.id)}
                    className={`relative pb-3 text-sm font-medium transition-colors ${
                      active
                        ? imp
                          ? 'text-vermilion'
                          : 'text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    <span>{level.label}</span>
                    <span className="ml-2 hidden font-mono text-[10px] text-ink-faint sm:inline">
                      {level.table}
                    </span>
                    {active && (
                      <motion.span
                        layoutId="foyer-difficulty-rule"
                        transition={{ duration: 0.28, ease: EASE }}
                        className={`absolute inset-x-0 -bottom-px h-[2px] ${
                          imp ? 'bg-vermilion' : 'bg-ink'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Spacious Asymmetric Specimen Panel — Dramatic Ink Inversion on Impossible */}
          <AnimatePresence mode="wait">
            <motion.div
              key={activeLevel.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.28, ease: EASE }}
              className={`mt-10 grid grid-cols-1 gap-10 p-8 sm:p-12 lg:grid-cols-12 lg:gap-12 ${
                isImpossible
                  ? 'border-l-[3px] border-vermilion-bright bg-chamber text-paper'
                  : 'border-l-2 border-ink bg-paper-alt text-ink'
              }`}
            >
              <div className="lg:col-span-8">
                <div
                  className={`flex flex-wrap items-center gap-3 font-mono text-[11px] tracking-[0.12em] uppercase ${
                    isImpossible ? 'text-paper/60' : 'text-ink-muted'
                  }`}
                >
                  <span
                    className={
                      isImpossible ? 'font-medium text-vermilion-bright' : 'font-medium text-ink'
                    }
                  >
                    {activeLevel.label} · {activeLevel.table}
                  </span>
                  <span>/</span>
                  <span className="tabular-nums">{activeLevel.turns}</span>
                </div>

                <blockquote
                  className={`mt-6 font-editorial text-2xl italic leading-[1.38] sm:text-[1.95rem] ${
                    isImpossible ? 'text-paper' : 'text-ink'
                  }`}
                >
                  {activeLevel.quote}
                </blockquote>

                <div
                  className={`mt-5 font-mono text-[11px] tracking-[0.06em] ${
                    isImpossible ? 'text-paper/55' : 'text-ink-faint'
                  }`}
                >
                  — {activeLevel.examiner}
                </div>

                <p
                  className={`mt-6 max-w-2xl text-sm leading-relaxed ${
                    isImpossible ? 'text-paper/75' : 'text-ink-muted'
                  }`}
                >
                  {activeLevel.brief}
                </p>
              </div>

              <div
                className={`flex flex-col justify-between gap-8 border-t pt-6 lg:col-span-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-10 ${
                  isImpossible ? 'border-paper/15' : 'border-ink/15'
                }`}
              >
                <div>
                  <div
                    className={`font-mono text-[10px] tracking-[0.14em] uppercase ${
                      isImpossible ? 'text-paper/50' : 'text-ink-faint'
                    }`}
                  >
                    Baseline Pacing
                  </div>
                  <div className="mt-4">
                    <LiveECGMonitor
                      bpm={activeLevel.bpm}
                      mode={activeLevel.id}
                      stressIndex={activeLevel.stress}
                      theme={isImpossible ? 'dark' : 'light'}
                      width={168}
                      height={34}
                    />
                  </div>
                  <div
                    className={`mt-4 font-mono text-xs tabular-nums ${
                      isImpossible ? 'text-paper/70' : 'text-ink-muted'
                    }`}
                  >
                    {activeLevel.turns} · Socratic questioning
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    playExamBell(activeLevel.id, soundEnabled);
                    onQuickStartMode(activeLevel.id);
                  }}
                  className={`group inline-flex items-center justify-between px-5 py-3.5 text-sm font-medium transition-colors ${
                    isImpossible
                      ? 'bg-vermilion-bright text-paper hover:bg-vermilion'
                      : 'bg-ink text-paper hover:bg-vermilion'
                  }`}
                >
                  <span>Practice in {activeLevel.label}</span>
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </button>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </section>

      {/* SECTION IV — THE SOCRATIC RULE (2-COLUMN EDITORIAL MANIFESTO) */}
      <section className="border-t border-ink/15 py-20 lg:py-28">
        <div className="mx-auto max-w-[1360px] px-5 sm:px-8 lg:px-12">
          <div className="grid grid-cols-1 gap-14 lg:grid-cols-12">
            {/* Left Sticky Manifesto */}
            <div className="lg:col-span-5 lg:sticky lg:top-28 lg:self-start">
              <p className="font-mono text-[11px] tracking-[0.12em] text-ink-faint uppercase">
                The Socratic Rule
              </p>
              <h2 className="mt-2 font-display text-4xl italic tracking-[-0.025em] text-ink sm:text-5xl">
                Never a direct answer.
              </h2>
              <p className="mt-6 text-base leading-[1.7] text-ink-muted">
                Standard AI chatbots fold the moment you hesitate—printing a clean
                textbook paragraph that feels reassuring while leaving you unprepared
                for a real viva table.
              </p>
              <p className="mt-4 text-base leading-[1.7] text-ink-muted">
                In Viva Socrates, even saying &ldquo;I don&rsquo;t know&rdquo; only
                narrows the question back to first principles. Unsafe bedside calls
                trigger an immediate Visiting External intervention and patient-killer
                safety gate, while model answers stay sealed until the joint marking
                sheet.
              </p>
            </div>

            {/* Right 5 Typographic Rows */}
            <div className="lg:col-span-7">
              <div className="divide-y divide-ink/15 border-y border-ink/15">
                {SOCRATIC_STEPS.map((step, idx) => {
                  const isOpen = openStep === idx;
                  return (
                    <button
                      key={step.index}
                      type="button"
                      onClick={() => setOpenStep(isOpen ? -1 : idx)}
                      aria-expanded={isOpen}
                      className="block w-full py-6 text-left transition-colors hover:bg-paper-alt/65 sm:px-3"
                    >
                      <div className="flex items-baseline justify-between gap-4">
                        <div className="flex items-baseline gap-5">
                          <span
                            className={`font-mono text-xs tabular-nums ${
                              isOpen ? 'text-vermilion' : 'text-ink-faint'
                            }`}
                          >
                            {step.index}
                          </span>
                          <span className="font-display text-3xl tracking-[-0.015em] text-ink">
                            {step.title}
                          </span>
                        </div>
                        <span className="font-mono text-xs text-ink-faint">
                          {isOpen ? '−' : '+'}
                        </span>
                      </div>

                      <p className="mt-2 pl-9 text-sm leading-relaxed text-ink-muted">
                        {step.summary}
                      </p>

                      <AnimatePresence initial={false}>
                        {isOpen && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.24, ease: EASE }}
                            className="overflow-hidden"
                          >
                            <p className="mt-4 ml-9 border-l-2 border-vermilion pl-4 font-editorial text-lg italic leading-relaxed text-ink">
                              {step.sample}
                            </p>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* MINIMAL SINGLE-LINE FOOTER */}
      <footer className="border-t border-ink/15">
        <div className="mx-auto flex max-w-[1360px] flex-col items-start justify-between gap-4 px-5 py-10 sm:flex-row sm:items-center sm:px-8 lg:px-12">
          <div className="font-mono text-[11px] tracking-[0.08em] text-ink-faint">
            Viva Socrates · University of Ibadan College of Medicine · MB II
          </div>
          <button
            type="button"
            onClick={() => {
              playExamBell(selectedMode, soundEnabled);
              if (onRandomViva) {
                onRandomViva(selectedMode);
              } else {
                onEnterBoard();
              }
            }}
            className="group inline-flex items-center gap-2 border-b border-ink pb-0.5 text-sm font-medium text-ink transition-colors hover:border-vermilion hover:text-vermilion"
          >
            <span>Start Random MB II Viva</span>
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
          </button>
        </div>
      </footer>
    </div>
  );
}
