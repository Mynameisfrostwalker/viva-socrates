import React, { useState, useEffect, useCallback, Component } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Sparkles, AlertTriangle } from 'lucide-react';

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
        <div className="mx-auto my-16 max-w-xl border border-arterial-500/45 bg-obsidian-900 p-8 text-center">
          <AlertTriangle className="mx-auto h-8 w-8 text-arterial-400" />
          <h2 className="mt-4 font-serif text-3xl text-vellum-50">
            Examination Chamber Interrupted
          </h2>
          <p className="mt-2 font-mono text-xs text-vellum-400">
            {this.state.error?.message || 'An unexpected rendering issue occurred.'}
          </p>
          <button
            type="button"
            onClick={() => {
              this.setState({ error: null });
              this.props.onRecover?.();
            }}
            className="mt-6 border border-brass-400/70 bg-brass-500/20 px-5 py-2.5 font-mono text-xs tracking-[0.18em] text-brass-300 uppercase hover:bg-brass-500 hover:text-obsidian-950"
          >
            Return to Examination Board
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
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
  startViva,
  debriefViva,
} from './utils/api.js';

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
  const [calibrationOpen, setCalibrationOpen] = useState(false);

  const [health, setHealth] = useState(null);
  const [lecturers, setLecturers] = useState([]);
  const [catalogStats, setCatalogStats] = useState({ totalLecturers: 0, totalSlides: 0 });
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

  const loadCatalogAndHealth = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const [healthRes, catalogRes] = await Promise.allSettled([
        fetchHealth(),
        fetchLecturers(),
      ]);

      if (healthRes.status === 'fulfilled') {
        setHealth(healthRes.value);
      }

      if (catalogRes.status === 'fulfilled') {
        const list = catalogRes.value?.lecturers || [];
        setLecturers(list);
        const totalSlides =
          catalogRes.value?.stats?.totalSlides ??
          list.reduce((acc, l) => acc + (l.slides?.length || 0), 0);
        setCatalogStats({
          totalLecturers: catalogRes.value?.stats?.totalLecturers ?? list.length,
          totalSlides,
        });
      } else {
        throw catalogRes.reason;
      }
    } catch (err) {
      setCatalogError(
        err?.message || 'Unable to load the UI MB II lecturer catalog.'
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
    async ({ lecturer, slide, difficulty }) => {
      if (!lecturer || !slide) return;
      setStartingViva(true);
      setStartError('');
      voice.stopAll();

      try {
        const res = await startViva({
          lecturerId: lecturer.id,
          slideId: slide.id,
          difficulty,
          studentName: prefs.studentName || undefined,
        });

        setActiveSession({
          ...res,
          lecturer: res.lecturer || lecturer,
          slide: res.slide || slide,
          exhibit: res.exhibit || slide.exhibit,
          difficulty,
        });
        setAutopsyReport(null);
        setScreen('chamber');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (err) {
        setStartError(
          err?.message || 'Could not summon the examiner. Please retry.'
        );
      } finally {
        setStartingViva(false);
      }
    },
    [prefs.studentName, voice]
  );

  const handleConcludeViva = useCallback(
    async ({ sessionState, elapsedSeconds, lecturer, slide, difficulty }) => {
      setConcluding(true);
      voice.stopAll();
      try {
        const report = await debriefViva({ sessionState });
        setAutopsyReport(report);
        setAutopsyMeta({ lecturer, slide, difficulty, elapsedSeconds });

        recordVivaResult({
          lecturerName: lecturer?.name,
          departmentLabel: lecturer?.departmentLabel,
          slideTitle: slide?.title,
          difficulty,
          overallScore: Math.round(Number(report?.overallScore ?? 0)),
          band: report?.band || 'Pass',
        });

        setScreen('autopsy');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (err) {
        // Fallback minimal docket if server unreachable during debrief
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
        setAutopsyMeta({ lecturer, slide, difficulty, elapsedSeconds });
        setScreen('autopsy');
      } finally {
        setConcluding(false);
      }
    },
    [voice, recordVivaResult]
  );

  return (
    <div className="relative min-h-screen bg-obsidian-950 text-vellum-100">
      {/* Archival Copperplate Grain Overlay */}
      <div className="archival-grain" aria-hidden="true" />

      <Navbar
        screen={screen}
        onNavigate={handleNavigate}
        health={health}
        hasClientKey={Boolean(apiKey)}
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
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            >
              <FoyerLanding
                stats={catalogStats}
                soundEnabled={prefs.soundEnabled}
                onEnterBoard={() => handleNavigate('board')}
                onQuickStartMode={(mode) => {
                  setBoardDifficulty(mode);
                  handleNavigate('board');
                }}
                onOpenCalibration={() => setCalibrationOpen(true)}
              />
            </motion.div>
          )}

          {screen === 'board' && (
            <motion.div
              key="board"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            >
              <ExaminationBoard
                lecturers={lecturers}
                loading={catalogLoading}
                error={catalogError}
                onRetryLoad={loadCatalogAndHealth}
                initialDifficulty={boardDifficulty}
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
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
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
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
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
                    });
                  }
                }}
                onEscalateImpossible={() => {
                  if (autopsyMeta?.lecturer && autopsyMeta?.slide) {
                    handleSummonExaminer({
                      lecturer: autopsyMeta.lecturer,
                      slide: autopsyMeta.slide,
                      difficulty: 'impossible',
                    });
                  }
                }}
                onReturnBoard={() => handleNavigate('board')}
              />
            </motion.div>
          )}
        </StageErrorBoundary>
      </main>

      {/* Debrief Generation Overlay */}
      <AnimatePresence>
        {concluding && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-obsidian-950/90 backdrop-blur-md"
          >
            <Sparkles className="h-8 w-8 animate-spin text-brass-300" />
            <div className="mt-4 font-serif text-3xl font-light text-vellum-50">
              Compiling Examiner&apos;s Marking Sheet...
            </div>
            <div className="mt-2 font-mono text-[10px] tracking-[0.24em] text-brass-400 uppercase">
              UNSEALING SLIDE AUDIT &amp; DISTINCTION MODEL ANSWERS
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
