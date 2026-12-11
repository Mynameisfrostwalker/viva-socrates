# UI MBBS Part II Past Viva & 2026 Paper Calibration Summary

This document summarizes the authentic **University of Ibadan (COMUI / UCH) MBBS Part II** oral-board questioning patterns distilled into Viva Socrates (`server/data/ui-past-viva-bank.json`, `socraticEngine.js`, `panelStateMachine.js`, and `debriefEngine.js`).

## 1. Authentic UI Oral-Exam Cadence
Real UI examiners do not speak in wordy philosophy-tutor paragraphs. Prompts are short, direct, and surgical (1–2 crisp sentences, ~10–35 words):
- **Define → Classify → Examples → Mechanism → Peculiar ADR / Interaction**:
  - *"Define [X]."* / *"Classify [X] and give two examples in each class."* / *"What is the mechanism of action?"*
- **Concrete Contrast & Why Probes**:
  - *"Difference between [A] and [B]?"* / *"Why is APTT prolonged and not PT?"* / *"Why shouldn't a sickle cell patient rely on HbA1c?"*
- **Specimen, Museum Pot & Bottle Spotters**:
  - Gross museum-pot description → microscopic hallmark → differential; vacutainer bottle colours (grey fluoride-oxalate, purple EDTA, green lithium heparin, red plain) & pre-analytical pitfalls.
- **Plain-Language Bedside Counselling**:
  - *"Describe this blood disorder as if you were explaining it to a market woman."*
- **Student-Agency & Rapid-Fire Baskets**:
  - Pharmacology 5-drug rapid-fire sets (e.g. Prof. Gbotosho's *Morphine / Pethidine / Metformin / Phenytoin / Vancomycin*); MMP *"Pick any virus you know — HIV, HBV, Lassa, or Mpox — and defend its pathogenesis, lab diagnosis, and treatment."*

## 2. Departmental High-Yield Anchors
| Department | Authentic UI Viva Anchors | 2026 Essay Defense Questions Encoded |
|---|---|---|
| **Pharmacology** (Nov 9, 2026) | Classifications, 2 examples/class, peculiar dose-limiting ADRs (generic GI side effects rejected), PK/PD & CYP3A4 interactions, NAFDAC Yellow Form | Q1–Q13: NMBs, Morphine, 4 Ion Channels, Anticancer cell-cycle phases, Beta-lactams, Azathioprine/TPMT, Clarithromycin+Statin CYP3A4 trap, SJS/TEN NAFDAC reporting, Insulins+beta-blockers, ARVs, Addison's hydrocortisone/fludrocortisone, Emetine/Diloxanide/Melarsoprol, 10 Anticonvulsant classes + Phenytoin zero-order PK |
| **Histopathology** (Dec 8, 2026) | Museum pots, autopsy gross + microscopic correlation, granulomas, neoplasia nomenclature exceptions (`-oma` malignancies) | Q1a Leprosy (TT vs LL), Q1b Acute inflammation cellular events, Q1c 5 Viral oncogenes, Q1d Breast carcinoma prognostic factors, Q5b Pyogenic meningitis autopsy & Waterhouse-Friderichsen |
| **Haematology** (Dec 8, 2026) | Normal UCH adult reference values, CPDA-1 blood cold chain (2–6°C), smear/coag traps, market-woman counselling | Q2a SCD crises (Parvovirus B19 reticulocytopenia), Q2b Alpha/Beta thalassaemias, Q2c Ph+ t(9;22) BCR-ABL & imatinib, Q2d Haemophilia A, Q2e 7 Transfusion complications (TRALI vs TACO) |
| **Chemical Pathology** (Dec 8, 2026) | Specimen bottle colours, lab spillage biosafety, pre-analytical confounders, DM/AG/BNP cutoffs, nitroprusside beta-OHB trap | Q3a ACS (Troponin, CK-MB) & Acute HF (BNP, NT-proBNP), Q3b 5 Clinical uses of hCG, Q3c Tumour markers (3 uses + 2 screening limitations) |
| **MMP** (Dec 8, 2026) | Gram non-stainers, MacConkey/SDA/germ tube, ulcer axes, vector/parasite morphology, *"pick a virus"* | Q4a *S. haematobium* (terminal spine, *Bulinus*, bladder SCC), Q4b Infective endocarditis, Q4c Vulvovaginal candidiasis, Q4d Lassa fever, Q5a Pyogenic meningitis CSF & Listeria/Ampicillin cover |

## 3. Calibrated Algorithmic Gates
1. **2026 Written Essay Defense Mode (`essayDefense: true`)**: Opens with the authentic UI opener (*"Before we examine the bench specimen, tell the panel which essay question in your [Paper] was most difficult — let's start by defending Q..."*), augmenting slide core facts, traps, and cutoffs seamlessly through viva and debrief.
2. **Pharmacology "No Generic Side Effects" Gate (`vagueAdrRejected`)**: Rejects generic GI/constitutional answers (*nausea, vomiting, headache, dizziness, diarrhoea*) when not paired with a peculiar/dose-limiting toxicity, capping turn credit at `partial` with direct UI pushback.
3. **Difficulty Progression & Impossible Bluff Traps**:
   - **Normal**: Definition → Classification → Examples → Common Nigerian ward case.
   - **Hard**: Pathogenesis/MOA → Lab cutoffs/pots → Complications & answer-follows-answer micro-drills.
   - **Impossible**: Drug-drug/food interactions, peculiar toxicities, rule exceptions, exact cutoffs, plus **1 deliberate Examiner Bluff Trap** per viva (Turn 3 or 4) awarding `+10` Distinction bonus when caught (`bluffOutcome: 'caught'`) and downgrading with a Zero-Giveaway counter-probe when swallowed (`bluffOutcome: 'trapped'`).
