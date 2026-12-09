import React from 'react';
import { Sliders, Volume2, VolumeX, Download } from 'lucide-react';

const STAGES = [
  { id: 'foyer', roman: 'I', label: 'Foyer' },
  { id: 'board', roman: 'II', label: 'Examination Board' },
  { id: 'chamber', roman: 'III', label: 'Viva Chamber' },
  { id: 'autopsy', roman: 'IV', label: 'Autopsy Report' },
];

export default function Navbar({
  screen,
  onNavigate,
  health,
  hasClientKey,
  soundEnabled,
  onToggleSound,
  onOpenCalibration,
  canInstallPWA,
  onInstallPWA,
  activeDifficulty,
}) {
  const isImpossible = screen === 'chamber' && activeDifficulty === 'impossible';
  const geminiLive = Boolean(health?.serverHasGeminiKey || hasClientKey);

  return (
    <header
      className={`sticky top-0 z-40 border-b backdrop-blur-md transition-colors duration-500 ${
        isImpossible
          ? 'border-arterial-500/30 bg-obsidian-950/90'
          : 'border-brass-500/20 bg-obsidian-950/85'
      }`}
    >
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between px-4 sm:px-6 lg:px-8">
        {/* Left: Monogram Crest & Title */}
        <button
          type="button"
          onClick={() => onNavigate('foyer')}
          className="group flex items-center gap-3 text-left focus:outline-none"
        >
          <span
            className={`flex h-8 w-8 items-center justify-center border font-serif text-base font-semibold tracking-wider transition-colors ${
              isImpossible
                ? 'border-arterial-500/50 bg-arterial-900/30 text-arterial-400'
                : 'border-brass-500/40 bg-obsidian-900 text-brass-300 group-hover:border-brass-300'
            }`}
          >
            VS
          </span>
          <div className="flex flex-col leading-none">
            <span className="font-serif text-lg font-medium tracking-[0.06em] text-vellum-100">
              VIVA SOCRATES
            </span>
            <span className="mt-0.5 font-mono text-[9px] tracking-[0.24em] text-vellum-500 uppercase">
              UI · MBBS II ORAL HALL
            </span>
          </div>
        </button>

        {/* Center: Roman Stage Breadcrumb (hidden on small mobile) */}
        <nav aria-label="Examination Stages" className="hidden md:flex items-center gap-1">
          {STAGES.map((stage, idx) => {
            const isActive = screen === stage.id;
            const isNavigable = stage.id === 'foyer' || stage.id === 'board';
            return (
              <React.Fragment key={stage.id}>
                <button
                  type="button"
                  disabled={!isNavigable && !isActive}
                  onClick={() => isNavigable && onNavigate(stage.id)}
                  className={`px-2.5 py-1 font-mono text-[10px] tracking-[0.2em] uppercase transition-colors ${
                    isActive
                      ? isImpossible
                        ? 'text-arterial-400 border-b border-arterial-400'
                        : 'text-brass-300 border-b border-brass-400'
                      : isNavigable
                      ? 'text-vellum-400 hover:text-vellum-100 cursor-pointer'
                      : 'text-vellum-500/45 cursor-default'
                  }`}
                >
                  <span className="mr-1.5 opacity-60">{stage.roman}.</span>
                  {stage.label}
                </button>
                {idx < STAGES.length - 1 && (
                  <span className="text-brass-600/35 select-none">/</span>
                )}
              </React.Fragment>
            );
          })}
        </nav>

        {/* Right: Engine Status, Audio Toggle, PWA Install, Calibration */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Engine Live Status Pill */}
          <button
            type="button"
            onClick={onOpenCalibration}
            title="Voice & Gemini Engine Calibration"
            className="hidden sm:inline-flex items-center gap-2 border border-brass-500/20 bg-obsidian-900/80 px-2.5 py-1 font-mono text-[10px] tracking-[0.16em] text-vellum-300 uppercase transition hover:border-brass-400/50"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                geminiLive ? 'bg-formalin-400 shadow-[0_0_8px_#82A896]' : 'bg-brass-400'
              }`}
            />
            {geminiLive ? 'Gemini Live' : 'Socratic Offline'}
          </button>

          {canInstallPWA && (
            <button
              type="button"
              onClick={onInstallPWA}
              className="hidden lg:inline-flex items-center gap-1.5 border border-brass-400/40 bg-brass-500/10 px-2.5 py-1 font-mono text-[10px] tracking-[0.16em] text-brass-300 uppercase transition hover:bg-brass-500/20"
            >
              <Download className="h-3 w-3" />
              Install App
            </button>
          )}

          <button
            type="button"
            onClick={onToggleSound}
            aria-label={soundEnabled ? 'Mute hall acoustics' : 'Enable hall acoustics'}
            title={soundEnabled ? 'Hall acoustics ON' : 'Hall acoustics MUTED'}
            className="flex h-8 w-8 items-center justify-center border border-brass-500/20 bg-obsidian-900/70 text-vellum-300 transition hover:border-brass-400/50 hover:text-brass-300"
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5 text-vellum-500" />}
          </button>

          <button
            type="button"
            onClick={onOpenCalibration}
            aria-label="Open Voice and API Calibration"
            title="Voice & Gemini API Calibration"
            className="inline-flex items-center gap-1.5 border border-brass-500/30 bg-obsidian-900/80 px-2.5 py-1.5 font-mono text-[10px] tracking-[0.18em] text-vellum-200 uppercase transition hover:border-brass-300 hover:text-brass-300 sm:px-3"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full sm:hidden ${
                geminiLive ? 'bg-formalin-400' : 'bg-brass-400'
              }`}
            />
            <Sliders className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Calibration</span>
          </button>
        </div>
      </div>
    </header>
  );
}
