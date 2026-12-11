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
  computeFactCoveragePct,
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

function extractExchangePairs(turns, defaultLecturerName) {
  const list = Array.isArray(turns) ? turns : [];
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
      exchanges.push({
        turnNumber: exchanges.length + 1,
        examinerQuestion: lastExaminerTurn?.text || 'Opening Viva Prompt',
        move: lastExaminerTurn?.move || 'opening',
        moveLabel: lastExaminerTurn?.moveLabel || MOVE_META[lastExaminerTurn?.move]?.label || 'Oral Prompt',
        studentAnswer: t.text || '',
        responseTimeSec: t.responseTimeSec ?? null,
        assessment: nextExaminer?.assessment || 'partial',
        examinerFollowUp: nextExaminer?.text || '',
        activeSpeaker,
        speakerName,
        phase,
        thetaAfter: nextExaminer?.thetaAfter ?? null,
        redFlagId: t.redFlagId || nextExaminer?.redFlagId || null,
        targetFactIndex:
          Number.isInteger(lastExaminerTurn?.targetFactIndex)
            ? lastExaminerTurn.targetFactIndex
            : null,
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
  const flags = Array.isArray(redFlagsAudit) ? redFlagsAudit : [];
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
  const rawList = Array.isArray(sessionState?.redFlagsTriggered) ? sessionState.redFlagsTriggered : [];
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
  if (Array.isArray(sessionState?.vivaArcTrajectory) && sessionState.vivaArcTrajectory.length > 0) {
    return sessionState.vivaArcTrajectory.map((pt, idx) => {
      const turnNumber = Number(pt.turnNumber ?? pt.turn ?? idx + 1) || idx + 1;
      const phase = pt.phase || 'phase2_drill';
      const activeSpeaker = pt.activeSpeaker || pt.speaker || 'internal';
      const thetaAfter = clampScore(pt.thetaAfter ?? pt.theta ?? getInitialTheta(difficulty), 50);
      const redFlagId = pt.redFlagId || null;
      return {
        turnNumber,
        turn: turnNumber,
        phase,
        phaseLabel: pt.phaseLabel || PHASE_META[phase]?.label || 'Oral Examination',
        activeSpeaker,
        speaker: activeSpeaker,
        speakerName: pt.speakerName || 'Examiner',
        move: pt.move || 'probing',
        assessment: pt.assessment || 'partial',
        thetaBefore: clampScore(pt.thetaBefore ?? thetaAfter, 50),
        thetaAfter,
        theta: thetaAfter,
        stressIndex: clampScore(pt.stressIndex ?? sessionState?.stressIndex ?? 40, 40),
        redFlagId,
        redFlag: Boolean(redFlagId || pt.redFlag),
      };
    });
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
      return `Candidate withdrew from ${slide.title} before addressing the desk exhibit. Return to ${slide.sourceFile} and re-sit the station.`;
    }
    if (unrecoveredFatal.length > 0) {
      return `Covered ${factsNailedCount} of ${totalFacts} UCH lecture anchors on ${slide.title}, yet left a fatal bedside error (${unrecoveredFatal[0].label}) uncorrected. Cannot recommend a clear pass until this safety gap is closed.`;
    }
    if (overallScore >= 70) {
      return `Defended ${factsNailedCount} of ${totalFacts} core lecture anchors from ${slide.sourceFile} with clear mechanistic authority and systematic exhibit reading. Strongly endorsed for Distinction Caliber.`;
    }
    if (overallScore >= 60) {
      return `Demonstrated reliable grasp of ${slide.title} (${factsNailedCount}/${totalFacts} core anchors defended; oral discipline ${classificationDiscipline}%). Tightening exact cutoffs and counter-premise poise will push this cleanly into Distinction.`;
    }
    if (overallScore >= 50) {
      return borderlineOutcome === 'rescued_pass'
        ? `Recovered well after early hesitation on ${slide.title}, demonstrating safe foundational recall (${factsNailedCount}/${totalFacts} core anchors) sufficient to cross the 50% MB II pass threshold.`
        : `Satisfactory pass-level defence of ${slide.title} (${factsNailedCount}/${totalFacts} core anchors). Deeper pathophysiological linkage is needed for Credit or Distinction.`;
    }
    return `Insufficient defence of core mechanisms on ${slide.title} (${factsNailedCount}/${totalFacts} anchors defended). Re-read ${slide.sourceFile} methodically and re-attempt the oral table.`;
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
        return `No oral defence recorded before withdrawal; external panel requires active clinical reasoning under questioning.`;
      }
      if (unrecoveredFatal.length > 0) {
        return `In my centre at ${externalExaminer.institution}, an unrecovered patient-killer error (${unrecoveredFatal[0].label}) automatically caps this table below a clear Pass. Drill clinical safety rules before sitting final MB II.`;
      }
      if (recoveredFatal.length > 0) {
        return `Credit for self-correcting under fire on ${recoveredFatal[0].label}, which salvaged clinical safety (${clinicalSafety}%). However, a fatal safety slip precludes Distinction at this table.`;
      }
      if (overallScore >= 70) {
        return `Impressive composure across first-principles and cross-disciplinary probing without hiding behind local class mnemonics. Safe clinical judgement (${clinicalSafety}%) and crisp structure — I concur fully on Distinction Caliber.`;
      }
      if (overallScore >= 60) {
        return `Sound clinical reasoning and safe prescribing instincts (${clinicalSafety}%). Pressing deeper into cross-departmental linkages and numeric thresholds will elevate this solid Credit to Distinction.`;
      }
      if (overallScore >= 50) {
        return borderlineOutcome === 'rescued_pass'
          ? `Held a safe clinical floor (${clinicalSafety}%) under Borderline Rescue questioning. Candidate will not endanger patients on the ward; I concur on a Pass.`
          : `Maintained safe clinical fundamentals (${clinicalSafety}%), though cross-disciplinary integration and structured classification need sharper discipline.`;
      }
      return `Core first-principles defence broke down under external cross-examination. Prioritize structured classification and bedside safety before returning to the table.`;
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

function buildDeterministicDebrief({ sessionState, lecturer, slide, externalExaminer = null }) {
  const difficulty = normalizeDifficulty(sessionState?.difficulty);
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
  const exchanges = extractExchangePairs(turns, lecturer.name);
  const coreFacts = slide.coreFacts || [];
  const traps = slide.distinctionTraps || [];
  const formulas = slide.keyFormulasOrCutoffs || [];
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

  const coveredSet = new Set(coveredIndices);
  const partialSet = new Set(partialIndices);
  for (const idx of coveredSet) partialSet.delete(idx);

  // Per-turn trap & formula attribution (NEVER blob-concatenated!)
  const trapDefendedSet = new Set(
    Array.isArray(sessionState?.testedTrapIndices) ? sessionState.testedTrapIndices : []
  );
  const formulaMatchedSet = new Set(
    Array.isArray(sessionState?.formulasMentioned) ? sessionState.formulasMentioned : []
  );
  for (const tm of perTurnMatches) {
    if (tm.assessment === 'wrong_direction') continue;
    for (const ti of tm.match.matchedTraps) trapDefendedSet.add(ti);
    for (const f of tm.match.matchedFormulas) formulaMatchedSet.add(f);
  }

  // Map each defended/partial/missed fact with exact single-turn evidence
  const factsNailed = [];
  const factsMissed = [];
  const defendedAudit = [];
  const partialAudit = [];
  const missedAudit = [];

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
      const modelAnswer = `You touched the edge of this concept without stating the complete mechanism or threshold. Exam-ready formulation from ${slide.sourceFile}: ${fact}`;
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
      const modelAnswer = `Exam-ready formulation from ${slide.sourceFile}: ${fact}`;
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

  // Distinction traps audit
  const trapsEncountered = traps.map((trap, idx) => {
    const defended = trapDefendedSet.has(idx);
    const wasTested =
      defended ||
      difficulty === 'impossible' ||
      (difficulty === 'hard' && idx < Math.max(2, exchanges.length));
    return {
      trap,
      status: defended ? 'defended' : wasTested ? 'exposed' : 'untested',
      distinctionInsight: defended
        ? `Defended under oral scrutiny. High-scoring MB II candidates explicitly articulate this nuance: ${trap}`
        : `Distinction-level differentiator from ${slide.sourceFile}: ${trap}`,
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
      followUpQuestions: buildFallbackFollowUps(slide),
      keyFormulasToMemorize: formulas,
      panelDeliberation,
      redFlagsAudit: [],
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
  const hardMoveTurns = exchanges.filter((ex) =>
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

  // Overall Composite (§4.2) -> then enforce Nigerian Clinical Safety Score Caps (§5.3)!
  const rawOverall = clampScore(
    0.22 * recallAccuracy +
      0.22 * mechanisticDepth +
      0.2 * clinicalReasoning +
      0.14 * clinicalSafety +
      0.1 * classificationDiscipline +
      0.12 * synthesis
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

  const annotatedTurns = exchanges.map((ex, idx) => ({
    turnNumber: ex.turnNumber,
    examinerQuestion: ex.examinerQuestion,
    move: ex.move,
    moveLabel: ex.moveLabel,
    studentAnswer: ex.studentAnswer,
    assessment: ex.assessment,
    critique: buildTurnCritique(ex),
    idealPivot: buildTurnIdealPivot(ex, slide, idx),
    activeSpeaker: ex.activeSpeaker,
    speakerName: ex.speakerName,
    phase: ex.phase,
    thetaAfter: vivaArcTrajectory[idx]?.thetaAfter ?? finalThetaEstimate,
    redFlagId: ex.redFlagId || null,
  }));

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
    followUpQuestions: buildFallbackFollowUps(slide),
    keyFormulasToMemorize: formulas,
    panelDeliberation,
    redFlagsAudit,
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
    return `${band} (${overallScore}%) on ${slide.title} under ${modeLabel} scrutiny. ${scoreCapApplied} Study the Clinical Safety Audit and missed core facts below before re-entering the chamber.`;
  }

  if (band === 'Distinction Caliber') {
    return `Commendable defence on ${slide.title} (${overallScore}%) under ${modeLabel} scrutiny. You defended ${factsNailedCount} of ${totalFacts} core lecture anchors with mechanistic authority across ${deepCount} high-depth exchanges — this is genuine UI MB II distinction standard.`;
  }
  if (band === 'Credit · Upper Pass') {
    return `Solid clinical grasp of ${slide.title} (${overallScore}%), defending ${factsNailedCount} of ${totalFacts} slide anchors. You reasoned past superficial buzzwords well, though tightening exact numeric thresholds and surviving counter-premises will carry you cleanly past 70%.`;
  }
  if (band === 'Pass') {
    return `Satisfactory pass-level showing on ${slide.title} (${overallScore}%). You demonstrated foundational recall (${factsNailedCount}/${totalFacts} core facts) with safe clinical reasoning, though deeper pathophysiological linkage is needed for Credit or Distinction.`;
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
  return `Unsatisfactory defence of ${slide.title} (${overallScore}%) at ${lecturer.hallRoom}.${extraNote} Re-read ${slide.sourceFile}, memorize the key cutoffs below, and return to defend the mechanism from first principles.`;
}

function buildTurnCritique(ex) {
  if (ex.redFlagId) {
    return 'Triggered a clinical patient-safety red flag. At a Nigerian MB II oral table, unsafe prescribing or diagnostic blunders immediately invite External Examiner intervention and cap your score.';
  }
  switch (ex.assessment) {
    case 'correct_deep':
      return 'Strong, mechanistically grounded response that connected clinical data to underlying pathophysiology rather than reciting isolated buzzwords.';
    case 'correct_surface':
      return 'Correct headline term identified, but lacked the explicit causal mechanism, classification structure, or numeric threshold examiners look for.';
    case 'partial':
      return 'Captured part of the reasoning chain while omitting the decisive mechanistic bridge or clinical differentiator.';
    case 'wrong_direction':
      return 'Reasoning moved against the physiological/diagnostic direction of the exhibit; pausing to read the exhibit systematically would have caught the contradiction.';
    case 'dont_know':
      return 'Stalled when pressed. In an MB II viva, talk through first principles aloud instead of stopping cold.';
    case 'begs_for_answer':
      return 'Asked the examiner to reveal the answer. Oral examiners never rescue a candidate mid-station — always reason forward from the exhibit.';
    default:
      return 'Partial defence recorded; tighten precision and cite the underlying pathway explicitly.';
  }
}

function buildTurnIdealPivot(ex, slide, idx) {
  const facts = slide.coreFacts || [];
  const traps = slide.distinctionTraps || [];
  const targetIdx =
    Number.isInteger(ex.targetFactIndex) && ex.targetFactIndex >= 0 && ex.targetFactIndex < facts.length
      ? ex.targetFactIndex
      : idx % Math.max(1, facts.length);
  const anchor = facts[targetIdx] || slide.summary;
  if (ex.move === 'counter' && traps.length > 0) {
    const trap = traps[idx % traps.length];
    return `High-yield distinction defence: ${trap}`;
  }
  return anchor
    ? `Anchor your oral reply explicitly on: ${anchor}`
    : 'Tie the exhibit finding directly to the primary mechanism and therapeutic implication.';
}

function buildFallbackFollowUps(slide) {
  const qs = [];
  const ladder = slide.socraticLadder || {};
  if (slide.crossDisciplinaryPivot) qs.push(slide.crossDisciplinaryPivot);
  if (ladder.connecting?.[0]) qs.push(ladder.connecting[0]);
  if (ladder.hypothetical?.[0]) qs.push(ladder.hypothetical[0]);
  if (ladder.counter?.[0]) qs.push(ladder.counter[0]);
  if (qs.length < 3) {
    qs.push(
      `How would you distinguish the primary mechanism in ${slide.title} from its closest MB II differential on a timed practical station?`
    );
  }
  if (qs.length < 3) {
    qs.push(
      `Which single laboratory cutoff or morphological hallmark from ${slide.sourceFile} immediately changes first-line management?`
    );
  }
  return qs.slice(0, 3);
}

export async function generateDebriefReport({
  sessionState,
  lecturer,
  slide,
  externalExaminer = null,
  apiKey = '',
}) {
  const baseline = buildDeterministicDebrief({
    sessionState,
    lecturer,
    slide,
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
      'The oral viva is NOW OVER. Provide complete, authoritative, medically rigorous model answers, slide citations, distinction insights, turn-by-turn critiques, and distinct remarks from the participating examiner(s).',
      'Be honest, fair, academically rigorous (50% = Pass, 70%+ = Distinction Caliber), and strictly grounded in the lecture slide facts provided.',
      'Return valid JSON only — no markdown fences.',
    ].join('\n');

    const transcriptText = baseline.annotatedTurns
      .map(
        (t) =>
          `Turn ${t.turnNumber} [${t.phase} | ${t.speakerName} | ${t.moveLabel}] Examiner: ${t.examinerQuestion}\nCandidate: ${t.studentAnswer}\nEngine assessment: ${t.assessment}${t.redFlagId ? ` | RED FLAG: ${t.redFlagId}` : ''}`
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
      '  "verdict": "<2-4 crisp authoritative sentences in examiner voice>",',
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
        ? '    "internalRemark": "<2 concise sentences from Internal UI Chair>",'
        : '    "internalRemark": null,',
      hasExternal
        ? '    "externalRemark": "<2 concise sentences from Visiting External Examiner>",'
        : '    "externalRemark": null,',
      '    "consensusNote": "<1 crisp panel moderation line>"',
      '  },',
      '  "factsNailed": [{ "fact": "...", "slideCitation": "...", "evidence": "..." }],',
      '  "factsMissed": [{ "fact": "...", "slideCitation": "...", "modelAnswer": "<complete high-yield distinction model answer>" }],',
      '  "trapsEncountered": [{ "trap": "...", "status": "defended"|"exposed"|"untested", "distinctionInsight": "..." }],',
      '  "annotatedTurns": [{ "turnNumber": 1, "critique": "...", "idealPivot": "..." }],',
      '  "followUpQuestions": ["<3 sharp independent MB II self-study questions>"]',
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

    const factsNailed =
      Array.isArray(aiReport.factsNailed) && aiReport.factsNailed.length > 0
        ? aiReport.factsNailed
            .filter((f) => f && f.fact)
            .map((f) => ({
              fact: String(f.fact).trim(),
              slideCitation: String(f.slideCitation || slideCitationDefault).trim(),
              evidence: String(f.evidence || 'Demonstrated in oral viva.').trim(),
            }))
        : baseline.factsNailed;

    const factsMissed =
      Array.isArray(aiReport.factsMissed) && aiReport.factsMissed.length > 0
        ? aiReport.factsMissed
            .filter((f) => f && f.fact)
            .map((f) => ({
              fact: String(f.fact).trim(),
              slideCitation: String(f.slideCitation || slideCitationDefault).trim(),
              modelAnswer: String(f.modelAnswer || f.fact).trim(),
            }))
        : baseline.factsMissed;

    const trapsEncountered =
      Array.isArray(aiReport.trapsEncountered) && aiReport.trapsEncountered.length > 0
        ? aiReport.trapsEncountered
            .filter((t) => t && t.trap)
            .map((t) => ({
              trap: String(t.trap).trim(),
              status: ['defended', 'exposed', 'untested'].includes(t.status) ? t.status : 'exposed',
              distinctionInsight: String(t.distinctionInsight || t.trap).trim(),
            }))
        : baseline.trapsEncountered;

    const aiTurnMap = new Map(
      (Array.isArray(aiReport.annotatedTurns) ? aiReport.annotatedTurns : [])
        .filter((t) => t && Number.isFinite(Number(t.turnNumber)))
        .map((t) => [Number(t.turnNumber), t])
    );

    const annotatedTurns = baseline.annotatedTurns.map((baseTurn) => {
      const override = aiTurnMap.get(baseTurn.turnNumber);
      if (!override) return baseTurn;
      return {
        ...baseTurn,
        critique: String(override.critique || baseTurn.critique).trim(),
        idealPivot: String(override.idealPivot || baseTurn.idealPivot).trim(),
      };
    });

    const followUpQuestions =
      Array.isArray(aiReport.followUpQuestions) && aiReport.followUpQuestions.length >= 2
        ? aiReport.followUpQuestions.map((q) => String(q).trim()).filter(Boolean).slice(0, 4)
        : baseline.followUpQuestions;

    const aiDelib = aiReport.panelDeliberation || {};
    const mergedInternal = baseline.panelDeliberation.internal
      ? {
          ...baseline.panelDeliberation.internal,
          recommendedBand: band,
          remark: String(aiDelib.internalRemark || baseline.panelDeliberation.internal.remark).trim(),
        }
      : null;
    const mergedExternal = baseline.panelDeliberation.external
      ? {
          ...baseline.panelDeliberation.external,
          recommendedBand: band,
          remark: String(aiDelib.externalRemark || baseline.panelDeliberation.external.remark).trim(),
        }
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

    return {
      ...baseline,
      overallScore,
      band,
      verdict: String(aiReport.verdict || baseline.verdict).trim(),
      competencies: mergedCompetencies,
      factsNailed,
      factsMissed,
      trapsEncountered,
      annotatedTurns,
      followUpQuestions,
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
        borderlineOutcome,
        scoreCapApplied: capResult.scoreCapApplied,
      },
      engineMode: 'gemini',
    };
  } catch {
    return baseline;
  }
}
