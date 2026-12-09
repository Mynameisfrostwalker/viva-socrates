import { generateStructuredSocraticJSON, resolveApiKey } from './geminiClient.js';
import {
  computeFactCoveragePct,
  matchAnswerAgainstSlide,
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

function extractExchangePairs(turns) {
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
      exchanges.push({
        turnNumber: exchanges.length + 1,
        examinerQuestion: lastExaminerTurn?.text || 'Opening Viva Prompt',
        move: lastExaminerTurn?.move || 'opening',
        moveLabel: lastExaminerTurn?.moveLabel || MOVE_META[lastExaminerTurn?.move]?.label || 'Oral Prompt',
        studentAnswer: t.text || '',
        responseTimeSec: t.responseTimeSec ?? null,
        assessment: nextExaminer?.assessment || 'partial',
        examinerFollowUp: nextExaminer?.text || '',
      });
    }
  }

  return exchanges;
}

function buildDeterministicDebrief({ sessionState, lecturer, slide }) {
  const difficulty = normalizeDifficulty(sessionState?.difficulty);
  const turns = Array.isArray(sessionState?.turns) ? sessionState.turns : [];
  const exchanges = extractExchangePairs(turns);
  const coreFacts = slide.coreFacts || [];
  const traps = slide.distinctionTraps || [];
  const formulas = slide.keyFormulasOrCutoffs || [];
  const slideCitation = `${slide.sourceFile} · ${slide.title}`;

  const combinedStudentText = exchanges.map((e) => e.studentAnswer).join(' ');
  const combinedMatch = matchAnswerAgainstSlide(combinedStudentText, slide);

  const coveredSet = new Set([
    ...(Array.isArray(sessionState?.coveredFactIndices) ? sessionState.coveredFactIndices : []),
    ...combinedMatch.strongFacts,
  ]);
  const partialSet = new Set([
    ...(Array.isArray(sessionState?.partialFactIndices) ? sessionState.partialFactIndices : []),
    ...combinedMatch.partialFacts,
  ]);
  for (const idx of coveredSet) partialSet.delete(idx);

  // Map each covered fact to the best matching student quote as evidence
  const factsNailed = [];
  const factsMissed = [];

  coreFacts.forEach((fact, idx) => {
    if (coveredSet.has(idx)) {
      let bestEvidence = 'Demonstrated during live oral defence.';
      for (const ex of exchanges) {
        const m = matchAnswerAgainstSlide(ex.studentAnswer, { coreFacts: [fact] });
        if (m.strongFacts.length > 0 || m.partialFacts.length > 0) {
          const snippet = ex.studentAnswer.trim();
          bestEvidence =
            snippet.length > 130 ? `Turn ${ex.turnNumber}: "${snippet.slice(0, 127)}..."` : `Turn ${ex.turnNumber}: "${snippet}"`;
          break;
        }
      }
      factsNailed.push({
        fact,
        slideCitation,
        evidence: bestEvidence,
      });
    } else {
      const partialNote = partialSet.has(idx)
        ? 'You touched the edge of this concept without stating the complete mechanism or threshold. '
        : '';
      factsMissed.push({
        fact,
        slideCitation,
        modelAnswer: `${partialNote}Exam-ready formulation from ${slide.sourceFile}: ${fact}`,
      });
    }
  });

  // Evaluate distinction traps
  const trapDefendedSet = new Set([
    ...(Array.isArray(sessionState?.testedTrapIndices) ? sessionState.testedTrapIndices : []),
    ...combinedMatch.matchedTraps,
  ]);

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

  // Handle zero-turn withdrawal cleanly
  if (exchanges.length === 0) {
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
      },
      factsNailed: [],
      factsMissed,
      trapsEncountered,
      annotatedTurns: [],
      followUpQuestions: buildFallbackFollowUps(slide),
      keyFormulasToMemorize: formulas,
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
      },
      engineMode: 'offline',
    };
  }

  // Deterministic 5-axis competency rubric
  const assessmentWeights = {
    correct_deep: 90,
    correct_surface: 64,
    partial: 50,
    wrong_direction: 24,
    dont_know: 16,
    begs_for_answer: 12,
  };

  const turnScores = exchanges.map((ex) => assessmentWeights[ex.assessment] ?? 48);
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
      ? Math.min(12, Math.round((combinedMatch.matchedFormulas.length / formulas.length) * 12))
      : 0;

  const diffStrictnessPenalty = difficulty === 'impossible' ? 5 : difficulty === 'hard' ? 2 : 0;

  const recallAccuracy = clampScore(
    factRatio * 74 + partialRatio * 18 + avgTurnQuality * 0.22 + formulaBonus - diffStrictnessPenalty
  );

  const mechanismTurns = exchanges.filter((ex) => matchAnswerAgainstSlide(ex.studentAnswer, slide).hasMechanism).length;
  const mechRatio = mechanismTurns / exchanges.length;
  const mechanisticDepth = clampScore(
    avgTurnQuality * 0.58 + (deepCount / exchanges.length) * 28 + mechRatio * 20 - wrongCount * 4 - diffStrictnessPenalty
  );

  const hardMoveTurns = exchanges.filter((ex) =>
    ['probing', 'counter', 'connecting', 'hypothetical'].includes(ex.move)
  );
  const hardMoveAvg =
    hardMoveTurns.length > 0
      ? hardMoveTurns.reduce((sum, ex) => sum + (assessmentWeights[ex.assessment] ?? 48), 0) /
        hardMoveTurns.length
      : avgTurnQuality;
  const trapsDefendedCount = trapsEncountered.filter((t) => t.status === 'defended').length;
  const clinicalReasoning = clampScore(
    hardMoveAvg * 0.72 + Math.min(18, trapsDefendedCount * 9) + factRatio * 15 - diffStrictnessPenalty
  );

  let poiseRaw = 78;
  poiseRaw -= beggedCount * 18;
  poiseRaw -= dontKnowCount * 11;
  poiseRaw -= wrongCount * 6;
  if (avgResponseTimeSec && avgResponseTimeSec > 20) {
    poiseRaw -= Math.min(14, Math.round((avgResponseTimeSec - 20) * 0.8));
  }
  if (deepCount >= 2 && difficulty === 'impossible') poiseRaw += 10;
  else if (deepCount >= 2) poiseRaw += 6;
  const poiseUnderPressure = clampScore(poiseRaw);

  const completenessFactor = Math.min(1, exchanges.length / Math.max(3, (sessionState?.maxTurns || 6) * 0.6));
  const synthesis = clampScore(
    (recallAccuracy * 0.35 + mechanisticDepth * 0.35 + clinicalReasoning * 0.3) * (0.72 + 0.28 * completenessFactor)
  );

  const overallScore = clampScore(
    recallAccuracy * 0.26 +
      mechanisticDepth * 0.24 +
      clinicalReasoning * 0.22 +
      poiseUnderPressure * 0.14 +
      synthesis * 0.14
  );

  const band = scoreToMbBand(overallScore);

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
    },
    factsNailed,
    factsMissed,
    trapsEncountered,
    annotatedTurns,
    followUpQuestions: buildFallbackFollowUps(slide),
    keyFormulasToMemorize: formulas,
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
}) {
  const modeLabel =
    difficulty === 'impossible' ? 'Impossible-tier distinction panel' : difficulty === 'hard' ? 'Hard panel viva' : 'Pass-table viva';

  if (band === 'Distinction Caliber') {
    return `Commendable defence on ${slide.title} (${overallScore}%) under ${modeLabel} scrutiny. You defended ${factsNailedCount} of ${totalFacts} core lecture anchors with mechanistic authority across ${deepCount} high-depth exchanges — this is genuine UI MB II distinction standard.`;
  }
  if (band === 'Credit · Upper Pass') {
    return `Solid clinical grasp of ${slide.title} (${overallScore}%), defending ${factsNailedCount} of ${totalFacts} slide anchors. You reasoned past superficial buzzwords well, though tightening exact numeric thresholds and surviving counter-premises will carry you cleanly past 70%.`;
  }
  if (band === 'Pass') {
    return `Satisfactory pass-level showing on ${slide.title} (${overallScore}%). You demonstrated foundational recall (${factsNailedCount}/${totalFacts} core facts), but deeper pathophysiological linkage is needed before sitting the MB II distinction table.`;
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
  switch (ex.assessment) {
    case 'correct_deep':
      return 'Strong, mechanistically grounded response that connected clinical data to underlying pathophysiology rather than reciting isolated buzzwords.';
    case 'correct_surface':
      return 'Correct headline term identified, but lacked the explicit causal mechanism, receptor/enzyme detail, or numeric threshold examiners look for.';
    case 'partial':
      return 'Captured part of the reasoning chain while omitting the decisive mechanistic bridge or clinical differentiator.';
    case 'wrong_direction':
      return 'Reasoning moved against the physiological/diagnostic direction of the exhibit; pausing to anchor on the abnormal data point would have caught the contradiction.';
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
  const anchor = facts[idx % Math.max(1, facts.length)] || slide.summary;
  if (ex.move === 'counter' && traps.length > 0) {
    const trap = traps[idx % traps.length];
    return `High-yield distinction defence: ${trap}`;
  }
  return anchor
    ? `Anchor your oral reply explicitly on: ${anchor}`
    : `Tie the exhibit finding directly to the primary mechanism and therapeutic implication.`;
}

function buildFallbackFollowUps(slide) {
  const qs = [];
  const ladder = slide.socraticLadder || {};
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

export async function generateDebriefReport({ sessionState, lecturer, slide, apiKey = '' }) {
  const baseline = buildDeterministicDebrief({ sessionState, lecturer, slide });
  const effectiveKey = resolveApiKey(apiKey);

  // If zero turns taken or no Gemini key, return deterministic marking sheet immediately
  if (!effectiveKey || baseline.meta.turnCount === 0) {
    return baseline;
  }

  try {
    const systemInstruction = [
      `You are ${lecturer.name} (${lecturer.title}), writing the formal Post-Viva Examiner's Marking Sheet ("Autopsy Report") for a University of Ibadan MBBS II oral examination on "${slide.title}" (${slide.sourceFile}).`,
      'The oral viva is NOW OVER. You MUST now provide complete, authoritative, medically rigorous model answers, slide citations, distinction insights, and crisp turn-by-turn critiques.',
      'Be honest, fair, academically rigorous (50% = Pass, 70%+ = Distinction Caliber), and strictly grounded in the lecture slide facts provided.',
      'Return valid JSON only — no markdown fences.',
    ].join('\n');

    const transcriptText = baseline.annotatedTurns
      .map(
        (t) =>
          `Turn ${t.turnNumber} [${t.moveLabel}] Examiner: ${t.examinerQuestion}\nCandidate: ${t.studentAnswer}\nEngine assessment: ${t.assessment}`
      )
      .join('\n\n');

    const prompt = [
      `DIFFICULTY: ${baseline.meta.difficulty.toUpperCase()}`,
      `SLIDE: ${slide.title} (Source: ${slide.sourceFile})`,
      `CORE FACTS:\n${(slide.coreFacts || []).map((f, i) => `${i}. ${f}`).join('\n')}`,
      `DISTINCTION TRAPS:\n${(slide.distinctionTraps || []).map((t, i) => `${i}. ${t}`).join('\n')}`,
      `KEY FORMULAS/CUTOFFS: ${(slide.keyFormulasOrCutoffs || []).join(' | ')}`,
      '',
      'FULL VIVA TRANSCRIPT:',
      transcriptText,
      '',
      `BASELINE RUBRIC SCORES (calibrate realistically within ±12 points of these unless clearly merited): overall=${baseline.overallScore}, competencies=${JSON.stringify(baseline.competencies)}`,
      '',
      'Return STRICT JSON matching this exact structure:',
      '{',
      '  "overallScore": <integer 0-100>,',
      '  "verdict": "<2-4 crisp authoritative sentences in the examiner\'s voice (do NOT append a signature line)>",',
      '  "competencies": {',
      '    "recallAccuracy": <0-100>,',
      '    "mechanisticDepth": <0-100>,',
      '    "clinicalReasoning": <0-100>,',
      '    "poiseUnderPressure": <0-100>,',
      '    "synthesis": <0-100>',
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
      maxOutputTokens: 2400,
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
    };

    const computedComposite = Math.round(
      mergedCompetencies.recallAccuracy * 0.26 +
        mergedCompetencies.mechanisticDepth * 0.24 +
        mergedCompetencies.clinicalReasoning * 0.22 +
        mergedCompetencies.poiseUnderPressure * 0.14 +
        mergedCompetencies.synthesis * 0.14
    );

    const overallScore = clampScore(
      Number.isFinite(Number(aiReport.overallScore)) ? aiReport.overallScore : computedComposite,
      baseline.overallScore
    );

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

    return {
      ...baseline,
      overallScore,
      band: scoreToMbBand(overallScore),
      verdict: String(aiReport.verdict || baseline.verdict).trim(),
      competencies: mergedCompetencies,
      factsNailed,
      factsMissed,
      trapsEncountered,
      annotatedTurns,
      followUpQuestions,
      engineMode: 'gemini',
    };
  } catch {
    return baseline;
  }
}
