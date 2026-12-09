import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowRight, Mic, ShieldAlert, Sliders, Sparkles, Activity } from 'lucide-react';
import {
  AnatomicalPlate,
  ArterialOscilloscope,
  LiveECGMonitor,
} from './AnatomicalPlates.jsx';
import { playExamBell } from '../utils/soundscape.js';

const ATMOSPHERES = [
  {
    id: 'normal',
    roman: 'I',
    label: 'NORMAL',
    subtitle: 'Pass Table · Guided Socratic',
    bpm: 72,
    stress: 20,
    turns: '6 Turns',
    accentClass: 'text-brass-300 border-brass-400/50 bg-brass-500/10',
    quote:
      '"Good morning, candidate. Take a breath, examine the anion gap on your sheet, and tell me — from first biochemical principles — what process could be consuming bicarbonate here?"',
    examiner: 'Senior Examiner · Chemical Pathology, UCH Ibadan',
    brief:
      'Foundational mechanisms, crisp definitions, and classic slide classifications. Warmer pacing with foundational scaffolding when you hesitate — yet never handing over the answer.',
    motif: 'heart',
  },
  {
    id: 'hard',
    roman: 'II',
    label: 'HARD',
    subtitle: 'Panel Viva · Clinical Pressure',
    bpm: 94,
    stress: 54,
    turns: '8 Turns',
    accentClass: 'text-brass-300 border-brass-300/70 bg-brass-500/15',
    quote:
      '"You called it microcytic hypochromic — every 300-level student can recite that phrase. Look at the ferritin and RDW in front of you. Why does that single value dismantle your iron-deficiency hypothesis?"',
    examiner: 'Consultant Haematologist · Pathology Museum Table II',
    brief:
      'Vignette-first cross-examination. Vague buzzwords are immediately dissected, lab discrepancies are weaponized, and mechanistic precision is demanded across turns.',
    motif: 'erythrocyte',
  },
  {
    id: 'impossible',
    roman: 'III',
    label: 'IMPOSSIBLE',
    subtitle: 'Impossible · No Mercy',
    bpm: 124,
    stress: 88,
    turns: '9 Turns',
    accentClass: 'text-arterial-400 border-arterial-500/75 bg-arterial-900/35',
    quote:
      '"Interesting. Suppose I grant you your mechanism — then explain why giving propranolol first in this phaeochromocytoma precipitates an alpha-mediated hypertensive catastrophe, and quote the exact receptor kinetics."',
    examiner: 'Distinction Panel Chair · Pharmacology Viva Bench I',
    brief:
      'Relentless UI MB II Distinction-table interrogation. Opens on edge-case paradoxes from your slides, plays devil’s advocate even when you are right, and tests poise under surgical scrutiny.',
    motif: 'helix',
  },
];

const LADDER_RUNGS = [
  {
    step: '01',
    key: 'clarifying',
    name: 'Clarifying',
    latin: 'EXPLICATIO',
    desc: 'Surfaces unexamined assumptions behind clinical buzzwords.',
    sample: '"You said beta-blockers reduce mortality — which exact receptor pathway and haemodynamic change are you invoking?"',
  },
  {
    step: '02',
    key: 'probing',
    name: 'Probing',
    latin: 'INVESTIGATIO',
    desc: 'Drills into pathophysiology, cellular morphology, or biochemical kinetics.',
    sample: '"Walk me down to the proximal convoluted tubule — what happens to tubular sodium handling once aldosterone escapes?"',
  },
  {
    step: '03',
    key: 'connecting',
    name: 'Connecting',
    latin: 'NEXUS',
    desc: 'Bridges Chemical Pathology, Histopathology, Haematology, Microbiology & Pharmacology.',
    sample: '"How does that peripheral blood film morphology explain the renal histology pot sitting on Table III?"',
  },
  {
    step: '04',
    key: 'counter',
    name: 'Counter-Premise',
    latin: 'CONTRADICTIO',
    desc: 'Exposes contradictions without ever handing you the correction.',
    sample: '"If your diagnosis were pure haemolysis, why is the corrected reticulocyte index sitting at 0.4%?"',
  },
  {
    step: '05',
    key: 'hypothetical',
    name: 'Hypothetical',
    latin: 'CASUS CLINICUS',
    desc: 'Mutates the ward scenario to test therapeutic judgment and contraindications.',
    sample: '"Now the patient turns out to be 14 weeks pregnant with G6PD deficiency — what cascade unfolds if you keep that prescription?"',
  },
];

export default function FoyerLanding({
  stats,
  onEnterBoard,
  onQuickStartMode,
  onOpenCalibration,
  soundEnabled,
}) {
  const [previewMode, setPreviewMode] = useState('normal');
  const [activeRung, setActiveRung] = useState(0);
  const [hoverEnergy, setHoverEnergy] = useState(0);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });

  const currentAtmo =
    ATMOSPHERES.find((a) => a.id === previewMode) || ATMOSPHERES[0];
  const isImpossible = previewMode === 'impossible';

  const handleHeroPointerMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    setParallax({ x: nx * 12, y: ny * 10 });
  };

  const tickerItems = [
    '5 UI MB II DEPARTMENTS',
    `${stats?.totalLecturers || 18} CONSULTANT EXAMINERS`,
    `${stats?.totalSlides || 50}+ LECTURE SLIDE DECKS`,
    'SOCRATIC INTERROGATION PROTOCOL',
    'ZERO SPOILERS · DEFEND ALOUD',
    'NORMAL · HARD · IMPOSSIBLE',
    'UNIVERSITY OF IBADAN · COLLEGE OF MEDICINE',
  ];

  return (
    <div
      className={`relative min-h-[calc(100vh-3.5rem)] transition-all duration-700 ${
        isImpossible
          ? 'theatre-impossible'
          : previewMode === 'hard'
          ? 'theatre-hard'
          : 'theatre-normal'
      }`}
    >
      {/* SECTION I: MONUMENTAL EDITORIAL HERO */}
      <section
        onMouseMove={handleHeroPointerMove}
        onMouseLeave={() => {
          setParallax({ x: 0, y: 0 });
          setHoverEnergy(0);
        }}
        className="relative mx-auto max-w-[1440px] px-4 pt-10 pb-16 sm:px-6 lg:px-8 lg:pt-16 lg:pb-24"
      >
        {/* Top Archival Ledger Strip */}
        <div className="mb-10 flex flex-wrap items-center justify-between gap-4 border-b border-brass-500/20 pb-3 font-mono text-[10px] tracking-[0.24em] text-vellum-400 uppercase">
          <div className="flex items-center gap-3">
            <span className="whitespace-nowrap text-brass-300">FOLIO I</span>
            <span className="text-brass-600/50">·</span>
            <span>UNIVERSITY OF IBADAN · COLLEGE OF MEDICINE</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-vellum-500">SESSION 2K25</span>
            <span className="text-brass-600/50">·</span>
            <span className={isImpossible ? 'text-arterial-400' : 'text-brass-300'}>
              ORAL EXAMINATION HALL
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-10">
          {/* Left Editorial Typographic Column (7 cols) */}
          <div className="lg:col-span-7">
            <motion.p
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6 }}
              className="mb-4 inline-flex items-center gap-2.5 border border-brass-500/25 bg-obsidian-900/70 px-3 py-1 font-mono text-[10px] tracking-[0.24em] text-brass-300 uppercase"
            >
              <Mic className="h-3 w-3 text-arterial-400" />
              Voice-First Socratic Oral Viva Engine
            </motion.p>

            <motion.h1
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.75, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
              className="font-serif text-5xl font-light leading-[0.96] tracking-[-0.02em] text-vellum-50 sm:text-6xl xl:text-[5.25rem]"
            >
              The Oral{' '}
              <span className="italic font-normal text-brass-300">
                Examination
              </span>{' '}
              Hall.
              <span className="mt-2 block font-serif text-3xl font-light italic text-vellum-300/90 sm:text-4xl xl:text-5xl">
                Defend your medicine aloud.
              </span>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.75, delay: 0.18 }}
              className="mt-7 max-w-xl text-sm leading-relaxed text-vellum-300/85 sm:text-base"
            >
              Step before simulated University of Ibadan MB II consultants grounded
              strictly in your real lecture slides. Speak your defence into a live
              clinical examination chamber where the examiner probes mechanisms,
              spotlights lab anomalies, and{' '}
              <span className="text-vellum-100 underline decoration-brass-500/50 underline-offset-4">
                never hands you an answer until the final autopsy sheet.
              </span>
            </motion.p>

            {/* Primary Sculptural Actions */}
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.28 }}
              className="mt-9 flex flex-wrap items-center gap-4"
            >
              <button
                type="button"
                onClick={() => {
                  playExamBell(previewMode, soundEnabled);
                  onEnterBoard();
                }}
                className={`group relative inline-flex items-center gap-3 px-7 py-4 font-mono text-xs font-medium tracking-[0.22em] uppercase transition-all duration-300 ${
                  isImpossible
                    ? 'border border-arterial-400/80 bg-arterial-600/90 text-vellum-50 shadow-arterial hover:bg-arterial-500'
                    : 'border border-brass-300/70 bg-brass-500/15 text-brass-300 shadow-brass hover:bg-brass-500 hover:text-obsidian-950'
                }`}
              >
                <span>Enter the Examination Hall</span>
                <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" />
              </button>

              <button
                type="button"
                onClick={onOpenCalibration}
                className="inline-flex items-center gap-2.5 border border-brass-500/25 bg-obsidian-900/70 px-5 py-4 font-mono text-xs tracking-[0.18em] text-vellum-300 uppercase transition hover:border-brass-400/60 hover:text-vellum-50"
              >
                <Sliders className="h-3.5 w-3.5 text-brass-400" />
                Voice Studio & API
              </button>
            </motion.div>

            {/* Archival Disciplines Micro-Index */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.8, delay: 0.4 }}
              className="mt-12 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-brass-500/20 pt-6 sm:grid-cols-5"
            >
              {[
                { code: 'I', name: 'Chem Path' },
                { code: 'II', name: 'Haematology' },
                { code: 'III', name: 'Histopath' },
                { code: 'IV', name: 'Micro & Imm' },
                { code: 'V', name: 'Pharmacology' },
              ].map((d) => (
                <div key={d.code} className="flex flex-col">
                  <span className="font-mono text-[10px] tracking-[0.2em] text-brass-400/80">
                    PANEL {d.code}
                  </span>
                  <span className="mt-0.5 font-serif text-base text-vellum-200">
                    {d.name}
                  </span>
                </div>
              ))}
            </motion.div>
          </div>

          {/* Right Copperplate Anatomical Plate + Interactive Arterial Oscilloscope (5 cols) */}
          <div className="lg:col-span-5">
            <div
              onMouseEnter={() => setHoverEnergy(0.75)}
              onMouseLeave={() => setHoverEnergy(0)}
              onClick={() => {
                setHoverEnergy((prev) => (prev > 0.5 ? 0.2 : 1));
                playExamBell(previewMode, soundEnabled);
              }}
              className={`corner-brackets relative cursor-pointer overflow-hidden p-6 transition-colors duration-500 sm:p-8 ${
                isImpossible
                  ? 'plaque-surface-impossible corner-brackets-crimson'
                  : 'plaque-surface'
              }`}
            >
              {/* Top Specimen Header */}
              <div className="mb-4 flex items-center justify-between font-mono text-[10px] tracking-[0.2em] text-vellum-400 uppercase">
                <span>SPECIMEN PLATE · LIVE VOICE</span>
                <span className={isImpossible ? 'text-arterial-400' : 'text-brass-300'}>
                  {currentAtmo.label}
                </span>
              </div>

              {/* Layered Copperplate Linework + 60fps Oscilloscope */}
              <div className="relative flex aspect-square items-center justify-center">
                <div
                  className="pointer-events-none absolute inset-4 text-brass-300/35 transition-transform duration-300 ease-out"
                  style={{
                    transform: `translate3d(${parallax.x}px, ${parallax.y}px, 0)`,
                  }}
                >
                  <AnatomicalPlate
                    key={currentAtmo.motif}
                    motif={currentAtmo.motif}
                    accentColor={isImpossible ? '#F04458' : '#C49A4C'}
                    showCaption={false}
                  />
                </div>

                <div className="relative z-10 flex items-center justify-center">
                  <ArterialOscilloscope
                    state={hoverEnergy > 0.3 ? 'speaking' : 'idle'}
                    difficulty={previewMode}
                    stressIndex={currentAtmo.stress}
                    interactiveEnergy={hoverEnergy}
                    size={268}
                  />
                </div>
              </div>

              {/* Bottom Plate Telemetry Bar */}
              <div className="mt-4 flex items-center justify-between border-t border-brass-500/20 pt-4">
                <LiveECGMonitor
                  bpm={currentAtmo.bpm}
                  mode={previewMode}
                  stressIndex={currentAtmo.stress}
                  width={136}
                  height={32}
                />
                <div className="text-right font-mono">
                  <div className="text-[10px] tracking-[0.18em] text-brass-300 uppercase">
                    TAP TO RING BELL
                  </div>
                  <div className="mt-0.5 text-[10px] text-vellum-500">
                    Hover to excite arterial wave
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* EDITORIAL TELEMETRY TICKER */}
      <div className="overflow-hidden border-y border-brass-500/20 bg-obsidian-900/75 py-2.5">
        <div className="ticker-track">
          {[...tickerItems, ...tickerItems].map((item, idx) => (
            <span
              key={idx}
              className="mx-6 inline-flex items-center gap-6 font-mono text-[10px] tracking-[0.26em] text-vellum-300/80 uppercase"
            >
              <span>{item}</span>
              <span className="h-1 w-1 rotate-45 bg-brass-400/70" />
            </span>
          ))}
        </div>
      </div>

      {/* SECTION II: THREE ATMOSPHERES OF EXAMINATION */}
      <section className="mx-auto max-w-[1440px] px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="mb-10 flex flex-col justify-between gap-6 border-b border-brass-500/20 pb-6 md:flex-row md:items-end">
          <div>
            <span className="font-mono text-[10px] tracking-[0.26em] text-brass-400 uppercase">
              FOLIO II · CALIBRATED EXAMINATION PRESSURE
            </span>
            <h2 className="mt-2 font-serif text-4xl font-light text-vellum-50 sm:text-5xl">
              Three Atmospheres of{' '}
              <span className="italic text-brass-300">Examination</span>
            </h2>
          </div>
          <p className="max-w-md text-xs leading-relaxed text-vellum-400 sm:text-sm">
            Select an atmosphere below to preview how the chamber lighting, cardiac
            telemetry, and examiner hostility transform from guided pass table to{' '}
            <span className="text-arterial-400 font-medium">IMPOSSIBLE</span>.
          </p>
        </div>

        {/* Mode Switcher Bar */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {ATMOSPHERES.map((atmo) => {
            const active = atmo.id === previewMode;
            const imp = atmo.id === 'impossible';
            return (
              <button
                key={atmo.id}
                type="button"
                onClick={() => setPreviewMode(atmo.id)}
                className={`group relative flex flex-col items-start border p-5 text-left transition-all duration-300 ${
                  active
                    ? imp
                      ? 'border-arterial-500/75 bg-arterial-900/30 shadow-arterial'
                      : 'border-brass-300/70 bg-obsidian-800/90 shadow-brass'
                    : 'border-brass-500/18 bg-obsidian-900/55 hover:border-brass-500/40'
                }`}
              >
                <div className="flex w-full items-center justify-between font-mono text-[10px] tracking-[0.22em] uppercase">
                  <span className={imp ? 'text-arterial-400' : 'text-brass-400'}>
                    TIER {atmo.roman}
                  </span>
                  <span className="text-vellum-500">{atmo.bpm} BPM</span>
                </div>
                <div
                  className={`mt-2 font-serif text-3xl font-medium tracking-wide ${
                    imp
                      ? active
                        ? 'text-arterial-400'
                        : 'text-arterial-400/80'
                      : 'text-vellum-100'
                  }`}
                >
                  {atmo.label}
                </div>
                <div className="mt-1 font-mono text-[10px] tracking-[0.16em] text-vellum-400 uppercase">
                  {atmo.subtitle}
                </div>
              </button>
            );
          })}
        </div>

        {/* Live Atmospheric Preview Plaque */}
        <AnimatePresence mode="wait">
          <motion.div
            key={currentAtmo.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.35 }}
            className={`mt-5 grid grid-cols-1 gap-8 p-6 sm:p-8 lg:grid-cols-12 ${
              isImpossible ? 'plaque-surface-impossible' : 'plaque-surface'
            }`}
          >
            <div className="lg:col-span-8">
              <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] tracking-[0.2em] uppercase">
                <span className={`border px-2.5 py-0.5 ${currentAtmo.accentClass}`}>
                  {currentAtmo.label} MODE
                </span>
                <span className="text-vellum-400">{currentAtmo.turns}</span>
                <span className="text-brass-600/50">·</span>
                <span className="text-vellum-400">
                  STRESS INDEX {currentAtmo.stress}%
                </span>
              </div>

              <blockquote className="mt-6 font-serif text-2xl font-light italic leading-snug text-vellum-100 sm:text-3xl">
                {currentAtmo.quote}
              </blockquote>

              <div className="mt-4 font-mono text-[11px] tracking-[0.14em] text-brass-300/80 uppercase">
                — {currentAtmo.examiner}
              </div>

              <p className="mt-5 max-w-2xl text-sm leading-relaxed text-vellum-300/80">
                {currentAtmo.brief}
              </p>
            </div>

            <div className="flex flex-col justify-between border-t border-brass-500/20 pt-6 lg:col-span-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
              <div>
                <div className="mb-3 flex items-center gap-2 font-mono text-[10px] tracking-[0.22em] text-vellum-400 uppercase">
                  <Activity className="h-3.5 w-3.5 text-arterial-400" />
                  Live Telemetry Signature
                </div>
                <LiveECGMonitor
                  bpm={currentAtmo.bpm}
                  mode={currentAtmo.id}
                  stressIndex={currentAtmo.stress}
                  width={220}
                  height={44}
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  playExamBell(currentAtmo.id, soundEnabled);
                  onQuickStartMode(currentAtmo.id);
                }}
                className={`mt-6 inline-flex w-full items-center justify-center gap-2 border px-5 py-3.5 font-mono text-xs tracking-[0.2em] uppercase transition ${
                  isImpossible
                    ? 'border-arterial-400 bg-arterial-600/85 text-vellum-50 hover:bg-arterial-500'
                    : 'border-brass-400/60 bg-brass-500/15 text-brass-300 hover:bg-brass-500 hover:text-obsidian-950'
                }`}
              >
                <span>Select Panel in {currentAtmo.label}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </motion.div>
        </AnimatePresence>
      </section>

      <div className={isImpossible ? 'editorial-rule-crimson' : 'editorial-rule'} />

      {/* SECTION III: THE SOCRATIC INTERROGATION LADDER */}
      <section className="mx-auto max-w-[1440px] px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
          {/* Left Manifesto */}
          <div className="lg:col-span-5">
            <span className="font-mono text-[10px] tracking-[0.26em] text-brass-400 uppercase">
              FOLIO III · THE SOCRATIC PROTOCOL
            </span>
            <h2 className="mt-2 font-serif text-4xl font-light text-vellum-50 sm:text-5xl">
              Zero Handouts.{' '}
              <span className="italic text-brass-300">Pure Interrogation.</span>
            </h2>
            <p className="mt-5 text-sm leading-relaxed text-vellum-300/85">
              Ordinary AI study bots collapse the moment you stumble — dumping a
              bulleted textbook paragraph that creates the illusion of competence.
              In a real UCH viva, hesitation triggers sharper probing.
            </p>

            <div className="mt-8 space-y-3 border-t border-brass-500/20 pt-6">
              <div className="flex items-start gap-3 border border-arterial-500/25 bg-arterial-900/15 p-4">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-arterial-400" />
                <div>
                  <div className="font-mono text-[10px] tracking-[0.2em] text-arterial-400 uppercase">
                    STRICT ANTI-SPOILER RULE
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-vellum-300/80">
                    Even if you say &ldquo;I don&rsquo;t know&rdquo; or ask for the
                    answer, your examiner simplifies into foundational first
                    principles — never revealing the model answer until the
                    Post-Viva Autopsy Sheet.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 border border-brass-500/20 bg-obsidian-900/70 p-4">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-brass-300" />
                <div>
                  <div className="font-mono text-[10px] tracking-[0.2em] text-brass-300 uppercase">
                    SLIDE-GROUNDED EXHIBITS
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-vellum-300/80">
                    Every station places a genuine clinical biochemistry panel,
                    blood film, histopathology pot, microbiology culture, or
                    prescription chart directly on your examination desk.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Right Interactive 5-Rung Socratic Ladder */}
          <div className="lg:col-span-7">
            <div className="divide-y divide-brass-500/20 border border-brass-500/20 bg-obsidian-900/65">
              {LADDER_RUNGS.map((rung, idx) => {
                const open = activeRung === idx;
                return (
                  <button
                    key={rung.key}
                    type="button"
                    onClick={() => setActiveRung(idx)}
                    className={`block w-full p-5 text-left transition-colors ${
                      open ? 'bg-obsidian-800/85' : 'hover:bg-obsidian-850/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-baseline gap-4">
                        <span className="font-mono text-xs text-brass-400">
                          {rung.step}
                        </span>
                        <span className="font-serif text-2xl font-medium text-vellum-100">
                          {rung.name}
                        </span>
                        <span className="hidden font-mono text-[10px] tracking-[0.22em] text-vellum-500 uppercase sm:inline">
                          {rung.latin}
                        </span>
                      </div>
                      <span
                        className={`h-2 w-2 rotate-45 border transition-colors ${
                          open
                            ? 'border-brass-300 bg-brass-300'
                            : 'border-brass-500/40 bg-transparent'
                        }`}
                      />
                    </div>

                    <p className="mt-2 pl-8 text-xs text-vellum-400 sm:text-sm">
                      {rung.desc}
                    </p>

                    <AnimatePresence initial={false}>
                      {open && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.25 }}
                          className="overflow-hidden"
                        >
                          <div className="mt-3 ml-8 border-l-2 border-brass-400/60 bg-obsidian-950/60 px-4 py-3 font-serif text-base italic text-vellum-100 sm:text-lg">
                            {rung.sample}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* FOOTER COLOPHON */}
      <footer className="border-t border-brass-500/20 bg-obsidian-950/90">
        <div className="mx-auto flex max-w-[1440px] flex-col items-center justify-between gap-6 px-4 py-10 sm:flex-row sm:px-6 lg:px-8">
          <div>
            <div className="font-serif text-2xl text-vellum-100">
              Ready to take your seat at the viva table?
            </div>
            <div className="mt-1 font-mono text-[10px] tracking-[0.2em] text-vellum-500 uppercase">
              WORKS ON DESKTOP, MOBILE PWA & WINDOWS NATIVE WRAPPER
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              playExamBell(previewMode, soundEnabled);
              onEnterBoard();
            }}
            className="inline-flex items-center gap-3 border border-brass-300/70 bg-brass-500/15 px-6 py-3.5 font-mono text-xs tracking-[0.22em] text-brass-300 uppercase transition hover:bg-brass-500 hover:text-obsidian-950"
          >
            Enter Examination Board
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </footer>
    </div>
  );
}
