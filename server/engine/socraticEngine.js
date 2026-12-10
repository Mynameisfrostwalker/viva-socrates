import crypto from 'crypto';
import {
  getExternalExaminerById,
  pickExternalExaminerForDepartment,
  resolveContrastingVoiceProfile,
} from './catalogLoader.js';
import {
  accumulateFactEvidence,
  buildSlideConceptIndex,
  extractMedicalTokens,
  extractStructuredConcepts,
  matchAnswerAgainstSlide,
  normalizeMedicalText,
} from './conceptMatcher.js';
import { generateStructuredSocraticJSON, resolveApiKey } from './geminiClient.js';
import {
  BASE_ASSESSMENT_SCORE,
  computeAdaptivePolicy,
  computeBorderlineStatus,
  computeNextPhase,
  computeSpeakerTransition,
  computeThetaUpdate,
  evaluateEarlyMasteryClosure,
  getInitialCompetenciesLive,
  getInitialPanelDemeanor,
  getInitialTheta,
  PHASE_META,
  resolvePanelMode,
  updateCompetenciesLive,
} from './panelStateMachine.js';
import {
  assembleRedFlagRulePool,
  detectRedFlag,
  evaluateRedFlagRecovery,
} from './redFlagDetector.js';

// Re-export concept matcher helpers for 100% v1 import compatibility
export { normalizeMedicalText, extractMedicalTokens, matchAnswerAgainstSlide };

export const DIFFICULTY_CONFIG = {
  normal: {
    id: 'normal',
    label: 'Normal',
    subtitle: 'Pass Table · Guided Socratic',
    maxTurns: 6,
    baseStress: 24,
    stressDelta: {
      correct_deep: -8,
      correct_surface: 2,
      partial: 5,
      wrong_direction: 9,
      dont_know: 7,
      begs_for_answer: 10,
      repeat: 1,
    },
    ladderSequence: ['clarifying', 'probing', 'connecting', 'hypothetical', 'summarize'],
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    subtitle: 'Panel Viva · High Pressure',
    maxTurns: 8,
    baseStress: 44,
    stressDelta: {
      correct_deep: -6,
      correct_surface: 6,
      partial: 10,
      wrong_direction: 14,
      dont_know: 12,
      begs_for_answer: 16,
      repeat: 2,
    },
    ladderSequence: ['probing', 'clarifying', 'counter', 'connecting', 'hypothetical', 'summarize'],
  },
  impossible: {
    id: 'impossible',
    label: 'Impossible',
    subtitle: 'Impossible · No Mercy',
    maxTurns: 9,
    baseStress: 68,
    stressDelta: {
      correct_deep: -3,
      correct_surface: 9,
      partial: 13,
      wrong_direction: 18,
      dont_know: 16,
      begs_for_answer: 22,
      repeat: 4,
    },
    ladderSequence: ['probing', 'counter', 'connecting', 'counter', 'hypothetical', 'counter', 'summarize'],
  },
};

export const MOVE_META = {
  opening: { label: 'Opening Vignette', ladderLevel: 0 },
  clarifying: { label: 'Clarifying', ladderLevel: 1 },
  probing: { label: 'Probing', ladderLevel: 2 },
  connecting: { label: 'Connecting', ladderLevel: 3 },
  rapid_fire: { label: 'Rapid-Fire Breadth', ladderLevel: 3 },
  counter: { label: 'Counter-Challenge', ladderLevel: 4 },
  hypothetical: { label: 'Hypothetical', ladderLevel: 5 },
  summarize: { label: 'Synthesis & Closure', ladderLevel: 6 },
  simplify: { label: 'Guided Breakdown', ladderLevel: 1 },
  redirect: { label: 'Socratic Redirect', ladderLevel: 2 },
  repeat: { label: 'Repeated Prompt', ladderLevel: 0 },
};

const VALID_EXPRESSIONS = new Set(['composed', 'probing', 'skeptical', 'stern', 'impressed']);

// Hardened Zero-Giveaway Socratic Patterns (§4.5)
export const GIVEAWAY_PATTERNS = [
  /\bthe\s+(?:correct|right|actual|exact)\s+(?:answer|diagnosis|drug|mechanism|enzyme|gene|translocation|formula|value|organism|cause|treatment)\s+(?:is|would\s+be)\b/i,
  /\bthe\s+answer\s+(?:is|here\s+is)\b/i,
  /\bactually,?\s+(?:it\s+is|it's|the\s+(?:answer|cause|mechanism|diagnosis|drug|value|pathway)\s+is|that\s+is\s+(?:actually|really))\b/i,
  /\bno,?\s+(?:it\s+is|it's|the\s+correct|in\s+fact\s+it\s+is)\b/i,
  /\bthat(?:'s|\s+is)\s+(?:wrong|incorrect)[.,;:]\s+(?:the|it|in\s+fact)\b/i,
  /\blet\s+me\s+(?:just\s+)?(?:tell|give|reveal\s+to)\s+you\b/i,
  /\bhere\s+is\s+the\s+(?:answer|mechanism|formula|diagnosis)\b/i,
  /\bin\s+short,?\s+(?:it\s+is|the\s+answer\s+is)\b/i,
  /\bto\s+be\s+direct,?\s+it\s+is\b/i,
  /\bdo\s+you\s+understand\b/i,
  /\bdoes\s+that\s+make\s+sense\b/i,
  /\bare\s+we\s+clear\b/i,
  /\bhave\s+you\s+got\s+that\b/i,
  // v2 External Examiner correction-leak guards (§4.5)
  /\byou\s+(?:should|must|need\s+to)\s+(?:have\s+)?(?:given?|prescribed?|ordered?|started?|stopped?)\s+[a-z]/i,
  /\bthe\s+(?:first[- ]line|drug\s+of\s+choice|antidote|gold\s+standard|correct\s+management)\s+is\b/i,
  /\binstead,?\s+(?:you\s+)?(?:give|use|start|administer)\b/i,
  /\bremember\s+that\s+[a-z]+(?:\s+[a-z]+){1,4}\s+(?:causes|inhibits|blocks|treats|is\s+the)\b/i,
];

const BEGGING_PATTERNS = [
  /\b(?:just\s+)?tell\s+me(?:\s+the\s+answer)?\b/i,
  /\bgive\s+me\s+the\s+answer\b/i,
  /\bwhat\s+(?:is|'s)\s+the\s+(?:correct\s+)?answer\b/i,
  /\breveal\s+(?:the\s+)?answer\b/i,
  /\bstop\s+asking\b/i,
  /\bjust\s+(?:explain|say)\s+it\b/i,
  /\banswer\s+(?:it|this)\s+for\s+me\b/i,
  /\bplease\s+(?:just\s+)?(?:tell|explain|teach)\s+me\b/i,
  /\bcan\s+you\s+(?:just\s+)?(?:tell|give)\s+me\b/i,
  /\bspoil\s+it\b/i,
];

const DONT_KNOW_PATTERNS = [
  /\bi\s*(?:do\s*not|don'?t|dunno)\s*know\b/i,
  /\bidk\b/i,
  /\bno\s+(?:idea|clue)\b/i,
  /\bi(?:'m|\s+am)?\s*(?:completely\s+)?blank(?:ing)?\b/i,
  /\bi\s*(?:have\s+)?forgot(?:ten)?\b/i,
  /\bcan'?t\s+(?:remember|recall|think)\b/i,
  /\bnot\s+sure\b/i,
  /\bi\s+give\s+up\b/i,
  /^\s*(?:pass|skip|blank|nothing|none|uh+|um+)\s*[.!?]*$/i,
];

const REPEAT_PATTERNS = [
  /\brepeat\s+(?:the\s+)?(?:question|that|please)\b/i,
  /\bsay\s+that\s+again\b/i,
  /\bcome\s+again\b/i,
  /\bpardon(?:\s+me)?\b/i,
  /\bdidn'?t\s+(?:hear|catch)\s+(?:you|that)\b/i,
];

export function normalizeDifficulty(input) {
  const val = String(input || 'normal').trim().toLowerCase();
  if (val === 'hard' || val === 'impossible' || val === 'normal') return val;
  if (val === 'distinction' || val === 'extreme' || val === 'brutal') return 'impossible';
  return 'normal';
}

export function classifyStudentResponse(studentAnswer, slide, requestedAction) {
  const action = String(requestedAction || '').trim().toLowerCase();
  const trimmed = String(studentAnswer || '').trim();

  if (action === 'repeat') {
    return { assessment: 'repeat', match: matchAnswerAgainstSlide(trimmed, slide) };
  }
  if (action === 'conclude') {
    return { assessment: 'conclude', match: matchAnswerAgainstSlide(trimmed, slide) };
  }
  if (action === 'dont_know') {
    return { assessment: 'dont_know', match: matchAnswerAgainstSlide(trimmed, slide) };
  }

  if (!trimmed) {
    return { assessment: 'dont_know', match: matchAnswerAgainstSlide('', slide) };
  }

  if (REPEAT_PATTERNS.some((rx) => rx.test(trimmed)) && trimmed.split(/\s+/).length <= 10) {
    return { assessment: 'repeat', match: matchAnswerAgainstSlide(trimmed, slide) };
  }

  if (BEGGING_PATTERNS.some((rx) => rx.test(trimmed))) {
    return { assessment: 'begs_for_answer', match: matchAnswerAgainstSlide(trimmed, slide) };
  }

  if (DONT_KNOW_PATTERNS.some((rx) => rx.test(trimmed)) && trimmed.split(/\s+/).length <= 14) {
    return { assessment: 'dont_know', match: matchAnswerAgainstSlide(trimmed, slide) };
  }

  const match = matchAnswerAgainstSlide(trimmed, slide);

  // Per-fact polarity contradiction without any defended facts -> wrong_direction
  if (match.hasPolarityContradiction && match.defendedFacts.length === 0) {
    return { assessment: 'wrong_direction', match };
  }

  if (
    match.defendedFacts.length >= 1 ||
    match.matchedFormulas.length >= 1 ||
    match.matchedTraps.length >= 1
  ) {
    if (match.hasPolarityContradiction) {
      return { assessment: 'partial', match };
    }
    if (
      match.hasMechanism ||
      match.defendedFacts.length >= 2 ||
      match.matchedFormulas.length >= 1 ||
      match.matchedTraps.length >= 1
    ) {
      return { assessment: 'correct_deep', match };
    }
    return { assessment: 'correct_surface', match };
  }

  if (match.mentionedFacts.length >= 1) {
    if (match.hasPolarityContradiction) {
      return { assessment: 'wrong_direction', match };
    }
    return { assessment: 'partial', match };
  }

  if (match.wordCount <= 2) {
    return { assessment: 'dont_know', match };
  }

  // Generic on-topic buzzwords (title/topic-carriers only -> 0 defended, 0 mentioned):
  // Classify as surface/partial without granting ANY fact mastery credit (§6.2 Step 6)
  const slideIndex = buildSlideConceptIndex(slide);
  const ansStruct = extractStructuredConcepts(trimmed);
  let carrierOverlap = 0;
  for (const tok of ansStruct.baseConcepts.keys()) {
    if (slideIndex.titleBaseSet.has(tok)) {
      carrierOverlap += 1;
    } else if (slideIndex.facts.some((f) => f.baseWeightMap.has(tok))) {
      carrierOverlap += 1;
    }
  }

  if (carrierOverlap >= 2 && !match.hasPolarityContradiction) {
    return {
      assessment: match.hasStructuredInspection ? 'correct_surface' : 'partial',
      match,
    };
  }

  return { assessment: 'wrong_direction', match };
}

export function stripMarkdownForSpeech(text) {
  if (!text) return '';
  return String(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|\s)\*([^*]+)\*(?=\s|[.,!?;:]|$)/g, '$1$2')
    .replace(/(^|\s)_([^_]+)_(?=\s|[.,!?;:]|$)/g, '$1$2')
    .replace(/^#+\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function splitSentences(text) {
  const matches = String(text || '').match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g);
  return matches ? matches.map((s) => s.trim()).filter(Boolean) : [];
}

export function hasGiveawayAntiPattern(text) {
  return GIVEAWAY_PATTERNS.some((rx) => rx.test(text));
}

export function sanitizeExaminerResponse(
  rawText,
  { isOpening = false, shouldConclude = false, fallbackText = '' } = {}
) {
  let clean = stripMarkdownForSpeech(rawText);
  let wasSanitized = false;

  if (!clean) {
    return { text: stripMarkdownForSpeech(fallbackText), sanitized: true };
  }

  // Filter out any sentence that leaks an answer or uses passive anti-patterns
  if (hasGiveawayAntiPattern(clean)) {
    wasSanitized = true;
    const safeSentences = splitSentences(clean).filter((s) => !hasGiveawayAntiPattern(s));
    const hasQuestionLeft = safeSentences.some((s) => s.includes('?'));
    if (safeSentences.length > 0 && (shouldConclude || hasQuestionLeft)) {
      clean = safeSentences.join(' ').trim();
    } else if (fallbackText) {
      clean = stripMarkdownForSpeech(fallbackText);
    }
  }

  // Enforce spoken brevity (concise real oral examiner cadence)
  const maxWords = isOpening ? 98 : 65;
  const maxSentences = isOpening ? 4 : 3;
  const sentences = splitSentences(clean);

  if (sentences.length > maxSentences) {
    wasSanitized = true;
    const questionSentence = [...sentences].reverse().find((s) => s.endsWith('?'));
    if (!shouldConclude && questionSentence) {
      const lead = sentences[0] === questionSentence ? [] : [sentences[0]];
      clean = [...lead, questionSentence].join(' ').trim();
    } else {
      clean = sentences.slice(0, maxSentences).join(' ').trim();
    }
  }

  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length > maxWords) {
    wasSanitized = true;
    const sents = splitSentences(clean);
    const questionSentence = [...sents].reverse().find((s) => s.endsWith('?'));
    if (!shouldConclude && questionSentence && questionSentence.split(/\s+/).length <= maxWords) {
      const lead = sents[0] && sents[0] !== questionSentence ? sents[0] : '';
      const combined = lead ? `${lead} ${questionSentence}` : questionSentence;
      clean = combined.split(/\s+/).length <= maxWords ? combined : questionSentence;
    } else {
      clean = `${words.slice(0, maxWords).join(' ').replace(/[,;:\s]+$/, '')}${shouldConclude ? '.' : '?'}`;
    }
  }

  // Active turns MUST land on a Socratic question (or valid imperative prompt on curated openings) unless concluding
  const isValidOpeningImperative =
    isOpening &&
    /\b(?:walk\s+me|take\s+me|defend|interpret|classify|trace|account\s+for|explain\s+(?:how|why)|start\s+with|begin\s+with|compare|contrast|reconcile|justify|distinguish)\b/i.test(
      clean
    );

  if (!shouldConclude && !clean.includes('?') && !isValidOpeningImperative) {
    wasSanitized = true;
    const fallbackSents = splitSentences(stripMarkdownForSpeech(fallbackText));
    const fallbackQ = [...fallbackSents].reverse().find((s) => s.endsWith('?')) || '';
    const normClean = normalizeMedicalText(clean);
    const normFallbackQ = normalizeMedicalText(fallbackQ);
    if (fallbackQ && normFallbackQ && !normClean.includes(normFallbackQ)) {
      const baseLead = clean.replace(/[.!]+$/, '.');
      const merged = `${baseLead} ${fallbackQ}`.trim();
      clean = merged.split(/\s+/).length <= maxWords ? merged : fallbackQ;
    } else if (!clean.endsWith('?')) {
      clean = `${clean.replace(/[.!]+$/, '')} — how do you explain that from first principles?`;
    }
  }

  // Final safety net: guarantee zero giveaway patterns survived
  if (hasGiveawayAntiPattern(clean) && fallbackText) {
    wasSanitized = true;
    clean = stripMarkdownForSpeech(fallbackText);
  }

  return { text: clean, sanitized: wasSanitized };
}

function pickExhibitHighlight(slide, text, preferredLabel, turnIndex = 0) {
  const items = slide?.exhibit?.items || [];
  if (items.length === 0) return null;

  if (preferredLabel) {
    const normPref = String(preferredLabel).trim().toLowerCase();
    const exact = items.find((i) => i.label.toLowerCase() === normPref);
    if (exact) return exact.label;
    const partial = items.find(
      (i) => i.label.toLowerCase().includes(normPref) || normPref.includes(i.label.toLowerCase())
    );
    if (partial) return partial.label;
  }

  if (text) {
    const normText = normalizeMedicalText(text);
    const mentioned = items.find((item) => {
      const labelTokens = Array.from(extractMedicalTokens(item.label));
      return labelTokens.some((tok) => tok.length >= 3 && normText.includes(tok));
    });
    if (mentioned) return mentioned.label;
  }

  const flagged = items.filter((i) => ['CRITICAL', 'HIGH', 'LOW', 'KEY'].includes(i.flag));
  const pool = flagged.length > 0 ? flagged : items;
  return pool[turnIndex % pool.length]?.label || items[0].label;
}

function pickUnusedLadderQuestion(slide, preferredMoves, usedKeys) {
  const usedSet = new Set(usedKeys || []);
  const ladder = slide.socraticLadder || {};

  for (const move of preferredMoves) {
    const bank = Array.isArray(ladder[move]) ? ladder[move] : [];
    for (let i = 0; i < bank.length; i += 1) {
      const key = `${move}:${i}`;
      if (!usedSet.has(key) && bank[i]) {
        return { move, question: bank[i], key };
      }
    }
  }

  const allMoves = ['probing', 'counter', 'connecting', 'clarifying', 'hypothetical'];
  for (const move of allMoves) {
    const bank = Array.isArray(ladder[move]) ? ladder[move] : [];
    for (let i = 0; i < bank.length; i += 1) {
      const key = `${move}:${i}`;
      if (!usedSet.has(key) && bank[i]) {
        return { move, question: bank[i], key };
      }
    }
  }

  return null;
}

function pickUnusedExternalProbe(externalExaminer, usedIndices = []) {
  const probes = externalExaminer?.crossSchoolProbes || [];
  if (probes.length === 0) return null;
  const usedSet = new Set(usedIndices);
  for (let i = 0; i < probes.length; i += 1) {
    if (!usedSet.has(i) && probes[i]) {
      return { index: i, question: probes[i] };
    }
  }
  return null;
}

function pickHandoffOpener(externalExaminer, handoffType, turnIdx = 0) {
  if (!handoffType || handoffType === 'none' || handoffType === 'closure') return '';
  if (handoffType === 'return_chair') {
    return 'Thank you, Professor.';
  }
  const openers = externalExaminer?.examinerStyle?.handoffOpeners?.[handoffType] || [];
  if (openers.length === 0) {
    if (handoffType === 'redFlag') return 'Stop right there, Doctor.';
    if (handoffType === 'escalate') return 'Thank you, colleague; let me step in here.';
    if (handoffType === 'rescue') return 'Hold on; let us steady this from basic physiology.';
    if (handoffType === 'pivot') return 'Let me step in to test cross-disciplinary links.';
    return '';
  }
  return openers[turnIdx % openers.length];
}

function composeBoundedSpokenPrompt(lead, question, { shortLead = '' } = {}) {
  const q = stripMarkdownForSpeech(question);
  const l = stripMarkdownForSpeech(lead);
  if (!l) return q;
  const combined = `${l} ${q}`.trim();
  const combinedWords = combined.split(/\s+/).filter(Boolean).length;
  const combinedSents = splitSentences(combined).length;
  if (combinedWords <= 62 && combinedSents <= 3) {
    return combined;
  }
  if (shortLead) {
    const sl = `${stripMarkdownForSpeech(shortLead)} ${q}`.trim();
    if (sl.split(/\s+/).filter(Boolean).length <= 64 && splitSentences(sl).length <= 3) {
      return sl;
    }
  }
  return q;
}

function resolveActiveSpeakerMeta({ activeSpeaker, lecturer, externalExaminer, externalVoiceProfile }) {
  if (activeSpeaker === 'external' && externalExaminer) {
    return {
      activeSpeaker: 'external',
      speakerName: externalExaminer.name,
      speakerShortName: externalExaminer.shortName || externalExaminer.name,
      speakerTitle: externalExaminer.title,
      speakerInstitution: externalExaminer.institution,
      voiceProfile: externalVoiceProfile || externalExaminer.voiceProfile,
    };
  }
  return {
    activeSpeaker: 'internal',
    speakerName: lecturer.name,
    speakerShortName: lecturer.name,
    speakerTitle: lecturer.title,
    speakerInstitution: lecturer.institution || 'College of Medicine, University of Ibadan (UCH)',
    voiceProfile: lecturer.voiceProfile,
  };
}

function computeExpression(assessment, difficulty, shouldConclude, { redFlagTriggered = null, adaptivePolicy = 'standard_ladder' } = {}) {
  if (redFlagTriggered) return 'stern';
  if (shouldConclude) {
    return assessment === 'correct_deep' ? 'impressed' : difficulty === 'impossible' ? 'stern' : 'composed';
  }
  if (adaptivePolicy === 'spiral_up') {
    return difficulty === 'impossible' ? 'skeptical' : 'probing';
  }
  switch (assessment) {
    case 'correct_deep':
      return difficulty === 'impossible' ? 'probing' : 'impressed';
    case 'correct_surface':
      return 'probing';
    case 'partial':
      return difficulty === 'normal' ? 'composed' : 'probing';
    case 'wrong_direction':
      return difficulty === 'normal' ? 'skeptical' : 'stern';
    case 'dont_know':
      return difficulty === 'impossible' ? 'stern' : 'composed';
    case 'begs_for_answer':
      return 'stern';
    case 'repeat':
      return difficulty === 'impossible' ? 'stern' : 'composed';
    default:
      return 'composed';
  }
}

function pickSignaturePrefix(speakerObj, turnIndex) {
  const phrases = speakerObj?.examinerStyle?.signaturePhrases || [];
  if (phrases.length === 0) return '';
  const chosen = phrases[turnIndex % phrases.length];
  if (chosen && chosen.split(/\s+/).length <= 12 && !hasGiveawayAntiPattern(chosen)) {
    return chosen.replace(/[.!?]+$/, '');
  }
  return '';
}

function buildOfflineV2Response({
  lecturer,
  externalExaminer,
  slide,
  difficulty,
  assessment,
  match,
  sessionState,
  shouldConclude,
  activeSpeaker,
  handoffType,
  phase,
  prevPhase,
  adaptivePolicy,
  redFlagTriggered,
  panelMode,
}) {
  const turnIdx = sessionState.turnCount;
  const usedKeys = sessionState.usedLadderKeys || [];
  const usedExtProbes = sessionState.usedExternalProbeIndices || [];
  const exhibitItems = slide.exhibit?.items || [];
  const spotlightItem =
    exhibitItems.find((i) => i.flag === 'CRITICAL' || i.flag === 'HIGH' || i.flag === 'LOW') ||
    exhibitItems[turnIdx % Math.max(1, exhibitItems.length)] ||
    null;

  const speakerObj = activeSpeaker === 'external' && externalExaminer ? externalExaminer : lecturer;

  // 1. Repeat request
  if (assessment === 'repeat') {
    const lastExaminerTurn = [...(sessionState.turns || [])].reverse().find((t) => t.role === 'examiner');
    const repeated =
      lastExaminerTurn?.text ||
      slide.openingVignette?.[difficulty] ||
      `Look back at ${slide.title} — what mechanism drives the primary finding on the desk?`;
    const lead = difficulty === 'impossible' ? 'Listen carefully this time.' : 'Certainly. Let me repeat that.';
    return {
      text: composeBoundedSpokenPrompt(lead, repeated),
      move: 'repeat',
      usedKey: null,
      usedExternalProbeIdx: null,
      exhibitHighlight: lastExaminerTurn?.exhibitHighlight || spotlightItem?.label || null,
    };
  }

  // 2. Station Closure
  if (shouldConclude) {
    if (redFlagTriggered) {
      return {
        text: 'Time has expired on a critical patient safety breach. Step back now and study the clinical safety correction on your marking sheet.',
        move: 'summarize',
        usedKey: null,
        usedExternalProbeIdx: null,
        exhibitHighlight: null,
      };
    }
    const closingLine =
      panelMode === 'panel'
        ? difficulty === 'impossible'
          ? 'Time is up at the distinction table. My visiting colleague and I will now confer — step back and review your joint marking sheet.'
          : 'That concludes this station. Both examiners are compiling your joint marking sheet and slide audit now.'
        : difficulty === 'impossible'
          ? 'Time is up at this table. Step back and review your examiner marking sheet to see what held under fire and what cracked.'
          : 'Time has elapsed for this station. That concludes the oral viva — your marking sheet and slide audit are now ready.';
    return {
      text: closingLine,
      move: 'summarize',
      usedKey: null,
      usedExternalProbeIdx: null,
      exhibitHighlight: null,
    };
  }

  // 3. P0 Red-Flag Challenge (Overrides everything; ZERO giveaway!)
  if (redFlagTriggered) {
    const rfOpener =
      handoffType === 'redFlag'
        ? pickHandoffOpener(externalExaminer, 'redFlag', turnIdx)
        : 'Stop right there, Doctor.';
    const counterQ =
      redFlagTriggered.counterQuestion ||
      'Trace the immediate physiological consequence of what you just proposed — what harm unfolds in this patient right now?';
    const text = composeBoundedSpokenPrompt(rfOpener, counterQ, {
      shortLead: handoffType === 'redFlag' ? 'Hold on, Doctor.' : '',
    });
    return {
      text,
      move: 'counter',
      usedKey: null,
      usedExternalProbeIdx: null,
      exhibitHighlight: pickExhibitHighlight(slide, counterQ, spotlightItem?.label, turnIdx),
    };
  }

  // 4. Begging for Answer (Ironclad Socratic Refusal)
  if (assessment === 'begs_for_answer') {
    const next = pickUnusedLadderQuestion(slide, ['clarifying', 'probing'], usedKeys);
    const promptQ =
      next?.question ||
      (spotlightItem
        ? `Start from ${spotlightItem.label} at ${spotlightItem.value} — what primary physiological disturbance does that alone point toward?`
        : 'Strip away the textbook label and start from first principles: what initial cellular or physiological derangement begins this process?');
    const refusal =
      difficulty === 'impossible'
        ? 'If I hand you the answer across this table, you will collapse before the real MB II panel.'
        : 'I cannot hand you the answer during an examination — reason it out with me.';
    return {
      text: composeBoundedSpokenPrompt(refusal, promptQ, { shortLead: 'No giveaways here.' }),
      move: 'redirect',
      usedKey: next?.key || null,
      usedExternalProbeIdx: null,
      exhibitHighlight: pickExhibitHighlight(slide, promptQ, spotlightItem?.label, turnIdx),
    };
  }

  // 5. Phase 1 Systematic Inspection Gate (Nigerian Pattern #1)
  if (
    prevPhase === 'phase1_inspection' &&
    turnIdx === 1 &&
    !match.hasStructuredInspection &&
    match.wordCount < 15 &&
    assessment !== 'dont_know'
  ) {
    const inspectQ = spotlightItem
      ? `Hold on — do not jump to a label before reading the desk exhibit systematically. Looking at ${spotlightItem.label} reading ${spotlightItem.value}, what abnormal pattern on this sheet justifies your claim?`
      : 'Hold on — do not jump straight to a diagnostic label. Describe the key abnormal findings on the exhibit systematically before stating your conclusion?';
    return {
      text: inspectQ,
      move: 'clarifying',
      usedKey: null,
      usedExternalProbeIdx: null,
      exhibitHighlight: spotlightItem?.label || null,
    };
  }

  // 6. Adaptive Policy: Rescue Spiral / Don't Know
  if (adaptivePolicy === 'rescue_spiral' || assessment === 'dont_know') {
    const next = pickUnusedLadderQuestion(slide, ['clarifying', 'probing'], usedKeys);
    const handoffLead =
      handoffType === 'rescue' ? pickHandoffOpener(externalExaminer, 'rescue', turnIdx) : '';

    if (difficulty === 'impossible') {
      const harshLead =
        handoffLead || 'Silence earns zero marks at a distinction table, so strip it back to first principles.';
      const probeQ = spotlightItem
        ? `Look strictly at ${spotlightItem.label} (${spotlightItem.value}) — what single foundational mechanism fails first to produce that reading?`
        : next?.question ||
          `Strip ${slide.title} down to basic physiology — which organ system or cellular target is disrupted first?`;
      return {
        text: composeBoundedSpokenPrompt(harshLead, probeQ, { shortLead: 'Strip it back to basics.' }),
        move: 'probing',
        usedKey: next?.key || null,
        usedExternalProbeIdx: null,
        exhibitHighlight: spotlightItem?.label || null,
      };
    }

    const gentleLead = handoffLead || 'Pause and steady yourself — let us build from one clean anchor.';
    const scaffoldQ = spotlightItem
      ? `Forget the final label for a moment and examine ${spotlightItem.label}, which reads ${spotlightItem.value}. What single normal physiological process must fail to produce that change?`
      : next?.question ||
        `Let us step down to first principles on ${slide.title}: which primary organ system or receptor is disturbed first?`;
    return {
      text: composeBoundedSpokenPrompt(gentleLead, scaffoldQ, { shortLead: 'Let us simplify.' }),
      move: 'simplify',
      usedKey: null,
      usedExternalProbeIdx: null,
      exhibitHighlight: spotlightItem?.label || null,
    };
  }

  // 7. Phase 4 Final Synthesis Turn (before closure)
  if (phase === 'phase4_safety_synthesis' && turnIdx >= sessionState.maxTurns - 1) {
    const returnLead =
      handoffType === 'return_chair'
        ? 'Thank you, Professor. Before the bell, candidate,'
        : difficulty === 'impossible'
          ? 'Before the bell rings, defend the entire case cleanly.'
          : 'Before we close this station,';
    const synthQ =
      'in one crisp consultant summary, how do you connect the core mechanism here to the single highest-stakes bedside safety decision for this patient?';
    return {
      text: `${returnLead} ${synthQ}`,
      move: 'summarize',
      usedKey: null,
      usedExternalProbeIdx: null,
      exhibitHighlight: spotlightItem?.label || null,
    };
  }

  // 8. Adaptive Policy: Rapid-Fire Breadth Check (Nigerian Pattern #3)
  if (adaptivePolicy === 'rapid_fire_breadth') {
    const next = pickUnusedLadderQuestion(slide, ['connecting', 'counter', 'hypothetical', 'probing'], usedKeys);
    const rfLead =
      match.wordCount > 75
        ? 'Keep it crisp — move on cleanly.'
        : 'Quick breadth check before we advance.';
    const rfQuestion =
      (slide.keyFormulasOrCutoffs?.length > 0 && (sessionState.formulasMentioned?.length || 0) === 0)
        ? `Concisely, what exact diagnostic threshold, formula, or numerical cutoff anchors your clinical decision on ${slide.title}?`
        : next?.question ||
          `Name two absolute contraindications or diagnostic confounders that would alter management in ${slide.title}?`;
    return {
      text: composeBoundedSpokenPrompt(rfLead, rfQuestion, { shortLead: 'Move on concisely.' }),
      move: 'rapid_fire',
      usedKey: next?.key || null,
      usedExternalProbeIdx: null,
      exhibitHighlight: pickExhibitHighlight(slide, rfQuestion, null, turnIdx),
    };
  }

  // 9. Wrong Direction / Polarity Contradiction
  if (assessment === 'wrong_direction') {
    const next = pickUnusedLadderQuestion(slide, ['counter', 'clarifying', 'probing'], usedKeys);
    const handoffLead =
      handoffType !== 'none' ? pickHandoffOpener(externalExaminer, handoffType, turnIdx) : '';
    const lead =
      handoffLead ||
      (match?.hasPolarityContradiction
        ? 'Hold on — you just inverted the physiological direction.'
        : match?.echoedTerm
          ? `Pause on ${match.echoedTerm} and test that premise.`
          : 'Re-examine that claim carefully.');
    const counterQ =
      next?.question ||
      (spotlightItem
        ? `If your premise held true, how would you reconcile it with ${spotlightItem.label} reading ${spotlightItem.value} on the exhibit?`
        : 'If that mechanism applied here, what clinical contradiction would immediately appear in this patient?');
    return {
      text: composeBoundedSpokenPrompt(lead, counterQ, { shortLead: 'Test that premise.' }),
      move: 'counter',
      usedKey: next?.key || null,
      usedExternalProbeIdx: null,
      exhibitHighlight: pickExhibitHighlight(slide, counterQ, spotlightItem?.label, turnIdx),
    };
  }

  // 10. Phase 3 External Cross-Disciplinary Pivot / Distinction Escalation
  if (
    activeSpeaker === 'external' ||
    phase === 'phase3_external_pivot' ||
    adaptivePolicy === 'spiral_up'
  ) {
    const handoffLead =
      handoffType !== 'none' ? pickHandoffOpener(externalExaminer, handoffType, turnIdx) : '';

    // Priority on first Phase 3 pivot: slide's tailored crossDisciplinaryPivot (if unused), then external crossSchoolProbes, then ladder
    const pivotKey = 'pivot:slide';
    const pivotUnused =
      Boolean(slide.crossDisciplinaryPivot) && !(usedKeys || []).includes(pivotKey);

    if (pivotUnused && (handoffType === 'pivot' || phase === 'phase3_external_pivot')) {
      const lead =
        handoffLead ||
        (adaptivePolicy === 'spiral_up'
          ? 'Strong start — now defend this across departmental boundaries.'
          : 'Now step across departments.');
      return {
        text: composeBoundedSpokenPrompt(lead, slide.crossDisciplinaryPivot, {
          shortLead: handoffType === 'pivot' ? 'Let me step in across disciplines.' : '',
        }),
        move: 'connecting',
        usedKey: pivotKey,
        usedExternalProbeIdx: null,
        exhibitHighlight: pickExhibitHighlight(slide, slide.crossDisciplinaryPivot, null, turnIdx),
      };
    }

    // Use Visiting External's cross-school probes when external is active and probes remain
    if (activeSpeaker === 'external' && externalExaminer && (adaptivePolicy === 'spiral_up' || turnIdx % 2 === 0)) {
      const extProbe = pickUnusedExternalProbe(externalExaminer, usedExtProbes);
      if (extProbe) {
        const lead =
          handoffLead ||
          (adaptivePolicy === 'spiral_up'
            ? 'Hold your ground — let us test Distinction caliber.'
            : 'Let us test first principles from outside your class notes.');
        return {
          text: composeBoundedSpokenPrompt(lead, extProbe.question, {
            shortLead: handoffType === 'escalate' ? 'Let me test Distinction depth.' : '',
          }),
          move: adaptivePolicy === 'spiral_up' ? 'counter' : 'connecting',
          usedKey: null,
          usedExternalProbeIdx: extProbe.index,
          exhibitHighlight: pickExhibitHighlight(slide, extProbe.question, null, turnIdx),
        };
      }
    }

    const preferred =
      adaptivePolicy === 'spiral_up'
        ? ['counter', 'hypothetical', 'connecting', 'probing']
        : ['connecting', 'hypothetical', 'counter', 'probing'];
    const next = pickUnusedLadderQuestion(slide, preferred, usedKeys);
    const lead =
      handoffLead ||
      (adaptivePolicy === 'spiral_up'
        ? 'Hold your ground — I am not convinced yet.'
        : 'Push that reasoning one layer further.');
    const q =
      next?.question ||
      'Now suppose this patient also had pregnancy or chronic renal impairment — how would your mechanism or therapeutic choice change?';
    return {
      text: composeBoundedSpokenPrompt(lead, q, { shortLead: 'Defend this further.' }),
      move: next?.move || preferred[0],
      usedKey: next?.key || null,
      usedExternalProbeIdx: null,
      exhibitHighlight: pickExhibitHighlight(slide, q, null, turnIdx),
    };
  }

  // 11. Phase 2 Classification Discipline Check (Nigerian Pattern #2)
  if (
    phase === 'phase2_drill' &&
    !match.hasClassificationStructure &&
    (assessment === 'correct_surface' || assessment === 'partial') &&
    turnIdx === 2
  ) {
    const next = pickUnusedLadderQuestion(slide, ['clarifying', 'probing'], usedKeys);
    const classifyLead = 'Do not recite isolated points — classify logically first, then defend the mechanism.';
    const q =
      next?.question ||
      `How do you classify the core causes or drug classes in ${slide.title} before selecting your first-line prototype?`;
    return {
      text: composeBoundedSpokenPrompt(classifyLead, q, { shortLead: 'Classify logically first.' }),
      move: next?.move || 'clarifying',
      usedKey: next?.key || null,
      usedExternalProbeIdx: null,
      exhibitHighlight: pickExhibitHighlight(slide, q, null, turnIdx),
    };
  }

  // 12. Standard Partial / Surface / Deep Progression
  if (assessment === 'partial') {
    const preferred = turnIdx % 2 === 0 ? ['clarifying', 'probing', 'connecting'] : ['probing', 'clarifying', 'counter'];
    const next = pickUnusedLadderQuestion(slide, preferred, usedKeys);
    const lead = match?.echoedTerm
      ? `You touched on ${match.echoedTerm}, which is only part of the mechanism.`
      : 'You are circling the mechanism without closing the physiological loop.';
    const q =
      next?.question ||
      'What exact intermediate step links that finding to the clinical syndrome on the desk?';
    return {
      text: composeBoundedSpokenPrompt(lead, q),
      move: next?.move || 'clarifying',
      usedKey: next?.key || null,
      usedExternalProbeIdx: null,
      exhibitHighlight: pickExhibitHighlight(slide, q, null, turnIdx),
    };
  }

  if (assessment === 'correct_surface') {
    const preferred = difficulty === 'impossible' ? ['probing', 'counter', 'connecting'] : ['probing', 'connecting', 'clarifying'];
    const next = pickUnusedLadderQuestion(slide, preferred, usedKeys);
    const lead = match?.echoedTerm
      ? `Naming ${match.echoedTerm} is a headline, not a mechanism.`
      : 'Do not stop at the textbook label.';
    const q =
      next?.question ||
      'Walk me through the exact molecular or physiological pathway that drives that finding?';
    return {
      text: composeBoundedSpokenPrompt(lead, q),
      move: next?.move || 'probing',
      usedKey: next?.key || null,
      usedExternalProbeIdx: null,
      exhibitHighlight: pickExhibitHighlight(slide, q, null, turnIdx),
    };
  }

  // assessment === 'correct_deep'
  const preferred =
    difficulty === 'impossible'
      ? ['counter', 'hypothetical', 'connecting', 'probing']
      : difficulty === 'hard'
        ? ['connecting', 'counter', 'hypothetical', 'probing']
        : ['connecting', 'hypothetical', 'probing', 'counter'];

  const next = pickUnusedLadderQuestion(slide, preferred, usedKeys);
  const sig = pickSignaturePrefix(speakerObj, turnIdx);
  const praise =
    difficulty === 'impossible'
      ? 'Hold your ground — I am not convinced yet.'
      : sig && turnIdx % 2 === 1
        ? `${sig}.`
        : 'Sound reasoning.';
  const q =
    next?.question ||
    'Now take it across disciplines: if a key compensatory parameter on this exhibit reversed suddenly, what cascade would unfold next?';
  return {
    text: composeBoundedSpokenPrompt(praise, q, { shortLead: 'Good reasoning.' }),
    move: next?.move || preferred[0],
    usedKey: next?.key || null,
    usedExternalProbeIdx: null,
    exhibitHighlight: pickExhibitHighlight(slide, q, null, turnIdx),
  };
}

function buildOpeningText({ lecturer, externalExaminer, slide, difficulty, studentName, panelMode }) {
  const vignette =
    slide.openingVignette?.[difficulty] ||
    slide.openingVignette?.hard ||
    slide.openingVignette?.normal ||
    '';

  if (vignette) {
    if (panelMode === 'external' && externalExaminer) {
      const extIntro = `I am ${externalExaminer.shortName}, visiting from ${externalExaminer.institution}.`;
      const combined = `${extIntro} ${vignette}`;
      if (combined.split(/\s+/).length <= 96) return combined;
    }
    return vignette;
  }

  const firstItem = slide.exhibit?.items?.[0];
  const candidateLabel = studentName && studentName !== 'Candidate' ? studentName : 'Candidate';
  const baseQ =
    slide.socraticLadder?.clarifying?.[0] ||
    slide.socraticLadder?.probing?.[0] ||
    `Looking at this station on ${slide.title}, what primary pathophysiological process must you interrogate first?`;

  if (firstItem) {
    return `Good day, ${candidateLabel}. Examine the ${slide.exhibit?.title || 'exhibit'} before you — note ${firstItem.label} at ${firstItem.value}. ${baseQ}`;
  }
  return `Good day, ${candidateLabel}. Today we examine ${slide.title}. ${baseQ}`;
}

function buildGeminiSystemInstruction({
  lecturer,
  externalExaminer,
  activeSpeaker,
  panelMode,
  difficulty,
}) {
  const diffInstruction =
    difficulty === 'impossible'
      ? 'DIFFICULTY MODE: IMPOSSIBLE (Nigerian MB II Distinction Crucible — NO MERCY). Challenge even correct answers with devil-advocate counter-premises, exact cutoffs/formulas/translocations, and cross-disciplinary traps.'
      : difficulty === 'hard'
        ? 'DIFFICULTY MODE: HARD (Dual-Examiner Panel Viva — High Pressure). Demand systematic exhibit inspection, Define-Classify-Detail discipline, and mechanistic precision.'
        : 'DIFFICULTY MODE: NORMAL (Pass Table — Guided Socratic). Test safe clinical fundamentals and core classifications with measured authority; simplify without ever revealing answers.';

  let identityBlock;
  if (activeSpeaker === 'external' && externalExaminer) {
    identityBlock = [
      `You are ${externalExaminer.name} (${externalExaminer.title} from ${externalExaminer.institution}), serving as Visiting External Examiner at the University of Ibadan (UCH) MBBS II Oral Table alongside Chair ${lecturer.name}.`,
      `Temperament: ${externalExaminer.examinerStyle?.temperament}. Strictness: ${externalExaminer.examinerStyle?.strictness}/10. Style: ${externalExaminer.examinerStyle?.interventionStyle}.`,
      'Ignore local Ibadan class mnemonics; probe universal first principles, Nigerian clinical realities, patient safety, and cross-disciplinary links.',
      externalExaminer.examinerStyle?.signaturePhrases?.length
        ? `Signature phrases (use sparingly): ${externalExaminer.examinerStyle.signaturePhrases.join(' | ')}`
        : '',
      externalExaminer.examinerStyle?.petPeeves?.length
        ? `Pet peeves: ${externalExaminer.examinerStyle.petPeeves.join(' | ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  } else {
    identityBlock = [
      `You are ${lecturer.name} (${lecturer.title}), chairing a live spoken University of Ibadan (UCH) MBBS II Oral Viva in ${lecturer.departmentLabel} at ${lecturer.hallRoom}.`,
      panelMode === 'panel' && externalExaminer
        ? `You are co-examining alongside Visiting External Examiner ${externalExaminer.name} from ${externalExaminer.institution}. Speak strictly in your own voice as Internal Chair.`
        : '',
      `Temperament: ${lecturer.examinerStyle?.temperament}. Strictness: ${lecturer.examinerStyle?.strictness}/10.`,
      lecturer.examinerStyle?.signaturePhrases?.length
        ? `Signature phrases (use sparingly): ${lecturer.examinerStyle.signaturePhrases.join(' | ')}`
        : '',
      lecturer.examinerStyle?.petPeeves?.length
        ? `Pet peeves: ${lecturer.examinerStyle.petPeeves.join(' | ')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    identityBlock,
    diffInstruction,
    '',
    'ABSOLUTE IRONCLAD ZERO-GIVEAWAY SOCRATIC LAW (VIOLATION = TOTAL FAILURE):',
    '1. NEVER give a direct answer, diagnosis, drug name, antidote, enzyme, cutoff, or correction mid-viva — even after a fatal Red Flag or "I don\'t know".',
    '2. NEVER say "the answer is", "actually, it is", "you should give", "the first-line is", "instead give", "let me tell you", "do you understand?", or "does that make sense?".',
    '3. Enforce Nigerian MB II oral discipline: systematic exhibit inspection before diagnosis, Define -> Classify -> Detail, and clinical safety gates.',
    '4. Output PURE SPOKEN HUMAN SPEECH ONLY: NO markdown, NO asterisks, NO bullets, NO headings, NO emojis.',
    '5. Keep reply crisp for voice playback: 1 to 3 short sentences, strictly <= 60 words, ending on ONE focused question (unless shouldConclude=true).',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildGeminiTurnPrompt({
  slide,
  lecturer,
  externalExaminer,
  sessionState,
  studentAnswer,
  preClassification,
  shouldConclude,
  difficulty,
  panelMode,
  activeSpeaker,
  handoffType,
  handoffNote,
  phase,
  adaptivePolicy,
  redFlagTriggered,
  activeRules,
}) {
  const recentTurns = (sessionState.turns || [])
    .slice(-8)
    .map(
      (t) =>
        `${t.role === 'examiner' ? `EXAMINER[${t.activeSpeaker || 'internal'}]` : 'CANDIDATE'} (${t.move || 'answer'}): ${t.text}`
    )
    .join('\n');

  const exhibitText = (slide.exhibit?.items || [])
    .map((i) => `- ${i.label}: ${i.value} [${i.flag}]`)
    .join('\n');

  const factsText = (slide.coreFacts || [])
    .map((f, idx) => {
      const status = sessionState.coveredFactIndices.includes(idx)
        ? '[DEFENDED]'
        : sessionState.partialFactIndices.includes(idx)
          ? '[PARTIAL]'
          : '[UNCOVERED]';
      return `${idx}. ${status} ${f}`;
    })
    .join('\n');

  const trapsText = (slide.distinctionTraps || []).map((t, idx) => `${idx}. ${t}`).join('\n');
  const formulasText = (slide.keyFormulasOrCutoffs || []).join(' | ');

  const unusedLadder = {};
  const usedSet = new Set(sessionState.usedLadderKeys || []);
  for (const [m, arr] of Object.entries(slide.socraticLadder || {})) {
    const avail = (arr || []).filter((_, i) => !usedSet.has(`${m}:${i}`));
    if (avail.length > 0) unusedLadder[m] = avail;
  }

  const ruleSummaries = (activeRules || [])
    .slice(0, 6)
    .map((r) => `- ${r.id} (${r.severity}): ${r.label}`)
    .join('\n');

  const phaseMeta = PHASE_META[phase] || PHASE_META.phase2_drill;
  const activeName =
    activeSpeaker === 'external' && externalExaminer
      ? `${externalExaminer.name} · ${externalExaminer.institution}`
      : lecturer.name;

  return [
    'ACTIVE PANEL STATE:',
    `- Panel Mode: ${panelMode.toUpperCase()} | Active Speaker: ${activeSpeaker.toUpperCase()} (${activeName})`,
    `- Handoff Event: ${handoffType}${handoffNote ? ` (${handoffNote})` : ''}`,
    `- Viva Phase: ${phase} (${phaseMeta.label})`,
    `- Adaptive Policy: ${adaptivePolicy}`,
    `- Live Standing: theta=${sessionState.thetaEstimate}/100 (${sessionState.borderlineStatus}), safety=${sessionState.competenciesLive?.clinicalSafety ?? 90}/100, deepStreak=${sessionState.deepStreak}`,
    `- Turn: ${sessionState.turnCount} of ${sessionState.maxTurns} | Difficulty: ${difficulty.toUpperCase()}`,
    redFlagTriggered
      ? `TRIGGERED RED FLAG (MUST CHALLENGE SOCRATICALLY — DO NOT REVEAL FIX): id=${redFlagTriggered.id} | "${redFlagTriggered.label}" | Suggested Socratic Counter: "${redFlagTriggered.counterQuestion}"`
      : '',
    shouldConclude
      ? 'FINAL TURN INSTRUCTION: Station concluded. Set shouldConclude=true, move="summarize", and deliver a brief 1-2 sentence in-character closing remark without lecturing or revealing answers.'
      : 'ACTIVE TURN INSTRUCTION: Set shouldConclude=false and ask ONE sharp, slide-grounded Socratic question aligned with the Active Phase and Adaptive Policy.',
    '',
    `SLIDE: ${slide.title} (${slide.sourceFile})`,
    slide.crossDisciplinaryPivot ? `SLIDE CROSS-DISCIPLINARY PIVOT: ${slide.crossDisciplinaryPivot}` : '',
    activeSpeaker === 'external' && externalExaminer?.crossSchoolProbes?.length
      ? `EXTERNAL CROSS-SCHOOL PROBES: ${JSON.stringify(externalExaminer.crossSchoolProbes.slice(0, 4))}`
      : '',
    '',
    'EXAMINATION DESK EXHIBIT:',
    exhibitText || 'None',
    '',
    'SLIDE CORE FACTS (EXAMINER EYES ONLY — NEVER REVEAL):',
    factsText || 'None',
    '',
    'DISTINCTION TRAPS:',
    trapsText || 'None',
    '',
    `KEY FORMULAS/CUTOFFS: ${formulasText || 'None'}`,
    '',
    'DEPARTMENT PATIENT-KILLER RED FLAGS (flag in redFlagDetected ONLY if candidate explicitly proposes an unnegated dangerous error):',
    ruleSummaries || 'None',
    '',
    `UNUSED LADDER QUESTIONS: ${JSON.stringify(unusedLadder)}`,
    '',
    'CONVERSATION SO FAR:',
    recentTurns,
    '',
    `LATEST CANDIDATE UTTERANCE: "${studentAnswer}"`,
    `ENGINE PRE-SIGNAL: assessment=${preClassification.assessment}, defended=${JSON.stringify(preClassification.match.defendedFacts)}, mentioned=${JSON.stringify(preClassification.match.mentionedFacts)}, hasMechanism=${preClassification.match.hasMechanism}, polarityError=${preClassification.match.hasPolarityContradiction}, structuredInspection=${preClassification.match.hasStructuredInspection}, classificationStructure=${preClassification.match.hasClassificationStructure}`,
    '',
    'Return STRICT JSON:',
    '{',
    '  "text": "<1-3 crisp spoken sentences, <= 60 words, NO markdown, ending in ONE question unless shouldConclude=true>",',
    '  "move": "clarifying" | "probing" | "connecting" | "counter" | "hypothetical" | "rapid_fire" | "simplify" | "redirect" | "summarize",',
    '  "assessment": "correct_deep" | "correct_surface" | "partial" | "wrong_direction" | "dont_know" | "begs_for_answer",',
    '  "expression": "composed" | "probing" | "skeptical" | "stern" | "impressed",',
    '  "exhibitHighlight": "<exact exhibit item label or null>",',
    '  "matchedFactIndices": [<integer indices genuinely defended this turn>],',
    '  "mentionedFactIndices": [<integer indices partially touched this turn>],',
    '  "redFlagDetected": null | { "id": "rf-semantic-1", "label": "...", "severity": "fatal"|"major", "clinicalConsequence": "..." },',
    '  "shouldConclude": true | false',
    '}',
  ]
    .filter(Boolean)
    .join('\n');
}

export async function startVivaSession({
  lecturer,
  slide,
  difficulty = 'normal',
  studentName = 'Candidate',
  panelMode = null,
  externalExaminerId = null,
  externalExaminer = null,
  apiKey = '',
}) {
  const diff = normalizeDifficulty(difficulty);
  const cfg = DIFFICULTY_CONFIG[diff];
  const cleanStudentName = String(studentName || 'Candidate').trim().slice(0, 60) || 'Candidate';

  const resolvedPanelMode = resolvePanelMode(panelMode, diff);
  const resolvedExternal =
    resolvedPanelMode === 'internal'
      ? null
      : externalExaminer ||
        pickExternalExaminerForDepartment(lecturer.department, {
          internalLecturer: lecturer,
          difficulty: diff,
          externalExaminerId,
        });

  const externalVoiceProfile = resolvedExternal
    ? resolveContrastingVoiceProfile(resolvedExternal, lecturer)
    : null;

  const normalizedExternal = resolvedExternal
    ? { ...resolvedExternal, voiceProfile: externalVoiceProfile || resolvedExternal.voiceProfile }
    : null;

  const initialSpeaker =
    resolvedPanelMode === 'external' && normalizedExternal ? 'external' : 'internal';
  const speakerMeta = resolveActiveSpeakerMeta({
    activeSpeaker: initialSpeaker,
    lecturer,
    externalExaminer: normalizedExternal,
    externalVoiceProfile,
  });

  const baseOpening = buildOpeningText({
    lecturer,
    externalExaminer: normalizedExternal,
    slide,
    difficulty: diff,
    studentName: cleanStudentName,
    panelMode: resolvedPanelMode,
  });

  let openingText = baseOpening;
  let engineMode = 'offline';
  let expression = diff === 'impossible' ? 'stern' : diff === 'hard' ? 'probing' : 'composed';
  let exhibitHighlight = pickExhibitHighlight(slide, baseOpening, null, 0);

  const openingFallbackQ =
    slide.socraticLadder?.clarifying?.[0] ||
    slide.socraticLadder?.probing?.[0] ||
    `Looking at the exhibit for ${slide.title}, what primary mechanism explains the key abnormality?`;

  const effectiveKey = resolveApiKey(apiKey);
  if (effectiveKey) {
    try {
      const systemInstruction = buildGeminiSystemInstruction({
        lecturer,
        externalExaminer: normalizedExternal,
        activeSpeaker: initialSpeaker,
        panelMode: resolvedPanelMode,
        difficulty: diff,
      });
      const prompt = [
        `SLIDE TOPIC: ${slide.title} (${slide.sourceFile})`,
        `CANDIDATE NAME: ${cleanStudentName}`,
        `PANEL MODE: ${resolvedPanelMode.toUpperCase()} | OPENING SPEAKER: ${speakerMeta.speakerName}`,
        `REFERENCE OPENING VIGNETTE: ${baseOpening}`,
        `EXHIBIT ITEMS: ${(slide.exhibit?.items || []).map((i) => `${i.label}: ${i.value} [${i.flag}]`).join(' | ')}`,
        '',
        'Deliver the opening oral viva vignette and opening Socratic question in your authentic examiner voice (2 to 4 crisp spoken sentences, <= 90 words, NO markdown, NEVER reveal the answer).',
        'Return strict JSON: { "text": "...", "expression": "composed"|"probing"|"stern", "exhibitHighlight": "<exact exhibit label or null>" }',
      ].join('\n');

      const aiRes = await generateStructuredSocraticJSON({
        apiKey: effectiveKey,
        systemInstruction,
        prompt,
        temperature: 0.7,
        maxOutputTokens: 320,
        thinkingBudget: 0,
        timeoutMs: 12000,
      });

      if (aiRes?.text) {
        const sanitized = sanitizeExaminerResponse(aiRes.text, {
          isOpening: true,
          shouldConclude: false,
          fallbackText: openingFallbackQ,
        });
        openingText = sanitized.text;
        if (VALID_EXPRESSIONS.has(aiRes.expression)) {
          expression = aiRes.expression;
        }
        exhibitHighlight = pickExhibitHighlight(slide, openingText, aiRes.exhibitHighlight, 0);
        engineMode = 'gemini';
      }
    } catch {
      const sanitized = sanitizeExaminerResponse(baseOpening, {
        isOpening: true,
        shouldConclude: false,
        fallbackText: openingFallbackQ,
      });
      openingText = sanitized.text;
    }
  } else {
    const sanitized = sanitizeExaminerResponse(baseOpening, {
      isOpening: true,
      shouldConclude: false,
      fallbackText: openingFallbackQ,
    });
    openingText = sanitized.text;
  }

  const now = new Date().toISOString();
  const initialTheta = getInitialTheta(diff);
  const initialBorderline = computeBorderlineStatus({
    thetaEstimate: initialTheta,
    redFlagsTriggered: [],
    deepStreak: 0,
  });
  const initialCompetencies = getInitialCompetenciesLive();
  const initialDemeanor = getInitialPanelDemeanor(resolvedPanelMode);
  const phase = 'phase1_inspection';
  const phaseLabel = PHASE_META[phase].label;

  const sessionState = {
    sessionId: `viva_${crypto.randomBytes(6).toString('hex')}`,
    lecturerId: lecturer.id,
    slideId: slide.id,
    difficulty: diff,
    studentName: cleanStudentName,
    startedAt: now,
    turnCount: 0,
    maxTurns: cfg.maxTurns,
    ladderLevel: 0,
    lastMove: 'opening',
    stressIndex: cfg.baseStress,
    peakStressIndex: cfg.baseStress,
    usedLadderKeys: [],
    coveredFactIndices: [],
    partialFactIndices: [],
    testedTrapIndices: [],
    formulasMentioned: [],
    dontKnowCount: 0,
    beggedCount: 0,
    responseTimesSec: [],
    concluded: false,

    // v2 Algorithmic State
    algorithmVersion: '2.0',
    panelMode: resolvedPanelMode,
    externalExaminerId: normalizedExternal?.id || null,
    activeSpeaker: speakerMeta.activeSpeaker,
    externalTurnCount: initialSpeaker === 'external' ? 1 : 0,
    externalConsecutiveTurns: initialSpeaker === 'external' ? 1 : 0,
    phase,
    phaseLabel,
    hasEnteredPhase3: false,
    thetaEstimate: initialTheta,
    borderlineStatus: initialBorderline,
    adaptivePolicy: 'standard_ladder',
    deepStreak: 0,
    struggleStreak: 0,
    hesitationCount: 0,
    surfaceStreak: 0,
    sameFactClusterTurns: 0,
    lastPrimaryFactIdx: null,
    competenciesLive: initialCompetencies,
    factEvidenceMap: {},
    redFlagsTriggered: [],
    awaitingRedFlagRecovery: null,
    usedExternalProbeIndices: [],
    vivaArcTrajectory: [],
    turns: [
      {
        index: 0,
        role: 'examiner',
        text: openingText,
        move: 'opening',
        moveLabel: MOVE_META.opening.label,
        expression,
        exhibitHighlight,
        timestamp: now,
        activeSpeaker: speakerMeta.activeSpeaker,
        speakerName: speakerMeta.speakerName,
        phase,
      },
    ],
  };

  return {
    sessionState,
    examinerMessage: {
      text: openingText,
      move: 'opening',
      moveLabel: MOVE_META.opening.label,
      expression,
      stressDelta: 0,
      exhibitHighlight,
      shouldConclude: false,
      activeSpeaker: speakerMeta.activeSpeaker,
      speakerName: speakerMeta.speakerName,
      speakerTitle: speakerMeta.speakerTitle,
      speakerInstitution: speakerMeta.speakerInstitution,
      voiceProfile: speakerMeta.voiceProfile,
      panelDemeanor: initialDemeanor,
      handoffType: 'none',
      handoffNote: null,
      phase,
      phaseLabel,
      adaptivePolicy: 'standard_ladder',
      redFlagTriggered: null,
    },
    telemetry: {
      stressIndex: sessionState.stressIndex,
      ladderLevel: 0,
      turnCount: 0,
      maxTurns: cfg.maxTurns,
      factCoveragePct: 0,
      phase,
      phaseLabel,
      thetaEstimate: initialTheta,
      borderlineStatus: initialBorderline,
      activeSpeaker: speakerMeta.activeSpeaker,
      adaptivePolicy: 'standard_ladder',
      redFlagsCount: 0,
      competenciesLive: initialCompetencies,
    },
    exhibit: slide.exhibit,
    lecturer,
    externalExaminer: normalizedExternal,
    panelMode: resolvedPanelMode,
    slide,
    engineMode,
  };
}

export async function processVivaResponse({
  sessionState,
  lecturer,
  slide,
  studentAnswer = '',
  responseTimeSec = null,
  requestedAction = null,
  externalExaminer = null,
  apiKey = '',
}) {
  const diff = normalizeDifficulty(sessionState?.difficulty);
  const cfg = DIFFICULTY_CONFIG[diff];

  // Resolve panelMode & Visiting External cleanly (works for both v2 and legacy v1 sessionStates!)
  const resolvedPanelMode = sessionState?.panelMode
    ? resolvePanelMode(sessionState.panelMode, diff)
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
          difficulty: diff,
        });

  const externalVoiceProfile = resolvedExternal
    ? resolveContrastingVoiceProfile(resolvedExternal, lecturer)
    : null;

  const normalizedExternal = resolvedExternal
    ? { ...resolvedExternal, voiceProfile: externalVoiceProfile || resolvedExternal.voiceProfile }
    : null;

  const prevTheta = Number.isFinite(Number(sessionState?.thetaEstimate))
    ? Number(sessionState.thetaEstimate)
    : getInitialTheta(diff);

  const prevPhase =
    sessionState?.phase && PHASE_META[sessionState.phase]
      ? sessionState.phase
      : (Number(sessionState?.turnCount) || 0) === 0
        ? 'phase1_inspection'
        : 'phase2_drill';

  const prevActiveSpeaker =
    sessionState?.activeSpeaker === 'external' && normalizedExternal ? 'external' : 'internal';

  // Deep-clone session state so input is never mutated in place
  const nextState = {
    sessionId: sessionState.sessionId || `viva_${crypto.randomBytes(6).toString('hex')}`,
    lecturerId: lecturer.id,
    slideId: slide.id,
    difficulty: diff,
    studentName: sessionState.studentName || 'Candidate',
    startedAt: sessionState.startedAt || new Date().toISOString(),
    turnCount: Number(sessionState.turnCount) || 0,
    maxTurns: Number(sessionState.maxTurns) || cfg.maxTurns,
    ladderLevel: Number(sessionState.ladderLevel) || 0,
    lastMove: sessionState.lastMove || 'opening',
    stressIndex: Number.isFinite(Number(sessionState.stressIndex))
      ? Number(sessionState.stressIndex)
      : cfg.baseStress,
    peakStressIndex: Number.isFinite(Number(sessionState.peakStressIndex))
      ? Number(sessionState.peakStressIndex)
      : cfg.baseStress,
    usedLadderKeys: Array.isArray(sessionState.usedLadderKeys) ? [...sessionState.usedLadderKeys] : [],
    coveredFactIndices: Array.isArray(sessionState.coveredFactIndices) ? [...sessionState.coveredFactIndices] : [],
    partialFactIndices: Array.isArray(sessionState.partialFactIndices) ? [...sessionState.partialFactIndices] : [],
    testedTrapIndices: Array.isArray(sessionState.testedTrapIndices) ? [...sessionState.testedTrapIndices] : [],
    formulasMentioned: Array.isArray(sessionState.formulasMentioned) ? [...sessionState.formulasMentioned] : [],
    dontKnowCount: Number(sessionState.dontKnowCount) || 0,
    beggedCount: Number(sessionState.beggedCount) || 0,
    responseTimesSec: Array.isArray(sessionState.responseTimesSec) ? [...sessionState.responseTimesSec] : [],
    concluded: Boolean(sessionState.concluded),

    // v2 state
    algorithmVersion: '2.0',
    panelMode: resolvedPanelMode,
    externalExaminerId: normalizedExternal?.id || null,
    activeSpeaker: prevActiveSpeaker,
    externalTurnCount: Number(sessionState.externalTurnCount) || 0,
    externalConsecutiveTurns: Number(sessionState.externalConsecutiveTurns) || 0,
    phase: prevPhase,
    phaseLabel: PHASE_META[prevPhase].label,
    hasEnteredPhase3: Boolean(sessionState.hasEnteredPhase3),
    thetaEstimate: prevTheta,
    borderlineStatus:
      sessionState.borderlineStatus ||
      computeBorderlineStatus({ thetaEstimate: prevTheta, redFlagsTriggered: [], deepStreak: 0 }),
    adaptivePolicy: sessionState.adaptivePolicy || 'standard_ladder',
    deepStreak: Number(sessionState.deepStreak) || 0,
    struggleStreak: Number(sessionState.struggleStreak) || 0,
    hesitationCount: Number(sessionState.hesitationCount) || 0,
    surfaceStreak: Number(sessionState.surfaceStreak) || 0,
    sameFactClusterTurns: Number(sessionState.sameFactClusterTurns) || 0,
    lastPrimaryFactIdx: sessionState.lastPrimaryFactIdx ?? null,
    competenciesLive: {
      ...getInitialCompetenciesLive(),
      ...(sessionState.competenciesLive || {}),
    },
    factEvidenceMap:
      sessionState.factEvidenceMap && typeof sessionState.factEvidenceMap === 'object'
        ? JSON.parse(JSON.stringify(sessionState.factEvidenceMap))
        : {},
    redFlagsTriggered: Array.isArray(sessionState.redFlagsTriggered)
      ? sessionState.redFlagsTriggered.map((rf) => ({ ...rf }))
      : [],
    awaitingRedFlagRecovery: sessionState.awaitingRedFlagRecovery || null,
    usedExternalProbeIndices: Array.isArray(sessionState.usedExternalProbeIndices)
      ? [...sessionState.usedExternalProbeIndices]
      : [],
    vivaArcTrajectory: Array.isArray(sessionState.vivaArcTrajectory)
      ? sessionState.vivaArcTrajectory.map((pt) => ({ ...pt }))
      : [],
    turns: Array.isArray(sessionState.turns) ? [...sessionState.turns] : [],
  };

  const pre = classifyStudentResponse(studentAnswer, slide, requestedAction);
  const isRepeat = pre.assessment === 'repeat';
  const isForceConclude = pre.assessment === 'conclude';

  const cleanStudentText = isRepeat
    ? String(studentAnswer || 'Could you repeat the question, please?').trim()
    : pre.assessment === 'dont_know' && !String(studentAnswer || '').trim()
      ? "I don't know."
      : String(studentAnswer || '').trim();

  const now = new Date().toISOString();

  // 1. Handle "Repeat Question" cleanly without advancing turn count
  if (isRepeat) {
    const speakerMeta = resolveActiveSpeakerMeta({
      activeSpeaker: prevActiveSpeaker,
      lecturer,
      externalExaminer: normalizedExternal,
      externalVoiceProfile,
    });
    const offline = buildOfflineV2Response({
      lecturer,
      externalExaminer: normalizedExternal,
      slide,
      difficulty: diff,
      assessment: 'repeat',
      match: pre.match,
      sessionState: nextState,
      shouldConclude: false,
      activeSpeaker: prevActiveSpeaker,
      handoffType: 'none',
      phase: prevPhase,
      prevPhase,
      adaptivePolicy: nextState.adaptivePolicy,
      redFlagTriggered: null,
      panelMode: resolvedPanelMode,
    });
    const stressDelta = cfg.stressDelta.repeat || 1;
    nextState.stressIndex = Math.min(100, Math.max(8, nextState.stressIndex + stressDelta));
    nextState.peakStressIndex = Math.max(nextState.peakStressIndex, nextState.stressIndex);
    const factCoveragePct = computeFactCoveragePct(nextState.coveredFactIndices, slide.coreFacts);
    const expression = computeExpression('repeat', diff, false);

    const repeatDemeanor =
      resolvedPanelMode === 'panel'
        ? prevActiveSpeaker === 'external'
          ? { internal: 'observing', external: 'taking_over' }
          : { internal: 'chairing', external: 'observing' }
        : getInitialPanelDemeanor(resolvedPanelMode);

    return {
      sessionState: nextState,
      examinerMessage: {
        text: offline.text,
        move: 'repeat',
        moveLabel: MOVE_META.repeat.label,
        assessment: 'repeat',
        expression,
        stressDelta,
        exhibitHighlight: offline.exhibitHighlight,
        shouldConclude: false,
        activeSpeaker: speakerMeta.activeSpeaker,
        speakerName: speakerMeta.speakerName,
        speakerTitle: speakerMeta.speakerTitle,
        speakerInstitution: speakerMeta.speakerInstitution,
        voiceProfile: speakerMeta.voiceProfile,
        panelDemeanor: repeatDemeanor,
        handoffType: 'none',
        handoffNote: null,
        phase: prevPhase,
        phaseLabel: PHASE_META[prevPhase].label,
        adaptivePolicy: nextState.adaptivePolicy,
        redFlagTriggered: null,
      },
      telemetry: {
        stressIndex: nextState.stressIndex,
        ladderLevel: nextState.ladderLevel,
        turnCount: nextState.turnCount,
        maxTurns: nextState.maxTurns,
        factCoveragePct,
        phase: prevPhase,
        phaseLabel: PHASE_META[prevPhase].label,
        thetaEstimate: nextState.thetaEstimate,
        borderlineStatus: nextState.borderlineStatus,
        activeSpeaker: speakerMeta.activeSpeaker,
        adaptivePolicy: nextState.adaptivePolicy,
        redFlagsCount: nextState.redFlagsTriggered.length,
        competenciesLive: nextState.competenciesLive,
      },
      externalExaminer: normalizedExternal,
      panelMode: resolvedPanelMode,
      engineMode: 'offline',
    };
  }

  // 2. Record response time & student turn
  const numericRespTime = Number(responseTimeSec);
  if (Number.isFinite(numericRespTime) && numericRespTime > 0 && numericRespTime < 600) {
    nextState.responseTimesSec.push(Math.round(numericRespTime * 10) / 10);
  }

  const lastExaminerTurn = [...nextState.turns].reverse().find((t) => t.role === 'examiner') || null;
  const activeRules = assembleRedFlagRulePool({
    slide,
    department: lecturer.department,
    externalExaminer: normalizedExternal,
  });

  if (!isForceConclude) {
    nextState.turnCount += 1;
  }

  // 3. Layer 1 Negation-Aware Red-Flag Gate (§5.1)
  const layer1RedFlag = isForceConclude
    ? { triggered: null, safetyAwarenessBonus: false, negatedSafetyRule: null }
    : detectRedFlag({
        studentAnswer: cleanStudentText,
        slide,
        department: lecturer.department,
        externalExaminer: normalizedExternal,
        previousExaminerQuestion: lastExaminerTurn?.text || '',
      });

  // 4. Evaluate immediate recovery if awaiting recovery from previous turn's Red Flag (§5.3)
  let redFlagRecoveredThisTurn = false;
  if (!isForceConclude && nextState.awaitingRedFlagRecovery) {
    const pendingIdx = [...nextState.redFlagsTriggered]
      .reverse()
      .findIndex((rf) => rf.id === nextState.awaitingRedFlagRecovery && rf.status === 'pending_recovery');
    if (pendingIdx !== -1) {
      const actualIdx = nextState.redFlagsTriggered.length - 1 - pendingIdx;
      const pendingEvent = nextState.redFlagsTriggered[actualIdx];
      const rec = evaluateRedFlagRecovery({
        studentAnswer: cleanStudentText,
        pendingFlagEvent: pendingEvent,
        assessment: pre.assessment,
        currentRedFlagResult: layer1RedFlag,
      });
      if (rec.checked) {
        nextState.redFlagsTriggered[actualIdx] = {
          ...pendingEvent,
          status: rec.status,
          recovered: rec.recovered,
          recoveryTurnNumber: nextState.turnCount,
        };
        redFlagRecoveredThisTurn = rec.recovered;
      }
    }
    nextState.awaitingRedFlagRecovery = null;
  }

  // Record any newly triggered Layer 1 Red Flag
  let activeRedFlagTriggered = null;
  if (layer1RedFlag.triggered) {
    const rf = layer1RedFlag.triggered;
    const quote =
      cleanStudentText.length > 180 ? `${cleanStudentText.slice(0, 177)}...` : cleanStudentText;
    activeRedFlagTriggered = {
      id: rf.id,
      label: rf.label,
      severity: rf.severity,
      turnNumber: nextState.turnCount,
      turnIndex: nextState.turnCount,
      studentQuote: quote,
      status: 'pending_recovery',
      recovered: false,
      clinicalConsequence: rf.clinicalConsequence || rf.label,
      counterQuestion: rf.counterQuestion,
      correctionNote: rf.correctionNote,
    };
    nextState.redFlagsTriggered.push(activeRedFlagTriggered);
    nextState.awaitingRedFlagRecovery = rf.id;
  }

  // Provisional assessment — a patient-killer error cannot be assessed as correct
  const preAssessment = isForceConclude
    ? 'correct_deep'
    : activeRedFlagTriggered
      ? 'wrong_direction'
      : pre.assessment;

  // 5. Per-turn complementary fact accumulation via factEvidenceMap (§6.2 Step 7)
  const prevCoveredCount = nextState.coveredFactIndices.length;
  const evAcc = accumulateFactEvidence(
    nextState.factEvidenceMap,
    pre.match,
    preAssessment,
    slide,
    { existingCoveredIndices: nextState.coveredFactIndices }
  );
  nextState.factEvidenceMap = evAcc.factEvidenceMap;
  nextState.coveredFactIndices = evAcc.defendedIndices;
  nextState.partialFactIndices = evAcc.partialIndices;

  const trapSet = new Set(nextState.testedTrapIndices);
  const formulaSet = new Set(nextState.formulasMentioned);
  if (preAssessment !== 'wrong_direction' && !activeRedFlagTriggered) {
    for (const idx of pre.match.matchedTraps) trapSet.add(idx);
    for (const f of pre.match.matchedFormulas) formulaSet.add(f);
  }
  nextState.testedTrapIndices = Array.from(trapSet).sort((a, b) => a - b);
  nextState.formulasMentioned = Array.from(formulaSet);

  const newlyDefendedCount = Math.max(0, nextState.coveredFactIndices.length - prevCoveredCount);

  // Record student turn in transcript
  if (!isForceConclude) {
    nextState.turns.push({
      index: nextState.turnCount,
      role: 'student',
      text: cleanStudentText,
      responseTimeSec: Number.isFinite(numericRespTime) ? Math.round(numericRespTime * 10) / 10 : undefined,
      matchedFactIndices: pre.match.defendedFacts,
      mentionedFactIndices: pre.match.mentionedFacts,
      redFlagId: activeRedFlagTriggered?.id || null,
      timestamp: now,
    });
  }

  // 6. Update streaks (before speaker/policy computation)
  if (!isForceConclude) {
    if (preAssessment === 'correct_deep' && !activeRedFlagTriggered) {
      nextState.deepStreak += 1;
      nextState.struggleStreak = 0;
      nextState.surfaceStreak = 0;
    } else if (preAssessment === 'correct_surface') {
      nextState.deepStreak = 0;
      nextState.struggleStreak = 0;
      nextState.surfaceStreak += 1;
    } else if (preAssessment === 'wrong_direction' || preAssessment === 'dont_know') {
      nextState.deepStreak = 0;
      nextState.struggleStreak += 1;
      nextState.surfaceStreak = 0;
    } else if (preAssessment === 'begs_for_answer') {
      nextState.deepStreak = 0;
      nextState.struggleStreak += 1;
      nextState.surfaceStreak = 0;
    } else {
      nextState.deepStreak = 0;
      nextState.struggleStreak = 0;
      nextState.surfaceStreak = 0;
    }

    if (preAssessment === 'dont_know' || preAssessment === 'begs_for_answer') {
      nextState.hesitationCount += 1;
    }

    const primaryFact = pre.match.defendedFacts[0] ?? pre.match.mentionedFacts[0] ?? null;
    if (primaryFact !== null && primaryFact === nextState.lastPrimaryFactIdx) {
      nextState.sameFactClusterTurns += 1;
    } else {
      nextState.sameFactClusterTurns = 0;
      nextState.lastPrimaryFactIdx = primaryFact;
    }
  }

  // 7. Compute live thetaEstimate & 5-domain competenciesLive (§4.1 & §4.2)
  const thetaUpdate = isForceConclude
    ? { thetaEstimate: prevTheta, turnTargetScore: prevTheta, alpha: 0 }
    : computeThetaUpdate({
        prevTheta,
        turnNumber: nextState.turnCount,
        assessment: preAssessment,
        newlyDefendedCount,
        matchedTrapsCount: pre.match.matchedTraps.length,
        matchedFormulasCount: pre.match.matchedFormulas.length,
        phase: prevPhase,
        hasStructuredInspection: pre.match.hasStructuredInspection,
        hasClassificationStructure: pre.match.hasClassificationStructure,
        redFlagRecoveredThisTurn,
        redFlagTriggered: activeRedFlagTriggered,
        wordCount: pre.match.wordCount,
        responseTimeSec: numericRespTime,
        difficulty: diff,
      });

  nextState.thetaEstimate = thetaUpdate.thetaEstimate;
  nextState.borderlineStatus = computeBorderlineStatus({
    thetaEstimate: nextState.thetaEstimate,
    redFlagsTriggered: nextState.redFlagsTriggered,
    deepStreak: nextState.deepStreak,
  });

  if (!isForceConclude) {
    const prevAvgScore =
      nextState.vivaArcTrajectory.length > 0
        ? nextState.vivaArcTrajectory.reduce(
            (s, pt) => s + (BASE_ASSESSMENT_SCORE[pt.assessment] ?? 50),
            0
          ) / nextState.vivaArcTrajectory.length
        : prevTheta;

    nextState.competenciesLive = updateCompetenciesLive({
      prev: nextState.competenciesLive,
      slide,
      coveredCount: nextState.coveredFactIndices.length,
      partialCount: nextState.partialFactIndices.length,
      formulasCount: nextState.formulasMentioned.length,
      trapsCount: nextState.testedTrapIndices.length,
      assessment: preAssessment,
      hasMechanism: pre.match.hasMechanism,
      hasPolarityContradiction: pre.match.hasPolarityContradiction,
      hasStructuredInspection: pre.match.hasStructuredInspection,
      hasClassificationStructure: pre.match.hasClassificationStructure,
      turnNumber: nextState.turnCount,
      maxTurns: nextState.maxTurns,
      phase: prevPhase,
      wordCount: pre.match.wordCount,
      responseTimeSec: numericRespTime,
      redFlagTriggered: activeRedFlagTriggered,
      redFlagRecoveredThisTurn,
      safetyAwarenessBonus: layer1RedFlag.safetyAwarenessBonus,
      lastMove: nextState.lastMove,
      surfaceStreak: nextState.surfaceStreak,
      prevAverageTurnScore: prevAvgScore,
    });
  }

  // 8. Early-Mastery Closure Guard (§4.3)
  const provisionalCoveragePct = computeFactCoveragePct(nextState.coveredFactIndices, slide.coreFacts);
  const hitMaxTurns = nextState.turnCount >= nextState.maxTurns;
  const earlyMasteryReady = evaluateEarlyMasteryClosure({
    difficulty: diff,
    panelMode: resolvedPanelMode,
    turnCount: nextState.turnCount,
    defendedCoveragePct: provisionalCoveragePct,
    thetaEstimate: nextState.thetaEstimate,
    redFlagsTriggered: nextState.redFlagsTriggered,
    hasEnteredPhase3: nextState.hasEnteredPhase3,
    externalTurnCount: nextState.externalTurnCount,
    assessment: preAssessment,
  });

  let shouldConclude = Boolean(isForceConclude || hitMaxTurns || earlyMasteryReady);

  // If concluding on a pending_recovery flag (e.g. maxTurns reached right after red flag), mark unrecovered
  if (shouldConclude && nextState.awaitingRedFlagRecovery) {
    for (const rf of nextState.redFlagsTriggered) {
      if (rf.status === 'pending_recovery') {
        rf.status = 'unrecovered';
        rf.recovered = false;
      }
    }
    nextState.awaitingRedFlagRecovery = null;
  }

  // 9. Speaker Handoff State Machine (P0..P6), 4-Phase Arc, and Adaptive Policy (§3.4, §4.3, §4.4)
  const transition = computeSpeakerTransition({
    panelMode: resolvedPanelMode,
    currentSpeaker: prevActiveSpeaker,
    externalTurnCount: nextState.externalTurnCount,
    externalConsecutiveTurns: nextState.externalConsecutiveTurns,
    redFlagTriggered: activeRedFlagTriggered,
    shouldConclude,
    awaitingRedFlagRecovery: Boolean(nextState.awaitingRedFlagRecovery),
    thetaEstimate: nextState.thetaEstimate,
    deepStreak: nextState.deepStreak,
    hesitationCount: nextState.hesitationCount,
    struggleStreak: nextState.struggleStreak,
    turnCount: nextState.turnCount,
    maxTurns: nextState.maxTurns,
    difficulty: diff,
  });

  let nextSpeaker = transition.nextSpeaker;
  if (nextSpeaker === 'external' && !normalizedExternal) {
    nextSpeaker = 'internal';
  }
  let handoffType = transition.handoffType;
  let handoffNote = transition.handoffNote;
  let panelDemeanor = transition.panelDemeanor;

  const nextPhase = computeNextPhase({
    currentPhase: prevPhase,
    turnCount: nextState.turnCount,
    maxTurns: nextState.maxTurns,
    difficulty: diff,
    shouldConclude,
    redFlagTriggered: activeRedFlagTriggered,
    handoffType,
    nextSpeaker,
    panelMode: resolvedPanelMode,
  });

  if (nextPhase === 'phase3_external_pivot' || nextSpeaker === 'external') {
    nextState.hasEnteredPhase3 = true;
  }

  const adaptivePolicy = computeAdaptivePolicy({
    redFlagTriggered: activeRedFlagTriggered,
    awaitingRedFlagRecovery: Boolean(nextState.awaitingRedFlagRecovery),
    thetaEstimate: nextState.thetaEstimate,
    deepStreak: nextState.deepStreak,
    difficulty: diff,
    assessment: preAssessment,
    hesitationCount: nextState.hesitationCount,
    struggleStreak: nextState.struggleStreak,
    wordCount: pre.match.wordCount,
    hasMechanism: pre.match.hasMechanism,
    sameFactClusterTurns: nextState.sameFactClusterTurns,
    phase: nextPhase,
    turnCount: nextState.turnCount,
    formulasMentionedCount: nextState.formulasMentioned.length,
    slide,
  });

  nextState.activeSpeaker = nextSpeaker;
  nextState.phase = nextPhase;
  nextState.phaseLabel = PHASE_META[nextPhase].label;
  nextState.adaptivePolicy = adaptivePolicy;

  if (nextSpeaker === 'external') {
    nextState.externalTurnCount += 1;
    nextState.externalConsecutiveTurns =
      prevActiveSpeaker === 'external' ? nextState.externalConsecutiveTurns + 1 : 1;
  } else {
    nextState.externalConsecutiveTurns = 0;
  }

  // 10. Prepare bulletproof Offline v2 fallback (used directly offline, or as guardrail for Gemini)
  const offlineFallback = buildOfflineV2Response({
    lecturer,
    externalExaminer: normalizedExternal,
    slide,
    difficulty: diff,
    assessment: preAssessment,
    match: pre.match,
    sessionState: nextState,
    shouldConclude,
    activeSpeaker: nextSpeaker,
    handoffType,
    phase: nextPhase,
    prevPhase,
    adaptivePolicy,
    redFlagTriggered: activeRedFlagTriggered,
    panelMode: resolvedPanelMode,
  });

  let finalAssessment = preAssessment;
  let finalMove = offlineFallback.move;
  let finalText = offlineFallback.text;
  let finalExpression = computeExpression(finalAssessment, diff, shouldConclude, {
    redFlagTriggered: activeRedFlagTriggered,
    adaptivePolicy,
  });
  let finalExhibitHighlight = offlineFallback.exhibitHighlight;
  let engineMode = 'offline';

  // 11. Optional Gemini 2.5 Flash Live Socratic Engine (with Layer 2 Semantic Red-Flag Verification)
  const effectiveKey = resolveApiKey(apiKey);
  if (effectiveKey && !isForceConclude) {
    try {
      const systemInstruction = buildGeminiSystemInstruction({
        lecturer,
        externalExaminer: normalizedExternal,
        activeSpeaker: nextSpeaker,
        panelMode: resolvedPanelMode,
        difficulty: diff,
      });
      const prompt = buildGeminiTurnPrompt({
        slide,
        lecturer,
        externalExaminer: normalizedExternal,
        sessionState: nextState,
        studentAnswer: cleanStudentText,
        preClassification: pre,
        shouldConclude,
        difficulty: diff,
        panelMode: resolvedPanelMode,
        activeSpeaker: nextSpeaker,
        handoffType,
        handoffNote,
        phase: nextPhase,
        adaptivePolicy,
        redFlagTriggered: activeRedFlagTriggered,
        activeRules,
      });

      const aiRes = await generateStructuredSocraticJSON({
        apiKey: effectiveKey,
        systemInstruction,
        prompt,
        temperature: diff === 'impossible' ? 0.72 : 0.62,
        maxOutputTokens: 440,
        thinkingBudget: 0,
        timeoutMs: 18000,
      });

      if (aiRes && typeof aiRes.text === 'string' && aiRes.text.trim()) {
        // Layer 2 Semantic Red-Flag Detection (if Layer 1 didn't already fire & candidate didn't safely negate)
        if (
          !activeRedFlagTriggered &&
          !layer1RedFlag.safetyAwarenessBonus &&
          aiRes.redFlagDetected &&
          typeof aiRes.redFlagDetected === 'object' &&
          aiRes.redFlagDetected.label
        ) {
          const sev = ['fatal', 'critical', 'major'].includes(String(aiRes.redFlagDetected.severity).toLowerCase())
            ? String(aiRes.redFlagDetected.severity).toLowerCase()
            : 'major';
          const quote =
            cleanStudentText.length > 180 ? `${cleanStudentText.slice(0, 177)}...` : cleanStudentText;
          activeRedFlagTriggered = {
            id: String(aiRes.redFlagDetected.id || `rf-semantic-${nextState.turnCount}`).trim(),
            label: String(aiRes.redFlagDetected.label).trim(),
            severity: sev,
            turnNumber: nextState.turnCount,
            turnIndex: nextState.turnCount,
            studentQuote: quote,
            status: shouldConclude ? 'unrecovered' : 'pending_recovery',
            recovered: false,
            clinicalConsequence: String(aiRes.redFlagDetected.clinicalConsequence || aiRes.redFlagDetected.label).trim(),
            correctionNote: String(aiRes.redFlagDetected.clinicalConsequence || aiRes.redFlagDetected.label).trim(),
          };
          nextState.redFlagsTriggered.push(activeRedFlagTriggered);
          if (!shouldConclude) {
            nextState.awaitingRedFlagRecovery = activeRedFlagTriggered.id;
          }
          nextState.adaptivePolicy = 'red_flag_challenge';
          nextState.competenciesLive.clinicalSafety = Math.max(
            0,
            nextState.competenciesLive.clinicalSafety - (sev === 'fatal' ? 30 : 15)
          );
          const rfTheta = computeThetaUpdate({
            prevTheta,
            turnNumber: nextState.turnCount,
            assessment: 'wrong_direction',
            redFlagTriggered: activeRedFlagTriggered,
            difficulty: diff,
          });
          nextState.thetaEstimate = rfTheta.thetaEstimate;
          nextState.borderlineStatus = computeBorderlineStatus({
            thetaEstimate: nextState.thetaEstimate,
            redFlagsTriggered: nextState.redFlagsTriggered,
            deepStreak: 0,
          });
        }

        const validAssessments = new Set([
          'correct_deep',
          'correct_surface',
          'partial',
          'wrong_direction',
          'dont_know',
          'begs_for_answer',
        ]);
        if (activeRedFlagTriggered) {
          finalAssessment = 'wrong_direction';
        } else if (pre.assessment === 'begs_for_answer' || pre.assessment === 'dont_know') {
          finalAssessment = pre.assessment;
        } else if (validAssessments.has(aiRes.assessment)) {
          finalAssessment = aiRes.assessment;
        }

        // Merge LLM-verified fact coverage (bounded & never bypassing polarity errors)
        if (Array.isArray(aiRes.matchedFactIndices) && !activeRedFlagTriggered) {
          const merged = accumulateFactEvidence(
            nextState.factEvidenceMap,
            pre.match,
            finalAssessment,
            slide,
            {
              existingCoveredIndices: nextState.coveredFactIndices,
              geminiMatchedIndices: aiRes.matchedFactIndices,
            }
          );
          nextState.factEvidenceMap = merged.factEvidenceMap;
          nextState.coveredFactIndices = merged.defendedIndices;
          nextState.partialFactIndices = merged.partialIndices;
        }

        const aiWantsConclude =
          Boolean(aiRes.shouldConclude) &&
          nextState.hasEnteredPhase3 &&
          nextState.turnCount >= Math.max(5, nextState.maxTurns - 1);
        shouldConclude = Boolean(shouldConclude || (diff !== 'impossible' && aiWantsConclude));

        const validMoves = new Set(Object.keys(MOVE_META));
        if (shouldConclude) {
          finalMove = 'summarize';
        } else if (activeRedFlagTriggered) {
          finalMove = 'counter';
        } else if (finalAssessment === 'begs_for_answer') {
          finalMove = 'redirect';
        } else if (finalAssessment === 'dont_know') {
          finalMove = difficulty === 'impossible' ? 'probing' : 'simplify';
        } else if (finalAssessment === 'wrong_direction') {
          finalMove = 'counter';
        } else if (validMoves.has(aiRes.move) && aiRes.move !== 'opening' && aiRes.move !== 'repeat') {
          finalMove = aiRes.move;
        }

        const sanitized = sanitizeExaminerResponse(aiRes.text, {
          isOpening: false,
          shouldConclude,
          fallbackText: offlineFallback.text,
        });
        finalText = sanitized.text;

        if (activeRedFlagTriggered) {
          finalExpression = 'stern';
        } else if (VALID_EXPRESSIONS.has(aiRes.expression)) {
          finalExpression = aiRes.expression;
        } else {
          finalExpression = computeExpression(finalAssessment, diff, shouldConclude, {
            redFlagTriggered: activeRedFlagTriggered,
            adaptivePolicy: nextState.adaptivePolicy,
          });
        }

        finalExhibitHighlight = pickExhibitHighlight(
          slide,
          finalText,
          aiRes.exhibitHighlight,
          nextState.turnCount
        );
        engineMode = 'gemini';
      }
    } catch {
      const sanitized = sanitizeExaminerResponse(offlineFallback.text, {
        isOpening: false,
        shouldConclude,
        fallbackText: offlineFallback.text,
      });
      finalText = sanitized.text;
    }
  } else {
    const sanitized = sanitizeExaminerResponse(offlineFallback.text, {
      isOpening: false,
      shouldConclude,
      fallbackText: offlineFallback.text,
    });
    finalText = sanitized.text;
    if (offlineFallback.usedKey) {
      nextState.usedLadderKeys.push(offlineFallback.usedKey);
    }
    if (Number.isInteger(offlineFallback.usedExternalProbeIdx)) {
      nextState.usedExternalProbeIndices.push(offlineFallback.usedExternalProbeIdx);
    }
  }

  // 12. Update hesitation, stress, ladder, and trajectory telemetry
  if (!isForceConclude) {
    if (finalAssessment === 'dont_know') nextState.dontKnowCount += 1;
    if (finalAssessment === 'begs_for_answer') nextState.beggedCount += 1;
  }

  let stressDelta = cfg.stressDelta[finalAssessment] ?? 4;
  if (activeRedFlagTriggered) {
    stressDelta += activeRedFlagTriggered.severity === 'fatal' ? 18 : 12;
  }
  if (Number.isFinite(numericRespTime) && numericRespTime > 22) {
    stressDelta += diff === 'impossible' ? 6 : 3;
  }
  if (shouldConclude && !activeRedFlagTriggered) {
    stressDelta = Math.min(stressDelta, 0);
  }

  nextState.stressIndex = Math.min(100, Math.max(10, Math.round(nextState.stressIndex + stressDelta)));
  nextState.peakStressIndex = Math.max(nextState.peakStressIndex, nextState.stressIndex);

  const moveInfo = MOVE_META[finalMove] || MOVE_META.probing;
  // Adaptive ladder level: rescue_spiral can step DOWN, unlike v1 monotonic lock
  const targetLadderLevel =
    nextState.adaptivePolicy === 'rescue_spiral' && finalMove === 'simplify'
      ? Math.max(1, nextState.ladderLevel - 1)
      : finalMove === 'redirect'
        ? Math.max(1, nextState.ladderLevel)
        : Math.max(nextState.ladderLevel, moveInfo.ladderLevel);

  nextState.ladderLevel = shouldConclude ? 6 : Math.min(6, targetLadderLevel);
  nextState.lastMove = finalMove;
  nextState.concluded = shouldConclude;

  const speakerMeta = resolveActiveSpeakerMeta({
    activeSpeaker: nextSpeaker,
    lecturer,
    externalExaminer: normalizedExternal,
    externalVoiceProfile,
  });

  if (!isForceConclude) {
    nextState.vivaArcTrajectory.push({
      turnNumber: nextState.turnCount,
      turn: nextState.turnCount,
      phase: prevPhase,
      phaseLabel: PHASE_META[prevPhase].label,
      activeSpeaker: prevActiveSpeaker,
      speaker: prevActiveSpeaker,
      speakerName: lastExaminerTurn?.speakerName || lecturer.name,
      move: lastExaminerTurn?.move || 'opening',
      assessment: finalAssessment,
      thetaBefore: prevTheta,
      thetaAfter: nextState.thetaEstimate,
      theta: nextState.thetaEstimate,
      stressIndex: nextState.stressIndex,
      redFlagId: activeRedFlagTriggered?.id || null,
      redFlag: Boolean(activeRedFlagTriggered),
    });
  }

  nextState.turns.push({
    index: nextState.turnCount,
    role: 'examiner',
    text: finalText,
    move: finalMove,
    moveLabel: moveInfo.label,
    assessment: finalAssessment,
    expression: finalExpression,
    exhibitHighlight: finalExhibitHighlight,
    timestamp: new Date().toISOString(),
    activeSpeaker: speakerMeta.activeSpeaker,
    speakerName: speakerMeta.speakerName,
    phase: nextState.phase,
    thetaAfter: nextState.thetaEstimate,
    redFlagId: activeRedFlagTriggered?.id || null,
  });

  const factCoveragePct = computeFactCoveragePct(nextState.coveredFactIndices, slide.coreFacts);
  const redFlagSummary = activeRedFlagTriggered
    ? {
        id: activeRedFlagTriggered.id,
        label: activeRedFlagTriggered.label,
        severity: activeRedFlagTriggered.severity,
        turnNumber: activeRedFlagTriggered.turnNumber,
        turnIndex: activeRedFlagTriggered.turnIndex,
        status: activeRedFlagTriggered.status,
      }
    : null;

  return {
    sessionState: nextState,
    examinerMessage: {
      text: finalText,
      move: finalMove,
      moveLabel: moveInfo.label,
      assessment: finalAssessment,
      expression: finalExpression,
      stressDelta,
      exhibitHighlight: finalExhibitHighlight,
      shouldConclude,
      activeSpeaker: speakerMeta.activeSpeaker,
      speakerName: speakerMeta.speakerName,
      speakerTitle: speakerMeta.speakerTitle,
      speakerInstitution: speakerMeta.speakerInstitution,
      voiceProfile: speakerMeta.voiceProfile,
      panelDemeanor,
      handoffType,
      handoffNote,
      phase: nextState.phase,
      phaseLabel: nextState.phaseLabel,
      adaptivePolicy: nextState.adaptivePolicy,
      redFlagTriggered: redFlagSummary,
    },
    telemetry: {
      stressIndex: nextState.stressIndex,
      ladderLevel: nextState.ladderLevel,
      turnCount: nextState.turnCount,
      maxTurns: nextState.maxTurns,
      factCoveragePct,
      phase: nextState.phase,
      phaseLabel: nextState.phaseLabel,
      thetaEstimate: nextState.thetaEstimate,
      borderlineStatus: nextState.borderlineStatus,
      activeSpeaker: speakerMeta.activeSpeaker,
      adaptivePolicy: nextState.adaptivePolicy,
      redFlagsCount: nextState.redFlagsTriggered.length,
      competenciesLive: nextState.competenciesLive,
    },
    externalExaminer: normalizedExternal,
    panelMode: resolvedPanelMode,
    engineMode,
  };
}

export function computeFactCoveragePct(coveredIndices, coreFacts) {
  const total = Array.isArray(coreFacts) ? coreFacts.length : 0;
  if (total === 0) return 0;
  const uniqueCount = new Set(coveredIndices || []).size;
  return Math.min(100, Math.round((uniqueCount / total) * 100));
}
