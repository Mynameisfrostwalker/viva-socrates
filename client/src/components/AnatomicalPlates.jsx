import React, { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { playEcgPip } from '../utils/soundscape.js';

const PLATE_META = {
  heart: { numeral: 'TABULA I', latin: 'COR ET VASA CORONARIA' },
  erythrocyte: { numeral: 'TABULA II', latin: 'HAEMA · LAMINA PERIPHERICA' },
  microscope: { numeral: 'TABULA III', latin: 'HISTOPATHOLOGIA · MICROSCOPICA' },
  helix: { numeral: 'TABULA IV', latin: 'PHARMACOLOGIA · RECEPTORES' },
  synapse: { numeral: 'TABULA V', latin: 'SYNAPSIS AUTONOMICA' },
  kidney: { numeral: 'TABULA VI', latin: 'NEPHRON · AEQUILIBRIUM ACIDI' },
  lung: { numeral: 'TABULA VII', latin: 'ARBOR BRONCHIALIS' },
  microbe: { numeral: 'TABULA VIII', latin: 'MICROBIOLOGIA ET IMMUNITAS' },
};

const drawTransition = (delay = 0, duration = 1.6) => ({
  pathLength: { duration, delay, ease: [0.22, 1, 0.36, 1] },
  opacity: { duration: 0.45, delay },
});

function Path({ d, delay = 0, duration = 1.5, strokeWidth = 1.15, stroke = 'currentColor', opacity = 0.85, dash, animated = true }) {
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
        delay={0.05}
        duration={1.9}
        strokeWidth={1.35}
        d="M158 58 C178 42, 206 46, 214 68 C220 84, 212 104, 204 114 C228 124, 244 152, 240 186 C235 228, 198 264, 152 292 C110 264, 78 232, 74 188 C70 148, 92 122, 114 114 C108 94, 114 70, 130 58 C140 50, 150 52, 158 58 Z"
      />
      {/* Aortic Arch & Great Vessels */}
      <Path
        animated={animated}
        delay={0.2}
        duration={1.5}
        strokeWidth={1.4}
        d="M142 114 C136 80, 146 42, 174 34 C198 28, 222 44, 224 72 C226 94, 218 112, 208 122"
      />
      <Path animated={animated} delay={0.35} duration={1.1} d="M164 38 L158 18 M182 34 L182 14 M200 38 L208 19" strokeWidth={1.1} />
      {/* Superior Vena Cava & Pulmonary Trunk */}
      <Path animated={animated} delay={0.3} duration={1.3} d="M116 112 L110 42 M130 108 L126 42" strokeWidth={1.1} opacity={0.7} />
      <Path
        animated={animated}
        delay={0.4}
        duration={1.4}
        d="M152 132 C164 106, 192 92, 232 94 M160 116 C140 104, 116 102, 86 108"
        strokeWidth={1.1}
        opacity={0.75}
      />
      {/* Interventricular Sulcus & Coronary Arterial Tree */}
      <Path
        animated={animated}
        delay={0.55}
        duration={1.8}
        stroke={accent}
        strokeWidth={1.35}
        opacity={0.92}
        d="M158 134 C150 162, 148 194, 154 234 C156 250, 154 268, 150 284"
      />
      <Path
        animated={animated}
        delay={0.7}
        duration={1.4}
        stroke={accent}
        strokeWidth={1.0}
        opacity={0.85}
        d="M154 156 C174 166, 194 184, 214 210 M150 182 C130 192, 112 208, 96 226 M152 212 C174 222, 190 236, 202 254"
      />
      {/* Myocardial Copperplate Hatching Lines */}
      <Path
        animated={animated}
        delay={0.85}
        duration={1.3}
        strokeWidth={0.65}
        opacity={0.36}
        d="M94 152 C110 156, 126 160, 140 164 M88 174 C108 178, 126 184, 142 188 M92 198 C110 204, 126 210, 142 214 M170 148 C192 152, 212 156, 228 164 M176 172 C196 176, 216 184, 232 192 M176 198 C196 204, 212 212, 224 222"
      />
      {/* Calibration Callout Ticks */}
      <Path animated={animated} delay={0.95} duration={0.9} strokeWidth={0.7} opacity={0.42} dash="2 4" d="M40 112 L94 112 M224 168 L280 168 M44 242 L114 242" />
    </g>
  );
}

function PlateErythrocyte({ animated, accent }) {
  return (
    <g>
      {/* Microscopic Field Reticle */}
      <Path animated={animated} delay={0.05} duration={1.5} strokeWidth={0.9} opacity={0.45} d="M160 28 A132 132 0 1 1 159.9 28 Z" />
      <Path animated={animated} delay={0.15} duration={1.2} strokeWidth={0.65} opacity={0.28} dash="3 5" d="M160 48 A112 112 0 1 1 159.9 48 Z" />
      <Path animated={animated} delay={0.2} duration={1} strokeWidth={0.65} opacity={0.25} d="M24 160 L296 160 M160 24 L160 296" />
      {/* Normal Biconcave Erythrocytes */}
      <Path animated={animated} delay={0.25} duration={1.2} strokeWidth={1.3} d="M112 108 A28 24 0 1 1 111.9 108 Z M112 116 A13 10 0 1 1 111.9 116 Z" />
      <Path animated={animated} delay={0.35} duration={1.2} strokeWidth={1.2} d="M214 96 A24 22 0 1 1 213.9 96 Z M214 103 A10 9 0 1 1 213.9 103 Z" />
      <Path animated={animated} delay={0.45} duration={1.2} strokeWidth={1.2} d="M98 206 A26 24 0 1 1 97.9 206 Z M98 214 A11 10 0 1 1 97.9 214 Z" />
      {/* Sickled Drepanocyte (UCH Haematology Signature!) */}
      <Path
        animated={animated}
        delay={0.55}
        duration={1.5}
        stroke={accent}
        strokeWidth={1.55}
        opacity={0.95}
        d="M148 164 C166 140, 206 138, 230 162 C202 154, 174 166, 158 192 C148 206, 144 180, 148 164 Z"
      />
      {/* Myeloblast with Auer Rod */}
      <Path animated={animated} delay={0.65} duration={1.4} strokeWidth={1.35} d="M196 226 A34 32 0 1 1 195.9 226 Z" />
      <Path animated={animated} delay={0.75} duration={1.2} strokeWidth={1.0} opacity={0.75} d="M188 214 C206 206, 224 218, 220 238 C216 254, 192 254, 184 242 C178 232, 180 220, 188 214 Z" />
      <Path animated={animated} delay={0.9} duration={0.8} stroke={accent} strokeWidth={2.0} opacity={0.95} d="M170 232 L188 242" />
    </g>
  );
}

function PlateMicroscope({ animated, accent }) {
  return (
    <g>
      {/* Brass Optical Tube & Eyepiece */}
      <Path animated={animated} delay={0.05} duration={1.5} strokeWidth={1.35} d="M174 36 L204 46 L176 134 L146 124 Z" />
      <Path animated={animated} delay={0.2} duration={1.1} strokeWidth={1.2} d="M170 26 L210 39 M142 124 L182 137 M152 136 L146 154 L164 160 L170 142" />
      {/* Curved C-Arm & Rack Focus Wheel */}
      <Path animated={animated} delay={0.35} duration={1.6} strokeWidth={1.4} d="M186 98 C228 112, 240 166, 214 214 C198 244, 168 256, 142 256" />
      <Path animated={animated} delay={0.5} duration={1.1} stroke={accent} strokeWidth={1.25} d="M214 148 A16 16 0 1 1 213.9 148 Z M214 156 A8 8 0 1 1 213.9 156 Z" />
      {/* Specimen Stage & Glass Slide */}
      <Path animated={animated} delay={0.55} duration={1.2} strokeWidth={1.3} d="M88 184 L204 184 L204 192 L88 192 Z" />
      <Path animated={animated} delay={0.65} duration={1.0} stroke={accent} strokeWidth={1.0} d="M108 178 L184 178" />
      {/* Condenser & Horseshoe Base */}
      <Path animated={animated} delay={0.75} duration={1.4} strokeWidth={1.35} d="M134 194 L158 194 L152 216 L140 216 Z M82 268 C82 254, 120 250, 158 250 C198 250, 236 256, 238 274 L238 286 L82 286 Z" />
      {/* Light Ray Cones */}
      <Path animated={animated} delay={0.88} duration={1.1} strokeWidth={0.75} opacity={0.45} dash="3 4" d="M146 248 L128 192 M146 248 L164 192 M156 156 L146 178" />
    </g>
  );
}

function PlateHelix({ animated, accent }) {
  return (
    <g>
      {/* Double Helix & Transmembrane Receptor Strands */}
      <Path
        animated={animated}
        delay={0.08}
        duration={1.8}
        strokeWidth={1.45}
        d="M96 36 C178 66, 178 114, 96 144 C178 174, 178 222, 96 252 C142 270, 172 282, 198 294"
      />
      <Path
        animated={animated}
        delay={0.22}
        duration={1.8}
        stroke={accent}
        strokeWidth={1.45}
        d="M224 36 C142 66, 142 114, 224 144 C142 174, 142 222, 224 252 C178 270, 148 282, 122 294"
      />
      {/* Hydrogen Bond Base-Pair Rungs */}
      <Path
        animated={animated}
        delay={0.5}
        duration={1.4}
        strokeWidth={0.95}
        opacity={0.62}
        d="M118 54 L202 54 M134 74 L186 74 M144 92 L176 92 M132 112 L188 112 M116 130 L204 130 M118 162 L202 162 M134 182 L186 182 M144 200 L176 200 M132 220 L188 220 M116 238 L204 238"
      />
      {/* Pharmacologic Ligand Hexagonal Ring */}
      <Path animated={animated} delay={0.78} duration={1.1} stroke={accent} strokeWidth={1.2} d="M238 112 L262 126 L262 154 L238 168 L214 154 L214 126 Z" />
      <Path animated={animated} delay={0.9} duration={0.9} strokeWidth={0.8} opacity={0.55} d="M262 126 L284 114 M262 154 L284 166" />
    </g>
  );
}

function PlateSynapse({ animated, accent }) {
  return (
    <g>
      {/* Presynaptic Axon Terminal Bulb */}
      <Path
        animated={animated}
        delay={0.05}
        duration={1.7}
        strokeWidth={1.4}
        d="M142 26 L142 84 C100 94, 84 132, 92 162 C98 182, 126 192, 160 192 C194 192, 222 182, 228 162 C236 132, 220 94, 178 84 L178 26"
      />
      {/* Synaptic Vesicles */}
      <Path animated={animated} delay={0.3} duration={1.2} strokeWidth={1.1} d="M132 132 A12 12 0 1 1 131.9 132 Z M164 116 A11 11 0 1 1 163.9 116 Z M188 142 A12 12 0 1 1 187.9 142 Z M154 156 A13 13 0 1 1 153.9 156 Z" />
      {/* Neurotransmitter Release Arc in Cleft */}
      <Path animated={animated} delay={0.55} duration={1.1} stroke={accent} strokeWidth={1.3} dash="3 6" d="M120 204 L132 224 M160 202 L160 226 M200 204 L188 224" />
      {/* Postsynaptic Dendritic Membrane & Receptors */}
      <Path
        animated={animated}
        delay={0.6}
        duration={1.5}
        strokeWidth={1.45}
        d="M64 252 C92 228, 126 226, 160 228 C194 226, 228 228, 256 252"
      />
      <Path
        animated={animated}
        delay={0.75}
        duration={1.2}
        stroke={accent}
        strokeWidth={1.25}
        d="M116 222 L116 244 M126 222 L126 244 M155 220 L155 244 M165 220 L165 244 M194 222 L194 244 M204 222 L204 244"
      />
      <Path animated={animated} delay={0.9} duration={1.0} strokeWidth={0.8} opacity={0.45} d="M84 268 C124 254, 196 254, 236 268 M110 286 C140 278, 180 278, 210 286" />
    </g>
  );
}

function PlateKidney({ animated, accent }) {
  return (
    <g>
      {/* Renal Capsule Silhouette */}
      <Path
        animated={animated}
        delay={0.05}
        duration={1.8}
        strokeWidth={1.4}
        d="M174 44 C122 40, 82 94, 84 162 C86 232, 124 282, 178 278 C212 276, 232 246, 224 214 C216 188, 192 184, 192 160 C192 136, 216 130, 224 104 C232 72, 210 46, 174 44 Z"
      />
      {/* Medullary Pyramids & Calyces */}
      <Path
        animated={animated}
        delay={0.3}
        duration={1.4}
        strokeWidth={1.05}
        opacity={0.75}
        d="M126 88 L162 122 L116 122 Z M108 148 L152 158 L112 182 Z M124 214 L162 194 L144 242 Z"
      />
      {/* Renal Pelvis & Ureter */}
      <Path animated={animated} delay={0.5} duration={1.4} strokeWidth={1.3} d="M162 134 C190 144, 214 156, 234 176 L246 286 M160 184 C186 176, 206 184, 220 202 L230 286" />
      {/* Highlighted Nephron & Loop of Henle Inset */}
      <Path
        animated={animated}
        delay={0.68}
        duration={1.6}
        stroke={accent}
        strokeWidth={1.35}
        d="M204 72 A16 16 0 1 1 203.9 72 Z M218 82 C244 82, 246 112, 226 118 L226 156 C226 168, 242 168, 242 156 L242 110 C258 102, 266 116, 266 136 L266 204"
      />
    </g>
  );
}

function PlateLung({ animated, accent }) {
  return (
    <g>
      {/* Trachea & Cartilaginous Rings */}
      <Path animated={animated} delay={0.05} duration={1.2} strokeWidth={1.4} d="M148 28 L148 118 M172 28 L172 118" />
      <Path animated={animated} delay={0.2} duration={0.9} strokeWidth={0.9} opacity={0.6} d="M148 44 L172 44 M148 60 L172 60 M148 76 L172 76 M148 92 L172 92 M148 108 L172 108" />
      {/* Pleural Outlines */}
      <Path animated={animated} delay={0.25} duration={1.7} strokeWidth={1.3} d="M138 96 C96 106, 62 154, 58 228 C56 266, 94 274, 138 252 Z" />
      <Path animated={animated} delay={0.35} duration={1.7} strokeWidth={1.3} d="M182 96 C224 106, 258 154, 262 228 C264 266, 226 274, 182 252 Z" />
      {/* Bronchial Tree Bifurcations */}
      <Path
        animated={animated}
        delay={0.55}
        duration={1.5}
        stroke={accent}
        strokeWidth={1.3}
        d="M160 116 L118 156 L92 146 M118 156 L98 192 L78 214 M118 156 L124 218 M160 116 L202 156 L228 146 M202 156 L222 192 L242 214 M202 156 L196 218"
      />
    </g>
  );
}

function PlateMicrobe({ animated, accent }) {
  return (
    <g>
      {/* Bacillary / Parasitic Capsule & Flagella */}
      <Path animated={animated} delay={0.05} duration={1.5} strokeWidth={1.4} d="M114 96 L206 96 A44 44 0 0 1 206 184 L114 184 A44 44 0 0 1 114 96 Z" />
      <Path animated={animated} delay={0.25} duration={1.3} strokeWidth={0.95} opacity={0.65} dash="4 4" d="M120 110 L200 110 A30 30 0 0 1 200 170 L120 170 A30 30 0 0 1 120 110 Z" />
      {/* Nucleoid & Plasmids */}
      <Path animated={animated} delay={0.4} duration={1.4} stroke={accent} strokeWidth={1.3} d="M126 140 C138 118, 156 162, 170 138 C182 118, 198 154, 206 138" />
      {/* Undulating Flagella */}
      <Path animated={animated} delay={0.55} duration={1.4} strokeWidth={1.1} opacity={0.8} d="M70 124 C46 112, 38 134, 22 122 M70 142 C44 148, 40 168, 18 162 M70 160 C52 178, 42 198, 24 196" />
      {/* Immunoglobulin Y-Antibody Engaging Epitope */}
      <Path
        animated={animated}
        delay={0.75}
        duration={1.3}
        stroke={accent}
        strokeWidth={1.45}
        d="M160 280 L160 224 M160 224 L132 194 M160 224 L188 194 M144 206 L124 204 M176 206 L196 204"
      />
      {/* Complement Ring Arcs */}
      <Path animated={animated} delay={0.9} duration={1.0} strokeWidth={0.75} opacity={0.4} dash="2 5" d="M160 40 A116 116 0 0 1 272 152" />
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
 * Framed Gray's Anatomy copperplate illustration with optional Framer Motion pathLength draw.
 */
export function AnatomicalPlate({
  motif = 'heart',
  className = '',
  animated = true,
  accentColor = '#D62839',
  showCaption = true,
  compact = false,
}) {
  const PlateSvg = PLATE_COMPONENTS[motif] || PlateHeart;
  const meta = PLATE_META[motif] || PLATE_META.heart;

  return (
    <div className={`relative select-none ${className}`}>
      <svg
        viewBox="0 0 320 320"
        className="w-full h-full overflow-visible"
        aria-label={`${meta.numeral} ${meta.latin}`}
      >
        {/* Subtle engraved architectural corner marks */}
        {!compact && (
          <g stroke="currentColor" strokeOpacity="0.22" strokeWidth="0.7" fill="none">
            <path d="M12 26 L12 12 L26 12" />
            <path d="M294 12 L308 12 L308 26" />
            <path d="M12 294 L12 308 L26 308" />
            <path d="M294 308 L308 308 L308 294" />
          </g>
        )}
        <PlateSvg animated={animated} accent={accentColor} />
      </svg>

      {showCaption && (
        <div className="mt-2 flex items-center justify-between border-t border-brass-500/20 pt-1.5 font-mono text-[10px] tracking-[0.22em] text-vellum-400 uppercase">
          <span>{meta.numeral}</span>
          <span className="truncate pl-3 text-brass-300/80">{meta.latin}</span>
        </div>
      )}
    </div>
  );
}

/**
 * Real-time sweeping P-QRS-T Electrocardiograph Canvas Monitor.
 * Reacts smoothly to difficulty & stressIndex (72 BPM -> 94 BPM -> 122+ BPM).
 */
export function LiveECGMonitor({
  bpm = 72,
  mode = 'normal',
  stressIndex = 20,
  audioEnabled = false,
  width = 180,
  height = 38,
  showBpmLabel = true,
}) {
  const canvasRef = useRef(null);
  const bpmRef = useRef(bpm);
  const modeRef = useRef(mode);
  const stressRef = useRef(stressIndex);
  const audioRef = useRef(audioEnabled);

  bpmRef.current = bpm;
  modeRef.current = mode;
  stressRef.current = stressIndex;
  audioRef.current = audioEnabled;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    // P-QRS-T cardiac cycle normalized shape function over phase [0, 1)
    const sampleECG = (phase) => {
      // P wave
      if (phase > 0.12 && phase < 0.21) {
        const u = (phase - 0.12) / 0.09;
        return Math.sin(u * Math.PI) * 0.18;
      }
      // Q dip
      if (phase >= 0.25 && phase < 0.28) {
        const u = (phase - 0.25) / 0.03;
        return -Math.sin(u * Math.PI) * 0.22;
      }
      // R spike
      if (phase >= 0.28 && phase < 0.325) {
        const u = (phase - 0.28) / 0.045;
        return Math.sin(u * Math.PI) * 0.96;
      }
      // S dip
      if (phase >= 0.325 && phase < 0.365) {
        const u = (phase - 0.325) / 0.04;
        return -Math.sin(u * Math.PI) * 0.36;
      }
      // T wave
      if (phase >= 0.46 && phase < 0.62) {
        const u = (phase - 0.46) / 0.16;
        return Math.sin(u * Math.PI) * 0.3;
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
      const sweepSpeed = 52; // px/sec
      const steps = Math.max(1, Math.round(sweepSpeed * dt));

      for (let s = 0; s < steps; s += 1) {
        prevPhase = phase;
        phase = (phase + (beatsPerSec * dt) / steps) % 1;
        // Fire subtle cardiac pip right at R-wave peak if user enabled ECG audio
        if (prevPhase < 0.295 && phase >= 0.295) {
          playEcgPip(stressRef.current, audioRef.current);
        }
        head = (head + 1) % width;
        buffer[head] = sampleECG(phase);
      }

      ctx.clearRect(0, 0, width, height);

      // Subtle millimeter ECG grid hairlines
      ctx.strokeStyle = 'rgba(196, 154, 76, 0.09)';
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(0, height * 0.56);
      ctx.lineTo(width, height * 0.56);
      ctx.stroke();

      const isImpossible = modeRef.current === 'impossible' || stressRef.current >= 72;
      const strokeRgb = isImpossible
        ? '240, 68, 88'
        : modeRef.current === 'hard'
        ? '226, 198, 135'
        : '130, 168, 150';

      const baseline = height * 0.6;
      const amp = height * 0.46;

      // Phosphor trailing segments (oldest faded, newest luminous)
      const gap = 10;
      for (let i = gap; i < width - 1; i += 1) {
        const idx1 = (head + i) % width;
        const idx2 = (head + i + 1) % width;
        if (idx2 < idx1) continue; // avoid wrap line
        const ageRatio = (i - gap) / (width - gap);
        ctx.strokeStyle = `rgba(${strokeRgb}, ${(ageRatio * ageRatio * 0.95).toFixed(3)})`;
        ctx.lineWidth = ageRatio > 0.85 ? 1.8 : 1.25;
        ctx.beginPath();
        ctx.moveTo(idx1, baseline - buffer[idx1] * amp);
        ctx.lineTo(idx2, baseline - buffer[idx2] * amp);
        ctx.stroke();
      }

      // Luminous leading cathode dot
      const tipY = baseline - buffer[head] * amp;
      ctx.fillStyle = `rgba(${strokeRgb}, 1)`;
      ctx.shadowColor = `rgba(${strokeRgb}, 0.9)`;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(head, tipY, 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [width, height]);

  const isCrimson = mode === 'impossible' || stressIndex >= 72;

  return (
    <div className="inline-flex items-center gap-2.5">
      <canvas
        ref={canvasRef}
        style={{ width, height }}
        className="block rounded-[2px] border border-brass-500/15 bg-obsidian-950/80"
      />
      {showBpmLabel && (
        <div className="flex flex-col leading-none font-mono">
          <span
            className={`text-xs font-semibold tabular-nums ${
              isCrimson
                ? 'text-arterial-400'
                : mode === 'hard'
                ? 'text-brass-300'
                : 'text-formalin-400'
            }`}
          >
            {Math.round(bpm)} <span className="text-[9px] font-normal opacity-75">BPM</span>
          </span>
          <span className="mt-0.5 text-[9px] tracking-[0.18em] text-vellum-500 uppercase">
            ECG II
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * 60fps HTML5 Canvas Arterial Voice Oscilloscope & Engraved Brass Astrolabe.
 * Drives smoothly off real Web Audio AnalyserNode data (mic or Gemini TTS) or interactive pointer energy.
 */
export function ArterialOscilloscope({
  state = 'idle', // 'idle' | 'speaking' | 'listening' | 'deliberating' | 'transcribing'
  difficulty = 'normal',
  stressIndex = 20,
  getAudioData,
  interactiveEnergy = 0,
  size = 300,
  className = '',
}) {
  const canvasRef = useRef(null);
  const propsRef = useRef({ state, difficulty, stressIndex, getAudioData, interactiveEnergy });
  propsRef.current = { state, difficulty, stressIndex, getAudioData, interactiveEnergy };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.scale(dpr, dpr);

    let rafId = 0;
    let smoothLevel = 0.08;
    let angle = 0;

    const render = (now) => {
      const {
        state: curState,
        difficulty: curDiff,
        stressIndex: curStress,
        getAudioData: sampler,
        interactiveEnergy: hoverEnergy,
      } = propsRef.current;

      const t = now * 0.001;
      const cx = size / 2;
      const cy = size / 2;
      const maxR = size * 0.44;

      let audio = { level: 0.05, samples: null };
      if (typeof sampler === 'function') {
        audio = sampler();
      } else {
        const synth = 0.08 + hoverEnergy * 0.55 + Math.abs(Math.sin(t * 2.1)) * (0.06 + hoverEnergy * 0.16);
        audio = { level: synth, samples: null };
      }

      const targetLevel =
        curState === 'deliberating' || curState === 'transcribing'
          ? 0.24 + 0.12 * Math.sin(t * 5.2)
          : Math.max(audio.level || 0.05, hoverEnergy * 0.45);

      smoothLevel += (targetLevel - smoothLevel) * 0.18;
      angle += (curState === 'deliberating' ? 0.018 : 0.004) + smoothLevel * 0.01;

      ctx.clearRect(0, 0, size, size);

      const isImpossible = curDiff === 'impossible';
      const isListening = curState === 'listening';
      const isSpeaking = curState === 'speaking';

      // Palette shifts atmospherically by state & examination mode
      const primaryRgb = isListening
        ? '130, 168, 150' // Formalin sage / candidate speaking
        : isImpossible
        ? '228, 52, 72' // Arterial crimson / Impossible examiner
        : curDiff === 'hard'
        ? '226, 180, 96' // Sharp amber-brass
        : '212, 176, 106'; // Antique surgical brass

      const secondaryRgb = isImpossible ? '196, 154, 76' : '214, 40, 57';

      // 1. Ambient Radial Core Halo
      const haloR = maxR * (0.78 + smoothLevel * 0.36);
      const grad = ctx.createRadialGradient(cx, cy, maxR * 0.06, cx, cy, haloR);
      grad.addColorStop(0, `rgba(${primaryRgb}, ${(0.18 + smoothLevel * 0.28).toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(${primaryRgb}, ${(0.05 + smoothLevel * 0.08).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(7, 8, 10, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
      ctx.fill();

      // 2. Engraved Outer Brass Compass Ring + Calibrated Degree Ticks
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle * 0.35);

      ctx.strokeStyle = `rgba(${primaryRgb}, 0.24)`;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.arc(0, 0, maxR, 0, Math.PI * 2);
      ctx.stroke();

      // 36 fine surgical dial ticks
      for (let i = 0; i < 36; i += 1) {
        const theta = (i / 36) * Math.PI * 2;
        const isMajor = i % 3 === 0;
        const rInner = maxR - (isMajor ? 9 : 4.5);
        ctx.strokeStyle = isMajor ? `rgba(${primaryRgb}, 0.5)` : `rgba(${primaryRgb}, 0.2)`;
        ctx.lineWidth = isMajor ? 1.0 : 0.65;
        ctx.beginPath();
        ctx.moveTo(Math.cos(theta) * rInner, Math.sin(theta) * rInner);
        ctx.lineTo(Math.cos(theta) * maxR, Math.sin(theta) * maxR);
        ctx.stroke();
      }
      ctx.restore();

      // 3. Counter-rotating Dashed Astrolabe Inner Ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-angle * 0.7);
      ctx.setLineDash([4, 7]);
      ctx.strokeStyle = `rgba(${secondaryRgb}, ${(0.22 + (curStress / 100) * 0.25).toFixed(3)})`;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(0, 0, maxR * 0.78, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // 4. Reactive Organic Arterial Circular Waveform Rings (2 Harmonics)
      const samples = audio.samples;
      const pointCount = 96;
      const baseR = maxR * 0.54;

      for (let layer = 0; layer < 2; layer += 1) {
        ctx.beginPath();
        const layerScale = layer === 0 ? 1 : 0.62;
        const phaseOffset = layer * 1.4;

        for (let i = 0; i <= pointCount; i += 1) {
          const frac = i / pointCount;
          const theta = frac * Math.PI * 2;
          let sampleVal = 0;

          if (samples && samples.length > 0) {
            const sIdx = Math.floor(frac * samples.length) % samples.length;
            sampleVal = samples[sIdx];
          } else {
            sampleVal =
              Math.sin(theta * 4 + t * 3.1 + phaseOffset) * 0.55 +
              Math.cos(theta * 7 - t * 2.2) * 0.3;
          }

          const harmonic =
            Math.sin(theta * (layer === 0 ? 3 : 5) + t * (isSpeaking || isListening ? 4.2 : 1.5)) *
            (3 + smoothLevel * 12);

          const displacement = sampleVal * (14 + smoothLevel * 38) * layerScale + harmonic * layerScale;
          const r = baseR + displacement;
          const x = cx + Math.cos(theta) * r;
          const y = cy + Math.sin(theta) * r;

          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        ctx.closePath();
        ctx.strokeStyle =
          layer === 0
            ? `rgba(${primaryRgb}, ${(0.72 + smoothLevel * 0.28).toFixed(3)})`
            : `rgba(${secondaryRgb}, ${(0.32 + smoothLevel * 0.35).toFixed(3)})`;
        ctx.lineWidth = layer === 0 ? 1.85 : 1.05;
        if (layer === 0) {
          ctx.shadowColor = `rgba(${primaryRgb}, 0.55)`;
          ctx.shadowBlur = 12;
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      // 5. Horizontal Real-Time Arterial Oscilloscope Trace across the Diameter
      const traceSpan = maxR * 1.34;
      const startX = cx - traceSpan / 2;
      const tracePts = 64;
      ctx.beginPath();
      for (let i = 0; i < tracePts; i += 1) {
        const u = i / (tracePts - 1);
        const x = startX + u * traceSpan;
        const windowEnv = Math.sin(u * Math.PI);
        const sVal = samples
          ? samples[i % samples.length]
          : Math.sin(u * 16 + t * 5.2) * (0.2 + smoothLevel * 0.85) *
            Math.cos(u * 5 - t * 2.4);
        const y = cy + sVal * windowEnv * (18 + smoothLevel * 44);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `rgba(242, 237, 226, ${(0.5 + smoothLevel * 0.48).toFixed(3)})`;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // 6. Central Engraved Crosshair Jewel
      ctx.strokeStyle = `rgba(${primaryRgb}, 0.35)`;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(cx - 8, cy);
      ctx.lineTo(cx + 8, cy);
      ctx.moveTo(cx, cy - 8);
      ctx.lineTo(cx, cy + 8);
      ctx.stroke();

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [size]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: size, height: size }}
      className={`block select-none ${className}`}
    />
  );
}
