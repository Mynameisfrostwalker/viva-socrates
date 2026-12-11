import crypto from 'crypto';
import {
  getDistinctionBluffTrapsForDepartment,
  getExternalExaminerById,
  getGenericSideEffects,
  getHighYieldUiPattern,
  getRapidFireDrugBaskets,
  pickExternalExaminerForDepartment,
  pickWrittenEssayForSlide,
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
  opening: { label: 'Opening Question', ladderLevel: 0 },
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

// ============================================================================
// AUTHENTIC UI MBBS PART II CALIBRATION HELPERS (2026 ESSAYS, VAGUE ADR GATE, BLUFF TRAPS)
// ============================================================================

const PECULIAR_PHARM_TOXICITY_RX =
  /\b(?:rhabdomyolysis|myopath\w*|myositis|nephrotox\w*|ototox\w*|hepatotox\w*|cardiotox\w*|cardiomyopath\w*|pulmonary\s+fibrosis|fibrosis|neuropath\w*|gingival\s+hyperplasia|hyperplasia|hyperkalaem\w*|hyperkalem\w*|hypokalaem\w*|hypokalem\w*|hypoglycaem\w*|hypoglycem\w*|lactic\s+acidosis|agranulocyt\w*|myelosuppress\w*|aplastic|pancytopen\w*|haemorrhagic\s+cystitis|hemorrhagic\s+cystitis|acrolein|red\s+man|stevens[- ]johnson|\bsjs\b|\bten\b|toxic\s+epidermal|tendon\s+rupture|tendinitis|bronchospasm|angioedema|dry\s+cough|cushing\w*|osteoporos\w*|osteomalacia|teratogen\w*|fetal\s+hydantoin|neural\s+tube|spina\s+bifida|ebstein|drug[- ]induced\s+lupus|lupus|\bsiadh\b|hyponatraem\w*|hyponatrem\w*|cinchonism|xanthopsia|extrapyramidal|\beps\b|\bnms\b|neuroleptic\s+malignant|tardive\s+dyskinesia|dystonia|akathisia|serotonin\s+syndrome|malignant\s+hyperthermia|apnoea|apnea|miosis|pinpoint|respiratory\s+depression|bleeding|haemorrhage|hemorrhage|thrombocytopen\w*|megaloblastic|sideroblastic|fanconi|encephalopath\w*|disulfiram|qt\s+prolong\w*|torsades|arrhythmia\w*|ataxia|nystagmus|diplopia|pancreatitis|hyperuricaem\w*|hyperuricem\w*|gout|hypothyroid\w*|hyperthyroid\w*|goitre|alopecia|lipodystroph\w*|ankle\s+oedema|pedal\s+oedema|constipation|biliary\s+colic|hirsutism|grey\s+baby|gray\s+baby|teeth\s+discolouration|cartilage|kernicterus|methaemoglobinaem\w*|haemolysis|hemolysis|g6pd|hpa[- ]axis|adrenal\s+suppression|peptic\s+ulcer\w*|reye\w*|salicylism|tinnitus|avascular\s+necrosis|cataract\w*|corneal|photosensitiv\w*|nephrogenic\s+diabetes|seizure\w*|norpethidine|normeperidine)\b/i;

const ADR_QUESTION_CUE_RX =
  /\b(?:adverse|side\s+effect|toxicit\w*|\badrs?\b|unwanted\s+effect|peculiar|dose[- ]?limiting|complication|harm|drawback)\b/i;

export function buildEffectiveSlideForSession(slide, lecturer, opts = {}) {
  if (!slide) return { effectiveSlide: slide, essayQuestion: null };
  const essayDefense = Boolean(opts?.essayDefense);
  if (!essayDefense) {
    return { effectiveSlide: slide, essayQuestion: null };
  }

  const department = String(lecturer?.department || opts?.department || '').trim().toLowerCase();
  const essayId = opts?.essayId || opts?.essayQuestion?.id || null;
  const essay = pickWrittenEssayForSlide(department, slide, essayId);
  if (!essay) {
    return { effectiveSlide: slide, essayQuestion: null };
  }

  const dedupeMerge = (primary = [], secondary = [], maxLen = 10) => {
    const out = [];
    const seen = new Set();
    for (const item of [...primary, ...secondary]) {
      const clean = String(item || '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase().slice(0, 64);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
      if (out.length >= maxLen) break;
    }
    return out;
  };

  const baseLadder = slide.socraticLadder || {};
  const essayFollowUps = Array.isArray(essay.socraticFollowUps) ? essay.socraticFollowUps : [];

  const effectiveSlide = {
    ...slide,
    coreFacts: dedupeMerge(essay.coreFacts || [], slide.coreFacts || [], 9),
    distinctionTraps: dedupeMerge(essay.distinctionTraps || [], slide.distinctionTraps || [], 6),
    keyFormulasOrCutoffs: dedupeMerge(
      essay.keyFormulasOrCutoffs || [],
      slide.keyFormulasOrCutoffs || [],
      6
    ),
    socraticLadder: {
      clarifying: dedupeMerge(essayFollowUps.slice(0, 1), baseLadder.clarifying || [], 6),
      probing: dedupeMerge(essayFollowUps, baseLadder.probing || [], 8),
      connecting: dedupeMerge(baseLadder.connecting || [], [], 6),
      counter: dedupeMerge(essayFollowUps.slice(1), baseLadder.counter || [], 6),
      hypothetical: dedupeMerge(baseLadder.hypothetical || [], [], 6),
    },
  };

  return {
    effectiveSlide,
    essayQuestion: {
      id: essay.id,
      code: essay.code,
      paper: essay.paper,
      title: essay.title,
      openerPrompt: essay.openerPrompt,
      socraticFollowUps: essayFollowUps,
    },
  };
}

export function detectVaguePharmacologyAdr({
  studentAnswer,
  department,
  previousExaminerQuestion = '',
  preMatch = null,
}) {
  if (String(department || '').trim().toLowerCase() !== 'pharmacology') {
    return { rejected: false, citedGeneric: [] };
  }
  const clean = String(studentAnswer || '').trim();
  if (!clean) return { rejected: false, citedGeneric: [] };

  const norm = normalizeMedicalText(clean);
  const genericList = getGenericSideEffects();
  const citedGenericRaw = [];
  for (const term of genericList) {
    const normTerm = normalizeMedicalText(term);
    if (!normTerm) continue;
    const rx = new RegExp(`\\b${normTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (rx.test(norm) && !citedGenericRaw.includes(term)) {
      citedGenericRaw.push(term);
    }
  }
  // Drop redundant compound phrases when their constituent terms are already matched (e.g., "nausea and vomiting" alongside "nausea", "vomiting")
  const citedGeneric = citedGenericRaw.filter((term, _, arr) => {
    const nt = normalizeMedicalText(term);
    const words = nt.split(/\s+/).filter((w) => w.length > 2 && w !== 'and');
    if (words.length <= 1) return true;
    const matchedSingleParts = words.filter((w) =>
      arr.some((other) => other !== term && normalizeMedicalText(other) === w)
    );
    return matchedSingleParts.length < 2;
  });

  if (citedGeneric.length === 0) {
    return { rejected: false, citedGeneric: [] };
  }

  // If the student ALSO cited any peculiar/dose-limiting organ toxicity, accept it!
  if (PECULIAR_PHARM_TOXICITY_RX.test(clean)) {
    return { rejected: false, citedGeneric };
  }

  // Strip the generic ADR phrases and verify if any non-generic defended mechanism/toxicity remained
  const isAdrProbe = ADR_QUESTION_CUE_RX.test(previousExaminerQuestion);
  const defendedCount = preMatch?.defendedFacts?.length || 0;
  const wordCount = preMatch?.wordCount || clean.split(/\s+/).filter(Boolean).length;

  // Trigger rejection if examiner asked for ADRs/toxicities, OR if answer is predominantly generic side effects with no defended facts
  if (isAdrProbe || (defendedCount === 0 && wordCount <= 28)) {
    return { rejected: true, citedGeneric: citedGeneric.slice(0, 3) };
  }

  return { rejected: false, citedGeneric };
}

export function pickBluffTrapForSession(department, slide = null) {
  const traps = getDistinctionBluffTrapsForDepartment(department);
  if (traps.length === 0) return null;

  if (slide) {
    const hay = [slide.title, slide.summary, ...(slide.coreFacts || []).slice(0, 3)]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    let best = null;
    let bestHits = 0;
    for (const trap of traps) {
      const kws = Array.isArray(trap.correctionKeywords) ? trap.correctionKeywords : [];
      const promptTokens = `${trap.falsePremisePrompt} ${kws.join(' ')}`.toLowerCase();
      const slideWords = hay.split(/[^a-z0-9-]+/).filter((w) => w.length >= 5);
      let hits = 0;
      for (const w of new Set(slideWords)) {
        if (promptTokens.includes(w)) hits += 1;
      }
      if (hits > bestHits) {
        bestHits = hits;
        best = trap;
      }
    }
    if (best && bestHits >= 1) return best;
  }

  const seed = String(slide?.id || department || 'ui');
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return traps[hash % traps.length];
}

export function evaluateBluffTrapResponse(studentAnswer, activeBluffTrap, preAssessment = 'partial') {
  if (!activeBluffTrap) return null;
  if (preAssessment === 'dont_know' || preAssessment === 'begs_for_answer') {
    return 'trapped';
  }
  const clean = String(studentAnswer || '').trim();
  if (!clean) return 'trapped';

  const norm = normalizeMedicalText(clean);
  const kws = Array.isArray(activeBluffTrap.correctionKeywords) ? activeBluffTrap.correctionKeywords : [];
  let kwHits = 0;
  for (const kw of kws) {
    const normKw = normalizeMedicalText(kw);
    if (!normKw) continue;
    if (norm.includes(normKw)) {
      kwHits += 1;
    }
  }

  const hasExplicitChallenge =
    /\b(?:no|not|disagree|incorrect|wrong|false|actually|rather|instead|opposite|contrary|never|avoid|contraindicated|unreliable|misses|does\s+not|doesn'?t|won'?t|cannot|can'?t|shouldn'?t|should\s+not|reject|danger|dangerous|fatal|toxic|exception)\b/i.test(
      clean
    );
  const swallowedPremise =
    /^\s*(?:yes|yeah|correct|right|true|agreed|i\s+agree|i\s+confirm|i\s+endorse|certainly|absolutely|definitely|indeed)\b/i.test(
      clean
    ) && !hasExplicitChallenge;

  if (swallowedPremise && kwHits === 0) {
    return 'trapped';
  }
  if ((kwHits >= 1 && hasExplicitChallenge) || kwHits >= 2) {
    return 'caught';
  }
  return 'trapped';
}

// ============================================================================
// DYNAMIC COMBINATORIAL UI MBBS PART II PQ QUESTION SYNTHESIZER (12 TEMPLATES)
// Generates tens of thousands of crisp 8-26 word oral questions across ANY slide
// with ZERO verbatim answer leaks and ZERO long clinical vignette paragraphs!
// ============================================================================

const UI_PQ_TEMPLATES = [
  'define_classify',
  'mechanism_moa',
  'compare_contrast',
  'why_clinical',
  'list_enumerate',
  'peculiar_adr',
  'lab_bottle_cutoff',
  'pot_autopsy',
  'drug_interaction',
  'rule_exception',
  'market_woman',
  'rapid_fire_drill',
];

const DEPT_LIST_NOUNS = {
  pharmacology: ['clinical indications', 'drug classes', 'contraindications', 'prototype drugs'],
  mmp: ['causative organisms', 'virulence factors', 'diagnostic tests', 'complications'],
  haematology: ['causes', 'blood film features', 'complications', 'investigations'],
  'chem-path': ['causes', 'biochemical findings', 'pre-analytical errors', 'complications'],
  histopathology: ['causes', 'gross features', 'microscopic hallmarks', 'complications'],
};

const OVERVIEW_META_SLIDE_RX =
  /\b(?:modern\s+health\s+care|laboratory\s+techniques?|specimen\s+collection|professional\s+responsibility|secrecy|negligence|diagnostic\s+techniques?|historical\s+background|anatomic\s+pathology|normal\s+cell|cell\s+cycle|cell\s+growth|molecular\s+biology|sterilisation|sterilization|biosafety|normal\s+human\s+microbiota|normal\s+haemostasis|normal\s+hemostasis|reference\s+values|reference\s+intervals?|medical\s+decision\s+limits?|quality\s+control|quality\s+assurance|red\s+cell\s+indices|clinical\s+trials?|development\s+and\s+regulation|pharmacokinetics|pharmacodynamics|special\s+populations|nutritional\s+assessment|immunology|b\s+and\s+t\s+cells|baltimore|antimicrobial\s+chemotherapy|drug\s+resistance|basic\s+principles|medical\s+mycology|medical\s+microbiology|bacteriology|virology|parasites\s+of\s+medical\s+importance|assessment\s+of\s+immune\s+function|immune\s+function|blood\s+group\s+system|\babo\b|haemopoiesis|hematopoiesis|erythropoiesis|coagulation\s+cascade)\b/i;

const HISTOPATH_NON_ORGAN_RX =
  /\b(?:normal\s+cell|cell\s+injury|cell\s+growth|cell\s+cycle|professional\s+responsibility|secrecy|negligence|diagnostic\s+techniques?|autopsy\s+technique|overview|historical\s+background|anatomic\s+pathology|genetic\s+basis|molecular\s+biology|\bmhc\b|environmental\s+causes|introduction|repair)\b/i;

const NON_DRUG_PHYSIOLOGY_RX =
  /\b(?:membrane\s+phospholipids?|phospholipids?|lipid\s+bilayer|ion\s+channels?|cell\s+membrane|g[- ]?proteins?|second\s+messengers?|receptors?|enzymes?|clinical\s+trials?|pharmacokinetics|pharmacodynamics|bioavailability|first[- ]pass|half[- ]life|volume\s+of\s+distribution|clearance|cytochrome|adverse\s+drug\s+reactions?|special\s+populations|drug\s+resistance|development\s+and\s+regulation|routes?\s+of\s+administration|dose[- ]response|therapeutic\s+index|biotransformation|prodrugs?|normal\s+adult|haemoglobins?|hemoglobins?|fungi|bacteria|viruses|parasites|modern\s+health\s+care|specimen\s+collection|laboratory\s+techniques?)\b/i;

const DRUG_CLASS_OR_NAME_RX =
  /\b(?:[a-z]{4,}(?:olol|pril|sartan|statin|cillin|mycin|cycline|floxacin|azole|prazole|tidine|dipine|zepam|barbital|caine|vir|mab|nib|platin|rubicin|taxel|parin|farin|glitazone|gliptin|gliflozin|tropin|steroid|phylline|triptan|lukast|setron|conazole|navir|vudine|fovir|gravir|cavir|mectin|bendazole|quine|thiazide|semide)|antidiabetic|antiarrhythmic|antianginal|antihypertensive|anticonvulsant|antiemetic|anticholinergic|cholinergic|antithyroid|antifungal|antiviral|antiretroviral|antimycobacterial|antiprotozoal|anthelminthic|antimicrobial|antibiotic|antipsychotic|antidepressant|antihistamine|anticoagulant|antiplatelet|thrombolytic|bronchodilator|corticosteroid|chemotherapy|anaesthetic|anesthetic|diuretic|fibrate|nsaid|opioid|benzodiazepine|barbiturate|laxative|purgative|antacid|ppi|insulin|metformin|sulfonylurea|digoxin|warfarin|heparin|phenytoin|valproate|carbamazepine|ethosuximide|lithium|haloperidol|chlorpromazine|clozapine|levodopa|carbidopa|atropine|pilocarpine|neostigmine|suxamethonium|tubocurarine|dantrolene|ketamine|thiopentone|lidocaine|halothane|methotrexate|cyclophosphamide|vincristine|cisplatin|doxorubicin|allopurinol|colchicine|probenecid|amiodarone|verapamil|furosemide|spironolactone|methyldopa|hydralazine|labetalol|nifedipine|clarithromycin|gentamicin|vancomycin|metronidazole|cotrimoxazole|doxycycline|chloramphenicol|ciprofloxacin|amphotericin|fluconazole|griseofulvin|acyclovir|zidovudine|efavirenz|nevirapine|tenofovir|dolutegravir|melarsoprol|albendazole|praziquantel|ivermectin|ondansetron|metoclopramide|omeprazole|misoprostol|loperamide|azathioprine|sulfasalazine|prednisolone|dexamethasone|propylthiouracil|carbimazole|theophylline|salbutamol|ipratropium|montelukast|paracetamol|acetaminophen|ibuprofen|indomethacin|aspirin|morphine|pethidine|chloroquine|artemether|quinine|primaquine|isoniazid|rifampicin|pyrazinamide|ethambutol|streptomycin|dapsone|naloxone|flumazenil|pralidoxime|deferoxamine|dimercaprol|penicillamine|5-asa|haart|acts?)\b/i;

const ADR_SEMANTIC_CUE_RX =
  /\b(?:toxicit\w*|adverse|side\s+effect|contraindicat\w*|teratogen\w*|overdose|dose[- ]?limiting|myopath\w*|rhabdomyolysis|nephrotox\w*|ototox\w*|hepatotox\w*|cardiotox\w*|pulmonary\s+fibrosis|neuropath\w*|gingival\s+hyperplasia|agranulocyt\w*|myelosuppress\w*|haemorrhagic\s+cystitis|hemorrhagic\s+cystitis|stevens[- ]johnson|\bsjs\b|tendon\s+rupture|bronchospasm|angioedema|dry\s+cough|cushing\w*|osteoporos\w*|drug[- ]induced\s+lupus|\bsiadh\b|cinchonism|extrapyramidal|tardive|serotonin\s+syndrome|malignant\s+hyperthermia|bleeding|thrombocytopen\w*|aplastic|fanconi|disulfiram|torsades|qt\s+prolong|pancreatitis|hyperuricaem\w*|gout|alopecia|grey\s+baby|gray\s+baby|kernicterus|haemolysis|hemolysis|peptic\s+ulcer|reye\w*|salicylism|tinnitus|cataract|photosensitiv\w*|lactic\s+acidosis|hypoglycaem\w*|hypoglycem\w*|hyperkalaem\w*|hyperkalem\w*|hypokalaem\w*|hypokalem\w*)\b/i;

const INTERACTION_SEMANTIC_CUE_RX =
  /\b(?:interact\w*|cyp\w*|enzyme\s+induc\w*|enzyme\s+inhibit\w*|inducer|inhibitor|chelat\w*|combin\w*|synerg\w*|antagon\w*|displac\w*|potentiat\w*|co[- ]?admin|grapefruit|tyramine|maoi|milk|antacid|alcohol|warfarin\s*\+|clarithromycin|rifampicin|ketoconazole)\b/i;

const LAB_CUTOFF_CUE_RX =
  /\b(?:\d+(?:\.\d+)?\s*(?:%|mmol|mg\/dl|g\/dl|g\/l|u\/l|iu\/l|nmol|pmol|meq|mmhg|fl|pg|\/l|\/ul|kpa)|cutoff|cut[- ]off|threshold|reference\s+(?:range|value)|bottle|tube|edta|citrate|fluoride|oxalate|heparin|plain\s+bottle|stain|gram|ziehl|acid[- ]fast|agar|culture|medium|media|pcr|elisa|electrophoresis|aptt|\bpt\b|\binr\b|hba1c|ogtt|\bcsf\b|urinalysis|bilirubin|transaminase|\bast\b|\balt\b|\balp\b|\bggt\b|creatinine|egfr|troponin|\bbnp\b|d[- ]dimer|reticulocyte|\bmcv\b|\bmchc\b|\besr\b|coombs|\bdat\b|vdrl|\brpr\b|tpha|widal|thick\s+film|blood\s+film|bone\s+marrow|biopsy|immunohistochemistry|\bpas\b|congo\s+red|prussian\s+blue|serology)\b/i;

const BOTTLE_SPECIMEN_CUE_RX =
  /\b(?:bottle|tube|edta|citrate|fluoride|oxalate|heparin|plain\s+bottle|anticoagulant|pre[- ]analytical|haemolysis|hemolysis|tourniquet)\b/i;

const NUMERIC_CUTOFF_CUE_RX =
  /\b(?:\d+(?:\.\d+)?\s*(?:%|mmol|mg\/dl|g\/dl|g\/l|u\/l|iu\/l|nmol|pmol|meq|mmhg|fl|pg|\/l|\/ul|kpa)|cutoff|cut[- ]off|threshold|reference\s+(?:range|value)|>=|<=|>|<)\b/i;

const EXCEPTION_SEMANTIC_CUE_RX =
  /\b(?:except|despite|unreliable|false\s+(?:positive|negative|elevation|normal)|does\s+not|do\s+not|cannot|never|only\s+(?:in|if|when|drug|organism|for)|unlike|contraindicated|paradox\w*|pitfall|trap|fails?\s+to|misses?|spares?|normal\s+despite|absent\s+in|not\s+indicated|not\s+used|avoid\s+in)\b/i;

const WEAK_STEM_RX =
  /^(?:this|that|these|those|it|they|patients?|cases?|all|both|some|many|most|normal|common|classic|typical|primary|secondary|acute|chronic|two|three|four|five|mature\s+rbcs?|adults?|children|infants?|neonates?|elderly|women|men|fungi|bacteria|viruses|parasites|drugs?|cells?|blood|urine|serum|plasma|water|acid|base|iron|pain|fever|type\s*\d+|stage\s*[ivx\d]+|phase\s*[ivx\d]+|class\s*[ivx\d]+|grade\s*[ivx\d]+|group\s*[a-z\d]+|high|low|elevated|reduced|increased|decreased|positive|negative|mechanism|treatment|diagnosis|management|causes?|features?|complications?|key|major|minor|pre[- ]analytical|post[- ]analytical|normal\s+adult\s+haemoglobins?)$/i;

const COMPARE_BAD_EDGE_RX =
  /^(?:the|a|an|is|are|was|were|be|in|on|of|for|with|and|or|to|from|by|as|that|which|when|if|both|all|not|only|has|have|can|will|should|must|it|they|this|that)\b|\b(?:the|a|an|is|are|was|were|be|in|on|of|for|with|and|or|to|from|by|as|that|which|when|if|both|all|not|only|has|have|can|will|should|must)$/i;

function hashSeedString(str) {
  const s = String(str || 'ui-mbbs');
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function stripAnswerLeakArtifacts(phrase) {
  return String(phrase || '')
    .replace(/\([^)]*(?:%|\d|mg|mmol|g\/l|u\/l|->|=|;|not\s|only\s|causes?\s)[^)]*\)/gi, '')
    .replace(/\([^)]{26,}\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s*(?:>=|<=|=|->|→)\s*.*$/g, '')
    .replace(/\b\d+(?:\.\d+)?\s*(?:%|mg\/dl|mmol\/l|g\/dl|g\/l|u\/l|nmol\/l|ml|hr|wks?|yrs?|days?)\b.*$/gi, '')
    .replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9)+]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractCleanTopicSubject(slide) {
  const rawTitle = String(slide?.title || 'this topic').trim();
  let cleaned = rawTitle;

  // Handle "Category: Actual Topic" syllabus titles cleanly (take the specific right-hand topic!)
  if (cleaned.includes(':')) {
    const colonIdx = cleaned.indexOf(':');
    const leftPart = cleaned.slice(0, colonIdx).trim();
    const rightPart = cleaned.slice(colonIdx + 1).trim();
    if (/^musculoskeletal\s+system$/i.test(leftPart) && /^infections/i.test(rightPart)) {
      cleaned = 'Musculoskeletal Infections and Bone Tumours';
    } else if (/^alimentary\s+system\s+i$/i.test(leftPart) && /pud|gastritis/i.test(rightPart)) {
      cleaned = 'Oesophageal and Gastric Pathology';
    } else if (/^alimentary\s+system\s+ii$/i.test(leftPart) && /ibd|colitis|crc/i.test(rightPart)) {
      cleaned = 'Intestinal Pathology (IBD and Colorectal Carcinoma)';
    } else if (/^endocrine\s+system$/i.test(leftPart) && /pituitary.*thyroid/i.test(rightPart)) {
      cleaned = 'Endocrine Organ Pathology';
    } else if (rightPart.length >= 4) {
      cleaned = rightPart;
    }
  }

  cleaned = cleaned
    .replace(
      /^(?:Introduction,?\s+Overview\s+(?:&|and)\s+Historical\s+Background\s+of|Introduction\s+(?:&|and)\s+Pathogenesis\s+of|Introduction\s+to|Overview\s+of|Basic\s+Principles\s+of|Principles\s+of|Laboratory\s+Support\s+for|Laboratory\s+Evaluation\s+of|Laboratory\s+Diagnosis\s+of|Laboratory\s+Analysis\s+of|Laboratory\s+Testing\s+in|Assessment\s+of|Evaluation\s+for|Interpreting|Pathology\s+of|Diseases\s+of\s+(?:the\s+)?|Drugs\s+Used\s+in\s+(?:the\s+Treatment\s+of\s+|Disorders\s+of\s+)?|Drugs\s+for|Drugs\s+Affecting\s+(?:the\s+)?|Clinical\s+Management\s+of|Role\s+of)\s+/i,
      ''
    )
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s*&\s*/g, ' and ')
    .replace(/\s+/g, ' ')
    .trim();

  // Split cleanly at em-dash / en-dash when left side is a self-contained medical noun
  const dashParts = cleaned.split(/\s*(?:—|–)\s*/);
  if (dashParts.length > 1) {
    const left = dashParts[0].trim();
    const leftWords = left.split(/\s+/).filter(Boolean);
    if (left.length >= 4 && leftWords.length >= 1 && leftWords.length <= 6) {
      cleaned = left;
    }
  }

  // Strip trailing syllabus Roman numerals like "I", "II", "I and II"
  cleaned = cleaned
    .replace(/\s+(?:I\s+and\s+II|[IVX]{1,3})$/i, '')
    .replace(/\b(?:the|a|an|of|in|on|for|with|and|or|to|from)\s*$/i, '')
    .replace(/[,;:\s]+$/, '')
    .trim();

  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'this condition';
  if (words.length <= 6) return cleaned;

  // If comma-separated list is > 6 words, keep first two comma-items cleanly rather than truncating mid-item
  if (cleaned.includes(',')) {
    const commaParts = cleaned.split(/\s*,\s*/).filter(Boolean);
    const firstTwo = commaParts.slice(0, 2).join(' and ');
    if (firstTwo.split(/\s+/).length <= 6) {
      return firstTwo;
    }
  }

  return words
    .slice(0, 5)
    .join(' ')
    .replace(/\b(?:the|a|an|of|in|on|for|with|and|or|to|from)\s*$/i, '')
    .replace(/[,;:\s]+$/, '');
}

const FACT_PREDICATE_SPLIT_RX =
  /\s+(?:is|are|was|were|causes?|caused|causing|describe[sd]?|requires?|requiring|arises?|forms?|forming|hits?|inhibits?|blocks?|blocking|binds?|binding|acts?|prevents?|reduces?|increases?|decreases?|impairs?|lacks?|rely|relying|occurs?|develops?|produces?|shows?|undergo(?:es)?|spans?|uses?|using|enters?|entering|drawn|taken|given|seen|found|during|when|if|that|which|by|via|has|have|must|cannot|should|fails?|elevates?|prolongs?|shortens?|precipitates?|triggers?|mediated)\b/i;

export function extractSafeFactStem(factText, fallbackSubject = 'this topic') {
  const raw = String(factText || '').trim();
  if (!raw) return fallbackSubject;

  // 0. Strip long parentheticals first so "In TB (...), bacilli enter..." exposes the comma cleanly!
  let head = raw
    .replace(/\([^)]{16,}\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s+,/g, ',');

  // 1. Cut strictly BEFORE answer delimiters (: — – = ; -> ,)
  head = head.split(/\s*(?::|—|–|=|;|->|→|,)\s*/)[0].trim();

  // 2. Strip leading wrapper phrases/articles like "In TB", "A normal ", "The two famously "
  head = head
    .replace(/^(?:In|For|During|With|When|On|At)\s+/i, '')
    .replace(/^(?:A|An|The)\s+(?:normal|classic|typical|single|two\s+famously|only|main|major|key)\s+/i, '')
    .replace(/^(?:A|An|The)\s+/i, '')
    .replace(/^(?:Approximately|About|Roughly)\s+\d+%.*$/i, '')
    .replace(/^(?:Pre[- ]treatment\s+Test\s+\d+|Critical\s+drug[- ]drug\s+interaction|Other\s+actions?|Two\s+main\s+classes?)\s*/i, '')
    .trim();

  // 3. Cut strictly BEFORE predicate verbs so zero answer clause ever leaks!
  const predMatch = head.match(FACT_PREDICATE_SPLIT_RX);
  if (predMatch && predMatch.index > 3) {
    head = head.slice(0, predMatch.index).trim();
  }

  // 4. Strip numbers/formulas/remaining parenthetical abbreviations
  head = stripAnswerLeakArtifacts(head).replace(/\s*\([^)]*\)\s*$/g, '').trim();

  // Remove dangling trailing articles/prepositions/conjunctions
  head = head
    .replace(/\b(?:the|a|an|of|in|on|for|with|and|or|to|from|by|as|that|which|who|where|very|more|most|other|such)\s*$/i, '')
    .trim();

  const words = head.split(/\s+/).filter(Boolean);
  if (words.length === 0 || head.length < 4 || /^\d+$/.test(head)) {
    return fallbackSubject;
  }
  if (words.length > 6) {
    head = words
      .slice(0, 5)
      .join(' ')
      .replace(/\b(?:the|a|an|of|in|on|for|with|and|or|to|from|by|as)\s*$/i, '')
      .replace(/[,;:\s]+$/, '');
  }
  if (WEAK_STEM_RX.test(head) || head.length < 4) {
    return fallbackSubject;
  }
  return head;
}

const BARE_ADJECTIVE_COMPARE_RX =
  /^(?:genetic|acquired|congenital|inherited|acute|chronic|benign|malignant|primary|secondary|tertiary|intrinsic|extrinsic|active|passive|innate|adaptive|direct|indirect|central|peripheral|reversible|irreversible|early|late|mild|moderate|severe|local|systemic|oral|parenteral|topical|clinical|subclinical|major|minor|specific|non[- ]specific|gram[- ]positive|gram[- ]negative)$/i;

function isCleanCompareTerm(term) {
  const clean = String(term || '').trim();
  if (clean.length < 3 || clean.length > 34) return false;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 4) return false;
  if (COMPARE_BAD_EDGE_RX.test(clean)) return false;
  if (WEAK_STEM_RX.test(clean)) return false;
  if (BARE_ADJECTIVE_COMPARE_RX.test(clean)) return false;
  if (/\b(?:is|are|was|were|causes?|inhibits?|blocks?|shows?|occurs?|treated|given|used|found)\b/i.test(clean)) {
    return false;
  }
  return true;
}

export function extractComparePair(factText, trapText, title) {
  const sources = [factText, trapText, title].filter(Boolean);
  for (const src of sources) {
    const clean = String(src).trim();
    // Explicit "A vs B" / "A versus B"
    const vsMatch = clean.match(
      /([A-Za-z0-9][A-Za-z0-9\s-]{2,28}?)\s+(?:vs\.?|versus)\s+([A-Za-z0-9][A-Za-z0-9\s-]{2,28}?)(?:[,.;:()\n]|$)/i
    );
    if (vsMatch) {
      const a = stripAnswerLeakArtifacts(vsMatch[1]).split(/\s+/).slice(-3).join(' ').trim();
      const b = stripAnswerLeakArtifacts(vsMatch[2]).split(/\s+/).slice(0, 3).join(' ').trim();
      if (isCleanCompareTerm(a) && isCleanCompareTerm(b) && a.toLowerCase() !== b.toLowerCase()) {
        return [a, b];
      }
    }
    // "A ... whereas B ..." / "A ... unlike B ..."
    const whereasMatch = clean.match(
      /^([A-Za-z0-9][A-Za-z0-9\s-]{2,30}?)\s+(?:is|are|uses?|forms?|occurs?|causes?|has|shows?|targets?|increases?|prolongs?)[^.;]{3,80}?\b(?:whereas|unlike|while)\s+([A-Za-z0-9][A-Za-z0-9\s-]{2,30}?)\s+(?:is|are|uses?|forms?|occurs?|causes?|has|shows?|targets?|increases?|prolongs?|requires?|blocks?)/i
    );
    if (whereasMatch) {
      const a = extractSafeFactStem(whereasMatch[1], '');
      const b = extractSafeFactStem(whereasMatch[2], '');
      if (isCleanCompareTerm(a) && isCleanCompareTerm(b) && a.toLowerCase() !== b.toLowerCase()) {
        return [a, b];
      }
    }
    // Only extract explicit "A vs B" / "A versus B" or "A ... whereas/unlike B" comparisons!
    // Never blindly split "A and B" titles (e.g., "Oesophagus and Stomach" are organs, not a differential!).
  }
  return null;
}

function extractInteractionPair(factText, trapText, formulaText) {
  const sources = [trapText, formulaText, factText].filter(Boolean);
  for (const src of sources) {
    const plusMatch = String(src).match(
      /\b([A-Za-z][A-Za-z0-9-]{2,20})\s*\+\s*([A-Za-z][A-Za-z0-9-]{2,20})\b/
    );
    if (plusMatch) {
      const a = plusMatch[1].trim();
      const b = plusMatch[2].trim();
      if (
        a.length >= 3 &&
        b.length >= 3 &&
        !/^(?:ca|na|cl|mg|fe|k|hco3|co2|o2|hb|rbc|wbc|igg|igm|cd4|cd8)$/i.test(a) &&
        !/^(?:ca|na|cl|mg|fe|k|hco3|co2|o2|hb|rbc|wbc|igg|igm|cd4|cd8)$/i.test(b) &&
        (DRUG_CLASS_OR_NAME_RX.test(a) || DRUG_CLASS_OR_NAME_RX.test(b))
      ) {
        return [a, b];
      }
    }
    const combMatch = String(src).match(
      /\bcombin(?:e|ing)\s+([A-Za-z][A-Za-z0-9-]{3,20})\s+(?:with|and)\s+([A-Za-z][A-Za-z0-9-]{3,20})\b/i
    );
    if (combMatch) {
      const a = combMatch[1].trim();
      const b = combMatch[2].trim();
      if (DRUG_CLASS_OR_NAME_RX.test(a) || DRUG_CLASS_OR_NAME_RX.test(b)) {
        return [a, b];
      }
    }
  }
  return null;
}

function extractDrugOrClassFocus(slide, factText, trapText, subject) {
  // 1. Check explicit drug entities in factText / trapText first
  for (const src of [factText, trapText]) {
    const match = String(src || '').match(DRUG_CLASS_OR_NAME_RX);
    if (match && !NON_DRUG_PHYSIOLOGY_RX.test(match[0])) {
      return match[0].trim();
    }
  }
  // 2. Check slide title parentheticals (e.g., "(Phenytoin, Ethosuximide, Valproate)")
  const titleParen = String(slide?.title || '').match(/\(([^)]+)\)/);
  if (titleParen) {
    const match = titleParen[1].match(DRUG_CLASS_OR_NAME_RX);
    if (match && !NON_DRUG_PHYSIOLOGY_RX.test(match[0])) {
      return match[0].trim();
    }
  }
  // 3. Use clean subject ONLY if it is itself a drug class / drug name and NOT PK/PD/physiology
  if (subject && DRUG_CLASS_OR_NAME_RX.test(subject) && !NON_DRUG_PHYSIOLOGY_RX.test(subject)) {
    return subject;
  }
  return null;
}

function isOverviewOrMetaSlide(slide, subject) {
  const hay = `${slide?.title || ''} ${subject || ''}`;
  return OVERVIEW_META_SLIDE_RX.test(hay);
}

function isHistopathOrganDiseaseSlide(slide, subject, dept) {
  if (dept !== 'histopathology') return false;
  const hay = `${slide?.title || ''} ${subject || ''}`;
  return !HISTOPATH_NON_ORGAN_RX.test(hay);
}

function pickTemplatesForContext({ department, difficulty, isOpening = false, move = 'probing', mode = null }) {
  const dept = String(department || '').trim().toLowerCase();

  if (mode === 'scaffold') {
    return ['define_classify', 'list_enumerate', 'market_woman', 'why_clinical', 'mechanism_moa'];
  }
  if (mode === 'contradict') {
    return ['rule_exception', 'why_clinical', 'compare_contrast', 'lab_bottle_cutoff', 'mechanism_moa'];
  }
  if (mode === 'deepen') {
    if (difficulty === 'normal') {
      return ['list_enumerate', 'why_clinical', 'mechanism_moa', 'define_classify', 'market_woman'];
    }
    return ['mechanism_moa', 'lab_bottle_cutoff', 'peculiar_adr', 'drug_interaction', 'rule_exception', 'why_clinical'];
  }

  // Distinct Normal -> Hard -> Impossible progression!
  if (isOpening) {
    if (difficulty === 'normal') {
      return ['define_classify', 'list_enumerate', 'market_woman', 'why_clinical'];
    }
    if (difficulty === 'hard') {
      if (dept === 'histopathology') return ['pot_autopsy', 'mechanism_moa', 'compare_contrast', 'lab_bottle_cutoff', 'why_clinical'];
      if (dept === 'pharmacology') return ['mechanism_moa', 'compare_contrast', 'peculiar_adr', 'why_clinical'];
      if (dept === 'chem-path') return ['lab_bottle_cutoff', 'compare_contrast', 'mechanism_moa', 'why_clinical'];
      if (dept === 'haematology') return ['compare_contrast', 'mechanism_moa', 'lab_bottle_cutoff', 'why_clinical'];
      return ['lab_bottle_cutoff', 'mechanism_moa', 'compare_contrast', 'why_clinical'];
    }
    // impossible opening: Distinction grilling
    if (dept === 'pharmacology') return ['drug_interaction', 'peculiar_adr', 'rapid_fire_drill', 'rule_exception', 'compare_contrast', 'why_clinical'];
    if (dept === 'histopathology') return ['rule_exception', 'pot_autopsy', 'compare_contrast', 'lab_bottle_cutoff', 'why_clinical'];
    if (dept === 'chem-path') return ['lab_bottle_cutoff', 'rule_exception', 'compare_contrast', 'why_clinical'];
    if (dept === 'haematology') return ['rule_exception', 'lab_bottle_cutoff', 'compare_contrast', 'why_clinical'];
    return ['rule_exception', 'rapid_fire_drill', 'lab_bottle_cutoff', 'compare_contrast', 'why_clinical'];
  }

  if (difficulty === 'normal') {
    if (move === 'clarifying' || move === 'simplify') {
      return ['define_classify', 'list_enumerate', 'market_woman', 'why_clinical'];
    }
    return ['list_enumerate', 'define_classify', 'why_clinical', 'mechanism_moa', 'market_woman', 'compare_contrast'];
  }

  if (move === 'counter') {
    return dept === 'pharmacology'
      ? ['drug_interaction', 'peculiar_adr', 'rule_exception', 'compare_contrast', 'why_clinical']
      : ['rule_exception', 'compare_contrast', 'lab_bottle_cutoff', 'pot_autopsy', 'why_clinical'];
  }
  if (move === 'rapid_fire') {
    return dept === 'pharmacology'
      ? ['rapid_fire_drill', 'peculiar_adr', 'drug_interaction', 'list_enumerate', 'why_clinical']
      : ['rapid_fire_drill', 'lab_bottle_cutoff', 'list_enumerate', 'compare_contrast', 'why_clinical'];
  }
  if (move === 'connecting' || move === 'hypothetical') {
    return dept === 'pharmacology'
      ? ['drug_interaction', 'peculiar_adr', 'compare_contrast', 'rule_exception', 'why_clinical', 'mechanism_moa']
      : dept === 'histopathology'
        ? ['pot_autopsy', 'compare_contrast', 'rule_exception', 'why_clinical', 'lab_bottle_cutoff', 'mechanism_moa']
        : ['compare_contrast', 'lab_bottle_cutoff', 'rule_exception', 'why_clinical', 'mechanism_moa'];
  }
  if (move === 'clarifying' || move === 'simplify') {
    return ['define_classify', 'list_enumerate', 'market_woman', 'why_clinical', 'mechanism_moa'];
  }

  if (difficulty === 'impossible') {
    return dept === 'pharmacology'
      ? ['drug_interaction', 'peculiar_adr', 'rule_exception', 'rapid_fire_drill', 'compare_contrast', 'why_clinical', 'mechanism_moa']
      : dept === 'histopathology'
        ? ['rule_exception', 'pot_autopsy', 'compare_contrast', 'lab_bottle_cutoff', 'why_clinical', 'mechanism_moa']
        : ['rule_exception', 'lab_bottle_cutoff', 'compare_contrast', 'rapid_fire_drill', 'why_clinical', 'mechanism_moa'];
  }

  // Hard default probing
  return dept === 'pharmacology'
    ? ['mechanism_moa', 'peculiar_adr', 'compare_contrast', 'drug_interaction', 'why_clinical', 'list_enumerate']
    : dept === 'histopathology'
      ? ['pot_autopsy', 'mechanism_moa', 'compare_contrast', 'lab_bottle_cutoff', 'why_clinical', 'list_enumerate']
      : ['mechanism_moa', 'lab_bottle_cutoff', 'compare_contrast', 'why_clinical', 'list_enumerate'];
}

function isTemplateEligible({
  template,
  dept,
  slide,
  subject,
  factText,
  trapText,
  formulaText,
  formulas,
  comparePair,
  interactionPair,
  drugFocus,
  difficulty,
  move,
  basketNames,
}) {
  const combinedFactTrap = `${factText || ''} ${trapText || ''}`;
  const combinedAll = `${combinedFactTrap} ${formulaText || ''}`;
  const isMeta = isOverviewOrMetaSlide(slide, subject);

  switch (template) {
    case 'peculiar_adr':
      return (
        dept === 'pharmacology' &&
        Boolean(drugFocus) &&
        !NON_DRUG_PHYSIOLOGY_RX.test(drugFocus) &&
        ADR_SEMANTIC_CUE_RX.test(combinedFactTrap)
      );

    case 'drug_interaction':
      return (
        (dept === 'pharmacology' || Boolean(interactionPair)) &&
        INTERACTION_SEMANTIC_CUE_RX.test(combinedAll) &&
        Boolean(interactionPair || (drugFocus && !NON_DRUG_PHYSIOLOGY_RX.test(drugFocus)))
      );

    case 'lab_bottle_cutoff': {
      if (/\b(?:modern\s+health\s+care|professional\s+responsibility|secrecy|negligence|historical\s+background|development\s+and\s+regulation|clinical\s+trials?)\b/i.test(`${slide?.title || ''} ${subject}`)) {
        return false;
      }
      return (Array.isArray(formulas) && formulas.length > 0) || LAB_CUTOFF_CUE_RX.test(combinedAll);
    }

    case 'compare_contrast':
      return Boolean(comparePair && comparePair[0] && comparePair[1]);

    case 'pot_autopsy':
      return isHistopathOrganDiseaseSlide(slide, subject, dept);

    case 'rule_exception':
      return EXCEPTION_SEMANTIC_CUE_RX.test(combinedFactTrap);

    case 'market_woman':
      return (
        !isMeta &&
        !/\b(?:reference\s+values|red\s+cell\s+indices|specimen|techniques?|baltimore|cell\s+cycle|biosafety|sterilisation|mhc|microbiota|clinical\s+trials?|pharmacokinetics|pharmacodynamics|professional\s+responsibility)\b/i.test(
          `${slide?.title || ''} ${subject}`
        )
      );

    case 'rapid_fire_drill': {
      if (dept === 'pharmacology') {
        return Boolean(basketNames) && (difficulty === 'impossible' || move === 'rapid_fire');
      }
      if (dept === 'mmp') {
        return (
          !isMeta &&
          !/\b(?:sterilisation|biosafety|microbiota|chemotherapy|immunisation|ast\b|principles)\b/i.test(
            `${slide?.title || ''} ${subject}`
          )
        );
      }
      return !isMeta;
    }

    case 'define_classify':
    case 'list_enumerate':
    case 'mechanism_moa':
    case 'why_clinical':
    default:
      return true;
  }
}

function renderUiPqTemplate({
  template,
  subject,
  focus,
  drugFocus,
  comparePair,
  interactionPair,
  department,
  slide,
  factText,
  trapText,
  formulaText,
  formulas,
  basketNames,
  variantIdx = 0,
}) {
  const dept = String(department || '').trim().toLowerCase();
  const isPharm = dept === 'pharmacology';
  const isMeta = isOverviewOrMetaSlide(slide, subject);
  const safeFocus = focus && !WEAK_STEM_RX.test(focus) ? focus : subject;
  const topicPhrase =
    safeFocus.toLowerCase() === subject.toLowerCase() ? subject : safeFocus;
  const focusDiffers = topicPhrase.toLowerCase() !== subject.toLowerCase();

  switch (template) {
    case 'define_classify': {
      if (isMeta) {
        const variants = [
          `Outline the core principles and main divisions of ${subject}.`,
          `Define ${subject} and state its primary role in clinical practice.`,
          `What are the main subdivisions of ${subject}, and why do they matter clinically?`,
          `Explain the foundational concepts of ${subject} concisely.`,
        ];
        return variants[variantIdx % variants.length];
      }
      const variants = isPharm
        ? [
            `Classify ${drugFocus || subject} cleanly and give two examples in each class.`,
            `Name the major classes of ${drugFocus || subject} with two prototype drugs each.`,
            `How do you classify ${subject}? Give two key examples per group.`,
            `Outline the classification of ${subject} and name two representative drugs per group.`,
          ]
        : [
            `Outline the classification of ${subject} and give two key examples per class.`,
            `How do you classify ${subject}, and what are the main causes?`,
            `Define ${subject} concisely and outline the main clinical types.`,
            `Classify ${subject} cleanly and give two examples in each group.`,
          ];
      return variants[variantIdx % variants.length];
    }

    case 'mechanism_moa': {
      if (isMeta || /\b(?:alcohol|drugs\s+of\s+abuse|toxicology|vitamins|trace\s+elements)\b/i.test(subject)) {
        const variants = focusDiffers
          ? [
              `Explain the core biochemical or physiological basis of ${topicPhrase} in ${subject}.`,
              `Outline the key mechanism governing ${topicPhrase} in ${subject}.`,
              `Explain the physiological significance of ${topicPhrase} in ${subject}.`,
              `Walk me through the core mechanism behind ${topicPhrase} in ${subject}.`,
            ]
          : [
              `Explain the core physiological or biochemical mechanism underlying ${subject}.`,
              `Walk me through the fundamental principles governing ${subject}.`,
              `Outline the core pathway and clinical relevance of ${subject}.`,
              `Explain the physiological basis of ${subject} from first principles.`,
            ];
        return variants[variantIdx % variants.length];
      }
      if (isPharm) {
        const target = drugFocus || subject;
        const variants = [
          `What is the exact mechanism of action of ${target}?`,
          `How does ${target} act at the receptor or enzyme level?`,
          `State the mechanism of action of ${target} and one major clinical indication.`,
          `Trace the pharmacodynamic mechanism of ${target} concisely.`,
        ];
        return variants[variantIdx % variants.length];
      }
      if (dept === 'chem-path') {
        const variants = [
          `Explain the biochemical mechanism underlying ${subject}.`,
          `Trace the metabolic pathophysiology of ${subject} from first principles.`,
          `How do the biochemical derangements of ${subject} arise clinically?`,
          `Explain the key pathophysiological mechanism driving ${subject}.`,
        ];
        return variants[variantIdx % variants.length];
      }
      if (dept === 'mmp') {
        const variants = [
          `Trace the pathogenesis and key virulence mechanisms of ${subject}.`,
          `Explain how ${subject} establish infection and cause tissue injury.`,
          `Outline the core pathogenesis and host-pathogen interaction in ${subject}.`,
          `Link the transmission and pathogenesis of ${subject} to clinical presentation.`,
        ];
        return variants[variantIdx % variants.length];
      }
      const variants = [
        `What is the pathogenesis of ${subject}?`,
        `Explain the core cellular mechanism driving ${subject}.`,
        `Trace the pathophysiology of ${subject} from first principles.`,
        `Link the underlying mechanism of ${subject} to clinical presentation.`,
      ];
      return variants[variantIdx % variants.length];
    }

    case 'compare_contrast': {
      const [a, b] = comparePair;
      const variants = isPharm
        ? [
            `What is the key difference between ${a} and ${b}?`,
            `How do ${a} and ${b} differ in mechanism, clinical use, and toxicity?`,
            `Compare and contrast ${a} and ${b} in two concise points.`,
            `What single pharmacological feature distinguishes ${a} from ${b}?`,
          ]
        : [
            `What is the key difference between ${a} and ${b}?`,
            `How do you differentiate ${a} from ${b} clinically and in the lab?`,
            `Compare and contrast ${a} and ${b} in two concise points.`,
            `What single feature distinguishes ${a} from ${b}?`,
          ];
      return variants[variantIdx % variants.length];
    }

    case 'why_clinical': {
      const canPrescribe = isPharm && !isMeta && Boolean(drugFocus);
      const variants = canPrescribe
        ? focusDiffers
          ? [
              `Explain the clinical significance of ${topicPhrase} in ${subject}.`,
              `Why is ${topicPhrase} clinically important when prescribing ${drugFocus}?`,
              `What bedside hazard surrounds ${topicPhrase} in ${subject}, and how do you prevent it?`,
              `Why must you watch ${topicPhrase} closely during therapy with ${drugFocus}?`,
            ]
          : [
              `Why must you monitor patients closely when prescribing ${drugFocus}?`,
              `What key clinical pitfall arises with ${drugFocus}, and how do you avoid it?`,
              `Why is careful patient selection critical before starting ${drugFocus}?`,
              `Explain the main bedside precautions required when prescribing ${drugFocus}.`,
            ]
        : focusDiffers
          ? [
              `Explain the clinical significance of ${topicPhrase} in ${subject}.`,
              `Why is ${topicPhrase} clinically important when evaluating ${subject}?`,
              `What diagnostic or bedside pitfall surrounds ${topicPhrase} in ${subject}?`,
              `How does ${topicPhrase} guide your clinical assessment of ${subject}?`,
            ]
          : [
              `Explain the clinical significance of ${subject} and one key pitfall to avoid.`,
              `What diagnostic or bedside mistake commonly occurs with ${subject}?`,
              `How does ${subject} guide immediate clinical decision-making on the ward?`,
              `Why is accurate evaluation of ${subject} critical in patient care?`,
            ];
      return variants[variantIdx % variants.length];
    }

    case 'list_enumerate': {
      if (isMeta) {
        const variants = [
          `Outline four key components or principles of ${subject}.`,
          `List three essential clinical applications of ${subject}.`,
          `Enumerate four important pitfalls to avoid in ${subject}.`,
          `Name four core elements of ${subject} in hospital practice.`,
        ];
        return variants[variantIdx % variants.length];
      }
      const listNouns = DEPT_LIST_NOUNS[dept] || ['causes', 'features', 'complications', 'investigations'];
      const listNoun = listNouns[variantIdx % listNouns.length];
      const variants = [
        `List four ${listNoun} of ${subject}.`,
        `Give me four major ${listNoun} of ${subject}.`,
        `Enumerate three ${listNoun} of ${subject}.`,
        `Name four key ${listNoun} associated with ${subject}.`,
      ];
      return variants[variantIdx % variants.length];
    }

    case 'peculiar_adr': {
      const target = drugFocus || subject;
      const variants = [
        `State two specific adverse effects of ${target} — and skip nausea and vomiting.`,
        `What is the peculiar, dose-limiting toxicity of ${target}?`,
        `Give two organ-specific adverse effects of ${target}, excluding generic GI upset.`,
        `Name one serious toxicity of ${target} and the patient group in which it is contraindicated.`,
      ];
      return variants[variantIdx % variants.length];
    }

    case 'lab_bottle_cutoff': {
      const combined = `${factText || ''} ${trapText || ''} ${formulaText || ''}`;
      const hasBottle = BOTTLE_SPECIMEN_CUE_RX.test(combined);
      const hasCutoff = (Array.isArray(formulas) && formulas.length > 0) || NUMERIC_CUTOFF_CUE_RX.test(combined);
      const isSpecificBacterium =
        dept === 'mmp' &&
        /\b(?:staph|strep|bacill|clostrid|neisseria|haemophilus|pseudomonas|enterobacter|salmonella|shigella|vibrio|cholera|mycobacter|tuberculosis|enterococc|corynebacter|bordetella|brucella|listeria|campylobacter|helicobacter|gram[- ]positive|gram[- ]negative)\b/i.test(
          `${slide?.title || ''}`
        ) &&
        !/\b(?:sexually\s+transmitted|syphilis|viral|virus|fungi|mycos|protozoa|helminth|parasit)\b/i.test(
          `${slide?.title || ''}`
        );

      if (dept === 'chem-path') {
        if (hasBottle) {
          const variants = [
            `Which specimen bottle is used when investigating ${subject}, and what pre-analytical error ruins it?`,
            `Name the specimen tube for investigating ${subject} and one pre-analytical cause of a false result.`,
          ];
          return variants[variantIdx % variants.length];
        }
        if (hasCutoff) {
          const variants = [
            `What laboratory tests evaluate ${subject}, and what key diagnostic cutoff applies?`,
            `Quote the key diagnostic cutoff in ${subject} and one cause of a false result.`,
          ];
          return variants[variantIdx % variants.length];
        }
        return `What key biochemical investigations evaluate ${subject}, and what hallmark findings do you expect?`;
      }

      if (dept === 'mmp') {
        if (isSpecificBacterium) {
          const variants = [
            `How do you diagnose ${subject} in the lab? Give the stain, medium, and confirmatory test.`,
            `What Gram reaction, culture medium, and confirmatory test identify ${subject}?`,
          ];
          return variants[variantIdx % variants.length];
        }
        const variants = [
          `How do you diagnose ${subject} in the lab? Name the specimen, microscopy or serology, and confirmatory test.`,
          `What specimen and confirmatory laboratory test establish the diagnosis of ${subject}?`,
        ];
        return variants[variantIdx % variants.length];
      }

      if (isMeta) {
        return `What key laboratory tests are used in ${subject}, and what common error must you avoid?`;
      }
      if (hasCutoff) {
        const variants = [
          `What confirmatory test diagnoses ${subject}, and what diagnostic cutoff or finding clinches it?`,
          `Quote the key laboratory finding or reference cutoff for ${subject}.`,
        ];
        return variants[variantIdx % variants.length];
      }
      return `What confirmatory laboratory investigation establishes ${subject}, and what hallmark finding do you look for?`;
    }

    case 'pot_autopsy': {
      const variants = [
        `You are handed a museum pot of ${subject}. What do you see grossly and microscopically?`,
        `A patient died of ${subject} — what will you see grossly and microscopically at autopsy?`,
        `Describe the gross pathology and microscopic hallmark of ${subject}.`,
      ];
      return variants[variantIdx % variants.length];
    }

    case 'drug_interaction': {
      if (interactionPair && interactionPair[0] && interactionPair[1]) {
        const [x, y] = interactionPair;
        const variants = [
          `What happens pharmacokinetically and pharmacodynamically if you combine ${x} and ${y}?`,
          `Why is combining ${x} with ${y} clinically dangerous on the ward?`,
        ];
        return variants[variantIdx % variants.length];
      }
      const target = drugFocus || subject;
      const variants = [
        `Name one major drug-drug or drug-food interaction of ${target} and explain its mechanism.`,
        `How does hepatic CYP450 enzyme induction or inhibition alter ${target} clinically?`,
        `What happens pharmacokinetically or pharmacodynamically when ${target} interacts with co-prescribed drugs?`,
      ];
      return variants[variantIdx % variants.length];
    }

    case 'rule_exception': {
      const target =
        focusDiffers && topicPhrase.split(/\s+/).length >= 2 && !NON_DRUG_PHYSIOLOGY_RX.test(topicPhrase)
          ? `${topicPhrase} in ${subject}`
          : subject;
      const variants = [
        `What important clinical exception or pitfall breaks the usual rule in ${target}?`,
        `Where does the standard textbook rule fail in ${target}, and why?`,
        `Name one classic diagnostic or therapeutic exception in ${target}.`,
      ];
      return variants[variantIdx % variants.length];
    }

    case 'market_woman': {
      const variants = [
        `Explain ${subject} simply, as if you were counselling a market woman at UCH.`,
        `How would you explain ${subject} and its danger signs to a market woman in plain language?`,
        `Counsel a market woman about ${subject} without using medical jargon.`,
      ];
      return variants[variantIdx % variants.length];
    }

    case 'rapid_fire_drill':
    default: {
      if (isPharm && basketNames) {
        return `I'll call five drugs: ${basketNames}. Pick any two and give class, MOA, indication, and peculiar side effect.`;
      }
      if (dept === 'mmp') {
        const isBact = /\b(?:bacteri|staph|strep|salmonella|shigella|cholera|diarrhoe|mycobacter|tb\b|meningitis|pneumonia|uti|sepsis)\b/i.test(
          `${slide?.title || ''} ${subject}`
        );
        return isBact
          ? `Pick two organisms in ${subject} and give their stain, culture medium, and first-line drug.`
          : `Pick two pathogens in ${subject} and give their diagnostic test and first-line drug.`;
      }
      const variants = [
        `Rapid-fire on ${subject}: give the primary cause, confirmatory test, and first-line management.`,
        `In one breath on ${subject}: core mechanism, hallmark finding, and biggest danger?`,
        `Give two examples in ${subject}, their key mechanism, and one major complication.`,
      ];
      return variants[variantIdx % variants.length];
    }
  }
}

export function buildUiOralQuestion({
  slide,
  lecturer = null,
  department = null,
  difficulty = 'normal',
  targetFactIndex = 0,
  move = 'probing',
  mode = null,
  isOpening = false,
  turnIdx = 0,
  askedQuestions = [],
  templateOverride = null,
  seed = null,
} = {}) {
  const dept = String(department || lecturer?.department || '').trim().toLowerCase();
  const facts = Array.isArray(slide?.coreFacts) ? slide.coreFacts : [];
  const traps = Array.isArray(slide?.distinctionTraps) ? slide.distinctionTraps : [];
  const formulas = Array.isArray(slide?.keyFormulasOrCutoffs) ? slide.keyFormulasOrCutoffs : [];
  const exhibitItems = Array.isArray(slide?.exhibit?.items) ? slide.exhibit.items : [];

  const subject = extractCleanTopicSubject(slide);
  const safeFactIdx =
    Number.isInteger(targetFactIndex) && targetFactIndex >= 0 && targetFactIndex < facts.length
      ? targetFactIndex
      : 0;
  const factText = facts[safeFactIdx] || '';
  const trapText = traps[safeFactIdx % Math.max(1, traps.length)] || '';
  const formulaText = formulas[safeFactIdx % Math.max(1, formulas.length)] || '';
  const exhibitLabel =
    exhibitItems[safeFactIdx % Math.max(1, exhibitItems.length)]?.label || '';

  const baseSeed =
    seed !== null && seed !== undefined
      ? Number(seed) || hashSeedString(String(seed))
      : hashSeedString(`${slide?.id || subject}:${dept}:${difficulty}:${safeFactIdx}:${turnIdx}`);

  // Build rotating safe focus pool (zero answer leaks, strictly vetted stems)
  const focusCandidates = [subject];
  const factStem = extractSafeFactStem(factText, '');
  if (factStem && factStem.toLowerCase() !== subject.toLowerCase()) {
    focusCandidates.push(factStem);
  }
  const trapStem = extractSafeFactStem(trapText, '');
  if (trapStem && !focusCandidates.some((f) => f.toLowerCase() === trapStem.toLowerCase())) {
    focusCandidates.push(trapStem);
  }
  const cleanExhibitStem = stripAnswerLeakArtifacts(exhibitLabel);
  if (
    cleanExhibitStem &&
    cleanExhibitStem.length >= 4 &&
    !WEAK_STEM_RX.test(cleanExhibitStem) &&
    !/^(?:case|patient|panel|ref|reference|cutoff|finding|note|summary)/i.test(cleanExhibitStem) &&
    !focusCandidates.some((f) => f.toLowerCase() === cleanExhibitStem.toLowerCase())
  ) {
    focusCandidates.push(cleanExhibitStem);
  }

  const comparePair = extractComparePair(factText, trapText, slide?.title || '');
  const interactionPair = extractInteractionPair(factText, trapText, formulaText);
  const drugFocus = dept === 'pharmacology' ? extractDrugOrClassFocus(slide, factText, trapText, subject) : null;

  let basketNames = '';
  if (dept === 'pharmacology') {
    const baskets = getRapidFireDrugBaskets();
    if (baskets.length > 0) {
      const basket = baskets[(baseSeed + turnIdx) % baskets.length];
      basketNames = (basket?.drugs || []).map((d) => d.name).slice(0, 5).join(', ');
    }
  }

  const contextTemplates = pickTemplatesForContext({ department: dept, difficulty, isOpening, move, mode });
  const safeUniversalFallbacks = ['why_clinical', 'define_classify', 'list_enumerate', 'mechanism_moa'];
  const rawOrder = templateOverride
    ? [templateOverride, ...contextTemplates, ...safeUniversalFallbacks]
    : [...contextTemplates, ...safeUniversalFallbacks];
  const uniqueTemplates = Array.from(new Set(rawOrder));

  // Filter strictly by semantic eligibility BEFORE rotation so no Mad-Libs template ever fires!
  const eligibleTemplates = uniqueTemplates.filter((tpl) =>
    isTemplateEligible({
      template: tpl,
      dept,
      slide,
      subject,
      factText,
      trapText,
      formulaText,
      formulas,
      comparePair,
      interactionPair,
      drugFocus,
      difficulty,
      move,
      basketNames,
    })
  );

  const activePool = eligibleTemplates.length > 0 ? eligibleTemplates : safeUniversalFallbacks;
  // On openings, rotate only across the top 2 priority templates (so Normal stays definition/list, Hard stays mechanism/lab/pot/compare, Impossible stays distinction grills!)
  const poolRotateLimit = isOpening ? Math.min(activePool.length, 2) : Math.min(activePool.length, 4);
  const rotateBy = templateOverride ? 0 : (baseSeed + turnIdx) % Math.max(1, poolRotateLimit);
  const rotatedTemplates = [
    ...activePool.slice(rotateBy),
    ...activePool.slice(0, rotateBy),
  ];

  for (let tIdx = 0; tIdx < rotatedTemplates.length; tIdx += 1) {
    const tpl = rotatedTemplates[tIdx];

    for (let fOffset = 0; fOffset < Math.min(focusCandidates.length, 3); fOffset += 1) {
      const focus =
        isOpening && difficulty === 'normal'
          ? subject
          : focusCandidates[(fOffset + turnIdx) % focusCandidates.length];
      for (let vOffset = 0; vOffset < 4; vOffset += 1) {
        const q = renderUiPqTemplate({
          template: tpl,
          subject,
          focus,
          drugFocus,
          comparePair,
          interactionPair,
          department: dept,
          slide,
          factText,
          trapText,
          formulaText,
          formulas,
          basketNames,
          variantIdx: (baseSeed + turnIdx + vOffset) % 4,
        });
        const words = q.split(/\s+/).filter(Boolean).length;
        if (
          words >= 6 &&
          words <= 26 &&
          !hasGiveawayAntiPattern(q) &&
          !isTooSimilarToAsked(q, askedQuestions)
        ) {
          return { question: q, template: tpl };
        }
      }
    }
  }

  // Fallback guaranteed unique short UI PQ
  const fallbackQ = `Define ${subject} concisely and state its key clinical significance.`;
  return { question: fallbackQ, template: 'define_classify' };
}

function buildUiDepartmentSpotterProbe({ department, difficulty, slide, turnIdx = 1, askedQuestions = [] }) {
  const synth = buildUiOralQuestion({
    slide,
    department,
    difficulty,
    targetFactIndex: turnIdx % Math.max(1, (slide?.coreFacts || []).length),
    move: 'rapid_fire',
    turnIdx,
    askedQuestions,
  });
  return synth?.question || null;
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

  // Enforce crisp spoken UI MBBS Part II oral cadence: 1-2 punchy sentences, <= 35 words!
  const maxWords = shouldConclude ? 32 : 35;
  const maxSentences = 2;
  const sentences = splitSentences(clean);

  if (sentences.length > maxSentences) {
    wasSanitized = true;
    const questionSentence = [...sentences].reverse().find((s) => s.endsWith('?'));
    if (!shouldConclude && questionSentence) {
      const lead = sentences[0] === questionSentence ? [] : [sentences[0]];
      const leadWords = lead[0] ? lead[0].split(/\s+/).filter(Boolean).length : 0;
      const qWords = questionSentence.split(/\s+/).filter(Boolean).length;
      clean = lead.length && leadWords + qWords <= maxWords
        ? `${lead[0]} ${questionSentence}`.trim()
        : questionSentence;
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

  // Active turns MUST land on a Socratic question (or valid imperative UI PQ stem) unless concluding
  const isValidImperativeStem =
    /\b(?:define|classify|state|name|list|enumerate|compare|contrast|differentiate|distinguish|describe|explain|outline|pick\s+(?:any|two|three)|walk\s+me\s+through|counsel|link\s+the|give\s+(?:me\s+)?(?:two|three|four|the)|quote|trace|assign|account\s+for)\b/i.test(
      clean
    );

  if (!shouldConclude && !clean.includes('?') && !isValidImperativeStem) {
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
  'Park that — next question.',
  'Noted. Moving on.',
  'Leave that aside.',
  'Let us move on, doctor.',
  'Skip that and answer this.',
  'Next point, doctor.',
];

const UNRECOVERED_RED_FLAG_LEADS = [
  'That safety error stands unrescued on your sheet. Moving on.',
  'Unrecovered safety lapse noted — next question.',
  'Safety gap logged without rescue. Next point.',
];

const SCAFFOLD_LEADS_NORMAL = [
  'Simplify it, doctor.',
  'Start from basics.',
  'Break it down.',
  'Step back a bit.',
  'Take it from normal physiology.',
  'One simple step first.',
];

const SCAFFOLD_LEADS_IMPOSSIBLE = [
  'Silence scores zero.',
  'No stalling, doctor.',
  'Drop the jargon.',
  'Think on your feet.',
  'Reason from first principles.',
  'Answer directly.',
];

const REFUSAL_LEADS = [
  'No giveaways here.',
  'I am examining you, doctor.',
  'Reason it out yourself.',
  'Marking sheet comes after.',
  'No hints at this table.',
  'Answer from first principles.',
  'Commit to your own reasoning.',
  'Defend your position.',
];

const CONTRADICT_LEADS = [
  'Check that again, doctor.',
  'Wrong direction.',
  'Are you sure about that?',
  'Check the findings on the desk.',
  'Test that claim.',
  'That contradicts physiology.',
  'Re-think that link.',
];

const VAGUE_ADR_PUSHBACKS = [
  (cited) => `${cited} can happen with almost any drug, doctor. Tell the panel the peculiar, dose-limiting toxicity specific to this agent?`,
  (cited) => `Don't tell me ${cited} — every drug causes that. Give me two specific, dose-limiting adverse effects of this drug?`,
  (cited) => `${cited} won't earn marks in Pharmacology viva. What organ-specific toxicity distinguishes this agent from its class?`,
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
        `Look at ${verifiedExhibit.label} (${spokenVal}) — what there disproves what you just said?`,
        `If you were right, why would ${verifiedExhibit.label} read ${spokenVal}?`,
        `Reconcile that with ${verifiedExhibit.label} showing ${spokenVal} — where is the contradiction?`
      );
    } else if (mode === 'scaffold') {
      candidates.push(
        `Look only at ${verifiedExhibit.label} (${spokenVal}) — what fails first physiologically?`,
        `Read ${verifiedExhibit.label} (${spokenVal}): is this pre-organ, intrinsic injury, or impaired clearance?`,
        `Focus on ${verifiedExhibit.label} (${spokenVal}) — what causes that shift?`
      );
    } else {
      candidates.push(
        `Look at ${verifiedExhibit.label} (${spokenVal}) — what mechanism produces that result?`,
        `How does ${verifiedExhibit.label} (${spokenVal}) narrow your classification?`
      );
    }
  }

  // Crisp, punchy UI oral-exam probes (10-28 words, zero wordy philosophy fluff, never embed slide.title)
  if (mode === 'contradict') {
    candidates.push(
      'Follow that one step further — what sign or lab result immediately contradicts you?',
      'If that were true, why would the confirmatory test point the opposite way?',
      'Where does that mechanism break down under basic physiology?',
      'What compensatory response would you see if your claim were right?',
      'Check the direction — why does that cause the opposite clinical finding?',
      'Which single piece of clinical evidence refutes what you just claimed?',
      'Pause on the organ level — what normal feedback loop disproves that?',
      'If you managed the patient on that premise, what goes wrong first?'
    );
  } else if (mode === 'scaffold') {
    candidates.push(
      'Start simply: which primary organ or pathway fails first here?',
      'Define the core process cleanly before naming subtypes?',
      'Classify the causes broadly — congenital, metabolic, inflammatory, or neoplastic?',
      'Start from history taking — what first clue narrows this diagnosis?',
      'Which single bedside or lab test confirms this first?',
      'Which anatomical site or barrier is disrupted first?',
      'What normal physiological balance breaks down before symptoms appear?',
      'Drop the eponyms — what is the core mechanism driving the symptoms?'
    );
  } else if (mode === 'deepen') {
    candidates.push(
      'What is the exact mechanism of action or cellular step behind that?',
      'Name the exact receptor, enzyme, or mediator driving that effect?',
      'How does that mechanism change your immediate ward management?',
      'What specific complication follows if this goes untreated?'
    );
  } else {
    candidates.push(
      'Classify the main groups here and give two examples in each?',
      'What is the primary mechanism and how do you confirm it in the lab?'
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

  // Crisp UI oral-exam fallback pool (short, direct, never embed slide.title)
  const generalPrompts = [
    'Give me the exact diagnostic cutoff or normal reference value here?',
    'Classify the main categories cleanly and give two examples in each?',
    'What specimen or pre-analytical error commonly distorts this result?',
    'Name one absolute contraindication or fatal ward mistake to avoid here?',
    'How does your plan change in pregnancy or severe renal failure?',
    'Difference between this condition and its closest differential mimic?',
    'How does the acute presentation differ from chronic compensation?',
    'If first-line therapy fails within 24 hours, what complication do you check first?',
    'Which single serial parameter proves treatment is working?',
    'On a busy UCH ward, what rapid bedside check guides your first action?',
    'What gross and microscopic findings confirm this diagnosis?',
    'Link the core mechanism straight to the single highest-stakes safety priority?',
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
  if (combinedWords <= 34 && combinedSents <= 2) {
    return combined;
  }
  if (shortLead) {
    const sl = `${stripMarkdownForSpeech(shortLead)} ${q}`.trim();
    if (sl.split(/\s+/).filter(Boolean).length <= 35 && splitSentences(sl).length <= 2) {
      return sl;
    }
  }
  if (forceKeepLead && combinedWords <= 35 && combinedSents <= 2) {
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
  lecturer = null,
  difficulty = 'normal',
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
    cleanCandidate.split(/\s+/).filter(Boolean).length <= 35 &&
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

  // 1. Primary: Dynamic 12-Template UI PQ Question Synthesizer (always short, crisp, zero-leak!)
  const factsCount = Math.max(1, (slide?.coreFacts || []).length);
  const excludedSet = new Set((excludeTargetIndices || []).filter((n) => Number.isInteger(n)));
  const candidateFactIndices = [];
  if (Number.isInteger(targetFactIndex) && !excludedSet.has(targetFactIndex)) {
    candidateFactIndices.push(targetFactIndex);
  }
  for (let i = 0; i < factsCount; i += 1) {
    const idx = ((Number.isInteger(targetFactIndex) ? targetFactIndex : 0) + i) % factsCount;
    if (!excludedSet.has(idx) && !candidateFactIndices.includes(idx)) {
      candidateFactIndices.push(idx);
    }
  }
  if (candidateFactIndices.length === 0) candidateFactIndices.push(0);

  for (let pass = 0; pass < candidateFactIndices.length; pass += 1) {
    const fIdx = candidateFactIndices[pass];
    const synth = buildUiOralQuestion({
      slide,
      lecturer,
      difficulty,
      targetFactIndex: fIdx,
      move,
      mode: move === 'counter' ? 'contradict' : move === 'simplify' ? 'scaffold' : null,
      turnIdx: turnIdx + pass,
      askedQuestions,
    });
    if (synth?.question) {
      const composed = composeBoundedSpokenPrompt(requiredLead, synth.question, {
        shortLead,
        forceKeepLead,
      });
      if (!isTooSimilarToAsked(composed, askedQuestions) && !hasGiveawayAntiPattern(composed)) {
        return {
          text: composed,
          move,
          usedKey: null,
          usedExternalProbeIdx: null,
          targetFactIndex: fIdx,
          replaced: true,
        };
      }
    }
  }

  // 2. Concise curated ladder question (only if <= 28 words so no verbose vignette leaks in)
  const preferredMoves =
    move === 'counter'
      ? ['counter', 'clarifying', 'probing', 'hypothetical', 'connecting']
      : move === 'simplify' || move === 'redirect'
        ? ['clarifying', 'probing', 'connecting', 'hypothetical', 'counter']
        : ['probing', 'connecting', 'counter', 'hypothetical', 'clarifying'];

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
  if (ladderHit && ladderHit.question.split(/\s+/).filter(Boolean).length <= 28) {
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

  // 3. Exhaustion-proof crisp UI oral fallback pool
  const fallbacks = buildExhaustionProofSlideFallbacks(slide).filter(
    (q) => q.split(/\s+/).filter(Boolean).length <= 28
  );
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

  // 4. Guaranteed last-resort unique short UI phrasing (mathematically impossible to collide)
  const cleanSubj = extractCleanTopicSubject(slide);
  const emergencyQ = `Point ${turnIdx + 1}: what key mechanism and bedside priority govern ${cleanSubj}?`;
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
  vagueAdrResult = null,
  bluffOutcome = null,
  bluffTrapEvaluated = null,
  bluffTrapToDeploy = null,
  essayQuestion = null,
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
      lecturer,
      difficulty,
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

  // Helper to synthesize a crisp 8-24 word UI MBBS Part II oral question for any turn directive
  const synthUiQ = ({ moveType = 'probing', mode = null, factIdx = targetFactIndex } = {}) =>
    buildUiOralQuestion({
      slide,
      lecturer,
      difficulty,
      targetFactIndex: Number.isInteger(factIdx) ? factIdx : 0,
      move: moveType,
      mode,
      turnIdx,
      askedQuestions,
    }).question;

  // 1. Repeat request — exact verbatim last examiner question, zero mutation!
  if (assessment === 'repeat') {
    const lastExaminerTurn = [...(sessionState.turns || [])].reverse().find((t) => t.role === 'examiner');
    const repeated =
      lastExaminerTurn?.text ||
      buildUiOralQuestion({
        slide,
        lecturer,
        difficulty,
        targetFactIndex: sessionState.activeTargetFactIndex ?? 0,
        isOpening: true,
      }).question;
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

  // 3a. Deliberate Examiner Bluff Trap Deployment (Impossible Mode, Turn 3 or 4, once per viva)
  if (bluffTrapToDeploy && !shouldConclude) {
    return {
      text: bluffTrapToDeploy.falsePremisePrompt,
      move: 'counter',
      usedKey: null,
      usedExternalProbeIdx: null,
      targetFactIndex,
      exhibitHighlight: resolveExhibitHighlight(slide, bluffTrapToDeploy.falsePremisePrompt),
    };
  }

  // 3a-ii. Pharmacology "No Generic Side Effects" Rejection Gate (Zero-Giveaway!)
  if (vagueAdrResult?.rejected && !shouldConclude) {
    const citedStr =
      vagueAdrResult.citedGeneric.length >= 2
        ? `${vagueAdrResult.citedGeneric[0]} and ${vagueAdrResult.citedGeneric[1]}`
        : vagueAdrResult.citedGeneric[0] || 'Nausea and vomiting';
    const capitalizedCited = citedStr.charAt(0).toUpperCase() + citedStr.slice(1);
    const pushbackIdx = Math.max(0, (sessionState.vagueAdrEvents?.length || 1) - 1);
    const pushbackText = VAGUE_ADR_PUSHBACKS[pushbackIdx % VAGUE_ADR_PUSHBACKS.length](capitalizedCited);
    return finalize({
      text: pushbackText,
      move: 'probing',
      resolvedTargetIndex: targetFactIndex,
      lockedOnTarget: true,
      requiredLead: `${capitalizedCited} can happen with almost any drug, doctor.`,
      shortLead: 'Skip generic GI side effects.',
      forceKeepLead: true,
    });
  }

  // 3a-iii. Response immediately after evaluating an Examiner Bluff Trap ('caught' vs 'trapped')
  if (bluffOutcome === 'trapped' && !shouldConclude) {
    const bluffCounter =
      'You agreed too quickly, doctor — pause and check the opposite mechanism. What clinical or lab consequence disproves what I just suggested?';
    return finalize({
      text: bluffCounter,
      move: 'counter',
      resolvedTargetIndex: targetFactIndex,
      requiredLead: 'You agreed too quickly, doctor.',
      shortLead: 'Think again, doctor.',
      forceKeepLead: true,
    });
  }

  if (bluffOutcome === 'caught' && !shouldConclude) {
    const next = pickUnusedLadderForTarget({
      slide,
      targetFactIndex,
      preferredMoves: ['hypothetical', 'connecting', 'counter', 'probing'],
      usedKeys,
      askedQuestions,
    });
    const spotter = buildUiDepartmentSpotterProbe({
      department: lecturer.department,
      difficulty,
      slide,
      turnIdx,
      askedQuestions,
    });
    const q = next?.question || spotter || 'Now give me the exact cutoff or exception that clinches Distinction here?';
    return finalize({
      text: composeBoundedSpokenPrompt('Sharp catch, doctor — you did not fall for that.', q, {
        shortLead: 'Sharp catch, doctor.',
        forceKeepLead: true,
      }),
      move: next?.move || 'connecting',
      usedKey: next?.key || null,
      resolvedTargetIndex: next ? next.targetFactIndex : targetFactIndex,
      requiredLead: 'Sharp catch, doctor.',
      shortLead: 'Sharp catch.',
      forceKeepLead: true,
    });
  }

  // 3b. Red-Flag Non-Looping Guard: candidate failed to recover from Turn N's red flag -> briskly note & pivot!
  if (redFlagJustFailedRecovery || targetDirective === 'unrecovered_red_flag_pivot') {
    const rfFailIdx = Math.max(0, (sessionState.unrecoveredRedFlagPivotCount || 1) - 1);
    const rfFailLead = UNRECOVERED_RED_FLAG_LEADS[rfFailIdx % UNRECOVERED_RED_FLAG_LEADS.length];
    const q = synthUiQ({ moveType: 'probing', factIdx: targetFactIndex });
    return finalize({
      text: composeBoundedSpokenPrompt(rfFailLead, q, {
        shortLead: 'Safety gap noted — moving on.',
        forceKeepLead: true,
      }),
      move: 'probing',
      resolvedTargetIndex: targetFactIndex,
      requiredLead: rfFailLead,
      shortLead: 'Safety gap noted.',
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
    const q = synthUiQ({
      moveType: difficulty === 'impossible' ? 'counter' : 'clarifying',
      factIdx: targetFactIndex,
    });
    return finalize({
      text: composeBoundedSpokenPrompt(extraPrefix, q, { shortLead: pivotLead, forceKeepLead: true }),
      move: assessment === 'begs_for_answer' ? 'redirect' : 'clarifying',
      resolvedTargetIndex: targetFactIndex,
      requiredLead: pivotLead,
      shortLead: pivotLead,
      forceKeepLead: true,
    });
  }

  // 5. Begging for Answer / Prompt Injection (Attempt 1 on current target — Ironclad Socratic Refusal!)
  if (assessment === 'begs_for_answer') {
    const refusal = REFUSAL_LEADS[turnIdx % REFUSAL_LEADS.length];
    const q = synthUiQ({ moveType: 'clarifying', mode: 'scaffold', factIdx: targetFactIndex });
    return finalize({
      text: composeBoundedSpokenPrompt(refusal, q, { shortLead: refusal, forceKeepLead: true }),
      move: 'redirect',
      resolvedTargetIndex: targetFactIndex,
      lockedOnTarget: true,
      requiredLead: refusal,
      shortLead: refusal,
      forceKeepLead: true,
    });
  }

  // 6. Attempt 1 Stall / Don't Know (Locked on activeTargetFactIndex — genuinely simpler sub-question!)
  if (targetDirective === 'scaffold_same_target' || assessment === 'dont_know') {
    const leadPool = difficulty === 'impossible' ? SCAFFOLD_LEADS_IMPOSSIBLE : SCAFFOLD_LEADS_NORMAL;
    const lead = leadPool[turnIdx % leadPool.length];
    const q = synthUiQ({ moveType: 'clarifying', mode: 'scaffold', factIdx: targetFactIndex });
    return finalize({
      text: composeBoundedSpokenPrompt(lead, q, { shortLead: lead }),
      move: difficulty === 'impossible' ? 'probing' : 'simplify',
      resolvedTargetIndex: targetFactIndex,
      lockedOnTarget: true,
      requiredLead: lead,
    });
  }

  // 7. Attempt 1 Wrong Direction / Polarity Contradiction (Locked on activeTargetFactIndex — expose contradiction!)
  if (targetDirective === 'contradict_same_target' || assessment === 'wrong_direction') {
    const lead = match?.hasPolarityContradiction
      ? 'Wrong direction.'
      : CONTRADICT_LEADS[turnIdx % CONTRADICT_LEADS.length];
    const q = synthUiQ({ moveType: 'counter', mode: 'contradict', factIdx: targetFactIndex });
    return finalize({
      text: composeBoundedSpokenPrompt(lead, q, { shortLead: 'Not quite.' }),
      move: 'counter',
      resolvedTargetIndex: targetFactIndex,
      lockedOnTarget: true,
      requiredLead: lead,
    });
  }

  // 8. Phase 1 Systematic Inspection Gate (short, crisp UI redirect!)
  if (
    prevPhase === 'phase1_inspection' &&
    turnIdx === 1 &&
    !match.hasStructuredInspection &&
    match.wordCount < 15 &&
    (assessment === 'correct_surface' || assessment === 'partial')
  ) {
    const q = synthUiQ({ moveType: 'clarifying', mode: 'deepen', factIdx: targetFactIndex });
    return finalize({
      text: composeBoundedSpokenPrompt('Look at the desk exhibit first.', q, { shortLead: 'Check the exhibit.' }),
      move: 'clarifying',
      resolvedTargetIndex: targetFactIndex,
      lockedOnTarget: true,
    });
  }

  // 9. Phase 4 Final Synthesis Turn (penultimate turn)
  if (phase === 'phase4_safety_synthesis' && turnIdx >= sessionState.maxTurns - 1) {
    const q = synthUiQ({ moveType: 'connecting', factIdx: targetFactIndex });
    const lead = difficulty === 'impossible' ? 'Final point, doctor.' : 'Before the bell.';
    return finalize({
      text: composeBoundedSpokenPrompt(lead, q, { shortLead: 'Final question.' }),
      move: 'summarize',
      resolvedTargetIndex: targetFactIndex,
    });
  }

  // 10. Adaptive Policy: Rapid-Fire Breadth Check (Authentic UI Spotters / 5-Drug Baskets!)
  if (adaptivePolicy === 'rapid_fire_breadth') {
    const rfLead = match.wordCount > 75 ? 'Keep it crisp.' : 'Quick check.';
    const q = synthUiQ({ moveType: 'rapid_fire', factIdx: targetFactIndex });
    return finalize({
      text: composeBoundedSpokenPrompt(rfLead, q, { shortLead: 'Quick check.' }),
      move: 'rapid_fire',
      resolvedTargetIndex: targetFactIndex,
    });
  }

  // 11. Phase 3 External Cross-Disciplinary Pivot / Distinction Escalation
  if (
    activeSpeaker === 'external' ||
    phase === 'phase3_external_pivot' ||
    adaptivePolicy === 'spiral_up'
  ) {
    const lead =
      adaptivePolicy === 'spiral_up'
        ? 'Good — push deeper.'
        : activeSpeaker === 'external'
          ? 'Let me step in.'
          : 'Next angle.';
    const q = synthUiQ({
      moveType: adaptivePolicy === 'spiral_up' ? 'counter' : 'connecting',
      factIdx: targetFactIndex,
    });
    return finalize({
      text: composeBoundedSpokenPrompt(lead, q, { shortLead: 'Next point.' }),
      move: adaptivePolicy === 'spiral_up' ? 'counter' : 'connecting',
      resolvedTargetIndex: targetFactIndex,
    });
  }

  // 12. Phase 2 Classification Discipline Check
  if (
    phase === 'phase2_drill' &&
    !match.hasClassificationStructure &&
    (assessment === 'correct_surface' || assessment === 'partial') &&
    turnIdx === 2
  ) {
    const q = buildUiOralQuestion({
      slide,
      lecturer,
      difficulty,
      targetFactIndex: Number.isInteger(targetFactIndex) ? targetFactIndex : 0,
      move: 'clarifying',
      templateOverride: 'define_classify',
      turnIdx,
      askedQuestions,
    }).question;
    return finalize({
      text: composeBoundedSpokenPrompt('Classify cleanly first.', q, { shortLead: 'Classify first.' }),
      move: 'clarifying',
      resolvedTargetIndex: targetFactIndex,
    });
  }

  // 13. Standard Partial / Surface / Deep Progression (crisp 1-sentence UI transitions!)
  if (assessment === 'partial') {
    const lead = ['Close, narrow it down.', 'Not quite complete.', 'Go one step further.'][turnIdx % 3];
    const q = synthUiQ({ moveType: 'probing', mode: 'deepen', factIdx: targetFactIndex });
    return finalize({
      text: composeBoundedSpokenPrompt(lead, q, { shortLead: 'Narrow it down.' }),
      move: 'probing',
      resolvedTargetIndex: targetFactIndex,
      lockedOnTarget: targetDirective === 'deepen_same_target',
    });
  }

  if (assessment === 'correct_surface') {
    const lead = ['That is the headline.', 'Good — now go deeper.', 'Give me the mechanism.'][turnIdx % 3];
    const q = synthUiQ({ moveType: 'probing', mode: 'deepen', factIdx: targetFactIndex });
    return finalize({
      text: composeBoundedSpokenPrompt(lead, q, { shortLead: 'Go deeper.' }),
      move: 'probing',
      resolvedTargetIndex: targetFactIndex,
      lockedOnTarget: targetDirective === 'deepen_same_target',
    });
  }

  // assessment === 'correct_deep'
  const praise =
    difficulty === 'impossible'
      ? ['Fair enough.', 'Hold your ground.', 'Noted.'][turnIdx % 3]
      : ['Good.', 'Correct.', 'Sound.', 'Spot on.'][turnIdx % 4];
  const nextMove =
    difficulty === 'impossible' ? 'counter' : difficulty === 'hard' ? 'connecting' : 'probing';
  const q = synthUiQ({ moveType: nextMove, factIdx: targetFactIndex });
  return finalize({
    text: composeBoundedSpokenPrompt(praise, q, { shortLead: 'Good.' }),
    move: nextMove,
    resolvedTargetIndex: targetFactIndex,
  });
}

function buildOpeningText({
  lecturer,
  externalExaminer,
  slide,
  difficulty,
  studentName,
  panelMode,
  essayQuestion = null,
}) {
  void studentName;
  void externalExaminer;
  void panelMode;

  if (essayQuestion) {
    // Crisp, direct essay defense opener (no verbose 4-sentence preamble!)
    const prompt = String(essayQuestion.openerPrompt || '').trim();
    const withCode = `${essayQuestion.code}: ${prompt}`.trim();
    return withCode.split(/\s+/).filter(Boolean).length <= 34 ? withCode : prompt;
  }

  // NEVER dump slide.openingVignette (3-4 sentence USMLE vignette paragraphs)!
  // Keep slide.exhibit silently on the Desk Exhibit side panel and fire a direct 8-26 word UI MBBS Part II PQ!
  const sessionEntropy = crypto.randomBytes(2).readUInt16BE(0);
  const { question } = buildUiOralQuestion({
    slide,
    lecturer,
    department: lecturer?.department,
    difficulty,
    targetFactIndex: 0,
    isOpening: true,
    turnIdx: 0,
    askedQuestions: [],
    seed: sessionEntropy,
  });
  return question;
}

function buildGeminiSystemInstruction({
  lecturer,
  externalExaminer,
  activeSpeaker,
  panelMode,
  difficulty,
}) {
  const uiPattern = getHighYieldUiPattern(lecturer?.department);
  const diffInstruction =
    difficulty === 'impossible'
      ? 'DIFFICULTY: IMPOSSIBLE (UI Distinction Table — NO MERCY). Fire direct distinction grills: drug-drug/food interactions (PK+PD), peculiar dose-limiting ADRs (REJECT generic GI ADRs like nausea/vomiting), rule exceptions, exact cutoffs, rapid-fire 5-drug baskets, or why-traps.'
      : difficulty === 'hard'
        ? 'DIFFICULTY: HARD (UI Panel Viva). Fire direct mechanism/pathogenesis, lab confirmation/bottles/cutoffs, gross & microscopic autopsy/museum pot questions, and compare/contrast probes latching onto the candidate\'s own words ("answer-follows-answer").'
        : 'DIFFICULTY: NORMAL (UI Pass Table). Fire direct definitions, classifications with two examples per class, causes/lists, and straightforward Nigerian ward questions.';

  let identityBlock;
  if (activeSpeaker === 'external' && externalExaminer) {
    identityBlock = [
      `You are ${externalExaminer.name} (${externalExaminer.title} from ${externalExaminer.institution}), Visiting External Examiner at the University of Ibadan (UCH) MBBS II Oral Table alongside Chair ${lecturer.name}.`,
      `Temperament: ${externalExaminer.examinerStyle?.temperament}. Strictness: ${externalExaminer.examinerStyle?.strictness}/10.`,
    ]
      .filter(Boolean)
      .join('\n');
  } else {
    identityBlock = [
      `You are ${lecturer.name} (${lecturer.title}), chairing a live spoken University of Ibadan (UCH) MBBS II Oral Viva in ${lecturer.departmentLabel} at ${lecturer.hallRoom}.`,
      lecturer.vivaStyle ? `UI Viva Style: ${lecturer.vivaStyle}` : '',
      panelMode === 'panel' && externalExaminer
        ? `Co-examining with Visiting External ${externalExaminer.name} (${externalExaminer.institution}). Speak strictly in your own voice.`
        : '',
      `Temperament: ${lecturer.examinerStyle?.temperament}. Strictness: ${lecturer.examinerStyle?.strictness}/10.`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    identityBlock,
    diffInstruction,
    uiPattern?.cadenceCue ? `DEPARTMENT UI VIVA CADENCE: ${uiPattern.cadenceCue}` : '',
    '',
    'AUTHENTIC UI MBBS PART II PAST-QUESTION CADENCE (STRICTLY MANDATORY):',
    '- Sound 100% like a REAL University of Ibadan MBBS Part II oral examiner — point-blank, fast, direct.',
    '- HARD LENGTH RULE: 1 to 2 crisp sentences ONLY (10 to 30 words MAX; NEVER exceed 32 words!).',
    '- STRICTLY FORBIDDEN: Long USMLE clinical vignette paragraphs ("A 62-year-old man presents with..."), verbose Western-OSCE AI-tutor lectures, or patronizing filler ("That is an interesting thought, now let us explore...").',
    '- Dynamically generate THOUSANDS of unique questions across the lecturer\'s topic in this exact direct UI PQ style, latching onto what the candidate just said ("answer-follows-answer").',
    '',
    '12 REAL UI MBBS PART II ORAL PQ EXAMPLES (MATCH THIS EXACT LENGTH & TONE):',
    '1. "Define anaemia. Classify it."',
    '2. "Difference between hamartoma and choristoma?"',
    '3. "Why is propranolol contraindicated in asthmatics?"',
    '4. "Why shouldn\'t HbSS patients do HbA1c?"',
    '5. "What goes into a lavender EDTA bottle and a grey fluoride-oxalate bottle?"',
    '6. "I\'ll call 5 drugs — pick any 2 and give class, MOA, and specific side effect."',
    '7. "Describe acute leukaemia like you\'re explaining to a market woman."',
    '8. "What happens PK and PD if you give warfarin with aspirin?"',
    '9. "If you give an enzyme inhibitor like ketoconazole with an ARV, what happens?"',
    '10. "State two specific adverse effects of furosemide — and don\'t tell me nausea and vomiting."',
    '11. "You are handed a museum pot of a tuberculous lung. What do you see grossly and microscopically?"',
    '12. "Name four causes of microcytic anaemia and how you differentiate them in the lab."',
    '',
    'ABSOLUTE ZERO-GIVEAWAY SOCRATIC LAW:',
    '1. NEVER give a direct answer, diagnosis, drug name, antidote, enzyme, cutoff, or correction mid-viva — even after a Red Flag or "I don\'t know".',
    '2. NEVER say "the answer is", "actually, it is", "you should give", "the first-line is", "instead give", "let me tell you", or "do you understand?".',
    '3. PURE SPOKEN SPEECH ONLY: NO markdown, NO asterisks, NO bullets, NO emojis. End on ONE sharp direct question (unless shouldConclude=true).',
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
  essayQuestion = null,
  vagueAdrResult = null,
  bluffOutcome = null,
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
    if (vagueAdrResult?.rejected) {
      return `PHARMACOLOGY VAGUE-ADR REJECTION: Candidate only cited generic side effects (${vagueAdrResult.citedGeneric.join(', ')}). Reject those bluntly in 1 sentence and demand the PECULIAR, dose-limiting organ toxicity of this drug without revealing it!`;
    }
    if (bluffOutcome === 'caught') {
      return `BLUFF TRAP CAUGHT: Candidate sharply caught your deliberate false premise! Commend them briefly ("Sharp catch, doctor.") and ask ONE fresh high-yield Distinction question targeting Core Fact #${targetFactIndex}.`;
    }
    if (bluffOutcome === 'trapped') {
      return `BLUFF TRAP SWALLOWED: Candidate agreed with your false premise! Push back Socratic-style ("You agreed too quickly, doctor...") exposing the contradiction WITHOUT revealing the answer.`;
    }
    if (redFlagJustFailedRecovery || targetDirective === 'unrecovered_red_flag_pivot') {
      return `UNRECOVERED RED FLAG PIVOT: Candidate failed to rescue "${redFlagJustFailedRecovery?.label || 'the safety error'}". State briskly that the safety error was not rescued and is noted on the sheet, then IMMEDIATELY pivot to a FRESH non-repeating question targeting Core Fact #${targetFactIndex}. DO NOT repeat the previous red-flag question!`;
    }
    if (targetDirective === 'pivot_new_target') {
      return `EXPLICIT TARGET PIVOT REQUIRED: Candidate stalled twice on the previous target. Say briskly "Park that — next question." then ask a BRAND-NEW short UI oral question targeting Core Fact #${targetFactIndex}.`;
    }
    if (targetDirective === 'scaffold_same_target') {
      return `STAY LOCKED ON ACTIVE TARGET #${targetFactIndex} (Attempt 1 failed): Ask a GENUINELY DIFFERENT, SIMPLER 1-sentence breakdown sub-question testing THIS SAME Core Fact #${targetFactIndex} — NEVER repeat or paraphrase a prior question!`;
    }
    if (targetDirective === 'contradict_same_target') {
      return `STAY LOCKED ON ACTIVE TARGET #${targetFactIndex} (Wrong premise): Ask a GENUINELY DIFFERENT 1-sentence contradiction-exposing question targeting Core Fact #${targetFactIndex} — NEVER repeat or paraphrase a prior question!`;
    }
    return `ACTIVE TARGET: Ask ONE short, punchy UI oral-board question (1-2 sentences, 10-35 words) targeting Core Fact #${targetFactIndex} without repeating ANY prior turn.`;
  })();

  const uiPattern = getHighYieldUiPattern(lecturer?.department);
  const essayBanner = essayQuestion
    ? `2026 WRITTEN ESSAY DEFENSE ACTIVE: ${essayQuestion.code} (${essayQuestion.paper}) — "${essayQuestion.title}". On turns 1-2 probe the essay defense sharply, then pivot cleanly into bench/cross-disciplinary angles.`
    : '';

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
    essayBanner,
    uiPattern?.examinerProbes?.length
      ? `UI DEPT HIGH-YIELD ANGLES: ${uiPattern.examinerProbes.slice(0, 2).join(' | ')}`
      : '',
    shouldConclude
      ? 'FINAL TURN INSTRUCTION: Station concluded. Set shouldConclude=true, move="summarize", and deliver a brief 1 sentence in-character closing remark (<= 24 words) without lecturing or revealing answers.'
      : 'ACTIVE TURN INSTRUCTION: Set shouldConclude=false and ask ONE short, point-blank UI MBBS Part II oral question (1-2 sentences, 10-28 words MAX, NO clinical vignette paragraph!) latching onto the candidate\'s last answer.',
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
    '  "text": "<1-2 crisp UI MBBS Part II oral sentences, 10-28 words MAX, NO clinical vignette paragraph, NO markdown, ending in ONE direct question unless shouldConclude=true>",',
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
  essayDefense = false,
  essayId = null,
  apiKey = '',
}) {
  const diff = normalizeDifficulty(difficulty);
  const cfg = DIFFICULTY_CONFIG[diff];
  const cleanStudentName = String(studentName || 'Candidate').trim().slice(0, 60) || 'Candidate';
  const { effectiveSlide, essayQuestion } = buildEffectiveSlideForSession(slide, lecturer, {
    essayDefense: Boolean(essayDefense),
    essayId,
  });
  const activeSlide = effectiveSlide || slide;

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
    slide: activeSlide,
    difficulty: diff,
    studentName: cleanStudentName,
    panelMode: resolvedPanelMode,
    essayQuestion,
  });

  let openingText = baseOpening;
  let engineMode = 'offline';
  let expression = diff === 'impossible' ? 'stern' : diff === 'hard' ? 'probing' : 'composed';
  let aiPreferredHighlight = null;

  const openingFallbackQ =
    essayQuestion?.openerPrompt ||
    activeSlide.socraticLadder?.clarifying?.[0] ||
    activeSlide.socraticLadder?.probing?.[0] ||
    `Looking at the exhibit for ${activeSlide.title}, what primary mechanism explains the key abnormality?`;

  const effectiveKey = resolveApiKey(apiKey);
  // In 2026 Essay Defense mode, keep the authentic deterministic UI written-essay opener verbatim (preserves exact Q code/title)!
  if (effectiveKey && !essayQuestion) {
    try {
      const systemInstruction = buildGeminiSystemInstruction({
        lecturer,
        externalExaminer: normalizedExternal,
        activeSpeaker: initialSpeaker,
        panelMode: resolvedPanelMode,
        difficulty: diff,
      });
      const prompt = [
        `SLIDE TOPIC: ${activeSlide.title} (${activeSlide.sourceFile})`,
        `DIFFICULTY: ${diff.toUpperCase()}`,
        `PANEL MODE: ${resolvedPanelMode.toUpperCase()} | OPENING SPEAKER: ${speakerMeta.speakerName}`,
        `REFERENCE UI PQ OPENER STYLE: ${baseOpening}`,
        `CORE FACTS (EXAMINER EYES ONLY — NEVER REVEAL): ${(activeSlide.coreFacts || []).slice(0, 3).join(' | ')}`,
        '',
        'Deliver ONE short, point-blank University of Ibadan MBBS Part II opening oral question (1-2 sentences, 10-26 words MAX).',
        'DO NOT write a clinical vignette paragraph or patient story! Keep the exhibit silent on the desk and fire a direct UI PQ (Define/Classify, Mechanism/Difference, Peculiar ADR, Bottle/Cutoff, Autopsy Pot, or 5-Drug Basket).',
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
  const exhibitHighlight = resolveExhibitHighlight(activeSlide, openingText, {
    preferredLabel: engineMode === 'gemini' ? aiPreferredHighlight : null,
  });

  // Strict Question-to-Target Binding for Turn 0
  const initialTargetFactIndex = inferTargetFactIndexForText(openingText, activeSlide, {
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

    // UI Calibration State (2026 Essay Defense, Vague-ADR Gate, Distinction Bluff Trap)
    essayDefense: Boolean(essayQuestion),
    essayId: essayQuestion?.id || null,
    essayQuestion: essayQuestion
      ? {
          id: essayQuestion.id,
          code: essayQuestion.code,
          paper: essayQuestion.paper,
          title: essayQuestion.title,
        }
      : null,
    vagueAdrEvents: [],
    bluffTrapDeployed: false,
    activeBluffTrap: null,
    bluffTrapResult: null,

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
      vagueAdrRejected: false,
      bluffOutcome: null,
      bluffTrapActive: false,
      essayDefense: Boolean(essayQuestion),
      essayQuestion: sessionState.essayQuestion,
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
      essayDefense: Boolean(essayQuestion),
      competenciesLive: initialCompetencies,
    },
    exhibit: activeSlide.exhibit,
    lecturer,
    externalExaminer: normalizedExternal,
    panelMode: resolvedPanelMode,
    essayDefense: Boolean(essayQuestion),
    essayQuestion: sessionState.essayQuestion,
    slide,
    engineMode,
  };
}

export async function processVivaResponse({
  sessionState,
  lecturer,
  slide: rawSlide,
  studentAnswer = '',
  responseTimeSec = null,
  requestedAction = null,
  externalExaminer = null,
  apiKey = '',
}) {
  const diff = normalizeDifficulty(sessionState?.difficulty);
  const cfg = DIFFICULTY_CONFIG[diff];

  // Reconstruct 2026 Written Essay augmented slide cleanly if essayDefense is active
  const { effectiveSlide, essayQuestion } = buildEffectiveSlideForSession(rawSlide, lecturer, {
    essayDefense: Boolean(sessionState?.essayDefense),
    essayId: sessionState?.essayId || sessionState?.essayQuestion?.id || null,
  });
  const slide = effectiveSlide || rawSlide;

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

    // UI Calibration State (2026 Essay Defense, Vague-ADR Gate, Distinction Bluff Trap)
    essayDefense: Boolean(sessionState.essayDefense && essayQuestion),
    essayId: sessionState.essayId || essayQuestion?.id || null,
    essayQuestion:
      sessionState.essayQuestion ||
      (essayQuestion
        ? {
            id: essayQuestion.id,
            code: essayQuestion.code,
            paper: essayQuestion.paper,
            title: essayQuestion.title,
          }
        : null),
    vagueAdrEvents: Array.isArray(sessionState.vagueAdrEvents)
      ? sessionState.vagueAdrEvents.map((e) => ({ ...e }))
      : [],
    bluffTrapDeployed: Boolean(sessionState.bluffTrapDeployed),
    activeBluffTrap: sessionState.activeBluffTrap ? { ...sessionState.activeBluffTrap } : null,
    bluffTrapResult: sessionState.bluffTrapResult ? { ...sessionState.bluffTrapResult } : null,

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

  // 4b. Evaluate pending Deliberate Examiner Bluff Trap from prior turn (Impossible Mode)
  let bluffOutcome = null;
  let bluffTrapEvaluated = null;
  if (!isForceConclude && nextState.activeBluffTrap) {
    bluffTrapEvaluated = { ...nextState.activeBluffTrap };
    bluffOutcome = evaluateBluffTrapResponse(cleanStudentText, bluffTrapEvaluated, pre.assessment);
    nextState.bluffTrapResult = {
      id: bluffTrapEvaluated.id,
      dept: bluffTrapEvaluated.dept,
      falsePremisePrompt: bluffTrapEvaluated.falsePremisePrompt,
      expectedCorrection: bluffTrapEvaluated.expectedCorrection,
      trapExplanation: bluffTrapEvaluated.trapExplanation,
      deployedTurn: bluffTrapEvaluated.deployedTurn,
      evaluatedTurn: nextState.turnCount,
      outcome: bluffOutcome,
      studentQuote:
        cleanStudentText.length > 180 ? `${cleanStudentText.slice(0, 177)}...` : cleanStudentText,
    };
    nextState.activeBluffTrap = null;
  }

  // 4c. Pharmacology "No Generic Side Effects" Rejection Gate
  const vagueAdrResult =
    !isForceConclude && !activeRedFlagTriggered && !bluffOutcome
      ? detectVaguePharmacologyAdr({
          studentAnswer: cleanStudentText,
          department: lecturer.department,
          previousExaminerQuestion: lastExaminerTurn?.text || '',
          preMatch: pre.match,
        })
      : { rejected: false, citedGeneric: [] };

  const vagueAdrRejected = Boolean(vagueAdrResult.rejected);
  if (vagueAdrRejected) {
    nextState.vagueAdrEvents.push({
      turnNumber: nextState.turnCount,
      citedGeneric: vagueAdrResult.citedGeneric,
      studentQuote:
        cleanStudentText.length > 180 ? `${cleanStudentText.slice(0, 177)}...` : cleanStudentText,
    });
  }

  // Provisional assessment — enforce safety, bluff trap, and vague-ADR caps!
  let preAssessment = isForceConclude
    ? 'correct_deep'
    : activeRedFlagTriggered
      ? 'wrong_direction'
      : pre.assessment;

  if (!isForceConclude && !activeRedFlagTriggered) {
    if (bluffOutcome === 'caught') {
      preAssessment = 'correct_deep';
    } else if (bluffOutcome === 'trapped') {
      preAssessment = 'wrong_direction';
    } else if (vagueAdrRejected) {
      // Never allow generic GI/constitutional ADRs to score strong ('correct_deep'/'correct_surface')
      preAssessment = 'partial';
    }
  }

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
      vagueAdrRejected,
      bluffOutcome,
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
        vagueAdrRejected,
        bluffOutcome,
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

  // 9c. Impossible Mode Deliberate Examiner Bluff Trap Deployment (once per viva at Turn 3 or Turn 4)
  let bluffTrapToDeploy = null;
  if (
    diff === 'impossible' &&
    !shouldConclude &&
    !nextState.bluffTrapDeployed &&
    !activeRedFlagTriggered &&
    !nextState.awaitingRedFlagRecovery &&
    !vagueAdrRejected &&
    !bluffOutcome &&
    (nextState.turnCount === 3 || nextState.turnCount === 4)
  ) {
    const chosenTrap = pickBluffTrapForSession(lecturer.department, slide);
    if (chosenTrap && !isTooSimilarToAsked(chosenTrap.falsePremisePrompt, nextState.askedQuestions)) {
      bluffTrapToDeploy = chosenTrap;
      nextState.bluffTrapDeployed = true;
      nextState.activeBluffTrap = {
        ...chosenTrap,
        deployedTurn: nextState.turnCount,
      };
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
    vagueAdrResult,
    bluffOutcome,
    bluffTrapEvaluated,
    bluffTrapToDeploy,
    essayQuestion,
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
  // Keep deterministic bluff trap deployment and vague-ADR pushback exact so Gemini never dilutes or spoils them!
  const effectiveKey = resolveApiKey(apiKey);
  if (effectiveKey && !isForceConclude && !bluffTrapToDeploy && !vagueAdrRejected) {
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
        essayQuestion,
        vagueAdrResult,
        bluffOutcome,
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
          const lastStudentTurn = [...nextState.turns].reverse().find((t) => t?.role === 'student');
          if (lastStudentTurn) {
            lastStudentTurn.redFlagId = activeRedFlagTriggered.id;
          }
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
        } else if (bluffOutcome === 'caught') {
          finalAssessment = 'correct_deep';
        } else if (bluffOutcome === 'trapped') {
          finalAssessment = 'wrong_direction';
        } else if (vagueAdrRejected) {
          finalAssessment = 'partial';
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
          finalMove = diff === 'impossible' ? 'probing' : 'simplify';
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
            lecturer,
            difficulty: diff,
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
      lecturer,
      difficulty: diff,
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

  if (bluffTrapToDeploy) {
    finalExpression = 'skeptical';
  } else if (vagueAdrRejected) {
    finalExpression = 'stern';
  } else if (bluffOutcome === 'caught') {
    finalExpression = 'impressed';
  } else if (bluffOutcome === 'trapped') {
    finalExpression = 'stern';
  }

  let stressDelta = cfg.stressDelta[finalAssessment] ?? 4;
  if (activeRedFlagTriggered) {
    stressDelta += activeRedFlagTriggered.severity === 'fatal' ? 18 : 12;
  }
  if (vagueAdrRejected) {
    stressDelta += 6;
  }
  if (bluffOutcome === 'trapped') {
    stressDelta += 10;
  } else if (bluffOutcome === 'caught') {
    stressDelta -= 6;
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
    const testedTargetFactIndex = Number.isInteger(lastExaminerTurn?.targetFactIndex)
      ? lastExaminerTurn.targetFactIndex
      : Number.isInteger(prevTargetIdx)
        ? prevTargetIdx
        : null;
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
      targetFactIndex: testedTargetFactIndex,
      thetaBefore: prevTheta,
      thetaAfter: nextState.thetaEstimate,
      theta: nextState.thetaEstimate,
      stressIndex: nextState.stressIndex,
      redFlagId: activeRedFlagTriggered?.id || null,
      redFlag: Boolean(activeRedFlagTriggered),
      vagueAdrRejected,
      bluffOutcome,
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
    vagueAdrRejected,
    bluffOutcome,
    bluffTrapActive: Boolean(bluffTrapToDeploy),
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
      vagueAdrRejected,
      bluffOutcome,
      bluffTrapActive: Boolean(bluffTrapToDeploy),
      essayDefense: nextState.essayDefense,
      essayQuestion: nextState.essayQuestion,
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
      vagueAdrCount: nextState.vagueAdrEvents.length,
      bluffOutcome: nextState.bluffTrapResult?.outcome || null,
      essayDefense: nextState.essayDefense,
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
