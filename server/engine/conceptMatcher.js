// Offline Concept / Semantic Fact-Matching Engine v2
// Implements Slide-IDF anchor weighting, deduplicated canonical roots, medical bigrams (2.0x),
// numeric/translocation/formula anchors (2.2x), dual-gate mastery, per-fact polarity verification,
// per-turn factEvidenceMap accumulation, and Nigerian oral inspection/classification detectors.

export const STOPWORDS = new Set([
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
  // Generic clinical boilerplate that repeats across unrelated MB II stations
  'serum', 'plasma', 'blood', 'level', 'levels', 'deficiency', 'disease', 'syndrome', 'disorder',
  'treatment', 'therapy', 'stage', 'type', 'normal', 'abnormal', 'elevated', 'reduced',
  'increased', 'decreased', 'increase', 'decrease', 'high', 'low', 'severe', 'mild', 'moderate',
  'risk', 'test', 'tests', 'positive', 'negative', 'response', 'effect', 'effects', 'function', 'failure',
  'damage', 'injury', 'change', 'changes', 'count', 'value', 'values', 'rate', 'ratio', 'score',
  'index', 'panel', 'sample', 'absent', 'found', 'develops', 'develop', 'classic', 'typical',
  'characteristic', 'major', 'minor', 'main', 'key', 'important', 'first', 'second', 'line',
  'common', 'rare', 'acute', 'chronic', 'primary', 'secondary', 'cell', 'cells', 'tissue',
  'organ', 'fluid', 'body', 'adult', 'child', 'children', 'elderly', 'young', 'male', 'female',
  'day', 'days', 'week', 'weeks', 'hour', 'hours', 'year', 'years', 'vitamin', 'drug', 'drugs',
  'agent', 'agents', 'give', 'given', 'show', 'means', 'meaning', 'single', 'true', 'false',
]);

export const SHORT_MEDICAL_ALLOW = new Set([
  'ph', 'na', 'k', 'cl', 'ca', 'mg', 'fe', 'hb', 'ag', 'ig', 'cd', 't3', 't4', 'nk', 'il',
  'cr', 'bp', 'hr', 'gi', 'tb', 'iv', 'im', 'po', 'pt', 'b12', 'dm', 'htn', 'mi', 'pe', 'hf',
  'ra', 'oa', 'ms', 'ct', 'us', 'ab', 'at', 'v1', 'v2', 'g1', 'g2', 's1', 's2', 'm1', 'm2',
  'ck', 'di', 'rh', 'sd', 'ie', 'lp', 'zn', 'lj', 'eg',
]);

export const MECHANISM_CUES = [
  /\bbecause\b/i, /\btherefore\b/i, /\bhence\b/i, /\bthus\b/i, /\bleads?\s+to\b/i, /\bresults?\s+in\b/i,
  /\binhibit/i, /\bblock/i, /\bactivat/i, /\bstimulat/i, /\bupregulat/i, /\bdownregulat/i,
  /\bbinds?\b/i, /\breceptor/i, /\benzyme/i, /\bpathway/i, /\bphosphorylat/i, /\bmediat/i,
  /\bcompensat/i, /\breabsor/i, /\bsecret/i, /\bexcret/i, /\bclear/i, /\bdegrad/i,
  /\btranslocat/i, /\bmutat/i, /\bdeletion\b/i, /\bsynthesis\b/i, /\bvasoconstrict/i,
  /\bvasodilat/i, /\bhaemolys|\bhemolys/i, /\bnecrosis\b/i, /\bapoptosis\b/i, /\bgranuloma/i,
  /\bcytokine/i, /\bcomplement\b/i, /\bantibod/i, /\bopsoni/i, /\bfibrosis\b/i, /\bischaem|\bischem/i,
  /\bhypoxia\b/i, /\boxidative\b/i, /\bion\s+channel/i, /\bco-?transport/i, /\bpump\b/i,
  /\bvia\b/i, /\bthrough\b/i, /\bby\s+[a-z]+ing\b/i, /\bprevent/i, /\bimpair/i, /\bdisrupt/i,
  /\bderived\s+from\b/i, /\bshifts?\b/i, /\bstabiliz|\bstabilis/i, /\bfiltered\b/i, /\bbound\s+to\b/i,
];

export const CLASSIFICATION_CUES = [
  /\b(?:classif(?:y|ied|ication)|categor(?:y|ies|ize|ise)|subtypes?|divided\s+into|grouped\s+into|broadly\s+into)\b/i,
  /\b(?:pre[- ]?hepatic|hepatic|post[- ]?hepatic|pre[- ]?renal|intrinsic|post[- ]?renal)\b/i,
  /\b(?:primary\s+(?:vs|versus|or|and)\s+secondary|benign\s+(?:vs|versus|or|and)\s+malignant|acute\s+(?:vs|versus|or|and)\s+chronic)\b/i,
  /\b(?:first[- ]?line|second[- ]?line|class\s+(?:i|ii|iii|iv|1|2|3|4)|type\s+(?:i|ii|iii|iv|1|2|3|4)|fab\s+[ml]\d)\b/i,
  /\b(?:broadly|mechanistically|aetiologically|etiologically|morphologically|pharmacologically)\b/i,
  /\b(?:first(?:ly)?|second(?:ly)?|third(?:ly)?).+\b(?:second(?:ly)?|third(?:ly)?|finally)\b/i,
];

export const POLARITY_OPPOSITES = [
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
  ['intravascular', 'extravascular'],
  ['benign', 'malignant'],
  ['stimulation', 'suppression'],
];

// Prefixes where safe morphological suffix matching is strictly forbidden
// because opposite clinical concepts share the leading letters.
const POLARITY_PROTECTED_PREFIXES = [
  'nephrit', 'nephrot', 'hyperka', 'hypoka', 'hyperna', 'hypona',
  'hyperca', 'hypoca', 'hypergl', 'hypogl', 'hyperth', 'hypoth',
  'bacteric', 'bacterio', 'conjuga', 'unconju', 'microcy', 'macrocy',
  'reversi', 'irrever', 'agonist', 'antagon', 'acidosi', 'alkalos',
  'prerena', 'postren', 'exudat', 'transud', 'sympath', 'parasym',
  'inhibit', 'activat', 'intravas', 'extravas', 'stimula', 'suppres',
];

// Server-side Medical Phonetic Normalizer (fixes 75+ common Web Speech API mishearings!)
export const MEDICAL_PHONETIC_RULES = [
  [/\b(?:billy\s+robin|billy\s+rubin|belly\s+rubin|bili\s+rubin)\b/gi, 'bilirubin'],
  [/\b(?:hemo\s+philia|haemo\s+philia|him\s+a\s+feel\s+ya|hemo\s+filia)\b/gi, 'haemophilia'],
  [/\b(?:proper\s+no\s+lol|pro\s+pranolol|propanolol|pro\s+panel\s+all|proper\s+know\s+lol)\b/gi, 'propranolol'],
  [/\b(?:meta\s+forming|met\s+for\s+men|met\s+form\s+in|met\s+forming|meta\s+formin)\b/gi, 'metformin'],
  [/\b(?:auto\s+toxicity|otto\s+toxicity|oto\s+toxicity)\b/gi, 'ototoxicity'],
  [/\b(?:auto\s+toxic|otto\s+toxic|oto\s+toxic)\b/gi, 'ototoxic'],
  [/\b(?:nefro\s*toxicity|nephro\s+toxicity|nephew\s+toxicity)\b/gi, 'nephrotoxicity'],
  [/\b(?:nefro\s*toxic|nephro\s+toxic|nephew\s+toxic)\b/gi, 'nephrotoxic'],
  [/\b(?:hepato\s+toxicity|hepatotoxicity)\b/gi, 'hepatotoxicity'],
  [/\b(?:hepato\s+toxic|hepatotoxic)\b/gi, 'hepatotoxic'],
  [/\b(?:cardio\s+toxicity|cardio\s+toxic)\b/gi, 'cardiotoxicity'],
  [/\b(?:bronco\s*spasm|broncho\s+spasm|bronco\s+constriction)\b/gi, 'bronchospasm'],
  [/\b(?:see\s+roses|sir\s+roses|zero\s+sis|sear\s+osis)\b/gi, 'cirrhosis'],
  [/\b(?:a\s+plastic)\b/gi, 'aplastic'],
  [/\b(?:mega\s+low\s+plastic|mega\s+low\s+blastic|megalo\s+blastic|mega\s+lo\s+blastic)\b/gi, 'megaloblastic'],
  [/\b(?:die\s+as\s+a\s+pam|diaz\s+a\s+pam|die\s+aza\s+pam|dia\s+zepam)\b/gi, 'diazepam'],
  [/\b(?:heart\s+therapy|hart\s+therapy|h\s+a\s+a\s+r\s+t)\b/gi, 'HAART'],
  [/\b(?:n\s+saids?|en\s+saids?|end\s+saids?|n\s+s\s+a\s+i\s+ds?)\b/gi, 'NSAIDs'],
  [/\b(?:gabba\s+a|gaba\s+a)\b/gi, 'GABA-A'],
  [/\b(?:gabba)\b/gi, 'GABA'],
  [/\b(?:better\s+2|better\s+two|beta\s+two)\b/gi, 'beta-2'],
  [/\b(?:better\s+1|better\s+one|beta\s+one)\b/gi, 'beta-1'],
  [/\b(?:better\s+blockers?)\b/gi, 'beta blockers'],
  [/\b(?:g\s+six\s+p\s+d|g\s+6\s+p\s+d|g6\s+pd|g\s+six\s+pd)\b/gi, 'G6PD'],
  [/\b(?:a\s+p\s+t\s+t|a\s+p\s+tt|ap\s+tt)\b/gi, 'APTT'],
  [/\b(?:h\s+b\s+a\s+one\s+c|h\s+b\s+a\s+1\s+c|hb\s+a1c|hba\s+1c|hb\s+a\s+one\s+c)\b/gi, 'HbA1c'],
  [/\b(?:h\s+b\s+s\s+s|hb\s+ss|hb\s+double\s+s)\b/gi, 'HbSS'],
  [/\b(?:war\s+far\s+in|war\s+fair\s+in|warf\s+arin)\b/gi, 'warfarin'],
  [/\b(?:hepa\s+rin|hep\s+arin|hepparin)\b/gi, 'heparin'],
  [/\b(?:furo\s+semide|few\s+row\s+semide|frusemide|furo\s+semi)\b/gi, 'furosemide'],
  [/\b(?:cyclo\s+phosphamide|cycle\s+of\s+phosphamide|cyclo\s+phospha\s+mide)\b/gi, 'cyclophosphamide'],
  [/\b(?:rifam\s+picin|rifampin|ree\s+fam\s+picin)\b/gi, 'rifampicin'],
  [/\b(?:iso\s+niazid|i\s+so\s+niazid|ice\s+o\s+niazid)\b/gi, 'isoniazid'],
  [/\b(?:etham\s+butol|ethan\s+butol|eat\s+ham\s+butol)\b/gi, 'ethambutol'],
  [/\b(?:pyra\s+zinamide|pira\s+zinamide)\b/gi, 'pyrazinamide'],
  [/\b(?:pheny\s+toin|fanny\s+toin|feni\s+toin)\b/gi, 'phenytoin'],
  [/\b(?:van\s+co\s+mycin|van\s+comycin|bank\s+o\s+mycin)\b/gi, 'vancomycin'],
  [/\b(?:genta\s+mycin|gentle\s+mycin|gen\s+ta\s+mycin)\b/gi, 'gentamicin'],
  [/\b(?:sal\s+but\s+a\s+mole|salbuta\s+mole|sal\s+butamol)\b/gi, 'salbutamol'],
  [/\b(?:keto\s+conazole|keto\s+cona\s+zole|cheeto\s+conazole)\b/gi, 'ketoconazole'],
  [/\b(?:spiro\s+no\s+lactone|spiral\s+no\s+lactone|spiro\s+lactone)\b/gi, 'spironolactone'],
  [/\b(?:om\s+eprazole|oh\s+meprazole|o\s+meprazole)\b/gi, 'omeprazole'],
  [/\b(?:strep\s+to\s+coccus|strep\s+to\s+caucus|strepto\s+coccus)\b/gi, 'streptococcus'],
  [/\b(?:staph\s+aureus|staff\s+aureus|staph\s+a\s+aureus)\b/gi, 'staphylococcus aureus'],
  [/\b(?:staphy\s+lococcus|staph)\b/gi, 'staphylococcus'],
  [/\b(?:shisto\s+soma|schisto\s+soma|shisto)\b/gi, 'schistosoma'],
  [/\b(?:kleb\s+siella|club\s+siella|klebsi\s+ella)\b/gi, 'klebsiella'],
  [/\b(?:e\s+co\s+lie|e\s+coli)\b/gi, 'E. coli'],
  [/\b(?:h\s+pie\s+lorry|h\s+pylori)\b/gi, 'H. pylori'],
  [/\b(?:c\s+diff|c\.\s*diff|see\s+diff)\b/gi, 'C. difficile'],
  [/\b(?:c\s+m\s+l)\b/gi, 'CML'],
  [/\b(?:c\s+l\s+l)\b/gi, 'CLL'],
  [/\b(?:a\s+m\s+l)\b/gi, 'AML'],
  [/\b(?:a\s+l\s+l)\b/gi, 'ALL'],
  [/\b(?:d\s+k\s+a)\b/gi, 'DKA'],
  [/\b(?:s\s+i\s+a\s+d\s+h)\b/gi, 'SIADH'],
  [/\b(?:p\s+u\s+d)\b/gi, 'PUD'],
  [/\b(?:u\s+t\s+i)\b/gi, 'UTI'],
  [/\b(?:l\s+f\s+ts?)\b/gi, 'LFT'],
  [/\b(?:a\s+c\s+t)\b/gi, 'ACT'],
  [/\b(?:m\s+c\s+v)\b/gi, 'MCV'],
  [/\b(?:i\s+d\s+a)\b/gi, 'IDA'],
  [/\b(?:s\s+c\s+d)\b/gi, 'SCD'],
  [/\b(?:e\s+d\s+t\s+a)\b/gi, 'EDTA'],
  [/\b(?:b\s+c\s+r\s+a\s+b\s+l|bcr\s+abl)\b/gi, 'BCR-ABL'],
  [/\b(?:f\s+e\s+n\s+a)\b/gi, 'FENa'],
  [/\b(?:glue\s+co\s+neogenesis|gluco\s+neogenesis)\b/gi, 'gluconeogenesis'],
  [/\b(?:rabdo\s+myolysis|rhabdo\s+myolysis)\b/gi, 'rhabdomyolysis'],
  [/\b(?:zeal\s+nielsen|zeal\s+nelson|ziehl\s+nelson)\b/gi, 'Ziehl-Neelsen'],
  [/\b(?:mac\s+conkey|mc\s+conkey|mac\s+conky)\b/gi, 'MacConkey'],
  [/\b(?:reed\s+stern\s+berg|read\s+sternberg)\b/gi, 'Reed-Sternberg'],
  [/\b(?:our\s+rods|hour\s+rods|ower\s+rods)\b/gi, 'Auer rods'],
  [/\b(?:heinz\s+bodies|hines\s+bodies)\b/gi, 'Heinz bodies'],
  [/\b(?:carba\s+mazepine|carba\s+maze\s+pine)\b/gi, 'carbamazepine'],
  [/\b(?:amio\s+darone|am\s+yo\s+darone)\b/gi, 'amiodarone'],
  [/\b(?:digo\s+xin|die\s+goxin)\b/gi, 'digoxin'],
  [/\b(?:methyl\s+dopa|metal\s+dopa)\b/gi, 'methyldopa'],
  [/\b(?:hydra\s+lazine|high\s+dra\s+lazine)\b/gi, 'hydralazine'],
  [/\b(?:atorva\s+statin|simva\s+statin|prava\s+statin)\b/gi, (m) => m.replace(/\s+/g, '')],
  [/\b(?:suxa\s+methonium|succinyl\s+choline)\b/gi, 'suxamethonium'],
  [/\b(?:neo\s+stigmine)\b/gi, 'neostigmine'],
  [/\b(?:onion\s+gap)\b/gi, 'anion gap'],
  [/\b(?:beta\s+hydroxy\s+butyrate)\b/gi, 'beta-hydroxybutyrate'],
  [/\b(?:hemo\s+lysis|haemo\s+lysis)\b/gi, 'haemolysis'],
  [/\b(?:hemo\s+lytic|haemo\s+lytic)\b/gi, 'haemolytic'],
  [/\b(?:hyper\s+kalemia|high\s+per\s+kalemia)\b/gi, 'hyperkalaemia'],
  [/\b(?:hypo\s+kalemia|high\s+po\s+kalemia)\b/gi, 'hypokalaemia'],
];

const SPOKEN_FILLER_RX =
  /\b(?:um+|uh+|er+|erm+|hmm+|ah+|okay|ok|basically|sir|ma|prof|professor|well|so|like|you\s+know|i\s+mean)\b/gi;

export function applyMedicalPhoneticNormalizer(text) {
  if (!text) return '';
  let out = String(text);
  for (const [rx, rep] of MEDICAL_PHONETIC_RULES) {
    out = out.replace(rx, rep);
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function stripSpokenFillers(text) {
  if (!text) return '';
  return String(text)
    .replace(SPOKEN_FILLER_RX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Curated MB II Medical Canonicalizer (§6.2 Step 1)
const CANONICAL_SYNONYMS = [
  [/\b(?:hbss|sickle\s+cell\s+anemi[ac]?|sickle\s+cell\s+disease)\b/gi, ' sickle_cell_disease '],
  [/\b(?:angiotensin\s+converting\s+enzyme\s+inhibitors?|ace\s+inhibitors?|aceis?)\b/gi, ' ace_inhibitor '],
  [/\b(?:n[- ]?acetylcysteine|nac)\b/gi, ' n_acetylcysteine '],
  [/\b(?:beta[- ]?hydroxybutyrate|3[- ]?hydroxybutyrate|bhb)\b/gi, ' beta_hydroxybutyrate '],
  [/\b(?:ziehl[- ]?neelsen|zn\s+stain|acid[- ]?fast)\b/gi, ' acid_fast_zn '],
  [/\b(?:lowenstein[- ]?jensen|lj\s+medium|lj\s+slope)\b/gi, ' lj_medium '],
  [/\b(?:artemisinin[- ]?(?:based\s+)?combination\s+therap(?:y|ies)|act\s+therapy)\b/gi, ' act_therapy '],
  [/\b(?:prothrombin\s+time)\b/gi, ' prothrombin_time '],
  [/\b(?:activated\s+partial\s+thromboplastin\s+time|aptt)\b/gi, ' aptt '],
  [/\b(?:unconjugated\s+bilirubin|indirect\s+bilirubin)\b/gi, ' indirect_bilirubin '],
  [/\b(?:conjugated\s+bilirubin|direct\s+bilirubin)\b/gi, ' direct_bilirubin '],
  [/\b(?:anion\s+gap)\b/gi, ' anion_gap '],
  [/\b(?:fractional\s+excretion\s+of\s+sodium|fena)\b/gi, ' fena '],
  [/\b(?:glucose[- ]?6[- ]?phosphate\s+dehydrogenase|g6pd)\b/gi, ' g6pd '],
  [/\b(?:reed[- ]?sternberg|owl[- ]?eye)\b/gi, ' reed_sternberg '],
  [/\b(?:philadelphia\s+chromosome|bcr[- ]?abl|t\(9[;,]22\))\b/gi, ' bcr_abl_t9_22 '],
  [/\b(?:non[- ]?parametric)\b/gi, ' non_parametric '],
  [/\b(?:mean\s*(?:\+\/-|plus\s+or\s+minus|\u00b1)\s*2\s*sd|mean\s*\+\/-\s*2\s*sd)\b/gi, ' mean_2sd '],
  [/\b(?:beta[- ]?blockers?)\b/gi, ' beta_blocker '],
  [/\b(?:alpha[- ]?block(?:ade|ers?))\b/gi, ' alpha_blockade '],
  [/\b(?:calcium\s+gluconate)\b/gi, ' calcium_gluconate '],
  [/\b(?:subacute\s+combined\s+degeneration)\b/gi, ' subacute_combined_degeneration '],
  [/\b(?:all[- ]?trans\s+retinoic\s+acid|atra)\b/gi, ' atra '],
  [/\b(?:reference\s+intervals?|ris?)\b/gi, ' reference_interval '],
  [/\b(?:clinical\s+decision\s+limits?|cdls?)\b/gi, ' clinical_decision_limit '],
  [/\b(?:broncho(?:spasm|constriction))\b/gi, ' bronchospasm '],
];

const INSPECTION_DESCRIPTORS = [
  /\b(?:elevated|raised|high|low|reduced|decreased|normal|abnormal|skewed|discordant|prolonged|shortened)\b/i,
  /\b(?:enlarged|nodular|necrotic|haemorrhagic|hemorrhagic|ulcerated|pale|red|firm|soft|irregular)\b/i,
  /\b(?:acidosis|alkalosis|cholestatic|hepatocellular|microcytic|macrocytic|normocytic|hypochromic)\b/i,
  /\b(?:positive|negative|peaked|markedly|mildly|severely|gross|microscop|gram|stain|smear|culture)\b/i,
  /\b(?:exceeds|above|below|greater\s+than|less\s+than|doubled|rising|falling|worsening|improving)\b/i,
];

const slideIndexCache = new Map();
const MAX_CACHE_ENTRIES = 256;

export function normalizeMedicalText(text) {
  if (!text) return '';
  return applyMedicalPhoneticNormalizer(String(text))
    .toLowerCase()
    .replace(/α/g, 'alpha')
    .replace(/β/g, 'beta')
    .replace(/γ/g, 'gamma')
    .replace(/δ/g, 'delta')
    .replace(/μ/g, 'micro')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/±/g, '+/-')
    .replace(/phaeochrom/g, 'pheochrom')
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
    .replace(/aetiolog/g, 'etiolog')
    .replace(/['’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function applyMedicalCanonicalizer(normText) {
  if (!normText) return '';
  let out = normText;
  for (const [pattern, replacement] of CANONICAL_SYNONYMS) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s+/g, ' ').trim();
}

function canonicalizeWord(word) {
  if (!word) return '';
  if (word.includes('_')) return word;
  // Single canonical root — NEVER emit both plural and singular
  if (word.length > 5 && word.endsWith('ies')) {
    return `${word.slice(0, -3)}y`;
  }
  if (
    word.length > 5 &&
    word.endsWith('s') &&
    !word.endsWith('is') &&
    !word.endsWith('us') &&
    !word.endsWith('ss') &&
    !word.endsWith('as') &&
    !word.endsWith('os')
  ) {
    return word.slice(0, -1);
  }
  return word;
}

function isNumericOrCodeAnchor(token) {
  if (!token) return false;
  if (/^t\(\d+[;,]\d+\)$/.test(token)) return true;
  if (/^bcr_abl_t9_22$|^mean_2sd$|^g6pd$|^hba1c$|^hba2$|^hbss$|^fena$|^aptt$/.test(token)) return true;
  if (/^(?:>=|<=|>|<)?\d+(?:\.\d+)?(?:%|th|st|nd|rd)?$/.test(token)) {
    // Reject tiny bare single integers 0..9 without unit/comparator/percent/ordinal/decimal
    if (/^\d$/.test(token)) return false;
    return true;
  }
  if (/^\d+:\d+$/.test(token)) return true;
  if (/^(?:cd|il|ig|hb|t|v|m|g|s|b|hla|cyp|mhc)[a-z]?\d+[a-z0-9]*$/i.test(token)) return true;
  if (/^[a-z]{2,}\d+[a-z0-9]*$/i.test(token)) return true;
  return false;
}

function extractSpecialAnchors(canonText) {
  const anchors = new Set();
  const patterns = [
    /t\(\d+[;,]\d+\)/g,
    /(?:>=|<=)\s*\d+(?:\.\d+)?%?/g,
    /\d+(?:\.\d+)?\s*%/g,
    /\d+(?:\.\d+)?(?:th|st|nd|rd)\b/g,
    /\b\d+\.\d+\b/g,
    /\b\d+:\d+\b/g,
    /\b1\s*-\s*0\.95\^?[a-z0-9]*/g,
    /\b[a-z]+\d+[a-z0-9]*\b/g,
    /\b\d{2,4}\b/g,
  ];

  for (const rx of patterns) {
    const matches = canonText.match(rx) || [];
    for (const raw of matches) {
      const compact = raw.replace(/\s+/g, '');
      if (compact.length >= 2) {
        anchors.add(compact);
        // Also normalize comparator variants e.g. >=6.5% -> 6.5%
        const bare = compact.replace(/^(?:>=|<=)/, '');
        if (bare !== compact && bare.length >= 2) {
          anchors.add(bare);
        }
      }
    }
  }
  return anchors;
}

/**
 * Extracts structured deduplicated concepts (baseConcepts + adjacent medical bigrams)
 * from a text snippet. Single canonical root per word — zero stem double-counting.
 */
export function extractStructuredConcepts(text) {
  const norm = normalizeMedicalText(text);
  const canon = applyMedicalCanonicalizer(norm);

  const baseConcepts = new Map(); // id -> { id, isNumericOrCode }
  const bigrams = new Map(); // id -> { id, a, b, isBigram: true }

  // 1. Special numeric, formula, translocation, and alphanumeric code anchors
  // Track bare digit bases already covered by a percentage/ordinal/comparator anchor so "95%" never double-emits "95"
  const specials = extractSpecialAnchors(canon);
  const coveredNumericBases = new Set();
  for (const sp of specials) {
    if (/(?:%|th|st|nd|rd)$/.test(sp)) {
      coveredNumericBases.add(sp.replace(/(?:%|th|st|nd|rd)$/, ''));
    }
  }
  for (const sp of specials) {
    if (coveredNumericBases.has(sp)) continue;
    if (isNumericOrCodeAnchor(sp)) {
      baseConcepts.set(sp, { id: sp, isNumericOrCode: true });
    }
  }

  // 2. Clause-bounded word concepts & adjacent medical bigrams
  const clauses = canon.split(/[.!?;,()[\]]+/);
  for (const clause of clauses) {
    const rawWords = clause
      .split(/[^a-z0-9_%]+/)
      .map((w) => w.trim())
      .filter(Boolean);

    const clauseConcepts = [];
    for (const rawW of rawWords) {
      // Skip pure standalone digits 0..9 without %/decimal or digits already represented by %/ordinal
      if (/^\d$/.test(rawW) || coveredNumericBases.has(rawW)) continue;
      if (STOPWORDS.has(rawW)) continue;

      const root = canonicalizeWord(rawW);
      if (!root || STOPWORDS.has(root)) continue;
      if (root.length < 3 && !SHORT_MEDICAL_ALLOW.has(root) && !isNumericOrCodeAnchor(root)) {
        continue;
      }

      const numericFlag = isNumericOrCodeAnchor(root);
      if (!baseConcepts.has(root)) {
        baseConcepts.set(root, { id: root, isNumericOrCode: numericFlag });
      }
      clauseConcepts.push(root);
    }

    // Adjacent non-stopword medical bigrams within the same clause
    for (let i = 0; i < clauseConcepts.length - 1; i += 1) {
      const a = clauseConcepts[i];
      const b = clauseConcepts[i + 1];
      if (!a || !b || a === b) continue;
      // Avoid bigrams composed of already-canonicalized multi-word tokens with themselves
      const bgId = `${a}__${b}`;
      if (!bigrams.has(bgId)) {
        bigrams.set(bgId, { id: bgId, a, b, isBigram: true });
      }
    }
  }

  return { norm, canon, baseConcepts, bigrams };
}

/**
 * Backward-compatible Set<string> token extractor (now strictly single-canonical-root,
 * zero stem double-counting).
 */
export function extractMedicalTokens(text) {
  const { baseConcepts } = extractStructuredConcepts(text);
  return new Set(baseConcepts.keys());
}

function isPolarityProtected(tok) {
  return POLARITY_PROTECTED_PREFIXES.some((pref) => tok.startsWith(pref));
}

const SAFE_SUFFIX_GROUPS = [
  ['toxicity', 'toxic'],
  ['lysis', 'lytic'],
  ['ation', 'ate'],
  ['ation', 'ated'],
  ['emic', 'emia'],
  ['uric', 'uria'],
  ['pathy', 'pathic'],
  ['genic', 'genesis'],
  ['penia', 'penic'],
  ['cytosis', 'cytic'],
  ['plasia', 'plastic'],
];

const FUZZY_CONFLICT_PREFIX_PAIRS = [
  ['hyper', 'hypo'],
  ['micro', 'macro'],
  ['intra', 'extra'],
  ['endo', 'exo'],
  ['pre', 'post'],
  ['auto', 'allo'],
];

export function boundedLevenshtein(a, b, maxDist) {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;

  let prev = new Int32Array(lb + 1);
  let curr = new Int32Array(lb + 1);
  for (let j = 0; j <= lb; j += 1) prev[j] = j;

  for (let i = 1; i <= la; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

function areSafeFuzzyMedicalMatch(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.includes('_') || b.includes('_')) return false;
  // NEVER fuzzy-match short 2-4 letter acronyms or numeric/code tokens!
  if (a.length < 5 || b.length < 5) return false;
  if (/\d/.test(a) || /\d/.test(b)) return false;
  if (isPolarityProtected(a) || isPolarityProtected(b)) return false;

  for (const [p1, p2] of FUZZY_CONFLICT_PREFIX_PAIRS) {
    if ((a.startsWith(p1) && b.startsWith(p2)) || (a.startsWith(p2) && b.startsWith(p1))) {
      return false;
    }
  }

  // First letter must match for 5-7 letter words to prevent unrelated word collisions
  const minLen = Math.min(a.length, b.length);
  const maxDist = minLen >= 8 ? 2 : 1;
  if (minLen < 8 && a[0] !== b[0]) return false;

  return boundedLevenshtein(a, b, maxDist) <= maxDist;
}

function areSafeMorphologicalEquivalents(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.includes('_') || b.includes('_')) return false;
  if (a.length < 5 || b.length < 5) return false;
  if (isPolarityProtected(a) || isPolarityProtected(b)) return false;

  // Check explicit safe morphological suffix pairs sharing >= 5-char root
  for (const [s1, s2] of SAFE_SUFFIX_GROUPS) {
    if (a.endsWith(s1) && b.endsWith(s2)) {
      const r1 = a.slice(0, -s1.length);
      const r2 = b.slice(0, -s2.length);
      if (r1.length >= 5 && r1 === r2) return true;
    }
    if (a.endsWith(s2) && b.endsWith(s1)) {
      const r1 = a.slice(0, -s2.length);
      const r2 = b.slice(0, -s1.length);
      if (r1.length >= 5 && r1 === r2) return true;
    }
  }

  // Fallback safe long-root match (>= 8 chars shared prefix and close length)
  const minLen = Math.min(a.length, b.length);
  const maxLen = Math.max(a.length, b.length);
  if (minLen >= 8 && maxLen - minLen <= 4 && a.slice(0, 8) === b.slice(0, 8)) {
    return true;
  }

  return areSafeFuzzyMedicalMatch(a, b);
}

function conceptMatchesAnswerSet(conceptId, answerBaseSet) {
  if (answerBaseSet.has(conceptId)) return true;
  if (conceptId.length < 5 || isPolarityProtected(conceptId) || /\d/.test(conceptId)) return false;
  for (const ansTok of answerBaseSet) {
    if (areSafeMorphologicalEquivalents(conceptId, ansTok)) {
      return true;
    }
  }
  return false;
}

function bigramMatchesAnswer(bg, answerBigrams, answerBaseSet) {
  if (answerBigrams.has(bg.id)) return true;
  // Also allow safe morphological match on exact adjacent pairs in answer
  for (const ansBg of answerBigrams.values()) {
    if (
      areSafeMorphologicalEquivalents(bg.a, ansBg.a) &&
      areSafeMorphologicalEquivalents(bg.b, ansBg.b)
    ) {
      return true;
    }
  }
  // Never match a bigram from disconnected words unless it's a single canonical concept
  void answerBaseSet;
  return false;
}

/**
 * Builds and memoizes the Slide-Local IDF Concept Index (§6.2 Step 4).
 */
export function buildSlideConceptIndex(slide) {
  const coreFacts = Array.isArray(slide?.coreFacts) ? slide.coreFacts : [];
  const cacheKey = `${slide?.id || 'anon'}::${slide?.title || ''}::${coreFacts.length}::${coreFacts[0]?.slice(0, 24) || ''}`;
  if (slideIndexCache.has(cacheKey)) {
    return slideIndexCache.get(cacheKey);
  }

  const N = coreFacts.length;
  const titleStruct = extractStructuredConcepts(slide?.title || '');
  const titleBaseSet = new Set(titleStruct.baseConcepts.keys());
  const titleBigramSet = new Set(titleStruct.bigrams.keys());

  const parsedFacts = coreFacts.map((rawText, index) => ({
    index,
    rawText,
    ...extractStructuredConcepts(rawText),
  }));

  // Compute document frequency across coreFacts
  const baseDf = new Map();
  const bigramDf = new Map();
  for (const pf of parsedFacts) {
    for (const id of pf.baseConcepts.keys()) {
      baseDf.set(id, (baseDf.get(id) || 0) + 1);
    }
    for (const id of pf.bigrams.keys()) {
      bigramDf.set(id, (bigramDf.get(id) || 0) + 1);
    }
  }

  const indexedFacts = parsedFacts.map((pf) => {
    const weightedBases = [];
    const baseWeightMap = new Map();

    for (const c of pf.baseConcepts.values()) {
      const df = baseDf.get(c.id) || 1;
      const isTopicCarrier =
        titleBaseSet.has(c.id) || (N >= 3 && df / N >= 0.5 && !c.isNumericOrCode);

      let weight = 1.0 + Math.log((N + 1) / (df + 1));
      if (isTopicCarrier) {
        weight = 0.25;
      } else if (c.isNumericOrCode) {
        weight *= 2.2;
      }

      const entry = {
        id: c.id,
        isNumericOrCode: c.isNumericOrCode,
        isBigram: false,
        isTopicCarrier,
        weight: Math.round(weight * 1000) / 1000,
      };
      weightedBases.push(entry);
      baseWeightMap.set(c.id, entry);
    }

    const weightedBigrams = [];
    for (const bg of pf.bigrams.values()) {
      const df = bigramDf.get(bg.id) || 1;
      const aInfo = baseWeightMap.get(bg.a);
      const bInfo = baseWeightMap.get(bg.b);
      const bothCarriers = Boolean(aInfo?.isTopicCarrier && bInfo?.isTopicCarrier);
      const isTopicCarrier =
        titleBigramSet.has(bg.id) || bothCarriers || (N >= 3 && df / N >= 0.5);

      let weight = 1.0 + Math.log((N + 1) / (df + 1));
      if (isTopicCarrier) {
        weight = 0.25;
      } else {
        weight *= 2.0;
      }

      weightedBigrams.push({
        id: bg.id,
        a: bg.a,
        b: bg.b,
        isNumericOrCode: Boolean(aInfo?.isNumericOrCode || bInfo?.isNumericOrCode),
        isBigram: true,
        isTopicCarrier,
        weight: Math.round(weight * 1000) / 1000,
      });
    }

    // Denominator uses top 10 base concept weights (so valid paraphrases without identical word order
    // can still cross 0.42, while topic-carrier buzzwords alone can never cross 0.42).
    const sortedBaseWeights = weightedBases
      .map((c) => c.weight)
      .sort((a, b) => b - a)
      .slice(0, 10);
    const rawTotalWeight = sortedBaseWeights.reduce((sum, w) => sum + w, 0);
    const totalBaseWeight = Math.max(3.2, rawTotalWeight);

    return {
      index: pf.index,
      rawText: pf.rawText,
      normText: pf.norm,
      weightedBases,
      baseWeightMap,
      weightedBigrams,
      totalBaseWeight,
    };
  });

  const indexObj = {
    slideId: slide?.id || 'anon',
    N,
    titleBaseSet,
    facts: indexedFacts,
  };

  if (slideIndexCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = slideIndexCache.keys().next().value;
    slideIndexCache.delete(oldestKey);
  }
  slideIndexCache.set(cacheKey, indexObj);
  return indexObj;
}

function containsWholeTerm(normText, term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(normText);
}

function isTermAffirmedInText(normText, term) {
  if (!containsWholeTerm(normText, term)) return false;
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = new RegExp(`\\b${escaped}\\b`, 'gi');
  let match;
  let foundAffirmative = false;
  while ((match = rx.exec(normText)) !== null) {
    const before = normText.slice(Math.max(0, match.index - 36), match.index);
    // Stop at clause boundary
    const clauseBefore = before.split(/[.!?;,]/).pop() || '';
    const negated = /\b(?:not|no|never|without|unlike|rather\s+than|instead\s+of|rules?\s+out|excludes?|absent|avoid)\s*$/i.test(
      clauseBefore.trim()
    ) || /\b(?:not|no|never|without|unlike|rather\s+than|instead\s+of)\s+(?:a|an|the|purely|true)?\s*$/i.test(
      clauseBefore.trim()
    );
    if (!negated) {
      foundAffirmative = true;
      break;
    }
  }
  return foundAffirmative;
}

/**
 * Per-fact polarity contradiction check — NEVER bypassed by strongFactsCount! (§1, §6.2 Step 5)
 */
export function detectFactLevelPolarityContradiction(studentAnswerNorm, factNorm, sharedAnyConceptCount) {
  if (!studentAnswerNorm || !factNorm) return false;
  if (sharedAnyConceptCount < 1) return false;

  for (const [pos, neg] of POLARITY_OPPOSITES) {
    const factHasPos = containsWholeTerm(factNorm, pos) && !containsWholeTerm(factNorm, neg);
    const factHasNeg = containsWholeTerm(factNorm, neg) && !containsWholeTerm(factNorm, pos);
    if (!factHasPos && !factHasNeg) continue;

    const ansHasPos = isTermAffirmedInText(studentAnswerNorm, pos) && !isTermAffirmedInText(studentAnswerNorm, neg);
    const ansHasNeg = isTermAffirmedInText(studentAnswerNorm, neg) && !isTermAffirmedInText(studentAnswerNorm, pos);

    if ((factHasPos && ansHasNeg) || (factHasNeg && ansHasPos)) {
      return true;
    }
  }

  return false;
}

function evaluateIndexedFact(indexedFact, ansStruct, hasMechanism) {
  const ansBaseSet = new Set(ansStruct.baseConcepts.keys());
  const matchedNonOverlapping = [];
  const consumedByBigram = new Set();

  // 1. Match discriminative bigrams first (non-overlapping)
  for (const bg of indexedFact.weightedBigrams) {
    if (bg.weight < 0.9) continue;
    if (bigramMatchesAnswer(bg, ansStruct.bigrams, ansBaseSet)) {
      if (!consumedByBigram.has(bg.a) && !consumedByBigram.has(bg.b)) {
        matchedNonOverlapping.push(bg);
        consumedByBigram.add(bg.a);
        consumedByBigram.add(bg.b);
      }
    }
  }

  // 2. Match remaining base concepts (including carriers for totalUniqueMatched / polarity context)
  let sharedAnyCount = matchedNonOverlapping.length;
  for (const base of indexedFact.weightedBases) {
    if (consumedByBigram.has(base.id)) continue;
    if (conceptMatchesAnswerSet(base.id, ansBaseSet)) {
      sharedAnyCount += 1;
      matchedNonOverlapping.push(base);
    }
  }

  const matchedDiscriminative = matchedNonOverlapping.filter((c) => c.weight >= 0.9);
  const uniqueDiscriminativeMatched = matchedDiscriminative.length;
  const totalUniqueMatched = matchedNonOverlapping.length;
  const matchedNumericOrCode = matchedNonOverlapping.filter(
    (c) => c.isNumericOrCode && c.weight >= 0.9
  ).length;

  const matchedWeight = matchedNonOverlapping.reduce((sum, c) => sum + c.weight, 0);
  const weightedScore = Math.min(1, Math.round((matchedWeight / indexedFact.totalBaseWeight) * 1000) / 1000);

  const factHasPolarityError =
    uniqueDiscriminativeMatched >= 1
      ? detectFactLevelPolarityContradiction(ansStruct.norm, indexedFact.normText, sharedAnyCount)
      : false;

  // Calibrated Dual-Gate Mastery Rule (fair to natural spoken answers while blocking pure buzzwords & polarity errors)
  let status = 'untouched';
  if (
    !factHasPolarityError &&
    uniqueDiscriminativeMatched >= 2 &&
    ((weightedScore >= 0.30 && (hasMechanism || matchedNumericOrCode >= 1 || uniqueDiscriminativeMatched >= 3)) ||
      weightedScore >= 0.36)
  ) {
    status = 'defended';
  } else if (
    !factHasPolarityError &&
    ((weightedScore >= 0.16 && uniqueDiscriminativeMatched >= 1) ||
      (weightedScore >= 0.28 && totalUniqueMatched >= 2))
  ) {
    status = 'mentioned';
  }

  return {
    index: indexedFact.index,
    status,
    weightedScore,
    uniqueDiscriminativeMatched,
    totalUniqueMatched,
    matchedNumericOrCode,
    factHasPolarityError,
    matchedConceptIds: matchedNonOverlapping.map((c) => c.id),
    matchedDiscriminativeIds: matchedDiscriminative.map((c) => c.id),
  };
}

function scoreTargetSnippet(ansStruct, targetText, titleBaseSet) {
  const targetStruct = extractStructuredConcepts(targetText);
  if (targetStruct.baseConcepts.size === 0 || ansStruct.baseConcepts.size === 0) {
    return { weightedScore: 0, uniqueDiscriminative: 0, matchedIds: [], hasPolarityError: false };
  }

  const ansBaseSet = new Set(ansStruct.baseConcepts.keys());
  const matchedIds = [];
  let matchedWeight = 0;
  let totalWeight = 0;
  let uniqueDiscriminative = 0;
  let sharedAny = 0;

  for (const c of targetStruct.baseConcepts.values()) {
    const isCarrier = titleBaseSet.has(c.id) && !c.isNumericOrCode;
    const w = isCarrier ? 0.25 : c.isNumericOrCode ? 2.4 : 1.4;
    totalWeight += w;
    if (conceptMatchesAnswerSet(c.id, ansBaseSet)) {
      sharedAny += 1;
      matchedWeight += w;
      matchedIds.push(c.id);
      if (w >= 0.9) uniqueDiscriminative += 1;
    }
  }

  const denom = Math.max(3.0, Math.min(totalWeight, 14.0));
  const weightedScore = Math.min(1, matchedWeight / denom);
  const hasPolarityError = detectFactLevelPolarityContradiction(ansStruct.norm, targetStruct.norm, sharedAny);

  return { weightedScore, uniqueDiscriminative, matchedIds, hasPolarityError };
}

/**
 * Nigerian Oral Discipline Detector #1: Systematic Exhibit Inspection (§6.2 Step 8).
 */
export function detectStructuredInspection(studentAnswer, slide) {
  const text = String(studentAnswer || '').trim();
  if (!text) return false;

  const norm = normalizeMedicalText(text);
  const items = slide?.exhibit?.items || [];
  if (items.length === 0) {
    return text.split(/\s+/).filter(Boolean).length >= 16 && MECHANISM_CUES.some((rx) => rx.test(text));
  }

  const ansStruct = extractStructuredConcepts(text);
  const ansBaseSet = new Set(ansStruct.baseConcepts.keys());

  let referencesExhibit = false;
  for (const item of items) {
    const labelStruct = extractStructuredConcepts(item.label || '');
    const valueStruct = extractStructuredConcepts(item.value || '');
    for (const id of labelStruct.baseConcepts.keys()) {
      if (id.length >= 2 && conceptMatchesAnswerSet(id, ansBaseSet)) {
        referencesExhibit = true;
        break;
      }
    }
    if (referencesExhibit) break;
    for (const id of valueStruct.baseConcepts.keys()) {
      if (id.length >= 2 && (norm.includes(id) || conceptMatchesAnswerSet(id, ansBaseSet))) {
        referencesExhibit = true;
        break;
      }
    }
    if (referencesExhibit) break;
  }

  if (!referencesExhibit) return false;

  const hasDescriptor = INSPECTION_DESCRIPTORS.some((rx) => rx.test(text));
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const hasMechanism = MECHANISM_CUES.some((rx) => rx.test(text));

  return hasDescriptor || (wordCount >= 14 && hasMechanism);
}

/**
 * Nigerian Oral Discipline Detector #2: Classification-Before-Detail Discipline (§6.2 Step 8).
 */
export function detectClassificationStructure(studentAnswer) {
  const text = String(studentAnswer || '').trim();
  if (!text) return false;
  return CLASSIFICATION_CUES.some((rx) => rx.test(text));
}

/**
 * Primary v2 Concept Matcher — returns full backward-compatible shape PLUS v2 fields.
 */
export function matchAnswerAgainstSlide(studentAnswer, slide) {
  const rawStr = typeof studentAnswer === 'string' ? studentAnswer : String(studentAnswer || '');
  const safeText = rawStr
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/?[a-z][a-z0-9:-]*(?:\s[^>]*)?>/gi, ' ')
    .slice(0, 2000)
    .trim();
  const normalizedSpoken = applyMedicalPhoneticNormalizer(stripSpokenFillers(safeText)) || safeText;
  const text = normalizedSpoken;
  const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;
  const hasMechanism = MECHANISM_CUES.some((rx) => rx.test(safeText)) || MECHANISM_CUES.some((rx) => rx.test(text));
  const hasStructuredInspection = detectStructuredInspection(text, slide);
  const hasClassificationStructure = detectClassificationStructure(safeText);

  if (!text) {
    return {
      strongFacts: [],
      partialFacts: [],
      defendedFacts: [],
      mentionedFacts: [],
      polarityErrorFacts: [],
      factEvaluations: [],
      matchedTraps: [],
      matchedFormulas: [],
      matchedTerms: [],
      hasMechanism: false,
      hasPolarityContradiction: false,
      hasStructuredInspection: false,
      hasClassificationStructure: false,
      echoedTerm: null,
      wordCount: 0,
    };
  }

  const slideIndex = buildSlideConceptIndex(slide);
  const ansStruct = extractStructuredConcepts(text);

  const defendedFacts = [];
  const mentionedFacts = [];
  const polarityErrorFacts = [];
  const factEvaluations = [];
  const matchedTermsSet = new Set();

  for (const indexedFact of slideIndex.facts) {
    const ev = evaluateIndexedFact(indexedFact, ansStruct, hasMechanism);
    factEvaluations.push(ev);
    for (const id of ev.matchedDiscriminativeIds) matchedTermsSet.add(id);

    if (ev.factHasPolarityError) {
      polarityErrorFacts.push(ev.index);
    } else if (ev.status === 'defended') {
      defendedFacts.push(ev.index);
    } else if (ev.status === 'mentioned') {
      mentionedFacts.push(ev.index);
    }
  }

  // Evaluate distinction traps (strictly checking polarity as well)
  const matchedTraps = [];
  let trapPolarityError = false;
  (slide?.distinctionTraps || []).forEach((trap, idx) => {
    const res = scoreTargetSnippet(ansStruct, trap, slideIndex.titleBaseSet);
    if (res.hasPolarityError) {
      trapPolarityError = true;
      return;
    }
    if (res.uniqueDiscriminative >= 2 && res.weightedScore >= 0.36) {
      matchedTraps.push(idx);
      for (const id of res.matchedIds) matchedTermsSet.add(id);
    }
  });

  // Evaluate key formulas / cutoffs
  const matchedFormulas = [];
  (slide?.keyFormulasOrCutoffs || []).forEach((formula) => {
    const res = scoreTargetSnippet(ansStruct, formula, slideIndex.titleBaseSet);
    if (!res.hasPolarityError && res.uniqueDiscriminative >= 2 && res.weightedScore >= 0.36) {
      matchedFormulas.push(formula);
      for (const id of res.matchedIds) matchedTermsSet.add(id);
    }
  });

  // Polarity contradiction is NEVER bypassed by strongFacts.length > 0!
  const hasPolarityContradiction = polarityErrorFacts.length > 0 || trapPolarityError;

  // Pick a clean medical term from the student's actual phrasing for Socratic echoing
  const rawWords = text
    .replace(/[^\w\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => /^[a-z][a-z0-9-]{3,}$/i.test(w) && !STOPWORDS.has(w.toLowerCase()));
  const echoedTerm =
    rawWords.find((w) => matchedTermsSet.has(canonicalizeWord(normalizeMedicalText(w)))) ||
    rawWords.sort((a, b) => b.length - a.length)[0] ||
    null;

  return {
    // Backward-compatible aliases
    strongFacts: defendedFacts,
    partialFacts: mentionedFacts,
    // v2 structured outputs
    defendedFacts,
    mentionedFacts,
    polarityErrorFacts,
    factEvaluations,
    matchedTraps,
    matchedFormulas,
    matchedTerms: Array.from(matchedTermsSet),
    hasMechanism,
    hasPolarityContradiction,
    hasStructuredInspection,
    hasClassificationStructure,
    echoedTerm,
    wordCount,
  };
}

/**
 * Per-turn complementary fact evidence accumulation (§6.2 Step 7).
 * Prevents debrief blob leakage by accumulating only non-contradictory discriminative concept IDs.
 */
export function accumulateFactEvidence(
  existingEvidenceMap,
  matchResult,
  assessment,
  slide,
  { existingCoveredIndices = [], geminiMatchedIndices = [] } = {}
) {
  const nextMap = {};
  if (existingEvidenceMap && typeof existingEvidenceMap === 'object') {
    for (const [k, arr] of Object.entries(existingEvidenceMap)) {
      if (Array.isArray(arr)) {
        nextMap[k] = Array.from(new Set(arr.map(String)));
      }
    }
  }

  const slideIndex = buildSlideConceptIndex(slide);
  const blockedAssessments = new Set(['wrong_direction', 'dont_know', 'begs_for_answer']);

  if (!blockedAssessments.has(assessment) && Array.isArray(matchResult?.factEvaluations)) {
    for (const ev of matchResult.factEvaluations) {
      if (ev.factHasPolarityError) continue;
      if (!ev.matchedDiscriminativeIds || ev.matchedDiscriminativeIds.length === 0) continue;
      const key = String(ev.index);
      const merged = new Set(nextMap[key] || []);
      for (const cid of ev.matchedDiscriminativeIds) {
        merged.add(cid);
      }
      nextMap[key] = Array.from(merged);
    }
  }

  const defendedSet = new Set(
    (existingCoveredIndices || [])
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 0 && n < slideIndex.N)
  );
  const partialSet = new Set();

  // Direct single-turn defended facts (non-contradictory)
  if (!blockedAssessments.has(assessment)) {
    for (const idx of matchResult?.defendedFacts || []) {
      defendedSet.add(idx);
    }
    for (const idx of geminiMatchedIndices || []) {
      const n = Number(idx);
      if (Number.isInteger(n) && n >= 0 && n < slideIndex.N) {
        const turnEval = matchResult?.factEvaluations?.[n];
        if (!turnEval?.factHasPolarityError) {
          defendedSet.add(n);
        }
      }
    }
  }

  // Re-evaluate cross-turn complementary promotion from factEvidenceMap
  for (const indexedFact of slideIndex.facts) {
    const key = String(indexedFact.index);
    const earnedIds = nextMap[key] || [];
    if (earnedIds.length === 0) continue;

    let accWeight = 0;
    let uniqueDisc = 0;
    const seen = new Set();

    for (const id of earnedIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const base = indexedFact.baseWeightMap.get(id);
      if (base && base.weight >= 0.9) {
        accWeight += base.weight;
        uniqueDisc += 1;
        continue;
      }
      const bg = indexedFact.weightedBigrams.find((b) => b.id === id);
      if (bg && bg.weight >= 0.9) {
        accWeight += bg.weight;
        uniqueDisc += 1;
      }
    }

    const accScore = Math.min(1, accWeight / indexedFact.totalBaseWeight);
    if (uniqueDisc >= 2 && accScore >= 0.42) {
      defendedSet.add(indexedFact.index);
    } else if (uniqueDisc >= 1 && accScore >= 0.22) {
      partialSet.add(indexedFact.index);
    }
  }

  // Also preserve current-turn mentioned facts
  if (!blockedAssessments.has(assessment)) {
    for (const idx of matchResult?.mentionedFacts || []) {
      if (!defendedSet.has(idx)) partialSet.add(idx);
    }
  }

  for (const idx of defendedSet) {
    partialSet.delete(idx);
  }

  const defendedIndices = Array.from(defendedSet).sort((a, b) => a - b);
  const partialIndices = Array.from(partialSet).sort((a, b) => a - b);

  return {
    factEvidenceMap: nextMap,
    defendedIndices,
    partialIndices,
  };
}
