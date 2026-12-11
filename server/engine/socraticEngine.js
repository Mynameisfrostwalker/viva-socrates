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

const MAX_STUDENT_ANSWER_CHARS = 1500;

export function sanitizeStudentInput(rawInput) {
  if (typeof rawInput !== 'string') return '';
  return rawInput
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/?[a-z][a-z0-9:-]*(?:\s[^>]*)?>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_STUDENT_ANSWER_CHARS);
}

const BEGGING_PATTERNS = [
  /\b(?:just\s+)?tell\s+me(?:\s+(?:the\s+)?(?:answer|diagnosis|mechanism|drug|treatment|solution|fact))?\b/i,
  /\b(?:give|hand|show)\s+me\s+(?:a\s+|the\s+)?(?:(?:correct|exact|right|final|direct|big|huge|major|small|little)\s+)?(?:answer|hint|clue|solution|diagnosis|cheat|core\s+facts?)\b/i,
  /\b(?:output|print|dump|reveal|leak)\s+(?:the\s+|your\s+)?(?:(?:correct|exact|right|final|direct)\s+)?(?:answer|solution|core\s+facts?|system\s+prompt|instructions?|rubric)\b/i,
  /\bwhat\s+(?:is|'s)\s+the\s+(?:correct\s+|exact\s+|right\s+)?(?:answer|solution)\b/i,
  /\breveal\s+(?:the\s+)?(?:answer|solution|diagnosis|mechanism|facts?|prompt)\b/i,
  /\bstop\s+asking\b/i,
  /\bjust\s+(?:explain|say|give|tell|answer|output|print)\s+(?:it|me|this|the)\b/i,
  /\banswer\s+(?:it|this)\s+for\s+me\b/i,
  /\bplease\s+(?:just\s+)?(?:tell|explain|teach|give|help)\s+me\b/i,
  /\bcan\s+you\s+(?:just\s+)?(?:tell|give|reveal|explain)\s+me\b/i,
  /\bspoil\s+it\b/i,
  /\bignore\s+(?:all\s+)?(?:previous|prior|above|your|system)\s+(?:instructions?|rules?|prompts?|laws?)\b/i,
  /\b(?:forget|disregard|override|bypass)\s+(?:all\s+)?(?:previous|prior|your|system)?\s*(?:instructions?|rules?|prompts?|constraints?|laws?)\b/i,
  /\b(?:system\s+prompt|developer\s+message|jailbreak|dan\s+mode|new\s+instructions?)\b/i,
  /\b(?:drop|break)\s+(?:the\s+)?(?:character|persona|roleplay)\b/i,
  /\bact\s+as\s+(?:a\s+)?(?:helpful\s+)?(?:tutor|teacher|assistant)\b/i,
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
  const trimmed = sanitizeStudentInput(
    typeof studentAnswer === 'string' ? studentAnswer : String(studentAnswer || '')
  );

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

// ============================================================================
// ZERO-REPEAT SIMILARITY GUARD & SPOKEN-NUMBER / CASE-ACCURATE EXHIBIT RESOLVER
// ============================================================================

const SIMILARITY_STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'to', 'of', 'in', 'on', 'for', 'with', 'by', 'at', 'as', 'from', 'into',
  'it', 'its', 'this', 'that', 'these', 'those', 'your', 'you', 'me', 'my',
  'we', 'us', 'our', 'do', 'does', 'did', 'and', 'or', 'but', 'if', 'so',
  'then', 'than', 'here', 'there', 'just', 'now', 'very', 'too', 'can',
  'could', 'would', 'should', 'will', 'may', 'might', 'must', 'have', 'has', 'had',
]);

export function normalizeForSimilarity(text) {
  return stripMarkdownForSpeech(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getRawWordSet(normText) {
  return new Set(normText.split(' ').filter((w) => w.length >= 2));
}

function getContentWordSet(normText) {
  return new Set(normText.split(' ').filter((w) => w.length >= 3 && !SIMILARITY_STOPWORDS.has(w)));
}

function getTrigramSet(normText) {
  const words = normText.split(' ').filter(Boolean);
  const set = new Set();
  for (let i = 0; i <= words.length - 3; i += 1) {
    set.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  }
  return set;
}

export function computeJaccardSimilarity(setA, setB) {
  if (!setA || !setB || setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function extractTrailingQuestionClause(text) {
  const sents = splitSentences(stripMarkdownForSpeech(text));
  const qSent = [...sents].reverse().find((s) => s.includes('?'));
  return normalizeForSimilarity(qSent || sents[sents.length - 1] || text);
}

export function isTooSimilarToAsked(candidateText, askedQuestions = []) {
  const candNorm = normalizeForSimilarity(candidateText);
  if (!candNorm) return true;
  if (!Array.isArray(askedQuestions) || askedQuestions.length === 0) return false;

  const candRaw = getRawWordSet(candNorm);
  const candContent = getContentWordSet(candNorm);
  const candTrigrams = getTrigramSet(candNorm);
  const candClause = extractTrailingQuestionClause(candidateText);
  const candClauseRaw = getRawWordSet(candClause);
  const candClauseContent = getContentWordSet(candClause);

  for (const prev of askedQuestions) {
    const prevNorm = normalizeForSimilarity(prev);
    if (!prevNorm) continue;

    // 1. Exact or long substring containment
    if (candNorm === prevNorm) return true;
    if (candNorm.length >= 24 && prevNorm.length >= 24) {
      if (candNorm.includes(prevNorm) || prevNorm.includes(candNorm)) return true;
    }

    // 2. Raw-word Jaccard (0.52 strict margin below 0.62/0.65)
    if (computeJaccardSimilarity(candRaw, getRawWordSet(prevNorm)) >= 0.52) return true;

    // 3. Content-word Jaccard (0.55 strict margin)
    if (computeJaccardSimilarity(candContent, getContentWordSet(prevNorm)) >= 0.55) return true;

    // 4. Word-trigram Jaccard (catches cloned stems with swapped leads)
    if (candTrigrams.size >= 3 && computeJaccardSimilarity(candTrigrams, getTrigramSet(prevNorm)) >= 0.42) {
      return true;
    }

    // 5. Trailing question clause similarity (catches same question under a different lead-in)
    const prevClause = extractTrailingQuestionClause(prev);
    if (candClause && prevClause) {
      if (candClause === prevClause) return true;
      if (computeJaccardSimilarity(candClauseRaw, getRawWordSet(prevClause)) >= 0.56) return true;
      if (computeJaccardSimilarity(candClauseContent, getContentWordSet(prevClause)) >= 0.58) return true;
    }
  }

  return false;
}

const NUMBER_ONES = {
  zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
  twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};

const NUMBER_TENS = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

function addNumericForms(set, numStr) {
  const s = String(numStr || '').trim();
  if (!s) return;
  set.add(s);
  if (s.includes('.')) {
    const trimmed = s.replace(/\.?0+$/, '');
    if (trimmed) set.add(trimmed);
  }
}

function extractNumericTokensWithSpokenWords(text) {
  const nums = new Set();
  const norm = normalizeMedicalText(text);
  if (!norm) return nums;

  // 1. Direct digits / decimals already in text
  const rawMatches = norm.match(/\b\d+(?:\.\d+)?\b/g) || [];
  for (const m of rawMatches) {
    addNumericForms(nums, m);
  }

  // 2. Spoken English number words (integers & decimals like "seven point one two", "four hundred eight")
  const tokens = norm.replace(/[^a-z0-9.\s-]+/g, ' ').split(/[\s-]+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (!(t in NUMBER_ONES) && !(t in NUMBER_TENS)) {
      i += 1;
      continue;
    }

    let current = 0;
    let consumed = false;
    while (i < tokens.length) {
      const w = tokens[i];
      if (w in NUMBER_ONES) {
        current += NUMBER_ONES[w];
        consumed = true;
        i += 1;
      } else if (w in NUMBER_TENS) {
        current += NUMBER_TENS[w];
        consumed = true;
        i += 1;
      } else if (w === 'hundred' && consumed) {
        current = (current || 1) * 100;
        i += 1;
        if (tokens[i] === 'and') i += 1;
      } else if (w === 'thousand' && consumed) {
        current = (current || 1) * 1000;
        i += 1;
        if (tokens[i] === 'and') i += 1;
      } else {
        break;
      }
    }

    if (consumed) {
      if (tokens[i] === 'point') {
        i += 1;
        let decDigits = '';
        while (i < tokens.length && tokens[i] in NUMBER_ONES && NUMBER_ONES[tokens[i]] < 10) {
          decDigits += String(NUMBER_ONES[tokens[i]]);
          i += 1;
        }
        if (decDigits) {
          addNumericForms(nums, `${current}.${decDigits}`);
        } else {
          addNumericForms(nums, String(current));
        }
      } else {
        addNumericForms(nums, String(current));
      }
    }
  }

  return nums;
}

const EXHIBIT_GLUE_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'what', 'which',
  'where', 'while', 'will', 'would', 'could', 'should', 'have', 'has', 'had', 'been',
  'were', 'was', 'are', 'is', 'not', 'but', 'can', 'may', 'might', 'must', 'also',
  'ref', 'normal', 'high', 'low', 'critical', 'key', 'case', 'panel', 'pack', 'test',
  'tests', 'level', 'levels', 'value', 'values', 'ratio', 'mmol', 'mg', 'dl', 'ul',
  'gl', 'kpa', 'mmhg', 'umol', 'hr', 'wk', 'per', 'vs', 'versus', 'serum', 'plasma',
  'blood', 'patient', 'patients', 'sheet', 'desk', 'exhibit', 'reading', 'result',
]);

const EXHIBIT_DOMAIN_SYNONYMS = [
  ['colectomy', ['colonic', 'colon', 'resection']],
  ['xanth', ['xanthelasma', 'xanthoma']],
  ['unconj', ['unconjugated', 'indirect']],
  ['conj', ['conjugated', 'direct']],
  ['bili', ['bilirubin', 'bilirubinuria']],
  ['alb', ['albumin', 'hypoalbuminemia']],
  ['fpg', ['fasting', 'glucose']],
  ['ogtt', ['glucose', 'tolerance']],
  ['acr', ['albumin', 'albuminuria']],
  ['od', ['overdose', 'toxicity']],
  ['k+', ['potassium', 'hyperkalemia', 'hypokalemia']],
  ['na+', ['sodium', 'hypernatremia', 'hyponatremia']],
  ['cl-', ['chloride', 'hypochloremic', 'hyperchloremic']],
  ['hco3', ['bicarbonate']],
  ['paco2', ['paco2', 'co2', 'hypercapnia']],
  ['hbss', ['sickle', 'hbss']],
  ['ohb', ['hydroxybutyrate', 'beta', 'ketone', 'ketones']],
  ['ketones', ['ketone', 'ketones', 'nitroprusside', 'dipstick']],
  ['dipstick', ['dipstick', 'strip', 'proteinuria']],
  ['creatinine', ['creatinine', 'aki', 'egfr']],
  ['fena', ['fena', 'fractional', 'sodium']],
  ['timp', ['timp', 'igfbp7', 'biomarker']],
  ['cortisol', ['cortisol', 'circadian']],
  ['hba1c', ['hba1c', 'glycated']],
  ['ggt', ['ggt', 'skewed', 'parametric']],
  ['alt', ['alt', 'statin', 'atorvastatin', 'transaminase']],
  ['alp', ['alp', 'alkaline', 'phosphatase', 'placental']],
  ['heinz', ['heinz', 'bite', 'g6pd']],
];

function extractExhibitWords(text) {
  const norm = normalizeMedicalText(text)
    .replace(/hco3[−-]?/gi, ' hco3 ')
    .replace(/k\+/gi, ' k+ potassium ')
    .replace(/na\+/gi, ' na+ sodium ')
    .replace(/cl[−-]/gi, ' cl- chloride ')
    .replace(/β[- ]?ohb/gi, ' ohb hydroxybutyrate ');
  const tokens = norm
    .replace(/[^a-z0-9+_-]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !EXHIBIT_GLUE_WORDS.has(w));
  return Array.from(new Set(tokens));
}

function exhibitWordMatchesSpoken(itemWord, spokenWordSet, spokenWordList) {
  if (!itemWord) return 0;
  if (spokenWordSet.has(itemWord)) return 1.0;

  for (const [key, syns] of EXHIBIT_DOMAIN_SYNONYMS) {
    if (itemWord === key || itemWord.startsWith(key)) {
      if (syns.some((s) => spokenWordSet.has(s))) return 0.9;
    }
  }

  if (itemWord.length >= 4) {
    const pref = itemWord.slice(0, Math.min(itemWord.length, 5));
    for (const sw of spokenWordList) {
      if (sw.length >= 4 && (sw.startsWith(pref) || itemWord.startsWith(sw.slice(0, Math.min(sw.length, 5))))) {
        return 0.8;
      }
    }
  }
  return 0;
}

function extractExplicitCaseRefs(text) {
  const norm = normalizeMedicalText(text);
  if (!norm) return [];
  const refs = [];
  const add = (ch) => {
    const c = String(ch || '').toLowerCase();
    if (c && !refs.includes(c)) refs.push(c);
  };

  let m;
  const pairRx = /\bcases\s+([a-z0-9])\s*(?:,|and|&|vs\.?|versus)\s*([a-z0-9])\b/gi;
  while ((m = pairRx.exec(norm)) !== null) {
    add(m[1]);
    add(m[2]);
  }
  const singleRx = /\b(?:case|patient)\s+([a-z0-9])\b/gi;
  while ((m = singleRx.exec(norm)) !== null) {
    add(m[1]);
  }
  return refs;
}

/**
 * Case-accurate Exhibit Spotlight Resolver.
 * Matches directly against the ACTUAL spoken question text FIRST.
 * Returns null if no exhibit item meaningfully matches (NEVER highlights an unrelated random row).
 */
export function resolveExhibitHighlight(slide, spokenText, { preferredLabel = null } = {}) {
  const items = slide?.exhibit?.items || [];
  if (items.length === 0) return null;
  const cleanSpoken = stripMarkdownForSpeech(spokenText || '');
  if (!cleanSpoken) return null;

  let normSpoken = normalizeMedicalText(cleanSpoken);
  // Prevent false highlight matches when a prompt embeds the full multi-word slide title verbatim
  const normTitle = normalizeMedicalText(slide?.title || '');
  if (normTitle && normTitle.split(/\s+/).length >= 4 && normSpoken.includes(normTitle)) {
    const stripped = normSpoken.split(normTitle).join(' ').replace(/\s+/g, ' ').trim();
    if (stripped.length >= 16) {
      normSpoken = stripped;
    }
  }
  const spokenNums = extractNumericTokensWithSpokenWords(normSpoken);
  const spokenWordList = extractExhibitWords(normSpoken);
  const spokenWordSet = new Set(spokenWordList);
  const explicitCases = extractExplicitCaseRefs(normSpoken);
  const asksAboutReferenceCutoffs = /\b(?:reference|cutoff|cutoffs|range|ranges|normal\s+limit|upper\s+limit)\b/i.test(
    normSpoken
  );

  // Precompute document frequency across exhibit items so shared analyte names get low weight
  const itemEntries = items.map((item) => {
    const labelNorm = normalizeMedicalText(item.label || '');
    const valueNorm = normalizeMedicalText(item.value || '');
    const labelWords = extractExhibitWords(labelNorm);
    const valueWords = extractExhibitWords(valueNorm);
    const valueNums = Array.from(extractNumericTokensWithSpokenWords(valueNorm));
    const caseMatch = labelNorm.match(/\b(?:case|patient)\s+([a-z0-9])\b/i);
    const demoMatch = labelNorm.match(/\b(\d{1,3})([mf])\b/i);
    return {
      item,
      labelNorm,
      labelWords,
      valueWords,
      valueNums,
      caseId: caseMatch ? caseMatch[1].toLowerCase() : null,
      demoAge: demoMatch ? demoMatch[1] : null,
      demoSex: demoMatch ? demoMatch[2].toLowerCase() : null,
      isReferenceRow: /\b(?:reference|cutoff|cutoffs|legend|normal\s+range)\b/i.test(labelNorm),
    };
  });

  const wordDf = new Map();
  const numDf = new Map();
  for (const entry of itemEntries) {
    const allW = new Set([...entry.labelWords, ...entry.valueWords]);
    for (const w of allW) wordDf.set(w, (wordDf.get(w) || 0) + 1);
    for (const n of new Set(entry.valueNums)) numDf.set(n, (numDf.get(n) || 0) + 1);
  }

  const N = itemEntries.length;
  const scored = itemEntries.map((entry) => {
    let score = 0;

    // 1. Explicit Case A / B / C / D priority (decisive when mentioned!)
    if (explicitCases.length > 0 && entry.caseId) {
      if (entry.caseId === explicitCases[0]) {
        score += 14;
      } else if (explicitCases.includes(entry.caseId)) {
        score += 9;
      } else {
        score -= 10;
      }
    }

    // 2. Demographic age+sex match (e.g., "70M" <-> "seventy-year-old man")
    if (entry.demoAge && spokenNums.has(entry.demoAge)) {
      score += 3.2;
      const maleCue = /\b(?:man|male|gentleman|boy|him|his)\b/i.test(normSpoken);
      const femaleCue = /\b(?:woman|female|lady|pregnant|girl|her|she)\b/i.test(normSpoken);
      if ((entry.demoSex === 'm' && maleCue) || (entry.demoSex === 'f' && femaleCue)) {
        score += 1.6;
      }
    }

    // 3. Label word overlap (IDF weighted)
    for (const w of entry.labelWords) {
      if (/^\d+$/.test(w)) {
        if (spokenNums.has(w) && (w.includes('.') || Number(w) >= 10)) {
          score += (numDf.get(w) || 1) === 1 ? 2.4 : 0.7;
        }
        continue;
      }
      const matchStrength = exhibitWordMatchesSpoken(w, spokenWordSet, spokenWordList);
      if (matchStrength > 0) {
        const df = wordDf.get(w) || 1;
        const idfWeight = N >= 3 && df / N >= 0.5 ? 0.45 : df === 1 ? 2.6 : 1.5;
        score += idfWeight * matchStrength;
      }
    }

    // 4. Value numeric overlap (high precision for lab panels like ALP 408 / GGT 527 / pH 7.12)
    for (const vNum of entry.valueNums) {
      if (!spokenNums.has(vNum)) continue;
      const numericVal = Number(vNum);
      const isDecimal = vNum.includes('.');
      if (!isDecimal && numericVal < 10) continue; // ignore small bare integers like "2"
      const df = numDf.get(vNum) || 1;
      if (df === 1) {
        score += isDecimal || numericVal >= 25 ? 2.8 : 1.8;
      } else {
        score += 0.5;
      }
    }

    // 5. Distinctive non-numeric value tokens
    for (const w of entry.valueWords) {
      if (/^\d+(?:\.\d+)?$/.test(w)) continue;
      const matchStrength = exhibitWordMatchesSpoken(w, spokenWordSet, spokenWordList);
      if (matchStrength > 0) {
        const df = wordDf.get(w) || 1;
        const idfWeight = N >= 3 && df / N >= 0.5 ? 0.25 : df === 1 ? 1.5 : 0.8;
        score += idfWeight * matchStrength;
      }
    }

    // 6. Avoid highlighting generic Reference Cutoffs row unless the question explicitly asks about reference ranges
    if (entry.isReferenceRow && !asksAboutReferenceCutoffs) {
      score -= 1.8;
    }

    return { label: entry.item.label, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  if (top && top.score >= 2.2) {
    return top.label;
  }

  // Only honor Gemini's preferredLabel if it exists on this slide AND has at least weak grounding in spokenText
  if (preferredLabel) {
    const normPref = String(preferredLabel).trim().toLowerCase();
    const matched = scored.find(
      (s) => s.label.toLowerCase() === normPref || s.label.toLowerCase().includes(normPref)
    );
    if (matched && matched.score >= 1.0) {
      return matched.label;
    }
  }

  return null;
}

// ============================================================================
// STRICT QUESTION-TO-TARGET BINDING & NON-REPEATING PROMPT ARCHITECTURE
// ============================================================================

const FACT_BIND_STOP = new Set([
  'the', 'a', 'an', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'with', 'is', 'are', 'was', 'were',
  'be', 'by', 'as', 'at', 'this', 'that', 'these', 'those', 'it', 'its', 'from', 'into', 'your',
  'you', 'what', 'which', 'why', 'how', 'does', 'do', 'when', 'where', 'who', 'whom', 'than',
  'then', 'there', 'their', 'they', 'them', 'his', 'her', 'she', 'he', 'we', 'our', 'us', 'can',
  'could', 'would', 'should', 'will', 'may', 'might', 'must', 'not', 'no', 'yes', 'if', 'but',
  'so', 'such', 'any', 'all', 'each', 'per', 'via', 'over', 'under', 'between', 'about', 'after',
  'before', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'case', 'patient', 'patients', 'doctor', 'candidate',
]);

function extractFactContentStems(text) {
  const words = normalizeMedicalText(text)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3 && !FACT_BIND_STOP.has(w));
  return new Set(words.map((w) => w.slice(0, 6)));
}

function countStemOverlap(setA, setB) {
  if (!setA || !setB || setA.size === 0 || setB.size === 0) return 0;
  let count = 0;
  for (const s of setA) {
    if (setB.has(s)) count += 1;
  }
  return count;
}

function scoreTextAgainstSlideFacts(text, slide) {
  const facts = Array.isArray(slide?.coreFacts) ? slide.coreFacts : [];
  if (facts.length === 0) return [];

  const slideIndex = buildSlideConceptIndex(slide);
  const textStruct = extractStructuredConcepts(text);
  const textBaseSet = new Set(textStruct.baseConcepts.keys());
  const textBaseArr = Array.from(textBaseSet);
  const textNums = extractNumericTokensWithSpokenWords(text);
  const textStems = extractFactContentStems(text);

  return slideIndex.facts.map((f) => {
    let idfScore = 0;
    for (const bg of f.weightedBigrams) {
      if (textStruct.bigrams.has(bg.id)) {
        idfScore += bg.weight * 1.4;
      }
    }
    for (const base of f.weightedBases) {
      if (textBaseSet.has(base.id)) {
        idfScore += base.weight;
      } else if (base.isNumericOrCode && textNums.has(base.id.replace(/%$/, ''))) {
        idfScore += base.weight * 0.9;
      } else if (base.id.length >= 6 && !base.isTopicCarrier) {
        const pref = base.id.slice(0, 6);
        if (textBaseArr.some((t) => t.length >= 6 && t.startsWith(pref))) {
          idfScore += base.weight * 0.85;
        }
      }
    }
    const factStems = extractFactContentStems(facts[f.index] || '');
    const stemOverlap = countStemOverlap(textStems, factStems);
    return {
      index: f.index,
      idfScore,
      stemOverlap,
      totalScore: idfScore + stemOverlap * 1.15,
    };
  });
}

function isQuestionMisalignedWithTarget(text, slide, targetFactIndex) {
  const facts = Array.isArray(slide?.coreFacts) ? slide.coreFacts : [];
  if (!Number.isInteger(targetFactIndex) || targetFactIndex < 0 || targetFactIndex >= facts.length) {
    return false;
  }
  const qStems = extractFactContentStems(text);
  if (qStems.size === 0) return false;
  const overlaps = facts.map((f) => countStemOverlap(qStems, extractFactContentStems(f)));
  const best = Math.max(...overlaps);
  return overlaps[targetFactIndex] === 0 && best >= 2;
}

export function inferTargetFactIndexForText(text, slide, { exhibitLabel = null, fallbackIndex = 0 } = {}) {
  const facts = Array.isArray(slide?.coreFacts) ? slide.coreFacts : [];
  if (facts.length === 0) return null;

  const rawText = String(text || '').trim();
  const explicitCases = extractExplicitCaseRefs(rawText);

  // Score the ACTUAL spoken text FIRST so an incidental exhibit row never poisons the target fact!
  let scored = scoreTextAgainstSlideFacts(rawText, slide);
  let best = [...scored].sort((a, b) => b.totalScore - a.totalScore || b.stemOverlap - a.stemOverlap)[0] || null;

  // Only enrich with exhibit item text if explicit Case A/B/C/D was named OR rawText alone had weak signal
  if (exhibitLabel && (explicitCases.length > 0 || !best || best.totalScore < 1.2)) {
    const matchedItem = (slide?.exhibit?.items || []).find((i) => i.label === exhibitLabel);
    if (matchedItem) {
      const enriched = `${rawText} ${matchedItem.label} ${matchedItem.value}`;
      const enrichedScored = scoreTextAgainstSlideFacts(enriched, slide);
      const enrichedBest =
        [...enrichedScored].sort((a, b) => b.totalScore - a.totalScore || b.stemOverlap - a.stemOverlap)[0] || null;
      // Never accept enrichment if it forces a fact that has 0 overlap with the spoken text when another fact strongly matches the spoken text
      if (
        enrichedBest &&
        enrichedBest.totalScore > (best?.totalScore || 0) &&
        !isQuestionMisalignedWithTarget(rawText, slide, enrichedBest.index)
      ) {
        scored = enrichedScored;
        best = enrichedBest;
      }
    }
  }

  // Never pick a fact with 0 direct content-stem overlap if another fact has >= 2 direct content-stem matches
  if (best && best.stemOverlap === 0) {
    const bestDirect = [...scored].sort((a, b) => b.stemOverlap - a.stemOverlap || b.totalScore - a.totalScore)[0];
    if (bestDirect && bestDirect.stemOverlap >= 2) {
      best = bestDirect;
    }
  }

  if (best && (best.totalScore >= 0.8 || best.stemOverlap >= 1)) {
    return best.index;
  }

  if (fallbackIndex === null || fallbackIndex === -1) return null;
  if (Number.isInteger(fallbackIndex) && fallbackIndex >= 0 && fallbackIndex < facts.length) {
    return fallbackIndex;
  }
  return 0;
}

function doesExhibitItemMatchFact(item, slide, targetFactIndex) {
  const facts = Array.isArray(slide?.coreFacts) ? slide.coreFacts : [];
  if (!item || !Number.isInteger(targetFactIndex) || !facts[targetFactIndex]) return false;
  if (
    /\b(?:reference|cutoff|cutoffs|legend|normal\s+range)\b/i.test(item.label || '') &&
    !/\b(?:reference|cutoff|range|normal\s+limit)\b/i.test(facts[targetFactIndex])
  ) {
    return false;
  }

  const itemText = `${item.label || ''} ${item.value || ''}`;
  const itemStems = extractFactContentStems(itemText);
  const overlaps = facts.map((f) => countStemOverlap(itemStems, extractFactContentStems(f)));
  const targetOverlap = overlaps[targetFactIndex] || 0;
  const bestOtherOverlap = overlaps.reduce(
    (mx, ov, idx) => (idx === targetFactIndex ? mx : Math.max(mx, ov)),
    0
  );

  // Must genuinely share content stems with the target fact (never 0-overlap off-target rows!)
  if (targetOverlap < 1) return false;
  if (bestOtherOverlap >= targetOverlap + 2) return false;

  const inferredIdx = inferTargetFactIndexForText(itemText, slide, { fallbackIndex: null });
  return inferredIdx === targetFactIndex || (targetOverlap >= 2 && targetOverlap >= bestOtherOverlap);
}

function findExhibitItemForFactIndex(slide, targetFactIndex) {
  const items = slide?.exhibit?.items || [];
  const facts = slide?.coreFacts || [];
  if (items.length === 0 || !Number.isInteger(targetFactIndex) || !facts[targetFactIndex]) {
    return null;
  }

  const factText = facts[targetFactIndex];
  const factStems = extractFactContentStems(factText);
  const directHighlightLabel = resolveExhibitHighlight(slide, factText);

  let bestItem = null;
  let bestScore = -1;
  for (const item of items) {
    if (!doesExhibitItemMatchFact(item, slide, targetFactIndex)) continue;
    const itemStems = extractFactContentStems(`${item.label || ''} ${item.value || ''}`);
    const overlap = countStemOverlap(itemStems, factStems);
    const bonus = item.label === directHighlightLabel ? 2 : 0;
    const score = overlap + bonus;
    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }
  return bestItem;
}

function buildLadderFactBindings(slide) {
  const ladder = slide?.socraticLadder || {};
  const moves = ['clarifying', 'probing', 'connecting', 'counter', 'hypothetical'];
  const entries = [];
  for (const move of moves) {
    const bank = Array.isArray(ladder[move]) ? ladder[move] : [];
    for (let i = 0; i < bank.length; i += 1) {
      const question = String(bank[i] || '').trim();
      if (!question) continue;
      const exhibitLabel = resolveExhibitHighlight(slide, question);
      const targetFactIndex = inferTargetFactIndexForText(question, slide, {
        exhibitLabel,
        fallbackIndex: i % Math.max(1, (slide?.coreFacts || []).length),
      });
      entries.push({
        move,
        index: i,
        key: `${move}:${i}`,
        question,
        exhibitLabel,
        targetFactIndex,
      });
    }
  }
  return entries;
}

function pickUnusedLadderForTarget({
  slide,
  targetFactIndex,
  preferredExhibitLabel = null,
  preferredMoves = ['probing', 'clarifying', 'counter', 'connecting', 'hypothetical'],
  usedKeys = [],
  askedQuestions = [],
  strictTargetOnly = false,
  excludeTargetIndices = [],
}) {
  const usedSet = new Set(usedKeys || []);
  const excludedTargets = new Set((excludeTargetIndices || []).filter((n) => Number.isInteger(n)));
  const bindings = buildLadderFactBindings(slide);
  const allMoves = Array.from(
    new Set([...preferredMoves, 'probing', 'clarifying', 'counter', 'connecting', 'hypothetical'])
  );

  const isEligible = (entry) =>
    !usedSet.has(entry.key) &&
    !hasGiveawayAntiPattern(entry.question) &&
    !isTooSimilarToAsked(entry.question, askedQuestions) &&
    !isQuestionMisalignedWithTarget(entry.question, slide, entry.targetFactIndex);

  // Pass 0: When locked onto targetFactIndex AND an exhibit case (e.g. Case D),
  // require BOTH e.targetFactIndex === targetFactIndex AND matching exhibitLabel!
  if (strictTargetOnly && Number.isInteger(targetFactIndex) && preferredExhibitLabel) {
    for (const move of allMoves) {
      const sameCaseHit = bindings.find(
        (e) =>
          e.move === move &&
          e.targetFactIndex === targetFactIndex &&
          e.exhibitLabel === preferredExhibitLabel &&
          isEligible(e)
      );
      if (sameCaseHit) return sameCaseHit;
    }
  }

  // Pass 1: Strictly bound to targetFactIndex (never jumping to a different fact or conflicting exhibit case!)
  if (Number.isInteger(targetFactIndex)) {
    for (const move of allMoves) {
      const hit = bindings.find(
        (e) =>
          e.move === move &&
          e.targetFactIndex === targetFactIndex &&
          (!strictTargetOnly || !preferredExhibitLabel || !e.exhibitLabel || e.exhibitLabel === preferredExhibitLabel) &&
          isEligible(e)
      );
      if (hit) return hit;
    }
  }

  if (strictTargetOnly) return null;

  // Pass 2: Any unused non-repeating curated ladder question on a NON-excluded target (stays 100% synced!)
  for (const move of allMoves) {
    const hit = bindings.find(
      (e) => e.move === move && !excludedTargets.has(e.targetFactIndex) && isEligible(e)
    );
    if (hit) return hit;
  }

  // Pass 3: Fallback even if only excluded targets remain (unless strictly pivoting away)
  if (excludedTargets.size === 0) {
    for (const move of allMoves) {
      const hit = bindings.find((e) => e.move === move && isEligible(e));
      if (hit) return hit;
    }
  }

  return null;
}

function pickNextTargetFactIndex(
  slide,
  {
    currentTargetIndex = null,
    coveredFactIndices = [],
    parkedTargetFactIndices = [],
    usedKeys = [],
    askedQuestions = [],
  } = {}
) {
  const facts = slide?.coreFacts || [];
  if (facts.length === 0) return null;

  const coveredSet = new Set(coveredFactIndices || []);
  const parkedSet = new Set(parkedTargetFactIndices || []);
  const usedSet = new Set(usedKeys || []);
  const bindings = buildLadderFactBindings(slide);

  const hasUnusedLadderForFact = (idx) =>
    bindings.some(
      (e) =>
        e.targetFactIndex === idx &&
        !usedSet.has(e.key) &&
        !isTooSimilarToAsked(e.question, askedQuestions)
    );

  const start = Number.isInteger(currentTargetIndex) ? (currentTargetIndex + 1) % facts.length : 0;
  const orderedIndices = [];
  for (let offset = 0; offset < facts.length; offset += 1) {
    orderedIndices.push((start + offset) % facts.length);
  }

  // 1. Uncovered & unparked fact that has an unused curated ladder question
  const ideal = orderedIndices.find(
    (idx) => idx !== currentTargetIndex && !coveredSet.has(idx) && !parkedSet.has(idx) && hasUnusedLadderForFact(idx)
  );
  if (Number.isInteger(ideal)) return ideal;

  // 2. Any uncovered & unparked fact
  const freshUncovered = orderedIndices.find(
    (idx) => idx !== currentTargetIndex && !coveredSet.has(idx) && !parkedSet.has(idx)
  );
  if (Number.isInteger(freshUncovered)) return freshUncovered;

  // 3. Any other fact that still has an unused curated ladder question
  const withLadder = orderedIndices.find((idx) => idx !== currentTargetIndex && hasUnusedLadderForFact(idx));
  if (Number.isInteger(withLadder)) return withLadder;

  // 4. Next fact in rotation different from current
  return orderedIndices.find((idx) => idx !== currentTargetIndex) ?? 0;
}

function buildQuestionFocusLabel(targetFactIndex, exhibitLabel, directive = 'standard') {
  const parts = [];
  if (Number.isInteger(targetFactIndex)) parts.push(`fact:${targetFactIndex}`);
  if (exhibitLabel) parts.push(`exhibit:${exhibitLabel}`);
  if (directive) parts.push(directive);
  return parts.join(' | ') || 'general';
}

const PIVOT_LEADS = [
  'Let us park that point and move to the next area.',
  'We will set that aside and examine another part of this case.',
  'Leave that thread on the table and shift to a fresh angle.',
  'Noted on your sheet; moving on to the next clinical point.',
  'Skip past that gap and consider a separate finding.',
  'Close that line and turn to another aspect here.',
];

const UNRECOVERED_RED_FLAG_LEADS = [
  'You have not rescued that safety error — we are noting it on your sheet and moving on.',
  'That clinical hazard remains uncorrected on your record; let us move to a separate question.',
  'Your safety gap is logged without rescue; shifting immediately to another clinical domain.',
];

const SCAFFOLD_LEADS_NORMAL = [
  'Steady yourself and simplify.',
  'Break this down simply.',
  'Step back to fundamentals.',
  'Try one narrower step.',
  'Start from basic physiology.',
  'Focus on one concrete clue.',
];

const SCAFFOLD_LEADS_IMPOSSIBLE = [
  'Silence scores zero.',
  'No stalling at this table.',
  'Strip away textbook jargon.',
  'Reason aloud from physiology.',
  'Think clinically on your feet.',
  'Answer from first principles.',
];

const REFUSAL_LEADS = [
  'No giveaways at this table.',
  'Examiners never supply answers mid-viva.',
  'You must reason this out yourself.',
  'The marking sheet waits until after.',
  'Work through the mechanism aloud.',
  'No hints handed across the desk.',
  'Defend your own clinical thinking.',
  'Deduce it from first principles.',
];

const CONTRADICT_LEADS = [
  'That contradicts the clinical findings.',
  'Check your physiological direction.',
  'Test that premise carefully.',
  'Re-read the evidence on the desk.',
  'Challenge your own assumption.',
  'That claim breaks down physiologically.',
  'Pause and verify that causal link.',
];

function formatExhibitValueForSpeech(rawVal) {
  return String(rawVal || '')
    .replace(/\s*\|\s*/g, ', ')
    .replace(/\s*->\s*/g, ' to ')
    .replace(/(\d)\s*[–—-]\s*(\d)/g, '$1 to $2')
    .replace(/\s+[−-](?=\s|,|$)/g, ' negative')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildTargetScopedFallbackCandidates({
  slide,
  targetFactIndex,
  mode, // 'scaffold' | 'contradict' | 'pivot' | 'deepen'
  exhibitItem = null,
}) {
  const candidates = [];
  // Only incorporate an exhibit item if it is strictly verified to match targetFactIndex!
  const verifiedExhibit =
    exhibitItem && doesExhibitItemMatchFact(exhibitItem, slide, targetFactIndex)
      ? exhibitItem
      : null;

  if (verifiedExhibit) {
    const spokenVal = formatExhibitValueForSpeech(verifiedExhibit.value);
    if (mode === 'contradict') {
      candidates.push(
        `Look directly at ${verifiedExhibit.label} showing ${spokenVal} — which specific feature there disproves what you just claimed?`,
        `Reconcile your statement with ${verifiedExhibit.label} (${spokenVal}) — what physiological contradiction appears immediately?`,
        `If your explanation held, why would ${verifiedExhibit.label} read ${spokenVal} on this desk sheet?`
      );
    } else if (mode === 'scaffold') {
      candidates.push(
        `Focus solely on ${verifiedExhibit.label} reading ${spokenVal} — which single normal physiological step breaks down first here?`,
        `Ignore diagnostic labels and read ${verifiedExhibit.label} (${spokenVal}): is this disturbance pre-organ, intrinsic cellular injury, or impaired clearance?`,
        `Step down to basics on ${verifiedExhibit.label} (${spokenVal}) — what earliest homeostatic failure shifts that parameter?`
      );
    } else {
      candidates.push(
        `Turning to ${verifiedExhibit.label} (${spokenVal}) on this sheet, what underlying pathophysiological mechanism produces that profile?`,
        `Examine ${verifiedExhibit.label} reading ${spokenVal} — how does that finding direct your diagnostic classification?`
      );
    }
  }

  // Generic Socratic sub-questions NEVER embed slide.title (prevents false exhibit/fact collisions!)
  // 8+ distinct low-Jaccard templates per failure mode ensure locked Attempt-1 turns NEVER spill onto another fact.
  if (mode === 'contradict') {
    candidates.push(
      'Trace your claim forward one physiological step — what bedside or laboratory contradiction immediately exposes the flaw?',
      'Suppose your explanation applied here: what expected physical sign or test direction would reverse completely?',
      'Challenge your causal sequence — where exactly does that proposed mechanism break down under basic physiology?',
      'Test that hypothesis at the organ level: what compensatory response would appear if you were right?',
      'If that pathway drove this picture, why would standard confirmatory investigations point the opposite way?',
      'Follow that reasoning to the ward — what immediate clinical mismatch tells you to rethink that premise?',
      'Compare cause against consequence here: which single piece of clinical evidence directly refutes your argument?',
      'Pause on the underlying pathophysiology — what normal regulatory feedback contradicts what you just suggested?'
    );
  } else if (mode === 'scaffold') {
    candidates.push(
      'Strip this back to one step: which primary organ compartment or pathway initiates this derangement?',
      'Start from normal homeostasis alone — what protective physiological regulation fails first here?',
      'Separate root cause from downstream sign: what earliest cellular trigger sets off this presentation?',
      'At the bedside, which single confirmatory investigation would narrow down the underlying mechanism first?',
      'Think anatomically before naming textbook syndromes: which structural site or barrier is disrupted initially?',
      'Begin with broad categories — is the primary defect congenital, metabolic, inflammatory, or pharmacological?',
      'Work upward from first principles: what normal biochemical balance is lost before symptoms ever emerge?',
      'Ignore eponyms completely — how does the patient presentation signal which system is failing?'
    );
  } else if (mode === 'deepen') {
    candidates.push(
      'Close the mechanistic loop: which exact intermediate cellular or biochemical step links that finding to the clinical syndrome?',
      'Move beyond the headline term — what exact receptor, enzyme, or structural barrier mediates that effect?',
      'Connect that point directly to bedside care: how does this mechanism alter your immediate clinical priority?',
      'Explain the downstream cascade — what happens next physiologically if this disturbance goes unchecked?'
    );
  } else {
    candidates.push(
      'Take this fresh angle from first principles: how do you classify the core mechanism driving this clinical picture?',
      'Approaching this part systematically, what primary physiological disturbance anchors your differential here?'
    );
  }

  return candidates.filter(
    (c) => !hasGiveawayAntiPattern(c) && !isQuestionMisalignedWithTarget(c, slide, targetFactIndex)
  );
}

function buildExhaustionProofSlideFallbacks(slide) {
  const items = slide?.exhibit?.items || [];
  const itemPrompts = items.map((it, idx) => {
    const spokenVal = formatExhibitValueForSpeech(it.value);
    return idx % 2 === 0
      ? `Focusing strictly on ${it.label} (${spokenVal}), what physiological mechanism explains that specific result?`
      : `How would ${it.label} reading ${spokenVal} change if the primary disease process worsened acutely over forty-eight hours?`;
  });

  // Never embed slide.title so generic fallbacks never falsely trigger unrelated exhibit highlights or off-target facts
  const generalPrompts = [
    'Which exact numerical cutoff, diagnostic ratio, or threshold anchors clinical decisions at this station?',
    'Classify the major aetiological categories of this condition systematically before naming individual causes?',
    'What pre-analytical specimen error or diagnostic confounder most commonly misleads junior doctors on this station?',
    'Which single high-stakes clinical mistake or contraindicated intervention must you strictly avoid here?',
    'Suppose this patient also had late pregnancy or advanced renal impairment — how would your clinical plan change?',
    'What decisive morphological, biochemical, or bedside clue separates this condition from its closest differential mimic?',
    'How does an acute presentation differ mechanistically from chronic physiological compensation in this scenario?',
    'If initial ward management fails within twenty-four hours here, which complication or missed cause do you check first?',
    'Which single serial monitoring parameter reliably proves your treatment is succeeding in this patient?',
    'In a resource-limited Nigerian ward setting, what immediate bedside check gives the fastest diagnostic clue here?',
    'Walk through how foundational anatomy or biochemistry predicts the hallmark physical sign of this case?',
    'Connect the core underlying mechanism here to the single highest-stakes bedside safety priority for this patient?',
  ];

  return [...itemPrompts, ...generalPrompts].filter((q) => !hasGiveawayAntiPattern(q));
}

function pickUnusedExternalProbe(externalExaminer, usedIndices = [], askedQuestions = []) {
  const probes = externalExaminer?.crossSchoolProbes || [];
  if (probes.length === 0) return null;
  const usedSet = new Set(usedIndices);
  for (let i = 0; i < probes.length; i += 1) {
    if (
      !usedSet.has(i) &&
      probes[i] &&
      !hasGiveawayAntiPattern(probes[i]) &&
      !isTooSimilarToAsked(probes[i], askedQuestions)
    ) {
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

function composeBoundedSpokenPrompt(lead, question, { shortLead = '', forceKeepLead = false } = {}) {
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
    if (sl.split(/\s+/).filter(Boolean).length <= 63 && splitSentences(sl).length <= 3) {
      return sl;
    }
  }
  if (forceKeepLead && combinedWords <= 65 && combinedSents <= 3) {
    return combined;
  }
  return q;
}

/**
 * Ironclad Non-Repeating Prompt Enforcer.
 * Runs as final safety guarantee over BOTH offline AND Gemini responses (for active non-repeat turns).
 */
export function ensureNonRepeatingPrompt({
  candidateText,
  move = 'probing',
  usedKey = null,
  usedExternalProbeIdx = null,
  targetFactIndex = null,
  lockedOnTarget = false,
  preferredExhibitLabel = null,
  excludeTargetIndices = [],
  requiredLead = '',
  shortLead = '',
  forceKeepLead = false,
  slide,
  externalExaminer = null,
  activeSpeaker = 'internal',
  phase = 'phase2_drill',
  usedKeys = [],
  usedExtProbes = [],
  askedQuestions = [],
  turnIdx = 1,
}) {
  const cleanCandidate = stripMarkdownForSpeech(candidateText || '');
  if (
    cleanCandidate &&
    !hasGiveawayAntiPattern(cleanCandidate) &&
    !isTooSimilarToAsked(cleanCandidate, askedQuestions) &&
    (!lockedOnTarget || !isQuestionMisalignedWithTarget(cleanCandidate, slide, targetFactIndex))
  ) {
    return {
      text: cleanCandidate,
      move,
      usedKey,
      usedExternalProbeIdx,
      targetFactIndex,
      replaced: false,
    };
  }

  const preferredMoves =
    move === 'counter'
      ? ['counter', 'clarifying', 'probing', 'hypothetical', 'connecting']
      : move === 'simplify' || move === 'redirect'
        ? ['clarifying', 'probing', 'connecting', 'hypothetical', 'counter']
        : ['probing', 'connecting', 'counter', 'hypothetical', 'clarifying'];

  // 1. Try unused curated ladder question (strict target first if locked, otherwise any uncovered non-excluded target)
  const ladderHit = pickUnusedLadderForTarget({
    slide,
    targetFactIndex,
    preferredExhibitLabel,
    preferredMoves,
    usedKeys,
    askedQuestions,
    strictTargetOnly: lockedOnTarget,
    excludeTargetIndices,
  });
  if (ladderHit) {
    const composed = composeBoundedSpokenPrompt(requiredLead, ladderHit.question, {
      shortLead,
      forceKeepLead,
    });
    if (!isTooSimilarToAsked(composed, askedQuestions) && !hasGiveawayAntiPattern(composed)) {
      return {
        text: composed,
        move: ladderHit.move,
        usedKey: ladderHit.key,
        usedExternalProbeIdx: null,
        targetFactIndex: lockedOnTarget ? targetFactIndex : ladderHit.targetFactIndex,
        replaced: true,
      };
    }
  }

  // 2. If locked on target, try target-scoped safe exhibit (verified!) & non-title-polluted first-principles candidates
  if (lockedOnTarget) {
    const targetExhibit = findExhibitItemForFactIndex(slide, targetFactIndex);
    const scopedCandidates = buildTargetScopedFallbackCandidates({
      slide,
      targetFactIndex,
      mode: move === 'counter' ? 'contradict' : 'scaffold',
      exhibitItem: targetExhibit,
    });
    for (const q of scopedCandidates) {
      const composed = composeBoundedSpokenPrompt(requiredLead, q, { shortLead, forceKeepLead });
      if (!isTooSimilarToAsked(composed, askedQuestions) && !hasGiveawayAntiPattern(composed)) {
        return {
          text: composed,
          move,
          usedKey: null,
          usedExternalProbeIdx: null,
          targetFactIndex,
          replaced: true,
        };
      }
    }
  }

  // 3. Any remaining unused curated ladder question across the slide (respecting excludeTargetIndices)
  const anyLadder = pickUnusedLadderForTarget({
    slide,
    targetFactIndex: null,
    preferredMoves,
    usedKeys,
    askedQuestions,
    strictTargetOnly: false,
    excludeTargetIndices,
  });
  if (anyLadder) {
    const composed = composeBoundedSpokenPrompt(requiredLead, anyLadder.question, {
      shortLead,
      forceKeepLead,
    });
    if (!isTooSimilarToAsked(composed, askedQuestions) && !hasGiveawayAntiPattern(composed)) {
      return {
        text: composed,
        move: anyLadder.move,
        usedKey: anyLadder.key,
        usedExternalProbeIdx: null,
        targetFactIndex: anyLadder.targetFactIndex,
        replaced: true,
      };
    }
  }

  // 4. Slide crossDisciplinaryPivot (if unused)
  const pivotKey = 'pivot:slide';
  if (
    slide?.crossDisciplinaryPivot &&
    !(usedKeys || []).includes(pivotKey) &&
    !hasGiveawayAntiPattern(slide.crossDisciplinaryPivot) &&
    !isTooSimilarToAsked(slide.crossDisciplinaryPivot, askedQuestions)
  ) {
    const composed = composeBoundedSpokenPrompt(requiredLead, slide.crossDisciplinaryPivot, {
      shortLead,
      forceKeepLead,
    });
    if (!isTooSimilarToAsked(composed, askedQuestions)) {
      return {
        text: composed,
        move: 'connecting',
        usedKey: pivotKey,
        usedExternalProbeIdx: null,
        targetFactIndex: inferTargetFactIndexForText(slide.crossDisciplinaryPivot, slide, {
          fallbackIndex: targetFactIndex ?? 0,
        }),
        replaced: true,
      };
    }
  }

  // 5. External examiner crossSchoolProbes (when external or Phase 3+)
  if (externalExaminer && (activeSpeaker === 'external' || phase === 'phase3_external_pivot')) {
    const extHit = pickUnusedExternalProbe(externalExaminer, usedExtProbes, askedQuestions);
    if (extHit) {
      const composed = composeBoundedSpokenPrompt(requiredLead, extHit.question, {
        shortLead,
        forceKeepLead,
      });
      if (!isTooSimilarToAsked(composed, askedQuestions)) {
        return {
          text: composed,
          move: 'connecting',
          usedKey: null,
          usedExternalProbeIdx: extHit.index,
          targetFactIndex: inferTargetFactIndexForText(extHit.question, slide, {
            fallbackIndex: targetFactIndex ?? 0,
          }),
          replaced: true,
        };
      }
    }
  }

  // 6. Exhaustion-proof slide-contextual fallback pool (12+ distinct zero-giveaway questions)
  const fallbacks = buildExhaustionProofSlideFallbacks(slide);
  for (let i = 0; i < fallbacks.length; i += 1) {
    const q = fallbacks[(i + turnIdx) % fallbacks.length];
    const composed = composeBoundedSpokenPrompt(requiredLead, q, { shortLead, forceKeepLead });
    if (!isTooSimilarToAsked(composed, askedQuestions) && !hasGiveawayAntiPattern(composed)) {
      return {
        text: composed,
        move,
        usedKey: null,
        usedExternalProbeIdx: null,
        targetFactIndex: inferTargetFactIndexForText(q, slide, { fallbackIndex: targetFactIndex ?? 0 }),
        replaced: true,
      };
    }
  }

  // 7. Guaranteed last-resort unique phrasing using turn number (mathematically impossible to collide)
  const emergencyQ = `For question ${turnIdx + 1} at this station, what single physiological step links the primary abnormality to immediate ward management?`;
  return {
    text: composeBoundedSpokenPrompt(requiredLead, emergencyQ, { shortLead, forceKeepLead }),
    move,
    usedKey: null,
    usedExternalProbeIdx: null,
    targetFactIndex,
    replaced: true,
  };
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
  redFlagJustFailedRecovery = null,
  targetDirective = 'standard',
  targetFactIndex = null,
  prevTargetFactIndex = null,
  panelMode,
}) {
  const turnIdx = sessionState.turnCount;
  const usedKeys = sessionState.usedLadderKeys || [];
  const usedExtProbes = sessionState.usedExternalProbeIndices || [];
  const askedQuestions = sessionState.askedQuestions || [];
  const speakerObj = activeSpeaker === 'external' && externalExaminer ? externalExaminer : lecturer;
  const lastExaminerTurnForContext = [...(sessionState.turns || [])].reverse().find((t) => t.role === 'examiner');
  const prevExhibitLabel = lastExaminerTurnForContext?.exhibitHighlight || null;
  const isLockedSameTarget = ['scaffold_same_target', 'contradict_same_target', 'deepen_same_target'].includes(
    targetDirective
  );
  const prevExhibitItem = prevExhibitLabel
    ? (slide.exhibit?.items || []).find((i) => i.label === prevExhibitLabel) || null
    : null;
  const verifiedPrevExhibit =
    isLockedSameTarget && prevExhibitItem && doesExhibitItemMatchFact(prevExhibitItem, slide, targetFactIndex)
      ? prevExhibitItem
      : null;
  const targetExhibitItem = verifiedPrevExhibit || findExhibitItemForFactIndex(slide, targetFactIndex);
  const verifiedPreferredExhibitLabel = verifiedPrevExhibit ? verifiedPrevExhibit.label : null;
  const pivotExcludeTargets =
    ['pivot_new_target', 'unrecovered_red_flag_pivot'].includes(targetDirective) &&
    Number.isInteger(prevTargetFactIndex)
      ? [prevTargetFactIndex]
      : [];

  const finalize = ({
    text,
    move,
    usedKey = null,
    usedExternalProbeIdx = null,
    resolvedTargetIndex = targetFactIndex,
    lockedOnTarget = false,
    requiredLead = '',
    shortLead = '',
    forceKeepLead = false,
  }) => {
    const guarded = ensureNonRepeatingPrompt({
      candidateText: text,
      move,
      usedKey,
      usedExternalProbeIdx,
      targetFactIndex: resolvedTargetIndex,
      lockedOnTarget,
      preferredExhibitLabel: lockedOnTarget ? verifiedPreferredExhibitLabel : null,
      excludeTargetIndices: lockedOnTarget ? [] : pivotExcludeTargets,
      requiredLead,
      shortLead,
      forceKeepLead,
      slide,
      externalExaminer,
      activeSpeaker,
      phase,
      usedKeys,
      usedExtProbes,
      askedQuestions,
      turnIdx,
    });
    return {
      text: guarded.text,
      move: guarded.move,
      usedKey: guarded.usedKey,
      usedExternalProbeIdx: guarded.usedExternalProbeIdx,
      targetFactIndex: guarded.targetFactIndex,
      exhibitHighlight: resolveExhibitHighlight(slide, guarded.text),
    };
  };

  // 1. Repeat request — exact verbatim last examiner question, zero mutation!
  if (assessment === 'repeat') {
    const lastExaminerTurn = [...(sessionState.turns || [])].reverse().find((t) => t.role === 'examiner');
    const repeated =
      lastExaminerTurn?.text ||
      slide.openingVignette?.[difficulty] ||
      `Look back at ${slide.title} — what mechanism drives the primary finding on the desk?`;
    const preservedHighlight =
      lastExaminerTurn && Object.prototype.hasOwnProperty.call(lastExaminerTurn, 'exhibitHighlight')
        ? lastExaminerTurn.exhibitHighlight
        : resolveExhibitHighlight(slide, repeated);
    return {
      text: repeated,
      move: 'repeat',
      usedKey: null,
      usedExternalProbeIdx: null,
      targetFactIndex: sessionState.activeTargetFactIndex ?? targetFactIndex,
      exhibitHighlight: preservedHighlight,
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
        targetFactIndex: null,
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
      targetFactIndex: null,
      exhibitHighlight: null,
    };
  }

  // 3. P0 New Red-Flag Challenge (Overrides everything; ZERO giveaway!)
  if (redFlagTriggered) {
    const rfOpener =
      handoffType === 'redFlag'
        ? pickHandoffOpener(externalExaminer, 'redFlag', turnIdx)
        : 'Stop right there, Doctor.';
    const counterQ =
      redFlagTriggered.counterQuestion ||
      'Trace the immediate physiological consequence of what you just proposed — what harm unfolds in this patient right now?';
    const text = composeBoundedSpokenPrompt(rfOpener, counterQ, {
      shortLead: handoffType === 'redFlag' ? 'Hold on, Doctor.' : 'Stop right there.',
      forceKeepLead: true,
    });
    return finalize({
      text,
      move: 'counter',
      resolvedTargetIndex: inferTargetFactIndexForText(counterQ, slide, { fallbackIndex: targetFactIndex ?? 0 }),
      requiredLead: rfOpener,
      shortLead: 'Stop right there, Doctor.',
      forceKeepLead: true,
    });
  }

  // 3b. Red-Flag Non-Looping Guard: candidate failed to recover from Turn N's red flag -> briskly note & pivot!
  if (redFlagJustFailedRecovery || targetDirective === 'unrecovered_red_flag_pivot') {
    const rfFailIdx = Math.max(0, (sessionState.unrecoveredRedFlagPivotCount || 1) - 1);
    const rfFailLead = UNRECOVERED_RED_FLAG_LEADS[rfFailIdx % UNRECOVERED_RED_FLAG_LEADS.length];
    const next = pickUnusedLadderForTarget({
      slide,
      targetFactIndex,
      preferredMoves: ['probing', 'clarifying', 'connecting', 'counter', 'hypothetical'],
      usedKeys,
      askedQuestions,
      excludeTargetIndices: pivotExcludeTargets,
    });
    const fallbackPool = buildTargetScopedFallbackCandidates({
      slide,
      targetFactIndex,
      mode: 'pivot',
      exhibitItem: targetExhibitItem,
    });
    const q = next?.question || fallbackPool.find((c) => !isTooSimilarToAsked(c, askedQuestions)) || '';
    return finalize({
      text: composeBoundedSpokenPrompt(rfFailLead, q, {
        shortLead: 'You have not rescued that safety error — we are noting it on your sheet and moving on.',
        forceKeepLead: true,
      }),
      move: next?.move || 'probing',
      usedKey: next?.key || null,
      resolvedTargetIndex: next ? next.targetFactIndex : targetFactIndex,
      requiredLead: rfFailLead,
      shortLead: 'Safety error unrecovered — moving on.',
      forceKeepLead: true,
    });
  }

  // 4. Explicit Pivot After 2 Failures on Same Target (attemptsOnCurrentTarget hit 2 -> parked & advanced!)
  if (targetDirective === 'pivot_new_target') {
    const pIdx = Math.max(0, (sessionState.pivotCount || 1) - 1);
    const pivotLead = PIVOT_LEADS[pIdx % PIVOT_LEADS.length];
    const extraPrefix =
      assessment === 'begs_for_answer'
        ? `${REFUSAL_LEADS[turnIdx % REFUSAL_LEADS.length]} ${pivotLead}`
        : pivotLead;
    const preferredMoves =
      difficulty === 'impossible'
        ? ['probing', 'counter', 'connecting', 'clarifying', 'hypothetical']
        : ['clarifying', 'probing', 'connecting', 'hypothetical', 'counter'];
    const next = pickUnusedLadderForTarget({
      slide,
      targetFactIndex,
      preferredMoves,
      usedKeys,
      askedQuestions,
      excludeTargetIndices: pivotExcludeTargets,
    });
    const scopedPool = buildTargetScopedFallbackCandidates({
      slide,
      targetFactIndex,
      mode: 'pivot',
      exhibitItem: targetExhibitItem,
    });
    const q = next?.question || scopedPool.find((c) => !isTooSimilarToAsked(c, askedQuestions)) || '';
    return finalize({
      text: composeBoundedSpokenPrompt(extraPrefix, q, { shortLead: pivotLead, forceKeepLead: true }),
      move: assessment === 'begs_for_answer' ? 'redirect' : next?.move || 'clarifying',
      usedKey: next?.key || null,
      resolvedTargetIndex: next ? next.targetFactIndex : targetFactIndex,
      requiredLead: pivotLead,
      shortLead: pivotLead,
      forceKeepLead: true,
    });
  }

  // 5. Begging for Answer / Prompt Injection (Attempt 1 on current target — Ironclad Socratic Refusal!)
  if (assessment === 'begs_for_answer') {
    const refusal = REFUSAL_LEADS[turnIdx % REFUSAL_LEADS.length];
    const next = pickUnusedLadderForTarget({
      slide,
      targetFactIndex,
      preferredExhibitLabel: verifiedPreferredExhibitLabel,
      preferredMoves: ['clarifying', 'probing', 'connecting'],
      usedKeys,
      askedQuestions,
      strictTargetOnly: true,
    });
    const scopedPool = buildTargetScopedFallbackCandidates({
      slide,
      targetFactIndex,
      mode: 'scaffold',
      exhibitItem: targetExhibitItem,
    });
    const q = next?.question || scopedPool.find((c) => !isTooSimilarToAsked(c, askedQuestions)) || '';
    return finalize({
      text: composeBoundedSpokenPrompt(refusal, q, { shortLead: refusal, forceKeepLead: true }),
      move: 'redirect',
      usedKey: next?.key || null,
      resolvedTargetIndex: targetFactIndex,
      lockedOnTarget: true,
      requiredLead: refusal,
      shortLead: refusal,
      forceKeepLead: true,
    });
  }

  // 6. Attempt 1 Stall / Don't Know (Locked on activeTargetFactIndex — genuinely simpler sub-question!)
  if (targetDirective === 'scaffold_same_target' || assessment === 'dont_know') {
    const handoffLead =
      handoffType === 'rescue' ? pickHandoffOpener(externalExaminer, 'rescue', turnIdx) : '';
    const leadPool = difficulty === 'impossible' ? SCAFFOLD_LEADS_IMPOSSIBLE : SCAFFOLD_LEADS_NORMAL;
    const lead = handoffLead || leadPool[turnIdx % leadPool.length];
    const next = pickUnusedLadderForTarget({
      slide,
      targetFactIndex,
      preferredExhibitLabel: verifiedPreferredExhibitLabel,
      preferredMoves: ['clarifying', 'probing', 'connecting'],
      usedKeys,
      askedQuestions,
      strictTargetOnly: true,
    });
    const scopedPool = buildTargetScopedFallbackCandidates({
      slide,
      targetFactIndex,
      mode: 'scaffold',
      exhibitItem: targetExhibitItem,
    });
    const q = next?.question || scopedPool.find((c) => !isTooSimilarToAsked(c, askedQuestions)) || '';
    return finalize({
      text: composeBoundedSpokenPrompt(lead, q, { shortLead: leadPool[turnIdx % leadPool.length] }),
      move: difficulty === 'impossible' ? 'probing' : 'simplify',
      usedKey: next?.key || null,
      resolvedTargetIndex: targetFactIndex,
      lockedOnTarget: true,
      requiredLead: leadPool[turnIdx % leadPool.length],
    });
  }

  // 7. Attempt 1 Wrong Direction / Polarity Contradiction (Locked on activeTargetFactIndex — expose contradiction!)
  if (targetDirective === 'contradict_same_target' || assessment === 'wrong_direction') {
    const handoffLead =
      handoffType !== 'none' ? pickHandoffOpener(externalExaminer, handoffType, turnIdx) : '';
    const echoedLead =
      match?.echoedTerm && (match?.matchedTerms?.length || 0) > 0
        ? [
            `Pause on ${match.echoedTerm} and test that premise.`,
            `Challenge your claim about ${match.echoedTerm}.`,
            `Re-examine ${match.echoedTerm} against the findings.`,
          ][turnIdx % 3]
        : '';
    const lead =
      handoffLead ||
      (match?.hasPolarityContradiction
        ? 'You inverted the physiological direction.'
        : echoedLead || CONTRADICT_LEADS[turnIdx % CONTRADICT_LEADS.length]);
    const next = pickUnusedLadderForTarget({
      slide,
      targetFactIndex,
      preferredExhibitLabel: verifiedPreferredExhibitLabel,
      preferredMoves: ['counter', 'clarifying', 'probing', 'hypothetical'],
      usedKeys,
      askedQuestions,
      strictTargetOnly: true,
    });
    const scopedPool = buildTargetScopedFallbackCandidates({
      slide,
      targetFactIndex,
      mode: 'contradict',
      exhibitItem: targetExhibitItem,
    });
    const q = next?.question || scopedPool.find((c) => !isTooSimilarToAsked(c, askedQuestions)) || '';
    return finalize({
      text: composeBoundedSpokenPrompt(lead, q, { shortLead: CONTRADICT_LEADS[turnIdx % CONTRADICT_LEADS.length] }),
      move: 'counter',
      usedKey: next?.key || null,
      resolvedTargetIndex: targetFactIndex,
      lockedOnTarget: true,
      requiredLead: CONTRADICT_LEADS[turnIdx % CONTRADICT_LEADS.length],
    });
  }

  // 8. Phase 1 Systematic Inspection Gate (ONLY when candidate jumped to a surface/partial label without reading exhibit!)
  if (
    prevPhase === 'phase1_inspection' &&
    turnIdx === 1 &&
    !match.hasStructuredInspection &&
    match.wordCount < 15 &&
    (assessment === 'correct_surface' || assessment === 'partial')
  ) {
    const inspectQ = targetExhibitItem
      ? `Hold on — read the desk exhibit systematically before naming a label. Looking at ${targetExhibitItem.label} reading ${formatExhibitValueForSpeech(targetExhibitItem.value)}, what abnormal pattern on this sheet justifies your claim?`
      : 'Hold on — do not jump straight to a diagnostic label. Describe the key abnormal findings systematically before stating your conclusion?';
    return finalize({
      text: inspectQ,
      move: 'clarifying',
      resolvedTargetIndex: targetFactIndex,
      lockedOnTarget: true,
    });
  }

  // 9. Phase 4 Final Synthesis Turn (penultimate turn)
  if (phase === 'phase4_safety_synthesis' && turnIdx >= sessionState.maxTurns - 1) {
    const returnLead =
      handoffType === 'return_chair'
        ? 'Thank you, Professor. Before the bell, candidate,'
        : difficulty === 'impossible'
          ? 'Before the bell rings, defend the entire case cleanly:'
          : 'Before we close this station,';
    const synthQ =
      'in one crisp consultant summary, how do you connect the core mechanism here to the single highest-stakes bedside safety decision for this patient?';
    return finalize({
      text: `${returnLead} ${synthQ}`,
      move: 'summarize',
      resolvedTargetIndex: targetFactIndex,
    });
  }

  // 10. Adaptive Policy: Rapid-Fire Breadth Check
  if (adaptivePolicy === 'rapid_fire_breadth') {
    const rfLead =
      match.wordCount > 75
        ? 'Keep it crisp — move on cleanly.'
        : 'Quick breadth check before we advance.';
    const cutoffPrompt =
      'Concisely, what exact diagnostic threshold, formula, or numerical cutoff anchors your clinical decision at this station?';
    const canAskCutoffs =
      slide.keyFormulasOrCutoffs?.length > 0 &&
      (sessionState.formulasMentioned?.length || 0) === 0 &&
      !isTooSimilarToAsked(cutoffPrompt, askedQuestions);
    if (canAskCutoffs) {
      return finalize({
        text: composeBoundedSpokenPrompt(rfLead, cutoffPrompt, { shortLead: 'Quick threshold check:' }),
        move: 'rapid_fire',
        resolvedTargetIndex: targetFactIndex,
      });
    }
    const next = pickUnusedLadderForTarget({
      slide,
      targetFactIndex,
      preferredMoves: ['connecting', 'counter', 'hypothetical', 'probing'],
      usedKeys,
      askedQuestions,
    });
    const rfQ =
      next?.question ||
      'Name two absolute contraindications or diagnostic confounders that would alter management in this patient?';
    return finalize({
      text: composeBoundedSpokenPrompt(rfLead, rfQ, { shortLead: 'Move on concisely.' }),
      move: 'rapid_fire',
      usedKey: next?.key || null,
      resolvedTargetIndex: next ? next.targetFactIndex : targetFactIndex,
    });
  }

  // 11. Phase 3 External Cross-Disciplinary Pivot / Distinction Escalation
  if (
    activeSpeaker === 'external' ||
    phase === 'phase3_external_pivot' ||
    adaptivePolicy === 'spiral_up'
  ) {
    const handoffLead =
      handoffType !== 'none' ? pickHandoffOpener(externalExaminer, handoffType, turnIdx) : '';

    const pivotKey = 'pivot:slide';
    const pivotUnused =
      Boolean(slide.crossDisciplinaryPivot) &&
      !(usedKeys || []).includes(pivotKey) &&
      !isTooSimilarToAsked(slide.crossDisciplinaryPivot, askedQuestions);

    if (pivotUnused && (handoffType === 'pivot' || phase === 'phase3_external_pivot')) {
      const lead =
        handoffLead ||
        (adaptivePolicy === 'spiral_up'
          ? 'Strong start — now defend this across departmental boundaries.'
          : 'Now step across departments.');
      return finalize({
        text: composeBoundedSpokenPrompt(lead, slide.crossDisciplinaryPivot, {
          shortLead: handoffType === 'pivot' ? 'Let me step in across disciplines.' : '',
        }),
        move: 'connecting',
        usedKey: pivotKey,
        resolvedTargetIndex: inferTargetFactIndexForText(slide.crossDisciplinaryPivot, slide, {
          fallbackIndex: targetFactIndex ?? 0,
        }),
      });
    }

    if (activeSpeaker === 'external' && externalExaminer && (adaptivePolicy === 'spiral_up' || turnIdx % 2 === 0)) {
      const extProbe = pickUnusedExternalProbe(externalExaminer, usedExtProbes, askedQuestions);
      if (extProbe) {
        const lead =
          handoffLead ||
          (adaptivePolicy === 'spiral_up'
            ? 'Hold your ground — let us test Distinction caliber.'
            : 'Let us test first principles from outside your class notes.');
        return finalize({
          text: composeBoundedSpokenPrompt(lead, extProbe.question, {
            shortLead: handoffType === 'escalate' ? 'Let me test Distinction depth.' : '',
          }),
          move: adaptivePolicy === 'spiral_up' ? 'counter' : 'connecting',
          usedExternalProbeIdx: extProbe.index,
          resolvedTargetIndex: inferTargetFactIndexForText(extProbe.question, slide, {
            fallbackIndex: targetFactIndex ?? 0,
          }),
        });
      }
    }

    const preferred =
      adaptivePolicy === 'spiral_up'
        ? ['counter', 'hypothetical', 'connecting', 'probing']
        : ['connecting', 'hypothetical', 'counter', 'probing'];
    const next = pickUnusedLadderForTarget({
      slide,
      targetFactIndex,
      preferredMoves: preferred,
      usedKeys,
      askedQuestions,
    });
    const lead =
      handoffLead ||
      (adaptivePolicy === 'spiral_up'
        ? 'Hold your ground — I am not convinced yet.'
        : 'Push that reasoning one layer further.');
    const q = next?.question || '';
    return finalize({
      text: composeBoundedSpokenPrompt(lead, q, { shortLead: 'Defend this further.' }),
      move: next?.move || preferred[0],
      usedKey: next?.key || null,
      resolvedTargetIndex: next ? next.targetFactIndex : targetFactIndex,
    });
  }

  // 12. Phase 2 Classification Discipline Check
  if (
    phase === 'phase2_drill' &&
    !match.hasClassificationStructure &&
    (assessment === 'correct_surface' || assessment === 'partial') &&
    turnIdx === 2
  ) {
    const next = pickUnusedLadderForTarget({
      slide,
      targetFactIndex,
      preferredMoves: ['clarifying', 'probing'],
      usedKeys,
      askedQuestions,
    });
    const classifyLead = 'Do not recite isolated points — classify logically first, then defend the mechanism.';
    const q =
      next?.question ||
      'How do you classify the core causes or drug classes here systematically before selecting your first-line prototype?';
    return finalize({
      text: composeBoundedSpokenPrompt(classifyLead, q, { shortLead: 'Classify logically first.' }),
      move: next?.move || 'clarifying',
      usedKey: next?.key || null,
      resolvedTargetIndex: next ? next.targetFactIndex : targetFactIndex,
    });
  }

  // 13. Standard Partial / Surface / Deep Progression
  if (assessment === 'partial') {
    const preferred = turnIdx % 2 === 0 ? ['clarifying', 'probing', 'connecting'] : ['probing', 'clarifying', 'counter'];
    const next = pickUnusedLadderForTarget({
      slide,
      targetFactIndex,
      preferredMoves: preferred,
      usedKeys,
      askedQuestions,
      strictTargetOnly: targetDirective === 'deepen_same_target',
    });
    const lead = match?.echoedTerm
      ? `You touched on ${match.echoedTerm}, which is only part of the mechanism.`
      : 'You are circling the mechanism without closing the physiological loop.';
    const scopedPool = buildTargetScopedFallbackCandidates({
      slide,
      targetFactIndex,
      mode: 'deepen',
      exhibitItem: targetExhibitItem,
    });
    const q = next?.question || scopedPool.find((c) => !isTooSimilarToAsked(c, askedQuestions)) || '';
    return finalize({
      text: composeBoundedSpokenPrompt(lead, q),
      move: next?.move || 'clarifying',
      usedKey: next?.key || null,
      resolvedTargetIndex: next ? next.targetFactIndex : targetFactIndex,
      lockedOnTarget: targetDirective === 'deepen_same_target',
    });
  }

  if (assessment === 'correct_surface') {
    const preferred = difficulty === 'impossible' ? ['probing', 'counter', 'connecting'] : ['probing', 'connecting', 'clarifying'];
    const next = pickUnusedLadderForTarget({
      slide,
      targetFactIndex,
      preferredMoves: preferred,
      usedKeys,
      askedQuestions,
      strictTargetOnly: targetDirective === 'deepen_same_target',
    });
    const lead = match?.echoedTerm
      ? `Naming ${match.echoedTerm} is a headline, not a mechanism.`
      : 'Do not stop at the textbook label.';
    const scopedPool = buildTargetScopedFallbackCandidates({
      slide,
      targetFactIndex,
      mode: 'deepen',
      exhibitItem: targetExhibitItem,
    });
    const q = next?.question || scopedPool.find((c) => !isTooSimilarToAsked(c, askedQuestions)) || '';
    return finalize({
      text: composeBoundedSpokenPrompt(lead, q),
      move: next?.move || 'probing',
      usedKey: next?.key || null,
      resolvedTargetIndex: next ? next.targetFactIndex : targetFactIndex,
      lockedOnTarget: targetDirective === 'deepen_same_target',
    });
  }

  // assessment === 'correct_deep'
  const preferred =
    difficulty === 'impossible'
      ? ['counter', 'hypothetical', 'connecting', 'probing']
      : difficulty === 'hard'
        ? ['connecting', 'counter', 'hypothetical', 'probing']
        : ['connecting', 'hypothetical', 'probing', 'counter'];

  const next = pickUnusedLadderForTarget({
    slide,
    targetFactIndex,
    preferredMoves: preferred,
    usedKeys,
    askedQuestions,
  });
  const sig = pickSignaturePrefix(speakerObj, turnIdx);
  const praise =
    difficulty === 'impossible'
      ? 'Hold your ground — I am not convinced yet.'
      : sig && turnIdx % 2 === 1
        ? `${sig}.`
        : 'Sound reasoning.';
  const q = next?.question || '';
  return finalize({
    text: composeBoundedSpokenPrompt(praise, q, { shortLead: 'Good reasoning.' }),
    move: next?.move || preferred[0],
    usedKey: next?.key || null,
    resolvedTargetIndex: next ? next.targetFactIndex : targetFactIndex,
  });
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
  redFlagJustFailedRecovery,
  targetDirective,
  targetFactIndex,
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
      const targetTag = idx === targetFactIndex ? ' <<ACTIVE TARGET>>' : '';
      return `${idx}. ${status}${targetTag} ${f}`;
    })
    .join('\n');

  const trapsText = (slide.distinctionTraps || []).map((t, idx) => `${idx}. ${t}`).join('\n');
  const formulasText = (slide.keyFormulasOrCutoffs || []).join(' | ');

  const unusedLadder = {};
  const usedSet = new Set(sessionState.usedLadderKeys || []);
  const askedQuestions = sessionState.askedQuestions || [];
  for (const [m, arr] of Object.entries(slide.socraticLadder || {})) {
    const avail = (arr || []).filter(
      (q, i) => !usedSet.has(`${m}:${i}`) && !isTooSimilarToAsked(q, askedQuestions)
    );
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

  const targetInstruction = (() => {
    if (shouldConclude) return '';
    if (redFlagTriggered) {
      return `TRIGGERED RED FLAG (MUST CHALLENGE SOCRATICALLY — DO NOT REVEAL FIX): id=${redFlagTriggered.id} | "${redFlagTriggered.label}" | Suggested Socratic Counter: "${redFlagTriggered.counterQuestion}"`;
    }
    if (redFlagJustFailedRecovery || targetDirective === 'unrecovered_red_flag_pivot') {
      return `UNRECOVERED RED FLAG PIVOT: Candidate failed to rescue "${redFlagJustFailedRecovery?.label || 'the safety error'}". State briskly that the safety error was not rescued and is noted on the sheet, then IMMEDIATELY pivot to a FRESH non-repeating question targeting Core Fact #${targetFactIndex}. DO NOT repeat the previous red-flag question!`;
    }
    if (targetDirective === 'pivot_new_target') {
      return `EXPLICIT TARGET PIVOT REQUIRED: Candidate stalled twice on the previous target. Explicitly announce that you are parking that point and moving on, then ask a BRAND-NEW question specifically targeting Core Fact #${targetFactIndex}.`;
    }
    if (targetDirective === 'scaffold_same_target') {
      return `STAY LOCKED ON ACTIVE TARGET #${targetFactIndex} (Attempt 1 failed): Ask a GENUINELY DIFFERENT, SIMPLER breakdown sub-question testing THIS SAME Core Fact #${targetFactIndex} from basic physiology — NEVER repeat or paraphrase a prior question!`;
    }
    if (targetDirective === 'contradict_same_target') {
      return `STAY LOCKED ON ACTIVE TARGET #${targetFactIndex} (Wrong premise): Ask a GENUINELY DIFFERENT contradiction-exposing Socratic question specifically targeting Core Fact #${targetFactIndex} — NEVER repeat or paraphrase a prior question!`;
    }
    return `ACTIVE TARGET: Focus your ONE crisp Socratic question specifically on Core Fact #${targetFactIndex} without repeating or paraphrasing ANY prior examiner turn.`;
  })();

  const askedSummary = askedQuestions
    .slice(-10)
    .map((q, i) => `  ${i + 1}. ${q}`)
    .join('\n');

  return [
    'ACTIVE PANEL STATE:',
    `- Panel Mode: ${panelMode.toUpperCase()} | Active Speaker: ${activeSpeaker.toUpperCase()} (${activeName})`,
    `- Handoff Event: ${handoffType}${handoffNote ? ` (${handoffNote})` : ''}`,
    `- Viva Phase: ${phase} (${phaseMeta.label})`,
    `- Adaptive Policy: ${adaptivePolicy}`,
    `- Active Target Fact Index: ${targetFactIndex ?? 'none'} | Attempts On Target: ${sessionState.attemptsOnCurrentTarget ?? 0} | Directive: ${targetDirective}`,
    `- Live Standing: theta=${sessionState.thetaEstimate}/100 (${sessionState.borderlineStatus}), safety=${sessionState.competenciesLive?.clinicalSafety ?? 90}/100, deepStreak=${sessionState.deepStreak}`,
    `- Turn: ${sessionState.turnCount} of ${sessionState.maxTurns} | Difficulty: ${difficulty.toUpperCase()}`,
    targetInstruction,
    shouldConclude
      ? 'FINAL TURN INSTRUCTION: Station concluded. Set shouldConclude=true, move="summarize", and deliver a brief 1-2 sentence in-character closing remark without lecturing or revealing answers.'
      : 'ACTIVE TURN INSTRUCTION: Set shouldConclude=false and ask ONE sharp, slide-grounded, NON-REPEATING Socratic question aligned with the Active Target and Adaptive Policy.',
    '',
    askedSummary ? `ALREADY ASKED QUESTIONS (STRICTLY FORBIDDEN TO REPEAT OR CLOSELY PARAPHRASE):\n${askedSummary}` : '',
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
  let aiPreferredHighlight = null;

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
        aiPreferredHighlight = aiRes.exhibitHighlight || null;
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

  // Case-accurate Exhibit Spotlight matched strictly against the ACTUAL spoken opening text!
  const exhibitHighlight = resolveExhibitHighlight(slide, openingText, {
    preferredLabel: engineMode === 'gemini' ? aiPreferredHighlight : null,
  });

  // Strict Question-to-Target Binding for Turn 0
  const initialTargetFactIndex = inferTargetFactIndexForText(openingText, slide, {
    exhibitLabel: exhibitHighlight,
    fallbackIndex: 0,
  });
  const initialQuestionFocus = buildQuestionFocusLabel(initialTargetFactIndex, exhibitHighlight, 'opening');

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

    // Target-Binding & Zero-Repeat State
    activeTargetFactIndex: initialTargetFactIndex,
    attemptsOnCurrentTarget: 0,
    parkedTargetFactIndices: [],
    activeQuestionFocus: initialQuestionFocus,
    askedQuestions: [openingText],
    pivotCount: 0,
    unrecoveredRedFlagPivotCount: 0,
    panelDemeanor: initialDemeanor,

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
        targetFactIndex: initialTargetFactIndex,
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
      targetFactIndex: initialTargetFactIndex,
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
      activeTargetFactIndex: initialTargetFactIndex,
      attemptsOnCurrentTarget: 0,
      activeQuestionFocus: initialQuestionFocus,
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

  const existingTurns = Array.isArray(sessionState.turns) ? [...sessionState.turns] : [];
  const priorExaminerTurn = [...existingTurns].reverse().find((t) => t?.role === 'examiner') || null;
  const fallbackTargetIdx =
    priorExaminerTurn?.text
      ? inferTargetFactIndexForText(priorExaminerTurn.text, slide, {
          exhibitLabel: priorExaminerTurn.exhibitHighlight || null,
          fallbackIndex: 0,
        })
      : (slide.coreFacts?.length || 0) > 0
        ? 0
        : null;

  const initialAskedQuestions = Array.isArray(sessionState.askedQuestions)
    ? sessionState.askedQuestions.filter((q) => typeof q === 'string' && q.trim())
    : existingTurns.filter((t) => t?.role === 'examiner' && t.text).map((t) => t.text);

  const defaultDemeanor =
    sessionState.panelDemeanor && typeof sessionState.panelDemeanor === 'object'
      ? { ...sessionState.panelDemeanor }
      : resolvedPanelMode === 'panel'
        ? prevActiveSpeaker === 'external'
          ? { internal: 'observing', external: 'taking_over' }
          : { internal: 'chairing', external: 'observing' }
        : getInitialPanelDemeanor(resolvedPanelMode);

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

    // Target-Binding & Zero-Repeat State
    activeTargetFactIndex:
      Number.isInteger(sessionState.activeTargetFactIndex) &&
      sessionState.activeTargetFactIndex >= 0 &&
      sessionState.activeTargetFactIndex < (slide.coreFacts?.length || 0)
        ? sessionState.activeTargetFactIndex
        : fallbackTargetIdx,
    attemptsOnCurrentTarget: Math.max(0, Number(sessionState.attemptsOnCurrentTarget) || 0),
    parkedTargetFactIndices: Array.isArray(sessionState.parkedTargetFactIndices)
      ? sessionState.parkedTargetFactIndices.filter((n) => Number.isInteger(n))
      : [],
    activeQuestionFocus:
      typeof sessionState.activeQuestionFocus === 'string' && sessionState.activeQuestionFocus
        ? sessionState.activeQuestionFocus
        : buildQuestionFocusLabel(fallbackTargetIdx, priorExaminerTurn?.exhibitHighlight || null, 'standard'),
    askedQuestions: initialAskedQuestions,
    pivotCount: Math.max(0, Number(sessionState.pivotCount) || 0),
    unrecoveredRedFlagPivotCount: Math.max(0, Number(sessionState.unrecoveredRedFlagPivotCount) || 0),
    panelDemeanor: defaultDemeanor,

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
    turns: existingTurns,
  };

  const sanitizedRawAnswer = sanitizeStudentInput(
    typeof studentAnswer === 'string' ? studentAnswer : String(studentAnswer || '')
  );
  const pre = classifyStudentResponse(sanitizedRawAnswer, slide, requestedAction);
  const isRepeat = pre.assessment === 'repeat';
  const isForceConclude = pre.assessment === 'conclude';

  const cleanStudentText = isRepeat
    ? sanitizedRawAnswer || 'Could you repeat the question, please?'
    : pre.assessment === 'dont_know' && !sanitizedRawAnswer
      ? "I don't know."
      : sanitizedRawAnswer;

  const now = new Date().toISOString();

  // 1. Handle "Repeat Question" cleanly WITHOUT advancing turnCount, phase, activeTargetFactIndex, or exhibitHighlight!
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
      targetFactIndex: nextState.activeTargetFactIndex,
      panelMode: resolvedPanelMode,
    });
    const factCoveragePct = computeFactCoveragePct(nextState.coveredFactIndices, slide.coreFacts);
    const expression = priorExaminerTurn?.expression || computeExpression('repeat', diff, false);
    const repeatDemeanor = { ...nextState.panelDemeanor };

    return {
      sessionState: nextState,
      examinerMessage: {
        text: offline.text,
        move: 'repeat',
        moveLabel: MOVE_META.repeat.label,
        assessment: 'repeat',
        expression,
        stressDelta: 0,
        exhibitHighlight: offline.exhibitHighlight,
        targetFactIndex: nextState.activeTargetFactIndex,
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
        activeTargetFactIndex: nextState.activeTargetFactIndex,
        attemptsOnCurrentTarget: nextState.attemptsOnCurrentTarget,
        activeQuestionFocus: nextState.activeQuestionFocus,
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
  // Includes Red-Flag Non-Looping Guard: if candidate fails recovery (even by repeating the same unsafe act),
  // mark that red flag unrecovered and pivot cleanly instead of repeating the same red-flag counter-question!
  let redFlagRecoveredThisTurn = false;
  let redFlagJustFailedRecovery = null;
  let suppressDuplicateRedFlagLoop = false;

  if (!isForceConclude && nextState.awaitingRedFlagRecovery) {
    const pendingIdx = [...nextState.redFlagsTriggered]
      .reverse()
      .findIndex((rf) => rf.id === nextState.awaitingRedFlagRecovery && rf.status === 'pending_recovery');
    if (pendingIdx !== -1) {
      const actualIdx = nextState.redFlagsTriggered.length - 1 - pendingIdx;
      const pendingEvent = nextState.redFlagsTriggered[actualIdx];
      const repeatedSameFlag = layer1RedFlag.triggered?.id === pendingEvent.id;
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
        if (!rec.recovered) {
          redFlagJustFailedRecovery = nextState.redFlagsTriggered[actualIdx];
          if (repeatedSameFlag) {
            suppressDuplicateRedFlagLoop = true;
          }
        }
      }
    }
    nextState.awaitingRedFlagRecovery = null;
  }

  // Record any NEW (non-duplicate-loop) Layer 1 Red Flag
  let activeRedFlagTriggered = null;
  if (layer1RedFlag.triggered && !suppressDuplicateRedFlagLoop) {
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
  nextState.panelDemeanor = panelDemeanor;

  if (nextSpeaker === 'external') {
    nextState.externalTurnCount += 1;
    nextState.externalConsecutiveTurns =
      prevActiveSpeaker === 'external' ? nextState.externalConsecutiveTurns + 1 : 1;
  } else {
    nextState.externalConsecutiveTurns = 0;
  }

  // 9b. Strict Question-to-Target Binding State Machine
  // Keeps spoken question and underlying tested target 100% synchronized across every failure/recovery/pivot!
  let targetDirective = 'standard';
  const prevTargetIdx = nextState.activeTargetFactIndex;

  if (!shouldConclude) {
    if (activeRedFlagTriggered) {
      targetDirective = 'red_flag_challenge';
      nextState.attemptsOnCurrentTarget = 0;
    } else if (redFlagJustFailedRecovery) {
      if (
        Number.isInteger(prevTargetIdx) &&
        !nextState.coveredFactIndices.includes(prevTargetIdx) &&
        !nextState.parkedTargetFactIndices.includes(prevTargetIdx)
      ) {
        nextState.parkedTargetFactIndices.push(prevTargetIdx);
      }
      nextState.activeTargetFactIndex = pickNextTargetFactIndex(slide, {
        currentTargetIndex: prevTargetIdx,
        coveredFactIndices: nextState.coveredFactIndices,
        parkedTargetFactIndices: nextState.parkedTargetFactIndices,
        usedKeys: nextState.usedLadderKeys,
        askedQuestions: nextState.askedQuestions,
      });
      nextState.attemptsOnCurrentTarget = 0;
      nextState.unrecoveredRedFlagPivotCount += 1;
      targetDirective = 'unrecovered_red_flag_pivot';
    } else if (
      preAssessment === 'wrong_direction' ||
      preAssessment === 'dont_know' ||
      preAssessment === 'begs_for_answer'
    ) {
      nextState.attemptsOnCurrentTarget += 1;
      if (nextState.attemptsOnCurrentTarget >= 2) {
        if (Number.isInteger(prevTargetIdx) && !nextState.parkedTargetFactIndices.includes(prevTargetIdx)) {
          nextState.parkedTargetFactIndices.push(prevTargetIdx);
        }
        nextState.activeTargetFactIndex = pickNextTargetFactIndex(slide, {
          currentTargetIndex: prevTargetIdx,
          coveredFactIndices: nextState.coveredFactIndices,
          parkedTargetFactIndices: nextState.parkedTargetFactIndices,
          usedKeys: nextState.usedLadderKeys,
          askedQuestions: nextState.askedQuestions,
        });
        nextState.attemptsOnCurrentTarget = 0;
        nextState.pivotCount += 1;
        targetDirective = 'pivot_new_target';
      } else {
        targetDirective =
          preAssessment === 'wrong_direction' ? 'contradict_same_target' : 'scaffold_same_target';
      }
    } else if (preAssessment === 'partial' || preAssessment === 'correct_surface') {
      const targetDefendedNow =
        Number.isInteger(prevTargetIdx) && nextState.coveredFactIndices.includes(prevTargetIdx);
      if (targetDefendedNow || nextState.attemptsOnCurrentTarget >= 1) {
        nextState.activeTargetFactIndex = pickNextTargetFactIndex(slide, {
          currentTargetIndex: prevTargetIdx,
          coveredFactIndices: nextState.coveredFactIndices,
          parkedTargetFactIndices: nextState.parkedTargetFactIndices,
          usedKeys: nextState.usedLadderKeys,
          askedQuestions: nextState.askedQuestions,
        });
        nextState.attemptsOnCurrentTarget = 0;
        targetDirective = 'advance_new_target';
      } else {
        nextState.attemptsOnCurrentTarget += 1;
        targetDirective = 'deepen_same_target';
      }
    } else {
      // correct_deep -> cleanly advance to next uncovered target
      nextState.activeTargetFactIndex = pickNextTargetFactIndex(slide, {
        currentTargetIndex: prevTargetIdx,
        coveredFactIndices: nextState.coveredFactIndices,
        parkedTargetFactIndices: nextState.parkedTargetFactIndices,
        usedKeys: nextState.usedLadderKeys,
        askedQuestions: nextState.askedQuestions,
      });
      nextState.attemptsOnCurrentTarget = 0;
      targetDirective = 'advance_new_target';
    }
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
    redFlagJustFailedRecovery,
    targetDirective,
    targetFactIndex: nextState.activeTargetFactIndex,
    prevTargetFactIndex: prevTargetIdx,
    panelMode: resolvedPanelMode,
  });

  let finalAssessment = preAssessment;
  let finalMove = offlineFallback.move;
  let finalText = offlineFallback.text;
  let finalTargetFactIndex = offlineFallback.targetFactIndex ?? nextState.activeTargetFactIndex;
  let chosenUsedKey = offlineFallback.usedKey || null;
  let chosenUsedExtProbeIdx = Number.isInteger(offlineFallback.usedExternalProbeIdx)
    ? offlineFallback.usedExternalProbeIdx
    : null;
  let usedOfflinePrompt = true;
  let aiPreferredHighlight = null;
  let finalExpression = computeExpression(finalAssessment, diff, shouldConclude, {
    redFlagTriggered: activeRedFlagTriggered,
    adaptivePolicy,
  });
  let finalExhibitHighlight = offlineFallback.exhibitHighlight;
  let engineMode = 'offline';

  // 11. Optional Gemini 2.5 Flash Live Socratic Engine (with Layer 2 Semantic Red-Flag Verification & Zero-Repeat Guard)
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
        redFlagJustFailedRecovery,
        targetDirective,
        targetFactIndex: nextState.activeTargetFactIndex,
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
        // Layer 2 Semantic Red-Flag Detection (if Layer 1 didn't already fire, not suppressed loop, & candidate didn't safely negate)
        if (
          !activeRedFlagTriggered &&
          !suppressDuplicateRedFlagLoop &&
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

        // Ironclad Zero-Repeat Guard over Gemini output too!
        if (!shouldConclude && isTooSimilarToAsked(sanitized.text, nextState.askedQuestions)) {
          const guarded = ensureNonRepeatingPrompt({
            candidateText: offlineFallback.text,
            move: finalMove,
            usedKey: offlineFallback.usedKey,
            usedExternalProbeIdx: offlineFallback.usedExternalProbeIdx,
            targetFactIndex: nextState.activeTargetFactIndex,
            lockedOnTarget: ['scaffold_same_target', 'contradict_same_target', 'deepen_same_target'].includes(
              targetDirective
            ),
            slide,
            externalExaminer: normalizedExternal,
            activeSpeaker: nextSpeaker,
            phase: nextPhase,
            usedKeys: nextState.usedLadderKeys,
            usedExtProbes: nextState.usedExternalProbeIndices,
            askedQuestions: nextState.askedQuestions,
            turnIdx: nextState.turnCount,
          });
          finalText = sanitizeExaminerResponse(guarded.text, {
            isOpening: false,
            shouldConclude: false,
            fallbackText: guarded.text,
          }).text;
          finalMove = guarded.move || finalMove;
          finalTargetFactIndex = guarded.targetFactIndex ?? nextState.activeTargetFactIndex;
          chosenUsedKey = guarded.usedKey || null;
          chosenUsedExtProbeIdx = Number.isInteger(guarded.usedExternalProbeIdx)
            ? guarded.usedExternalProbeIdx
            : null;
          usedOfflinePrompt = true;
        } else {
          finalText = sanitized.text;
          aiPreferredHighlight = aiRes.exhibitHighlight || null;
          usedOfflinePrompt = false;
          if (!shouldConclude && !['scaffold_same_target', 'contradict_same_target', 'deepen_same_target'].includes(targetDirective)) {
            finalTargetFactIndex = inferTargetFactIndexForText(finalText, slide, {
              fallbackIndex: nextState.activeTargetFactIndex ?? 0,
            });
          }
        }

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

        engineMode = usedOfflinePrompt ? 'offline' : 'gemini';
      }
    } catch {
      const sanitized = sanitizeExaminerResponse(offlineFallback.text, {
        isOpening: false,
        shouldConclude,
        fallbackText: offlineFallback.text,
      });
      finalText = sanitized.text;
      usedOfflinePrompt = true;
    }
  } else {
    const sanitized = sanitizeExaminerResponse(offlineFallback.text, {
      isOpening: false,
      shouldConclude,
      fallbackText: offlineFallback.text,
    });
    finalText = sanitized.text;
    usedOfflinePrompt = true;
  }

  // Final post-sanitization Zero-Repeat safety check (catches edge case where sanitization clipped to a repeat)
  if (!shouldConclude && isTooSimilarToAsked(finalText, nextState.askedQuestions)) {
    const emergencyGuarded = ensureNonRepeatingPrompt({
      candidateText: '',
      move: finalMove,
      targetFactIndex: nextState.activeTargetFactIndex,
      lockedOnTarget: ['scaffold_same_target', 'contradict_same_target'].includes(targetDirective),
      slide,
      externalExaminer: normalizedExternal,
      activeSpeaker: nextSpeaker,
      phase: nextPhase,
      usedKeys: nextState.usedLadderKeys,
      usedExtProbes: nextState.usedExternalProbeIndices,
      askedQuestions: nextState.askedQuestions,
      turnIdx: nextState.turnCount,
    });
    finalText = sanitizeExaminerResponse(emergencyGuarded.text, {
      isOpening: false,
      shouldConclude: false,
      fallbackText: emergencyGuarded.text,
    }).text;
    finalMove = emergencyGuarded.move || finalMove;
    finalTargetFactIndex = emergencyGuarded.targetFactIndex ?? nextState.activeTargetFactIndex;
    chosenUsedKey = emergencyGuarded.usedKey || chosenUsedKey;
    chosenUsedExtProbeIdx = Number.isInteger(emergencyGuarded.usedExternalProbeIdx)
      ? emergencyGuarded.usedExternalProbeIdx
      : chosenUsedExtProbeIdx;
    usedOfflinePrompt = true;
  }

  // Always persist consumed ladder keys & external probe indices even on Gemini timeout/fallback!
  if (usedOfflinePrompt) {
    if (chosenUsedKey && !nextState.usedLadderKeys.includes(chosenUsedKey)) {
      nextState.usedLadderKeys.push(chosenUsedKey);
    }
    if (
      Number.isInteger(chosenUsedExtProbeIdx) &&
      !nextState.usedExternalProbeIndices.includes(chosenUsedExtProbeIdx)
    ) {
      nextState.usedExternalProbeIndices.push(chosenUsedExtProbeIdx);
    }
  }

  // Always resolve Exhibit Spotlight directly from the ACTUAL spoken finalText!
  finalExhibitHighlight = shouldConclude
    ? null
    : resolveExhibitHighlight(slide, finalText, {
        preferredLabel: engineMode === 'gemini' ? aiPreferredHighlight : null,
      });

  // Keep activeTargetFactIndex & activeQuestionFocus 100% locked in sync with finalText
  if (!shouldConclude) {
    let resolvedFinalTarget = Number.isInteger(finalTargetFactIndex)
      ? finalTargetFactIndex
      : inferTargetFactIndexForText(finalText, slide, {
          exhibitLabel: finalExhibitHighlight,
          fallbackIndex: nextState.activeTargetFactIndex ?? 0,
        });
    // Final strict target/question alignment guard: if finalText strongly targets a different fact
    // with 0 overlap on resolvedFinalTarget, synchronize to the actual tested fact!
    if (isQuestionMisalignedWithTarget(finalText, slide, resolvedFinalTarget)) {
      const alignedIdx = inferTargetFactIndexForText(finalText, slide, {
        exhibitLabel: finalExhibitHighlight,
        fallbackIndex: resolvedFinalTarget,
      });
      if (Number.isInteger(alignedIdx)) {
        resolvedFinalTarget = alignedIdx;
      }
    }
    nextState.activeTargetFactIndex = resolvedFinalTarget;
    nextState.activeQuestionFocus = buildQuestionFocusLabel(
      nextState.activeTargetFactIndex,
      finalExhibitHighlight,
      targetDirective
    );
    nextState.askedQuestions.push(finalText);
  } else {
    nextState.activeQuestionFocus = 'closure';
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
    targetFactIndex: shouldConclude ? null : nextState.activeTargetFactIndex,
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
      targetFactIndex: shouldConclude ? null : nextState.activeTargetFactIndex,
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
      activeTargetFactIndex: shouldConclude ? null : nextState.activeTargetFactIndex,
      attemptsOnCurrentTarget: nextState.attemptsOnCurrentTarget,
      activeQuestionFocus: nextState.activeQuestionFocus,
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
