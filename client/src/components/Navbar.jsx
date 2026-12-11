import React from 'react';
import { Lock } from 'lucide-react';

export default function Navbar({
  screen,
  onNavigate,
  onOpenCalibration,
  onLockHall,
  geminiConnected = false,
  activeDifficulty,
}) {
  const inChamber = screen === 'chamber';
  const isImpossible = inChamber && activeDifficulty === 'impossible';
  const showTopicsLink = screen === 'chamber' || screen === 'autopsy';

  return (
    <header
      className={`sticky top-0 z-40 transition-colors duration-300 ${
        isImpossible
          ? 'border-t-2 border-t-vermilion-bright border-b border-b-paper/15 bg-chamber text-paper'
          : inChamber
          ? 'border-b border-paper/15 bg-chamber text-paper'
          : 'border-b border-ink/15 bg-paper text-ink'
      }`}
    >
      <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-4 px-4 sm:px-8 lg:px-12">
        {/* Left: Minimal Wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('foyer')}
          className="shrink-0 whitespace-nowrap text-left font-display text-xl tracking-[-0.015em] focus:outline-none sm:text-2xl"
        >
          Viva Socrates
        </button>

        {/* Right: Minimalist 3-item Nav (Topics when in viva/report · Settings · Lock) */}
        <nav aria-label="Primary navigation" className="flex shrink-0 items-center gap-5 sm:gap-7">
          {showTopicsLink && (
            <button
              type="button"
              onClick={() => onNavigate('board')}
              className={`whitespace-nowrap py-1 text-sm transition-colors ${
                inChamber
                  ? 'text-paper/70 hover:text-paper'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Topics
            </button>
          )}

          <button
            type="button"
            onClick={onOpenCalibration}
            aria-label="Open Settings"
            className={`inline-flex items-center gap-2 whitespace-nowrap py-1 text-sm transition-colors ${
              inChamber
                ? 'text-paper/70 hover:text-paper'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            <span>Settings</span>
            {geminiConnected && (
              <span
                aria-label="Gemini connected"
                title="Gemini connected"
                className={`inline-block h-1.5 w-1.5 rounded-full ${
                  inChamber ? 'bg-sage-bright' : 'bg-sage'
                }`}
              />
            )}
          </button>

          {onLockHall && (
            <button
              type="button"
              onClick={onLockHall}
              aria-label="Lock app"
              title="Lock app"
              className={`inline-flex items-center justify-center p-1.5 transition-colors ${
                inChamber
                  ? 'text-paper/65 hover:text-paper'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </nav>
      </div>
    </header>
  );
}
