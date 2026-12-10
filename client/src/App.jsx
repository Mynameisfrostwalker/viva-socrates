import React, { useState, useEffect, useCallback, useMemo, Component } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Loader2 } from 'lucide-react';
import Navbar from './components/Navbar.jsx';
import FoyerLanding from './components/FoyerLanding.jsx';
import ExaminationBoard from './components/ExaminationBoard.jsx';
import VivaChamber from './components/VivaChamber.jsx';
import AutopsyReport from './components/AutopsyReport.jsx';
import CalibrationModal from './components/CalibrationModal.jsx';
import { useSessionStore } from './hooks/useSessionStore.js';
import { useVoiceViva } from './hooks/useVoiceViva.js';
import {
  fetchHealth,
  fetchLecturers,
  fetchExternalExaminers,
  startViva,
  debriefViva,
} from './utils/api.js';

class StageErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }
  render() {
    if (this.state.error) {
      return (
        <div className="mx-auto my-20 max-w-xl border-l-2 border-vermilion bg-paper-alt p-8 text-ink">
          <AlertTriangle className="h-6 w-6 text-vermilion" />
          <h2 className="mt-4 font-display text-3xl text-ink">
            Examination Interrupted
          </h2>
          <p className="mt-2 font-mono text-xs text-ink-muted">
            {this.state.error?.message || 'An unexpected rendering issue occurred.'}
          </p>
          <button
            type="button"
            onClick={() => {
              this.setState({ error: null });
              this.props.onRecover?.();
            }}
            className="mt-6 bg-ink px-5 py-2.5 text-xs font-medium text-paper hover:bg-vermilion"
          >
            Return to Examination Board
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const EASE = [0.19, 1, 0.22, 1];

export default function App() {
  const {
    prefs,
    updatePrefs,
    apiKey,
    saveApiKey,
    history,
    recordVivaResult,
    canInstallPWA,
    isStandalone,
    promptInstallPWA,
  } = useSessionStore();

  const [screen, setScreen] = useState('foyer'); // 'foyer' | 'board' | 'chamber' | 'autopsy'
  const [boardDifficulty, setBoardDifficulty] = useState('normal');
  const [boardDepartment, setBoardDepartment] = useState('all');
  const [calibrationOpen, setCalibrationOpen] = useState(false);

  const [health, setHealth] = useState(null);
  const [lecturers, setLecturers] = useState([]);
  const [externalExaminers, setExternalExaminers] = useState([]);
  const [catalogStats, setCatalogStats] = useState({
    totalLecturers: 0,
    totalExternalExaminers: 0,
    totalSlides: 0,
  });
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');

  const [activeSession, setActiveSession] = useState(null);
  const [startingViva, setStartingViva] = useState(false);
  const [startError, setStartError] = useState('');

  const [concluding, setConcluding] = useState(false);
  const [autopsyReport, setAutopsyReport] = useState(null);
  const [autopsyMeta, setAutopsyMeta] = useState(null);

  const voice = useVoiceViva({
    prefs,
    serverHasGeminiKey: Boolean(health?.serverHasGeminiKey),
    clientApiKey: apiKey,
  });

  const departmentCounts = useMemo(() => {
    const counts = {};
    lecturers.forEach((l) => {
      counts[l.department] = (counts[l.department] || 0) + 1;
    });
    return counts;
  }, [lecturers]);

  const loadCatalogAndHealth = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const [healthRes, catalogRes, externalRes] = await Promise.allSettled([
        fetchHealth(),
        fetchLecturers(),
        fetchExternalExaminers(),
      ]);

      if (healthRes.status === 'fulfilled') {
        setHealth(healthRes.value);
      }

      if (catalogRes.status === 'fulfilled') {
        const list = catalogRes.value?.lecturers || [];
        const extList =
          (externalRes.status === 'fulfilled' &&
            Array.isArray(externalRes.value?.externalExaminers) &&
            externalRes.value.externalExaminers) ||
          (Array.isArray(catalogRes.value?.externalExaminers) &&
            catalogRes.value.externalExaminers) ||
          [];

        setLecturers(list);
        setExternalExaminers(extList);

        const totalSlides =
          catalogRes.value?.stats?.totalSlides ??
          list.reduce((acc, l) => acc + (l.slides?.length || 0), 0);
        const totalExternalExaminers =
          catalogRes.value?.stats?.totalExternalExaminers ??
          catalogRes.value?.externalExaminerCount ??
          (externalRes.status === 'fulfilled'
            ? externalRes.value?.total ?? extList.length
            : null) ??
          (healthRes.status === 'fulfilled'
            ? healthRes.value?.externalExaminerCount
            : null) ??
          extList.length;

        setCatalogStats({
          totalLecturers: catalogRes.value?.stats?.totalLecturers ?? list.length,
          totalExternalExaminers,
          totalSlides,
        });
      } else {
        throw catalogRes.reason;
      }
    } catch (err) {
      setCatalogError(
        err?.message || 'Unable to load the University of Ibadan MB II examiner index.'
      );
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCatalogAndHealth();
  }, [loadCatalogAndHealth]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);

  const handleNavigate = (target) => {
    if (screen === 'chamber' && target !== 'chamber') {
      voice.stopAll();
    }
    setScreen(target);
    window.scrollTo(0, 0);
  };

  const handleSummonExaminer = useCallback(
    async ({ lecturer, slide, difficulty, panelMode, externalExaminerId }) => {
      if (!lecturer || !slide) return;
      setStartingViva(true);
      setStartError('');
      voice.stopAll();

      const resolvedPanelMode =
        panelMode || (difficulty === 'normal' ? 'internal' : 'panel');

      try {
        const res = await startViva({
          lecturerId: lecturer.id,
          slideId: slide.id,
          difficulty,
          studentName: prefs.studentName || undefined,
          panelMode: resolvedPanelMode,
          externalExaminerId:
            resolvedPanelMode === 'internal' ? undefined : externalExaminerId || undefined,
        });

        const finalPanelMode =
          res.panelMode || res.sessionState?.panelMode || resolvedPanelMode;
        const resolvedExternal =
          res.externalExaminer ||
          (finalPanelMode !== 'internal'
            ? externalExaminers.find(
                (e) =>
                  e.id === (res.sessionState?.externalExaminerId || externalExaminerId)
              ) || null
            : null);

        setActiveSession({
          ...res,
          lecturer: res.lecturer || lecturer,
          externalExaminer: resolvedExternal,
          panelMode: finalPanelMode,
          slide: res.slide || slide,
          exhibit: res.exhibit || slide.exhibit,
          difficulty,
        });
        setAutopsyReport(null);
        setScreen('chamber');
        window.scrollTo(0, 0);
      } catch (err) {
        setStartError(
          err?.message || 'Could not start the oral examination. Please retry.'
        );
      } finally {
        setStartingViva(false);
      }
    },
    [prefs.studentName, voice, externalExaminers]
  );

  const handleRandomVivaFromFoyer = useCallback(
    (difficulty = 'normal') => {
      if (!lecturers.length) {
        setBoardDifficulty(difficulty);
        setBoardDepartment('all');
        handleNavigate('board');
        return;
      }
      const randLec = lecturers[Math.floor(Math.random() * lecturers.length)];
      const slides = randLec?.slides || [];
      if (!slides.length) {
        handleNavigate('board');
        return;
      }
      const randSlide = slides[Math.floor(Math.random() * slides.length)];
      handleSummonExaminer({
        lecturer: randLec,
        slide: randSlide,
        difficulty,
        panelMode: difficulty === 'normal' ? 'internal' : 'panel',
      });
    },
    [lecturers, handleSummonExaminer]
  );

  const handleConcludeViva = useCallback(
    async ({
      sessionState,
      elapsedSeconds,
      lecturer,
      slide,
      difficulty,
      panelMode,
      externalExaminer,
    }) => {
      setConcluding(true);
      voice.stopAll();
      const resolvedPanelMode =
        panelMode || sessionState?.panelMode || (difficulty === 'normal' ? 'internal' : 'panel');
      try {
        const report = await debriefViva({ sessionState });
        setAutopsyReport(report);
        setAutopsyMeta({
          lecturer,
          slide,
          difficulty,
          elapsedSeconds,
          panelMode: resolvedPanelMode,
          externalExaminer: externalExaminer || null,
        });

        recordVivaResult({
          lecturerName: lecturer?.name,
          externalExaminerName: externalExaminer?.shortName || externalExaminer?.name || null,
          panelMode: resolvedPanelMode,
          departmentLabel: lecturer?.departmentLabel,
          slideTitle: slide?.title,
          difficulty,
          overallScore: Math.round(Number(report?.overallScore ?? 0)),
          band: report?.band || 'Pass',
        });

        setScreen('autopsy');
        window.scrollTo(0, 0);
      } catch (err) {
        setAutopsyReport({
          overallScore: 0,
          band: 'Incomplete',
          verdict:
            err?.message ||
            'Debrief request encountered a network interruption. Please retry from the Examination Board.',
          competencies: {},
          factsNailed: [],
          factsMissed: [],
          trapsEncountered: [],
          annotatedTurns: [],
          followUpQuestions: [],
          keyFormulasToMemorize: slide?.keyFormulasOrCutoffs || [],
        });
        setAutopsyMeta({
          lecturer,
          slide,
          difficulty,
          elapsedSeconds,
          panelMode: resolvedPanelMode,
          externalExaminer: externalExaminer || null,
        });
        setScreen('autopsy');
        window.scrollTo(0, 0);
      } finally {
        setConcluding(false);
      }
    },
    [voice, recordVivaResult]
  );

  const inChamber = screen === 'chamber';

  return (
    <div
      className={`relative min-h-screen transition-colors duration-300 ${
        inChamber ? 'bg-chamber text-paper' : 'bg-paper text-ink'
      }`}
    >
      {!inChamber && <div className="paper-grain" aria-hidden="true" />}

      <Navbar
        screen={screen}
        onNavigate={handleNavigate}
        soundEnabled={prefs.soundEnabled}
        onToggleSound={() => updatePrefs({ soundEnabled: !prefs.soundEnabled })}
        onOpenCalibration={() => setCalibrationOpen(true)}
        canInstallPWA={canInstallPWA}
        onInstallPWA={promptInstallPWA}
        activeDifficulty={activeSession?.difficulty}
      />

      <main className="relative">
        <StageErrorBoundary
          resetKey={`${screen}-${activeSession?.sessionState?.sessionId || ''}`}
          onRecover={() => handleNavigate('board')}
        >
          {screen === 'foyer' && (
            <motion.div
              key="foyer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.25, ease: EASE }}
            >
              <FoyerLanding
                stats={catalogStats}
                departmentCounts={departmentCounts}
                soundEnabled={prefs.soundEnabled}
                onEnterBoard={() => {
                  setBoardDepartment('all');
                  handleNavigate('board');
                }}
                onSelectDepartment={(deptId) => {
                  setBoardDepartment(deptId);
                  handleNavigate('board');
                }}
                onQuickStartMode={(mode) => {
                  setBoardDifficulty(mode);
                  setBoardDepartment('all');
                  handleNavigate('board');
                }}
                onRandomViva={handleRandomVivaFromFoyer}
                onOpenCalibration={() => setCalibrationOpen(true)}
              />
            </motion.div>
          )}

          {screen === 'board' && (
            <motion.div
              key="board"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.25, ease: EASE }}
            >
              <ExaminationBoard
                lecturers={lecturers}
                externalExaminers={externalExaminers}
                loading={catalogLoading}
                error={catalogError}
                onRetryLoad={loadCatalogAndHealth}
                initialDifficulty={boardDifficulty}
                initialDepartment={boardDepartment}
                studentName={prefs.studentName}
                onChangeStudentName={(val) => updatePrefs({ studentName: val })}
                onSummonExaminer={handleSummonExaminer}
                soundEnabled={prefs.soundEnabled}
                startingViva={startingViva}
                startError={startError}
                history={history}
              />
            </motion.div>
          )}

          {screen === 'chamber' && activeSession && (
            <motion.div
              key={`chamber-${activeSession.sessionState?.sessionId || activeSession.slide?.id}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.28, ease: EASE }}
            >
              <VivaChamber
                initialSession={activeSession}
                voice={voice}
                prefs={prefs}
                onUpdatePrefs={updatePrefs}
                onConcludeViva={handleConcludeViva}
                onExitToBoard={() => handleNavigate('board')}
                concluding={concluding}
              />
            </motion.div>
          )}

          {screen === 'autopsy' && autopsyReport && (
            <motion.div
              key="autopsy"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.28, ease: EASE }}
            >
              <AutopsyReport
                report={autopsyReport}
                meta={autopsyMeta}
                studentName={prefs.studentName}
                soundEnabled={prefs.soundEnabled}
                onReExamine={() => {
                  if (autopsyMeta?.lecturer && autopsyMeta?.slide) {
                    handleSummonExaminer({
                      lecturer: autopsyMeta.lecturer,
                      slide: autopsyMeta.slide,
                      difficulty: autopsyMeta.difficulty || 'normal',
                      panelMode: autopsyMeta.panelMode,
                      externalExaminerId: autopsyMeta.externalExaminer?.id,
                    });
                  }
                }}
                onEscalateImpossible={() => {
                  if (autopsyMeta?.lecturer && autopsyMeta?.slide) {
                    handleSummonExaminer({
                      lecturer: autopsyMeta.lecturer,
                      slide: autopsyMeta.slide,
                      difficulty: 'impossible',
                      panelMode:
                        autopsyMeta.panelMode === 'external' ? 'external' : 'panel',
                      externalExaminerId: autopsyMeta.externalExaminer?.id,
                    });
                  }
                }}
                onReturnBoard={() => handleNavigate('board')}
              />
            </motion.div>
          )}
        </StageErrorBoundary>
      </main>

      {/* Marking Sheet Compilation Overlay */}
      <AnimatePresence>
        {concluding && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[65] flex flex-col items-center justify-center bg-chamber/95 px-6 text-center text-paper"
          >
            <Loader2 className="h-7 w-7 animate-spin text-paper/80" />
            <div className="mt-5 font-display text-3xl text-paper">
              Compiling Marking Sheet...
            </div>
            <div className="mt-2 font-mono text-[11px] tracking-[0.14em] text-paper/55 uppercase">
              Unsealing slide audit and model answers
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <CalibrationModal
        open={calibrationOpen}
        onClose={() => setCalibrationOpen(false)}
        health={health}
        onHealthUpdate={setHealth}
        apiKey={apiKey}
        onSaveApiKey={saveApiKey}
        prefs={prefs}
        onUpdatePrefs={updatePrefs}
        voice={voice}
        canInstallPWA={canInstallPWA}
        isStandalone={isStandalone}
        onInstallPWA={promptInstallPWA}
      />
    </div>
  );
}
