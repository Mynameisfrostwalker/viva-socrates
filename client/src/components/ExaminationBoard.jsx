import React, { useState, useMemo, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  Search,
  Shuffle,
  ArrowRight,
  Mic,
  FileText,
  FlaskConical,
  AlertTriangle,
  History,
  Check,
  Sparkles,
} from 'lucide-react';
import { AnatomicalPlate } from './AnatomicalPlates.jsx';
import { playExamBell } from '../utils/soundscape.js';

const DEPARTMENTS = [
  { id: 'all', roman: 'ALL', label: 'All Panels' },
  { id: 'chem-path', roman: 'I', label: 'Chemical Pathology' },
  { id: 'haematology', roman: 'II', label: 'Haematology' },
  { id: 'histopathology', roman: 'III', label: 'Histopathology' },
  { id: 'mmp', roman: 'IV', label: 'Microbiology & Immunology' },
  { id: 'pharmacology', roman: 'V', label: 'Pharmacology' },
];

const DIFFICULTIES = [
  {
    id: 'normal',
    label: 'Normal',
    sub: 'Pass Table · 6 Turns',
    desc: 'Foundational mechanisms & guided Socratic scaffolding.',
  },
  {
    id: 'hard',
    label: 'Hard',
    sub: 'Panel Viva · 8 Turns',
    desc: 'Clinical vignettes, lab discrepancies & zero tolerance for buzzwords.',
  },
  {
    id: 'impossible',
    label: 'IMPOSSIBLE',
    sub: 'No Mercy · 9 Turns',
    desc: 'Distinction-trap paradoxes, devil’s advocate challenges & high-stress telemetry.',
  },
];

const EXHIBIT_BADGES = {
  lab_panel: 'Clinical Biochemistry Panel',
  blood_film: 'Peripheral Blood Film',
  specimen: 'Pathology Museum Pot',
  microbiology: 'Microbiology & Immunology Bench',
  drug_chart: 'Pharmacology Chart',
};

export default function ExaminationBoard({
  lecturers,
  loading,
  error,
  onRetryLoad,
  initialDifficulty = 'normal',
  studentName,
  onChangeStudentName,
  onSummonExaminer,
  soundEnabled,
  startingViva,
  startError,
  history = [],
}) {
  const [activeDept, setActiveDept] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [difficulty, setDifficulty] = useState(initialDifficulty || 'normal');
  const [selectedLecturerId, setSelectedLecturerId] = useState(null);
  const [selectedSlideId, setSelectedSlideId] = useState(null);

  useEffect(() => {
    if (initialDifficulty) setDifficulty(initialDifficulty);
  }, [initialDifficulty]);

  // Auto-select first lecturer & slide when catalog arrives
  useEffect(() => {
    if (!lecturers?.length) return;
    if (!selectedLecturerId) {
      const first = lecturers[0];
      setSelectedLecturerId(first.id);
      setSelectedSlideId(first.slides?.[0]?.id || null);
    }
  }, [lecturers, selectedLecturerId]);

  const deptCounts = useMemo(() => {
    const counts = { all: lecturers.length };
    lecturers.forEach((l) => {
      counts[l.department] = (counts[l.department] || 0) + 1;
    });
    return counts;
  }, [lecturers]);

  const filteredLecturers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return lecturers.filter((lec) => {
      if (activeDept !== 'all' && lec.department !== activeDept) return false;
      if (!q) return true;
      const hay = [
        lec.name,
        lec.title,
        lec.departmentLabel,
        lec.hallRoom,
        ...(lec.slides || []).flatMap((s) => [
          s.title,
          s.sourceFile,
          s.highYieldTag,
          s.block,
        ]),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [lecturers, activeDept, searchQuery]);

  const selectedLecturer = useMemo(
    () => lecturers.find((l) => l.id === selectedLecturerId) || lecturers[0] || null,
    [lecturers, selectedLecturerId]
  );

  const selectedSlide = useMemo(() => {
    if (!selectedLecturer?.slides?.length) return null;
    return (
      selectedLecturer.slides.find((s) => s.id === selectedSlideId) ||
      selectedLecturer.slides[0]
    );
  }, [selectedLecturer, selectedSlideId]);

  const handleSelectSlide = (lec, slide) => {
    setSelectedLecturerId(lec.id);
    setSelectedSlideId(slide.id);
  };

  const handleSurpriseViva = () => {
    const pool = filteredLecturers.length > 0 ? filteredLecturers : lecturers;
    if (!pool.length) return;
    const randLec = pool[Math.floor(Math.random() * pool.length)];
    const slides = randLec.slides || [];
    if (!slides.length) return;
    const randSlide = slides[Math.floor(Math.random() * slides.length)];
    setSelectedLecturerId(randLec.id);
    setSelectedSlideId(randSlide.id);
    playExamBell(difficulty, soundEnabled);
    onSummonExaminer({
      lecturer: randLec,
      slide: randSlide,
      difficulty,
    });
  };

  const handleSummonClick = () => {
    if (!selectedLecturer || !selectedSlide || startingViva) return;
    playExamBell(difficulty, soundEnabled);
    onSummonExaminer({
      lecturer: selectedLecturer,
      slide: selectedSlide,
      difficulty,
    });
  };

  const isImpossible = difficulty === 'impossible';

  return (
    <div
      className={`min-h-[calc(100vh-3.5rem)] transition-colors duration-700 ${
        isImpossible ? 'theatre-impossible' : 'theatre-normal'
      }`}
    >
      <div className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
        {/* Top Editorial Header */}
        <div className="flex flex-col justify-between gap-6 border-b border-brass-500/20 pb-7 lg:flex-row lg:items-end">
          <div>
            <span className="font-mono text-[10px] tracking-[0.26em] text-brass-400 uppercase">
              FOLIO II · FACULTY REGISTRY & SLIDE INDEX
            </span>
            <h1 className="mt-2 font-serif text-4xl font-light text-vellum-50 sm:text-5xl">
              The Examination{' '}
              <span className="italic text-brass-300">Board</span>
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-vellum-400">
              Choose your UI MB II consultant and exact lecture slide deck, arm your
              difficulty tier, or summon a surprise panel.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Search Input */}
            <div className="relative flex-1 sm:w-72 sm:flex-none">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-brass-400/70" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search lecturer, slide, topic..."
                className="w-full border border-brass-500/25 bg-obsidian-900/90 py-2.5 pl-9 pr-3 text-xs text-vellum-100 placeholder-vellum-500 focus:border-brass-300 focus:outline-none"
              />
            </div>

            {/* Surprise Panel Button */}
            <button
              type="button"
              disabled={loading || !lecturers.length || startingViva}
              onClick={handleSurpriseViva}
              className="inline-flex items-center gap-2 border border-arterial-500/55 bg-arterial-900/25 px-4 py-2.5 font-mono text-[11px] tracking-[0.18em] text-arterial-400 uppercase transition hover:bg-arterial-600 hover:text-vellum-50 disabled:opacity-40"
            >
              <Shuffle className="h-3.5 w-3.5" />
              Random MB II Panel
            </button>
          </div>
        </div>

        {/* Department Filter Tabs */}
        <div className="mt-6 flex flex-wrap items-center gap-2">
          {DEPARTMENTS.map((dept) => {
            const active = activeDept === dept.id;
            const count = deptCounts[dept.id] ?? 0;
            return (
              <button
                key={dept.id}
                type="button"
                onClick={() => setActiveDept(dept.id)}
                className={`inline-flex items-center gap-2 border px-3.5 py-2 font-mono text-[10px] tracking-[0.18em] uppercase transition ${
                  active
                    ? 'border-brass-300/80 bg-brass-500/15 text-brass-300'
                    : 'border-brass-500/18 bg-obsidian-900/60 text-vellum-400 hover:border-brass-500/40 hover:text-vellum-200'
                }`}
              >
                <span className="opacity-65">{dept.roman}</span>
                <span>{dept.label}</span>
                <span className="ml-0.5 text-[9px] opacity-60">({count})</span>
              </button>
            );
          })}
        </div>

        {/* Error / Loading States */}
        {loading && (
          <div className="mt-12 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div
                key={n}
                className="h-64 animate-pulse border border-brass-500/15 bg-obsidian-900/60 p-6"
              />
            ))}
          </div>
        )}

        {!loading && error && (
          <div className="mt-10 border border-arterial-500/40 bg-arterial-900/20 p-6 text-center">
            <AlertTriangle className="mx-auto h-6 w-6 text-arterial-400" />
            <p className="mt-2 font-serif text-xl text-vellum-100">
              Unable to reach the Examination Registry
            </p>
            <p className="mt-1 text-xs text-vellum-400">{error}</p>
            <button
              type="button"
              onClick={onRetryLoad}
              className="mt-4 border border-brass-400/60 px-4 py-2 font-mono text-[11px] tracking-[0.18em] text-brass-300 uppercase hover:bg-brass-500/15"
            >
              Retry Connection
            </button>
          </div>
        )}

        {/* Main 12-Column Split: Lecturer Dossiers + Sticky Station Briefing */}
        {!loading && !error && (
          <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Left: Consultant Dossier Plaques (7 cols) */}
            <div className="space-y-5 lg:col-span-7 xl:col-span-8">
              {filteredLecturers.length === 0 ? (
                <div className="border border-brass-500/20 bg-obsidian-900/50 p-12 text-center">
                  <p className="font-serif text-2xl text-vellum-200">
                    No examiners match &ldquo;{searchQuery}&rdquo;
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setActiveDept('all');
                    }}
                    className="mt-4 font-mono text-[11px] tracking-[0.18em] text-brass-300 underline uppercase"
                  >
                    Reset Registry Filters
                  </button>
                </div>
              ) : (
                filteredLecturers.map((lec) => {
                  const isLecSelected = selectedLecturer?.id === lec.id;
                  const strictness = lec.examinerStyle?.strictness || 7;
                  return (
                    <article
                      key={lec.id}
                      className={`corner-brackets relative overflow-hidden p-5 transition-all duration-300 sm:p-6 ${
                        isLecSelected
                          ? isImpossible
                            ? 'plaque-surface-impossible corner-brackets-crimson'
                            : 'plaque-surface border-brass-300/55 shadow-brass'
                          : 'border border-brass-500/18 bg-obsidian-900/65 hover:border-brass-500/35'
                      }`}
                    >
                      {/* Faint Copperplate Watermark */}
                      <div className="pointer-events-none absolute -right-8 -top-6 h-44 w-44 text-brass-400/[0.08]">
                        <AnatomicalPlate
                          motif={lec.anatomyMotif || 'heart'}
                          animated={false}
                          compact
                          showCaption={false}
                          accentColor="#C49A4C"
                        />
                      </div>

                      {/* Top Dossier Identity Row */}
                      <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
                        <div className="flex items-start gap-4">
                          {/* Engraved Brass Monogram Seal */}
                          <div
                            className={`flex h-12 w-12 shrink-0 items-center justify-center border font-serif text-lg font-semibold tracking-wider ${
                              isLecSelected
                                ? isImpossible
                                  ? 'border-arterial-400/70 bg-arterial-900/40 text-arterial-400'
                                  : 'border-brass-300/70 bg-brass-500/15 text-brass-300'
                                : 'border-brass-500/30 bg-obsidian-950 text-vellum-200'
                            }`}
                          >
                            {lec.monogram || 'UI'}
                          </div>

                          <div>
                            <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] tracking-[0.2em] uppercase">
                              <span className="text-brass-400">
                                {lec.departmentCode || lec.department}
                              </span>
                              <span className="text-brass-600/50">·</span>
                              <span className="text-vellum-400">{lec.hallRoom}</span>
                            </div>
                            <h2 className="mt-1 font-serif text-2xl font-medium text-vellum-50 sm:text-[1.75rem]">
                              {lec.name}
                            </h2>
                            <p className="text-xs text-vellum-400">{lec.title}</p>
                          </div>
                        </div>

                        {/* Strictness Gauge */}
                        <div className="flex flex-col items-end">
                          <span className="font-mono text-[9px] tracking-[0.2em] text-vellum-500 uppercase">
                            STRICTNESS {strictness}/10
                          </span>
                          <div className="mt-1.5 flex gap-0.5">
                            {Array.from({ length: 10 }).map((_, i) => (
                              <span
                                key={i}
                                className={`h-2.5 w-1.5 ${
                                  i < strictness
                                    ? strictness >= 9
                                      ? 'bg-arterial-500'
                                      : 'bg-brass-400'
                                    : 'bg-obsidian-700'
                                }`}
                              />
                            ))}
                          </div>
                          {lec.examinerStyle?.temperament && (
                            <span className="mt-1 font-mono text-[9px] text-vellum-500">
                              {lec.examinerStyle.temperament}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Signature Examiner Quote */}
                      {lec.examinerStyle?.signaturePhrases?.[0] && (
                        <p className="relative z-10 mt-3 border-l border-brass-500/35 pl-3 font-serif text-base italic text-vellum-300/85">
                          &ldquo;{lec.examinerStyle.signaturePhrases[0]}&rdquo;
                        </p>
                      )}

                      {/* Selectable Lecture Slide Ledger */}
                      <div className="relative z-10 mt-5 border-t border-brass-500/18 pt-4">
                        <div className="mb-2.5 flex items-center justify-between font-mono text-[10px] tracking-[0.2em] text-vellum-500 uppercase">
                          <span>LECTURE SLIDE DECKS ({lec.slides?.length || 0})</span>
                          <span>CLICK SLIDE TO ARM STATION</span>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {(lec.slides || []).map((slide) => {
                            const activeSlide =
                              isLecSelected && selectedSlide?.id === slide.id;
                            return (
                              <button
                                key={slide.id}
                                type="button"
                                onClick={() => handleSelectSlide(lec, slide)}
                                className={`group flex flex-col justify-between border p-3 text-left transition ${
                                  activeSlide
                                    ? isImpossible
                                      ? 'border-arterial-400/80 bg-arterial-900/30'
                                      : 'border-brass-300/75 bg-brass-500/12'
                                    : 'border-brass-500/15 bg-obsidian-950/65 hover:border-brass-400/45 hover:bg-obsidian-900/90'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <span className="font-medium text-xs leading-snug text-vellum-100 group-hover:text-vellum-50">
                                    {slide.title}
                                  </span>
                                  {activeSlide && (
                                    <Check
                                      className={`h-3.5 w-3.5 shrink-0 ${
                                        isImpossible ? 'text-arterial-400' : 'text-brass-300'
                                      }`}
                                    />
                                  )}
                                </div>

                                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 font-mono text-[9px] tracking-[0.12em]">
                                  {slide.block && (
                                    <span className="border border-brass-500/20 px-1.5 py-0.5 text-vellum-400 uppercase">
                                      {slide.block}
                                    </span>
                                  )}
                                  {slide.highYieldTag && (
                                    <span className="border border-brass-400/30 bg-brass-500/10 px-1.5 py-0.5 text-brass-300">
                                      {slide.highYieldTag}
                                    </span>
                                  )}
                                </div>

                                {slide.sourceFile && (
                                  <div className="mt-2 flex items-center gap-1.5 truncate font-mono text-[9px] text-vellum-500">
                                    <FileText className="h-2.5 w-2.5 shrink-0 opacity-70" />
                                    <span className="truncate">{slide.sourceFile}</span>
                                  </div>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </div>

            {/* Right: Sticky Station Briefing & Summon Plaque (5 cols) */}
            <aside className="lg:col-span-5 xl:col-span-4">
              <div className="sticky top-[4.25rem] max-h-[calc(100vh-5rem)] space-y-4 overflow-y-auto pr-0.5">
                <div
                  className={`corner-brackets p-5 transition-all duration-500 ${
                    isImpossible
                      ? 'plaque-surface-impossible corner-brackets-crimson'
                      : 'plaque-surface'
                  }`}
                >
                  <div className="flex items-center justify-between border-b border-brass-500/20 pb-2.5 font-mono text-[10px] tracking-[0.22em] uppercase">
                    <span className={isImpossible ? 'text-arterial-400' : 'text-brass-300'}>
                      STATION BRIEFING
                    </span>
                    <span className="text-vellum-500">
                      {selectedLecturer?.departmentCode || 'MB II'}
                    </span>
                  </div>

                  {selectedLecturer && selectedSlide ? (
                    <>
                      <div className="mt-3">
                        <div className="font-mono text-[9px] tracking-[0.18em] text-vellum-500 uppercase">
                          PRESIDING EXAMINER
                        </div>
                        <div className="mt-0.5 font-serif text-2xl font-medium leading-tight text-vellum-50">
                          {selectedLecturer.name}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] text-vellum-400">
                          <span className="inline-flex items-center gap-1">
                            <Mic className="h-3 w-3 text-brass-400" />
                            Voice: {selectedLecturer.voiceProfile?.geminiVoice || 'Natural'}
                          </span>
                          <span className="text-brass-600/50">·</span>
                          <span className="truncate">{selectedLecturer.hallRoom}</span>
                        </div>
                      </div>

                      {/* Armed Slide Details */}
                      <div className="mt-3.5 border border-brass-500/20 bg-obsidian-950/75 p-3.5">
                        <div className="flex items-center justify-between gap-2 font-mono text-[9px] tracking-[0.18em] text-brass-400 uppercase">
                          <span>ARMED LECTURE SLIDE</span>
                          <span>{selectedSlide.block}</span>
                        </div>
                        <div className="mt-1 font-serif text-lg font-medium leading-snug text-vellum-100">
                          {selectedSlide.title}
                        </div>
                        <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-vellum-400">
                          {selectedSlide.summary}
                        </p>
                        {selectedSlide.exhibit?.type && (
                          <div className="mt-2.5 flex items-center gap-1.5 border-t border-brass-500/15 pt-2 font-mono text-[10px] text-formalin-400">
                            <FlaskConical className="h-3 w-3 shrink-0" />
                            <span className="truncate">
                              Desk Exhibit:{' '}
                              {EXHIBIT_BADGES[selectedSlide.exhibit.type] ||
                                selectedSlide.exhibit.title}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Difficulty Tier Selector */}
                      <div className="mt-3.5">
                        <div className="mb-1.5 font-mono text-[10px] tracking-[0.2em] text-vellum-400 uppercase">
                          SELECT EXAMINATION ATMOSPHERE
                        </div>
                        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                          {DIFFICULTIES.map((d) => {
                            const active = difficulty === d.id;
                            const imp = d.id === 'impossible';
                            return (
                              <button
                                key={d.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setDifficulty(d.id)}
                                className={`border px-1.5 py-2 text-center transition sm:px-2.5 ${
                                  active
                                    ? imp
                                      ? 'border-arterial-400 bg-arterial-600/35 text-vellum-50 ring-1 ring-arterial-400 shadow-arterial'
                                      : 'border-brass-300 bg-brass-500/25 text-vellum-50 ring-1 ring-brass-300/80'
                                    : 'border-obsidian-600 bg-obsidian-950/75 text-vellum-400 opacity-70 hover:border-brass-500/45 hover:opacity-100'
                                }`}
                              >
                                <div className="truncate font-mono text-[10px] font-semibold tracking-[0.06em] uppercase sm:text-[11px] sm:tracking-[0.12em]">
                                  {d.label}
                                </div>
                                <div className="mt-0.5 font-mono text-[9px] opacity-75">
                                  {d.sub.split('·')[1]?.trim()}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                        <p className="mt-1.5 text-[11px] leading-snug text-vellum-400">
                          {DIFFICULTIES.find((d) => d.id === difficulty)?.desc}
                        </p>
                      </div>

                      {/* Optional Candidate Name */}
                      <div className="mt-3.5">
                        <label
                          htmlFor="candidate-name-input"
                          className="block font-mono text-[9px] tracking-[0.2em] text-vellum-500 uppercase"
                        >
                          CANDIDATE NAME (FOR MARKING SHEET)
                        </label>
                        <input
                          id="candidate-name-input"
                          type="text"
                          value={studentName}
                          onChange={(e) => onChangeStudentName(e.target.value)}
                          placeholder="e.g., Candidate O. Adeyemi"
                          className="mt-1 w-full border border-brass-500/20 bg-obsidian-950/80 px-3 py-1.5 text-xs text-vellum-100 placeholder-vellum-500/60 focus:border-brass-300 focus:outline-none"
                        />
                      </div>

                      {startError && (
                        <div className="mt-3 border border-arterial-500/40 bg-arterial-900/25 p-2.5 text-xs text-arterial-400">
                          {startError}
                        </div>
                      )}

                      {/* Summon Examiner CTA */}
                      <button
                        type="button"
                        disabled={startingViva}
                        onClick={handleSummonClick}
                        className={`mt-4 flex w-full items-center justify-center gap-2.5 border px-5 py-3.5 font-mono text-xs font-semibold tracking-[0.2em] uppercase transition-all duration-300 disabled:opacity-55 ${
                          isImpossible
                            ? 'border-arterial-400 bg-arterial-600 text-vellum-50 shadow-arterial hover:bg-arterial-500'
                            : 'border-brass-300/80 bg-brass-500 text-obsidian-950 shadow-brass hover:bg-brass-300'
                        }`}
                      >
                        {startingViva ? (
                          <>
                            <Sparkles className="h-4 w-4 animate-spin" />
                            Summoning Examiner...
                          </>
                        ) : (
                          <>
                            <span>
                              Summon Examiner ({isImpossible ? 'IMPOSSIBLE' : difficulty})
                            </span>
                            <ArrowRight className="h-4 w-4" />
                          </>
                        )}
                      </button>
                    </>
                  ) : (
                    <p className="py-8 text-center text-xs text-vellum-500">
                      Select any lecturer slide deck on the left to arm the examination desk.
                    </p>
                  )}
                </div>

                {/* Recent Viva History Ledger */}
                {history.length > 0 && (
                  <div className="border border-brass-500/18 bg-obsidian-900/65 p-5">
                    <div className="mb-3 flex items-center gap-2 font-mono text-[10px] tracking-[0.2em] text-vellum-400 uppercase">
                      <History className="h-3.5 w-3.5 text-brass-400" />
                      Recent Examination Dockets ({history.length})
                    </div>
                    <div className="space-y-2.5">
                      {history.slice(0, 4).map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-3 border-b border-brass-500/10 pb-2 last:border-b-0 last:pb-0"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-xs font-medium text-vellum-200">
                              {item.slideTitle}
                            </div>
                            <div className="truncate font-mono text-[9px] text-vellum-500 uppercase">
                              {item.lecturerName} · {item.difficulty}
                            </div>
                          </div>
                          <div className="shrink-0 text-right font-mono">
                            <div className="text-xs font-semibold text-brass-300">
                              {item.overallScore}%
                            </div>
                            <div className="text-[9px] text-vellum-500">{item.band}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
