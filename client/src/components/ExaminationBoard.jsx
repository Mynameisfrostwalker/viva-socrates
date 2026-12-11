import React, { useState, useMemo, useEffect } from 'react';
import {
  Search,
  Shuffle,
  ArrowRight,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Loader2,
  X,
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
    cue: 'Pass Table — foundational mechanisms with structured follow-ups.',
  },
  {
    id: 'hard',
    label: 'Hard',
    turns: '8 turns',
    cue: 'Panel Viva — clinical vignettes and lab discrepancies.',
  },
  {
    id: 'impossible',
    label: 'Impossible',
    turns: '9 turns',
    cue: 'No Mercy — distinction traps and relentless counter-premises.',
  },
];

const PANEL_MODES = [
  { id: 'panel', label: 'UI + External' },
  { id: 'internal', label: 'Solo UI' },
  { id: 'external', label: 'External' },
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
  const [expandedLecturerId, setExpandedLecturerId] = useState(null);
  const [showPanelOptions, setShowPanelOptions] = useState(false);
  const [essayDefense, setEssayDefense] = useState(false);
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
      setExpandedLecturerId(first.id);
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

  const isAutoExpandedFilter = Boolean(searchQuery.trim()) || activeBlock !== 'all';

  const handleToggleLecturer = (lec) => {
    const visibleSlides = lec.visibleSlides || lec.slides || [];
    if (isAutoExpandedFilter) {
      setSelectedLecturerId(lec.id);
      if (visibleSlides.length > 0 && !visibleSlides.some((s) => s.id === selectedSlideId)) {
        setSelectedSlideId(visibleSlides[0].id);
      }
      return;
    }

    const isCurrentlyOpen = expandedLecturerId === lec.id;
    if (isCurrentlyOpen) {
      setExpandedLecturerId(null);
      return;
    }

    setExpandedLecturerId(lec.id);
    setSelectedLecturerId(lec.id);
    if (visibleSlides.length > 0) {
      const keepExisting =
        selectedLecturerId === lec.id &&
        visibleSlides.some((s) => s.id === selectedSlideId);
      if (!keepExisting) {
        setSelectedSlideId(visibleSlides[0].id);
      }
    }
  };

  const handleSelectSlide = (lec, slide) => {
    setSelectedLecturerId(lec.id);
    setExpandedLecturerId(lec.id);
    setSelectedSlideId(slide.id);
  };

  const handleRandomViva = () => {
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
    setExpandedLecturerId(randLec.id);
    setSelectedSlideId(randSlide.id);
    playExamBell(difficulty, soundEnabled);
    onSummonExaminer({
      lecturer: randLec,
      slide: randSlide,
      difficulty,
      panelMode,
      externalExaminerId: randExt?.id,
      essayDefense,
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
      essayDefense,
    });
  };

  const isImpossible = difficulty === 'impossible';
  const externalParts = formatExternalParts(selectedExternal);

  const panelSummaryLine = useMemo(() => {
    const modeLabel =
      panelMode === 'panel'
        ? 'UI + External'
        : panelMode === 'external'
        ? 'External'
        : 'Solo UI';
    const parts = [modeLabel];
    if ((panelMode === 'panel' || panelMode === 'external') && externalParts.displayName) {
      parts.push(externalParts.displayName);
    }
    if (essayDefense) {
      parts.push('2026 Essay Defense');
    }
    if (studentName && studentName.trim()) {
      parts.push(studentName.trim());
    }
    return parts.join(' · ');
  }, [panelMode, externalParts.displayName, essayDefense, studentName]);

  const activeDiffObj = DIFFICULTIES.find((d) => d.id === difficulty) || DIFFICULTIES[0];

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-paper text-ink">
      <div className="mx-auto max-w-[1360px] px-5 pt-7 pb-28 sm:px-8 lg:px-12 lg:pt-9 lg:pb-20">
        {/* Compact Page Title */}
        <h1 className="font-display text-3xl tracking-[-0.025em] text-ink sm:text-[2.6rem]">
          Examiners &amp; Lecture Slides
        </h1>

        {/* Row 1: Bottom-Border Department Tabs */}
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

        {/* Row 2: Single Calm Toolbar (Search + Block Select + Quiet Random Viva) */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
          <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-0 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search examiner or topic..."
              aria-label="Search examiners and slides"
              className="w-full border-b border-ink/25 bg-transparent py-2 pl-6 pr-6 text-sm text-ink placeholder-ink-faint focus:border-ink focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-0 top-1/2 -translate-y-1/2 p-1 text-ink-faint hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-3">
            <select
              aria-label="Filter by MB II block"
              value={activeBlock}
              onChange={(e) => setActiveBlock(e.target.value)}
              className="border-b border-ink/25 bg-transparent py-2 pr-2 font-mono text-xs text-ink focus:border-ink focus:outline-none"
            >
              {BLOCKS.map((blk) => (
                <option key={blk.id} value={blk.id} className="bg-paper text-ink">
                  {blk.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={loading || !lecturers.length || startingViva}
              onClick={handleRandomViva}
              className="inline-flex items-center gap-2 border border-ink/25 px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:border-vermilion hover:text-vermilion disabled:opacity-40"
            >
              <Shuffle className="h-3.5 w-3.5" />
              <span>Random Viva</span>
            </button>
          </div>
        </div>

        {/* Loading State */}
        {loading && (
          <div className="mt-10 divide-y divide-ink/15">
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="py-5">
                <div className="h-6 w-56 bg-paper-alt" />
              </div>
            ))}
          </div>
        )}

        {/* Error State */}
        {!loading && error && (
          <div className="mt-10 border-l-2 border-vermilion bg-paper-alt p-6">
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

        {/* Main 12-Col Swiss Split: Progressive Accordion Directory + 4-Chunk Sticky Slip */}
        {!loading && !error && (
          <div className="mt-8 grid grid-cols-1 gap-12 lg:grid-cols-12">
            {/* Left Column (7–8 cols): Progressive Accordion Examiner List */}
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
                <div className="divide-y divide-ink/15 border-t border-ink/15">
                  {filteredLecturers.map((lec) => {
                    const isLecSelected = selectedLecturer?.id === lec.id;
                    const visibleSlides = lec.visibleSlides || lec.slides || [];
                    const isExpanded =
                      isAutoExpandedFilter || expandedLecturerId === lec.id;
                    const subtitle =
                      activeDept === 'all' ? lec.departmentLabel : lec.title;

                    return (
                      <section key={lec.id}>
                        {/* Crisp Single-Line Accordion Trigger */}
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => handleToggleLecturer(lec)}
                          className={`flex w-full items-baseline justify-between gap-4 py-4 text-left transition-colors ${
                            isExpanded
                              ? 'text-ink'
                              : 'text-ink hover:bg-paper-alt/45'
                          }`}
                        >
                          <div className="flex min-w-0 flex-1 items-baseline gap-3">
                            <h2
                              className={`shrink-0 font-display text-[1.45rem] leading-tight tracking-[-0.015em] sm:text-[1.6rem] ${
                                isLecSelected ? 'text-ink' : 'text-ink/90'
                              }`}
                            >
                              {lec.name}
                            </h2>
                            {subtitle && (
                              <span className="hidden truncate text-xs text-ink-muted sm:inline">
                                {subtitle}
                              </span>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums text-ink-faint">
                            <span>
                              {visibleSlides.length}{' '}
                              {visibleSlides.length === 1 ? 'slide' : 'slides'}
                            </span>
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5 text-ink-muted" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 text-ink-faint" />
                            )}
                          </div>
                        </button>

                        {/* Expanded Scannable Slide List (Max 1 metadata line per slide) */}
                        {isExpanded && (
                          <div className="divide-y divide-ink/10 border-t border-ink/10 pb-3">
                            {visibleSlides.map((slide) => {
                              const activeSlide =
                                isLecSelected && selectedSlide?.id === slide.id;
                              const metaLine = [slide.block, slide.highYieldTag]
                                .filter(Boolean)
                                .join(' · ');

                              return (
                                <button
                                  key={slide.id}
                                  type="button"
                                  onClick={() => handleSelectSlide(lec, slide)}
                                  className={`flex w-full items-start justify-between gap-4 border-l-2 py-3.5 pl-4 pr-3 text-left transition-colors ${
                                    activeSlide
                                      ? isImpossible
                                        ? 'border-vermilion bg-paper-alt'
                                        : 'border-ink bg-paper-alt'
                                      : 'border-transparent hover:border-ink/25 hover:bg-paper-alt/55'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="text-[15px] font-medium leading-snug text-ink">
                                      {slide.title}
                                    </div>
                                    {metaLine && (
                                      <div className="mt-1 truncate font-mono text-[11px] text-ink-faint">
                                        {metaLine}
                                      </div>
                                    )}
                                  </div>

                                  {activeSlide && (
                                    <span
                                      className={`shrink-0 pt-0.5 font-mono text-[10px] font-medium tracking-[0.12em] uppercase ${
                                        isImpossible ? 'text-vermilion' : 'text-ink'
                                      }`}
                                    >
                                      Selected
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Column (4–5 cols): Uncluttered 4-Chunk Sticky Examination Slip */}
            <aside className="lg:col-span-5 xl:col-span-4">
              <div className="sticky top-20 space-y-4">
                <div className="border border-ink/20 bg-paper-bright p-5 shadow-sheet sm:p-6">
                  {selectedLecturer && selectedSlide ? (
                    <div className="space-y-5">
                      {/* Chunk 1: Selected Examiner & Slide */}
                      <div>
                        <div className="font-display text-[1.65rem] leading-tight tracking-[-0.015em] text-ink">
                          {selectedLecturer.name}
                        </div>
                        <div className="mt-1.5 font-editorial text-[1.05rem] font-medium leading-snug text-ink">
                          {selectedSlide.title}
                        </div>
                        {selectedSlide.summary && (
                          <p className="mt-1 line-clamp-1 text-xs text-ink-muted">
                            {selectedSlide.summary}
                          </p>
                        )}
                      </div>

                      {/* Chunk 2: Clean 3-Segment Difficulty Bar */}
                      <div className="border-t border-ink/15 pt-4">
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
                                className={`px-2 py-2 text-center transition-colors ${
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
                        <p className="mt-2 text-xs leading-snug text-ink-muted">
                          {activeDiffObj.cue}
                        </p>
                      </div>

                      {/* Chunk 3: Collapsible Panel & Candidate Options (Collapsed by default) */}
                      <div className="border-t border-ink/15 pt-4">
                        <button
                          type="button"
                          aria-expanded={showPanelOptions}
                          onClick={() => setShowPanelOptions((open) => !open)}
                          className="flex w-full items-center justify-between gap-3 text-left"
                        >
                          <div className="min-w-0">
                            <div className="font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                              Panel &amp; Candidate Options
                            </div>
                            <div className="mt-0.5 truncate text-xs font-medium text-ink">
                              {panelSummaryLine}
                            </div>
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] tracking-[0.08em] text-ink-muted uppercase hover:text-ink">
                            <span>{showPanelOptions ? 'Hide' : 'Change'}</span>
                            {showPanelOptions ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </span>
                        </button>

                        {showPanelOptions && (
                          <div className="mt-4 space-y-4 border-t border-ink/10 pt-4">
                            {/* 3-Segment Panel Format */}
                            <div>
                              <div className="mb-1.5 font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase">
                                Panel Format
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
                                      className={`px-1.5 py-1.5 text-center font-mono text-[10px] font-medium tracking-[0.03em] transition-colors ${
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

                              {(panelMode === 'panel' || panelMode === 'external') &&
                                selectedExternal && (
                                  <div className="mt-2.5 flex items-baseline justify-between gap-2 text-xs">
                                    <div className="min-w-0 truncate text-ink-muted">
                                      <span className="font-medium text-ink">
                                        {externalParts.displayName}
                                      </span>
                                      {externalParts.shortInst && (
                                        <span> · {externalParts.shortInst}</span>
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

                            {/* 2026 Essay Paper Defense Toggle */}
                            <div className="border-t border-ink/10 pt-3.5">
                              <label
                                htmlFor="essay-defense-toggle"
                                className="flex cursor-pointer items-start justify-between gap-3"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-medium text-ink">
                                    2026 Essay Paper Defense
                                  </div>
                                  <p className="mt-0.5 text-[11px] leading-snug text-ink-muted">
                                    Opens with UI Nov/Dec 2026 written essay questions before bench probes
                                  </p>
                                </div>
                                <input
                                  id="essay-defense-toggle"
                                  type="checkbox"
                                  checked={essayDefense}
                                  onChange={(e) => setEssayDefense(e.target.checked)}
                                  className="mt-0.5 h-4 w-4 shrink-0 accent-vermilion"
                                />
                              </label>
                            </div>

                            {/* Optional Candidate Name */}
                            <div>
                              <label
                                htmlFor="candidate-name-input"
                                className="block font-mono text-[10px] tracking-[0.1em] text-ink-faint uppercase"
                              >
                                Candidate Name (Optional)
                              </label>
                              <input
                                id="candidate-name-input"
                                type="text"
                                value={studentName}
                                onChange={(e) => onChangeStudentName(e.target.value)}
                                placeholder="e.g., O. Adeyemi"
                                className="mt-1 w-full border-b border-ink/25 bg-transparent py-1.5 text-sm text-ink placeholder-ink-faint focus:border-ink focus:outline-none"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Chunk 4: ONE Bold Primary CTA */}
                      <div>
                        {startError && (
                          <div className="mb-3 border-l-2 border-vermilion bg-vermilion-soft px-3 py-2 text-xs text-vermilion">
                            {startError}
                          </div>
                        )}
                        <button
                          type="button"
                          disabled={startingViva}
                          onClick={handleBeginClick}
                          className={`flex w-full items-center justify-center gap-2.5 px-5 py-3 text-sm font-medium text-paper transition-colors disabled:opacity-50 ${
                            isImpossible
                              ? 'bg-vermilion hover:bg-vermilion-dark'
                              : 'bg-ink hover:bg-vermilion'
                          }`}
                        >
                          {startingViva ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" />
                              <span>Preparing Desk...</span>
                            </>
                          ) : (
                            <>
                              <span>
                                {isImpossible ? 'Begin Impossible Viva' : 'Begin Viva'}
                              </span>
                              <ArrowRight className="h-4 w-4" />
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="py-10 text-center text-sm text-ink-muted">
                      Select any lecture slide to prepare your examination slip.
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

      {/* Sleek Single-Row Mobile Sticky Quick-Launch Bar */}
      {!loading && !error && selectedLecturer && selectedSlide && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-ink/15 bg-paper-bright/95 px-4 py-3 backdrop-blur-sm lg:hidden">
          <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-ink">
                {selectedSlide.title}
              </div>
              <div className="mt-0.5 truncate font-mono text-[10px] text-ink-muted">
                {selectedLecturer.name} ·{' '}
                <span className={isImpossible ? 'font-semibold text-vermilion uppercase' : 'uppercase'}>
                  {difficulty}
                </span>
                {panelMode === 'panel' ? ' · Panel' : ''}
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
        </div>
      )}
    </div>
  );
}
