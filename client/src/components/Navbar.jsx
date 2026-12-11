import React from 'react';
import { Volume2, VolumeX, Download, Lock } from 'lucide-react';

export default function Navbar({
  screen,
  onNavigate,
  soundEnabled,
  onToggleSound,
  onOpenCalibration,
  onLockHall,
  canInstallPWA,
  onInstallPWA,
  activeDifficulty,
}) {
  const inChamber = screen === 'chamber';
  const isImpossible = inChamber && activeDifficulty === 'impossible';

  return (
    <header
      className={`sticky top-0 z-40 transition-colors duration-300 ${
        isImpossible
          ? 'border-t-2 border-t-vermilion-bright border-b border-b-paper/15 bg-chamber/95 text-paper backdrop-blur-sm'
          : inChamber
          ? 'border-b border-paper/15 bg-chamber/95 text-paper backdrop-blur-sm'
          : 'border-b border-ink/15 bg-paper/95 text-ink backdrop-blur-sm'
      }`}
    >
      <div className="mx-auto flex h-16 max-w-[1360px] items-center justify-between gap-2 px-4 sm:px-8 lg:px-12">
        {/* Left: Minimal Swiss Editorial Wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('foyer')}
          className="group flex shrink-0 items-baseline gap-3 whitespace-nowrap text-left focus:outline-none"
        >
          <span className="font-display text-xl tracking-[-0.015em] sm:text-2xl">
            Viva Socrates
          </span>
          <span
            className={`hidden font-mono text-[10px] tracking-[0.16em] uppercase sm:inline ${
              inChamber ? 'text-paper/45' : 'text-ink-faint'
            }`}
          >
            UI · MB II
          </span>
        </button>

        {/* Right: Clean Editorial Links + Sound Toggle + Single Primary Action */}
        <nav aria-label="Primary navigation" className="flex shrink-0 items-center gap-3.5 sm:gap-7">
          <button
            type="button"
            onClick={() => onNavigate('foyer')}
            className={`hidden whitespace-nowrap py-1 text-sm transition-colors sm:inline-block ${
              screen === 'foyer'
                ? 'border-b border-ink font-medium text-ink'
                : inChamber
                ? 'text-paper/65 hover:text-paper'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Overview
          </button>

          <button
            type="button"
            onClick={() => onNavigate('board')}
            className={`${screen === 'foyer' ? 'hidden sm:inline-block' : 'inline-block'} whitespace-nowrap py-1 text-sm transition-colors ${
              screen === 'board'
                ? 'border-b border-ink font-medium text-ink'
                : inChamber
                ? 'text-paper/65 hover:text-paper'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Examiners
          </button>

          <button
            type="button"
            onClick={onOpenCalibration}
            aria-label="Open Voice and API settings"
            className={`whitespace-nowrap py-1 text-xs transition-colors sm:text-sm ${
              inChamber
                ? 'text-paper/65 hover:text-paper'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Voice &amp; API
          </button>

          <button
            type="button"
            onClick={onToggleSound}
            aria-label={soundEnabled ? 'Mute examination acoustics' : 'Enable examination acoustics'}
            title={soundEnabled ? 'Acoustics on' : 'Acoustics muted'}
            className={`p-1.5 transition-colors ${
              inChamber
                ? 'text-paper/65 hover:text-paper'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            {soundEnabled ? (
              <Volume2 className="h-4 w-4" />
            ) : (
              <VolumeX className="h-4 w-4 opacity-50" />
            )}
          </button>

          {onLockHall && (
            <button
              type="button"
              onClick={onLockHall}
              aria-label="Lock Examination Hall"
              title="Lock Examination Hall"
              className={`${
                screen === 'foyer' ? 'hidden sm:inline-flex' : 'inline-flex'
              } items-center justify-center p-1.5 transition-colors ${
                inChamber
                  ? 'text-paper/65 hover:text-paper'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          {screen === 'foyer' ? (
            <button
              type="button"
              onClick={() => onNavigate('board')}
              className="whitespace-nowrap bg-ink px-3.5 py-2 text-xs font-medium tracking-[0.04em] text-paper transition-colors hover:bg-vermilion sm:px-4"
            >
              Start Viva
            </button>
          ) : canInstallPWA ? (
            <button
              type="button"
              onClick={onInstallPWA}
              className={`hidden items-center gap-1.5 px-3.5 py-2 text-xs font-medium transition-colors sm:inline-flex ${
                inChamber
                  ? 'bg-paper text-ink hover:bg-paper-alt'
                  : 'bg-ink text-paper hover:bg-vermilion'
              }`}
            >
              <Download className="h-3.5 w-3.5" />
              Install App
            </button>
          ) : null}
        </nav>
      </div>
    </header>
  );
}
