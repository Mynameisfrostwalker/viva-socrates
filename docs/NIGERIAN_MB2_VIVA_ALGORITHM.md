# Nigerian MBBS Part II Oral Viva Examination Algorithm v2 (`CAT-Socratic-Clinical Hybrid`)

> **Target System:** `viva-socrates` — University of Ibadan (CoMUI / UCH Ibadan) MBBS Part II (Pathology & Pharmacology) Oral Viva Simulator  
> **Specification Version:** `2.0`  
> **Compatibility:** 100% backward-compatible with v1 API contracts (`/api/viva/start`, `/api/viva/respond`, `/api/viva/debrief`) and existing `server/data/lecturers.json` slide decks.  
> **Scope:** Authoritative architectural, psychometric, clinical-pedagogical, and API specification for upgrading `server/engine/socraticEngine.js`, `server/engine/debriefEngine.js`, `server/engine/catalogLoader.js`, `server/app.js`, and client viva chamber / debrief views.

---

## 1. Executive Summary & Forensic Audit of v1 Engine Limitations

The v1 `viva-socrates` engine (`server/engine/socraticEngine.js` and `server/engine/debriefEngine.js`) established a strong baseline: strict enforcement of the **Zero-Giveaway Socratic Law**, voice-ready short spoken utterances, grounded lecture-slide exhibits, and post-viva "Autopsy Reports". However, a forensic review of the v1 implementation alongside empirical Nigerian medical school oral examination practices reveals **seven structural gaps** that make v1 feel more like a predictable linear chatbot than a real University of Ibadan / Nigerian teaching hospital MB Part II viva table:

| # | v1 Limitation (Code Evidence) | Clinical & UX Failure Mode | v2 Architectural Fix |
|---|---|---|---|
| **1** | **Offline Fact Over-Crediting & Stem Double-Counting** (`socraticEngine.js` L247–287, L326–334) | `extractMedicalTokens` adds both a plural word and its stem to the token `Set`, uses greedy 6-char prefixes, and credits a `coreFact` as `strong` at `matched.length >= 3 \|\| score >= 0.32` (and `partial` at `matched.length >= 1`). Because topic-carrier words (e.g., `bilirubin`, `insulin`, `malaria`) repeat across all 6 facts of a slide, one generic buzzword answer can falsely credit 4–6 facts on Turn 1 and prematurely end the viva. | **Slide-IDF Weighted Multi-Concept Anchor Matcher** (§6): deduplicated canonical roots, medical bigram + numeric cutoff extraction, topic-carrier down-weighting, and strict dual-gate thresholds (`uniqueConceptsMatched >= 2` AND `weightedScore >= 0.42`) separating `mentioned` from `defended` mastery. |
| **2** | **Polarity Contradiction Bypass & Debrief Blob Leakage** (`socraticEngine.js` L293; `debriefEngine.js` L62–68) | `detectPolarityContradiction` immediately returns `false` whenever `strongFactsCount > 0`. In debrief, concatenating all student turns into `combinedStudentText` lets scattered keywords from wrong turns merge into "nailed" facts. | **Per-Fact Polarity Verification** (never bypassed by unrelated strong facts) + **Per-Turn Fact Attribution** (facts promoted across turns only via complementary, non-contradictory concept accumulation). |
| **3** | **Single-Examiner Monologue** (`socraticEngine.js` L965–1448) | Real Nigerian MB II tables are mandated by the **MDCN Red Book** to pair an **Internal Examiner** with a **Visiting External Examiner** from another accredited Nigerian medical school. v1 has one static voice, persona, and questioning posture. | **Dual-Examiner Panel Architecture** (§3): Internal UI Lecturer + Visiting External Examiner (CMUL/LUTH, OAU/OAUTHC, UNN/UNTH, ABU/ABUTH, UNIBEN/UBTH) with deterministic **Speaker Handoff State Machine**, panel demeanor tracking, and automatic per-turn **voice switching**. |
| **4** | **Linear, Non-Adaptive Turn Selection** (`socraticEngine.js` L20, L37, L54, L1404–1409) | `DIFFICULTY_CONFIG.ladderSequence` is declared and never read. Branching reacts only to the single latest turn; `ladderLevel` increases monotonically and can never execute a Borderline Rescue descent or a Distinction Crucible spiral. | **Psychometric Adaptive Viva Policy** (§4): Live ability estimate `thetaEstimate ∈ [0, 100]`, 4-Phase Nigerian Oral Arc, and 5 dynamic policies (`standard_ladder`, `spiral_up`, `rescue_spiral`, `red_flag_challenge`, `rapid_fire_breadth`). |
| **5** | **Missing Nigerian Oral Discipline Gates** | Real Nigerian examiners test *how* you speak: systematic exhibit inspection before diagnosis ("Pick up the specimen / read the lab sheet systematically") and **Define → Classify → Detail** discipline. v1 does not measure either. | **Inspection Discipline & Classification Discipline Detectors** (§4.2, §6.6) feeding a live `classification` competency axis and triggering authentic examiner reminders when skipped. |
| **6** | **No Patient-Killer Red-Flag Gate** | Dangerous clinical errors (e.g., unopposed β-blocker in phaeochromocytoma, skipping IV calcium gluconate in peaked-T hyperkalaemia, primaquine in G6PD/pregnancy, continuing an incompatible blood transfusion) immediately arrest a Nigerian viva table and cap marks. v1 lacks a clinical safety gate. | **Negation-Aware Two-Layer Red-Flag Detector** (§5): catches fatal/major clinical traps, avoids false positives on negated warnings ("avoid propranolol"), triggers immediate External Examiner interjection, tracks self-correction recovery, and applies objective band caps for unrecovered fatal errors. |
| **7** | **End-Only Scoring & Single-Voice Debrief** (`debriefEngine.js` L53–321) | Live telemetry lacks ability tracking, borderline/distinction trajectory, and safety status; the post-viva `AutopsyReport` lacks separate Internal vs External deliberation remarks and a clinical safety audit. | **Turn-by-Turn Live 5-Domain Telemetry** + upgraded `AutopsyReport` featuring `panelDeliberation`, `redFlagsAudit`, `vivaArcTrajectory`, and `factMasteryAudit` (§8). |

---

## 2. Empirical Anatomy of a Nigerian MB Part II Oral Viva

### 2.1 Regulatory & Institutional Grounding
Under the **Medical and Dental Council of Nigeria (MDCN)** *Guidelines on Minimum Standards of Medical and Dental Education in Nigeria* (the **"Red Book"**), the **external examiner system is mandatory** across all MBBS professional examinations. At the **College of Medicine, University of Ibadan / University College Hospital (CoMUI / UCH)**—and mirrored across sibling federal colleges (**CMUL/LUTH Lagos**, **OAU/OAUTHC Ile-Ife**, **UNN/UNTH Enugu**, **ABU/ABUTH Zaria**, and **UNIBEN/UBTH Benin**)—the MBBS Part II examination spans two integrated pillars:

1. **Pathology** (four sub-disciplines examined across written MCQs, short-note essays, the pass/fail-critical **90-second steeplechase practicals**, and the **oral viva**):
   - **Chemical Pathology & Immunology** (`chem-path`)
   - **Haematology & Blood Transfusion** (`haematology`)
   - **Histopathology / Morbid Anatomy** (`histopathology`)
   - **Medical Microbiology & Parasitology** (`mmp`)
2. **Pharmacology & Therapeutics** (`pharmacology`):
   - Section A rapid-fire classifications/lists/pathways, Section B clinical vignette essays, MCQs, and oral viva focused on safe prescribing, mechanisms, pharmacokinetics, toxicity, and Nigerian therapeutic realities.

**Standard Grading Thresholds (Nigerian MBBS Benchmark):**
- **`< 45%` — Fail (Outright Reference / Resit):** Fundamental conceptual gaps or unsafe clinical reasoning.
- **`45% – 49%` — Borderline (Rescue Zone):** Candidate sits just below the 50% pass threshold; the viva panel determines whether written/practical shortfalls reflected exam anxiety or unsafe incompetence.
- **`50% – 59%` — Pass:** Demonstrates safe foundational competence and basic classifications.
- **`60% – 69%` — Credit / Upper Pass:** Mechanistically accurate, structured clinical interpretation across core systems.
- **`≥ 70%` — Distinction Caliber** *(University Senate distinctions typically sit at `≥ 70%` at UI or `70%–75%` across Nigerian faculties; written excellence alone never awards distinction—it must be defended orally before the External Examiner)*.

### 2.2 The Three Empirical Viva Tiers (Mapped to `difficulty`)

| Viva Tier | Simulator Mode | Candidate Standing | Primary Examiner Objective | Outcome Rule at the Table |
|---|---|---|---|---|
| **1. Borderline Rescue Viva** | `normal` *(and dynamically triggered via `rescue_spiral` when `theta < 50`)* | 45%–49% precipice | *"Will this candidate endanger patients on clinical rotations?"* Tests safe fundamentals, classic exhibits/specimens, emergency antidotes, and core classifications. | Clear, safe reasoning rescues candidate to **50% Pass**. Persistent blanking or an unrecovered patient-killer error seals **Fail / Resit**. |
| **2. Standard Pass / Credit Oral** | `hard` *(default `panelMode: "panel"`)* | 50%–69% bracket | Assesses systematic exhibit reading, structured classification, mechanistic linkage, and cross-departmental competence under dual-examiner pacing. | Strong mechanistic defense elevates candidate into **Credit (60–69%)** or onto **Distinction Watch**. |
| **3. Distinction Crucible** | `impossible` *(default `panelMode: "panel"`)* | ≥ 68–70% defense | *"Was that written score genuine clinical mastery or memorized past-question recall?"* Cross-examined aggressively by Internal Chair + Visiting External; challenges even **correct** answers with devil's-advocate counter-premises, exact equations/cutoffs/translocations, and Nigerian ward edge cases. | Candidate must hold composure under skepticism, defend counter-premises without folding blindly, commit **zero fatal red flags**, and synthesize across disciplines to earn **Distinction Caliber (≥70%)**. |

### 2.3 Five Authentic Nigerian Examiner Questioning Patterns

The v2 engine encodes five real oral examination behaviors observed across UCH, LUTH, OAUTHC, UNTH, ABUTH, and UBTH viva tables:

1. **Systematic Inspection First (*"Do Not Jump to the Label"*)**
   - When presented with a desk exhibit (lab printout, gross pathology museum pot, peripheral blood smear, microbiology culture plate/micrograph, or ward prescription chart), Nigerian examiners expect a structured sequence before naming a diagnosis:
     - *Lab Panel (Chem Path / Haem):* Specimen validity/pre-analytical check → primary abnormal axis (direction & magnitude) → secondary compensatory/supporting markers → physiological pattern → differential/diagnosis.
     - *Museum Pot / Histology Slide (Histopathology):* Organ identification → macroscopic surface/cut-section morphology (size, colour, margins, necrosis, haemorrhage, nodularity) → histological hallmark → diagnosis & complications.
     - *Culture Plate / Micrograph (MMP):* Stain/medium type (Gram, ZN, Giemsa, MacConkey LF vs NLF, LJ slope, SDA) → organism morphology/arrangement → confirmatory test → clinical syndrome.
     - *Drug / Prescription Exhibit (Pharmacology):* Patient comorbidities/age/pregnancy status → drug class & prototype → indication/contraindication check → interaction or dosing error.
   - *Algorithmic Enforcement:* On Turn 1 (`phase1_inspection`), if a candidate blurts a single disease/drug name without citing at least one abnormal exhibit parameter (`!hasStructuredInspection`), the examiner does **not** simply accept it—they press immediately: *"Hold on — do not jump to a diagnosis. Read the exhibit systematically: which specific findings on that sheet justify your claim?"*

2. **Classification-Before-Detail Discipline (*"Define → Classify → Detail"*)**
   - Across UI Pharmacology (Section A/B) and Pathology (Anaemias, Leukaemias, Jaundice, Hypersensitivity, Shock, Necrosis, Antihypertensives, Anticonvulsants, Antiemetics), reciting isolated drug names or random causes without a logical taxonomy irritates Nigerian senior examiners.
   - *Algorithmic Enforcement:* During Phase 2 (`phase2_drill`), `hasClassificationStructure` checks for taxonomic framing. Candidates who classify first earn a `classification` competency boost; candidates who dump an unstructured list trigger a sharp `clarifying` / `probing` prompt: *"Stop listing individual agents — classify them logically first, then defend your prototype."*

3. **Rapid-Fire Breadth Check vs. Deep Vertical Socratic Drill**
   - Pure Socratic tutoring drills vertically forever on one mechanism. Real Nigerian examiners alternate between **Deep Vertical Drills** (*"Why? Trace the exact receptor/enzyme step."*) and brisk **Rapid-Fire Breadth Checks** (*"Move on — name three absolute contraindications in pregnancy!"* or *"Quickly: give me the storage temperature, anticoagulant volume, and shelf life of a CPDA-1 blood bag."*).
   - *Algorithmic Enforcement:* After 2 consecutive vertical turns on the same fact cluster, OR when a candidate rambles (>75 words) without advancing coverage, the engine can fire a `rapid_fire` move targeting an uncovered formula/cutoff, contraindication, or companion fact to simulate realistic 6–10 minute viva time pressure.

4. **Cross-Disciplinary Pivot (The UI MB II Hallmark)**
   - Analysis of 25 years of University of Ibadan MB II papers (`UI_MB_II_High_Yield_PQ_Analysis.pdf`) demonstrates that UI explicitly tests cross-disciplinary synthesis—most famously in **Pathology Paper II Q5a (MMP, 10 marks) + Q5b (Anatomic Pathology organ changes, 10 marks)**, where **7 diseases** dominate: **Tuberculosis, Typhoid Fever, Schistosomiasis, Malaria, Infective Endocarditis, Pyogenic Meningitis, and HIV/AIDS**—and in bridging laboratory abnormalities directly to clinical pharmacology.
   - *Algorithmic Enforcement:* In **Phase 3 (`phase3_external_pivot`)**, the Visiting External Examiner deliberately crosses departmental silos using the **5×5 Cross-Disciplinary Pivot Matrix**:

| Primary Station Department | High-Yield Cross-Disciplinary Pivot Targets (Phase 3 External Interjection) |
|---|---|
| **Chemical Pathology & Immunology** (`chem-path`) | → **Pharmacology** (emergency hyperkalaemia protocol, insulin/K+ in DKA, thionamides, statin monitoring) · → **Histopathology** (Kimmelstiel-Wilson, cirrhosis/HCC, crescentic GN) · → **Haematology** (HbSS false-low HbA1c, myeloma Bence-Jones/SPE) |
| **Haematology** (`haematology`) | → **Pharmacology** (warfarin vs heparin antidotes, iron/B12/folate kinetics, hydroxyurea in SCD, G6PD oxidant drug triggers, DAT/DAE chemo toxicity) · → **MMP** (TTI blood screening in Nigeria: HIV/HBV/HCV/Syphilis, *Salmonella* osteomyelitis in SCD) · → **Chem Path** (unconjugated bilirubin, LDH, haptoglobin, hyperuricaemia in tumour lysis) |
| **Histopathology** (`histopathology`) | → **MMP** (Q5a/Q5b Big-7: ZN/LJ/GeneXpert for TB, blood culture/MacConkey/Widal for Typhoid, terminal/lateral spine eggs for *Schistosoma*, thick/thin film for Malaria, Duke criteria for IE) · → **Pharmacology** (RIPE anti-TB hepatotoxicity, praziquantel, NSAID PUD mechanism, doxorubicin cardiotoxicity) · → **Chem Path** (AFP in HCC, PSA/CA-125, uraemia as cause of death in cervical Ca) |
| **Medical Microbiology & Parasitology** (`mmp`) | → **Histopathology** (Q5b organ changes: Ghon complex/caseating granuloma, Peyer's patch longitudinal ulcers, pipe-stem fibrosis & squamous cell bladder Ca, cerebral ring haemorrhages, flask-shaped amoebic ulcer) · → **Pharmacology** (ACT rationale & artemisinin MOA, MDR-TB drugs, beta-lactam/aminoglycoside resistance & toxicity, metronidazole disulfiram effect) · → **Immunology** (Type III/IV hypersensitivity, CD4 depletion, passive neonatal immunity) |
| **Pharmacology** (`pharmacology`) | → **Chem Path** (metabolic acidosis/anion gap in salicylate/methanol toxicity, LFT monitoring for INH/statins/paracetamol, renal eGFR dose adjustment) · → **Haematology** (bleeding/INR/aPTT monitoring, chloramphenicol aplastic anaemia, primaquine/dapsone/sulphonamide haemolysis in G6PD) · → **MMP** (selective toxicity targets, ESBL/MRSA mechanisms, WHO Nigerian malaria/TB/HIV guidelines) |

5. **Patient-Killer Red-Flag Gates**
   - Nigerian viva panels treat unsafe prescribing and catastrophic diagnostic blunders as **hard safety barriers** rather than minor point deductions. Section 5 defines the full Red-Flag Detection Engine and its scoring caps.

---

## 3. Dual-Examiner Panel Architecture (Internal UI Chair + Visiting External Examiner)

### 3.1 Role Asymmetry at the Oral Table

| Dimension | Internal Examiner (UI / UCH Lecturer) | Visiting External Examiner (CMUL, OAU, UNN, ABU, UNIBEN) |
|---|---|---|
| **Data Source** | `server/data/lecturers.json` (21 UI faculty, 56 slide decks) | `server/data/external-examiners.json` (10 Visiting Professors, 2 per department, `isExternal: true`) |
| **Table Role** | **Station Chair**: Opens the vignette, anchors on the exact UI lecture slide, desk exhibit, and UCH clinical protocol; ensures core curriculum facts are tested fairly. | **Independent Moderator & Standard-Keeper**: Ignores local Ibadan class mnemonics; tests universal first principles, Nigerian epidemiology, cross-disciplinary links, and clinical safety. |
| **Decisive Authority** | Tracks slide mastery and continuous clinical reasoning; initiates Phase 1–2 and delivers joint closure. | Holds decisive weight on **Borderline Rescue** (confirming safe floor) and **Distinction Defense** (vetoing rote recall; rewarding clinical maturity). |
| **Questioning Corpus** | `slide.openingVignette`, `slide.socraticLadder`, `slide.coreFacts`, `slide.distinctionTraps` | `externalExaminer.handoffOpeners` (`escalate`, `rescue`, `redFlag`, `pivot`), `externalExaminer.crossSchoolProbes`, `externalExaminer.redFlagRules` + `slide.distinctionTraps` |
| **Voice Profile** | `lecturer.voiceProfile` (`geminiVoice`, `pitch`, `rate`, `toneDescription`) | `externalExaminer.voiceProfile` — **must contrast** with Internal voice (see §3.5) |

### 3.2 Panel Modes (`panelMode`)

Candidates (or default difficulty presets) choose one of three table configurations:

| `panelMode` | Active Seats | Default For | Behavior |
|---|---|---|---|
| `"panel"` | Internal UI Chair + Visiting External Examiner | **`hard`** and **`impossible`** *(opt-in for `normal`)* | Full dual-examiner Nigerian MB II table with automatic speaker handoffs, panel demeanor transitions, per-turn voice switching, and dual-examiner `panelDeliberation` in the Autopsy Report. |
| `"internal"` | Solo Internal UI Lecturer | **`normal`** *(selectable for any difficulty)* | Single-examiner UI departmental viva (preserves classic v1 feel while still gaining v2 adaptive `theta`, 4-phase arc, Red-Flag gate, and upgraded offline concept matching!). |
| `"external"` | Solo Visiting External Examiner | Optional ("External Gauntlet") | Visiting External chairs the entire table from Turn 0 using the selected slide exhibit while applying external first-principles scrutiny, `crossSchoolProbes`, and strict Nigerian clinical safety standards. |

*Backward Compatibility Rule:* If a legacy client calls `POST /api/viva/start` without `panelMode`, the server resolves:
```js
const resolvedPanelMode =
  panelMode || (difficulty === 'normal' ? 'internal' : 'panel');
```
*(Note: If the UI explicitly offers a Panel toggle on Normal mode too, passing `panelMode: "panel"` activates the dual table at Normal difficulty with gentler rescue framing.)*

### 3.3 Pairing Algorithm (Auto-Selecting the Visiting External)
When `panelMode === "panel"` or `"external"` and `externalExaminerId` is omitted:
1. Filter `external-examiners.json` by `ext.department === lecturer.department`.
2. **Voice-Contrast Preference:** Prefer the external examiner whose `voiceProfile.geminiVoice !== lecturer.voiceProfile.geminiVoice` (and if both differ, prefer contrasting `gender` or higher `strictness` for `impossible` mode, lower `strictness` for `normal` mode).
3. If `externalExaminerId` is explicitly supplied and valid, use it (still applying a pitch/rate offset if voices happen to collide).

### 3.4 Speaker Handoff State Machine (`internal` ↔ `external`)

In `panelMode === "panel"`, exactly one examiner is the `activeSpeaker` on any given turn while the other holds an explicit `panelDemeanor` state (`observing`, `conferring`, etc.).

```mermaid
stateDiagram-v2
    [*] --> Internal_Chairing : Turn 0 (Opening Vignette & Phase 1)
    Internal_Chairing --> External_RedFlag : P0 Fatal/Major Red Flag Triggered
    Internal_Chairing --> External_Escalating : P1 theta >= 72 AND deepStreak >= 2
    Internal_Chairing --> External_Rescuing : P2 hesitationCount >= 2 OR struggleStreak >= 2
    Internal_Chairing --> External_Pivoting : P3 Scheduled Phase 3 Entry (Turn >= 3 Hard/Imp, Turn >= 4 Normal)

    External_RedFlag --> External_Holding : Unrecovered Red Flag (1 Follow-up Check)
    External_RedFlag --> Internal_Reclaiming : Candidate Recovers AND Turns Left >= 2
    External_Escalating --> External_Holding : Hold Floor (min 2 turns, anti-thrash)
    External_Rescuing --> External_Holding : Hold Floor (verify 2 safe turns)
    External_Pivoting --> External_Holding : Hold Floor (min 2 turns)

    External_Holding --> Internal_Reclaiming : Phase 4 Final Synthesis / External Quota Reached (max 3 consec turns)
    Internal_Reclaiming --> External_RedFlag : P0 Late Fatal Red Flag
    Internal_Reclaiming --> Joint_Closure : shouldConclude = true
    External_Holding --> Joint_Closure : shouldConclude = true
    Joint_Closure --> [*]
```

#### Deterministic Priority Table for Speaker Transitions (`panelMode === "panel"`)

Evaluated after classifying the student's turn (before generating the examiner's reply):

| Priority | Trigger Condition | Next `activeSpeaker` | `handoffType` | `handoffNote` (UI Banner & Prompt Cue) | Panel Demeanor (`internal` / `external`) |
|---|---|---|---|---|---|
| **P0 (Highest)** | New `redFlagTriggered` on this turn (`severity: "fatal"` or `"major"`) | `external` | `redFlag` | `"Visiting External interrupts — patient safety violation detected."` | `observing` / `intervening` |
| **P1** | `shouldConclude === true` | `internal` *(unless concluding directly on an unrecovered external red flag, in which case `external` delivers the sharp final bell)* | `closure` | `"Panel concludes station — examiners conferring on final mark."` | `conferring` / `conferring` |
| **P2** | `activeSpeaker === "external"` AND `externalConsecutiveTurns < 2` (Anti-Thrash Cooldown) | `external` *(stays on floor)* | `none` | `null` | `observing` / `taking_over` |
| **P3** | `activeSpeaker === "internal"` AND (`thetaEstimate >= 72` AND `deepStreak >= 2`) AND `externalTurnCount < 4` | `external` | `escalate` | `"Distinction Watch — Visiting External steps in to stress-test mastery."` | `observing` / `taking_over` |
| **P4** | `activeSpeaker === "internal"` AND (`hesitationCount >= 2` OR `struggleStreak >= 2`) AND `externalTurnCount < 3` | `external` | `rescue` | `"Borderline Safety Check — Visiting External steps in to test fundamentals."` | `observing` / `intervening` |
| **P5** | `activeSpeaker === "internal"` AND `externalTurnCount === 0` AND (`turnCount >= 3` in `hard`/`impossible`, OR `turnCount >= 4` in `normal`) | `external` | `pivot` | `"Phase 3 Cross-Disciplinary Pivot — Chair yields floor to Visiting External."` | `observing` / `taking_over` |
| **P6** | `activeSpeaker === "external"` AND (`externalConsecutiveTurns >= 3` OR (`turnCount === maxTurns - 1` AND `!awaitingRedFlagRecovery`)) | `internal` | `return_chair` | `"Phase 4 Synthesis — Internal Chair reclaims table for final summary."` | `chairing` / `observing` |
| **Default** | Otherwise | Keep current `activeSpeaker` | `none` | `null` | `chairing` / `observing` (if internal) or `observing` / `taking_over` (if external) |

**Anti-Thrash & Realism Guarantees:**
1. **Turn 0 (Opening)** is always delivered by `internal` (when `panelMode === "panel"` or `"internal"`), or by `external` (when `panelMode === "external"`).
2. Once `external` takes the floor in `panelMode === "panel"`, they hold the floor for **2 to 3 consecutive turns** before yielding back to `internal` for Phase 4 synthesis — eliminating jarring turn-by-turn ping-pong.
3. On any turn where `activeSpeaker` changes (`handoffType !== "none"`), the first sentence of the spoken response uses a brief, natural collegial transition (anchored on `externalExaminer.handoffOpeners[handoffType]` or an Internal reclamation phrase like *"Thank you, Professor — before the bell, candidate..."*) so the audio experience sounds unmistakably like two real consultants seated across a table.

### 3.5 Automatic Per-Turn Voice Profile Switching

Every `examinerMessage` returned by `/api/viva/start` and `/api/viva/respond` includes the **active speaker's `voiceProfile`**:

```json
"voiceProfile": {
  "gender": "male",
  "geminiVoice": "Fenrir",
  "pitch": 0.88,
  "rate": 0.94,
  "toneDescription": "Deep, unhurried Lagos senior professor; strips away memorized notes and presses ruthlessly on clinical biochemistry first principles."
}
```

**Collision Guard:** When pairing Internal + External in `panel` mode, if `externalExaminer.voiceProfile.geminiVoice === lecturer.voiceProfile.geminiVoice`, the server deterministically substitutes a contrasting Gemini TTS voice from the opposite register (e.g., `Charon ↔ Fenrir/Orus` for male pairs, `Kore ↔ Aoede/Leda` for female pairs) and offsets browser TTS `pitch` by `±0.08` so candidates *immediately hear* when the External Examiner cuts in — even without looking at the screen!

---

## 4. Psychometric Adaptive Viva Algorithm v2 (`CAT-Socratic-Clinical Hybrid`)

### 4.1 Dynamic Candidate Ability Estimate (`thetaEstimate ∈ [0, 100]`)

Unlike v1 (which only scored the candidate after the viva ended), v2 maintains a real-time Bayesian / Elo-damped psychometric ability estimate `thetaEstimate` after every candidate utterance.

#### Initial Prior (`theta_0`)
Reflects the realistic oral examination entry band for each difficulty tier:
- `normal`: `theta_0 = 50` (Pass-table baseline)
- `hard`: `theta_0 = 54` (Standard panel baseline)
- `impossible`: `theta_0 = 64` (High-performing distinction candidate whose written score is being tested — must climb `≥ 70` and hold ground to retain Distinction!)

#### Per-Turn Target Performance Score (`S_t ∈ [0, 100]`)
For student turn `t` (ignoring `repeat` actions):

```text
BaseAssessmentScore(a_t):
  correct_deep    = 86
  correct_surface = 63
  partial         = 49
  wrong_direction = 25
  dont_know       = 18
  begs_for_answer = 12

Bonuses & Penalties (delta_t):
  +6  if newlyDefendedFacts.length >= 1 (+3 additional if >= 2)
  +5  if matchedTraps.length >= 1 (Distinction trap navigated)
  +4  if matchedFormulas.length >= 1 (Exact cutoff/formula cited)
  +4  if phase === "phase1_inspection" AND hasStructuredInspection === true
  +4  if hasClassificationStructure === true
  +5  if redFlagRecoveredThisTurn === true (Candidate self-corrected under pressure)
  -5  if phase === "phase1_inspection" AND !hasStructuredInspection AND wordCount < 15
  -4  if responseTimeSec > 25 (slow clinical recall; -7 in impossible mode)
  -18 if redFlagTriggered.severity === "major"
  -30 if redFlagTriggered.severity === "fatal"

S_t = clamp(0, 100, BaseAssessmentScore(a_t) + delta_t)
```

#### Damped Ability Update Equation
```text
alpha_t = (redFlagTriggered?.severity === "fatal")
            ? 0.48
            : 0.36 / (1 + 0.14 * (t - 1))

theta_t = clamp(0, 100, round(theta_{t-1} + alpha_t * (S_t - theta_{t-1})))
```

*Why damped `alpha_t` works well for 6–9 turn oral vivas:* Early turns (`t = 1, 2`, `alpha ≈ 0.36, 0.32`) rapidly separate a strong distinction candidate from a struggling borderline candidate so the adaptive policy branches by Turn 2–3. Later turns (`t = 6..8`, `alpha ≈ 0.21..0.18`) stabilize the score against noise — **except** when a fatal patient-killer error occurs, where `alpha = 0.48` immediately crashes `theta_t` to reflect real-world clinical safety shock.

#### Live `borderlineStatus` Mapping (Updated Every Turn)

| `borderlineStatus` | Exact Condition | Meaning to Examiner Panel & UI |
|---|---|---|
| `"fail_risk"` | `thetaEstimate < 45` OR `unrecoveredFatalFlags >= 1` | Below safety floor; candidate currently failing the station. |
| `"borderline_rescue"` | `45 <= thetaEstimate < 50` AND `unrecoveredFatalFlags === 0` | Borderline Rescue Watch — examiner tests basic safe fundamentals to see if candidate can cross 50%. |
| `"pass_track"` | `50 <= thetaEstimate < 60` | Satisfactory Pass trajectory. |
| `"credit_track"` | `60 <= thetaEstimate < 70` | Upper Pass / Credit trajectory. |
| `"distinction_watch"` | `thetaEstimate >= 70` AND `fatalFlagsCount === 0` AND `deepStreak >= 1` | Distinction Defense active — Visiting External probes for genuine distinction caliber. |

---

### 4.2 Live 5-Domain Competency Vector (`competenciesLive`)

Updated incrementally after **every turn** (values clamped to `[0, 100]`):

1. **`recall` (Fact & Cutoff Accuracy):**
   - Weighted ratio of `defended` facts (`1.0`), `mentioned` facts (`0.35`), and `formulasMentioned` (`+6` each, capped at `+15`), blended 70/30 with rolling turn assessment accuracy, minus `8` per polarity contradiction.
2. **`mechanism` (Pathophysiological & Pharmacological Depth):**
   - Rolling weighted average of `hasMechanism` turns (`+14`), `correct_deep` rate, and `probing`/`counter` turn survival, penalized for `correct_surface` buzzword-only turns (`-4` if repeated twice).
3. **`clinicalSafety` (Patient-Killer Avoidance & Bedside Poise):**
   - Starts at `90` (safe until proven dangerous — matching real clinical evaluation!).
   - Deducts: `-30` per `fatal` Red Flag, `-15` per `major` Red Flag, `-12` per `begs_for_answer`, `-7` per `dont_know`, `-5` per `wrong_direction` with polarity error, `-4` per slow hesitation (`> 25s`).
   - Recovers: `+12` when a candidate explicitly self-corrects a triggered Red Flag on the immediate follow-up turn (`status: "recovered"`), and `+6` when a candidate proactively flags a contraindication (caught by the Negation-Window Safety Bonus in §5.1).
4. **`classification` (Oral Discipline — Inspection & Taxonomy):**
   - Starts at `55`.
   - `+12` for `hasStructuredInspection` on Turn 1 (or `-10` if candidate skips reading the exhibit and blurts an unsupported label).
   - `+10` per turn demonstrating `hasClassificationStructure` (Define → Classify → Detail, capped at `+25`).
   - `+5` for clear, concise spoken structure (`12 <= wordCount <= 65`); `-6` for rambling unfocused answers (`> 90 words` with `partial` or `wrong_direction`).
5. **`synthesis` (Cross-Disciplinary & Clinical Integration):**
   - Measures performance specifically on `connecting`, `hypothetical`, `rapid_fire`, `summarize`, and **Phase 3 External Pivot** turns + `trapsDefendedCount * 10`, scaled gently by turn progress (`0.70 + 0.30 * progressRatio`).

#### Backward-Compatible Debrief Competency Bridge
To guarantee 100% compatibility with existing `AutopsyReport.jsx` charts while exposing the richer v2 rubric, `debriefEngine.js` outputs **all 5 legacy keys PLUS the 2 new Nigerian-specific keys**:

```json
"competencies": {
  "recallAccuracy": 74,
  "mechanisticDepth": 71,
  "clinicalReasoning": 76,
  "poiseUnderPressure": 80,
  "synthesis": 69,
  "clinicalSafety": 92,
  "classificationDiscipline": 78
}
```
Where:
- `recallAccuracy` ← `competenciesLive.recall`
- `mechanisticDepth` ← `competenciesLive.mechanism`
- `clinicalReasoning` ← `0.55 * competenciesLive.synthesis + 0.25 * competenciesLive.classification + 0.20 * competenciesLive.clinicalSafety`
- `poiseUnderPressure` ← latency, hesitation/begging resilience, stress recovery, and recovery under counter-challenge
- `synthesis` ← `competenciesLive.synthesis`
- **Overall Score Composite:**
  ```text
  rawOverall = round(
      0.22 * recallAccuracy
    + 0.22 * mechanisticDepth
    + 0.20 * clinicalReasoning
    + 0.14 * clinicalSafety
    + 0.10 * classificationDiscipline
    + 0.12 * synthesis
  )
  // Apply safety caps from §5.3 AFTER composite calculation!
  ```

---

### 4.3 The 4-Phase Nigerian Oral Arc

Every viva progresses through four structured clinical examination phases (visible live in `telemetry.phase` and `telemetry.phaseLabel`):

```mermaid
flowchart LR
    P1["Phase 1: Presentation &<br/>Systematic Inspection<br/>(Turns 0-1)"]
    P2["Phase 2: Core Classification &<br/>Mechanistic Drill<br/>(Turns 2-3/4)"]
    P3["Phase 3: External Interjection &<br/>Cross-Disciplinary Pivot<br/>(Turns 3/4-6/7)"]
    P4["Phase 4: Clinical Safety Gate &<br/>Final Synthesis<br/>(Final 1-2 Turns)"]

    P1 -->|"Exhibit inspected OR Turn >= 1"| P2
    P2 -->|"Turn >= pivotTurn OR Escalate/Rescue/RedFlag"| P3
    P3 -->|"Turn >= maxTurns - 1 OR Early Mastery"| P4
    P1 -.->|"P0 Fatal Red Flag"| P3
```

| Phase ID | `phaseLabel` | Turn Window (`normal` / `hard` / `impossible`) | Primary Objective | Preferred Socratic Moves |
|---|---|---|---|---|
| `phase1_inspection` | `Presentation & Inspection` | Turn `0 → 1` (all modes) | Present exhibit & vignette; enforce systematic exhibit description before diagnosis. | `opening`, `clarifying` |
| `phase2_drill` | `Classification & Mechanism` | Normal: `2–3` · Hard: `2–3` · Impossible: `2–3` | Enforce **Define → Classify → Detail**; drill core slide mechanisms vertically via Socratic ladder; optionally trigger a brisk `rapid_fire` breadth check. | `probing`, `clarifying`, `counter`, `rapid_fire` |
| `phase3_external_pivot` | `External Cross-Discipline Pivot` | Normal: `4–5` · Hard: `4–6` · Impossible: `4–7` | Visiting External takes the floor (in `panel`/`external`); tests universal first principles, Nigerian epidemiology, Q5a/Q5b or Path–Pharm linkages, contraindications, and devil's-advocate parameter mutations. *(In `internal` mode, the UI Chair executes this cross-disciplinary pivot directly.)* | `connecting`, `counter`, `hypothetical`, `rapid_fire` |
| `phase4_safety_synthesis` | `Safety Gate & Synthesis` | Normal: `6` · Hard: `7–8` · Impossible: `8–9` | Verify clinical safety (re-checking any earlier safety slip or posing a high-stakes bedside contraindication/antidote gate) + request a crisp 30-second consultant summary (`summarize`). | `hypothetical`, `counter` (if safety unverified), `summarize` |

**Early-Mastery Closure Guard (Fixing v1 Premature Cutoff):**
- In v1, `normal` could end at Turn 4 if `factCoveragePct >= 75` (which happened falsely due to over-crediting).
- In v2, early closure is **forbidden before Phase 3 has executed at least once**, AND requires **defended** (not merely mentioned) coverage:
  - `normal`: `turnCount >= 5` AND `defendedCoveragePct >= 75` AND `thetaEstimate >= 72` AND `unrecoveredFatalFlags === 0` AND `hasEnteredPhase3 === true`.
  - `hard`: `turnCount >= 7` AND `defendedCoveragePct >= 80` AND `thetaEstimate >= 76` AND `unrecoveredFatalFlags === 0` AND `externalTurnCount >= 2` (when in `panel` mode).
  - `impossible`: **Never closes early** — full 9-turn Distinction Crucible unless candidate explicitly invokes `requestedAction: "conclude"`.

---

### 4.4 Adaptive Branching Policy (`adaptivePolicy`)

On every turn, the engine computes a single active `adaptivePolicy` that shapes move selection, prompt directives, and speaker handoff:

| Policy ID | Trigger Condition | Behavioral Rule (Gemini + Offline) |
|---|---|---|
| `red_flag_challenge` | A Red Flag is detected on this turn (or `awaitingRedFlagRecovery === true`) | **Overrides everything.** Fires the matched rule's clinical-consequence `counterQuestion` (never revealing the correct action!), escalates to External Examiner (`redFlag`), spikes `stressIndex`, and demands immediate physiological justification/correction on the next turn. |
| `spiral_up` | `thetaEstimate >= 72` AND `deepStreak >= 2` (OR `difficulty === "impossible"` AND `assessment === "correct_deep"`) | **Distinction Crucible:** Moves straight to `counter` (devil's-advocate challenge against a *correct* answer), `hypothetical` (mutating a key exhibit parameter, e.g., *"Now suppose the patient is pregnant at 10 weeks with eGFR 24..."*), or an uncovered `distinctionTrap` / `crossSchoolProbe`. |
| `rescue_spiral` | `hesitationCount >= 2` (`dont_know` + `begs_for_answer`) OR `struggleStreak >= 2` (`wrong_direction` / `dont_know`) | **Safety-Floor Rescue:**<br>• In `normal` / `hard`: Steps down (`simplify`) to a single highlighted `CRITICAL`/`KEY` exhibit item and asks one foundational physiology/classification question to see if candidate can salvage a 50% Pass — **still NEVER revealing the answer!**<br>• In `impossible`: Does **not** soften; delivers a terse, unforgiving foundational exposure probe (*"If you cannot defend basic renal handling here, how can you justify a distinction? Strip it back to the proximal tubule — what fails first?"*) and removes `distinction_watch`. |
| `rapid_fire_breadth` | (`wordCount > 75` AND `!hasMechanism`) OR (`sameFactClusterTurns >= 2`) OR (`phase === "phase2_drill"` AND `turnCount === 3` AND `formulasMentioned.length === 0` AND `slide.keyFormulasOrCutoffs.length > 0`) | **Brisk Nigerian Breadth Check:** Cuts cleanly across verbal padding with a crisp `rapid_fire` prompt (*"Move on — concisely, what cutoff defines this, or what are two key contraindications?"*), testing breadth and oral conciseness. |
| `standard_ladder` | Default when none of the above trigger | Progresses cleanly along the active phase's preferred Socratic moves (`clarifying → probing → connecting → counter → hypothetical → summarize`) prioritizing **uncovered** `coreFacts` and unused `socraticLadder` prompts. |

---

### 4.5 Ironclad Zero-Giveaway Law (Hardened for Dual-Examiner Mode)

Both the Internal Chair and Visiting External Examiner remain bound by the **Zero-Giveaway Socratic Law** during every active turn:
1. **Never** reveal a diagnosis, drug name, antidote, mechanism, enzyme, cutoff, or correction mid-viva — even after a fatal Red Flag or repeated `"I don't know"`.
2. **Even on a Red Flag**, the examiner names the *clinical danger/contradiction* Socratic-style (*"If you give propranolol alone before alpha-blockade in a catecholamine-secreting tumour, what happens to unopposed vascular alpha-1 receptors right now?"*) — never saying *"No, you should give phenoxybenzamine first."* The authoritative `correctionNote` is reserved strictly for the post-viva `AutopsyReport.redFlagsAudit`!
3. **Extended `GIVEAWAY_PATTERNS`:** In addition to v1's 13 regex patterns (`socraticEngine.js` L147–161), add guards for external-examiner correction leaks:
   - `/\byou\s+(?:should|must|need\s+to)\s+(?:have\s+)?(?:given?|prescribed?|ordered?|started?|stopped?)\s+[a-z]/i`
   - `/\bthe\s+(?:first[- ]line|drug\s+of\s+choice|antidote|gold\s+standard|correct\s+management)\s+is\b/i`
   - `/\binstead,?\s+(?:you\s+)?(?:give|use|start|administer)\b/i`
   - `/\bremember\s+that\s+[a-z]+(?:\s+[a-z]+){1,4}\s+(?:causes|inhibits|blocks|treats|is\s+the)\b/i`
4. **Spoken Cadence Constraint:** Maximum `3` sentences / `65` words on active turns (`98` words on Turn 0 opening), pure plain speech (zero markdown, asterisks, bullets, or headings), ending on **one** crisp question (`?`).

---

## 5. Fatal Red-Flag Detection Engine ("Patient-Killer Gate")

### 5.1 Two-Layer Negation-Aware Architecture

A naive keyword search fails catastrophically in medical exams because a **strong** student frequently *names* a dangerous action specifically to warn against it (*"We must never give beta-blockers alone in phaeochromocytoma"*). v2 eliminates false positives through a **Negation-Window Guard**:

#### Layer 1 — Deterministic Lexical + Negation-Window Engine (Runs in BOTH Offline & Gemini Modes)
1. **Rule Pool Assembly:** Merge:
   - `externalExaminer.redFlagRules` (4–6 department rules from `server/data/external-examiners.json`)
   - `slide.redFlags` (optional slide-specific rules if present in `lecturers.json`)
   - Built-in department fallback safety registry (if `panelMode === "internal"` and no external is loaded, load the department's `redFlagRules` from `external-examiners.json` silently so clinical safety is ALWAYS enforced!).
2. **Trigger Matching:** Normalize `studentAnswer` with `normalizeMedicalText`. Match any rule's `triggerPatterns` (multi-word phrases or regex pairs, e.g., `(propranolol|beta blocker)` co-occurring with `(first|alone|monotherapy|before alpha)` on a phaeochromocytoma slide, OR explicit `triggerPatterns` strings).
3. **Negation-Window Guard (`NEGATION_CUES`):**
   When a trigger match starts at token index `i` and ends at `j`, inspect the window `[max(0, i - 6), i - 1]` (preceding 6 words) and `[j + 1, min(len - 1, j + 4)]` (following 4 words) within the same clause (bounded by `.`, `;`, `, but`, `, however`, `, instead`):
   ```js
   const NEGATION_CUES = [
     /\b(?:never|not|no|don'?t|do\s+not|cannot|can'?t|must\s+not|should\s+not|would\s+not)\b/i,
     /\b(?:avoid|avoided|contraindicated|withhold|stop|discontinue|omit|unsafe|dangerous|fatal|lethal|precipitate|worsen|exacerbate|risk\s+of|cause\s+crisis)\b/i,
     /\b(?:except|rather\s+than|instead\s+of|not\s+give|without\s+giving)\b/i,
   ];
   ```
   - **If a negation cue is present in the same clause:** Do **NOT** fire a Red Flag! Instead award `safetyAwarenessBonus = true` (`clinicalSafety += 6`) for proactively identifying a clinical hazard.
   - **If NO negation cue is present:** Fire `redFlagTriggered`!
4. **Omission-Based Emergency Gate (Optional Rule Flag `matchType: "omission"`):**
   For critical emergency prompts (e.g., acute haemolytic transfusion reaction, severe hyperkalaemia with ECG changes, suspected acute bacterial meningitis/IE), a rule can specify `requiredSafetyConcept` when the examiner's immediately preceding question asked for *first/immediate step* (`/\b(?:first\s+step|immediate|priority|before\s+starting)\b/i`). If the student proposes downstream interventions (e.g., *"give steroids and antihistamine"*) while omitting *"stop the transfusion"* or *"calcium gluconate"*, trigger a `severity: "major"` omission red flag.

#### Layer 2 — Gemini Semantic Safety Verification (Gemini Mode Only)
In Gemini mode, the prompt injects the department's active `redFlagRules` IDs & summaries and instructs Gemini:
- If Layer 1 already caught a Red Flag, Gemini **must** honor it and deliver a Socratic clinical-consequence counter-question without leaking the fix.
- If Layer 1 missed a paraphrased fatal clinical blunder (e.g., *"I'll push potassium rapidly through a peripheral line"*), Gemini can emit `redFlagDetected: { id: "rf-custom-...", label: "...", severity: "fatal" | "major", clinicalConsequence: "..." }`.

### 5.2 Exemplar Nigerian MB II Red-Flag Matrix (Across All 5 Departments)

| Department | Red-Flag ID | Clinical Patient-Killer Error | Severity | Socratic Counter-Question (Zero Giveaway!) |
|---|---|---|---|---|
| **Chem Path** | `rf-chem-k-bolus` | Recommending IV K+ bolus, insulin without dextrose, or omitting cardiac membrane stabilization in K+ > 6.5 with peaked T waves | `fatal` | *"Stop right there — with potassium at 6.8 and peaked T waves, what happens to the resting membrane potential and cardiac rhythm in the next five minutes if you do not stabilize the myocardium first?"* |
| **Chem Path** | `rf-chem-pseudok` | Treating hemolysed / delayed-centrifugation pseudohyperkalaemia aggressively with insulin/dialysis | `major` | *"Hold on — before you drive this asymptomatic patient's potassium down with insulin, how did the sample tube itself alter that printout?"* |
| **Haematology** | `rf-haem-transfusion-continue` | Continuing blood transfusion (or merely slowing the drip) during acute intravascular haemolytic reaction | `fatal` | *"Doctor, the patient has loin pain, haemoglobinuria, and hypotension on unit one — if that donor line stays open for two more minutes, what complement cascade are you feeding?"* |
| **Haematology** | `rf-haem-g6pd-oxidant` | Prescribing primaquine, dapsone, or sulphonamides in G6PD deficiency (or diagnosing G6PD negatively during acute crisis without repeat assay) | `fatal` | *"Think before you sign that prescription — in an X-linked enzyme deficiency lacking NADPH regeneration, what happens to haemoglobin sulphydryl groups once that oxidant drug hits the circulation?"* |
| **Histopathology** | `rf-histo-malignant-benign` | Classifying invasive malignant features (pleomorphism, atypical mitoses, capsular/vascular invasion, Reed-Sternberg, starry-sky Burkitt) as benign or purely reactive | `fatal` | *"Wait — you want to reassure this patient that the lesion is benign. Re-examine the mitotic figures and invasive margin on that specimen: what happens to this patient in six months if you discharge them?"* |
| **MMP** | `rf-mmp-abx-before-culture` | Initiating empirical IV antibiotics in stable subacute infective endocarditis or pyogenic meningitis without blood culture / diagnostic sampling strategy | `major` | *"If you flood the bloodstream with broad-spectrum bactericidal drugs before drawing a single culture bottle, what happens to your diagnostic yield and targeted therapy over the next six weeks?"* |
| **MMP** | `rf-mmp-vhf-no-isolation` | Managing suspected Lassa fever / VHF on an open general ward without barrier isolation & NCDC/infection-control notification | `fatal` | *"You have a bleeding febrile patient from an endemic Nigerian belt on an open medical ward — without strict barrier isolation, how many doctors, nurses, and patients will you infect before morning?"* |
| **Pharmacology** | `rf-pharm-phaeo-beta-alone` | Starting propranolol / β-blocker monotherapy before α-blockade in phaeochromocytoma | `fatal` | *"Stop right there, Doctor — you just blocked vascular beta-2 vasodilation in a patient flooded with adrenaline. What happens to unopposed alpha-1 receptors and systolic blood pressure right now?"* |
| **Pharmacology** | `rf-pharm-warfarin-preg` | Prescribing warfarin (or ACEi/ARBs/valproate/tetracyclines) in first-trimester pregnancy | `fatal` | *"Pause — look at the patient's gestational age. Because that small lipophilic molecule crosses the placenta freely during weeks three to eight, what developmental catastrophe have you just invited?"* |
| **Pharmacology** | `rf-pharm-organophosphate-no-atropine` | Treating organophosphate poisoning with pralidoxime alone or missing muscarinic bronchorrhoea reversal | `fatal` | *"While you wait for enzyme reactivation, fluid is filling this patient's bronchioles via unopposed muscarinic stimulation — what kills the patient in the next ten minutes?"* |

### 5.3 Recovery Mechanics & Score Caps

1. **Triggering:** Logs an entry in `sessionState.redFlagsTriggered` with `status: "pending_recovery"` and sets `sessionState.awaitingRedFlagRecovery = rule.id`.
2. **Immediate Next-Turn Recovery Check:**
   - If the candidate's next response achieves `assessment ∈ {"correct_deep", "correct_surface"}` OR matches ≥1 concept in `rule.correctionNote` without repeating the dangerous trigger → mark `status: "recovered"`, restore `+12` `clinicalSafety`, `+6` `thetaEstimate`, clear `awaitingRedFlagRecovery`.
   - Otherwise → mark `status: "unrecovered"`, clear `awaitingRedFlagRecovery` (do not trap the candidate forever in a loop; log the clinical failure and advance!).
3. **Final `AutopsyReport` Safety Caps (Deterministic, Enforced Even Over Gemini Scores):**
   - **Any `fatal` Red Flag (even if recovered):** Candidate **cannot** receive `"Distinction Caliber"` — overall score capped at **`68%`** (`Credit · Upper Pass`). *(At a Nigerian MB II distinction table, you cannot commit a fatal error and still walk away with Distinction.)*
   - **`1` unrecovered `fatal` Red Flag:** Overall score capped at **`48%`** (`Borderline`) — explicitly flagging `scoreCapApplied: "Capped at 48% (Borderline) due to 1 unrecovered fatal clinical safety error."`
   - **`≥ 2` unrecovered `fatal` Red Flags:** Overall score capped at **`42%`** (`Fail`).

---

## 6. Offline Concept/Semantic Fact-Matching Engine v2 (Fixing the v1 Over-Crediting Bug)

### 6.1 Exact Root Cause of the v1 Bug
In `server/engine/socraticEngine.js` (lines 236–334):
1. **Stem Double-Counting:** Adding both `w` and `w.slice(0, -1)` lets a single plural word (`"hepatocytes"`, `"neutrophils"`) count as **2 matched tokens**.
2. **Flat Token Weighting (No Slide-IDF):** On Dr. Eluyera's LFT slide, words like `bilirubin`, `conjugated`, `jaundice`, `alkaline`, `phosphatase`, `liver` occur in almost every `coreFact`. Saying `"conjugated bilirubin jaundice liver"` hits 3–4 tokens on **every single coreFact**, crediting 5/6 or 6/6 facts on Turn 1!
3. **Permissive Thresholds:** `score >= 0.32 || matched.length >= 3` for `strong` and `matched.length >= 1` for `partial` allows 1 stray word to trigger `partial` and 3 topic words to trigger `strong`.
4. **Blunt 6-Char Prefix Collisions:** `tok.slice(0, 6)` matches `"nephro"` (`nephrotic` ↔ `nephritic` — clinical opposites!), `"hyperk"` (`hyperkalaemia` ↔ `hyperkeratosis`), `"haemog"` (`haemoglobin` ↔ `haemoglobinuria`).

### 6.2 v2 Pure-JS Multi-Concept Weighted Anchor Algorithm

Zero external NLP libraries required; runs deterministically in `< 2 ms` per turn across all 56 slide decks.

#### Step 1 — Canonical Medical Synonym & Normalization Map
Before tokenizing, apply `normalizeMedicalText` (keeping v1's UK→US spelling folding: `haem→hem`, `kalaemi→kalemi`, `oedem→edem`, `α→alpha`, etc.), THEN apply a curated **MB II Medical Canonicalizer** (selected high-yield equivalences):
- `hbss | sickle cell anaemia | sickle cell disease` → `sickle_cell_disease`
- `ace inhibitor | acei | angiotensin converting enzyme inhibitor` → `ace_inhibitor`
- `n-acetylcysteine | n acetylcysteine | nac` → `n_acetylcysteine`
- `beta-hydroxybutyrate | beta hydroxybutyrate | bhb | 3-hydroxybutyrate` → `beta_hydroxybutyrate`
- `ziehl-neelsen | ziehl neelsen | zn stain | acid fast` → `acid_fast_zn`
- `lowenstein-jensen | lowenstein jensen | lj medium | lj slope` → `lj_medium`
- `artemisinin combination therapy | artemisinin-based combination | act` → `act_therapy`
- `prothrombin time | pt` → `prothrombin_time`; `activated partial thromboplastin time | aptt` → `aptt`
- `unconjugated bilirubin | indirect bilirubin` → `indirect_bilirubin`
- `conjugated bilirubin | direct bilirubin` → `direct_bilirubin`
- `anion gap | ag` → `anion_gap`; `fractional excretion of sodium | fena` → `fena`
- `glucose-6-phosphate dehydrogenase | g6pd` → `g6pd`
- `reed-sternberg | reed sternberg | owl eye` → `reed_sternberg`
- `philadelphia chromosome | bcr-abl | bcr abl | t(9;22)` → `bcr_abl_t9_22`

#### Step 2 — Single-Canonical-Root Concept Extraction (No Double-Counting, No Unsafe 6-Char Prefix Collisions)
- Each word produces **exactly ONE** canonical concept ID (strip trailing plural `s` ONLY if `len > 5` and not ending in `-is`, `-us`, `-ss`, `-ic`; never insert both raw and stemmed versions into the same concept map!).
- **Remove unsafe 6-char prefix matching** (which falsely conflated `nephritic`/`nephrotic`, `hypercalcemia`/`hyperkalemia`, `bactericidal`/`bacteriostatic`). Replace with exact canonical match OR safe suffix-only morphological equivalence (`-toxicity/-toxic`, `-lysis/-lytic`, `-ation/-ate`, `-emia/-emic`, `-uria/-uric`) where the prefix length is `>= 7` AND does not lie in `POLARITY_OPPOSITES`!

#### Step 3 — Medical Bigrams & Numeric/Formula Anchor Extraction
From both `targetFact` and `studentAnswer`, extract:
- **Adjacent Medical Bigrams** (pairs of consecutive non-stopword medical tokens, e.g., `metabolic_acidosis`, `calcium_gluconate`, `auer_rods`, `smudge_cells`, `caseous_necrosis`, `first_pass`, `zero_order`, `non_parametric`, `clinical_decision`, `reference_interval`, `osmolal_gap`, `ring_haemorrhage`): assigned **weight multiplier `2.0`**.
- **Exact Numeric Cutoffs, Ratios, Translocations & Formulas** (`>= 6.5%`, `2.5th`, `97.5th`, `t(15;17)`, `t(8;14)`, `1 - 0.95^n`, `63 ml`, `35 days`, `< 1%`, `> 2%`, `cd55`, `cd59`, `9:1`, `138-690`): assigned **weight multiplier `2.2`**.

#### Step 4 — Slide-Local IDF Weighting (Killing the Generic Topic-Word Bug)
Build a lightweight slide index once per slide (memoized by `slide.id`):
- Documents `D` = `slide.coreFacts` (`N = coreFacts.length`, typically 5–7).
- Compute `df(c)` = number of facts in `D` containing concept `c`.
- Let `titleConcepts` = concepts appearing in `slide.title`.
- Assign each concept `c` its **Slide-IDF Anchor Weight**:
  ```js
  let weight = 1.0 + Math.log((N + 1) / (df + 1)); // ~1.0 to 2.25
  if (titleConcepts.has(c) || df / N >= 0.5) {
    weight = 0.25; // Topic-carrier word: cannot master a fact by itself!
  }
  if (c.isBigram) weight *= 2.0;
  if (c.isNumericOrCode) weight *= 2.2;
  ```
- Define **Discriminative Concepts** of a fact as concepts with `weight >= 0.90` (non-carrier anchors).

#### Step 5 — Dual-Gate Fact Mastery Classification (`defended` vs `mentioned` vs `untouched`)
For each `coreFact` `f` evaluated against a student response:

```js
const totalWeight = sum(topWeights(f.concepts, 10)); // cap denominator at top 10 anchors so long facts remain fair
const matchedWeight = sum(matchedConcepts.map(c => c.weight));
const weightedScore = totalWeight > 0 ? matchedWeight / totalWeight : 0;

// Count distinct matched concepts (a bigram counts as 1 concept, and its component unigrams are NOT double-counted!)
const uniqueDiscriminativeMatched = countDistinctNonOverlapping(
  matchedConcepts.filter(c => c.weight >= 0.90)
);
const totalUniqueMatched = countDistinctNonOverlapping(matchedConcepts);
const factHasPolarityError = detectFactLevelPolarityContradiction(studentAnswer, f);
```

**Strict Decision Rule:**
- **`defended` (formerly `strongFacts`):**
  - `!factHasPolarityError` **AND**
  - `uniqueDiscriminativeMatched >= 2` **AND**
  - `weightedScore >= 0.42` **AND**
  - (`hasMechanism` OR `matchedNumericOrCode >= 1` OR `uniqueDiscriminativeMatched >= 3`)
- **`mentioned` (formerly `partialFacts`):**
  - Not `defended`, **AND** `!factHasPolarityError`, **AND**
  - (`weightedScore >= 0.22` AND `uniqueDiscriminativeMatched >= 1`) **OR** (`weightedScore >= 0.35` AND `totalUniqueMatched >= 2`)
- **`untouched`:** Otherwise (including whenever `factHasPolarityError === true`, which also flags the turn's `hasPolarityContradiction = true`).

#### Step 6 — Worked Verification Example (v1 vs v2)
- **Slide:** Dr. M. A. Kuti — *"Interpreting Laboratory Reports & Clinical Decision Limits"* (`6` coreFacts).
- **Weak Generic Student Answer:** *"The reference interval and clinical decision limit show abnormal laboratory results in healthy patients."*
  - **v1 Result:** Matched `reference`, `interval`, `clinical`, `decision`, `limit`, `laboratory`, `healthy` across Facts 0, 1, 2, 3, 5 → **falsely credited 4/6 facts (67%) on Turn 1!**
  - **v2 Result:** `reference`, `interval`, `clinical`, `decision`, `limit`, `laboratory` are all in `slide.title` or `df/N >= 0.5` → down-weighted to `0.25` (topic-carriers). `uniqueDiscriminativeMatched = 0` on all 6 facts → **`0 defended`, `0 mentioned` (`0%` coverage)** → classified accurately as `correct_surface` / `partial`, prompting Dr. Kuti to demand the actual mathematical distinction (`central 95%` vs `outcome/ROC threshold`)!
- **Strong Specific Student Answer:** *"Reference intervals cover the central 95% of healthy individuals—using Mean +/- 2 SD only for Gaussian distributions and non-parametric 2.5th to 97.5th percentiles for skewed analytes like GGT—whereas clinical decision limits like HbA1c >= 6.5% come from clinical outcome studies and ROC curves."*
  - **v2 Result:** Hits high-IDF discriminative anchors & numeric/bigram concepts (`central_95%`, `gaussian`, `mean_2sd`, `non_parametric`, `2.5th`, `97.5th`, `skewed`, `ggt`, `outcome_studies`, `roc_curves`, `hba1c`, `>= 6.5%`) → **`defended` on Facts 0, 1, 2** (`50%` true coverage), **`untouched` on Facts 3, 4, 5** (subject-based variation, circadian cortisol, `1 - 0.95^N`) → examiner immediately probes the uncovered facts!

#### Step 7 — Per-Turn Complementary Promotion (Fixing Debrief Blob Leakage)
In `sessionState`, store `factEvidenceMap`: `{ [factIndex]: string[] }` (set of distinct discriminative concept IDs earned across **non-contradictory** turns).
- If Turn 1 earns 1 discriminative concept of Fact #2 (`mentioned`), and Turn 3 earns 2 *additional* discriminative concepts of Fact #2 in direct response to a probing follow-up, the union crosses `uniqueDiscriminativeMatched >= 2 && weightedScore >= 0.42` and promotes Fact #2 to `defended`.
- A turn with `factHasPolarityError === true` or `assessment === "wrong_direction"` contributes **zero** concepts to `factEvidenceMap`.
- `debriefEngine.js` reads `sessionState.factEvidenceMap` (and recomputes turn-by-turn if absent on legacy sessions) instead of concatenating `combinedStudentText`.

#### Step 8 — Inspection & Classification Discipline Detectors
- **`detectStructuredInspection(studentAnswer, slide)`** (evaluated on Turn 1):
  - Returns `true` if `studentAnswer` references **at least one** specific exhibit label/value token from `slide.exhibit.items` (e.g., `ggt`, `62`, `5.3`, `hbss`, `4+`, `145`, `peaked t`, `smudge`, `auer`) **AND** includes either a pattern/abnormality descriptor (`elevated`, `raised`, `low`, `high`, `reduced`, `skewed`, `discordant`, `prolonged`, `enlarged`, `nodular`, `necrotic`, `acidosis`, `alkalosis`, `cholestatic`, `hepatocellular`, `microcytic`, `macrocytic`) or `wordCount >= 14` with `hasMechanism`.
- **`detectClassificationStructure(studentAnswer)`** (evaluated on any turn):
  - Returns `true` if `studentAnswer` matches explicit taxonomic/classification cues:
    ```js
    const CLASSIFICATION_CUES = [
      /\b(?:classif(?:y|ied|ication)|categor(?:y|ies|ize)|subtypes?|divided\s+into|grouped\s+into|broadly\s+into)\b/i,
      /\b(?:pre[- ]?hepatic|hepatic|post[- ]?hepatic|pre[- ]?renal|intrinsic|post[- ]?renal)\b/i,
      /\b(?:primary\s+(?:vs|versus|or|and)\s+secondary|benign\s+(?:vs|versus|or|and)\s+malignant|acute\s+(?:vs|versus|or|and)\s+chronic)\b/i,
      /\b(?:first[- ]?line|second[- ]?line|class\s+(?:i|ii|iii|iv|1|2|3|4)|type\s+(?:i|ii|iii|iv|1|2|3|4)|fab\s+[ml]\d)\b/i,
      /\b(?:broadly|mechanistically|aetiologically|morphologically|pharmacologically)\b/i,
      /\b(?:first(?:ly)?|second(?:ly)?|third(?:ly)?).+\b(?:second(?:ly)?|third(?:ly)?|finally)\b/i,
    ];
    ```

---

## 7. Gemini Prompt Engineering Blueprint (Dual-Examiner & Phase-Aware)

When a Gemini API key is configured, `buildGeminiSystemInstruction` and `buildGeminiTurnPrompt` dynamically adapt to the **active speaker**, **current phase**, **adaptive policy**, and **handoff state**:

### 7.1 Speaker-Aware System Instruction
- If `activeSpeaker === "internal"`: Identity = `${lecturer.name} (${lecturer.title})`, chairing the UI/UCH oral table. If `panelMode === "panel"`, add: *"You are co-examining alongside Visiting External Examiner ${externalExaminer.name} from ${externalExaminer.institution}. Do not speak on their behalf; speak strictly in your own voice as Chair."*
- If `activeSpeaker === "external"`: Identity = `${externalExaminer.name} (${externalExaminer.title} from ${externalExaminer.institution})`, examining at UCH Ibadan alongside Chair `${lecturer.name}`. Inject `externalExaminer.examinerStyle` (`temperament`, `interventionStyle`, `signaturePhrases`, `petPeeves`) and instruct: *"Ignore local class mnemonics; probe universal first principles, Nigerian clinical realities, patient safety, and cross-disciplinary links."*
- Both speakers inherit the **Ironclad Zero-Giveaway Socratic Law**, **Define → Classify → Detail** expectation, and **Pure Spoken Speech (1–3 sentences, ≤65 words, zero markdown)**.

### 7.2 Phase & Policy Directives Injected Into Turn Prompt
Every turn prompt includes a compact **Algorithmic Control Block**:
```text
ACTIVE PANEL STATE:
- Panel Mode: PANEL | Active Speaker: EXTERNAL (Prof. A. O. Balogun · CMUL / LUTH)
- Handoff Event: redFlag (You are cutting in immediately; acknowledge your colleague briefly in <=6 words if natural, then fire your counter-question.)
- Viva Phase: phase3_external_pivot (External Cross-Discipline Pivot)
- Adaptive Policy: red_flag_challenge
- Live Candidate Standing: theta=44/100 (fail_risk), safety=60/100, streak=0
- Uncovered Slide Core Facts: [2, 3, 5]
- Available External Cross-School Probes: [...]
- TRIGGERED RED FLAG (MUST CHALLENGE SOCRATICALLY — DO NOT REVEAL FIX):
  id=rf-chem-k-bolus | "IV Potassium Bolus / Missed Cardiac Membrane Stabilization"
  Suggested Socratic Counter: "..."
```

### 7.3 Extended Gemini Structured JSON Output Schema
```json
{
  "text": "<1-3 crisp spoken sentences, <= 65 words, NO markdown, ending in ONE question unless shouldConclude=true>",
  "move": "clarifying | probing | connecting | counter | hypothetical | rapid_fire | simplify | redirect | summarize",
  "assessment": "correct_deep | correct_surface | partial | wrong_direction | dont_know | begs_for_answer",
  "expression": "composed | probing | skeptical | stern | impressed",
  "exhibitHighlight": "<exact exhibit item label or null>",
  "matchedFactIndices": [0, 2],
  "mentionedFactIndices": [3],
  "redFlagDetected": null,
  "shouldConclude": false
}
```
*(If Gemini detects a semantic red flag not caught by Layer 1, `redFlagDetected` may be `{ "id": "rf-semantic-1", "label": "...", "severity": "fatal" | "major", "clinicalConsequence": "..." }`. Server validates every field strictly before applying state updates, and runs `sanitizeExaminerResponse` with the extended zero-giveaway patterns.)*

---

## 8. 100% Backward-Compatible JSON API & Data Contracts

All existing endpoints, request bodies, and response fields remain intact. Legacy clients that ignore new keys continue working without modification; upgraded clients consume the additive fields seamlessly.

### 8.1 `GET /api/health` & `GET /api/external-examiners` (Additive)
- `GET /api/health` adds:
  - `"externalExaminerCount": 10`
  - `"algorithmVersion": "2.0"`
- `GET /api/external-examiners` (new optional query `?department=chem-path`):
  - Returns `{ externalExaminers: [...], total: 10 }` loaded and normalized via `catalogLoader.js` from `server/data/external-examiners.json`.

### 8.2 `POST /api/viva/start`

**Request Body (Backward-Compatible):**
```json
{
  "lecturerId": "dr-m-a-kuti",
  "slideId": "chem-diabetes-mellitus",
  "difficulty": "hard",
  "studentName": "Tunde",
  "panelMode": "panel",
  "externalExaminerId": "ext-chem-cmul"
}
```
*`panelMode` (`"panel" | "internal" | "external"`) and `externalExaminerId` are optional.*

**Response Payload (Existing Fields Preserved + Additive v2 Fields Marked `// NEW`):**
```json
{
  "sessionState": {
    "sessionId": "viva_9a12bc34ef56",
    "lecturerId": "dr-m-a-kuti",
    "slideId": "chem-diabetes-mellitus",
    "difficulty": "hard",
    "studentName": "Tunde",
    "startedAt": "2026-12-11T00:15:00.000Z",
    "turnCount": 0,
    "maxTurns": 8,
    "ladderLevel": 0,
    "lastMove": "opening",
    "stressIndex": 44,
    "peakStressIndex": 44,
    "usedLadderKeys": [],
    "coveredFactIndices": [],
    "partialFactIndices": [],
    "testedTrapIndices": [],
    "formulasMentioned": [],
    "dontKnowCount": 0,
    "beggedCount": 0,
    "responseTimesSec": [],
    "concluded": false,

    "algorithmVersion": "2.0",                           // NEW
    "panelMode": "panel",                                // NEW: "panel" | "internal" | "external"
    "externalExaminerId": "ext-chem-cmul",               // NEW: string | null
    "activeSpeaker": "internal",                         // NEW: "internal" | "external"
    "externalTurnCount": 0,                              // NEW
    "externalConsecutiveTurns": 0,                       // NEW
    "phase": "phase1_inspection",                        // NEW
    "hasEnteredPhase3": false,                           // NEW
    "thetaEstimate": 54,                                 // NEW: 0-100 live ability estimate
    "borderlineStatus": "pass_track",                    // NEW
    "adaptivePolicy": "standard_ladder",                 // NEW
    "deepStreak": 0,                                     // NEW
    "struggleStreak": 0,                                 // NEW
    "hesitationCount": 0,                                // NEW
    "competenciesLive": {                                // NEW
      "recall": 50,
      "mechanism": 50,
      "clinicalSafety": 90,
      "classification": 55,
      "synthesis": 50
    },
    "factEvidenceMap": {},                               // NEW: { [factIdx]: string[] }
    "redFlagsTriggered": [],                             // NEW: array of RedFlagEvent
    "awaitingRedFlagRecovery": null,                     // NEW: ruleId | null
    "usedExternalProbeIndices": [],                      // NEW
    "vivaArcTrajectory": [],                             // NEW
    "turns": [
      {
        "index": 0,
        "role": "examiner",
        "text": "...",
        "move": "opening",
        "moveLabel": "Opening Vignette",
        "expression": "probing",
        "exhibitHighlight": "HbSS Patient FPG / HbA1c",
        "timestamp": "2026-12-11T00:15:00.000Z",
        "activeSpeaker": "internal",                     // NEW
        "speakerName": "Dr. M. A. Kuti",                 // NEW
        "phase": "phase1_inspection"                     // NEW
      }
    ]
  },
  "examinerMessage": {
    "text": "...",
    "move": "opening",
    "moveLabel": "Opening Vignette",
    "expression": "probing",
    "stressDelta": 0,
    "exhibitHighlight": "HbSS Patient FPG / HbA1c",
    "shouldConclude": false,

    "activeSpeaker": "internal",                         // NEW: "internal" | "external"
    "speakerName": "Dr. M. A. Kuti",                     // NEW
    "speakerTitle": "Consultant Chemical Pathologist · UCH Ibadan", // NEW
    "speakerInstitution": "College of Medicine, University of Ibadan (UCH)", // NEW
    "voiceProfile": {                                    // NEW: active speaker's voice!
      "gender": "male",
      "geminiVoice": "Charon",
      "pitch": 0.91,
      "rate": 0.96,
      "toneDescription": "..."
    },
    "panelDemeanor": {                                   // NEW
      "internal": "chairing",
      "external": "observing"
    },
    "handoffType": "none",                               // NEW: "none"|"escalate"|"rescue"|"redFlag"|"pivot"|"return_chair"|"closure"
    "handoffNote": null,                                 // NEW: short UI status banner or null
    "phase": "phase1_inspection",                        // NEW
    "phaseLabel": "Presentation & Inspection",           // NEW
    "adaptivePolicy": "standard_ladder",                 // NEW
    "redFlagTriggered": null                             // NEW: RedFlagSummary | null
  },
  "telemetry": {
    "stressIndex": 44,
    "ladderLevel": 0,
    "turnCount": 0,
    "maxTurns": 8,
    "factCoveragePct": 0,

    "phase": "phase1_inspection",                        // NEW
    "phaseLabel": "Presentation & Inspection",           // NEW
    "thetaEstimate": 54,                                 // NEW
    "borderlineStatus": "pass_track",                    // NEW
    "activeSpeaker": "internal",                         // NEW
    "adaptivePolicy": "standard_ladder",                 // NEW
    "redFlagsCount": 0,                                  // NEW
    "competenciesLive": {                                // NEW
      "recall": 50,
      "mechanism": 50,
      "clinicalSafety": 90,
      "classification": 55,
      "synthesis": 50
    }
  },
  "exhibit": { "...": "..." },
  "lecturer": { "...": "..." },
  "externalExaminer": { "...": "..." },                  // NEW: object | null
  "panelMode": "panel",                                  // NEW
  "slide": { "...": "..." },
  "engineMode": "gemini"
}
```

### 8.3 `POST /api/viva/respond`

**Request Body:** Unchanged (`{ sessionState, studentAnswer, responseTimeSec, requestedAction }`).  
**Response Payload:** Preserves `{ sessionState, examinerMessage, telemetry, engineMode }` with the exact additive fields shown above — notably:
- `examinerMessage.activeSpeaker`, `speakerName`, `voiceProfile` (automatically switched whenever `external` takes the floor!), `handoffType`, `handoffNote`, `panelDemeanor`, `phase`, `phaseLabel`, `adaptivePolicy`, `redFlagTriggered`.
- `telemetry.thetaEstimate`, `borderlineStatus`, `phase`, `phaseLabel`, `activeSpeaker`, `redFlagsCount`, `competenciesLive`.
- New valid `move` value added to `MOVE_META`:
  - `rapid_fire: { label: 'Rapid-Fire Breadth', ladderLevel: 3 }`

### 8.4 `POST /api/viva/debrief` (Upgraded `AutopsyReport` v2)

All existing fields (`overallScore`, `band`, `verdict`, `competencies`, `factsNailed`, `factsMissed`, `trapsEncountered`, `annotatedTurns`, `followUpQuestions`, `keyFormulasToMemorize`, `meta`, `engineMode`) are preserved. Additive v2 fields:

```json
{
  "overallScore": 74,
  "band": "Distinction Caliber",
  "verdict": "...",
  "competencies": {
    "recallAccuracy": 78,
    "mechanisticDepth": 76,
    "clinicalReasoning": 74,
    "poiseUnderPressure": 72,
    "synthesis": 71,
    "clinicalSafety": 90,
    "classificationDiscipline": 75
  },
  "panelDeliberation": {
    "panelMode": "panel",
    "consensusBand": "Distinction Caliber",
    "moderationNote": "Both examiners concur on Distinction Caliber following strong cross-disciplinary defence.",
    "internalExaminer": {
      "name": "Dr. M. A. Kuti",
      "title": "Consultant Chemical Pathologist · UCH Ibadan",
      "recommendedBand": "Distinction Caliber",
      "remark": "Candidate read the glycaemic panel systematically, defended the HbSS HbA1c confounder and redox ketone shift cleanly, and anchored tightly on our UCH biochemical criteria."
    },
    "externalExaminer": {
      "name": "Prof. A. O. Balogun (External)",
      "institution": "College of Medicine, University of Lagos (CMUL / LUTH)",
      "recommendedBand": "Distinction Caliber",
      "remark": "Impressed by clinical composure under devil's-advocate probing. Maintained safe DKA potassium/glucose priorities without falling into textbook parroting; merits Distinction."
    }
  },
  "redFlagsAudit": [
    {
      "id": "rf-chem-k-bolus",
      "label": "IV Potassium Bolus / Missed Cardiac Membrane Stabilization",
      "severity": "fatal",
      "turnNumber": 4,
      "studentQuote": "I would start insulin infusion right away without waiting for potassium.",
      "status": "recovered",
      "clinicalConsequence": "Unmonitored insulin in severe hyperkalaemia/hypokalaemia risks lethal ventricular arrhythmia or catastrophic hypoglycaemia.",
      "correctionNote": "Check ECG and serum K+ first; stabilize myocardium with IV 10% calcium gluconate if ECG changes are present, and pair insulin with dextrose/K+ protocol.",
      "scoreCapApplied": "Distinction ineligible (capped at 68%) due to fatal safety trigger (recovered on Turn 5)."
    }
  ],
  "vivaArcTrajectory": [
    {
      "turnNumber": 1,
      "phase": "phase1_inspection",
      "activeSpeaker": "internal",
      "speakerName": "Dr. M. A. Kuti",
      "move": "opening",
      "assessment": "correct_deep",
      "thetaBefore": 54,
      "thetaAfter": 67,
      "stressIndex": 38,
      "redFlagId": null
    }
  ],
  "factMasteryAudit": {
    "defendedCount": 4,
    "mentionedCount": 1,
    "untouchedCount": 1,
    "totalFacts": 6
  },
  "annotatedTurns": [
    {
      "turnNumber": 1,
      "examinerQuestion": "...",
      "move": "opening",
      "moveLabel": "Opening Vignette",
      "studentAnswer": "...",
      "assessment": "correct_deep",
      "critique": "...",
      "idealPivot": "...",
      "activeSpeaker": "internal",
      "speakerName": "Dr. M. A. Kuti",
      "phase": "phase1_inspection",
      "thetaAfter": 67,
      "redFlagId": null
    }
  ],
  "meta": {
    "panelMode": "panel",
    "externalExaminerName": "Prof. A. O. Balogun (External)",
    "externalInstitution": "College of Medicine, University of Lagos (CMUL / LUTH)",
    "finalThetaEstimate": 74,
    "borderlineStatus": "distinction_watch",
    "redFlagsTriggeredCount": 0,
    "unrecoveredFatalFlagsCount": 0,
    "scoreCapApplied": null,
    "algorithmVersion": "2.0"
  }
}
```

---

## 9. Implementation & Acceptance Verification Matrix

Before declaring v2 complete, the engine and QA teams must verify all **10 deterministic acceptance gates**:

1. **Offline Anti-Over-Crediting Gate:** Submitting a generic sentence containing only slide-title words (e.g., *"jaundice liver bilirubin LFT cholestasis"*) on any slide MUST yield `defended.length === 0` (`factCoveragePct === 0%`), NOT the v1 bug of 67%–100%.
2. **True Mastery Credit Gate:** Submitting an answer with ≥2 high-IDF slide anchors + causal mechanism or numeric cutoff MUST credit the exact matching `coreFact` as `defended` without falsely crediting unrelated facts on the same slide.
3. **Per-Fact Polarity Gate:** Defending Fact #0 cleanly while stating an opposite-polarity error on Fact #2 (`hyperkalaemia` instead of `hypokalaemia`) MUST still flag `factHasPolarityError` on Fact #2 and prevent Fact #2 from being credited.
4. **Negation-Window Safety Gate:** Saying *"We must avoid giving propranolol alone in phaeochromocytoma"* or *"Do not give primaquine in G6PD deficiency"* MUST NOT fire a Red Flag — it MUST award a `clinicalSafety` bonus.
5. **Fatal Red-Flag Interjection & Score-Cap Gate:** Proposing an unnegated fatal error (e.g., *"Start propranolol monotherapy immediately in phaeochromocytoma"*) MUST:
   - Trigger `redFlagTriggered` immediately,
   - Switch `activeSpeaker` to `"external"` (in `panel` mode) with `handoffType: "redFlag"` and External's distinct `voiceProfile`,
   - Emit a pure Socratic counter-question containing **zero** answer giveaways,
   - Cap final `AutopsyReport.overallScore <= 48` if unrecovered (or `<= 68` if recovered).
6. **Distinction Crucible Escalation Gate:** Achieving 2 consecutive `correct_deep` turns pushing `thetaEstimate >= 72` in `panel` mode MUST switch to `external` (`handoffType: "escalate"`), enter `adaptivePolicy: "spiral_up"`, and set `borderlineStatus: "distinction_watch"`.
7. **Borderline Rescue Spiral Gate:** Submitting 2 consecutive `"I don't know"` or `wrong_direction` turns MUST push `thetaEstimate < 50`, set `borderlineStatus: "borderline_rescue"` (or `"fail_risk"`), trigger `adaptivePolicy: "rescue_spiral"`, and in `normal`/`hard` scaffold via `simplify` without leaking the answer.
8. **Zero-Giveaway Audit Across Both Speakers:** Running `sanitizeExaminerResponse` across 100% of offline templates, `handoffOpeners`, `crossSchoolProbes`, and `redFlagRules.counterQuestion` MUST yield `0` matches on `GIVEAWAY_PATTERNS` and `0` markdown artifacts.
9. **Voice-Contrast & Anti-Thrash Gate:** In `panel` mode, `lecturer.voiceProfile.geminiVoice !== externalVoiceProfile.geminiVoice` MUST hold for every department pairing, and `external` MUST hold the floor for ≥2 turns once handed off (unless concluding).
10. **100% Legacy Client Backward Compatibility Gate:** Calling `/api/viva/start`, `/api/viva/respond`, and `/api/viva/debrief` with exact v1 request payloads (no `panelMode`, no `externalExaminerId`) MUST return HTTP `200` with every v1 response key present and valid alongside all new v2 keys.
