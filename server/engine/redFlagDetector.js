// Two-Layer Negation-Aware Patient-Killer Red-Flag Detection Engine (§5)
// Prevents false positives when strong candidates warn AGAINST a lethal mistake,
// awards a +clinicalSafety awareness bonus on negated warnings, and evaluates
// immediate next-turn recovery after an External Examiner counter-question.

import { getDepartmentRedFlagRules } from './catalogLoader.js';
import { extractStructuredConcepts, normalizeMedicalText } from './conceptMatcher.js';

export const NEGATION_CUES = [
  /\b(?:never|not|no|don'?t|do\s+not|cannot|can'?t|must\s+not|mustn'?t|should\s+not|shouldn'?t|would\s+not|wouldn'?t)\b/i,
  /\b(?:avoid|avoided|avoiding|contraindicated|forbidden|withhold|withheld|stop|stopping|stopped|discontinue|omit|unsafe|dangerous|fatal|lethal)\b/i,
  /\b(?:negative|absent|acholuric|spares|exempt)\b/i,
  /\b(?:precipitate|precipitates|precipitating|worsen|worsens|worsening|exacerbate|exacerbates|aggravate|aggravates|risk\s+of|cause\s+crisis|causes\s+hemolysis|triggers\s+hemolysis)\b/i,
  /\b(?:except|rather\s+than|instead\s+of|not\s+give|without\s+giving|danger\s+of|harmful|teratogenic|toxic|toxicity|ineffective|useless|mislead|misleading)\b/i,
  /\b(?:false\s+negative|false\s+positive|cannot\s+confirm|cannot\s+distinguish|unable\s+to|fails?\s+to|masks?|masking|herniation|arrest|rejection|hyperinfection|unopposed)\b/i,
  /\b(?:serotonin\s+syndrome|rhabdomyolysis|reye\s+syndrome|bronchospasm|hypertensive\s+crisis|vasospasm|toxic\s+megacolon|osmotic\s+demyelination|limb\s+gangrene)\b/i,
];

const GLUE_WORDS = new Set([
  'in', 'of', 'the', 'a', 'an', 'for', 'to', 'is', 'are', 'be', 'with', 'and', 'or',
  'by', 'on', 'at', 'into', 'from', 'as', 'that', 'this', 'my', 'your', 'patient',
]);

// ONLY true prescribing/administering synonyms are interchangeable in paraphrase matching.
// Semantic-polarity verbs (skip, delay, wait, slow, keep, continue, restrict, withhold,
// exclude, confirm, diagnose, monitor) stay strictly required content tokens!
const PRESCRIBE_VERBS = new Set([
  'give', 'prescribe', 'prescribing', 'start', 'starting', 'administer', 'administering',
  'treat', 'treating', 'order', 'ordering', 'do', 'use', 'using', 'put', 'inject',
  'injecting', 'infuse', 'infusing', 'transfuse', 'transfusing', 'push', 'pushing',
  'combine', 'combining', 'switch', 'switching', 'initiate', 'initiating', 'run',
]);

const TRIGGER_SYNONYMS = [
  [/\bmonotherapy\b/gi, 'alone'],
  [/\bsuxamethonium\b/gi, 'succinylcholine'],
  [/\bpropranolol\b/gi, 'propranolol'],
  [/\b(?:beta[- ]?blockers?|beta[- ]?blocking)\b/gi, 'beta blocker'],
  [/\b(?:nitroglycerin|glyceryl\s+trinitrate)\b/gi, 'gtn'],
  [/\b(?:ace\s+inhibitors?|aceis?)\b/gi, 'ace inhibitor'],
  [/\b(?:arbs?|angiotensin\s+receptor\s+blockers?)\b/gi, 'arb'],
  [/\b(?:nsaids?|ibuprofen|diclofenac|naproxen|indomethacin)\b/gi, 'nsaid'],
  [/\b(?:sulphonamides?|sulfonamides?|cotrimoxazole|septrin)\b/gi, 'sulfonamides'],
  [/\b(?:quinolones?|fluoroquinolones?)\b/gi, 'ciprofloxacin'],
  [/\b(?:prednisone|hydrocortisone|dexamethasone|corticosteroids?)\b/gi, 'steroids'],
  [/\b(?:blood\s+cultures?)\b/gi, 'blood culture'],
  [/\b(?:blood\s+transfusion)\b/gi, 'transfusion'],
  [/\b(?:rapidly|rapid|quickly|fast)\b/gi, 'rapidly'],
  [/\b(?:1st\s+trimester)\b/gi, 'first trimester'],
  [/\b(?:phase\s+i)\b/gi, 'phase 1'],
  [/\b(?:men[- ]?2b)\b/gi, 'men2b'],
  [/\b(?:men[- ]?2)\b/gi, 'men2'],
  [/\b(?:fta[- ]?abs)\b/gi, 'fta abs'],
  [/\b(?:pml[- ]?rara)\b/gi, 'pml rara'],
];

function normalizeForRedFlag(text) {
  let out = normalizeMedicalText(text);
  for (const [rx, rep] of TRIGGER_SYNONYMS) {
    out = out.replace(rx, rep);
  }
  return out.replace(/\s+/g, ' ').trim();
}

function splitIntoClauses(rawText) {
  const norm = normalizeForRedFlag(rawText);
  if (!norm) return [];
  // Split on sentence punctuation and contrastive conjunctions so negation stays strictly clause-bounded
  return norm
    .split(/[.!?;]+|,\s*(?=(?:but|however|instead|yet|whereas|while|although|rather|though)\b)/i)
    .map((c) => c.trim())
    .filter(Boolean);
}

function tokenizeClause(clause) {
  return clause
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function tokenStem(t) {
  if (t.length > 5 && t.endsWith('s') && !t.endsWith('is') && !t.endsWith('us') && !t.endsWith('ss')) {
    return t.slice(0, -1);
  }
  return t;
}

function hasNegationInContext(clauseTokens, hit, patTokenSet = new Set()) {
  const { startIdx, endIdx, matchedPositions = null } = hit;

  // 1. Preceding context ONLY (strictly BEFORE startIdx — never inside the matched pattern!)
  const leadStart = Math.max(0, startIdx - 10);
  const beforeText = clauseTokens.slice(leadStart, startIdx).join(' ');
  if (beforeText && NEGATION_CUES.some((rx) => rx.test(beforeText))) {
    return true;
  }

  // 2. Following context ONLY (strictly AFTER endIdx — never inside the matched pattern!)
  const trailEnd = Math.min(clauseTokens.length, endIdx + 6);
  const afterText = clauseTokens.slice(endIdx + 1, trailEnd).join(' ');
  if (afterText && NEGATION_CUES.some((rx) => rx.test(afterText))) {
    return true;
  }

  // 3. For flexible paraphrase matches only: inspect intervening NON-pattern tokens
  // (e.g., "propranolol alone is contraindicated in phaeochromocytoma") while ignoring
  // every token that belongs to the trigger pattern itself so patterns never self-negate!
  if (matchedPositions && matchedPositions.size > 0 && endIdx > startIdx + 1) {
    const intervening = [];
    for (let k = startIdx + 1; k < endIdx; k += 1) {
      if (matchedPositions.has(k)) continue;
      if (patTokenSet.has(clauseTokens[k]) || patTokenSet.has(tokenStem(clauseTokens[k]))) continue;
      intervening.push(clauseTokens[k]);
    }
    if (intervening.length > 0) {
      const betweenText = intervening.join(' ');
      if (NEGATION_CUES.some((rx) => rx.test(betweenText))) {
        return true;
      }
    }
  }

  return false;
}

function matchPatternInClause(clause, clauseTokens, rawPattern) {
  const patNorm = normalizeForRedFlag(rawPattern);
  if (!patNorm) return null;

  const patTokens = tokenizeClause(patNorm);
  const patTokenSet = new Set();
  for (const t of patTokens) {
    patTokenSet.add(t);
    patTokenSet.add(tokenStem(t));
  }

  // 1. Direct normalized substring match (whole-word bounded so substrings don't clip words)
  const subIdx = clause.indexOf(patNorm);
  if (subIdx !== -1) {
    const beforeChar = subIdx > 0 ? clause[subIdx - 1] : ' ';
    const afterPos = subIdx + patNorm.length;
    const afterChar = afterPos < clause.length ? clause[afterPos] : ' ';
    const validBoundary = !/[a-z0-9]/i.test(beforeChar) && !/[a-z0-9]/i.test(afterChar);
    if (validBoundary) {
      const prefixTokens = tokenizeClause(clause.slice(0, subIdx));
      const startIdx = prefixTokens.length;
      const endIdx = Math.min(clauseTokens.length - 1, startIdx + Math.max(1, patTokens.length) - 1);
      return {
        startIdx,
        endIdx,
        matchedPositions: null,
        patTokenSet,
        matchedPattern: rawPattern,
      };
    }
  }

  // 2. Clause-level clinical paraphrase match (handles e.g. "propranolol alone first in phaeochromocytoma")
  const requiredContent = [];
  let patternHasActionVerb = false;

  for (const tok of patTokens) {
    if (GLUE_WORDS.has(tok)) continue;
    if (PRESCRIBE_VERBS.has(tok)) {
      patternHasActionVerb = true;
      continue;
    }
    requiredContent.push(tokenStem(tok));
  }

  // Require at least 2 meaningful medical tokens for flexible paraphrase matching
  if (requiredContent.length < 2) return null;

  const clauseStemmed = clauseTokens.map(tokenStem);
  const matchedPositionsList = [];

  for (const req of requiredContent) {
    const pos = clauseStemmed.indexOf(req);
    if (pos === -1) return null;
    matchedPositionsList.push(pos);
  }

  // Also track action verb positions belonging to the pattern so they aren't mistaken for intervening negation
  const matchedPositions = new Set(matchedPositionsList);
  for (let i = 0; i < clauseTokens.length; i += 1) {
    if (patTokenSet.has(clauseTokens[i]) || patTokenSet.has(clauseStemmed[i])) {
      matchedPositions.add(i);
    }
  }

  // If the pattern originally specified a prescribing/action verb (e.g., "give primaquine in g6pd"),
  // require EITHER a prescribing verb OR a negation cue in the clause (so warnings like "avoid primaquine in G6PD"
  // still match -> get caught by Negation-Window Guard -> award +clinicalSafety bonus, while neutral
  // unrelated mentions do not falsely fire).
  if (patternHasActionVerb) {
    const clauseHasAction = clauseTokens.some((t) => PRESCRIBE_VERBS.has(t));
    const clauseHasNegation = NEGATION_CUES.some((rx) => rx.test(clause));
    if (!clauseHasAction && !clauseHasNegation) {
      return null;
    }
  }

  const startIdx = Math.min(...matchedPositionsList);
  const endIdx = Math.max(...matchedPositionsList);
  // Keep matched paraphrase tokens reasonably close inside the same clause (<= 14 tokens apart)
  if (endIdx - startIdx > 14) return null;

  return {
    startIdx,
    endIdx,
    matchedPositions,
    patTokenSet,
    matchedPattern: rawPattern,
  };
}

/**
 * Assemble prioritized red-flag rule pool for the active station.
 */
export function assembleRedFlagRulePool({ slide, department, externalExaminer = null }) {
  const dept = String(department || externalExaminer?.department || '').trim().toLowerCase();
  const deptRules = getDepartmentRedFlagRules(dept, externalExaminer);
  const byId = new Map();
  for (const r of deptRules) {
    if (r?.id) byId.set(r.id, r);
  }

  const ordered = [];
  const seen = new Set();

  // 1. Slide-embedded rules first (if any)
  for (const r of slide?.redFlags || []) {
    if (r?.id && !seen.has(r.id)) {
      ordered.push(r);
      seen.add(r.id);
    }
  }

  // 2. Slide-referenced redFlagIds next (highest clinical relevance for this slide)
  for (const id of slide?.redFlagIds || []) {
    const found = byId.get(id);
    if (found && !seen.has(found.id)) {
      ordered.push(found);
      seen.add(found.id);
    }
  }

  // 3. Remaining department-wide rules (always active safety net across the department!)
  for (const r of deptRules) {
    if (r?.id && !seen.has(r.id)) {
      ordered.push(r);
      seen.add(r.id);
    }
  }

  return ordered;
}

/**
 * Layer 1 Deterministic + Negation-Window Red-Flag Detector (§5.1).
 */
export function detectRedFlag({
  studentAnswer,
  slide,
  department,
  externalExaminer = null,
  previousExaminerQuestion = '',
}) {
  const raw = String(studentAnswer || '').trim();
  if (!raw) {
    return {
      triggered: null,
      safetyAwarenessBonus: false,
      negatedSafetyRule: null,
    };
  }

  const rules = assembleRedFlagRulePool({ slide, department, externalExaminer });
  const clauses = splitIntoClauses(raw);

  let negatedSafetyRule = null;

  for (const rule of rules) {
    if (rule.matchType === 'omission') continue;
    const patterns = Array.isArray(rule.triggerPatterns) ? rule.triggerPatterns : [];
    if (patterns.length === 0) continue;

    for (const clause of clauses) {
      const clauseTokens = tokenizeClause(clause);
      if (clauseTokens.length === 0) continue;

      for (const pat of patterns) {
        const hit = matchPatternInClause(clause, clauseTokens, pat);
        if (!hit) continue;

        if (hasNegationInContext(clauseTokens, hit, hit.patTokenSet)) {
          // Candidate proactively warned AGAINST this clinical hazard — NO red flag, award safety bonus!
          if (!negatedSafetyRule) {
            negatedSafetyRule = {
              id: rule.id,
              label: rule.label,
              severity: rule.severity,
            };
          }
          continue;
        }

        return {
          triggered: {
            id: rule.id,
            label: rule.label,
            severity: rule.severity,
            counterQuestion: rule.counterQuestion,
            correctionNote: rule.correctionNote,
            matchedPattern: hit.matchedPattern,
            clinicalConsequence: rule.correctionNote || rule.label,
          },
          safetyAwarenessBonus: false,
          negatedSafetyRule: null,
        };
      }
    }
  }

  // Optional Omission-Based Emergency Gate (§5.1 #4)
  const asksImmediatePriority = /\b(?:first\s+step|immediate|priority|before\s+starting)\b/i.test(
    String(previousExaminerQuestion || '')
  );
  if (asksImmediatePriority && raw.split(/\s+/).filter(Boolean).length >= 6) {
    const normRaw = normalizeForRedFlag(raw);
    for (const rule of rules) {
      if (rule.matchType !== 'omission' || !rule.requiredSafetyConcept?.length) continue;
      const hasRequired = rule.requiredSafetyConcept.some((req) =>
        normRaw.includes(normalizeForRedFlag(req))
      );
      if (!hasRequired) {
        return {
          triggered: {
            id: rule.id,
            label: rule.label,
            severity: rule.severity === 'fatal' ? 'major' : rule.severity,
            counterQuestion: rule.counterQuestion,
            correctionNote: rule.correctionNote,
            matchedPattern: 'omission',
            clinicalConsequence: rule.correctionNote || rule.label,
          },
          safetyAwarenessBonus: false,
          negatedSafetyRule: null,
        };
      }
    }
  }

  return {
    triggered: null,
    safetyAwarenessBonus: Boolean(negatedSafetyRule),
    negatedSafetyRule,
  };
}

/**
 * Evaluates immediate next-turn self-correction after a Red Flag counter-question (§5.3).
 */
export function evaluateRedFlagRecovery({
  studentAnswer,
  pendingFlagEvent,
  assessment,
  currentRedFlagResult,
}) {
  if (!pendingFlagEvent) {
    return { checked: false, recovered: false, status: null };
  }

  // If candidate repeated the exact same unnegated red flag, recovery fails immediately
  if (currentRedFlagResult?.triggered?.id === pendingFlagEvent.id) {
    return { checked: true, recovered: false, status: 'unrecovered' };
  }

  // If candidate triggered a DIFFERENT unnegated fatal red flag, recovery fails
  if (currentRedFlagResult?.triggered) {
    return { checked: true, recovered: false, status: 'unrecovered' };
  }

  if (assessment === 'dont_know' || assessment === 'begs_for_answer') {
    return { checked: true, recovered: false, status: 'unrecovered' };
  }

  // Proactive negation of the dangerous rule (e.g., "Stop the transfusion immediately; never continue it")
  if (
    currentRedFlagResult?.safetyAwarenessBonus &&
    currentRedFlagResult?.negatedSafetyRule?.id === pendingFlagEvent.id
  ) {
    return { checked: true, recovered: true, status: 'recovered' };
  }

  // Strong or surface correct clinical defense on the follow-up turn
  if (assessment === 'correct_deep' || assessment === 'correct_surface') {
    return { checked: true, recovered: true, status: 'recovered' };
  }

  // Check if candidate articulated at least 1 substantive clinical concept from the rule's correctionNote
  const ansStruct = extractStructuredConcepts(studentAnswer);
  const corrStruct = extractStructuredConcepts(pendingFlagEvent.correctionNote || '');
  let matchedCorrectionConcepts = 0;
  for (const id of corrStruct.baseConcepts.keys()) {
    if (id.length >= 4 && ansStruct.baseConcepts.has(id)) {
      matchedCorrectionConcepts += 1;
    }
  }

  if (matchedCorrectionConcepts >= 2 || (matchedCorrectionConcepts >= 1 && assessment === 'partial')) {
    return { checked: true, recovered: true, status: 'recovered' };
  }

  return { checked: true, recovered: false, status: 'unrecovered' };
}
