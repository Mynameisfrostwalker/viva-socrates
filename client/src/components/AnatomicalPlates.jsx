import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { playEcgPip } from '../utils/soundscape.js';

const PLATE_META = {
  heart: { index: 'Fig. 01', caption: 'Cor et Vasa Coronaria' },
  erythrocyte: { index: 'Fig. 02', caption: 'Peripheral Blood Film' },
  microscope: { index: 'Fig. 03', caption: 'Histopathology Optical Tube' },
  helix: { index: 'Fig. 04', caption: 'Receptor & Ligand Kinetics' },
  synapse: { index: 'Fig. 05', caption: 'Autonomic Synapse' },
  kidney: { index: 'Fig. 06', caption: 'Nephron & Acid-Base Axis' },
  lung: { index: 'Fig. 07', caption: 'Bronchial Tree' },
  microbe: { index: 'Fig. 08', caption: 'Microbiology & Immunoglobulin' },
};

const drawTransition = (delay = 0, duration = 1.4) => ({
  pathLength: { duration, delay, ease: [0.19, 1, 0.22, 1] },
  opacity: { duration: 0.4, delay },
});

function Path({
  d,
  delay = 0,
  duration = 1.35,
  strokeWidth = 1.05,
  stroke = 'currentColor',
  opacity = 0.88,
  dash,
  animated = true,
}) {
  if (!animated) {
    return (
      <path
        d={d}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={dash}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        opacity={opacity}
      />
    );
  }
  return (
    <motion.path
      d={d}
      stroke={stroke}
      strokeWidth={strokeWidth}
      strokeDasharray={dash}
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
      initial={{ pathLength: 0, opacity: 0 }}
      animate={{ pathLength: 1, opacity }}
      transition={drawTransition(delay, duration)}
    />
  );
}

function PlateHeart({ animated, accent }) {
  return (
    <g>
      {/* Anatomical Silhouette & Ventricles */}
      <Path
        animated={animated}
        delay={0.04}
        duration={1.65}
        strokeWidth={1.15}
        d="M158 58 C178 42, 206 46, 214 68 C220 84, 212 104, 204 114 C228 124, 244 152, 240 186 C235 228, 198 264, 152 292 C110 264, 78 232, 74 188 C70 148, 92 122, 114 114 C108 94, 114 70, 130 58 C140 50, 150 52, 158 58 Z"
      />
      {/* Aortic Arch & Great Vessels */}
      <Path
        animated={animated}
        delay={0.16}
        duration={1.35}
        strokeWidth={1.2}
        d="M142 114 C136 80, 146 42, 174 34 C198 28, 222 44, 224 72 C226 94, 218 112, 208 122"
      />
      <Path
        animated={animated}
        delay={0.28}
        duration={1.0}
        d="M164 38 L158 18 M182 34 L182 14 M200 38 L208 19"
        strokeWidth={0.95}
      />
      {/* Superior Vena Cava & Pulmonary Trunk */}
      <Path
        animated={animated}
        delay={0.24}
        duration={1.15}
        d="M116 112 L110 42 M130 108 L126 42"
        strokeWidth={0.95}
        opacity={0.72}
      />
      <Path
        animated={animated}
        delay={0.34}
        duration={1.25}
        d="M152 132 C164 106, 192 92, 232 94 M160 116 C140 104, 116 102, 86 108"
        strokeWidth={0.95}
        opacity={0.75}
      />
      {/* Interventricular Sulcus & Coronary Arterial Tree */}
      <Path
        animated={animated}
        delay={0.48}
        duration={1.5}
        stroke={accent}
        strokeWidth={1.25}
        opacity={0.95}
        d="M158 134 C150 162, 148 194, 154 234 C156 250, 154 268, 150 284"
      />
      <Path
        animated={animated}
        delay={0.6}
        duration={1.25}
        stroke={accent}
        strokeWidth={0.9}
        opacity={0.85}
        d="M154 156 C174 166, 194 184, 214 210 M150 182 C130 192, 112 208, 96 226 M152 212 C174 222, 190 236, 202 254"
      />
      {/* Fine Antique Copperplate Myocardial Hatching */}
      <Path
        animated={animated}
        delay={0.72}
        duration={1.15}
        strokeWidth={0.55}
        opacity={0.38}
        d="M94 152 C110 156, 126 160, 140 164 M88 174 C108 178, 126 184, 142 188 M92 198 C110 204, 126 210, 142 214 M170 148 C192 152, 212 156, 228 164 M176 172 C196 176, 216 184, 232 192 M176 198 C196 204, 212 212, 224 222"
      />
      {/* Delicate Atlas Leader Hairlines */}
      <Path
        animated={animated}
        delay={0.85}
        duration={0.85}
        strokeWidth={0.55}
        opacity={0.36}
        dash="2 4"
        d="M32 112 L94 112 M224 168 L286 168 M38 242 L114 242"
      />
    </g>
  );
}

function PlateErythrocyte({ animated, accent }) {
  return (
    <g>
      <Path animated={animated} delay={0.05} duration={1.4} strokeWidth={0.75} opacity={0.42} d="M160 28 A132 132 0 1 1 159.9 28 Z" />
      <Path animated={animated} delay={0.14} duration={1.1} strokeWidth={0.55} opacity={0.26} dash="3 5" d="M160 48 A112 112 0 1 1 159.9 48 Z" />
      <Path animated={animated} delay={0.2} duration={0.9} strokeWidth={0.5} opacity={0.22} d="M24 160 L296 160 M160 24 L160 296" />
      <Path animated={animated} delay={0.24} duration={1.1} strokeWidth={1.1} d="M112 108 A28 24 0 1 1 111.9 108 Z M112 116 A13 10 0 1 1 111.9 116 Z" />
      <Path animated={animated} delay={0.32} duration={1.1} strokeWidth={1.05} d="M214 96 A24 22 0 1 1 213.9 96 Z M214 103 A10 9 0 1 1 213.9 103 Z" />
      <Path animated={animated} delay={0.4} duration={1.1} strokeWidth={1.05} d="M98 206 A26 24 0 1 1 97.9 206 Z M98 214 A11 10 0 1 1 97.9 214 Z" />
      <Path
        animated={animated}
        delay={0.5}
        duration={1.3}
        stroke={accent}
        strokeWidth={1.35}
        opacity={0.95}
        d="M148 164 C166 140, 206 138, 230 162 C202 154, 174 166, 158 192 C148 206, 144 180, 148 164 Z"
      />
      <Path animated={animated} delay={0.6} duration={1.2} strokeWidth={1.15} d="M196 226 A34 32 0 1 1 195.9 226 Z" />
      <Path animated={animated} delay={0.7} duration={1.0} strokeWidth={0.9} opacity={0.75} d="M188 214 C206 206, 224 218, 220 238 C216 254, 192 254, 184 242 C178 232, 180 220, 188 214 Z" />
      <Path animated={animated} delay={0.82} duration={0.7} stroke={accent} strokeWidth={1.8} opacity={0.95} d="M170 232 L188 242" />
    </g>
  );
}

function PlateMicroscope({ animated, accent }) {
  return (
    <g>
      <Path animated={animated} delay={0.05} duration={1.35} strokeWidth={1.15} d="M174 36 L204 46 L176 134 L146 124 Z" />
      <Path animated={animated} delay={0.18} duration={1.0} strokeWidth={1.05} d="M170 26 L210 39 M142 124 L182 137 M152 136 L146 154 L164 160 L170 142" />
      <Path animated={animated} delay={0.32} duration={1.4} strokeWidth={1.2} d="M186 98 C228 112, 240 166, 214 214 C198 244, 168 256, 142 256" />
      <Path animated={animated} delay={0.46} duration={1.0} stroke={accent} strokeWidth={1.1} d="M214 148 A16 16 0 1 1 213.9 148 Z M214 156 A8 8 0 1 1 213.9 156 Z" />
      <Path animated={animated} delay={0.52} duration={1.1} strokeWidth={1.1} d="M88 184 L204 184 L204 192 L88 192 Z" />
      <Path animated={animated} delay={0.6} duration={0.9} stroke={accent} strokeWidth={0.95} d="M108 178 L184 178" />
      <Path animated={animated} delay={0.7} duration={1.25} strokeWidth={1.15} d="M134 194 L158 194 L152 216 L140 216 Z M82 268 C82 254, 120 250, 158 250 C198 250, 236 256, 238 274 L238 286 L82 286 Z" />
      <Path animated={animated} delay={0.82} duration={0.95} strokeWidth={0.65} opacity={0.42} dash="3 4" d="M146 248 L128 192 M146 248 L164 192 M156 156 L146 178" />
    </g>
  );
}

function PlateHelix({ animated, accent }) {
  return (
    <g>
      <Path
        animated={animated}
        delay={0.06}
        duration={1.55}
        strokeWidth={1.25}
        d="M96 36 C178 66, 178 114, 96 144 C178 174, 178 222, 96 252 C142 270, 172 282, 198 294"
      />
      <Path
        animated={animated}
        delay={0.18}
        duration={1.55}
        stroke={accent}
        strokeWidth={1.25}
        d="M224 36 C142 66, 142 114, 224 144 C142 174, 142 222, 224 252 C178 270, 148 282, 122 294"
      />
      <Path
        animated={animated}
        delay={0.42}
        duration={1.2}
        strokeWidth={0.8}
        opacity={0.58}
        d="M118 54 L202 54 M134 74 L186 74 M144 92 L176 92 M132 112 L188 112 M116 130 L204 130 M118 162 L202 162 M134 182 L186 182 M144 200 L176 200 M132 220 L188 220 M116 238 L204 238"
      />
      <Path animated={animated} delay={0.68} duration={0.95} stroke={accent} strokeWidth={1.05} d="M238 112 L262 126 L262 154 L238 168 L214 154 L214 126 Z" />
      <Path animated={animated} delay={0.8} duration={0.8} strokeWidth={0.7} opacity={0.5} d="M262 126 L284 114 M262 154 L284 166" />
    </g>
  );
}

function PlateSynapse({ animated, accent }) {
  return (
    <g>
      <Path
        animated={animated}
        delay={0.05}
        duration={1.5}
        strokeWidth={1.2}
        d="M142 26 L142 84 C100 94, 84 132, 92 162 C98 182, 126 192, 160 192 C194 192, 222 182, 228 162 C236 132, 220 94, 178 84 L178 26"
      />
      <Path animated={animated} delay={0.28} duration={1.1} strokeWidth={0.95} d="M132 132 A12 12 0 1 1 131.9 132 Z M164 116 A11 11 0 1 1 163.9 116 Z M188 142 A12 12 0 1 1 187.9 142 Z M154 156 A13 13 0 1 1 153.9 156 Z" />
      <Path animated={animated} delay={0.5} duration={1.0} stroke={accent} strokeWidth={1.15} dash="3 6" d="M120 204 L132 224 M160 202 L160 226 M200 204 L188 224" />
      <Path
        animated={animated}
        delay={0.55}
        duration={1.3}
        strokeWidth={1.25}
        d="M64 252 C92 228, 126 226, 160 228 C194 226, 228 228, 256 252"
      />
      <Path
        animated={animated}
        delay={0.68}
        duration={1.05}
        stroke={accent}
        strokeWidth={1.1}
        d="M116 222 L116 244 M126 222 L126 244 M155 220 L155 244 M165 220 L165 244 M194 222 L194 244 M204 222 L204 244"
      />
      <Path animated={animated} delay={0.82} duration={0.9} strokeWidth={0.7} opacity={0.42} d="M84 268 C124 254, 196 254, 236 268 M110 286 C140 278, 180 278, 210 286" />
    </g>
  );
}

function PlateKidney({ animated, accent }) {
  return (
    <g>
      <Path
        animated={animated}
        delay={0.05}
        duration={1.55}
        strokeWidth={1.2}
        d="M174 44 C122 40, 82 94, 84 162 C86 232, 124 282, 178 278 C212 276, 232 246, 224 214 C216 188, 192 184, 192 160 C192 136, 216 130, 224 104 C232 72, 210 46, 174 44 Z"
      />
      <Path
        animated={animated}
        delay={0.28}
        duration={1.2}
        strokeWidth={0.9}
        opacity={0.72}
        d="M126 88 L162 122 L116 122 Z M108 148 L152 158 L112 182 Z M124 214 L162 194 L144 242 Z"
      />
      <Path animated={animated} delay={0.46} duration={1.2} strokeWidth={1.1} d="M162 134 C190 144, 214 156, 234 176 L246 286 M160 184 C186 176, 206 184, 220 202 L230 286" />
      <Path
        animated={animated}
        delay={0.62}
        duration={1.4}
        stroke={accent}
        strokeWidth={1.2}
        d="M204 72 A16 16 0 1 1 203.9 72 Z M218 82 C244 82, 246 112, 226 118 L226 156 C226 168, 242 168, 242 156 L242 110 C258 102, 266 116, 266 136 L266 204"
      />
    </g>
  );
}

function PlateLung({ animated, accent }) {
  return (
    <g>
      <Path animated={animated} delay={0.05} duration={1.1} strokeWidth={1.2} d="M148 28 L148 118 M172 28 L172 118" />
      <Path animated={animated} delay={0.18} duration={0.8} strokeWidth={0.75} opacity={0.55} d="M148 44 L172 44 M148 60 L172 60 M148 76 L172 76 M148 92 L172 92 M148 108 L172 108" />
      <Path animated={animated} delay={0.22} duration={1.45} strokeWidth={1.15} d="M138 96 C96 106, 62 154, 58 228 C56 266, 94 274, 138 252 Z" />
      <Path animated={animated} delay={0.32} duration={1.45} strokeWidth={1.15} d="M182 96 C224 106, 258 154, 262 228 C264 266, 226 274, 182 252 Z" />
      <Path
        animated={animated}
        delay={0.5}
        duration={1.3}
        stroke={accent}
        strokeWidth={1.15}
        d="M160 116 L118 156 L92 146 M118 156 L98 192 L78 214 M118 156 L124 218 M160 116 L202 156 L228 146 M202 156 L222 192 L242 214 M202 156 L196 218"
      />
    </g>
  );
}

function PlateMicrobe({ animated, accent }) {
  return (
    <g>
      <Path animated={animated} delay={0.05} duration={1.35} strokeWidth={1.2} d="M114 96 L206 96 A44 44 0 0 1 206 184 L114 184 A44 44 0 0 1 114 96 Z" />
      <Path animated={animated} delay={0.22} duration={1.15} strokeWidth={0.8} opacity={0.6} dash="4 4" d="M120 110 L200 110 A30 30 0 0 1 200 170 L120 170 A30 30 0 0 1 120 110 Z" />
      <Path animated={animated} delay={0.36} duration={1.25} stroke={accent} strokeWidth={1.15} d="M126 140 C138 118, 156 162, 170 138 C182 118, 198 154, 206 138" />
      <Path animated={animated} delay={0.5} duration={1.2} strokeWidth={0.95} opacity={0.75} d="M70 124 C46 112, 38 134, 22 122 M70 142 C44 148, 40 168, 18 162 M70 160 C52 178, 42 198, 24 196" />
      <Path
        animated={animated}
        delay={0.68}
        duration={1.15}
        stroke={accent}
        strokeWidth={1.25}
        d="M160 280 L160 224 M160 224 L132 194 M160 224 L188 194 M144 206 L124 204 M176 206 L196 204"
      />
      <Path animated={animated} delay={0.82} duration={0.9} strokeWidth={0.65} opacity={0.38} dash="2 5" d="M160 40 A116 116 0 0 1 272 152" />
    </g>
  );
}

const PLATE_COMPONENTS = {
  heart: PlateHeart,
  erythrocyte: PlateErythrocyte,
  microscope: PlateMicroscope,
  helix: PlateHelix,
  synapse: PlateSynapse,
  kidney: PlateKidney,
  lung: PlateLung,
  microbe: PlateMicrobe,
};

/**
 * Open-air Gray's Anatomy copperplate engraving with optional pathLength draw.
 * Rendered directly on archival paper or matte chamber canvas — zero box frame, zero brackets.
 */
export function AnatomicalPlate({
  motif = 'heart',
  className = '',
  animated = true,
  accentColor = '#B81D24',
  showCaption = false,
}) {
  const prefersReduced = useReducedMotion();
  const PlateSvg = PLATE_COMPONENTS[motif] || PlateHeart;
  const meta = PLATE_META[motif] || PLATE_META.heart;
  const shouldAnimate = animated && !prefersReduced;

  return (
    <div className={`relative select-none ${className}`}>
      <svg
        viewBox="0 0 320 320"
        className="h-full w-full overflow-visible"
        role="img"
        aria-label={`${meta.index} ${meta.caption}`}
      >
        <PlateSvg animated={shouldAnimate} accent={accentColor} />
      </svg>

      {showCaption && (
        <div className="mt-3 flex items-center justify-between border-t border-ink/15 pt-2 font-mono text-[10px] tracking-[0.14em] text-ink-faint uppercase">
          <span>{meta.index}</span>
          <span className="truncate pl-3">{meta.caption}</span>
        </div>
      )}
    </div>
  );
}

/**
 * Minimal, theme-aware single-line Lead II ECG sweep.
 * Crisp ink trace — zero glowing blur, zero boxed chrome.
 */
export function LiveECGMonitor({
  bpm = 72,
  mode = 'normal',
  stressIndex = 20,
  audioEnabled = false,
  width = 128,
  height = 28,
  showBpmLabel = true,
  theme = 'dark',
}) {
  const canvasRef = useRef(null);
  const bpmRef = useRef(bpm);
  const modeRef = useRef(mode);
  const stressRef = useRef(stressIndex);
  const audioRef = useRef(audioEnabled);
  const themeRef = useRef(theme);

  bpmRef.current = bpm;
  modeRef.current = mode;
  stressRef.current = stressIndex;
  audioRef.current = audioEnabled;
  themeRef.current = theme;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const sampleECG = (phase) => {
      if (phase > 0.12 && phase < 0.21) {
        return Math.sin(((phase - 0.12) / 0.09) * Math.PI) * 0.18;
      }
      if (phase >= 0.25 && phase < 0.28) {
        return -Math.sin(((phase - 0.25) / 0.03) * Math.PI) * 0.22;
      }
      if (phase >= 0.28 && phase < 0.325) {
        return Math.sin(((phase - 0.28) / 0.045) * Math.PI) * 0.96;
      }
      if (phase >= 0.325 && phase < 0.365) {
        return -Math.sin(((phase - 0.325) / 0.04) * Math.PI) * 0.36;
      }
      if (phase >= 0.46 && phase < 0.62) {
        return Math.sin(((phase - 0.46) / 0.16) * Math.PI) * 0.28;
      }
      return 0;
    };

    const buffer = new Float32Array(width);
    let head = 0;
    let phase = 0;
    let prevPhase = 0;
    let lastTime = performance.now();
    let rafId = 0;

    const render = (now) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const currentBpm = Math.max(54, Math.min(165, bpmRef.current || 72));
      const beatsPerSec = currentBpm / 60;
      const sweepSpeed = 46;
      const steps = Math.max(1, Math.round(sweepSpeed * dt));

      for (let s = 0; s < steps; s += 1) {
        prevPhase = phase;
        phase = (phase + (beatsPerSec * dt) / steps) % 1;
        if (prevPhase < 0.295 && phase >= 0.295) {
          playEcgPip(stressRef.current, audioRef.current);
        }
        head = (head + 1) % width;
        buffer[head] = sampleECG(phase);
      }

      ctx.clearRect(0, 0, width, height);

      const isLight = themeRef.current === 'light';
      const isImpossible = modeRef.current === 'impossible' || stressRef.current >= 74;

      // Subtle baseline
      ctx.strokeStyle = isLight ? 'rgba(20, 19, 17, 0.12)' : 'rgba(245, 241, 232, 0.12)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(0, height * 0.62);
      ctx.lineTo(width, height * 0.62);
      ctx.stroke();

      const strokeRgb = isImpossible
        ? isLight
          ? '184, 29, 36'
          : '217, 38, 46'
        : isLight
        ? '20, 19, 17'
        : '245, 241, 232';

      const baseline = height * 0.62;
      const amp = height * 0.48;
      const gap = 8;

      for (let i = gap; i < width - 1; i += 1) {
        const idx1 = (head + i) % width;
        const idx2 = (head + i + 1) % width;
        if (idx2 < idx1) continue;
        const ageRatio = (i - gap) / (width - gap);
        ctx.strokeStyle = `rgba(${strokeRgb}, ${(ageRatio * ageRatio * 0.92).toFixed(3)})`;
        ctx.lineWidth = ageRatio > 0.85 ? 1.45 : 1.0;
        ctx.beginPath();
        ctx.moveTo(idx1, baseline - buffer[idx1] * amp);
        ctx.lineTo(idx2, baseline - buffer[idx2] * amp);
        ctx.stroke();
      }

      // Crisp mechanical pen tip (no neon blur)
      const tipY = baseline - buffer[head] * amp;
      ctx.fillStyle = `rgb(${strokeRgb})`;
      ctx.beginPath();
      ctx.arc(head, tipY, 1.75, 0, Math.PI * 2);
      ctx.fill();

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [width, height]);

  const isCritical = mode === 'impossible' || stressIndex >= 74;
  const labelColor =
    theme === 'light'
      ? isCritical
        ? 'text-vermilion'
        : 'text-ink'
      : isCritical
      ? 'text-vermilion-bright'
      : 'text-paper';

  return (
    <div className="inline-flex items-center gap-2.5">
      <canvas ref={canvasRef} style={{ width, height }} className="block" />
      {showBpmLabel && (
        <span className={`font-mono text-[11px] font-medium tabular-nums ${labelColor}`}>
          {Math.round(bpm)} <span className="opacity-55">BPM</span>
        </span>
      )}
    </div>
  );
}

/**
 * Analog Clinical Polygraph / Linear Oscillograph Ribbon.
 * Replaces the generic circular sci-fi voice orb with a razor-sharp,
 * calibrated horizontal medical chart recorder reacting smoothly at 60fps.
 */
export function ArterialOscilloscope({
  state = 'idle', // 'idle' | 'speaking' | 'listening' | 'deliberating' | 'transcribing'
  difficulty = 'normal',
  stressIndex = 20,
  getAudioData,
  interactiveEnergy = 0,
  width = 560,
  height = 88,
  theme = 'dark', // 'light' | 'dark'
  className = '',
}) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const [measuredWidth, setMeasuredWidth] = useState(width);

  const propsRef = useRef({
    state,
    difficulty,
    stressIndex,
    getAudioData,
    interactiveEnergy,
    theme,
  });
  propsRef.current = {
    state,
    difficulty,
    stressIndex,
    getAudioData,
    interactiveEnergy,
    theme,
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;

    const update = () => {
      const nextW = Math.max(220, Math.round(el.clientWidth || width));
      setMeasuredWidth(nextW);
    };
    update();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [width]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const w = measuredWidth;
    const h = height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);

    let rafId = 0;
    let smoothLevel = 0.06;
    let penPhase = 0;

    const render = (now) => {
      const {
        state: curState,
        difficulty: curDiff,
        getAudioData: sampler,
        interactiveEnergy: hoverEnergy,
        theme: curTheme,
      } = propsRef.current;

      const t = now * 0.001;
      const midY = h / 2;
      const isLight = curTheme === 'light';
      const isImpossible = curDiff === 'impossible';
      const isListening = curState === 'listening';
      const isSpeaking = curState === 'speaking';
      const isBusy = curState === 'deliberating' || curState === 'transcribing';

      let audio = { level: 0.04, samples: null };
      if (typeof sampler === 'function') {
        audio = sampler();
      } else {
        const synth =
          0.04 +
          hoverEnergy * 0.58 +
          Math.abs(Math.sin(t * 2.2)) * (0.04 + hoverEnergy * 0.14);
        audio = { level: synth, samples: null };
      }

      const targetLevel = isBusy
        ? 0.22 + 0.1 * Math.sin(t * 5.0)
        : Math.max(audio.level || 0.04, hoverEnergy * 0.55);

      smoothLevel += (targetLevel - smoothLevel) * 0.18;
      penPhase = (penPhase + (isSpeaking || isListening || hoverEnergy > 0.1 ? 0.012 : 0.004)) % 1;

      ctx.clearRect(0, 0, w, h);

      // Color tokens (flat crisp inks — zero neon blur)
      const baselineStroke = isLight
        ? 'rgba(20, 19, 17, 0.16)'
        : 'rgba(245, 241, 232, 0.16)';
      const tickStroke = isLight
        ? 'rgba(20, 19, 17, 0.22)'
        : 'rgba(245, 241, 232, 0.22)';

      const primaryRgb = isListening
        ? isLight
          ? '28, 92, 69'
          : '59, 154, 118'
        : isImpossible || (isLight && hoverEnergy > 0.25)
        ? isLight
          ? '184, 29, 36'
          : '217, 38, 46'
        : isLight
        ? '20, 19, 17'
        : '245, 241, 232';

      const secondaryRgb = isImpossible
        ? isLight
          ? '184, 29, 36'
          : '217, 38, 46'
        : isListening
        ? isLight
          ? '28, 92, 69'
          : '59, 154, 118'
        : isLight
        ? '184, 29, 36'
        : '217, 38, 46';

      // 1. Calibrated horizontal baseline & fine ruler ticks
      ctx.strokeStyle = baselineStroke;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(w, midY);
      ctx.stroke();

      const totalTicks = 40;
      ctx.strokeStyle = tickStroke;
      for (let i = 0; i <= totalTicks; i += 1) {
        const x = (i / totalTicks) * w;
        const isMajor = i % 5 === 0;
        const tickHalf = isMajor ? 5 : 2.5;
        ctx.lineWidth = isMajor ? 0.85 : 0.55;
        ctx.beginPath();
        ctx.moveTo(x, midY - tickHalf);
        ctx.lineTo(x, midY + tickHalf);
        ctx.stroke();
      }

      // 2. Subtle secondary harmonic trace (analog dual-pen chart echo)
      const samples = audio.samples;
      const points = 128;
      const maxAmp = h * 0.4;

      ctx.beginPath();
      for (let i = 0; i < points; i += 1) {
        const u = i / (points - 1);
        const x = u * w;
        const env = Math.sin(u * Math.PI);
        let rawVal = 0;
        if (samples && samples.length > 0) {
          const sIdx = Math.floor(u * samples.length) % samples.length;
          rawVal = samples[sIdx] * 0.65;
        } else {
          rawVal =
            Math.sin(u * 14 - t * 3.1) *
            Math.cos(u * 4 + t * 1.4) *
            (0.18 + smoothLevel * 0.72);
        }
        const y = midY + rawVal * env * maxAmp * 0.55;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `rgba(${secondaryRgb}, ${(0.18 + smoothLevel * 0.25).toFixed(3)})`;
      ctx.lineWidth = 0.9;
      ctx.stroke();

      // 3. Primary razor-sharp polygraph trace
      let activePeakX = w * 0.5;
      let activePeakY = midY;
      const focalU = isBusy ? penPhase : 0.72;

      ctx.beginPath();
      for (let i = 0; i < points; i += 1) {
        const u = i / (points - 1);
        const x = u * w;
        const env = Math.pow(Math.sin(u * Math.PI), 0.72);

        let wave = 0;
        if (isBusy) {
          // Measured scanning carrier while deliberating or transcribing
          const pulseDist = Math.abs(u - penPhase);
          const packet = Math.exp(-(pulseDist * pulseDist) / 0.012);
          wave = Math.sin(u * 38 - t * 7.5) * packet * 0.52;
        } else if (samples && samples.length > 0 && (isSpeaking || isListening)) {
          const sIdx = Math.floor(u * samples.length) % samples.length;
          const nextIdx = (sIdx + 1) % samples.length;
          const interp = (samples[sIdx] + samples[nextIdx]) * 0.5;
          const carrier = Math.sin(u * 20 + t * 5.0) * smoothLevel * 0.22;
          wave = interp * (0.85 + smoothLevel * 1.15) + carrier;
        } else {
          // Calm baseline pulse with subtle respiratory drift or hover excitation
          const drive = 0.09 + smoothLevel * 0.95;
          wave =
            (Math.sin(u * 18 + t * (2.6 + smoothLevel * 4.5)) * 0.55 +
              Math.sin(u * 31 - t * 3.8) * 0.28 +
              Math.cos(u * 7 + t * 1.6) * 0.17) *
            drive;
        }

        const clamped = Math.max(-0.98, Math.min(0.98, wave));
        const y = midY + clamped * env * maxAmp;

        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);

        if (Math.abs(u - focalU) < 1 / points) {
          activePeakX = x;
          activePeakY = y;
        }
      }
      ctx.strokeStyle = `rgba(${primaryRgb}, ${(0.78 + smoothLevel * 0.22).toFixed(3)})`;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.stroke();

      // 4. Crisp analog stylus hairline & ink nib point
      if (isSpeaking || isListening || isBusy || hoverEnergy > 0.15) {
        ctx.strokeStyle = `rgba(${secondaryRgb}, 0.32)`;
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(activePeakX, 8);
        ctx.lineTo(activePeakX, h - 8);
        ctx.stroke();

        ctx.fillStyle = `rgb(${secondaryRgb})`;
        ctx.beginPath();
        ctx.arc(activePeakX, activePeakY, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [measuredWidth, height]);

  return (
    <div ref={containerRef} className={`w-full select-none ${className}`}>
      <canvas
        ref={canvasRef}
        style={{ width: measuredWidth, height }}
        className="block w-full"
      />
    </div>
  );
}
