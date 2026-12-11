import {
  getExternalExaminerById,
  pickExternalExaminerForDepartment,
} from './catalogLoader.js';
import {
  accumulateFactEvidence,
  detectClassificationStructure,
  detectStructuredInspection,
  matchAnswerAgainstSlide,
} from './conceptMatcher.js';
import { generateStructuredSocraticJSON, resolveApiKey } from './geminiClient.js';
import {
  BASE_ASSESSMENT_SCORE,
  computeBorderlineStatus,
  getInitialTheta,
  PHASE_META,
  resolvePanelMode,
} from './panelStateMachine.js';
import {
  buildEffectiveSlideForSession,
  computeFactCoveragePct,
  inferTargetFactIndexForText,
  MOVE_META,
  normalizeDifficulty,
} from './socraticEngine.js';

export function scoreToMbBand(score) {
  const n = Math.round(Number(score) || 0);
  if (n >= 70) return 'Distinction Caliber';
  if (n >= 60) return 'Credit · Upper Pass';
  if (n >= 50) return 'Pass';
  if (n >= 45) return 'Borderline';
  return 'Fail';
}

function clampScore(val, fallback = 0) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(0, Math.round(n)));
}

// ============================================================================
// DEDUPLICATION & SIMILARITY ENGINE (ZERO REPEATED PIVOTS / NOTES / CORRECTIONS)
// ============================================================================

const DEBRIEF_STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'to', 'of', 'in', 'on', 'for', 'with', 'by', 'at', 'as', 'from', 'into',
  'it', 'its', 'this', 'that', 'these', 'those', 'your', 'you', 'me', 'my',
  'we', 'us', 'our', 'do', 'does', 'did', 'and', 'or', 'but', 'if', 'so',
  'then', 'than', 'here', 'there', 'just', 'now', 'very', 'too', 'can',
  'could', 'would', 'should', 'will', 'may', 'might', 'must', 'have', 'has', 'had',
  'not', 'no', 'yes', 'all', 'any', 'each', 'more', 'most', 'only', 'also',
  'about', 'after', 'before', 'during', 'between', 'through', 'without', 'within',
  'when', 'what', 'which', 'where', 'while', 'how', 'why', 'who',
]);

export function normalizeDebriefText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getDebriefTokenSet(text, { dropStopwords = false } = {}) {
  const norm = normalizeDebriefText(text);
  if (!norm) return new Set();
  const words = norm.split(' ').filter((w) => {
    if (w.length < 2) return false;
    if (dropStopwords && (w.length < 3 || DEBRIEF_STOPWORDS.has(w))) return false;
    return true;
  });
  return new Set(words);
}

export function computeDebriefJaccard(textA, textB, { dropStopwords = false } = {}) {
  const setA = getDebriefTokenSet(textA, { dropStopwords });
  const setB = getDebriefTokenSet(textB, { dropStopwords });
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const tok of setA) {
    if (setB.has(tok)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function isTooSimilarToUsed(candidate, usedList = [], threshold = 0.5) {
  const candNorm = normalizeDebriefText(candidate);
  if (!candNorm) return true;
  if (!Array.isArray(usedList) || usedList.length === 0) return false;

  const candAll = getDebriefTokenSet(candNorm, { dropStopwords: false });
  const candContent = getDebriefTokenSet(candNorm, { dropStopwords: true });

  for (const prev of usedList) {
    const prevNorm = normalizeDebriefText(prev);
    if (!prevNorm) continue;
    if (candNorm === prevNorm) return true;
    if (candNorm.length >= 24 && prevNorm.length >= 24) {
      if (candNorm.includes(prevNorm) || prevNorm.includes(candNorm)) return true;
    }

    const prevAll = getDebriefTokenSet(prevNorm, { dropStopwords: false });
    let interAll = 0;
    for (const t of candAll) if (prevAll.has(t)) interAll += 1;
    const uniAll = candAll.size + prevAll.size - interAll;
    if (uniAll > 0 && interAll / uniAll >= threshold) return true;

    const prevContent = getDebriefTokenSet(prevNorm, { dropStopwords: true });
    let interContent = 0;
    for (const t of candContent) if (prevContent.has(t)) interContent += 1;
    const uniContent = candContent.size + prevContent.size - interContent;
    if (uniContent > 0 && interContent / uniContent >= threshold) return true;
  }

  return false;
}

function tokenOverlapScore(textA, textB) {
  const setA = getDebriefTokenSet(textA, { dropStopwords: true });
  const setB = getDebriefTokenSet(textB, { dropStopwords: true });
  if (setA.size === 0 || setB.size === 0) return 0;
  let overlap = 0;
  for (const tok of setA) {
    if (setB.has(tok)) overlap += 1;
  }
  return overlap;
}

function rankUnusedIndicesByRelevance(items, usedSet, queryText) {
  const list = Array.isArray(items) ? items : [];
  const candidates = [];
  for (let i = 0; i < list.length; i += 1) {
    if (usedSet.has(i)) continue;
    const raw = typeof list[i] === 'string' ? list[i] : `${list[i]?.label || ''} ${list[i]?.value || ''}`;
    if (!raw.trim()) continue;
    candidates.push({
      index: i,
      text: raw.trim(),
      score: tokenOverlapScore(raw, queryText),
    });
  }
  candidates.sort((a, b) => b.score - a.score || a.index - b.index);
  return candidates;
}

function findBestRelatedItem(items, queryText, minOverlap = 1) {
  const list = Array.isArray(items) ? items : [];
  let best = null;
  let bestScore = minOverlap - 1;
  for (let i = 0; i < list.length; i += 1) {
    const raw = typeof list[i] === 'string' ? list[i] : `${list[i]?.label || ''}: ${list[i]?.value || ''}`;
    const score = tokenOverlapScore(raw, queryText);
    if (score > bestScore) {
      bestScore = score;
      best = list[i];
    }
  }
  return best;
}

function cleanShortExcerpt(raw, maxLen = 48) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen).replace(/\s+\S*$/, '').trim();
  return `${cut || s.slice(0, maxLen - 3)}...`;
}

function extractTurnFocusPhrase(ex, slide, targetFactIdx) {
  if (ex.exhibitHighlight) {
    return ex.exhibitHighlight;
  }
  const facts = Array.isArray(slide?.coreFacts) ? slide.coreFacts : [];
  const factText =
    Number.isInteger(targetFactIdx) && targetFactIdx >= 0 && targetFactIdx < facts.length
      ? facts[targetFactIdx]
      : '';
  if (factText) {
    const firstClause = factText.split(/[;:.—–]/)[0].trim();
    if (firstClause.length >= 12 && firstClause.length <= 58) {
      return firstClause;
    }
    return cleanShortExcerpt(firstClause, 52);
  }
  const q = String(ex.examinerQuestion || '').trim();
  if (q) {
    const sents = q.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [q];
    const lastQ = [...sents].reverse().find((s) => s.includes('?')) || sents[sents.length - 1] || q;
    return cleanShortExcerpt(lastQ.replace(/\?+$/, ''), 52);
  }
  return slide?.title || 'this clinical station';
}

function extractExchangePairs(turns, defaultLecturerName, slide) {
  const list = (Array.isArray(turns) ? turns : []).filter((t) => t && typeof t === 'object');
  const exchanges = [];
  let lastExaminerTurn = list.find((t) => t.role === 'examiner') || null;

  for (let i = 0; i < list.length; i += 1) {
    const t = list[i];
    if (t.role === 'examiner') {
      lastExaminerTurn = t;
      continue;
    }
    if (t.role === 'student') {
      const nextExaminer = list.slice(i + 1).find((x) => x.role === 'examiner') || null;
      const activeSpeaker = lastExaminerTurn?.activeSpeaker || 'internal';
      const speakerName = lastExaminerTurn?.speakerName || defaultLecturerName;
      const phase = lastExaminerTurn?.phase || (exchanges.length === 0 ? 'phase1_inspection' : 'phase2_drill');
      const examinerQuestion = String(lastExaminerTurn?.text || 'Opening Viva Prompt').trim();
      const exhibitHighlight = lastExaminerTurn?.exhibitHighlight || null;

      let targetFactIndex = Number.isInteger(lastExaminerTurn?.targetFactIndex)
        ? lastExaminerTurn.targetFactIndex
        : null;
      if (targetFactIndex === null && slide) {
        targetFactIndex = inferTargetFactIndexForText(examinerQuestion, slide, {
          exhibitLabel: exhibitHighlight,
          fallbackIndex: null,
        });
      }

      exchanges.push({
        turnNumber: exchanges.length + 1,
        examinerQuestion,
        move: lastExaminerTurn?.move || 'opening',
        moveLabel: lastExaminerTurn?.moveLabel || MOVE_META[lastExaminerTurn?.move]?.label || 'Oral Prompt',
        studentAnswer: String(t.text || '').trim(),
        responseTimeSec: t.responseTimeSec ?? null,
        assessment: nextExaminer?.assessment || 'partial',
        examinerFollowUp: String(nextExaminer?.text || '').trim(),
        activeSpeaker,
        speakerName,
        phase,
        thetaAfter: nextExaminer?.thetaAfter ?? null,
        redFlagId: t.redFlagId || nextExaminer?.redFlagId || null,
        vagueAdrRejected: Boolean(t.vagueAdrRejected || nextExaminer?.vagueAdrRejected),
        bluffOutcome: t.bluffOutcome || nextExaminer?.bluffOutcome || null,
        exhibitHighlight,
        targetFactIndex,
      });
    }
  }

  return exchanges;
}

/**
 * Deterministic Nigerian MB Part II Clinical Safety Score Cap (§5.3).
 * Enforced identically over BOTH offline baseline scores AND Gemini scores!
 */
export function applyClinicalSafetyCaps(rawScore, redFlagsAudit) {
  const score = clampScore(rawScore, 0);
  const flags = (Array.isArray(redFlagsAudit) ? redFlagsAudit : []).filter((f) => f && typeof f === 'object');
  const fatalFlags = flags.filter((f) => f?.severity === 'fatal');
  const unrecoveredFatal = fatalFlags.filter((f) => f.status !== 'recovered' && !f.recovered);

  if (unrecoveredFatal.length >= 2) {
    return {
      overallScore: Math.min(score, 42),
      scoreCapApplied: `Capped at 42% (Fail) due to ${unrecoveredFatal.length} unrecovered fatal clinical safety errors.`,
      unrecoveredFatalCount: unrecoveredFatal.length,
      fatalCount: fatalFlags.length,
    };
  }

  if (unrecoveredFatal.length === 1) {
    return {
      overallScore: Math.min(score, 48),
      scoreCapApplied: 'Capped at 48% (Borderline) due to 1 unrecovered fatal clinical safety error.',
      unrecoveredFatalCount: 1,
      fatalCount: fatalFlags.length,
    };
  }

  if (fatalFlags.length >= 1) {
    return {
      overallScore: Math.min(score, 68),
      scoreCapApplied:
        'Distinction ineligible (capped at 68%) due to a fatal clinical safety trigger (recovered on follow-up).',
      unrecoveredFatalCount: 0,
      fatalCount: fatalFlags.length,
    };
  }

  return {
    overallScore: score,
    scoreCapApplied: null,
    unrecoveredFatalCount: 0,
    fatalCount: 0,
  };
}

function normalizeRedFlagsAudit(sessionState, scoreCapSummary) {
  const rawList = (Array.isArray(sessionState?.redFlagsTriggered) ? sessionState.redFlagsTriggered : []).filter(
    (rf) => rf && typeof rf === 'object'
  );
  return rawList.map((rf, idx) => {
    const status = rf.status === 'recovered' || rf.recovered === true ? 'recovered' : 'unrecovered';
    const recovered = status === 'recovered';
    const turnNumber = Number(rf.turnNumber ?? rf.turnIndex ?? idx + 1) || idx + 1;
    let flagCapNote = null;
    if (rf.severity === 'fatal') {
      flagCapNote = recovered
        ? 'Distinction ineligible (capped at 68%) — fatal error recovered on follow-up.'
        : 'Hard safety cap applied (<= 48% Borderline / <= 42% Fail if multiple) — unrecovered fatal error.';
    } else if (!recovered && scoreCapSummary?.scoreCapApplied) {
      flagCapNote = scoreCapSummary.scoreCapApplied;
    }

    return {
      id: String(rf.id || `rf-${idx + 1}`),
      label: String(rf.label || 'Clinical Safety Violation'),
      severity: String(rf.severity || 'fatal'),
      turnNumber,
      turnIndex: turnNumber,
      studentQuote: String(rf.studentQuote || '').trim(),
      status,
      recovered,
      clinicalConsequence: String(rf.clinicalConsequence || rf.correctionNote || rf.label || '').trim(),
      correctionNote: String(rf.correctionNote || rf.clinicalConsequence || rf.label || '').trim(),
      scoreCapApplied: flagCapNote,
    };
  });
}

function buildVivaArcTrajectory(sessionState, exchanges, difficulty) {
  const rawTraj = (Array.isArray(sessionState?.vivaArcTrajectory) ? sessionState.vivaArcTrajectory : []).filter(
    (pt) => pt && typeof pt === 'object'
  );

  if (rawTraj.length > 0) {
    const mapped = rawTraj.map((pt, idx) => {
      const turnNumber = Number(pt.turnNumber ?? pt.turn ?? idx + 1) || idx + 1;
      const ex = exchanges.find((e) => e.turnNumber === turnNumber) || exchanges[idx] || null;
      const phase = PHASE_META[pt.phase] ? pt.phase : ex?.phase || 'phase2_drill';
      const activeSpeaker = pt.activeSpeaker || pt.speaker || ex?.activeSpeaker || 'internal';
      const thetaAfter = clampScore(pt.thetaAfter ?? pt.theta ?? getInitialTheta(difficulty), 50);
      const redFlagId = pt.redFlagId || ex?.redFlagId || null;
      const targetFactIndex = Number.isInteger(pt.targetFactIndex)
        ? pt.targetFactIndex
        : Number.isInteger(ex?.targetFactIndex)
          ? ex.targetFactIndex
          : null;

      return {
        turnNumber,
        turn: turnNumber,
        phase,
        phaseLabel: pt.phaseLabel || PHASE_META[phase]?.label || 'Oral Examination',
        activeSpeaker,
        speaker: activeSpeaker,
        speakerName: pt.speakerName || ex?.speakerName || 'Examiner',
        move: pt.move || ex?.move || 'probing',
        assessment: pt.assessment || ex?.assessment || 'partial',
        targetFactIndex,
        thetaBefore: clampScore(pt.thetaBefore ?? thetaAfter, 50),
        thetaAfter,
        theta: thetaAfter,
        stressIndex: clampScore(pt.stressIndex ?? sessionState?.stressIndex ?? 40, 40),
        redFlagId,
        redFlag: Boolean(redFlagId || pt.redFlag),
      };
    });

    mapped.sort((a, b) => a.turnNumber - b.turnNumber);
    return mapped;
  }

  // Synthesize trajectory cleanly for legacy v1 sessions
  let runningTheta = getInitialTheta(difficulty);
  return exchanges.map((ex, idx) => {
    const target = BASE_ASSESSMENT_SCORE[ex.assessment] ?? 50;
    const alpha = 0.36 / (1 + 0.14 * idx);
    const nextTheta = clampScore(runningTheta + alpha * (target - runningTheta), 50);
    const phase =
      idx === 0
        ? 'phase1_inspection'
        : idx >= exchanges.length - 1
          ? 'phase4_safety_synthesis'
          : idx >= 3
            ? 'phase3_external_pivot'
            : 'phase2_drill';
    const point = {
      turnNumber: ex.turnNumber,
      turn: ex.turnNumber,
      phase,
      phaseLabel: PHASE_META[phase].label,
      activeSpeaker: ex.activeSpeaker || 'internal',
      speaker: ex.activeSpeaker || 'internal',
      speakerName: ex.speakerName || 'Examiner',
      move: ex.move,
      assessment: ex.assessment,
      targetFactIndex: Number.isInteger(ex.targetFactIndex) ? ex.targetFactIndex : null,
      thetaBefore: runningTheta,
      thetaAfter: nextTheta,
      theta: nextTheta,
      stressIndex: clampScore(sessionState?.stressIndex ?? 40, 40),
      redFlagId: ex.redFlagId || null,
      redFlag: Boolean(ex.redFlagId),
    };
    runningTheta = nextTheta;
    return point;
  });
}

function resolveBorderlineOutcome({ overallScore, exchangesCount, trajectory, unrecoveredFatalCount }) {
  if (exchangesCount === 0) return 'withdrew';
  if (unrecoveredFatalCount >= 1) return 'fail_safety_cap';
  if (overallScore >= 70) return 'distinction_confirmed';
  if (overallScore >= 60) return 'credit_pass';
  if (overallScore >= 50) {
    const dippedBelowPass = (trajectory || []).some((pt) => Number(pt.thetaAfter) < 50);
    return dippedBelowPass ? 'rescued_pass' : 'pass';
  }
  if (overallScore >= 45) return 'borderline';
  return 'fail';
}

function buildDeterministicPanelDeliberation({
  panelMode,
  lecturer,
  externalExaminer,
  slide,
  overallScore,
  band,
  factsNailedCount,
  totalFacts,
  redFlagsAudit,
  borderlineOutcome,
  classificationDiscipline,
  clinicalSafety,
}) {
  const unrecoveredFatal = redFlagsAudit.filter((f) => f.severity === 'fatal' && !f.recovered);
  const recoveredFatal = redFlagsAudit.filter((f) => f.severity === 'fatal' && f.recovered);

  const internalRemark = (() => {
    if (borderlineOutcome === 'withdrew') {
      return `No spoken answers were logged from ${lecturer.hallRoom} before withdrawal. Review ${slide.sourceFile} thoroughly before re-booking this table.`;
    }
    if (unrecoveredFatal.length > 0) {
      return `Accounted for ${factsNailedCount} of ${totalFacts} UI lecture anchors, yet left a fatal bedside trap (${unrecoveredFatal[0].label}) unrescued. I cannot sign off a clear pass until this safety gap is mastered.`;
    }
    if (overallScore >= 70) {
      return `Controlled ${factsNailedCount} of ${totalFacts} UCH lecture checkpoints from ${slide.sourceFile} with disciplined classification (${classificationDiscipline}%) and fluent desk-exhibit reading. Recommended for Distinction.`;
    }
    if (overallScore >= 60) {
      return `Reliable syllabus grounding (${factsNailedCount}/${totalFacts} UI lecture anchors defended; oral taxonomy ${classificationDiscipline}%). Sharpening exact diagnostic thresholds and counter-premise agility will unlock Distinction.`;
    }
    if (overallScore >= 50) {
      return borderlineOutcome === 'rescued_pass'
        ? `Steadied after early hesitation to secure ${factsNailedCount}/${totalFacts} UI lecture pillars and cross the 50% threshold safely.`
        : `Cleared the core UCH syllabus floor (${factsNailedCount}/${totalFacts} lecture anchors; oral structure ${classificationDiscipline}%), though mechanistic depth needs tightening for upper bands.`;
    }
    return `Too many UCH lecture fundamentals remained undefended (${factsNailedCount}/${totalFacts} anchors). Work back through ${slide.sourceFile} line by line before returning to ${lecturer.hallRoom}.`;
  })();

  const internalObj =
    panelMode === 'external'
      ? null
      : {
          name: lecturer.name,
          title: lecturer.title,
          recommendedBand: band,
          remark: internalRemark,
        };

  let externalObj = null;
  if (panelMode !== 'internal' && externalExaminer) {
    const extRemark = (() => {
      if (borderlineOutcome === 'withdrew') {
        return `External panel requires active first-principles oral reasoning; an abandoned table cannot be graded above zero.`;
      }
      if (unrecoveredFatal.length > 0) {
        return `At ${externalExaminer.institution}, an unrescued patient-killer lapse (${unrecoveredFatal[0].label}) automatically restricts this station below a clear Pass. Drill ward-safety protocols relentlessly before final MB II.`;
      }
      if (recoveredFatal.length > 0) {
        return `Credit for self-correcting under fire on ${recoveredFatal[0].label}, which salvaged clinical safety (${clinicalSafety}%). However, a fatal safety slip precludes Distinction at this table.`;
      }
      if (overallScore >= 70) {
        return `Impressive poise across first-principles and cross-departmental probing without hiding behind local class mnemonics. Ward judgement held strong (${clinicalSafety}%) — I concur fully on Distinction Caliber.`;
      }
      if (overallScore >= 60) {
        return `Sound clinical instincts and safe ward priorities (${clinicalSafety}%). Pressing deeper into inter-departmental mechanisms and quantitative cutoffs will elevate this strong Credit to Distinction.`;
      }
      if (overallScore >= 50) {
        return borderlineOutcome === 'rescued_pass'
          ? `Held a safe bedside floor (${clinicalSafety}%) under Borderline Rescue cross-examination. Candidate will not endanger patients on the ward; I concur on a Pass.`
          : `Maintained safe clinical boundaries (${clinicalSafety}%), though cross-disciplinary synthesis and structured taxonomy require sharper authority under questioning.`;
      }
      return `First-principles defence collapsed under external cross-examination (${clinicalSafety}% safety index). Rebuild systematic classification and patient-safety reflexes before resitting.`;
    })();

    externalObj = {
      name: externalExaminer.name,
      shortName: externalExaminer.shortName || externalExaminer.name,
      title: externalExaminer.title,
      institution: externalExaminer.institution,
      recommendedBand: band,
      remark: extRemark,
    };
  }

  const moderationNote =
    panelMode === 'panel' && externalObj
      ? unrecoveredFatal.length > 0
        ? `Joint panel consensus: ${band} (${overallScore}%) — Visiting External (${externalObj.institution}) and Internal Chair concur on mandatory clinical safety cap.`
        : recoveredFatal.length > 0
          ? `Joint panel consensus: ${band} (${overallScore}%) — Candidate recovered on follow-up, but Distinction is withheld after a fatal safety trigger.`
          : `Both examiners (${lecturer.name} & ${externalObj.shortName}, ${externalObj.institution}) concur on ${band} (${overallScore}%).`
      : panelMode === 'external' && externalObj
        ? `Solo Visiting External determination (${externalObj.institution}): ${band} (${overallScore}%).`
        : `Internal Chair determination (${lecturer.name}): ${band} (${overallScore}%).`;

  return {
    panelMode,
    consensusBand: band,
    moderationNote,
    consensusNote: moderationNote,
    internalExaminer: internalObj,
    internal: internalObj,
    externalExaminer: externalObj,
    external: externalObj,
  };
}

// ============================================================================
// NON-ECHOING MODEL ANSWERS FOR MISSED FACTS & INSIGHTS FOR DISTINCTION TRAPS
// ============================================================================

const MISSED_MODEL_OPENERS = [
  'Deliver this in three oral beats: name the primary lesion, trace the cellular mechanism, then state the bedside consequence.',
  'Open with broad aetiological classification before narrowing down to the exact diagnostic criteria.',
  'Contrast normal physiological regulation against the earliest step that breaks down here.',
  'Pair the key laboratory or morphological hallmark directly with the confirmatory test an examiner expects.',
  'Lead with the decisive pathophysiological driver rather than reciting isolated textbook labels.',
  'State the quantitative cutoff or structural signature first so the panel hears consultant authority immediately.',
  'Explicitly separate this entity from its closest MB II mimic by citing the differentiating clue.',
  'Tie the underlying pathway straight into first-line ward priority and contraindication awareness.',
];

const MISSED_TURN_CONTEXT_BANK = [
  (n) => `Probed on Turn ${n} without a complete defence.`,
  (n) => `Came up during Exchange ${n} and stayed open.`,
  (n) => `Examined at Turn ${n} yet remained unsealed.`,
  (n) => `Tested during Question ${n} without full closure.`,
  (n) => `Surfaced on Turn ${n} and left unresolved.`,
  (n) => `Raised in Exchange ${n} without full backing.`,
  (n) => `Pressed on Turn ${n} yet left incomplete.`,
];

const UNREACHED_CONTEXT_BANK = [
  'Unreached before the station bell.',
  'Not covered during this sitting.',
  'Left untested prior to closure.',
  'Omitted from your spoken arc.',
  'Skipped before time elapsed.',
  'Remained untouched at this table.',
  'Still open for your next attempt.',
];

function buildUniqueMissedModelAnswer({
  idx,
  fact,
  isPartial,
  conceptsMatched,
  bestTurn,
  testedTurnNumber,
  slide,
  usedModelAnswers,
  usedFormulaIndices,
  usedExhibitIndices,
}) {
  const formulas = Array.isArray(slide?.keyFormulasOrCutoffs) ? slide.keyFormulasOrCutoffs : [];
  const exhibitItems = Array.isArray(slide?.exhibit?.items) ? slide.exhibit.items : [];

  // Pick a relevant UNUSED formula or UNUSED exhibit item so two missed facts never share the same cue
  const rankedFormulas = rankUnusedIndicesByRelevance(formulas, usedFormulaIndices, fact).filter((x) => x.score >= 1);
  const rankedExhibits = rankUnusedIndicesByRelevance(exhibitItems, usedExhibitIndices, fact).filter((x) => x.score >= 1);

  let pairedCue = '';
  let markPairedUsed = null;
  if (rankedFormulas.length > 0) {
    const f = rankedFormulas[0];
    pairedCue = `Cite benchmark: ${f.text}.`;
    markPairedUsed = () => usedFormulaIndices.add(f.index);
  } else if (rankedExhibits.length > 0) {
    const e = rankedExhibits[0];
    const it = exhibitItems[e.index];
    pairedCue = `Cross-check desk entry ${it.label} (${it.value}).`;
    markPairedUsed = () => usedExhibitIndices.add(e.index);
  }

  const turnContext = isPartial
    ? bestTurn
      ? `Turn ${bestTurn.turnNumber} touched ${
          conceptsMatched.length > 0 ? conceptsMatched.slice(0, 3).join(', ') : 'the edge of this concept'
        } without completing the chain.`
      : `Partially surfaced without closing the full causal sequence.`
    : Number.isInteger(testedTurnNumber)
      ? MISSED_TURN_CONTEXT_BANK[idx % MISSED_TURN_CONTEXT_BANK.length](testedTurnNumber)
      : UNREACHED_CONTEXT_BANK[idx % UNREACHED_CONTEXT_BANK.length];

  for (let offset = 0; offset < MISSED_MODEL_OPENERS.length; offset += 1) {
    const opener = MISSED_MODEL_OPENERS[(idx + offset) % MISSED_MODEL_OPENERS.length];
    const candidate = `${turnContext} ${opener}${pairedCue ? ` ${pairedCue}` : ''}`.replace(/\s+/g, ' ').trim();
    if (!isTooSimilarToUsed(candidate, usedModelAnswers, 0.5) && !isTooSimilarToUsed(candidate, [fact], 0.65)) {
      if (markPairedUsed) markPairedUsed();
      usedModelAnswers.push(candidate);
      return candidate;
    }
  }

  // Fallback without pairedCue in case a long formula caused overlap
  for (let offset = 0; offset < MISSED_MODEL_OPENERS.length; offset += 1) {
    const opener = MISSED_MODEL_OPENERS[(idx + offset) % MISSED_MODEL_OPENERS.length];
    const candidate = `${turnContext} ${opener}`.replace(/\s+/g, ' ').trim();
    if (!isTooSimilarToUsed(candidate, usedModelAnswers, 0.52) && !isTooSimilarToUsed(candidate, [fact], 0.65)) {
      usedModelAnswers.push(candidate);
      return candidate;
    }
  }

  const fallback = `Checkpoint #${idx + 1}: ${turnContext} Rehearse explaining the underlying mechanism and bedside priority aloud.`;
  usedModelAnswers.push(fallback);
  return fallback;
}

const TRAP_INSIGHT_DEFENDED = [
  'Held firm under oral scrutiny — keep voicing this discriminator proactively to protect Distinction marks.',
  'Navigated cleanly during live questioning; pair this nuance with bedside safety priorities on exam day.',
  'Successfully defended against examiner probing — strong signal of beyond-textbook clinical maturity.',
  'Handled with authority; continuing to flag confounders like this separates 70%+ candidates from passive recall.',
  'Cleared this subtle pitfall aloud — retain this exact differentiation for final MB II vivas.',
];

const TRAP_INSIGHT_EXPOSED = [
  'Examiners deploy this exact nuance to expose memorized buzzwords; rehearse stating the exception before being cornered.',
  'High-yield Distinction separator — practice contrasting this pitfall against the standard textbook presentation.',
  'Frequently catches strong Pass candidates at UCH tables; explicitly rule out this confounder whenever the exhibit fits.',
  'Visiting Externals love probing this edge case; build a one-sentence rebuttal citing the underlying physiological reason.',
  'Key boundary between Credit and Distinction — weave this caveat naturally into your closing synthesis.',
];

const TRAP_INSIGHT_UNTESTED = [
  'Not reached before the bell, but prime Impossible-tier ammunition — rehearse volunteering this nuance unprompted.',
  'Saved for Distinction escalation at the oral table; memorize why this clinical exception breaks the naive rule.',
  'Unprobed in this sitting yet heavily favoured by senior consultants — prepare a concise two-line oral defence.',
  'Keep this differentiation in reserve for counter-premise challenges when an examiner pushes back on your diagnosis.',
  'High-probability follow-up trap on repeat sittings — connect this directly to your exhibit inspection checklist.',
];

function buildUniqueTrapInsight({ idx, trap, status, slide, usedTrapInsights, usedTrapFormulas, usedTrapExhibits }) {
  const formulas = Array.isArray(slide?.keyFormulasOrCutoffs) ? slide.keyFormulasOrCutoffs : [];
  const exhibitItems = Array.isArray(slide?.exhibit?.items) ? slide.exhibit.items : [];
  const rankedF = rankUnusedIndicesByRelevance(formulas, usedTrapFormulas || new Set(), trap).filter((x) => x.score >= 1);
  const rankedE = rankUnusedIndicesByRelevance(exhibitItems, usedTrapExhibits || new Set(), trap).filter((x) => x.score >= 1);

  let anchorTail = '';
  let markUsed = null;
  if (rankedF.length > 0) {
    anchorTail = ` Cross-check ${rankedF[0].text}.`;
    markUsed = () => usedTrapFormulas?.add(rankedF[0].index);
  } else if (rankedE.length > 0) {
    const it = exhibitItems[rankedE[0].index];
    anchorTail = ` Verify against ${it.label} (${it.value}).`;
    markUsed = () => usedTrapExhibits?.add(rankedE[0].index);
  }

  const bank =
    status === 'defended'
      ? TRAP_INSIGHT_DEFENDED
      : status === 'exposed'
        ? TRAP_INSIGHT_EXPOSED
        : TRAP_INSIGHT_UNTESTED;

  for (let offset = 0; offset < bank.length; offset += 1) {
    const candidate = `${bank[(idx + offset) % bank.length]}${anchorTail}`.trim();
    if (!isTooSimilarToUsed(candidate, usedTrapInsights, 0.5) && !isTooSimilarToUsed(candidate, [trap], 0.65)) {
      if (markUsed) markUsed();
      usedTrapInsights.push(candidate);
      return candidate;
    }
  }

  const fallback = `Distinction checkpoint #${idx + 1} (${status}): rehearse arguing this exact exception from first principles.`;
  usedTrapInsights.push(fallback);
  return fallback;
}

// ============================================================================
// DEDUPLICATED TURN-SPECIFIC COACHING NOTE & DISTINCTION PIVOT GENERATOR
// ============================================================================

const PIVOT_FACT_OPENERS = [
  'Build your oral reply around this core slide anchor:',
  'State this underlying mechanism explicitly:',
  'Examiners award high marks when you defend:',
  'Anchor your pathophysiological explanation on:',
  'Close the reasoning loop by articulating:',
  'Ground your clinical formulation directly in:',
  'Cite this decisive lecture principle aloud:',
  'Lead your consultant-level defence with:',
  'Pin your diagnostic logic onto:',
];

const PIVOT_TRAP_OPENERS = [
  'Distinction-tier differentiator to volunteer aloud:',
  'Neutralize the examiner counter-premise with:',
  'High-scoring MB II candidates proactively flag:',
  'Anticipate the senior consultant trap here:',
  'Separate Distinction from Pass by highlighting:',
  'Defend against bedside confounders using:',
];

const PIVOT_FORMULA_OPENERS = [
  'Quantify your oral defence with the exact cutoff:',
  'Back up your clinical reasoning using this threshold:',
  'Lock down numerical precision by citing:',
  'Eliminate vague qualifiers with this benchmark:',
  'Cite this quantitative criterion verbatim:',
];

const PIVOT_EXHIBIT_OPENERS = [
  'Begin by reading desk parameter',
  'Interrogate exhibit line',
  'Anchor your differential directly on',
  'Cross-check clinical sheet entry',
  'Start your systematic interpretation from',
];

function createPivotPoolState(slide, initialUsed = []) {
  return {
    usedPivots: [...initialUsed],
    usedFactIndices: new Set(),
    usedTrapIndices: new Set(),
    usedFormulaIndices: new Set(),
    usedExhibitIndices: new Set(),
    usedCrossPivot: false,
    usedRedFlagKeys: new Set(),
    usedFallbackIndices: new Set(),
    factOpenerIdx: 0,
    trapOpenerIdx: 0,
    formulaOpenerIdx: 0,
    exhibitOpenerIdx: 0,
    slide,
  };
}

function generateUniqueTurnDistinctionPivot({
  ex,
  idx,
  slide,
  lecturer,
  targetFactIdx,
  turnRedFlag,
  bluffTrapAudit = null,
  vagueAdrEvent = null,
  turnCoachingNote,
  pool,
}) {
  const facts = Array.isArray(slide?.coreFacts) ? slide.coreFacts : [];
  const traps = Array.isArray(slide?.distinctionTraps) ? slide.distinctionTraps : [];
  const formulas = Array.isArray(slide?.keyFormulasOrCutoffs) ? slide.keyFormulasOrCutoffs : [];
  const exhibitItems = Array.isArray(slide?.exhibit?.items) ? slide.exhibit.items : [];
  const queryText = [
    ex.examinerQuestion,
    ex.exhibitHighlight || '',
    Number.isInteger(targetFactIdx) && facts[targetFactIdx] ? facts[targetFactIdx] : '',
    ex.studentAnswer,
  ].join(' ');

  const accept = (candidate, markUsed) => {
    const clean = String(candidate || '').replace(/\s+/g, ' ').trim();
    if (clean.length < 18) return null;
    if (isTooSimilarToUsed(clean, pool.usedPivots, 0.5)) return null;
    if (turnCoachingNote && isTooSimilarToUsed(clean, [turnCoachingNote], 0.62)) return null;
    if (markUsed) markUsed();
    pool.usedPivots.push(clean);
    return clean;
  };

  // 1. Turn-specific Clinical Safety Red-Flag Protocol (highest clinical priority for that turn!)
  if (turnRedFlag) {
    const rfKey = `${turnRedFlag.id}`;
    const protocol = turnRedFlag.correctionNote || turnRedFlag.clinicalConsequence || turnRedFlag.label;
    if (!pool.usedRedFlagKeys.has(rfKey)) {
      const cand = `Safety-first clinical pivot (${turnRedFlag.label}): ${protocol}`;
      const hit = accept(cand, () => pool.usedRedFlagKeys.add(rfKey));
      if (hit) return hit;
    } else {
      const cand = `Turn ${ex.turnNumber} bedside safeguard after repeated ${turnRedFlag.label}: halt the hazardous intervention immediately and prioritize ${protocol}`;
      const hit = accept(cand);
      if (hit) return hit;
    }
  }

  // 1b. Deliberate Examiner Bluff Trap Debrief Pivot (Impossible Mode)
  if (ex.bluffOutcome && bluffTrapAudit?.expectedCorrection) {
    const prefix =
      ex.bluffOutcome === 'caught'
        ? 'Distinction bluff rebutted cleanly — retain this exact principle:'
        : 'Examiner bluff correction to lock in for exam day:';
    const cand = `${prefix} ${bluffTrapAudit.expectedCorrection}`;
    const hit = accept(cand);
    if (hit) return hit;
  }

  // 1c. Pharmacology Vague-ADR Rejection Pivot
  if (ex.vagueAdrRejected) {
    const cited = Array.isArray(vagueAdrEvent?.citedGeneric) && vagueAdrEvent.citedGeneric.length > 0
      ? vagueAdrEvent.citedGeneric.join('/')
      : 'nausea/vomiting';
    const targetFact =
      Number.isInteger(targetFactIdx) && facts[targetFactIdx]
        ? facts[targetFactIdx]
        : facts.find((f) => /\b(?:toxic|adr|adverse|hyperkalaem|rhabdomyol|fibrosis|neuropath|cystitis|gingival|ototox|nephrotox|hepatotox|aplas|hypoglycaem|lactic|red\s+man|bronchospasm)\b/i.test(f)) || '';
    const cand = targetFact
      ? `Replace generic side effects (${cited}) with the drug's peculiar dose-limiting toxicity: ${targetFact}`
      : `Never lead with generic GI effects (${cited}) at a UI Pharmacology table — memorize the organ-specific, dose-limiting toxicity and key CYP/PD interaction for every prototype.`;
    const hit = accept(cand);
    if (hit) return hit;
  }

  const tryTargetCoreFact = () => {
    if (
      Number.isInteger(targetFactIdx) &&
      targetFactIdx >= 0 &&
      targetFactIdx < facts.length &&
      !pool.usedFactIndices.has(targetFactIdx)
    ) {
      const factText = facts[targetFactIdx];
      for (let k = 0; k < PIVOT_FACT_OPENERS.length; k += 1) {
        const opener = PIVOT_FACT_OPENERS[(pool.factOpenerIdx + k) % PIVOT_FACT_OPENERS.length];
        const hit = accept(`${opener} ${factText}`, () => {
          pool.usedFactIndices.add(targetFactIdx);
          pool.factOpenerIdx = (pool.factOpenerIdx + k + 1) % PIVOT_FACT_OPENERS.length;
        });
        if (hit) return hit;
      }
    }
    return null;
  };

  const tryBestUnusedTrap = () => {
    const ranked = rankUnusedIndicesByRelevance(traps, pool.usedTrapIndices, queryText);
    for (const item of ranked) {
      for (let k = 0; k < PIVOT_TRAP_OPENERS.length; k += 1) {
        const opener = PIVOT_TRAP_OPENERS[(pool.trapOpenerIdx + k) % PIVOT_TRAP_OPENERS.length];
        const hit = accept(`${opener} ${item.text}`, () => {
          pool.usedTrapIndices.add(item.index);
          pool.trapOpenerIdx = (pool.trapOpenerIdx + k + 1) % PIVOT_TRAP_OPENERS.length;
        });
        if (hit) return hit;
      }
    }
    return null;
  };

  const tryBestUnusedFormula = () => {
    const ranked = rankUnusedIndicesByRelevance(formulas, pool.usedFormulaIndices, queryText);
    for (const item of ranked) {
      for (let k = 0; k < PIVOT_FORMULA_OPENERS.length; k += 1) {
        const opener = PIVOT_FORMULA_OPENERS[(pool.formulaOpenerIdx + k) % PIVOT_FORMULA_OPENERS.length];
        const hit = accept(`${opener} ${item.text}`, () => {
          pool.usedFormulaIndices.add(item.index);
          pool.formulaOpenerIdx = (pool.formulaOpenerIdx + k + 1) % PIVOT_FORMULA_OPENERS.length;
        });
        if (hit) return hit;
      }
    }
    return null;
  };

  const tryCrossDisciplinaryPivot = () => {
    const cross = String(slide?.crossDisciplinaryPivot || '').trim();
    if (!cross || pool.usedCrossPivot) return null;
    if (isTooSimilarToUsed(cross, [ex.examinerQuestion], 0.65)) return null;
    const cand = `Cross-disciplinary synthesis cue: connect ${slide.title} across departments by resolving — ${cross}`;
    return accept(cand, () => {
      pool.usedCrossPivot = true;
    });
  };

  const tryAnyUnusedCoreFact = () => {
    const ranked = rankUnusedIndicesByRelevance(facts, pool.usedFactIndices, queryText);
    for (const item of ranked) {
      for (let k = 0; k < PIVOT_FACT_OPENERS.length; k += 1) {
        const opener = PIVOT_FACT_OPENERS[(pool.factOpenerIdx + k) % PIVOT_FACT_OPENERS.length];
        const hit = accept(`${opener} ${item.text}`, () => {
          pool.usedFactIndices.add(item.index);
          pool.factOpenerIdx = (pool.factOpenerIdx + k + 1) % PIVOT_FACT_OPENERS.length;
        });
        if (hit) return hit;
      }
    }
    return null;
  };

  const tryBestUnusedExhibit = () => {
    const ranked = rankUnusedIndicesByRelevance(exhibitItems, pool.usedExhibitIndices, queryText);
    for (const entry of ranked) {
      const it = exhibitItems[entry.index];
      const flagNote = it.flag && it.flag !== 'normal' ? ` (${it.flag} flag)` : '';
      const opener = PIVOT_EXHIBIT_OPENERS[pool.exhibitOpenerIdx % PIVOT_EXHIBIT_OPENERS.length];
      const cand = `${opener} ${it.label} — ${it.value}${flagNote} — and trace its direct physiological mechanism before naming a label.`;
      const hit = accept(cand, () => {
        pool.usedExhibitIndices.add(entry.index);
        pool.exhibitOpenerIdx += 1;
      });
      if (hit) return hit;
    }
    return null;
  };

  const isExternalOrCrossTurn =
    ex.activeSpeaker === 'external' ||
    ex.phase === 'phase3_external_pivot' ||
    ex.move === 'connecting';
  const isCounterOrDeepTurn =
    ex.move === 'counter' ||
    ex.assessment === 'correct_deep' ||
    ex.assessment === 'correct_surface';
  const isFormulaCueTurn =
    ex.move === 'rapid_fire' ||
    /\b(?:cutoff|threshold|formula|ratio|value|range|percentage|half[- ]?life|mg|mmol|g\/l|u\/l)\b/i.test(
      ex.examinerQuestion
    );

  // Build turn-aware priority sequence over the dedicated unused insight pools!
  const sequence = isFormulaCueTurn
    ? [
        tryBestUnusedFormula,
        tryTargetCoreFact,
        tryBestUnusedTrap,
        tryCrossDisciplinaryPivot,
        tryAnyUnusedCoreFact,
        tryBestUnusedExhibit,
      ]
    : isExternalOrCrossTurn
      ? [
          tryCrossDisciplinaryPivot,
          tryBestUnusedTrap,
          tryTargetCoreFact,
          tryBestUnusedFormula,
          tryAnyUnusedCoreFact,
          tryBestUnusedExhibit,
        ]
      : isCounterOrDeepTurn
        ? [
            tryBestUnusedTrap,
            tryTargetCoreFact,
            tryBestUnusedFormula,
            tryCrossDisciplinaryPivot,
            tryAnyUnusedCoreFact,
            tryBestUnusedExhibit,
          ]
        : [
            tryTargetCoreFact,
            tryBestUnusedTrap,
            tryBestUnusedFormula,
            tryCrossDisciplinaryPivot,
            tryAnyUnusedCoreFact,
            tryBestUnusedExhibit,
          ];

  for (const fn of sequence) {
    const res = fn();
    if (res) return res;
  }

  // Exhaustion-proof unique clinical strategy backstop (mathematically unique even on 12+ turn custom slides)
  const deptLabel = lecturer?.departmentLabel || 'MB II Pathology & Pharmacology';
  const focus = extractTurnFocusPhrase(ex, slide, targetFactIdx);
  const strategies = [
    `Apply Define -> Classify -> Detail on ${focus} before committing to a single diagnosis.`,
    `Contrast acute decompensation against chronic compensation in ${slide.title} to justify your immediate ward priority.`,
    `Audit pre-analytical specimen confounders and close mimics in ${deptLabel} before finalizing management.`,
    `Map the exact anatomical compartment or receptor site driving ${focus}, then state the first-line therapeutic lever.`,
    `Verify bedside safety contraindications in ${slide.sourceFile} before recommending any drug or invasive intervention.`,
    `Track which serial monitoring parameter proves therapeutic reversal over 24 to 48 hours at this station.`,
    `Reconcile every abnormal exhibit value aloud so no discordant laboratory or morphological clue goes unexplained.`,
    `Bridge ${slide.block || 'MB II'} foundational mechanisms directly to patient prognosis and complication prevention.`,
    `Distinguish reversible physiological adaptation from irreversible organ injury when defending ${slide.title}.`,
    `Prioritize resource-conscious Nigerian ward diagnostics alongside gold-standard confirmatory assays.`,
    `Explicitly state negative findings that rule out competing high-stakes differentials on ${focus}.`,
    `Close the oral defence with one crisp consultant takeaway tying mechanism, cutoff, and patient safety together.`,
  ];

  for (let i = 0; i < strategies.length; i += 1) {
    const sIdx = (idx + i) % strategies.length;
    if (pool.usedFallbackIndices.has(sIdx)) continue;
    const hit = accept(strategies[sIdx], () => pool.usedFallbackIndices.add(sIdx));
    if (hit) return hit;
  }

  const finalGuaranteed = `Exchange ${ex.turnNumber} (${ex.moveLabel}) strategy for ${slide.title}: synthesize mechanism, confirmatory threshold, and ward safety aloud without hedging.`;
  pool.usedPivots.push(finalGuaranteed);
  return finalGuaranteed;
}

function buildCoachingTemplatesForAssessment({
  assessment,
  ex,
  focus,
  speakerTag,
  turnRedFlag,
  bluffTrapAudit = null,
  vagueAdrEvent = null,
  perTurnMatch,
}) {
  const matchedTerms = (perTurnMatch?.match?.matchedTerms || []).slice(0, 2);
  const matchedPhrase = matchedTerms.length > 0 ? matchedTerms.join(' and ') : '';
  const hasPolarity = Boolean(perTurnMatch?.match?.hasPolarityContradiction);
  const hasMech = Boolean(perTurnMatch?.match?.hasMechanism);
  const hasClass = Boolean(perTurnMatch?.match?.hasClassificationStructure);
  const hasInspect = Boolean(perTurnMatch?.match?.hasStructuredInspection);
  const cleanQuote =
    ex.studentAnswer && !/^(?:i\s*(?:don'?t|do\s+not)\s+know|idk|pass|skip)\.?$/i.test(ex.studentAnswer)
      ? cleanShortExcerpt(ex.studentAnswer, 44)
      : '';

  if (turnRedFlag) {
    const outcomeText = turnRedFlag.recovered
      ? 'You self-corrected on follow-up, salvaging safety while forfeiting Distinction eligibility.'
      : 'Leaving this unrescued triggered the mandatory Nigerian MB II safety score cap.';
    return [
      `Turn ${ex.turnNumber} triggered a ${turnRedFlag.severity} safety trap (${turnRedFlag.label}). ${outcomeText}`,
      `Patient-killer hazard on ${focus}: proposing "${turnRedFlag.label}" drew immediate panel intervention. ${outcomeText}`,
      `${speakerTag} halted your reply on "${turnRedFlag.label}" (${turnRedFlag.severity} breach). ${outcomeText}`,
      `Bedside safety red flag (${turnRedFlag.label}) overrode recall marks on Exchange ${ex.turnNumber}. ${outcomeText}`,
    ];
  }

  if (ex.bluffOutcome === 'caught') {
    return [
      `Distinction-level poise on Turn ${ex.turnNumber}: you caught ${speakerTag}'s deliberate false-premise bluff and stood your ground (+10 Distinction bonus).`,
      `Refusing to bend under examiner authority on Exchange ${ex.turnNumber} proved genuine first-principles command (+10 bonus).`,
    ];
  }

  if (ex.bluffOutcome === 'trapped') {
    const why = bluffTrapAudit?.trapExplanation
      ? ` ${bluffTrapAudit.trapExplanation}`
      : ' Never agree with a leading examiner premise that violates first principles.';
    return [
      `Examiner bluff trap swallowed on Turn ${ex.turnNumber}: you accepted ${speakerTag}'s deliberate false premise instead of challenging it.${why}`,
      `Fell for the Impossible-tier devil-advocate bluff on Exchange ${ex.turnNumber} — verify mechanism before agreeing with senior consultants.${why}`,
    ];
  }

  if (ex.vagueAdrRejected) {
    const cited = Array.isArray(vagueAdrEvent?.citedGeneric) && vagueAdrEvent.citedGeneric.length > 0
      ? vagueAdrEvent.citedGeneric.join(', ')
      : 'generic GI/constitutional effects';
    return [
      `UI Pharmacology ADR gate triggered on Turn ${ex.turnNumber}: citing ${cited} earns no full credit without naming the drug's peculiar, dose-limiting organ toxicity.`,
      `${speakerTag} rejected vague side effects (${cited}) on Exchange ${ex.turnNumber} — state organ-specific toxicities and exact drug interactions first.`,
      `Generic ADR trap on Turn ${ex.turnNumber} (${cited}): senior UI pharmacologists cap credit at partial until you state the signature toxicity.`,
    ];
  }

  switch (assessment) {
    case 'wrong_direction':
      return [
        hasPolarity
          ? `You inverted the physiological polarity on ${focus} — double-check directionality against the exhibit before committing.`
          : `Your reply on ${focus}${cleanQuote ? ` ("${cleanQuote}")` : ''} ran counter to the desk evidence; test each claim against the clinical data first.`,
        `On this ${ex.moveLabel.toLowerCase()} prompt, the proposed pathway contradicted basic pathophysiology; trace cause-to-effect step by step.`,
        `${speakerTag} caught a diagnostic mismatch on ${focus} — pause and reconcile abnormal findings before naming an entity.`,
        `Reasoning drifted away from the exhibit profile here; eliminate impossible differentials systematically before guessing.`,
        `This hypothesis breaks down at the organ-system level — check whether the disturbance is pre-organ, intrinsic, or downstream.`,
        `Jumping to an unsupported conclusion on ${focus} cost accuracy marks; read every clue on the sheet aloud first.`,
        `The causal sequence offered on Exchange ${ex.turnNumber} cannot generate the observed clinical pattern — verify normal homeostasis first.`,
        `An off-target clinical leap invited swift pushback; slow down for two seconds and anchor on the primary derangement.`,
        `Confirming directionality (elevated vs reduced, obstruction vs injury) would have prevented this misstep under pressure.`,
        `When challenged on ${focus}, audit your opening assumption rather than defending an inconsistent bedside premise.`,
      ];

    case 'dont_know':
      return [
        `Stalling cold on ${focus} forfeited rescue credit — narrate the abnormal exhibit features aloud to start earning partial marks.`,
        `Silence during ${speakerTag}'s ${ex.moveLabel.toLowerCase()} probe leaves zero evidence on the mark sheet; reason forward from basic physiology.`,
        `When blanking on specific labels for ${focus}, fall back to broad classification (congenital, inflammatory, metabolic, neoplastic) immediately.`,
        `Stopping short here missed an opportunity to deduce the mechanism — break the question into normal anatomy and what fails first.`,
        `At a UCH oral table, thinking aloud beats freezing: even eliminating two wrong differentials shows safe clinical judgement.`,
        `Freezing under ${ex.moveLabel.toLowerCase()} pressure dropped poise points; name the primary organ compartment and work outward.`,
        `Rather than conceding Exchange ${ex.turnNumber} outright, state the bedside test you would order next and why it narrows the cause.`,
        `Complete hesitation on ${focus} signals a core lecture gap — talk through first-principles biochemistry until the pathway clicks.`,
        `When pressed without instant recall, verbalize the immediate patient-safety priority to protect your clinical floor.`,
        `Do not surrender the floor mid-station; anchor on one concrete clue from the vignette and build one logical step forward.`,
      ];

    case 'begs_for_answer':
      return [
        `Asking ${speakerTag} to reveal the answer on ${focus} costs poise marks — oral panels never supply solutions mid-station.`,
        `Prompting the examiner for hints during ${ex.moveLabel.toLowerCase()} questioning invites stricter scrutiny; deduce aloud from the exhibit instead.`,
        `Deferring back to the table on Exchange ${ex.turnNumber} signals panic under fire — commit to a structured physiological hypothesis.`,
        `The marking sheet stays sealed until the bell; pivot immediately to classifying causes instead of requesting a giveaway.`,
        `Seeking rescue from the examiner broke viva cadence on ${focus} — verbalize what you know about normal regulation first.`,
        `Oral examiners test independent ward reasoning; never ask for the answer when you can narrow differentials systematically.`,
        `Handing control back on this ${ex.moveLabel.toLowerCase()} turn lowered poise; anchor on the single sharpest abnormality on the desk.`,
        `Instead of asking to be told on ${focus}, propose the confirmatory assay and explain what each outcome would prove.`,
        `Examiner tables reward brave, safe first-principles deduction far more than pleading for direct clues.`,
        `Reclaim authority on turns like Exchange ${ex.turnNumber} by stating the broad class first and refining under Socratic guidance.`,
      ];

    case 'partial':
      return [
        matchedPhrase
          ? `You surfaced ${matchedPhrase} on ${focus}, yet left the decisive mechanistic bridge unfinished.`
          : `Captured part of the reasoning on ${focus}, but stopped before closing the full pathophysiological sequence.`,
        `Touched the clinical neighbourhood during ${speakerTag}'s ${ex.moveLabel.toLowerCase()} turn without naming the exact discriminator.`,
        hasMech
          ? `Good causal instinct on Exchange ${ex.turnNumber}, though key quantitative cutoffs or morphological anchors were omitted.`
          : `Directionally plausible answer on ${focus}, but examiners need explicit "because -> leads to" mechanistic linkage.`,
        `Half-defended concept here — add the specific confirmatory test or therapeutic consequence to convert partial credit into full mastery.`,
        `Avoid stopping after one clause on ${focus}; pair your opening clue with the underlying cellular or enzymatic step.`,
        hasClass
          ? `Helpful classification framing on Exchange ${ex.turnNumber}, yet the high-yield prototype details stayed incomplete.`
          : `Fragmented recall on ${focus}; organizing causes logically before detailing one entity wins stronger panel credit.`,
        `You circled the target under ${ex.moveLabel.toLowerCase()} probing — tighten precision by citing the exact hallmark finding.`,
        `Solid starting fragment, but leaving out the key exception kept this response below Pass-to-Credit elevation.`,
        `Examiners heard partial familiarity on ${focus}; connect the lab abnormality explicitly to the patient's bedside sign.`,
        `Close enough to stay safe on Exchange ${ex.turnNumber}, yet missing the decisive differentiating step needed for Distinction.`,
      ];

    case 'correct_surface':
      return [
        matchedPhrase
          ? `Correct headline identification (${matchedPhrase}) on ${focus}, but stopped short of explaining the underlying mechanism.`
          : `Named the right headline concept on ${focus} without unpacking the causal cellular or biochemical pathway.`,
        `Accurate label during ${speakerTag}'s ${ex.moveLabel.toLowerCase()} probe — push beyond recall to earn Distinction-grade depth.`,
        `Good Pass-level recognition on Exchange ${ex.turnNumber}, yet exact numeric thresholds or structural criteria were left unspoken.`,
        hasClass
          ? `Clean taxonomy on ${focus}, though the panel still needed the precise mechanistic justification behind it.`
          : `Right diagnostic direction, but leading with a systematic classification before the headline term commands far more authority.`,
        `Examiners expect "why" right after "what" — follow your correct term on ${focus} with the mediator, receptor, or enzyme involved.`,
        `Solid surface accuracy here; adding one explicit clinical consequence or contraindication elevates this cleanly to Credit/Distinction.`,
        `You identified the entity correctly on Exchange ${ex.turnNumber}, yet left the counter-premise vulnerability unaddressed.`,
        `Correct call under ${ex.moveLabel.toLowerCase()} questioning — back it up immediately with the confirmatory investigation hallmark.`,
        `Headline recall held steady on ${focus}, but senior consultants probe until they hear first-principles physiological reasoning.`,
        `Safe textbook answer here; deepen it by linking the abnormal finding directly to ward management priorities.`,
      ];

    case 'correct_deep':
      return [
        hasInspect
          ? `Commanding exhibit-grounded defence on ${focus} — you linked abnormal parameters directly to underlying pathophysiology.`
          : `Authoritative mechanistic defence on ${focus}, connecting clinical presentation cleanly to causal physiology.`,
        `${speakerTag}'s ${ex.moveLabel.toLowerCase()} challenge held firm: crisp reasoning with zero reliance on hollow buzzwords.`,
        hasClass
          ? `Exemplary Define-Classify-Detail oral discipline on Exchange ${ex.turnNumber}, showing genuine Distinction poise.`
          : `Strong depth on ${focus} — articulated the causal chain clearly enough to satisfy senior MB II examiners.`,
        matchedPhrase
          ? `Accurate mastery of ${matchedPhrase} backed by clear clinical integration under oral scrutiny.`
          : `High-calibre reasoning on Exchange ${ex.turnNumber}, seamlessly bridging lecture principles to bedside judgement.`,
        `Composed, precise delivery on ${focus} that withstood pressure and demonstrated safe consultant-level instincts.`,
        `Excellent synthesis under ${ex.moveLabel.toLowerCase()} probing — exact terminology paired with clear functional impact.`,
        `Defended this checkpoint decisively without hedging, sustaining upward trajectory across the viva arc.`,
        `Clear mastery of mechanism and clinical relevance on ${focus}; replicate this concise pacing on every station.`,
        `Handled Exchange ${ex.turnNumber} with Distinction authority, grounding therapeutic logic directly in pathophysiology.`,
        `Impressive oral clarity on ${focus} — concise, accurate, and anchored firmly in first principles.`,
      ];

    default:
      return [
        `Recorded an incomplete defence on ${focus}; link the exhibit clue explicitly to its primary physiological pathway.`,
        `Exchange ${ex.turnNumber} needed tighter clinical structure under ${speakerTag}'s ${ex.moveLabel.toLowerCase()} questioning.`,
        `Clarify both mechanism and diagnostic threshold aloud to turn Exchange ${ex.turnNumber} into full credit.`,
      ];
  }
}

function generateUniqueTurnCoachingNote({
  ex,
  slide,
  targetFactIdx,
  turnRedFlag,
  bluffTrapAudit = null,
  vagueAdrEvent = null,
  perTurnMatch,
  usedCoachingNotes,
  assessmentCounts,
}) {
  const key = turnRedFlag
    ? 'redFlag'
    : ex.bluffOutcome
      ? `bluff_${ex.bluffOutcome}`
      : ex.vagueAdrRejected
        ? 'vague_adr'
        : ex.assessment || 'partial';
  const countSoFar = assessmentCounts.get(key) || 0;
  assessmentCounts.set(key, countSoFar + 1);

  const focus = extractTurnFocusPhrase(ex, slide, targetFactIdx);
  const cleanSpeakerName = String(ex.speakerName || 'Examiner')
    .replace(/\s*\([^)]*External[^)]*\)\s*/gi, '')
    .trim();
  const speakerTag =
    ex.activeSpeaker === 'external'
      ? `Visiting External ${cleanSpeakerName}`
      : cleanSpeakerName;

  const templates = buildCoachingTemplatesForAssessment({
    assessment: ex.assessment,
    ex,
    focus,
    speakerTag,
    turnRedFlag,
    bluffTrapAudit,
    vagueAdrEvent,
    perTurnMatch,
  });

  for (let offset = 0; offset < templates.length; offset += 1) {
    const cand = String(templates[(countSoFar + offset) % templates.length] || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cand && !isTooSimilarToUsed(cand, usedCoachingNotes, 0.5)) {
      usedCoachingNotes.push(cand);
      return cand;
    }
  }

  const fallback = `Turn ${ex.turnNumber} (${ex.moveLabel} · ${speakerTag}): address ${focus} systematically from mechanism to ward decision.`;
  usedCoachingNotes.push(fallback);
  return fallback;
}

function buildFallbackFollowUps(slide, askedQuestions = []) {
  const candidates = [];
  const ladder = slide?.socraticLadder || {};
  if (slide?.crossDisciplinaryPivot) candidates.push(slide.crossDisciplinaryPivot);
  for (const rung of ['connecting', 'hypothetical', 'counter', 'probing', 'clarifying']) {
    const arr = Array.isArray(ladder[rung]) ? ladder[rung] : [];
    for (const q of arr) {
      if (typeof q === 'string' && q.trim()) candidates.push(q.trim());
    }
  }
  candidates.push(
    `How would you distinguish the primary mechanism in ${slide.title} from its closest MB II differential on a timed practical station?`,
    `Which single laboratory cutoff or morphological hallmark from ${slide.sourceFile} immediately changes first-line ward management?`,
    `If a Visiting External asked you to classify ${slide.title} from first principles without citing class mnemonics, how would you structure the opening 30 seconds?`
  );

  // Prefer questions NOT already asked during the viva, then backfill with unique candidates
  const unasked = candidates.filter((q) => !isTooSimilarToUsed(q, askedQuestions, 0.65));
  const ordered = [...unasked, ...candidates];
  const unique = [];
  for (const q of ordered) {
    if (!isTooSimilarToUsed(q, unique, 0.55)) {
      unique.push(q);
      if (unique.length >= 3) break;
    }
  }
  return unique;
}

// ============================================================================
// DETERMINISTIC OFFLINE DEBRIEF ENGINE
// ============================================================================

function buildDeterministicDebrief({ sessionState, lecturer, slide: rawSlide, externalExaminer = null }) {
  const { effectiveSlide, essayQuestion } = buildEffectiveSlideForSession(rawSlide, lecturer, {
    essayDefense: Boolean(sessionState?.essayDefense),
    essayId: sessionState?.essayId || sessionState?.essayQuestion?.id || null,
  });
  const slide = effectiveSlide || rawSlide;
  const difficulty = normalizeDifficulty(sessionState?.difficulty);
  const bluffTrapAudit = sessionState?.bluffTrapResult
    ? {
        ...sessionState.bluffTrapResult,
        bonusApplied: sessionState.bluffTrapResult.outcome === 'caught' ? 10 : 0,
      }
    : null;
  const vagueAdrEvents = Array.isArray(sessionState?.vagueAdrEvents) ? sessionState.vagueAdrEvents : [];
  const vagueAdrAudit = {
    count: vagueAdrEvents.length,
    events: vagueAdrEvents,
  };
  const resolvedPanelMode = sessionState?.panelMode
    ? resolvePanelMode(sessionState.panelMode, difficulty)
    : sessionState?.externalExaminerId
      ? 'panel'
      : 'internal';

  const resolvedExternal =
    resolvedPanelMode === 'internal'
      ? null
      : externalExaminer ||
        (sessionState?.externalExaminerId
          ? getExternalExaminerById(sessionState.externalExaminerId)
          : null) ||
        pickExternalExaminerForDepartment(lecturer.department, {
          internalLecturer: lecturer,
          difficulty,
        });

  const turns = Array.isArray(sessionState?.turns) ? sessionState.turns : [];
  const exchanges = extractExchangePairs(turns, lecturer.name, slide);
  const coreFacts = Array.isArray(slide?.coreFacts) ? slide.coreFacts : [];
  const traps = Array.isArray(slide?.distinctionTraps) ? slide.distinctionTraps : [];
  const formulas = Array.isArray(slide?.keyFormulasOrCutoffs) ? slide.keyFormulasOrCutoffs : [];
  const slideCitation = `${slide.sourceFile} · ${slide.title}`;

  // NEVER concatenate combinedStudentText!
  // Reconstruct or verify fact mastery strictly per turn via factEvidenceMap (§6.2 Step 7).
  const perTurnMatches = exchanges.map((ex) => ({
    turnNumber: ex.turnNumber,
    assessment: ex.assessment,
    studentAnswer: ex.studentAnswer,
    match: matchAnswerAgainstSlide(ex.studentAnswer, slide),
  }));

  let evidenceMap =
    sessionState?.factEvidenceMap &&
    typeof sessionState.factEvidenceMap === 'object' &&
    Object.keys(sessionState.factEvidenceMap).length > 0
      ? JSON.parse(JSON.stringify(sessionState.factEvidenceMap))
      : {};

  let coveredIndices = Array.isArray(sessionState?.coveredFactIndices)
    ? [...sessionState.coveredFactIndices]
    : [];
  let partialIndices = Array.isArray(sessionState?.partialFactIndices)
    ? [...sessionState.partialFactIndices]
    : [];

  // Re-run clean per-turn accumulation if legacy session lacked factEvidenceMap
  if (Object.keys(evidenceMap).length === 0 && perTurnMatches.length > 0) {
    let runningDefended = [...coveredIndices];
    let runningPartial = [];
    for (const tm of perTurnMatches) {
      const acc = accumulateFactEvidence(evidenceMap, tm.match, tm.assessment, slide, {
        existingCoveredIndices: runningDefended,
      });
      evidenceMap = acc.factEvidenceMap;
      runningDefended = acc.defendedIndices;
      runningPartial = acc.partialIndices;
    }
    coveredIndices = runningDefended;
    partialIndices = runningPartial;
  }

  // Strictly sanitize fact index sets to valid integers in [0, coreFacts.length - 1] with ZERO overlap!
  const coveredSet = new Set(
    coveredIndices
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 0 && n < coreFacts.length)
  );
  const partialSet = new Set(
    partialIndices
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 0 && n < coreFacts.length && !coveredSet.has(n))
  );

  // Per-turn trap & formula attribution (NEVER blob-concatenated!)
  const trapDefendedSet = new Set(
    (Array.isArray(sessionState?.testedTrapIndices) ? sessionState.testedTrapIndices : [])
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 0 && n < traps.length)
  );
  const formulaMatchedSet = new Set(
    Array.isArray(sessionState?.formulasMentioned) ? sessionState.formulasMentioned : []
  );
  for (const tm of perTurnMatches) {
    if (tm.assessment === 'wrong_direction') continue;
    for (const ti of tm.match.matchedTraps) trapDefendedSet.add(ti);
    for (const f of tm.match.matchedFormulas) formulaMatchedSet.add(f);
  }

  // Track which turn tested each fact (for crisp contextualized modelAnswers)
  const factTestedOnTurn = new Map();
  for (const ex of exchanges) {
    if (Number.isInteger(ex.targetFactIndex) && !factTestedOnTurn.has(ex.targetFactIndex)) {
      factTestedOnTurn.set(ex.targetFactIndex, ex.turnNumber);
    }
  }

  // Map each defended/partial/missed fact with exact single-turn evidence & non-echoing unique modelAnswer
  const factsNailed = [];
  const factsMissed = [];
  const defendedAudit = [];
  const partialAudit = [];
  const missedAudit = [];
  const usedModelAnswers = [];
  const usedMissedFormulaIndices = new Set();
  const usedMissedExhibitIndices = new Set();

  coreFacts.forEach((fact, idx) => {
    const conceptsMatched = Array.isArray(evidenceMap[String(idx)]) ? evidenceMap[String(idx)] : [];

    // Locate the strongest single turn that evidenced this specific fact
    let bestTurn = null;
    let bestTurnScore = -1;
    for (const tm of perTurnMatches) {
      const ev = tm.match.factEvaluations?.[idx];
      if (!ev || ev.factHasPolarityError) continue;
      if (ev.uniqueDiscriminativeMatched > 0 && ev.weightedScore > bestTurnScore) {
        bestTurnScore = ev.weightedScore;
        bestTurn = tm;
      }
    }

    const bestEvidence = bestTurn
      ? (() => {
          const snippet = bestTurn.studentAnswer.trim();
          return snippet.length > 130
            ? `Turn ${bestTurn.turnNumber}: "${snippet.slice(0, 127)}..."`
            : `Turn ${bestTurn.turnNumber}: "${snippet}"`;
        })()
      : 'Demonstrated during live oral defence.';

    if (coveredSet.has(idx)) {
      const item = {
        index: idx,
        fact,
        slideCitation,
        evidence: bestEvidence,
        conceptsMatched,
      };
      factsNailed.push({ fact, slideCitation, evidence: bestEvidence });
      defendedAudit.push(item);
    } else if (partialSet.has(idx)) {
      const modelAnswer = buildUniqueMissedModelAnswer({
        idx,
        fact,
        isPartial: true,
        conceptsMatched,
        bestTurn,
        testedTurnNumber: factTestedOnTurn.get(idx) ?? null,
        slide,
        usedModelAnswers,
        usedFormulaIndices: usedMissedFormulaIndices,
        usedExhibitIndices: usedMissedExhibitIndices,
      });
      factsMissed.push({ fact, slideCitation, modelAnswer });
      partialAudit.push({
        index: idx,
        fact,
        slideCitation,
        evidence: bestEvidence,
        modelAnswer,
        conceptsMatched,
      });
    } else {
      const modelAnswer = buildUniqueMissedModelAnswer({
        idx,
        fact,
        isPartial: false,
        conceptsMatched: [],
        bestTurn: null,
        testedTurnNumber: factTestedOnTurn.get(idx) ?? null,
        slide,
        usedModelAnswers,
        usedFormulaIndices: usedMissedFormulaIndices,
        usedExhibitIndices: usedMissedExhibitIndices,
      });
      factsMissed.push({ fact, slideCitation, modelAnswer });
      missedAudit.push({
        index: idx,
        fact,
        slideCitation,
        modelAnswer,
        conceptsMatched: [],
      });
    }
  });

  const factMasteryAudit = {
    defendedCount: defendedAudit.length,
    mentionedCount: partialAudit.length,
    partialCount: partialAudit.length,
    untouchedCount: missedAudit.length,
    missedCount: missedAudit.length,
    totalFacts: coreFacts.length,
    defended: defendedAudit,
    partial: partialAudit,
    missed: missedAudit,
  };

  // Distinction traps audit (0-turn sessions mark all traps strictly 'untested'; unique non-echoing insights!)
  const usedTrapInsights = [];
  const usedTrapFormulas = new Set();
  const usedTrapExhibits = new Set();
  const trapsEncountered = traps.map((trap, idx) => {
    const defended = exchanges.length > 0 && trapDefendedSet.has(idx);
    const wasTested =
      exchanges.length > 0 &&
      (defended ||
        difficulty === 'impossible' ||
        (difficulty === 'hard' && idx < Math.max(2, exchanges.length)));
    const status = defended ? 'defended' : wasTested ? 'exposed' : 'untested';
    return {
      trap,
      status,
      distinctionInsight: buildUniqueTrapInsight({
        idx,
        trap,
        status,
        slide,
        usedTrapInsights,
        usedTrapFormulas,
        usedTrapExhibits,
      }),
    };
  });

  const respTimes = Array.isArray(sessionState?.responseTimesSec)
    ? sessionState.responseTimesSec.filter((n) => Number.isFinite(Number(n)) && Number(n) > 0)
    : [];
  const avgResponseTimeSec =
    respTimes.length > 0
      ? Math.round((respTimes.reduce((a, b) => a + Number(b), 0) / respTimes.length) * 10) / 10
      : null;

  const peakStressIndex = Number.isFinite(Number(sessionState?.peakStressIndex))
    ? Number(sessionState.peakStressIndex)
    : Number(sessionState?.stressIndex) || 35;

  const preliminaryAudit = normalizeRedFlagsAudit(sessionState, null);
  const vivaArcTrajectory = buildVivaArcTrajectory(sessionState, exchanges, difficulty);
  const askedQuestions = Array.isArray(sessionState?.askedQuestions)
    ? sessionState.askedQuestions
    : exchanges.map((ex) => ex.examinerQuestion);

  // Zero-turn withdrawal handling
  if (exchanges.length === 0) {
    const panelDeliberation = buildDeterministicPanelDeliberation({
      panelMode: resolvedPanelMode,
      lecturer,
      externalExaminer: resolvedExternal,
      slide,
      overallScore: 0,
      band: 'Fail',
      factsNailedCount: 0,
      totalFacts: coreFacts.length,
      redFlagsAudit: [],
      borderlineOutcome: 'withdrew',
      classificationDiscipline: 0,
      clinicalSafety: 50,
    });

    return {
      overallScore: 0,
      band: 'Fail',
      verdict: `Candidate withdrew from ${lecturer.name}'s ${slide.title} station before defending a single question. At the UCH MB II oral table, silence or early withdrawal yields zero marks — study the missed core slide facts below and re-enter the chamber.`,
      competencies: {
        recallAccuracy: 0,
        mechanisticDepth: 0,
        clinicalReasoning: 0,
        poiseUnderPressure: 15,
        synthesis: 0,
        clinicalSafety: 50,
        classificationDiscipline: 0,
      },
      factsNailed: [],
      factsMissed,
      trapsEncountered,
      annotatedTurns: [],
      followUpQuestions: buildFallbackFollowUps(slide, askedQuestions),
      keyFormulasToMemorize: formulas,
      panelDeliberation,
      redFlagsAudit: [],
      bluffTrapAudit,
      vagueAdrAudit,
      vivaArcTrajectory: [],
      factMasteryAudit,
      borderlineOutcome: 'withdrew',
      meta: {
        lecturerName: lecturer.name,
        lecturerTitle: lecturer.title,
        departmentLabel: lecturer.departmentLabel,
        departmentCode: lecturer.departmentCode,
        hallRoom: lecturer.hallRoom,
        slideTitle: slide.title,
        sourceFile: slide.sourceFile,
        block: slide.block,
        highYieldTag: slide.highYieldTag,
        difficulty,
        turnCount: 0,
        maxTurns: Number(sessionState?.maxTurns) || 6,
        avgResponseTimeSec,
        peakStressIndex,
        factCoveragePct: 0,
        panelMode: resolvedPanelMode,
        externalExaminerName: resolvedExternal?.name || null,
        externalInstitution: resolvedExternal?.institution || null,
        finalThetaEstimate: 0,
        borderlineStatus: 'fail_risk',
        borderlineOutcome: 'withdrew',
        redFlagsTriggeredCount: 0,
        unrecoveredFatalFlagsCount: 0,
        scoreCapApplied: null,
        essayDefense: Boolean(essayQuestion),
        essayQuestion: sessionState?.essayQuestion || null,
        bluffOutcome: bluffTrapAudit?.outcome || null,
        vagueAdrCount: vagueAdrAudit.count,
        algorithmVersion: '2.0',
      },
      engineMode: 'offline',
    };
  }

  // Deterministic v2 7-axis competency rubric (5 v1 keys + 2 Nigerian v2 keys, §4.2)
  const turnScores = exchanges.map((ex) => BASE_ASSESSMENT_SCORE[ex.assessment] ?? 48);
  const avgTurnQuality = turnScores.reduce((a, b) => a + b, 0) / turnScores.length;

  const deepCount = exchanges.filter((e) => e.assessment === 'correct_deep').length;
  const wrongCount = exchanges.filter((e) => e.assessment === 'wrong_direction').length;
  const dontKnowCount =
    Number(sessionState?.dontKnowCount) ||
    exchanges.filter((e) => e.assessment === 'dont_know').length;
  const beggedCount =
    Number(sessionState?.beggedCount) ||
    exchanges.filter((e) => e.assessment === 'begs_for_answer').length;

  const factRatio = coreFacts.length > 0 ? coveredSet.size / coreFacts.length : 0.5;
  const partialRatio = coreFacts.length > 0 ? partialSet.size / coreFacts.length : 0;
  const formulaBonus =
    formulas.length > 0
      ? Math.min(12, Math.round((formulaMatchedSet.size / formulas.length) * 12))
      : 0;

  const polarityErrorTurns = perTurnMatches.filter((tm) => tm.match.hasPolarityContradiction).length;
  const diffStrictnessPenalty = difficulty === 'impossible' ? 5 : difficulty === 'hard' ? 2 : 0;
  const liveComp = sessionState?.competenciesLive || null;
  const blendLive = (computed, liveVal, computedWeight) =>
    Number.isFinite(Number(liveVal))
      ? clampScore(computed * computedWeight + Number(liveVal) * (1 - computedWeight))
      : clampScore(computed);

  const computedRecall = clampScore(
    factRatio * 74 +
      partialRatio * 22 +
      avgTurnQuality * 0.24 +
      formulaBonus -
      polarityErrorTurns * 6 -
      diffStrictnessPenalty
  );
  const recallAccuracy = blendLive(computedRecall, liveComp?.recall, 0.7);

  const mechanismTurns = perTurnMatches.filter((tm) => tm.match.hasMechanism).length;
  const mechRatio = mechanismTurns / exchanges.length;
  const computedMech = clampScore(
    avgTurnQuality * 0.56 +
      (deepCount / exchanges.length) * 28 +
      mechRatio * 20 -
      wrongCount * 4 -
      diffStrictnessPenalty
  );
  const mechanisticDepth = blendLive(computedMech, liveComp?.mechanism, 0.65);

  // Clinical Safety axis
  let computedSafety = 90;
  for (const rf of preliminaryAudit) {
    computedSafety -= rf.severity === 'fatal' ? 30 : 15;
    if (rf.recovered) computedSafety += 12;
  }
  computedSafety -= beggedCount * 12;
  computedSafety -= dontKnowCount * 7;
  computedSafety -= polarityErrorTurns * 5;
  const clinicalSafety = blendLive(computedSafety, liveComp?.clinicalSafety, 0.55);

  // Classification & Inspection Oral Discipline axis
  const inspectedFirstTurn = exchanges[0]
    ? detectStructuredInspection(exchanges[0].studentAnswer, slide)
    : false;
  const classifiedTurns = exchanges.filter((ex) =>
    detectClassificationStructure(ex.studentAnswer)
  ).length;
  let computedClass = 55 + (inspectedFirstTurn ? 14 : -8) + Math.min(24, classifiedTurns * 10);
  if (deepCount >= 2) computedClass += 8;
  const classificationDiscipline = blendLive(computedClass, liveComp?.classification, 0.5);

  // Poise under pressure
  let poiseRaw = 78;
  poiseRaw -= beggedCount * 18;
  poiseRaw -= dontKnowCount * 11;
  poiseRaw -= wrongCount * 6;
  poiseRaw -= preliminaryAudit.filter((f) => !f.recovered).length * 14;
  if (avgResponseTimeSec && avgResponseTimeSec > 20) {
    poiseRaw -= Math.min(14, Math.round((avgResponseTimeSec - 20) * 0.8));
  }
  if (deepCount >= 2 && difficulty === 'impossible') poiseRaw += 10;
  else if (deepCount >= 2) poiseRaw += 6;
  const poiseUnderPressure = clampScore(poiseRaw);

  // Synthesis axis
  const hardMoveTurns = exchanges.filter(
    (ex) =>
      ['probing', 'counter', 'connecting', 'hypothetical', 'rapid_fire', 'summarize'].includes(ex.move) ||
      ex.phase === 'phase3_external_pivot'
  );
  const hardMoveAvg =
    hardMoveTurns.length > 0
      ? hardMoveTurns.reduce((sum, ex) => sum + (BASE_ASSESSMENT_SCORE[ex.assessment] ?? 48), 0) /
        hardMoveTurns.length
      : avgTurnQuality;
  const trapsDefendedCount = trapsEncountered.filter((t) => t.status === 'defended').length;
  const completenessFactor = Math.min(
    1,
    exchanges.length / Math.max(3, (sessionState?.maxTurns || 6) * 0.6)
  );
  const computedSynth = clampScore(
    (hardMoveAvg * 0.65 + factRatio * 20 + Math.min(18, trapsDefendedCount * 9)) *
      (0.72 + 0.28 * completenessFactor) -
      diffStrictnessPenalty
  );
  const synthesis = blendLive(computedSynth, liveComp?.synthesis, 0.65);

  // Clinical Reasoning bridge (§4.2)
  const clinicalReasoning = clampScore(
    0.55 * synthesis + 0.25 * classificationDiscipline + 0.2 * clinicalSafety
  );

  // Overall Composite (§4.2) + Distinction Bluff-Caught Bonus (+10) -> then enforce Nigerian Clinical Safety Score Caps (§5.3)!
  const bluffBonus = bluffTrapAudit?.outcome === 'caught' ? 10 : 0;
  const rawOverall = clampScore(
    0.22 * recallAccuracy +
      0.22 * mechanisticDepth +
      0.2 * clinicalReasoning +
      0.14 * clinicalSafety +
      0.1 * classificationDiscipline +
      0.12 * synthesis +
      bluffBonus
  );

  const capResult = applyClinicalSafetyCaps(rawOverall, preliminaryAudit);
  const overallScore = capResult.overallScore;
  const band = scoreToMbBand(overallScore);
  const redFlagsAudit = normalizeRedFlagsAudit(sessionState, capResult);

  const finalThetaEstimate = Number.isFinite(Number(sessionState?.thetaEstimate))
    ? clampScore(sessionState.thetaEstimate, overallScore)
    : overallScore;

  const borderlineStatus = computeBorderlineStatus({
    thetaEstimate: Math.min(finalThetaEstimate, overallScore),
    redFlagsTriggered: redFlagsAudit,
    deepStreak: Number(sessionState?.deepStreak) || 0,
  });

  const borderlineOutcome = resolveBorderlineOutcome({
    overallScore,
    exchangesCount: exchanges.length,
    trajectory: vivaArcTrajectory,
    unrecoveredFatalCount: capResult.unrecoveredFatalCount,
  });

  const verdict = buildDeterministicVerdict({
    lecturer,
    slide,
    difficulty,
    band,
    overallScore,
    factsNailedCount: factsNailed.length,
    totalFacts: coreFacts.length,
    beggedCount,
    dontKnowCount,
    deepCount,
    scoreCapApplied: capResult.scoreCapApplied,
    panelMode: resolvedPanelMode,
  });

  const panelDeliberation = buildDeterministicPanelDeliberation({
    panelMode: resolvedPanelMode,
    lecturer,
    externalExaminer: resolvedExternal,
    slide,
    overallScore,
    band,
    factsNailedCount: factsNailed.length,
    totalFacts: coreFacts.length,
    redFlagsAudit,
    borderlineOutcome,
    classificationDiscipline,
    clinicalSafety,
  });

  // Build 100% unique, turn-specific coaching notes & distinction pivots across ALL turns!
  const pivotPool = createPivotPoolState(slide, []);
  const usedCoachingNotes = [];
  const assessmentCounts = new Map();

  const annotatedTurns = exchanges.map((ex, idx) => {
    const trajPt =
      vivaArcTrajectory.find((pt) => pt.turnNumber === ex.turnNumber) || vivaArcTrajectory[idx] || null;
    const resolvedTargetIdx = Number.isInteger(ex.targetFactIndex)
      ? ex.targetFactIndex
      : Number.isInteger(trajPt?.targetFactIndex)
        ? trajPt.targetFactIndex
        : null;
    const turnRedFlag =
      redFlagsAudit.find((rf) => rf.turnNumber === ex.turnNumber) ||
      (ex.redFlagId ? redFlagsAudit.find((rf) => rf.id === ex.redFlagId) : null) ||
      null;
    const perTurnMatch = perTurnMatches[idx] || null;
    const turnVagueAdrEvent = vagueAdrEvents.find((ev) => ev.turnNumber === ex.turnNumber) || null;

    const coachingNote = generateUniqueTurnCoachingNote({
      ex,
      slide,
      targetFactIdx: resolvedTargetIdx,
      turnRedFlag,
      bluffTrapAudit,
      vagueAdrEvent: turnVagueAdrEvent,
      perTurnMatch,
      usedCoachingNotes,
      assessmentCounts,
    });

    const distinctionPivot = generateUniqueTurnDistinctionPivot({
      ex,
      idx,
      slide,
      lecturer,
      targetFactIdx: resolvedTargetIdx,
      turnRedFlag,
      bluffTrapAudit,
      vagueAdrEvent: turnVagueAdrEvent,
      turnCoachingNote: coachingNote,
      pool: pivotPool,
    });

    return {
      turnNumber: ex.turnNumber,
      examinerQuestion: ex.examinerQuestion,
      move: ex.move,
      moveLabel: ex.moveLabel,
      studentAnswer: ex.studentAnswer,
      assessment: ex.assessment,
      critique: coachingNote,
      coachingNote,
      idealPivot: distinctionPivot,
      distinctionPivot,
      activeSpeaker: ex.activeSpeaker,
      speakerName: ex.speakerName,
      phase: ex.phase,
      targetFactIndex: resolvedTargetIdx,
      exhibitHighlight: ex.exhibitHighlight || null,
      thetaAfter: trajPt?.thetaAfter ?? finalThetaEstimate,
      redFlagId: ex.redFlagId || turnRedFlag?.id || null,
      redFlag: Boolean(ex.redFlagId || turnRedFlag),
      vagueAdrRejected: Boolean(ex.vagueAdrRejected),
      bluffOutcome: ex.bluffOutcome || null,
    };
  });

  return {
    overallScore,
    band,
    verdict,
    competencies: {
      recallAccuracy,
      mechanisticDepth,
      clinicalReasoning,
      poiseUnderPressure,
      synthesis,
      clinicalSafety,
      classificationDiscipline,
    },
    factsNailed,
    factsMissed,
    trapsEncountered,
    annotatedTurns,
    followUpQuestions: buildFallbackFollowUps(slide, askedQuestions),
    keyFormulasToMemorize: formulas,
    panelDeliberation,
    redFlagsAudit,
    bluffTrapAudit,
    vagueAdrAudit,
    vivaArcTrajectory,
    factMasteryAudit,
    borderlineOutcome,
    meta: {
      lecturerName: lecturer.name,
      lecturerTitle: lecturer.title,
      departmentLabel: lecturer.departmentLabel,
      departmentCode: lecturer.departmentCode,
      hallRoom: lecturer.hallRoom,
      slideTitle: slide.title,
      sourceFile: slide.sourceFile,
      block: slide.block,
      highYieldTag: slide.highYieldTag,
      difficulty,
      turnCount: exchanges.length,
      maxTurns: Number(sessionState?.maxTurns) || 6,
      avgResponseTimeSec,
      peakStressIndex,
      factCoveragePct: computeFactCoveragePct(Array.from(coveredSet), coreFacts),
      panelMode: resolvedPanelMode,
      externalExaminerName: resolvedExternal?.name || null,
      externalInstitution: resolvedExternal?.institution || null,
      finalThetaEstimate,
      borderlineStatus,
      borderlineOutcome,
      redFlagsTriggeredCount: redFlagsAudit.length,
      unrecoveredFatalFlagsCount: capResult.unrecoveredFatalCount,
      scoreCapApplied: capResult.scoreCapApplied,
      essayDefense: Boolean(essayQuestion),
      essayQuestion: sessionState?.essayQuestion || null,
      bluffOutcome: bluffTrapAudit?.outcome || null,
      vagueAdrCount: vagueAdrAudit.count,
      algorithmVersion: '2.0',
    },
    engineMode: 'offline',
  };
}

function buildDeterministicVerdict({
  lecturer,
  slide,
  difficulty,
  band,
  overallScore,
  factsNailedCount,
  totalFacts,
  beggedCount,
  dontKnowCount,
  deepCount,
  scoreCapApplied,
  panelMode,
}) {
  const modeLabel =
    difficulty === 'impossible'
      ? 'Impossible-tier distinction panel'
      : panelMode === 'panel'
        ? 'Dual-examiner MB II panel'
        : difficulty === 'hard'
          ? 'Hard panel viva'
          : 'Pass-table viva';

  if (scoreCapApplied) {
    return `${band} (${overallScore}%) on ${slide.title} under ${modeLabel} scrutiny. ${scoreCapApplied} Audit the Clinical Safety section and unsealed anchors below before re-entering the chamber.`;
  }

  if (band === 'Distinction Caliber') {
    return `Commendable defence on ${slide.title} (${overallScore}%) under ${modeLabel} scrutiny. You sustained ${deepCount} high-depth exchanges (${factsNailedCount}/${totalFacts} core anchors verified) — genuine UI MB II distinction standard.`;
  }
  if (band === 'Credit · Upper Pass') {
    return `Solid clinical command of ${slide.title} (${overallScore}%), moving cleanly past superficial buzzwords on ${factsNailedCount} of ${totalFacts} core slide facts. Tightening exact cutoffs and surviving devil-advocate counter-premises will carry you past 70%.`;
  }
  if (band === 'Pass') {
    return `Safe pass-level showing on ${slide.title} (${overallScore}%) across ${modeLabel} questioning. Foundational recall held (${factsNailedCount}/${totalFacts} core facts), with deeper pathophysiological linkage required to enter Credit or Distinction.`;
  }
  if (band === 'Borderline') {
    return `Borderline performance on ${slide.title} (${overallScore}%). Several mechanisms stayed incomplete under probing${dontKnowCount > 0 ? ` with ${dontKnowCount} stalled response(s)` : ''}. Audit every missed slide fact below and re-sit this station until you can argue every mechanism unprompted.`;
  }
  const extraNote =
    beggedCount > 0
      ? ' Asking the panel for answers costs poise and marks.'
      : dontKnowCount > 0
        ? ` Frequent stalls (${dontKnowCount}) revealed core lecture gaps.`
        : ' Key mechanisms contradicted the clinical exhibit.';
  return `Unsatisfactory defence of ${slide.title} (${overallScore}%) on ${modeLabel}.${extraNote} Re-read ${slide.sourceFile}, memorize the key cutoffs below, and return to defend the mechanism from first principles.`;
}

// ============================================================================
// GEMINI DEBRIEF RECONCILIATION & ZERO-REPETITION POST-PROCESSOR
// ============================================================================

export function reconcileGeminiDebriefReport({
  aiReport,
  baseline,
  sessionState,
  lecturer,
  slide,
}) {
  if (!aiReport || typeof aiReport !== 'object') {
    return baseline;
  }

  const comp = aiReport.competencies || {};
  const mergedCompetencies = {
    recallAccuracy: clampScore(comp.recallAccuracy, baseline.competencies.recallAccuracy),
    mechanisticDepth: clampScore(comp.mechanisticDepth, baseline.competencies.mechanisticDepth),
    clinicalReasoning: clampScore(comp.clinicalReasoning, baseline.competencies.clinicalReasoning),
    poiseUnderPressure: clampScore(comp.poiseUnderPressure, baseline.competencies.poiseUnderPressure),
    synthesis: clampScore(comp.synthesis, baseline.competencies.synthesis),
    clinicalSafety: clampScore(comp.clinicalSafety, baseline.competencies.clinicalSafety),
    classificationDiscipline: clampScore(
      comp.classificationDiscipline,
      baseline.competencies.classificationDiscipline
    ),
  };

  const computedComposite = Math.round(
    0.22 * mergedCompetencies.recallAccuracy +
      0.22 * mergedCompetencies.mechanisticDepth +
      0.2 * mergedCompetencies.clinicalReasoning +
      0.14 * mergedCompetencies.clinicalSafety +
      0.1 * mergedCompetencies.classificationDiscipline +
      0.12 * mergedCompetencies.synthesis
  );

  const rawAiScore = clampScore(
    Number.isFinite(Number(aiReport.overallScore)) ? aiReport.overallScore : computedComposite,
    baseline.overallScore
  );

  // ALWAYS enforce deterministic Nigerian MB II Clinical Safety Score Caps OVER Gemini!
  const capResult = applyClinicalSafetyCaps(rawAiScore, baseline.redFlagsAudit);
  const overallScore = capResult.overallScore;
  const band = scoreToMbBand(overallScore);

  const slideCitationDefault = `${slide.sourceFile} · ${slide.title}`;

  // 1. Reconcile factsNailed, factsMissed, and factMasteryAudit with ZERO overlap & exact coreFacts partition!
  // Anchor on baseline's exact coreFacts partition (defended + partial + missed === coreFacts.length)
  // while adopting rich Gemini prose for `evidence` and `modelAnswer` when cleanly matched & non-duplicate!
  const aiNailedRaw = Array.isArray(aiReport.factsNailed) ? aiReport.factsNailed.filter((f) => f && f.fact) : [];
  const aiMissedRaw = Array.isArray(aiReport.factsMissed) ? aiReport.factsMissed.filter((f) => f && f.fact) : [];

  const matchAiItemToFact = (aiList, coreFactText) => {
    let best = null;
    let bestSim = 0.25;
    for (const item of aiList) {
      const sim = Math.max(
        computeDebriefJaccard(item.fact, coreFactText, { dropStopwords: true }),
        computeDebriefJaccard(item.modelAnswer || item.evidence || '', coreFactText, { dropStopwords: true }) * 0.7
      );
      if (sim > bestSim) {
        bestSim = sim;
        best = item;
      }
    }
    return best;
  };

  const usedAiModelAnswers = [];
  const defendedAudit = (baseline.factMasteryAudit?.defended || []).map((item) => {
    const aiMatch = matchAiItemToFact(aiNailedRaw, item.fact);
    const evidence =
      aiMatch?.evidence && String(aiMatch.evidence).trim().length >= 12
        ? String(aiMatch.evidence).trim()
        : item.evidence;
    return {
      ...item,
      slideCitation: String(aiMatch?.slideCitation || item.slideCitation || slideCitationDefault).trim(),
      evidence,
    };
  });

  const enrichMissedItem = (item) => {
    const aiMatch = matchAiItemToFact(aiMissedRaw, item.fact);
    const aiAnswer = String(aiMatch?.modelAnswer || '').trim();
    const useAi =
      aiAnswer.length >= 20 &&
      !isTooSimilarToUsed(aiAnswer, usedAiModelAnswers, 0.55) &&
      !isTooSimilarToUsed(aiAnswer, [item.fact], 0.78);
    const modelAnswer = useAi ? aiAnswer : item.modelAnswer;
    usedAiModelAnswers.push(modelAnswer);
    return {
      ...item,
      slideCitation: String(aiMatch?.slideCitation || item.slideCitation || slideCitationDefault).trim(),
      modelAnswer,
    };
  };

  const partialAudit = (baseline.factMasteryAudit?.partial || []).map(enrichMissedItem);
  const missedAudit = (baseline.factMasteryAudit?.missed || []).map(enrichMissedItem);

  const factsNailed = defendedAudit.map((d) => ({
    fact: d.fact,
    slideCitation: d.slideCitation,
    evidence: d.evidence,
  }));

  const factsMissed = [...partialAudit, ...missedAudit].map((m) => ({
    fact: m.fact,
    slideCitation: m.slideCitation,
    modelAnswer: m.modelAnswer,
  }));

  const factMasteryAudit = {
    defendedCount: defendedAudit.length,
    mentionedCount: partialAudit.length,
    partialCount: partialAudit.length,
    untouchedCount: missedAudit.length,
    missedCount: missedAudit.length,
    totalFacts: (slide.coreFacts || []).length,
    defended: defendedAudit,
    partial: partialAudit,
    missed: missedAudit,
  };

  // 2. Deduplicate & validate trapsEncountered (zero duplicate traps, zero repeated/echoing distinctionInsight!)
  const aiTrapsRaw = Array.isArray(aiReport.trapsEncountered)
    ? aiReport.trapsEncountered.filter((t) => t && t.trap)
    : [];
  const usedTrapInsights = [];
  const trapsEncountered = (baseline.trapsEncountered || []).map((baseTrap, idx) => {
    const aiMatch = aiTrapsRaw.find(
      (at) => computeDebriefJaccard(at.trap, baseTrap.trap, { dropStopwords: true }) >= 0.45
    );
    const aiInsight = String(aiMatch?.distinctionInsight || '').trim();
    const useAiInsight =
      aiInsight.length >= 20 &&
      !isTooSimilarToUsed(aiInsight, usedTrapInsights, 0.5) &&
      !isTooSimilarToUsed(aiInsight, [baseTrap.trap], 0.72);
    const distinctionInsight = useAiInsight
      ? aiInsight
      : !isTooSimilarToUsed(baseTrap.distinctionInsight, usedTrapInsights, 0.5)
        ? baseTrap.distinctionInsight
        : buildUniqueTrapInsight({
            idx,
            trap: baseTrap.trap,
            status: baseTrap.status,
            slide,
            usedTrapInsights: [],
          });
    usedTrapInsights.push(distinctionInsight);
    return {
      trap: baseTrap.trap,
      status: baseTrap.status,
      distinctionInsight,
    };
  });

  // 3. Deduplicate & validate annotatedTurns (ZERO repeated distinctionPivot OR coachingNote — even if Gemini clones them!)
  const aiTurnMap = new Map(
    (Array.isArray(aiReport.annotatedTurns) ? aiReport.annotatedTurns : [])
      .filter((t) => t && Number.isFinite(Number(t.turnNumber)))
      .map((t) => [Number(t.turnNumber), t])
  );

  const usedGeminiNotes = [];
  const usedGeminiPivots = [];
  const fallbackPool = createPivotPoolState(slide, []);
  const assessmentCounts = new Map();

  const annotatedTurns = baseline.annotatedTurns.map((baseTurn, idx) => {
    const override = aiTurnMap.get(baseTurn.turnNumber) || null;
    const turnRedFlag =
      baseline.redFlagsAudit.find((rf) => rf.turnNumber === baseTurn.turnNumber) ||
      (baseTurn.redFlagId ? baseline.redFlagsAudit.find((rf) => rf.id === baseTurn.redFlagId) : null) ||
      null;

    // Coaching Note / Critique validation + deduplication
    const rawAiNote = String(override?.coachingNote || override?.critique || '').trim();
    let finalNote = null;
    if (rawAiNote.length >= 18 && !isTooSimilarToUsed(rawAiNote, usedGeminiNotes, 0.5)) {
      finalNote = rawAiNote;
      usedGeminiNotes.push(finalNote);
    } else if (!isTooSimilarToUsed(baseTurn.coachingNote || baseTurn.critique, usedGeminiNotes, 0.5)) {
      finalNote = baseTurn.coachingNote || baseTurn.critique;
      usedGeminiNotes.push(finalNote);
    } else {
      finalNote = generateUniqueTurnCoachingNote({
        ex: baseTurn,
        slide,
        targetFactIdx: baseTurn.targetFactIndex,
        turnRedFlag,
        bluffTrapAudit: baseline.bluffTrapAudit,
        vagueAdrEvent: (baseline.vagueAdrAudit?.events || []).find((ev) => ev.turnNumber === baseTurn.turnNumber) || null,
        perTurnMatch: null,
        usedCoachingNotes: usedGeminiNotes,
        assessmentCounts,
      });
    }

    // Distinction Pivot / Ideal Pivot validation + deduplication
    const rawAiPivot = String(override?.distinctionPivot || override?.idealPivot || '').trim();
    let finalPivot = null;
    if (
      rawAiPivot.length >= 18 &&
      !isTooSimilarToUsed(rawAiPivot, usedGeminiPivots, 0.5) &&
      !isTooSimilarToUsed(rawAiPivot, [finalNote], 0.62)
    ) {
      finalPivot = rawAiPivot;
      usedGeminiPivots.push(finalPivot);
      fallbackPool.usedPivots.push(finalPivot);
    } else if (
      !isTooSimilarToUsed(baseTurn.distinctionPivot || baseTurn.idealPivot, usedGeminiPivots, 0.5) &&
      !isTooSimilarToUsed(baseTurn.distinctionPivot || baseTurn.idealPivot, [finalNote], 0.62)
    ) {
      finalPivot = baseTurn.distinctionPivot || baseTurn.idealPivot;
      usedGeminiPivots.push(finalPivot);
      fallbackPool.usedPivots.push(finalPivot);
    } else {
      finalPivot = generateUniqueTurnDistinctionPivot({
        ex: baseTurn,
        idx,
        slide,
        lecturer,
        targetFactIdx: baseTurn.targetFactIndex,
        turnRedFlag,
        bluffTrapAudit: baseline.bluffTrapAudit,
        vagueAdrEvent: (baseline.vagueAdrAudit?.events || []).find((ev) => ev.turnNumber === baseTurn.turnNumber) || null,
        turnCoachingNote: finalNote,
        pool: fallbackPool,
      });
      usedGeminiPivots.push(finalPivot);
    }

    return {
      ...baseTurn,
      critique: finalNote,
      coachingNote: finalNote,
      idealPivot: finalPivot,
      distinctionPivot: finalPivot,
    };
  });

  // 4. Deduplicate followUpQuestions (backfilling from unique baseline follow-ups to keep 3 distinct questions)
  const rawFollowUps = Array.isArray(aiReport.followUpQuestions)
    ? aiReport.followUpQuestions.map((q) => String(q || '').trim()).filter((q) => q.length >= 12)
    : [];
  const followUpQuestions = [];
  for (const q of [...rawFollowUps, ...(baseline.followUpQuestions || [])]) {
    if (!isTooSimilarToUsed(q, followUpQuestions, 0.55)) {
      followUpQuestions.push(q);
      if (followUpQuestions.length >= 3) break;
    }
  }

  // 5. Verdict & Panel Deliberation (strict solo-mode nulling & ZERO verbatim duplication between verdict/internal/external!)
  const verdict = String(aiReport.verdict || baseline.verdict).trim() || baseline.verdict;
  const aiDelib = aiReport.panelDeliberation && typeof aiReport.panelDeliberation === 'object'
    ? aiReport.panelDeliberation
    : {};

  const mergedInternal = baseline.panelDeliberation.internal
    ? (() => {
        const aiRem = String(aiDelib.internalRemark || '').trim();
        const remark =
          aiRem.length >= 20 && !isTooSimilarToUsed(aiRem, [verdict], 0.68)
            ? aiRem
            : baseline.panelDeliberation.internal.remark;
        return {
          ...baseline.panelDeliberation.internal,
          recommendedBand: band,
          remark,
        };
      })()
    : null;

  const mergedExternal = baseline.panelDeliberation.external
    ? (() => {
        const aiRem = String(aiDelib.externalRemark || '').trim();
        const blocked = [verdict, mergedInternal?.remark || ''].filter(Boolean);
        const remark =
          aiRem.length >= 20 && !isTooSimilarToUsed(aiRem, blocked, 0.68)
            ? aiRem
            : baseline.panelDeliberation.external.remark;
        return {
          ...baseline.panelDeliberation.external,
          recommendedBand: band,
          remark,
        };
      })()
    : null;

  const consensusNote = String(
    aiDelib.consensusNote || baseline.panelDeliberation.consensusNote
  ).trim();

  const borderlineOutcome = resolveBorderlineOutcome({
    overallScore,
    exchangesCount: baseline.meta.turnCount,
    trajectory: baseline.vivaArcTrajectory,
    unrecoveredFatalCount: capResult.unrecoveredFatalCount,
  });

  const borderlineStatus = computeBorderlineStatus({
    thetaEstimate: Math.min(baseline.meta.finalThetaEstimate ?? overallScore, overallScore),
    redFlagsTriggered: baseline.redFlagsAudit,
    deepStreak: Number(sessionState?.deepStreak) || 0,
  });

  return {
    ...baseline,
    overallScore,
    band,
    verdict,
    competencies: mergedCompetencies,
    factsNailed,
    factsMissed,
    trapsEncountered,
    annotatedTurns,
    followUpQuestions,
    factMasteryAudit,
    borderlineOutcome,
    panelDeliberation: {
      ...baseline.panelDeliberation,
      consensusBand: band,
      moderationNote: consensusNote,
      consensusNote,
      internalExaminer: mergedInternal,
      internal: mergedInternal,
      externalExaminer: mergedExternal,
      external: mergedExternal,
    },
    meta: {
      ...baseline.meta,
      borderlineStatus,
      borderlineOutcome,
      scoreCapApplied: capResult.scoreCapApplied,
      unrecoveredFatalFlagsCount: capResult.unrecoveredFatalCount,
    },
    engineMode: 'gemini',
  };
}

export async function generateDebriefReport({
  sessionState,
  lecturer,
  slide: rawSlide,
  externalExaminer = null,
  apiKey = '',
}) {
  const { effectiveSlide } = buildEffectiveSlideForSession(rawSlide, lecturer, {
    essayDefense: Boolean(sessionState?.essayDefense),
    essayId: sessionState?.essayId || sessionState?.essayQuestion?.id || null,
  });
  const slide = effectiveSlide || rawSlide;
  const baseline = buildDeterministicDebrief({
    sessionState,
    lecturer,
    slide: rawSlide,
    externalExaminer,
  });
  const effectiveKey = resolveApiKey(apiKey);

  // If zero turns taken or no Gemini key, return deterministic marking sheet immediately
  if (!effectiveKey || baseline.meta.turnCount === 0) {
    return baseline;
  }

  try {
    const hasInternal = Boolean(baseline.panelDeliberation?.internal);
    const hasExternal = Boolean(baseline.panelDeliberation?.external);
    const systemInstruction = [
      `You are chairing the formal Post-Viva Examiner's Marking Sheet ("Autopsy Report") for a University of Ibadan MBBS II oral examination on "${slide.title}" (${slide.sourceFile}).`,
      hasInternal && hasExternal
        ? `Internal Chair: ${lecturer.name} (${lecturer.title}). Visiting External Examiner: ${baseline.panelDeliberation.external.name} from ${baseline.panelDeliberation.external.institution}.`
        : hasExternal
          ? `Solo Visiting External Examiner: ${baseline.panelDeliberation.external.name} (${baseline.panelDeliberation.external.institution}).`
          : `Examiner: ${lecturer.name} (${lecturer.title}).`,
      'The oral viva is NOW OVER. Provide complete, authoritative, medically rigorous model answers, slide citations, distinction insights, turn-by-turn critiques, and genuinely distinct remarks from the participating examiner(s).',
      'STRICT ANTI-REPETITION LAW: Every single turn in annotatedTurns MUST have a 100% unique critique AND a 100% unique idealPivot grounded in that specific turn — NEVER repeat the same distinction pivot or coaching note across two turns! Never copy verdict verbatim into internalRemark or externalRemark, and never echo trap verbatim as distinctionInsight.',
      'Be honest, fair, academically rigorous (50% = Pass, 70%+ = Distinction Caliber), and strictly grounded in the lecture slide facts provided.',
      'Return valid JSON only — no markdown fences.',
    ].join('\n');

    const transcriptText = baseline.annotatedTurns
      .map(
        (t) =>
          `Turn ${t.turnNumber} [${t.phase} | ${t.speakerName} | ${t.moveLabel} | targetFact=${t.targetFactIndex ?? 'none'}] Examiner: ${t.examinerQuestion}\nCandidate: ${t.studentAnswer}\nEngine assessment: ${t.assessment}${t.redFlagId ? ` | RED FLAG: ${t.redFlagId}` : ''}`
      )
      .join('\n\n');

    const prompt = [
      `DIFFICULTY: ${baseline.meta.difficulty.toUpperCase()} | PANEL MODE: ${baseline.meta.panelMode.toUpperCase()}`,
      `SLIDE: ${slide.title} (Source: ${slide.sourceFile})`,
      `CORE FACTS:\n${(slide.coreFacts || []).map((f, i) => `${i}. ${f}`).join('\n')}`,
      `DISTINCTION TRAPS:\n${(slide.distinctionTraps || []).map((t, i) => `${i}. ${t}`).join('\n')}`,
      `KEY FORMULAS/CUTOFFS: ${(slide.keyFormulasOrCutoffs || []).join(' | ')}`,
      baseline.redFlagsAudit.length > 0
        ? `CLINICAL SAFETY RED FLAGS TRIGGERED: ${JSON.stringify(baseline.redFlagsAudit)}`
        : 'CLINICAL SAFETY RED FLAGS TRIGGERED: None',
      '',
      'FULL VIVA TRANSCRIPT:',
      transcriptText,
      '',
      `BASELINE RUBRIC SCORES (calibrate realistically within +/-12 points unless clearly merited; hard clinical safety caps are enforced automatically): overall=${baseline.overallScore}, competencies=${JSON.stringify(baseline.competencies)}`,
      '',
      'Return STRICT JSON matching this exact structure:',
      '{',
      '  "overallScore": <integer 0-100>,',
      '  "verdict": "<2-3 crisp authoritative board-summary sentences>",',
      '  "competencies": {',
      '    "recallAccuracy": <0-100>,',
      '    "mechanisticDepth": <0-100>,',
      '    "clinicalReasoning": <0-100>,',
      '    "poiseUnderPressure": <0-100>,',
      '    "synthesis": <0-100>,',
      '    "clinicalSafety": <0-100>,',
      '    "classificationDiscipline": <0-100>',
      '  },',
      '  "panelDeliberation": {',
      hasInternal
        ? '    "internalRemark": "<2 concise UI syllabus-focused sentences distinct from verdict>",'
        : '    "internalRemark": null,',
      hasExternal
        ? '    "externalRemark": "<2 concise first-principles & safety sentences distinct from verdict and internalRemark>",'
        : '    "externalRemark": null,',
      '    "consensusNote": "<1 crisp panel moderation line>"',
      '  },',
      '  "factsNailed": [{ "fact": "...", "slideCitation": "...", "evidence": "..." }],',
      '  "factsMissed": [{ "fact": "...", "slideCitation": "...", "modelAnswer": "<complete high-yield distinction model answer distinct from fact heading>" }],',
      '  "trapsEncountered": [{ "trap": "...", "status": "defended"|"exposed"|"untested", "distinctionInsight": "<unique oral defence angle without repeating trap verbatim>" }],',
      '  "annotatedTurns": [{ "turnNumber": 1, "critique": "<unique turn-specific coaching note>", "idealPivot": "<unique turn-specific distinction pivot>" }],',
      '  "followUpQuestions": ["<3 sharp unique independent MB II self-study questions>"]',
      '}',
    ].join('\n');

    const aiReport = await generateStructuredSocraticJSON({
      apiKey: effectiveKey,
      systemInstruction,
      prompt,
      temperature: 0.35,
      maxOutputTokens: 2500,
      thinkingBudget: 256,
      timeoutMs: 18000,
    });

    return reconcileGeminiDebriefReport({
      aiReport,
      baseline,
      sessionState,
      lecturer,
      slide,
    });
  } catch {
    return baseline;
  }
}
