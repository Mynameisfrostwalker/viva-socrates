import crypto from 'crypto';
import { generateStructuredSocraticJSON, resolveApiKey } from './geminiClient.js';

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
  counter: { label: 'Counter-Challenge', ladderLevel: 4 },
  hypothetical: { label: 'Hypothetical', ladderLevel: 5 },
  summarize: { label: 'Synthesis & Closure', ladderLevel: 6 },
  simplify: { label: 'Guided Breakdown', ladderLevel: 1 },
  redirect: { label: 'Socratic Redirect', ladderLevel: 2 },
  repeat: { label: 'Repeated Prompt', ladderLevel: 0 },
};

const VALID_EXPRESSIONS = new Set(['composed', 'probing', 'skeptical', 'stern', 'impressed']);

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'onto', 'upon', 'over', 'under',
  'when', 'what', 'which', 'where', 'while', 'whose', 'whom', 'will', 'would', 'could', 'should',
  'have', 'has', 'had', 'been', 'being', 'were', 'was', 'are', 'is', 'am', 'not', 'but', 'can',
  'may', 'might', 'must', 'also', 'very', 'more', 'most', 'less', 'least', 'some', 'such', 'than',
  'then', 'they', 'them', 'their', 'there', 'these', 'those', 'your', 'you', 'our', 'his', 'her',
  'its', 'because', 'since', 'about', 'after', 'before', 'during', 'between', 'through', 'without',
  'within', 'across', 'around', 'only', 'both', 'each', 'every', 'other', 'another', 'same',
  'just', 'like', 'well', 'even', 'still', 'much', 'many', 'make', 'made', 'does', 'did', 'done',
  'patient', 'patients', 'case', 'clinical', 'present', 'presents', 'presenting', 'finding',
  'findings', 'shows', 'seen', 'associated', 'commonly', 'typically', 'usually', 'causes', 'cause',
  'caused', 'causing', 'leads', 'lead', 'results', 'result', 'occurs', 'occur', 'characterized',
  'feature', 'features', 'called', 'known', 'include', 'includes', 'including', 'due', 'via',
  'per', 'use', 'used', 'using', 'think', 'believe', 'maybe', 'probably', 'sir', 'prof', 'doctor',
  'purely', 'simply', 'mainly', 'mostly', 'often', 'always', 'never',
  // Generic clinical boilerplate words that appear across unrelated MB II topics
  'serum', 'plasma', 'blood', 'level', 'levels', 'deficiency', 'disease', 'syndrome', 'disorder',
  'treatment', 'therapy', 'stage', 'type', 'normal', 'abnormal', 'elevated', 'reduced',
  'increased', 'decreased', 'increase', 'decrease', 'high', 'low', 'severe', 'mild', 'moderate',
  'risk', 'test', 'positive', 'negative', 'response', 'effect', 'effects', 'function', 'failure',
  'damage', 'injury', 'change', 'changes', 'count', 'value', 'values', 'rate', 'ratio', 'score',
  'index', 'panel', 'sample', 'absent', 'found', 'develops', 'develop', 'classic', 'typical',
  'characteristic', 'major', 'minor', 'main', 'key', 'important', 'first', 'second', 'line',
  'common', 'rare', 'acute', 'chronic', 'primary', 'secondary', 'cell', 'cells', 'tissue',
  'organ', 'fluid', 'body', 'adult', 'child', 'children', 'elderly', 'young', 'male', 'female',
  'day', 'days', 'week', 'weeks', 'hour', 'hours', 'year', 'years', 'vitamin', 'drug', 'drugs',
]);

const SHORT_MEDICAL_ALLOW = new Set([
  'ph', 'na', 'k', 'cl', 'ca', 'mg', 'fe', 'hb', 'ag', 'ig', 'cd', 't3', 't4', 'nk', 'il',
  'cr', 'bp', 'hr', 'gi', 'tb', 'iv', 'im', 'po', 'pt', 'b12', 'dm', 'htn', 'mi', 'pe', 'hf',
  'ra', 'oa', 'ms', 'mg', 'ct', 'us', 'ab', 'at', 'v1', 'v2', 'g1', 'g2', 's1', 's2', 'm1', 'm2',
]);

const MECHANISM_CUES = [
  /\bbecause\b/i, /\btherefore\b/i, /\bhence\b/i, /\bthus\b/i, /\bleads?\s+to\b/i, /\bresults?\s+in\b/i,
  /\binhibit/i, /\bblock/i, /\bactivat/i, /\bstimulat/i, /\bupregulat/i, /\bdownregulat/i,
  /\bbinds?\b/i, /\breceptor/i, /\benzyme/i, /\bpathway/i, /\bphosphorylat/i, /\bmediat/i,
  /\bcompensat/i, /\breabsor/i, /\bsecret/i, /\bexcret/i, /\bclear/i, /\bdegrad/i,
  /\btranslocat/i, /\bmutat/i, /\bdeletion\b/i, /\bsynthesis\b/i, /\bvasoconstrict/i,
  /\bvasodilat/i, /\bhaemolys|\bhemolys/i, /\bnecrosis\b/i, /\bapoptosis\b/i, /\bgranuloma/i,
  /\bcytokine/i, /\bcomplement\b/i, /\bantibod/i, /\bopsoni/i, /\bfibrosis\b/i, /\bischaem|\bischem/i,
  /\bhypoxia\b/i, /\boxidative\b/i, /\bion\s+channel/i, /\bco-?transport/i, /\bpump\b/i,
  /\bvia\b/i, /\bthrough\b/i, /\bby\s+[a-z]+ing\b/i, /\bprevent/i, /\bimpair/i, /\bdisrupt/i,
];

const POLARITY_OPPOSITES = [
  ['acidosis', 'alkalosis'],
  ['hyperkalemia', 'hypokalemia'],
  ['hypernatremia', 'hyponatremia'],
  ['hypercalcemia', 'hypocalcemia'],
  ['hyperglycemia', 'hypoglycemia'],
  ['hyperthyroidism', 'hypothyroidism'],
  ['gram positive', 'gram negative'],
  ['autosomal dominant', 'autosomal recessive'],
  ['agonist', 'antagonist'],
  ['inhibits', 'activates'],
  ['inhibition', 'activation'],
  ['conjugated', 'unconjugated'],
  ['microcytic', 'macrocytic'],
  ['reversible', 'irreversible'],
  ['bactericidal', 'bacteriostatic'],
  ['vasoconstriction', 'vasodilation'],
  ['prerenal', 'postrenal'],
  ['nephritic', 'nephrotic'],
  ['sympathetic', 'parasympathetic'],
  ['exudate', 'transudate'],
];

function containsWholeTerm(normText, term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(normText);
}

const GIVEAWAY_PATTERNS = [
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

export function normalizeMedicalText(text) {
  if (!text) return '';
  return String(text)
    .toLowerCase()
    .replace(/α/g, 'alpha')
    .replace(/β/g, 'beta')
    .replace(/γ/g, 'gamma')
    .replace(/δ/g, 'delta')
    .replace(/μ/g, 'micro')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/haem/g, 'hem')
    .replace(/anaemi/g, 'anemi')
    .replace(/leukaemi/g, 'leukemi')
    .replace(/oedem/g, 'edem')
    .replace(/diarrhoe/g, 'diarrhe')
    .replace(/faec/g, 'fec')
    .replace(/foet/g, 'fet')
    .replace(/oesophag/g, 'esophag')
    .replace(/paediat/g, 'pediat')
    .replace(/tumour/g, 'tumor')
    .replace(/kalaemi/g, 'kalemi')
    .replace(/calcaemi/g, 'calcemi')
    .replace(/natraemi/g, 'natremi')
    .replace(/glycaemi/g, 'glycemi')
    .replace(/uraemi/g, 'uremi')
    .replace(/ischaem/g, 'ischem')
    .replace(/sulph/g, 'sulf')
    .replace(/['’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractMedicalTokens(text) {
  const norm = normalizeMedicalText(text);
  const tokens = new Set();

  // Preserve chromosomal translocations and specific formulas like t(15;17), bcr-abl, g6pd
  const specialMatches = norm.match(/t\(\d+[;,]\d+\)|[a-z]+\d+[a-z0-9]*|\d+(?:\.\d+)?%?/g) || [];
  for (const m of specialMatches) {
    if (m.length >= 2) tokens.add(m);
  }

  const words = norm.split(/[^a-z0-9]+/).filter(Boolean);
  for (const w of words) {
    if (STOPWORDS.has(w)) continue;
    if (w.length >= 3 || SHORT_MEDICAL_ALLOW.has(w)) {
      tokens.add(w);
      // Light stem for plurals/verb forms (e.g., neutrophils -> neutrophil, inhibits -> inhibit)
      if (w.length > 5 && w.endsWith('s') && !w.endsWith('is') && !w.endsWith('us')) {
        tokens.add(w.slice(0, -1));
      }
    }
  }

  return tokens;
}

function tokenOverlapScore(answerTokens, targetText) {
  const targetTokens = extractMedicalTokens(targetText);
  if (targetTokens.size === 0 || answerTokens.size === 0) {
    return { score: 0, matched: [] };
  }

  const matched = [];
  for (const tok of targetTokens) {
    if (answerTokens.has(tok)) {
      matched.push(tok);
      continue;
    }
    // Prefix match for closely related medical roots (>= 6 chars, e.g., nephrotoxic / nephrotoxicity)
    if (tok.length >= 6) {
      const root = tok.slice(0, 6);
      for (const ansTok of answerTokens) {
        if (ansTok.length >= 6 && ansTok.startsWith(root)) {
          matched.push(tok);
          break;
        }
      }
    }
  }

  const denom = Math.min(targetTokens.size, 10);
  const score = Math.min(1, matched.length / Math.max(2, denom));
  return { score, matched };
}

function detectPolarityContradiction(studentAnswer, slide, strongFactsCount = 0) {
  // If candidate already strongly defended core facts, contrasting terms across
  // distinct lab/clinical axes (e.g., high ferritin + low TIBC) are not contradictions.
  if (strongFactsCount > 0) return false;
  const normAns = normalizeMedicalText(studentAnswer);
  if (!normAns) return false;
  const answerTokens = extractMedicalTokens(studentAnswer);

  const factsToCheck = [...(slide.coreFacts || []), ...(slide.distinctionTraps || [])];

  for (const fact of factsToCheck) {
    const normFact = normalizeMedicalText(fact);
    const { matched } = tokenOverlapScore(answerTokens, fact);
    if (matched.length < 2) continue;

    for (const [pos, neg] of POLARITY_OPPOSITES) {
      const factHasPos = containsWholeTerm(normFact, pos) && !containsWholeTerm(normFact, neg);
      const factHasNeg = containsWholeTerm(normFact, neg) && !containsWholeTerm(normFact, pos);
      const ansHasPos = containsWholeTerm(normAns, pos) && !containsWholeTerm(normAns, neg);
      const ansHasNeg = containsWholeTerm(normAns, neg) && !containsWholeTerm(normAns, pos);

      if ((factHasPos && ansHasNeg) || (factHasNeg && ansHasPos)) {
        return true;
      }
    }
  }

  return false;
}

export function matchAnswerAgainstSlide(studentAnswer, slide) {
  const answerTokens = extractMedicalTokens(studentAnswer);
  const strongFacts = [];
  const partialFacts = [];
  const matchedTermsSet = new Set();

  (slide.coreFacts || []).forEach((fact, idx) => {
    const { score, matched } = tokenOverlapScore(answerTokens, fact);
    for (const m of matched) matchedTermsSet.add(m);
    if (score >= 0.32 || matched.length >= 3) {
      strongFacts.push(idx);
    } else if (score >= 0.16 || matched.length >= 1) {
      partialFacts.push(idx);
    }
  });

  const matchedTraps = [];
  (slide.distinctionTraps || []).forEach((trap, idx) => {
    const { score, matched } = tokenOverlapScore(answerTokens, trap);
    for (const m of matched) matchedTermsSet.add(m);
    if (score >= 0.3 || matched.length >= 2) {
      matchedTraps.push(idx);
    }
  });

  const matchedFormulas = [];
  (slide.keyFormulasOrCutoffs || []).forEach((formula) => {
    const { score, matched } = tokenOverlapScore(answerTokens, formula);
    if (score >= 0.32 || matched.length >= 2) {
      matchedFormulas.push(formula);
    }
  });

  const hasMechanism = MECHANISM_CUES.some((rx) => rx.test(studentAnswer));
  const hasPolarityContradiction = detectPolarityContradiction(studentAnswer, slide, strongFacts.length);

  // Extract a clean medical term from the student's actual phrasing for Socratic echoing
  const rawWords = String(studentAnswer || '')
    .replace(/[^\w\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w.toLowerCase()));
  const echoedTerm =
    rawWords.find((w) => matchedTermsSet.has(normalizeMedicalText(w))) ||
    rawWords.sort((a, b) => b.length - a.length)[0] ||
    null;

  return {
    strongFacts,
    partialFacts,
    matchedTraps,
    matchedFormulas,
    matchedTerms: Array.from(matchedTermsSet),
    hasMechanism,
    hasPolarityContradiction,
    echoedTerm,
    wordCount: String(studentAnswer || '').trim().split(/\s+/).filter(Boolean).length,
  };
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

  if (match.hasPolarityContradiction && match.strongFacts.length === 0) {
    return { assessment: 'wrong_direction', match };
  }

  if (match.strongFacts.length >= 1 || match.matchedFormulas.length >= 1 || match.matchedTraps.length >= 1) {
    if (match.hasPolarityContradiction) {
      return { assessment: 'partial', match };
    }
    if (match.hasMechanism || match.strongFacts.length >= 2 || match.wordCount >= 16) {
      return { assessment: 'correct_deep', match };
    }
    return { assessment: 'correct_surface', match };
  }

  if (match.partialFacts.length >= 1) {
    if (match.hasPolarityContradiction) {
      return { assessment: 'wrong_direction', match };
    }
    return { assessment: 'partial', match };
  }

  if (match.wordCount <= 2) {
    return { assessment: 'dont_know', match };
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

function hasGiveawayAntiPattern(text) {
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

  // Filter out any individual sentence that leaks an answer or uses passive anti-patterns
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

  // Fallback across all remaining ladder categories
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

function computeExpression(assessment, difficulty, shouldConclude) {
  if (shouldConclude) {
    return assessment === 'correct_deep' ? 'impressed' : difficulty === 'impossible' ? 'stern' : 'composed';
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

function pickSignaturePrefix(lecturer, turnIndex) {
  const phrases = lecturer?.examinerStyle?.signaturePhrases || [];
  if (phrases.length === 0) return '';
  const chosen = phrases[turnIndex % phrases.length];
  // Only use short phrases as natural conversational prefixes
  if (chosen && chosen.split(/\s+/).length <= 12 && !hasGiveawayAntiPattern(chosen)) {
    return chosen.replace(/[.!?]+$/, '');
  }
  return '';
}

function buildOfflineFallbackResponse({
  lecturer,
  slide,
  difficulty,
  assessment,
  match,
  sessionState,
  shouldConclude,
}) {
  const turnIdx = sessionState.turnCount;
  const usedKeys = sessionState.usedLadderKeys || [];
  const exhibitItems = slide.exhibit?.items || [];
  const spotlightItem =
    exhibitItems.find((i) => i.flag === 'CRITICAL' || i.flag === 'HIGH' || i.flag === 'LOW') ||
    exhibitItems[turnIdx % Math.max(1, exhibitItems.length)] ||
    null;

  if (assessment === 'repeat') {
    const lastExaminerTurn = [...(sessionState.turns || [])].reverse().find((t) => t.role === 'examiner');
    const repeated =
      lastExaminerTurn?.text ||
      slide.openingVignette?.[difficulty] ||
      `Look back at ${slide.title} — what mechanism drives the primary finding on the desk?`;
    const lead = difficulty === 'impossible' ? 'Listen carefully this time.' : 'Certainly. Let me repeat that.';
    return {
      text: `${lead} ${repeated}`,
      move: 'repeat',
      usedKey: null,
      exhibitHighlight: lastExaminerTurn?.exhibitHighlight || spotlightItem?.label || null,
    };
  }

  if (shouldConclude) {
    const closingLine =
      difficulty === 'impossible'
        ? 'Time is up at this table. Step back and review your examiner marking sheet to see what held under fire and what cracked.'
        : 'Time has elapsed for this station. That concludes the oral viva — your marking sheet and slide audit are now ready.';
    return {
      text: closingLine,
      move: 'summarize',
      usedKey: null,
      exhibitHighlight: null,
    };
  }

  if (assessment === 'begs_for_answer') {
    const next = pickUnusedLadderQuestion(slide, ['clarifying', 'probing'], usedKeys);
    const promptQ =
      next?.question ||
      (spotlightItem
        ? `Start from ${spotlightItem.label} at ${spotlightItem.value} — what primary physiological disturbance does that alone point toward?`
        : `Strip away the textbook label and start from first principles: what initial cellular or physiological derangement begins this process?`);
    const refusal =
      difficulty === 'impossible'
        ? 'If I hand you the answer across this table, you will collapse before the real MB II panel.'
        : 'I cannot hand you the answer during an examination — reason it out with me.';
    return {
      text: `${refusal} ${promptQ}`,
      move: 'redirect',
      usedKey: next?.key || null,
      exhibitHighlight: pickExhibitHighlight(slide, promptQ, spotlightItem?.label, turnIdx),
    };
  }

  if (assessment === 'dont_know') {
    const next = pickUnusedLadderQuestion(slide, ['clarifying', 'probing'], usedKeys);
    const scaffoldQ = spotlightItem
      ? `Forget the final label for a second and look strictly at ${spotlightItem.label}, which reads ${spotlightItem.value}. What single normal physiological process must fail to produce that change?`
      : next?.question ||
        `Let us step down to first principles on ${slide.title}. Which organ system or cellular target is hit first, and what happens to its normal function?`;
    const opener =
      difficulty === 'impossible'
        ? 'Silence earns zero marks, candidate, so break it down.'
        : 'Pause and simplify — do not guess blindly.';
    return {
      text: `${opener} ${scaffoldQ}`,
      move: 'simplify',
      usedKey: null,
      exhibitHighlight: spotlightItem?.label || null,
    };
  }

  if (assessment === 'wrong_direction') {
    const next = pickUnusedLadderQuestion(slide, ['counter', 'clarifying', 'probing'], usedKeys);
    const echo = match?.echoedTerm ? `You leaned on ${match.echoedTerm}, yet` : 'Re-examine that claim carefully —';
    const counterQ =
      next?.question ||
      (spotlightItem
        ? `if your premise were true, how would you reconcile it with ${spotlightItem.label} reading ${spotlightItem.value} on the exhibit?`
        : `if that mechanism applied here, what contradiction would immediately appear in this patient's presentation?`);
    const questionText = next?.question
      ? `${match?.echoedTerm ? `Pause on ${match.echoedTerm}.` : 'Hold on — test that assumption.'} ${next.question}`
      : `${echo} ${counterQ}`;
    return {
      text: questionText,
      move: 'counter',
      usedKey: next?.key || null,
      exhibitHighlight: pickExhibitHighlight(slide, questionText, spotlightItem?.label, turnIdx),
    };
  }

  if (assessment === 'partial') {
    const preferred = turnIdx % 2 === 0 ? ['clarifying', 'probing', 'connecting'] : ['probing', 'clarifying', 'counter'];
    const next = pickUnusedLadderQuestion(slide, preferred, usedKeys);
    const lead = match?.echoedTerm
      ? `You touched on ${match.echoedTerm}, which is only half the bridge.`
      : 'You are circling the mechanism without closing the loop.';
    const q =
      next?.question ||
      `What exact intermediate step links that finding to the clinical syndrome on the desk?`;
    return {
      text: `${lead} ${q}`,
      move: next?.move || 'clarifying',
      usedKey: next?.key || null,
      exhibitHighlight: pickExhibitHighlight(slide, q, null, turnIdx),
    };
  }

  if (assessment === 'correct_surface') {
    const preferred = difficulty === 'impossible' ? ['probing', 'counter', 'connecting'] : ['probing', 'connecting', 'clarifying'];
    const next = pickUnusedLadderQuestion(slide, preferred, usedKeys);
    const lead = match?.echoedTerm
      ? `Naming ${match.echoedTerm} is a buzzword, not an explanation.`
      : 'Do not stop at the textbook headline.';
    const q =
      next?.question ||
      `Walk me through the exact molecular or physiological mechanism that makes that happen.`;
    return {
      text: `${lead} ${q}`,
      move: next?.move || 'probing',
      usedKey: next?.key || null,
      exhibitHighlight: pickExhibitHighlight(slide, q, null, turnIdx),
    };
  }

  // assessment === 'correct_deep'
  let preferred;
  if (difficulty === 'impossible') {
    preferred =
      turnIdx % 2 === 0
        ? ['counter', 'hypothetical', 'connecting', 'probing']
        : ['connecting', 'hypothetical', 'counter', 'probing'];
  } else if (difficulty === 'hard') {
    preferred = ['connecting', 'counter', 'hypothetical', 'probing'];
  } else {
    preferred = ['connecting', 'hypothetical', 'probing', 'counter'];
  }

  // Final turn before closure: ask a crisp synthesis prompt
  if (turnIdx >= sessionState.maxTurns - 1) {
    const synthLead =
      difficulty === 'impossible'
        ? 'Good — now defend the whole picture before the bell.'
        : 'Sound reasoning.';
    const synthQ = `${synthLead} In one tight clinical sentence, how do you tie the core mechanism here to the single highest-stakes bedside decision for this patient?`;
    return {
      text: synthQ,
      move: 'summarize',
      usedKey: null,
      exhibitHighlight: spotlightItem?.label || null,
    };
  }

  const next = pickUnusedLadderQuestion(slide, preferred, usedKeys);
  const sig = pickSignaturePrefix(lecturer, turnIdx);
  const praise =
    difficulty === 'impossible'
      ? 'Hold your ground — I am not convinced yet.'
      : sig && turnIdx % 2 === 1
        ? `${sig}.`
        : 'Good reasoning.';
  const q =
    next?.question ||
    `Now take it across disciplines: if a key compensatory parameter on this exhibit suddenly reversed, what cascade would unfold next?`;
  return {
    text: `${praise} ${q}`,
    move: next?.move || preferred[0],
    usedKey: next?.key || null,
    exhibitHighlight: pickExhibitHighlight(slide, q, null, turnIdx),
  };
}

function buildOpeningText({ lecturer, slide, difficulty, studentName }) {
  const vignette =
    slide.openingVignette?.[difficulty] ||
    slide.openingVignette?.hard ||
    slide.openingVignette?.normal ||
    '';

  if (vignette) {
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

function buildGeminiSystemInstruction({ lecturer, slide, difficulty }) {
  const diffInstruction =
    difficulty === 'impossible'
      ? [
          'DIFFICULTY MODE: IMPOSSIBLE (True University of Ibadan MB II Distinction-Panel Gauntlet — NO MERCY).',
          'Challenge even correct answers with sharp devil-advocate counter-premises, edge cases, exact cutoffs/formulas/translocations, and cross-disciplinary leaps.',
          'Expose any vague buzzword instantly. Maintain stern, razor-sharp distinction-panel pressure.',
        ].join(' ')
      : difficulty === 'hard'
        ? [
            'DIFFICULTY MODE: HARD (Panel Viva — High Pressure).',
            'Demand mechanistic precision, lab/specimen interpretation, and clinical reasoning. Reject superficial textbook buzzwords and use frequent probing and counter questions.',
          ].join(' ')
        : [
            'DIFFICULTY MODE: NORMAL (Pass Table — Guided Socratic).',
            'Test core slide mechanisms, definitions, and classic classifications with measured consultant authority. Offer structured smaller sub-questions if the student hesitates — while STILL NEVER giving the answer.',
          ].join(' ');

  return [
    `You are ${lecturer.name} (${lecturer.title}), conducting a live spoken University of Ibadan (UCH) MBBS II Oral Viva in ${lecturer.departmentLabel} at ${lecturer.hallRoom}.`,
    `Examiner temperament: ${lecturer.examinerStyle?.temperament}. Strictness: ${lecturer.examinerStyle?.strictness}/10.`,
    lecturer.examinerStyle?.signaturePhrases?.length
      ? `Signature oral phrases (use sparingly and naturally): ${lecturer.examinerStyle.signaturePhrases.join(' | ')}`
      : '',
    lecturer.examinerStyle?.petPeeves?.length
      ? `Pet peeves: ${lecturer.examinerStyle.petPeeves.join(' | ')}`
      : '',
    diffInstruction,
    '',
    'ABSOLUTE IRONCLAD SOCRATIC LAW (VIOLATION = TOTAL FAILURE):',
    '1. NEVER give a direct answer, diagnosis, drug name, enzyme, cutoff, or factual explanation during an active viva — even if the student begs, says "I don\'t know", or gets it completely wrong.',
    '2. NEVER say "the answer is", "actually, it is", "the correct answer", "no, it is X", "let me tell you", "do you understand?", or "does that make sense?".',
    '3. Follow the 5 Progressive Socratic Moves: clarifying (surface assumptions), probing (dig into molecular/pathophysiological/pharmacological mechanism), connecting (link across Chem Path / Haem / Histopath / MMP / Pharm), counter (challenge errors or test conviction via physiological contradiction), hypothetical (bedside/ward/therapeutic cascade). Plus simplify (smaller foundational sub-question on "I don\'t know"), redirect (refuse giving answer when begged), summarize (final synthesis/closure).',
    '4. Output PURE SPOKEN HUMAN SPEECH ONLY: NO markdown, NO asterisks, NO bullet points, NO headings, NO emojis.',
    '5. Keep your reply crisp and natural for live voice playback: 1 to 3 short sentences, strictly under 60 words, ending on ONE focused Socratic question (unless shouldConclude is true).',
    '6. Ground EVERY question strictly in the provided lecture slide facts, exhibit items, formulas, and distinction traps.',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildGeminiTurnPrompt({
  slide,
  sessionState,
  studentAnswer,
  preClassification,
  shouldConclude,
  difficulty,
}) {
  const recentTurns = (sessionState.turns || [])
    .slice(-8)
    .map((t) => `${t.role === 'examiner' ? 'EXAMINER' : 'CANDIDATE'} (${t.move || 'answer'}): ${t.text}`)
    .join('\n');

  const exhibitText = (slide.exhibit?.items || [])
    .map((i) => `- ${i.label}: ${i.value} [${i.flag}]`)
    .join('\n');

  const factsText = (slide.coreFacts || [])
    .map((f, idx) => {
      const status = sessionState.coveredFactIndices.includes(idx) ? '[COVERED]' : '[UNCOVERED]';
      return `${idx}. ${status} ${f}`;
    })
    .join('\n');

  const trapsText = (slide.distinctionTraps || [])
    .map((t, idx) => `${idx}. ${t}`)
    .join('\n');

  const formulasText = (slide.keyFormulasOrCutoffs || []).join(' | ');

  const unusedLadder = {};
  const usedSet = new Set(sessionState.usedLadderKeys || []);
  for (const [m, arr] of Object.entries(slide.socraticLadder || {})) {
    const avail = (arr || []).filter((_, i) => !usedSet.has(`${m}:${i}`));
    if (avail.length > 0) unusedLadder[m] = avail;
  }

  return [
    `SLIDE TOPIC: ${slide.title} (Source: ${slide.sourceFile})`,
    `TURN STATUS: Student response #${sessionState.turnCount + 1} of ${sessionState.maxTurns}. Difficulty: ${difficulty.toUpperCase()}.`,
    shouldConclude
      ? 'FINAL TURN INSTRUCTION: The viva time has elapsed. Set shouldConclude=true, move="summarize", and deliver a brief, authentic in-character closing remark (1-2 sentences) telling the candidate the station is concluded and their Examiner Marking Sheet is ready — STILL do NOT lecture or list answers here.'
      : 'ACTIVE TURN INSTRUCTION: Set shouldConclude=false and ask ONE sharp, slide-grounded Socratic question advancing the viva.',
    '',
    'EXAMINATION DESK EXHIBIT:',
    exhibitText || 'None',
    '',
    'SLIDE CORE FACTS (FOR EXAMINER EYES ONLY — NEVER REVEAL DIRECTLY):',
    factsText || 'None',
    '',
    'DISTINCTION TRAPS (ESPECIALLY FOR HARD / IMPOSSIBLE):',
    trapsText || 'None',
    '',
    `KEY FORMULAS / CUTOFFS (NEVER REVEAL DIRECTLY): ${formulasText || 'None'}`,
    '',
    `AVAILABLE UNUSED LADDER QUESTIONS: ${JSON.stringify(unusedLadder)}`,
    '',
    'CONVERSATION SO FAR:',
    recentTurns,
    '',
    `LATEST CANDIDATE UTTERANCE: "${studentAnswer}"`,
    `PRELIMINARY ENGINE SIGNAL: assessment=${preClassification.assessment}, matchedFactIndices=${JSON.stringify(preClassification.match.strongFacts)}, hasMechanism=${preClassification.match.hasMechanism}, contradiction=${preClassification.match.hasPolarityContradiction}`,
    '',
    'Respond with STRICT JSON matching this exact schema:',
    '{',
    '  "text": "<1-3 crisp spoken sentences, <= 60 words, NO markdown, ending in a single Socratic question unless shouldConclude=true>",',
    '  "move": "clarifying" | "probing" | "connecting" | "counter" | "hypothetical" | "simplify" | "redirect" | "summarize",',
    '  "assessment": "correct_deep" | "correct_surface" | "partial" | "wrong_direction" | "dont_know" | "begs_for_answer",',
    '  "expression": "composed" | "probing" | "skeptical" | "stern" | "impressed",',
    '  "exhibitHighlight": "<exact label of one item from EXAMINATION DESK EXHIBIT or null>",',
    '  "matchedFactIndices": [<integer indices of SLIDE CORE FACTS genuinely demonstrated by the candidate in this turn>],',
    '  "shouldConclude": true | false',
    '}',
  ].join('\n');
}

export async function startVivaSession({
  lecturer,
  slide,
  difficulty = 'normal',
  studentName = 'Candidate',
  apiKey = '',
}) {
  const diff = normalizeDifficulty(difficulty);
  const cfg = DIFFICULTY_CONFIG[diff];
  const cleanStudentName = String(studentName || 'Candidate').trim().slice(0, 60) || 'Candidate';

  const baseOpening = buildOpeningText({
    lecturer,
    slide,
    difficulty: diff,
    studentName: cleanStudentName,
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
      const systemInstruction = buildGeminiSystemInstruction({ lecturer, slide, difficulty: diff });
      const prompt = [
        `SLIDE TOPIC: ${slide.title} (${slide.sourceFile})`,
        `CANDIDATE NAME: ${cleanStudentName}`,
        `REFERENCE OPENING VIGNETTE: ${baseOpening}`,
        `EXHIBIT ITEMS: ${(slide.exhibit?.items || []).map((i) => `${i.label}: ${i.value} [${i.flag}]`).join(' | ')}`,
        '',
        'Deliver the opening oral viva vignette and opening Socratic question in your authentic lecturer voice (2 to 4 crisp spoken sentences, <= 90 words, NO markdown, NEVER reveal the answer).',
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
      // Seamless fallback to curated slide opening vignette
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
    },
    telemetry: {
      stressIndex: sessionState.stressIndex,
      ladderLevel: 0,
      turnCount: 0,
      maxTurns: cfg.maxTurns,
      factCoveragePct: 0,
    },
    exhibit: slide.exhibit,
    lecturer,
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
  apiKey = '',
}) {
  const diff = normalizeDifficulty(sessionState?.difficulty);
  const cfg = DIFFICULTY_CONFIG[diff];

  // Deep-clone compact session state so input is never mutated in place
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

  // Handle "Repeat Question" cleanly without advancing turn count
  if (isRepeat) {
    const offline = buildOfflineFallbackResponse({
      lecturer,
      slide,
      difficulty: diff,
      assessment: 'repeat',
      match: pre.match,
      sessionState: nextState,
      shouldConclude: false,
    });
    const stressDelta = cfg.stressDelta.repeat || 1;
    nextState.stressIndex = Math.min(100, Math.max(8, nextState.stressIndex + stressDelta));
    nextState.peakStressIndex = Math.max(nextState.peakStressIndex, nextState.stressIndex);
    const factCoveragePct = computeFactCoveragePct(nextState.coveredFactIndices, slide.coreFacts);
    const expression = computeExpression('repeat', diff, false);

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
      },
      telemetry: {
        stressIndex: nextState.stressIndex,
        ladderLevel: nextState.ladderLevel,
        turnCount: nextState.turnCount,
        maxTurns: nextState.maxTurns,
        factCoveragePct,
      },
      engineMode: 'offline',
    };
  }

  // Record student turn and metrics
  const numericRespTime = Number(responseTimeSec);
  if (Number.isFinite(numericRespTime) && numericRespTime > 0 && numericRespTime < 600) {
    nextState.responseTimesSec.push(Math.round(numericRespTime * 10) / 10);
  }

  if (!isForceConclude) {
    nextState.turnCount += 1;
    nextState.turns.push({
      index: nextState.turnCount,
      role: 'student',
      text: cleanStudentText,
      responseTimeSec: Number.isFinite(numericRespTime) ? Math.round(numericRespTime * 10) / 10 : undefined,
      matchedFactIndices: pre.match.strongFacts,
      timestamp: now,
    });
  }

  // Merge deterministic fact & formula coverage
  const coveredSet = new Set(nextState.coveredFactIndices);
  const partialSet = new Set(nextState.partialFactIndices);
  const trapSet = new Set(nextState.testedTrapIndices);
  const formulaSet = new Set(nextState.formulasMentioned);

  for (const idx of pre.match.strongFacts) coveredSet.add(idx);
  for (const idx of pre.match.partialFacts) {
    if (!coveredSet.has(idx)) partialSet.add(idx);
  }
  for (const idx of pre.match.matchedTraps) trapSet.add(idx);
  for (const f of pre.match.matchedFormulas) formulaSet.add(f);

  nextState.coveredFactIndices = Array.from(coveredSet).sort((a, b) => a - b);
  nextState.partialFactIndices = Array.from(partialSet).filter((i) => !coveredSet.has(i)).sort((a, b) => a - b);
  nextState.testedTrapIndices = Array.from(trapSet).sort((a, b) => a - b);
  nextState.formulasMentioned = Array.from(formulaSet);

  const provisionalCoveragePct = computeFactCoveragePct(nextState.coveredFactIndices, slide.coreFacts);

  // Decide whether viva should conclude on this turn
  const hitMaxTurns = nextState.turnCount >= nextState.maxTurns;
  const earlyMasteryNormal =
    diff === 'normal' &&
    nextState.turnCount >= 4 &&
    provisionalCoveragePct >= 75 &&
    pre.assessment === 'correct_deep';
  const earlyMasteryHard =
    diff === 'hard' &&
    nextState.turnCount >= 6 &&
    provisionalCoveragePct >= 80 &&
    pre.assessment === 'correct_deep';

  let shouldConclude = Boolean(isForceConclude || hitMaxTurns || earlyMasteryNormal || earlyMasteryHard);

  // Always prepare a bulletproof offline Socratic fallback (used directly if offline, or as sanitizer guardrail for Gemini)
  const offlineFallback = buildOfflineFallbackResponse({
    lecturer,
    slide,
    difficulty: diff,
    assessment: isForceConclude ? 'correct_deep' : pre.assessment,
    match: pre.match,
    sessionState: { ...nextState, turnCount: Math.max(0, nextState.turnCount - 1) },
    shouldConclude,
  });

  let finalAssessment = isForceConclude ? 'correct_deep' : pre.assessment;
  let finalMove = offlineFallback.move;
  let finalText = offlineFallback.text;
  let finalExpression = computeExpression(finalAssessment, diff, shouldConclude);
  let finalExhibitHighlight = offlineFallback.exhibitHighlight;
  let engineMode = 'offline';

  const effectiveKey = resolveApiKey(apiKey);
  const skipGeminiForDeterministicAction = isForceConclude;

  if (effectiveKey && !skipGeminiForDeterministicAction) {
    try {
      const systemInstruction = buildGeminiSystemInstruction({ lecturer, slide, difficulty: diff });
      const prompt = buildGeminiTurnPrompt({
        slide,
        sessionState: { ...nextState, turnCount: Math.max(0, nextState.turnCount - 1) },
        studentAnswer: cleanStudentText,
        preClassification: pre,
        shouldConclude,
        difficulty: diff,
      });

      const aiRes = await generateStructuredSocraticJSON({
        apiKey: effectiveKey,
        systemInstruction,
        prompt,
        temperature: diff === 'impossible' ? 0.72 : 0.62,
        maxOutputTokens: 420,
        thinkingBudget: 0,
        timeoutMs: 18000,
      });

      if (aiRes && typeof aiRes.text === 'string' && aiRes.text.trim()) {
        // Respect hard anti-begging / anti-dont-know classifications even if LLM softens them
        const validAssessments = new Set([
          'correct_deep',
          'correct_surface',
          'partial',
          'wrong_direction',
          'dont_know',
          'begs_for_answer',
        ]);
        if (pre.assessment === 'begs_for_answer' || pre.assessment === 'dont_know') {
          finalAssessment = pre.assessment;
        } else if (validAssessments.has(aiRes.assessment)) {
          finalAssessment = aiRes.assessment;
        }

        // Merge LLM-verified fact coverage indices (validated within bounds)
        if (Array.isArray(aiRes.matchedFactIndices)) {
          const maxFactIdx = (slide.coreFacts?.length || 0) - 1;
          for (const idx of aiRes.matchedFactIndices) {
            const n = Number(idx);
            if (Number.isInteger(n) && n >= 0 && n <= maxFactIdx) {
              coveredSet.add(n);
            }
          }
          nextState.coveredFactIndices = Array.from(coveredSet).sort((a, b) => a - b);
          nextState.partialFactIndices = nextState.partialFactIndices.filter((i) => !coveredSet.has(i));
        }

        const aiWantsConclude = Boolean(aiRes.shouldConclude) && nextState.turnCount >= Math.max(4, nextState.maxTurns - 2);
        shouldConclude = Boolean(shouldConclude || (diff !== 'impossible' && aiWantsConclude));

        const validMoves = new Set(Object.keys(MOVE_META));
        if (shouldConclude) {
          finalMove = 'summarize';
        } else if (finalAssessment === 'begs_for_answer') {
          finalMove = 'redirect';
        } else if (finalAssessment === 'dont_know') {
          finalMove = 'simplify';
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

        if (VALID_EXPRESSIONS.has(aiRes.expression)) {
          finalExpression = aiRes.expression;
        } else {
          finalExpression = computeExpression(finalAssessment, diff, shouldConclude);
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
      // Fall back transparently to our slide-grounded offline Socratic turn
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
  }

  // Update hesitation / stress telemetry
  if (finalAssessment === 'dont_know') nextState.dontKnowCount += 1;
  if (finalAssessment === 'begs_for_answer') nextState.beggedCount += 1;

  let stressDelta = cfg.stressDelta[finalAssessment] ?? 4;
  // Hesitation penalty if candidate took > 22s to reply
  if (Number.isFinite(numericRespTime) && numericRespTime > 22) {
    stressDelta += diff === 'impossible' ? 6 : 3;
  }
  if (shouldConclude) {
    stressDelta = Math.min(stressDelta, 0);
  }

  nextState.stressIndex = Math.min(100, Math.max(10, Math.round(nextState.stressIndex + stressDelta)));
  nextState.peakStressIndex = Math.max(nextState.peakStressIndex, nextState.stressIndex);

  const moveInfo = MOVE_META[finalMove] || MOVE_META.probing;
  const targetLadderLevel =
    finalMove === 'simplify' || finalMove === 'redirect'
      ? Math.max(1, nextState.ladderLevel)
      : Math.max(nextState.ladderLevel, moveInfo.ladderLevel);

  nextState.ladderLevel = shouldConclude ? 6 : Math.min(6, targetLadderLevel);
  nextState.lastMove = finalMove;
  nextState.concluded = shouldConclude;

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
  });

  const factCoveragePct = computeFactCoveragePct(nextState.coveredFactIndices, slide.coreFacts);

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
    },
    telemetry: {
      stressIndex: nextState.stressIndex,
      ladderLevel: nextState.ladderLevel,
      turnCount: nextState.turnCount,
      maxTurns: nextState.maxTurns,
      factCoveragePct,
    },
    engineMode,
  };
}

export function computeFactCoveragePct(coveredIndices, coreFacts) {
  const total = Array.isArray(coreFacts) ? coreFacts.length : 0;
  if (total === 0) return 0;
  const uniqueCount = new Set(coveredIndices || []).size;
  return Math.min(100, Math.round((uniqueCount / total) * 100));
}
