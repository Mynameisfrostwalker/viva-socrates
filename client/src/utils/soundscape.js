// Pure Web Audio API acoustic synthesizer for the Oral Examination Hall.
// Zero external audio files — crisp brass bell, mic shutter cues, ECG pip, and archival stamp.

let sharedAudioCtx = null;

function getCtx() {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/**
 * Synthesizes an authentic antique brass examination table bell.
 * Normal/Hard: warm resonant brass bell. Impossible: deeper ceremonial gong-bell with arterial tension.
 */
export function playExamBell(mode = 'normal', enabled = true) {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const isImpossible = mode === 'impossible';
    const baseFreq = isImpossible ? 392.0 : 523.25; // G4 vs C5

    // Inharmonic metallic bell overtone ratios
    const partials = [
      { ratio: 1.0, gain: 0.16, decay: isImpossible ? 2.4 : 1.9 },
      { ratio: 2.0, gain: 0.08, decay: 1.35 },
      { ratio: 2.756, gain: 0.055, decay: 0.95 },
      { ratio: 4.07, gain: 0.032, decay: 0.65 },
      { ratio: 5.404, gain: 0.018, decay: 0.42 },
    ];

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.001, now);
    master.gain.linearRampToValueAtTime(0.85, now + 0.008);
    master.gain.exponentialRampToValueAtTime(0.0008, now + (isImpossible ? 2.6 : 2.1));
    master.connect(ctx.destination);

    partials.forEach(({ ratio, gain, decay }) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq * ratio, now);

      g.gain.setValueAtTime(gain, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + decay);

      osc.connect(g);
      g.connect(master);
      osc.start(now);
      osc.stop(now + decay + 0.05);
    });

    // Subtle brass striker transient click
    const strikeOsc = ctx.createOscillator();
    const strikeGain = ctx.createGain();
    strikeOsc.type = 'triangle';
    strikeOsc.frequency.setValueAtTime(isImpossible ? 1850 : 2400, now);
    strikeOsc.frequency.exponentialRampToValueAtTime(620, now + 0.025);
    strikeGain.gain.setValueAtTime(0.09, now);
    strikeGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
    strikeOsc.connect(strikeGain);
    strikeGain.connect(ctx.destination);
    strikeOsc.start(now);
    strikeOsc.stop(now + 0.04);
  } catch {
    // Non-fatal if browser blocks autoplay before gesture
  }
}

/**
 * Tactile low-profile studio microphone open/close acoustic click.
 */
export function playMicCue(opening = true, enabled = true) {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    if (opening) {
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(780, now + 0.075);
    } else {
      osc.frequency.setValueAtTime(640, now);
      osc.frequency.exponentialRampToValueAtTime(410, now + 0.075);
    }

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.065, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  } catch {
    // Ignore
  }
}

/**
 * Gentle clinical ECG bedside telemetry pip (optional, off by default unless toggled).
 */
export function playEcgPip(stressIndex = 20, enabled = false) {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    // Subtle pitch shift reflecting stress
    const freq = Math.max(580, 740 - stressIndex * 1.1);
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.025, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  } catch {
    // Ignore
  }
}

/**
 * Archival examiner stamp impression thud on Autopsy Report reveal.
 */
export function playStampThud(enabled = true) {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.13);

    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  } catch {
    // Ignore
  }
}
