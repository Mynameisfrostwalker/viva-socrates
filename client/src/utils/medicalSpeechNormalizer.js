// Client-side Medical Phonetic Normalizer & Alternative Scorer
// Fixes 75+ common Web Speech API medical mishearings (especially in Nigerian English en-NG).

export const MEDICAL_SPEECH_REPLACEMENTS = [
  [/\b(?:billy\s+robin|billy\s+rubin|belly\s+rubin|bili\s+rubin)\b/gi, 'bilirubin'],
  [/\b(?:hemo\s+philia|haemo\s+philia|him\s+a\s+feel\s+ya|hemo\s+filia)\b/gi, 'haemophilia'],
  [/\b(?:proper\s+no\s+lol|pro\s+pranolol|propanolol|pro\s+panel\s+all|proper\s+know\s+lol)\b/gi, 'propranolol'],
  [/\b(?:meta\s+forming|met\s+for\s+men|met\s+form\s+in|met\s+forming|meta\s+formin)\b/gi, 'metformin'],
  [/\b(?:auto\s+toxicity|otto\s+toxicity|oto\s+toxicity)\b/gi, 'ototoxicity'],
  [/\b(?:auto\s+toxic|otto\s+toxic|oto\s+toxic)\b/gi, 'ototoxic'],
  [/\b(?:nefro\s*toxicity|nephro\s+toxicity|nephew\s+toxicity)\b/gi, 'nephrotoxicity'],
  [/\b(?:nefro\s*toxic|nephro\s+toxic|nephew\s+toxic)\b/gi, 'nephrotoxic'],
  [/\b(?:hepato\s+toxicity)\b/gi, 'hepatotoxicity'],
  [/\b(?:hepato\s+toxic)\b/gi, 'hepatotoxic'],
  [/\b(?:cardio\s+toxicity)\b/gi, 'cardiotoxicity'],
  [/\b(?:bronco\s*spasm|broncho\s+spasm)\b/gi, 'bronchospasm'],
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

const MEDICAL_SIGNAL_RX =
  /\b(?:bilirubin|haemophilia|hemophilia|propranolol|metformin|ototox\w*|nephrotox\w*|hepatotox\w*|cardiotox\w*|bronchospasm|cirrhosis|aplastic|megaloblastic|diazepam|haart|nsaids?|gaba|beta-[12]|g6pd|aptt|hba1c|hbss|warfarin|heparin|furosemide|cyclophosphamide|rifampicin|isoniazid|ethambutol|pyrazinamide|phenytoin|vancomycin|gentamicin|salbutamol|ketoconazole|spironolactone|omeprazole|streptococcus|staphylococcus|schistosoma|klebsiella|pylori|difficile|cml|cll|aml|all|dka|siadh|pud|uti|lft|act|mcv|ida|scd|edta|bcr-abl|fena|gluconeogenesis|rhabdomyolysis|ziehl-neelsen|macconkey|reed-sternberg|auer|heinz|carbamazepine|amiodarone|digoxin|methyldopa|hydralazine|statin|suxamethonium|neostigmine|anion|hydroxybutyrate|haemolys\w*|hemolys\w*|hyperkal\w*|hypokal\w*|hypernatr\w*|hyponatr\w*|acidosis|alkalosis|granuloma\w*|necrosis|microcytic|macrocytic|normocytic|hypochromic|thrombocytopen\w*|pancytopen\w*|myelosuppress\w*|receptor|enzyme|inhibitor|antagonist|agonist|bactericidal|bacteriostatic|gram|culture|stain|antibody|antigen|complement|insulin|glucagon|cortisol|creatinine|urea|albumin|transaminase|phosphatase|ketone|ketones|lactate|ammonia|potassium|sodium|calcium|chloride|bicarbonate|phosphate|magnesium|iron|ferritin|transferrin|folate|cobalamin|erythropoietin|reticulocyte|platelet|neutrophil|lymphocyte|macrophage|eosinophil|basophil|monocyte|myeloblast|lymphoblast|leukaem\w*|leukem\w*|lymphoma|myeloma|carcinoma|sarcoma|adenoma|hamartoma|choristoma|metaplasia|dysplasia|hyperplasia|hypertrophy|atrophy|amyloid\w*|fibrosis|infarct\w*|thrombos\w*|embol\w*|ischaem\w*|ischem\w*|oedema|edema|jaundice|anaemia|anemia|malaria|typhoid|tuberculosis|meningitis|endocarditis|sepsis|pneumonia|hepatitis|nephrotic|nephritic|glomerulonephritis)\b/gi;

const FILLER_WORDS = new Set([
  'um', 'umm', 'uh', 'uhh', 'er', 'erm', 'hmm', 'hm', 'ah', 'oh',
  'sir', 'ma', 'prof', 'okay', 'ok', 'well', 'so', 'like', 'basically', 'actually',
]);

export function normalizeMedicalSpeech(text) {
  if (!text) return '';
  let out = String(text);
  for (const [rx, rep] of MEDICAL_SPEECH_REPLACEMENTS) {
    out = out.replace(rx, rep);
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function pickBestMedicalAlternative(speechRecognitionResult, medicalContext = '') {
  if (!speechRecognitionResult || speechRecognitionResult.length === 0) return '';
  const contextTokens = new Set(
    String(medicalContext || '')
      .toLowerCase()
      .split(/[^a-z0-9-]+/)
      .filter((w) => w.length >= 4)
  );

  let bestText = normalizeMedicalSpeech(speechRecognitionResult[0]?.transcript || '');
  let bestScore = -1;

  const limit = Math.min(speechRecognitionResult.length, 3);
  for (let i = 0; i < limit; i += 1) {
    const raw = speechRecognitionResult[i]?.transcript || '';
    const norm = normalizeMedicalSpeech(raw);
    if (!norm) continue;
    const medHits = (norm.match(MEDICAL_SIGNAL_RX) || []).length;
    const words = norm.toLowerCase().split(/[^a-z0-9-]+/).filter((w) => w.length >= 4);
    let ctxHits = 0;
    for (const w of words) {
      if (contextTokens.has(w)) ctxHits += 1;
    }
    const conf = Number.isFinite(speechRecognitionResult[i]?.confidence)
      ? speechRecognitionResult[i].confidence
      : i === 0
        ? 0.6
        : 0.4;
    // Strongly reward recognized medical terms and topic context hits across top-3 alternatives
    const score = medHits * 3.0 + ctxHits * 2.5 + conf + (i === 0 ? 0.15 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestText = norm;
    }
  }

  return bestText;
}

export function countMeaningfulSpokenWords(text) {
  const words = normalizeMedicalSpeech(text)
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter((w) => w.length >= 2 && !FILLER_WORDS.has(w));
  return words.length;
}
