// Dual-Examiner Panel State Machine & Psychometric Adaptive Viva Controller (§3 & §4)
// Manages: 4-Phase Nigerian Oral Arc, live damped thetaEstimate [0-100], 5-domain competenciesLive,
// borderlineStatus, 5 adaptive policies, Priority P0-P6 Speaker Handoff State Machine with
// 2-turn anti-thrash floor lock, and Early-Mastery Closure Guard.

export const PHASE_META = {
  phase1_inspection: {
    id: 'phase1_inspection',
    label: 'Presentation & Inspection',
    shortLabel: 'Phase I · Inspection',
    preferredMoves: ['opening', 'clarifying'],
  },
  phase2_drill: {
    id: 'phase2_drill',
    label: 'Classification & Mechanism',
    shortLabel: 'Phase II · Core Drill',
    preferredMoves: ['probing', 'clarifying', 'counter', 'rapid_fire'],
  },
  phase3_external_pivot: {
    id: 'phase3_external_pivot',
    label: 'External Cross-Discipline Pivot',
    shortLabel: 'Phase III · Cross-Discipline',
    preferredMoves: ['connecting', 'counter', 'hypothetical', 'rapid_fire'],
  },
  phase4_safety_synthesis: {
    id: 'phase4_safety_synthesis',
    label: 'Safety Gate & Synthesis',
    shortLabel: 'Phase IV · Safety & Synthesis',
    preferredMoves: ['hypothetical', 'counter', 'summarize'],
  },
};

export const BASE_ASSESSMENT_SCORE = {
  correct_deep: 86,
  correct_surface: 63,
  partial: 49,
  wrong_direction: 25,
  dont_know: 18,
  begs_for_answer: 12,
};

export function clamp(val, min = 0, max = 100) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * Resolves panelMode cleanly with 100% v1 backward compatibility (§3.2).
 * Omitted panelMode -> "internal" for normal, "panel" for hard/impossible.
 */
export function resolvePanelMode(panelMode, difficulty = 'normal') {
  const raw = String(panelMode || '').trim().toLowerCase();
  if (raw === 'panel' || raw === 'internal' || raw === 'external') {
    return raw;
  }
  return difficulty === 'normal' ? 'internal' : 'panel';
}

export function getInitialTheta(difficulty = 'normal') {
  if (difficulty === 'impossible') return 64;
  if (difficulty === 'hard') return 54;
  return 50;
}

export function getInitialCompetenciesLive() {
  return {
    recall: 50,
    mechanism: 50,
    clinicalSafety: 90,
    classification: 55,
    synthesis: 50,
  };
}

export function getInitialPanelDemeanor(panelMode) {
  if (panelMode === 'panel') {
    return { internal: 'chairing', external: 'observing' };
  }
  if (panelMode === 'external') {
    return { internal: null, external: 'chairing' };
  }
  return { internal: 'chairing', external: null };
}

/**
 * Damped Bayesian/Elo-style live ability estimate update (§4.1).
 */
export function computeThetaUpdate({
  prevTheta,
  turnNumber,
  assessment,
  newlyDefendedCount = 0,
  matchedTrapsCount = 0,
  matchedFormulasCount = 0,
  phase = 'phase1_inspection',
  hasStructuredInspection = false,
  hasClassificationStructure = false,
  redFlagRecoveredThisTurn = false,
  redFlagTriggered = null,
  vagueAdrRejected = false,
  bluffOutcome = null,
  wordCount = 0,
  responseTimeSec = null,
  difficulty = 'normal',
}) {
  const safePrevTheta = Number.isFinite(Number(prevTheta))
    ? clamp(prevTheta, 0, 100)
    : getInitialTheta(difficulty);
  const base = BASE_ASSESSMENT_SCORE[assessment] ?? 48;
  let delta = 0;

  if (newlyDefendedCount >= 1) delta += 6;
  if (newlyDefendedCount >= 2) delta += 3;
  if (matchedTrapsCount >= 1) delta += 5;
  if (matchedFormulasCount >= 1) delta += 4;
  if (phase === 'phase1_inspection' && hasStructuredInspection) delta += 4;
  if (hasClassificationStructure) delta += 4;
  if (redFlagRecoveredThisTurn) delta += 5;
  if (phase === 'phase1_inspection' && !hasStructuredInspection && wordCount < 15) delta -= 5;
  if (Number.isFinite(Number(responseTimeSec)) && Number(responseTimeSec) > 25) {
    delta -= difficulty === 'impossible' ? 7 : 4;
  }
  if (redFlagTriggered) {
    delta -= redFlagTriggered.severity === 'fatal' ? 30 : 18;
  }
  if (vagueAdrRejected) {
    delta -= 8;
  }
  if (bluffOutcome === 'caught') {
    delta += 10;
  } else if (bluffOutcome === 'trapped') {
    delta -= 12;
  }

  const targetScore = clamp(base + delta, 0, 100);
  const t = Math.max(1, Number(turnNumber) || 1);
  const alpha =
    redFlagTriggered?.severity === 'fatal'
      ? 0.48
      : 0.36 / (1 + 0.14 * (t - 1));

  let nextTheta = clamp(safePrevTheta + alpha * (targetScore - safePrevTheta), 0, 100);
  if (redFlagRecoveredThisTurn && !redFlagTriggered) {
    nextTheta = clamp(nextTheta + 4, 0, 100);
  }
  if (bluffOutcome === 'caught' && !redFlagTriggered) {
    nextTheta = clamp(nextTheta + 5, 0, 100);
  }

  return {
    thetaEstimate: nextTheta,
    turnTargetScore: targetScore,
    alpha: Math.round(alpha * 1000) / 1000,
  };
}

/**
 * Live borderline/distinction standing (§4.1).
 */
export function computeBorderlineStatus({
  thetaEstimate,
  redFlagsTriggered = [],
  deepStreak = 0,
}) {
  const flags = Array.isArray(redFlagsTriggered) ? redFlagsTriggered : [];
  const fatalFlags = flags.filter((f) => f?.severity === 'fatal');
  const unrecoveredFatal = fatalFlags.filter((f) => f.status !== 'recovered' && !f.recovered).length;

  if (thetaEstimate < 45 || unrecoveredFatal >= 1) {
    return 'fail_risk';
  }
  if (thetaEstimate < 50) {
    return 'borderline_rescue';
  }
  if (thetaEstimate < 60) {
    return 'pass_track';
  }
  if (thetaEstimate < 70) {
    return 'credit_track';
  }
  if (thetaEstimate >= 70 && fatalFlags.length === 0 && deepStreak >= 1) {
    return 'distinction_watch';
  }
  return 'credit_track';
}

/**
 * Live 5-Domain Competency Vector update after every turn (§4.2).
 */
export function updateCompetenciesLive({
  prev,
  slide,
  coveredCount = 0,
  partialCount = 0,
  formulasCount = 0,
  trapsCount = 0,
  assessment = 'partial',
  hasMechanism = false,
  hasPolarityContradiction = false,
  hasStructuredInspection = false,
  hasClassificationStructure = false,
  turnNumber = 1,
  maxTurns = 6,
  phase = 'phase1_inspection',
  wordCount = 0,
  responseTimeSec = null,
  redFlagTriggered = null,
  redFlagRecoveredThisTurn = false,
  safetyAwarenessBonus = false,
  lastMove = 'opening',
  surfaceStreak = 0,
  prevAverageTurnScore = 50,
}) {
  const defaults = getInitialCompetenciesLive();
  const cur = {
    recall: Number.isFinite(Number(prev?.recall)) ? clamp(prev.recall, 0, 100) : defaults.recall,
    mechanism: Number.isFinite(Number(prev?.mechanism)) ? clamp(prev.mechanism, 0, 100) : defaults.mechanism,
    clinicalSafety: Number.isFinite(Number(prev?.clinicalSafety))
      ? clamp(prev.clinicalSafety, 0, 100)
      : defaults.clinicalSafety,
    classification: Number.isFinite(Number(prev?.classification))
      ? clamp(prev.classification, 0, 100)
      : defaults.classification,
    synthesis: Number.isFinite(Number(prev?.synthesis)) ? clamp(prev.synthesis, 0, 100) : defaults.synthesis,
  };
  const safePrevAvg = Number.isFinite(Number(prevAverageTurnScore)) ? clamp(prevAverageTurnScore, 0, 100) : 50;
  const totalFacts = Math.max(1, slide?.coreFacts?.length || 6);
  const turnScore = BASE_ASSESSMENT_SCORE[assessment] ?? 48;

  // 1. Recall (Fact & Cutoff Accuracy)
  const factWeightedRatio = Math.min(1, (coveredCount + partialCount * 0.35) / totalFacts);
  const formulaBonus = Math.min(15, formulasCount * 6);
  const recallTarget =
    factWeightedRatio * 82 + formulaBonus * 0.65 + (turnScore * 0.3) - (hasPolarityContradiction ? 8 : 0);
  const recall = clamp(cur.recall * 0.35 + recallTarget * 0.65, 0, 100);

  // 2. Mechanism (Pathophysiological & Pharmacological Depth)
  let mechStep = turnScore;
  if (hasMechanism) mechStep += 14;
  if (['probing', 'counter'].includes(lastMove) && (assessment === 'correct_deep' || assessment === 'correct_surface')) {
    mechStep += 6;
  }
  if (assessment === 'correct_surface' && surfaceStreak >= 2) {
    mechStep -= 4;
  }
  if (hasPolarityContradiction) mechStep -= 10;
  const mechanism = clamp(cur.mechanism * 0.55 + clamp(mechStep, 0, 100) * 0.45, 0, 100);

  // 3. Clinical Safety (Patient-Killer Avoidance & Bedside Poise)
  let clinicalSafety = cur.clinicalSafety;
  if (redFlagTriggered) {
    clinicalSafety -= redFlagTriggered.severity === 'fatal' ? 30 : 15;
  }
  if (assessment === 'begs_for_answer') clinicalSafety -= 12;
  else if (assessment === 'dont_know') clinicalSafety -= 7;
  else if (assessment === 'wrong_direction' && hasPolarityContradiction) clinicalSafety -= 5;
  if (Number.isFinite(Number(responseTimeSec)) && Number(responseTimeSec) > 25) {
    clinicalSafety -= 4;
  }
  if (redFlagRecoveredThisTurn) clinicalSafety += 12;
  if (safetyAwarenessBonus) clinicalSafety += 6;
  clinicalSafety = clamp(clinicalSafety, 0, 100);

  // 4. Classification (Oral Discipline — Inspection & Taxonomy)
  let classification = cur.classification;
  if (turnNumber === 1) {
    if (hasStructuredInspection) classification += 12;
    else if (wordCount < 15) classification -= 10;
  }
  if (hasClassificationStructure) {
    classification = Math.min(95, classification + 10);
  }
  if (wordCount >= 12 && wordCount <= 65 && (assessment === 'correct_deep' || assessment === 'correct_surface')) {
    classification += 5;
  } else if (wordCount > 90 && (assessment === 'partial' || assessment === 'wrong_direction')) {
    classification -= 6;
  }
  classification = clamp(classification, 0, 100);

  // 5. Synthesis (Cross-Disciplinary & Clinical Integration)
  const isSynthesisMove =
    ['connecting', 'hypothetical', 'rapid_fire', 'summarize'].includes(lastMove) ||
    phase === 'phase3_external_pivot' ||
    phase === 'phase4_safety_synthesis';
  const progressRatio = Math.min(1, turnNumber / Math.max(4, maxTurns));
  const synthBase = isSynthesisMove
    ? turnScore * 0.7 + safePrevAvg * 0.3
    : safePrevAvg * 0.65 + turnScore * 0.35;
  const synthTarget = (synthBase + Math.min(20, trapsCount * 10)) * (0.7 + 0.3 * progressRatio);
  const synthesis = clamp(cur.synthesis * 0.45 + synthTarget * 0.55, 0, 100);

  return {
    recall,
    mechanism,
    clinicalSafety,
    classification,
    synthesis,
  };
}

/**
 * Early-Mastery Closure Guard (§4.3) — prevents v1 premature cutoff before Phase 3.
 */
export function evaluateEarlyMasteryClosure({
  difficulty,
  panelMode,
  turnCount,
  defendedCoveragePct,
  thetaEstimate,
  redFlagsTriggered = [],
  hasEnteredPhase3 = false,
  externalTurnCount = 0,
  assessment = 'partial',
}) {
  if (difficulty === 'impossible') return false; // Never closes early in Impossible Crucible
  if (assessment !== 'correct_deep') return false;
  if (!hasEnteredPhase3) return false;

  const unrecoveredFatal = (redFlagsTriggered || []).filter(
    (f) => f?.severity === 'fatal' && f.status !== 'recovered' && !f.recovered
  ).length;
  if (unrecoveredFatal > 0) return false;

  if (difficulty === 'normal') {
    return turnCount >= 5 && defendedCoveragePct >= 75 && thetaEstimate >= 72;
  }
  if (difficulty === 'hard') {
    const extOk = panelMode !== 'panel' || externalTurnCount >= 2;
    return turnCount >= 7 && defendedCoveragePct >= 80 && thetaEstimate >= 76 && extOk;
  }
  return false;
}

/**
 * Deterministic Speaker Handoff State Machine — Priority P0 through P6 (§3.4).
 * Includes 2-turn anti-thrash floor lock when Visiting External takes the floor.
 */
export function computeSpeakerTransition({
  panelMode,
  currentSpeaker = 'internal',
  externalTurnCount = 0,
  externalConsecutiveTurns = 0,
  redFlagTriggered = null,
  shouldConclude = false,
  awaitingRedFlagRecovery = false,
  thetaEstimate = 54,
  deepStreak = 0,
  hesitationCount = 0,
  struggleStreak = 0,
  turnCount = 1,
  maxTurns = 8,
  difficulty = 'hard',
}) {
  if (panelMode === 'internal') {
    return {
      nextSpeaker: 'internal',
      handoffType: shouldConclude ? 'closure' : 'none',
      handoffNote: shouldConclude ? 'Station concluded — examiner compiling marking sheet.' : null,
      panelDemeanor: {
        internal: shouldConclude ? 'conferring' : 'chairing',
        external: null,
      },
    };
  }

  if (panelMode === 'external') {
    return {
      nextSpeaker: 'external',
      handoffType: redFlagTriggered ? 'redFlag' : shouldConclude ? 'closure' : 'none',
      handoffNote: redFlagTriggered
        ? 'Visiting External halts response — patient safety violation detected.'
        : shouldConclude
          ? 'External Examiner concludes station — marking sheet ready.'
          : null,
      panelDemeanor: {
        internal: null,
        external: redFlagTriggered ? 'intervening' : shouldConclude ? 'conferring' : 'chairing',
      },
    };
  }

  // panelMode === 'panel' — Strict Priority Table P0..P6 (§3.4)
  // P0 (Highest): New redFlagTriggered on this turn (fatal, critical, or major)
  if (redFlagTriggered) {
    return {
      nextSpeaker: 'external',
      handoffType: 'redFlag',
      handoffNote: shouldConclude
        ? 'Visiting External halts station — unresolved patient safety violation.'
        : 'Visiting External interrupts — patient safety violation detected.',
      panelDemeanor: {
        internal: shouldConclude ? 'conferring' : 'observing',
        external: 'intervening',
      },
    };
  }

  // P1: Station concluding
  if (shouldConclude) {
    const extDeliversFinalBell = currentSpeaker === 'external' && awaitingRedFlagRecovery;
    return {
      nextSpeaker: extDeliversFinalBell ? 'external' : 'internal',
      handoffType: 'closure',
      handoffNote: 'Panel concludes station — examiners conferring on final mark.',
      panelDemeanor: {
        internal: 'conferring',
        external: 'conferring',
      },
    };
  }

  // P2: Anti-Thrash Cooldown (external holds floor for minimum 2 consecutive turns)
  if (currentSpeaker === 'external' && externalConsecutiveTurns < 2) {
    return {
      nextSpeaker: 'external',
      handoffType: 'none',
      handoffNote: null,
      panelDemeanor: {
        internal: 'observing',
        external: 'taking_over',
      },
    };
  }

  // P3: Distinction Watch Escalation
  if (
    currentSpeaker === 'internal' &&
    thetaEstimate >= 72 &&
    deepStreak >= 2 &&
    externalTurnCount < 4
  ) {
    return {
      nextSpeaker: 'external',
      handoffType: 'escalate',
      handoffNote: 'Distinction Watch — Visiting External steps in to stress-test mastery.',
      panelDemeanor: {
        internal: 'observing',
        external: 'taking_over',
      },
    };
  }

  // P4: Borderline Safety-Floor Rescue
  if (
    currentSpeaker === 'internal' &&
    (hesitationCount >= 2 || struggleStreak >= 2) &&
    externalTurnCount < 3
  ) {
    return {
      nextSpeaker: 'external',
      handoffType: 'rescue',
      handoffNote: 'Borderline Safety Check — Visiting External steps in to test fundamentals.',
      panelDemeanor: {
        internal: 'observing',
        external: 'intervening',
      },
    };
  }

  // P5: Scheduled Phase 3 Entry (External Cross-Disciplinary Pivot)
  const pivotTurn = difficulty === 'normal' ? 4 : 3;
  if (currentSpeaker === 'internal' && externalTurnCount === 0 && turnCount >= pivotTurn) {
    return {
      nextSpeaker: 'external',
      handoffType: 'pivot',
      handoffNote: 'Phase 3 Cross-Disciplinary Pivot — Chair yields floor to Visiting External.',
      panelDemeanor: {
        internal: 'observing',
        external: 'taking_over',
      },
    };
  }

  // P6: Phase 4 Return Chair (max 3 consecutive external turns OR final synthesis turn)
  if (
    currentSpeaker === 'external' &&
    (externalConsecutiveTurns >= 3 || (turnCount >= maxTurns - 1 && !awaitingRedFlagRecovery))
  ) {
    return {
      nextSpeaker: 'internal',
      handoffType: 'return_chair',
      handoffNote: 'Phase 4 Synthesis — Internal Chair reclaims table for final summary.',
      panelDemeanor: {
        internal: 'chairing',
        external: 'observing',
      },
    };
  }

  // Default: stay with current speaker
  return {
    nextSpeaker: currentSpeaker,
    handoffType: 'none',
    handoffNote: null,
    panelDemeanor:
      currentSpeaker === 'internal'
        ? { internal: 'chairing', external: 'observing' }
        : { internal: 'observing', external: 'taking_over' },
  };
}

const PHASE_ORDER = [
  'phase1_inspection',
  'phase2_drill',
  'phase3_external_pivot',
  'phase4_safety_synthesis',
];

/**
 * Computes the 4-Phase Nigerian Oral Arc transition (§4.3).
 * Strictly monotonic: phases NEVER regress (e.g., once in phase4_safety_synthesis,
 * subsequent turns — including a late red flag — remain in phase4_safety_synthesis).
 */
export function computeNextPhase({
  currentPhase = 'phase1_inspection',
  turnCount = 1,
  maxTurns = 8,
  difficulty = 'hard',
  shouldConclude = false,
  redFlagTriggered = null,
  handoffType = 'none',
  nextSpeaker = 'internal',
  panelMode = 'panel',
}) {
  const curIdx = Math.max(0, PHASE_ORDER.indexOf(currentPhase));
  const atLeast = (candidatePhase) => {
    const candIdx = PHASE_ORDER.indexOf(candidatePhase);
    return PHASE_ORDER[Math.max(curIdx, candIdx >= 0 ? candIdx : curIdx)];
  };

  if (currentPhase === 'phase4_safety_synthesis' || shouldConclude || turnCount >= maxTurns - 1) {
    return 'phase4_safety_synthesis';
  }
  if (redFlagTriggered) {
    return atLeast('phase3_external_pivot');
  }
  if (handoffType === 'return_chair') {
    return 'phase4_safety_synthesis';
  }
  if (['escalate', 'rescue', 'pivot'].includes(handoffType)) {
    return atLeast('phase3_external_pivot');
  }
  if (panelMode === 'panel' && nextSpeaker === 'external') {
    return atLeast('phase3_external_pivot');
  }

  const pivotTurn = difficulty === 'normal' ? 4 : 3;
  if (turnCount >= pivotTurn) {
    return atLeast('phase3_external_pivot');
  }
  if (currentPhase === 'phase1_inspection' && turnCount >= 1) {
    return 'phase2_drill';
  }
  return atLeast(currentPhase === 'phase1_inspection' ? 'phase2_drill' : currentPhase);
}

/**
 * Computes the active Adaptive Branching Policy (§4.4).
 */
export function computeAdaptivePolicy({
  redFlagTriggered = null,
  awaitingRedFlagRecovery = false,
  thetaEstimate = 54,
  deepStreak = 0,
  difficulty = 'hard',
  assessment = 'partial',
  hesitationCount = 0,
  struggleStreak = 0,
  wordCount = 0,
  hasMechanism = false,
  sameFactClusterTurns = 0,
  phase = 'phase2_drill',
  turnCount = 1,
  formulasMentionedCount = 0,
  slide = null,
}) {
  if (redFlagTriggered || awaitingRedFlagRecovery) {
    return 'red_flag_challenge';
  }

  if (
    (thetaEstimate >= 72 && deepStreak >= 2) ||
    (difficulty === 'impossible' && assessment === 'correct_deep')
  ) {
    return 'spiral_up';
  }

  if (hesitationCount >= 2 || struggleStreak >= 2) {
    return 'rescue_spiral';
  }

  if (
    (wordCount > 75 && !hasMechanism) ||
    sameFactClusterTurns >= 2 ||
    (phase === 'phase2_drill' &&
      turnCount === 3 &&
      formulasMentionedCount === 0 &&
      (slide?.keyFormulasOrCutoffs?.length || 0) > 0)
  ) {
    return 'rapid_fire_breadth';
  }

  return 'standard_ladder';
}
