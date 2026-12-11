import React, { useState, useMemo, useEffect } from 'react';
import {
  Search,
  Shuffle,
  ArrowRight,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Loader2,
} from 'lucide-react';
import { playExamBell } from '../utils/soundscape.js';

const DEPARTMENTS = [
  { id: 'all', label: 'All' },
  { id: 'chem-path', label: 'Chemical Pathology & Immunology' },
  { id: 'haematology', label: 'Haematology' },
  { id: 'histopathology', label: 'Histopathology' },
  { id: 'mmp', label: 'Medical Microbiology & Parasitology' },
  { id: 'pharmacology', label: 'Pharmacology' },
];

const BLOCKS = [
  { id: 'all', label: 'All Blocks' },
  { id: 'block1', label: 'Block 1' },
  { id: 'block2', label: 'Block 2' },
  { id: 'block3', label: 'Block 3' },
];

function slideMatchesBlock(slide, activeBlock) {
  if (activeBlock === 'all') return true;
  const raw = (slide?.block || '').toLowerCase();
  if (activeBlock === 'block1') return /block\s*1\b/.test(raw);
  if (activeBlock === 'block2') return /block\s*2\b/.test(raw);
  if (activeBlock === 'block3') return /block\s*3\b/.test(raw);
  return true;
}

const DIFFICULTIES = [
  {
    id: 'normal',
    label: 'Normal',
    turns: '6 turns',
    desc: 'Pass Table — foundational mechanisms with structured Socratic follow-ups.',
  },
  {
    id: 'hard',
    label: 'Hard',
    turns: '8 turns',
    desc: 'Panel Viva — clinical vignettes, lab discrepancies, zero tolerance for buzzwords.',
  },
  {
    id: 'impossible',
    label: 'Impossible',
    turns: '9 turns',
    desc: 'No Mercy — distinction traps, paradoxes, and relentless devil’s advocate probing.',
  },
];

const PANEL_MODES = [
  { id: 'panel', label: 'UI + External', shortLabel: 'UI + Ext' },
  { id: 'internal', label: 'Solo UI', shortLabel: 'Solo UI' },
  { id: 'external', label: 'External', shortLabel: 'External' },
];

function formatExternalParts(ext) {
  if (!ext) return { displayName: '', shortInst: '' };
  const displayName = (ext.name || ext.shortName || '')
    .replace(/\s*\([^)]*External[^)]*\)\s*/i, '')
    .trim();
  const parenMatch = (ext.institution || ext.name || '').match(/\(([^)]+)\)/);
  let shortInst = parenMatch
    ? parenMatch[1].replace(/^External\s*·\s*/i, '').trim()
    : '';
  shortInst = shortInst.replace(/\s*\/\s*/g, '/');
  if (!shortInst && ext.institution) {
    shortInst = ext.institution;
  }
  return { displayName, shortInst };
}

function getExhibitLabel(slide, lecturer) {
  const type = slide?.exhibit?.type;
  if (!type) return null;
  if (type === 'microbiology') {
    return lecturer?.department === 'chem-path'
      ? 'Clinical Immunology & Serology'
      : 'Microbiology & Parasitology Bench';
  }
  const map = {
    lab_panel: 'Clinical Biochemistry Panel',
    blood_film: 'Peripheral Blood Film',
    specimen: 'Pathology Museum Specimen',
    drug_chart: 'Pharmacology Prescription Chart',
  };
  return map[type] || slide.exhibit.title || 'Clinical Desk Exhibit';
}

export default function ExaminationBoard({
  lecturers,
  externalExaminers = [],
  loading,
  error,
  onRetryLoad,
  initialDifficulty = 'normal',
  initialDepartment = 'all',
  studentName,
  onChangeStudentName,
  onSummonExaminer,
  soundEnabled,
  startingViva,
  startError,
  history = [],
}) {
  const [activeDept, setActiveDept] = useState(initialDepartment || 'all');
  const [activeBlock, setActiveBlock] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [difficulty, setDifficulty] = useState(initialDifficulty || 'normal');
  const [panelMode, setPanelMode] = useState(() =>
    initialDifficulty === 'hard' || initialDifficulty === 'impossible'
      ? 'panel'
      : 'internal'
  );
  const [panelModePinned, setPanelModePinned] = useState(false);
  const [externalIdxByDept, setExternalIdxByDept] = useState({});
  const [selectedLecturerId, setSelectedLecturerId] = useState(null);
  const [selectedSlideId, setSelectedSlideId] = useState(null);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    if (initialDifficulty) {
      setDifficulty(initialDifficulty);
      setPanelMode(
        initialDifficulty === 'hard' || initialDifficulty === 'impossible'
          ? 'panel'
          : 'internal'
      );
      setPanelModePinned(false);
    }
  }, [initialDifficulty]);

  const handleSelectDifficulty = (nextDiff) => {
    setDifficulty(nextDiff);
    if (!panelModePinned) {
      setPanelMode(
        nextDiff === 'hard' || nextDiff === 'impossible' ? 'panel' : 'internal'
      );
    }
  };

  const handleSelectPanelMode = (nextMode) => {
    setPanelMode(nextMode);
    setPanelModePinned(true);
  };

  useEffect(() => {
    if (initialDepartment) setActiveDept(initialDepartment);
  }, [initialDepartment]);

  const deptCounts = useMemo(() => {
    const counts = { all: 0 };
    lecturers.forEach((l) => {
      const hasMatchingBlock =
        activeBlock === 'all' ||
        (l.slides || []).some((s) => slideMatchesBlock(s, activeBlock));
      if (!hasMatchingBlock) return;
      counts.all += 1;
      counts[l.department] = (counts[l.department] || 0) + 1;
    });
    return counts;
  }, [lecturers, activeBlock]);

  const filteredLecturers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const out = [];
    for (const lec of lecturers) {
      if (activeDept !== 'all' && lec.department !== activeDept) continue;
      const blockSlides = (lec.slides || []).filter((s) =>
        slideMatchesBlock(s, activeBlock)
      );
      if (blockSlides.length === 0) continue;

      if (!q) {
        out.push({ ...lec, visibleSlides: blockSlides });
        continue;
      }

      const lecHay = [lec.name, lec.title, lec.departmentLabel, lec.hallRoom]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      const lecMatches = lecHay.includes(q);

      const matchingSlides = blockSlides.filter((s) =>
        [s.title, s.sourceFile, s.highYieldTag, s.block, s.summary]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q)
      );

      if (matchingSlides.length > 0) {
        out.push({ ...lec, visibleSlides: matchingSlides });
      } else if (lecMatches) {
        out.push({ ...lec, visibleSlides: blockSlides });
      }
    }
    return out;
  }, [lecturers, activeDept, activeBlock, searchQuery]);

  // Auto-select first matching lecturer & slide when catalog arrives or filters switch
  useEffect(() => {
    if (!filteredLecturers.length) return;
    const matchedLec = filteredLecturers.find((l) => l.id === selectedLecturerId);
    if (!matchedLec) {
      const first = filteredLecturers[0];
      setSelectedLecturerId(first.id);
      setSelectedSlideId(first.visibleSlides?.[0]?.id || first.slides?.[0]?.id || null);
      return;
    }
    const slidesPool = matchedLec.visibleSlides || matchedLec.slides || [];
    const slideStillVisible = slidesPool.some((s) => s.id === selectedSlideId);
    if (!slideStillVisible && slidesPool.length > 0) {
      setSelectedSlideId(slidesPool[0].id);
    }
  }, [filteredLecturers, selectedLecturerId, selectedSlideId]);

  const selectedLecturer = useMemo(
    () =>
      filteredLecturers.find((l) => l.id === selectedLecturerId) ||
      lecturers.find((l) => l.id === selectedLecturerId) ||
      filteredLecturers[0] ||
      lecturers[0] ||
      null,
    [lecturers, filteredLecturers, selectedLecturerId]
  );

  const selectedSlide = useMemo(() => {
    const pool = selectedLecturer?.visibleSlides?.length
      ? selectedLecturer.visibleSlides
      : selectedLecturer?.slides || [];
    if (!pool.length) return null;
    return pool.find((s) => s.id === selectedSlideId) || pool[0];
  }, [selectedLecturer, selectedSlideId]);

  const deptExternals = useMemo(() => {
    if (!selectedLecturer?.department) return [];
    return externalExaminers.filter(
      (ext) => ext.department === selectedLecturer.department
    );
  }, [externalExaminers, selectedLecturer?.department]);

  const selectedExternal = useMemo(() => {
    if (!deptExternals.length) return null;
    const deptKey = selectedLecturer?.department;
    const pinnedIdx = deptKey ? externalIdxByDept[deptKey] : undefined;
    if (typeof pinnedIdx === 'number') {
      return deptExternals[pinnedIdx % deptExternals.length];
    }
    const lecVoice = selectedLecturer?.voiceProfile?.geminiVoice;
    const contrasting = lecVoice
      ? deptExternals.find((e) => e.voiceProfile?.geminiVoice !== lecVoice)
      : null;
    return contrasting || deptExternals[0];
  }, [deptExternals, selectedLecturer, externalIdxByDept]);

  const handleSwapExternal = () => {
    if (!selectedLecturer?.department || deptExternals.length < 2) return;
    const deptKey = selectedLecturer.department;
    const currentIdx = Math.max(
      0,
      deptExternals.findIndex((e) => e.id === selectedExternal?.id)
    );
    setExternalIdxByDept((prev) => ({
      ...prev,
      [deptKey]: (currentIdx + 1) % deptExternals.length,
    }));
  };

  const handleSelectSlide = (lec, slide) => {
    setSelectedLecturerId(lec.id);
    setSelectedSlideId(slide.id);
  };

  const handleSurpriseViva = () => {
    const pool = filteredLecturers.length > 0 ? filteredLecturers : lecturers;
    if (!pool.length) return;
    const randLec = pool[Math.floor(Math.random() * pool.length)];
    const slides = randLec.visibleSlides?.length ? randLec.visibleSlides : randLec.slides || [];
    if (!slides.length) return;
    const randSlide = slides[Math.floor(Math.random() * slides.length)];
    const randDeptExternals = externalExaminers.filter(
      (e) => e.department === randLec.department
    );
    const randExt =
      panelMode !== 'internal' && randDeptExternals.length > 0
        ? randDeptExternals[Math.floor(Math.random() * randDeptExternals.length)]
        : null;
    setSelectedLecturerId(randLec.id);
    setSelectedSlideId(randSlide.id);
    playExamBell(difficulty, soundEnabled);
    onSummonExaminer({
      lecturer: randLec,
      slide: randSlide,
      difficulty,
      panelMode,
      externalExaminerId: randExt?.id,
    });
  };

  const handleBeginClick = () => {
    if (!selectedLecturer || !selectedSlide || startingViva) return;
    playExamBell(difficulty, soundEnabled);
    onSummonExaminer({
      lecturer: selectedLecturer,
      slide: selectedSlide,
      difficulty,
      panelMode,
      externalExaminerId:
        panelMode === 'internal' ? undefined : selectedExternal?.id,
    });
  };

  const isImpossible = difficulty === 'impossible';
  const exhibitLabel = getExhibitLabel(selectedSlide, selectedLecturer);
  const externalParts = formatExternalParts(selectedExternal);

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-paper text-ink">
      <div className="mx-auto max-w-[1360px] px-5 pt-6 pb-32 sm:px-8 lg:px-12 lg:pt-8 lg:pb-20">
        {/* Clean Open Editorial Header */}
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
          <div>
            <p className="font-mono text-[11px] tracking-[0.12em] text-ink-faint uppercase">
              University of Ibadan · MB II Examination Board
            </p>
            <h1 className="mt-1.5 font-display text-4xl tracking-[-0.025em] text-ink sm:text-[2.75rem]">
              Examiners &amp; Lecture Slides
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            {/* Minimal Underline Search Input */}
            <div className="relative min-w-[200px] flex-1 sm:w-56 sm:flex-none">
              <Search className="pointer-events-none absolute left-0 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter examiner or topic..."
                aria-label="Filter examiners and slides"
                className="w-full border-b border-ink/25 bg-transparent py-2 pl-6 pr-2 text-sm text-ink placeholder-ink-faint focus:border-ink focus:outline-none"
              />
            </div>

            {/* Quiet Hairline Block Filter */}
            <div
              role="group"
              aria-label="Filter by MB II block"
              className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-ink/15 py-2 font-mono text-[11px]"
            >
              {BLOCKS.map((blk, idx) => {
                const active = activeBlock === blk.id;
                return (
                  <React.Fragment key={blk.id}>
                    {idx > 0 && (
                      <span className="text-ink/25" aria-hidden="true">
                        ·
                      </span>
                    )}
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => setActiveBlock(blk.id)}
                      className={`whitespace-nowrap transition-colors ${
                        active
                          ? 'font-medium text-ink underline decoration-ink decoration-1 underline-offset-[6px]'
                          : 'text-ink-faint hover:text-ink'
                      }`}
                    >
                      {blk.label}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>

            {/* Quiet Bordered Surprise Panel Button */}
            <button
              type="button"
              disabled={loading || !lecturers.length || startingViva}
              onClick={handleSurpriseViva}
              className="inline-flex items-center gap-2 border border-ink/25 px-4 py-2 text-xs font-medium text-ink transition-colors hover:border-vermilion hover:text-vermilion disabled:opacity-40"
            >
              <Shuffle className="h-3.5 w-3.5" />
              <span>Surprise Panel</span>
            </button>
          </div>
        </div>

        {/* Clean Bottom-Border Department Text Tabs */}
        <div
          role="tablist"
          aria-label="Filter by MB II department"
          className="mt-5 flex flex-wrap items-center gap-x-7 gap-y-2 border-b border-ink/15"
        >
          {DEPARTMENTS.map((dept) => {
            const active = activeDept === dept.id;
            const count = deptCounts[dept.id] ?? 0;
            return (
              <button
                key={dept.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveDept(dept.id)}
                className={`-mb-px border-b-2 pb-3 text-sm transition-colors ${
                  active
                    ? 'border-ink font-medium text-ink'
                    : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                <span>{dept.label}</span>
                <span className="ml-1.5 font-mono text-[11px] tabular-nums text-ink-faint">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Loading State */}
        {loading && (
          <div className="mt-12 space-y-8">
            {[1, 2, 3].map((n) => (
              <div key={n} className="border-b border-ink/10 pb-8">
                <div className="h-7 w-64 bg-paper-alt" />
                <div className="mt-4 h-12 w-full bg-paper-alt/70" />
                <div className="mt-2 h-12 w-full bg-paper-alt/50" />
              </div>
            ))}
          </div>
        )}

        {/* Error State */}
        {!loading && error && (
          <div className="mt-12 border-l-2 border-vermilion bg-paper-alt p-6">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-vermilion" />
              <div>
                <p className="font-display text-2xl text-ink">
                  Unable to load the examiner index
                </p>
                <p className="mt-1 text-sm text-ink-muted">{error}</p>
                <button
                  type="button"
                  onClick={onRetryLoad}
                  className="mt-4 bg-ink px-4 py-2 text-xs font-medium text-paper hover:bg-vermilion"
                >
                  Retry
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main 12-Col Swiss Split: Editorial Examiner Directory + Sticky Printed Examination Slip */}
        {!loading && !error && (
          <div className="mt-10 grid grid-cols-1 gap-12 lg:grid-cols-12">
            {/* Left Column (7–8 cols): Open Examiner Directory */}
            <div className="lg:col-span-7 xl:col-span-8">
              {filteredLecturers.length === 0 ? (
                <div className="border-t border-ink/15 py-16 text-center">
                  <p className="font-display text-3xl text-ink">
                    {searchQuery.trim()
                      ? <>No examiners match &ldquo;{searchQuery}&rdquo;</>
                      : 'No lecture slides in this block filter'}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setActiveDept('all');
                      setActiveBlock('all');
                    }}
                    className="mt-4 border-b border-ink pb-0.5 text-sm font-medium text-ink hover:border-vermilion hover:text-vermilion"
                  >
                    Clear filters
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-ink/15">
                  {filteredLecturers.map((lec) => {
                    const isLecSelected = selectedLecturer?.id === lec.id;
                    const visibleSlides = lec.visibleSlides || lec.slides || [];
                    return (
                      <section
                        key={lec.id}
                        className="py-8 first:pt-0"
                      >
                        {/* Examiner Identity */}
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <div>
                            <div className="font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
                              {lec.departmentLabel} · {lec.hallRoom}
                            </div>
                            <h2 className="mt-1 font-display text-[1.85rem] leading-tight tracking-[-0.015em] text-ink">
                              {lec.name}
                            </h2>
                            <p className="mt-0.5 text-sm text-ink-muted">{lec.title}</p>
                          </div>
                          <span className="font-mono text-[11px] tabular-nums text-ink-faint">
                            {visibleSlides.length}{' '}
                            {visibleSlides.length === 1 ? 'slide' : 'slides'}
                          </span>
                        </div>

                        {/* Scannable Slide List (Zero nested boxes!) */}
                        <div className="mt-5 divide-y divide-ink/10 border-t border-ink/10">
                          {visibleSlides.map((slide) => {
                            const activeSlide =
                              isLecSelected && selectedSlide?.id === slide.id;
                            return (
                              <button
                                key={slide.id}
                                type="button"
                                onClick={() => handleSelectSlide(lec, slide)}
                                className={`group flex w-full items-start justify-between gap-4 border-l-2 py-3.5 pl-4 pr-3 text-left transition-colors ${
                                  activeSlide
                                    ? isImpossible
                                      ? 'border-vermilion bg-paper-alt'
                                      : 'border-ink bg-paper-alt'
                                    : 'border-transparent hover:border-ink/25 hover:bg-paper-alt/60'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="text-[15px] font-medium leading-snug text-ink">
                                    {slide.title}
                                  </div>
                                  <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] text-ink-faint">
                                    {slide.block && <span>{slide.block}</span>}
                                    {slide.sourceFile && (
                                      <>
                                        <span>·</span>
                                        <span className="truncate">{slide.sourceFile}</span>
                                      </>
                                    )}
                                  </div>
                                </div>

                                <div className="flex shrink-0 items-center gap-3 pt-0.5">
                                  {slide.highYieldTag && (
                                    <span className="hidden font-mono text-[10px] text-ink-muted sm:inline">
                                      {slide.highYieldTag}
                                    </span>
                                  )}
                                  {activeSlide && (
                                    <span
                                      className={`font-mono text-[10px] font-medium tracking-[0.12em] uppercase ${
                                        isImpossible ? 'text-vermilion' : 'text-ink'
                                      }`}
                                    >
                                      Selected
                                    </span>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Column (4–5 cols): Sticky Printed Examination Slip */}
            <aside className="lg:col-span-5 xl:col-span-4">
              <div className="sticky top-[4.5rem] space-y-3">
                <div className="border border-ink/20 bg-paper-bright p-4 shadow-sheet sm:p-5">
                  {/* Slip Header */}
                  <div className="flex items-center justify-between border-b border-ink/15 pb-2 font-mono text-[10px] tracking-[0.16em] uppercase">
                    <span className="font-medium text-ink">Examination Slip</span>
                    <span className="text-ink-faint">
                      {selectedLecturer?.departmentCode || 'MB II'}
                    </span>
                  </div>

                  {selectedLecturer && selectedSlide ? (
                    <>
                      {/* Presiding Examiner */}
                      <div className="mt-2.5">
                        <div className="font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                          {panelMode === 'external'
                            ? 'UI Slide Author'
                            : panelMode === 'panel'
                            ? 'Internal Chair (UI)'
                            : 'Presiding Examiner'}
                        </div>
                        <div className="mt-0.5 font-display text-[1.45rem] leading-tight text-ink">
                          {selectedLecturer.name}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
                          Voice: {selectedLecturer.voiceProfile?.geminiVoice || 'Natural'} ·{' '}
                          {selectedLecturer.hallRoom}
                        </div>
                      </div>

                      {/* Selected Slide Summary */}
                      <div className="mt-2.5 border-t border-ink/15 pt-2.5">
                        <div className="flex items-center justify-between font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                          <span>Selected Slide</span>
                          <span>{selectedSlide.block}</span>
                        </div>
                        <div className="mt-0.5 font-editorial text-[1rem] font-medium leading-snug text-ink">
                          {selectedSlide.title}
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-ink-muted">
                          {selectedSlide.summary}
                        </p>
                        {exhibitLabel && (
                          <div className="mt-1.5 font-mono text-[10px] text-sage">
                            Desk Exhibit: {exhibitLabel}
                          </div>
                        )}
                      </div>

                      {/* 3-Segment Panel Format Control */}
                      <div className="mt-2.5 border-t border-ink/15 pt-2.5">
                        <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                          <span>Panel Format</span>
                          <span className="text-ink-muted">
                            {panelMode === 'panel'
                              ? 'Dual Table'
                              : panelMode === 'external'
                              ? 'External Chair'
                              : 'Single Seat'}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 divide-x divide-ink/20 border border-ink/20">
                          {PANEL_MODES.map((pm) => {
                            const active = panelMode === pm.id;
                            return (
                              <button
                                key={pm.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => handleSelectPanelMode(pm.id)}
                                className={`px-1.5 py-1.5 text-center font-mono text-[10px] font-medium tracking-[0.04em] transition-colors ${
                                  active
                                    ? 'bg-ink text-paper'
                                    : 'bg-transparent text-ink-muted hover:bg-paper-alt hover:text-ink'
                                }`}
                              >
                                {pm.label}
                              </button>
                            );
                          })}
                        </div>

                        {/* Paired Visiting External Hairline Row */}
                        {(panelMode === 'panel' || panelMode === 'external') &&
                          selectedExternal && (
                            <div className="mt-2 flex items-baseline justify-between gap-2 border-t border-ink/10 pt-2 text-[11px]">
                              <div className="min-w-0 truncate">
                                <span className="font-mono text-[10px] tracking-[0.08em] text-ink-faint uppercase">
                                  External:{' '}
                                </span>
                                <span className="font-medium text-ink">
                                  {externalParts.displayName}
                                </span>
                                {externalParts.shortInst && (
                                  <span className="text-ink-muted">
                                    {' '}
                                    · {externalParts.shortInst}
                                  </span>
                                )}
                              </div>
                              {deptExternals.length > 1 && (
                                <button
                                  type="button"
                                  onClick={handleSwapExternal}
                                  className="shrink-0 border-b border-ink/30 font-mono text-[10px] tracking-[0.08em] text-ink-muted uppercase transition-colors hover:border-vermilion hover:text-vermilion"
                                >
                                  Swap
                                </button>
                              )}
                            </div>
                          )}
                      </div>

                      {/* 3-Segment Difficulty Toggle */}
                      <div className="mt-2.5 border-t border-ink/15 pt-2.5">
                        <div className="mb-1.5 font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase">
                          Difficulty
                        </div>
                        <div className="grid grid-cols-3 divide-x divide-ink/20 border border-ink/20">
                          {DIFFICULTIES.map((d) => {
                            const active = difficulty === d.id;
                            const imp = d.id === 'impossible';
                            return (
                              <button
                                key={d.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => handleSelectDifficulty(d.id)}
                                className={`px-2 py-1.5 text-center transition-colors ${
                                  active
                                    ? imp
                                      ? 'bg-vermilion text-paper'
                                      : 'bg-ink text-paper'
                                    : 'bg-transparent text-ink-muted hover:bg-paper-alt hover:text-ink'
                                }`}
                              >
                                <div className="font-mono text-[10px] font-medium tracking-[0.06em] uppercase">
                                  {d.label}
                                </div>
                                <div className="mt-0.5 font-mono text-[9px] opacity-75">
                                  {d.turns}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                        <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-ink-muted">
                          {DIFFICULTIES.find((d) => d.id === difficulty)?.desc}
                        </p>
                      </div>

                      {/* Optional Candidate Name */}
                      <div className="mt-2.5">
                        <label
                          htmlFor="candidate-name-input"
                          className="block font-mono text-[10px] tracking-[0.12em] text-ink-faint uppercase"
                        >
                          Candidate Name (Optional)
                        </label>
                        <input
                          id="candidate-name-input"
                          type="text"
                          value={studentName}
                          onChange={(e) => onChangeStudentName(e.target.value)}
                          placeholder="e.g., O. Adeyemi"
                          className="mt-0.5 w-full border-b border-ink/25 bg-transparent py-1 text-sm text-ink placeholder-ink-faint focus:border-ink focus:outline-none"
                        />
                      </div>

                      {startError && (
                        <div className="mt-2 border-l-2 border-vermilion bg-vermilion-soft px-3 py-2 text-xs text-vermilion">
                          {startError}
                        </div>
                      )}

                      {/* Primary Begin CTA */}
                      <button
                        type="button"
                        disabled={startingViva}
                        onClick={handleBeginClick}
                        className={`mt-3.5 flex w-full items-center justify-center gap-2.5 px-5 py-2.5 text-sm font-medium text-paper transition-colors disabled:opacity-50 ${
                          isImpossible
                            ? 'bg-vermilion hover:bg-vermilion-dark'
                            : 'bg-ink hover:bg-vermilion'
                        }`}
                      >
                        {startingViva ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span>Preparing Examination Desk...</span>
                          </>
                        ) : (
                          <>
                            <span>
                              Begin Spoken Viva
                              {isImpossible ? ' — Impossible' : ''}
                            </span>
                            <ArrowRight className="h-4 w-4" />
                          </>
                        )}
                      </button>
                    </>
                  ) : (
                    <p className="py-10 text-center text-sm text-ink-muted">
                      Select any lecture slide on the left to prepare your examination slip.
                    </p>
                  )}
                </div>

                {/* Quiet Collapsible Recent Scores */}
                {history.length > 0 && (
                  <div className="border-t border-ink/15 pt-3">
                    <button
                      type="button"
                      onClick={() => setShowHistory((s) => !s)}
                      className="flex w-full items-center justify-between font-mono text-[11px] tracking-[0.08em] text-ink-muted uppercase hover:text-ink"
                    >
                      <span>Recent Scores ({history.length})</span>
                      {showHistory ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>

                    {showHistory && (
                      <div className="mt-3 divide-y divide-ink/10">
                        {history.slice(0, 5).map((item) => (
                          <div
                            key={item.id}
                            className="flex items-baseline justify-between gap-3 py-2.5"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium text-ink">
                                {item.slideTitle}
                              </div>
                              <div className="truncate font-mono text-[10px] text-ink-faint">
                                {item.lecturerName} · {item.difficulty}
                              </div>
                            </div>
                            <div className="shrink-0 text-right font-mono">
                              <span className="text-xs font-medium tabular-nums text-ink">
                                {item.overallScore}%
                              </span>
                              <span className="ml-1.5 text-[10px] text-ink-faint">
                                {item.band}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </aside>
          </div>
        )}
      </div>

      {/* Mobile Sticky Bottom Quick-Launch Bar */}
      {!loading && !error && selectedLecturer && selectedSlide && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-ink/15 bg-paper-bright/95 px-4 py-2.5 backdrop-blur-sm lg:hidden">
          <div className="mx-auto max-w-xl">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate font-mono text-[10px] text-ink-faint uppercase">
                  {selectedLecturer.name}
                  {(panelMode === 'panel' || panelMode === 'external') &&
                    selectedExternal &&
                    ` · ${externalParts.displayName}`}
                </div>
                <div className="truncate text-xs font-medium text-ink">
                  {selectedSlide.title}
                </div>
              </div>
              <button
                type="button"
                disabled={startingViva}
                onClick={handleBeginClick}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-4 py-2 text-xs font-medium text-paper disabled:opacity-50 ${
                  isImpossible ? 'bg-vermilion' : 'bg-ink'
                }`}
              >
                <span>{startingViva ? 'Starting...' : 'Begin Viva'}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-ink/10 pt-2">
              <div className="flex items-center gap-1">
                {DIFFICULTIES.map((d) => {
                  const active = difficulty === d.id;
                  const imp = d.id === 'impossible';
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => handleSelectDifficulty(d.id)}
                      className={`px-1.5 py-0.5 font-mono text-[9px] uppercase transition-colors ${
                        active
                          ? imp
                            ? 'bg-vermilion text-paper'
                            : 'bg-ink text-paper'
                          : 'border border-ink/20 text-ink-muted'
                      }`}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1">
                {PANEL_MODES.map((pm) => {
                  const active = panelMode === pm.id;
                  return (
                    <button
                      key={pm.id}
                      type="button"
                      onClick={() => handleSelectPanelMode(pm.id)}
                      className={`px-1.5 py-0.5 font-mono text-[9px] uppercase transition-colors ${
                        active
                          ? 'bg-ink text-paper'
                          : 'border border-ink/20 text-ink-muted'
                      }`}
                    >
                      {pm.shortLabel}
                    </button>
                  );
                })}
                {(panelMode === 'panel' || panelMode === 'external') &&
                  deptExternals.length > 1 && (
                    <button
                      type="button"
                      onClick={handleSwapExternal}
                      className="ml-1 border-b border-ink/30 font-mono text-[9px] text-ink-muted uppercase hover:text-vermilion"
                    >
                      Swap
                    </button>
                  )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
