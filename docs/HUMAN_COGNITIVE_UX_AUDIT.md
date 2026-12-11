# Viva Socrates — Human-Centered Cognitive UX Audit & Simplification Spec

> **Scope:** Post-landing screens ONLY (`ExaminationBoard.jsx`, `VivaChamber.jsx`, `AutopsyReport.jsx`, `CalibrationModal.jsx`, minor polish on `Navbar.jsx`).  
> **DO NOT TOUCH:** `FoyerLanding.jsx`, `AccessGate.jsx`, `AnatomicalPlates.jsx`, or `DESIGN.md` palette/typography tokens.  
> **Aesthetic Anchor:** Swiss Editorial Anatomical Atlas (`#F5F1E8` paper, `#141311` ink, `#B81D24` vermilion, `#1C5C45` sage, `#121110` chamber; `Instrument Serif`, `Newsreader`, `DM Sans`, `IBM Plex Mono`; `1px` hairlines; **zero** glowing orbs, nested bordered cards, or AI-slop widgets).

---

## 1. Core Human-Cognitive Layout Principles

Grounded in cognitive ergonomics research (Cowan’s working-memory limit, Hick’s Law, Nielsen Norman Group scanning research, and calm-focus patterns from Linear, Stripe, Apple HIG, Duolingo mistake review, and Clinical Decision Support UIs):

1. **Working Memory Budget (`<= 3–4` Focal Chunks per Viewport — Cowan’s `4 ± 1`):** Humans hold at most 3–4 visual chunks concurrently. Every viewport must decompose into at most 3 calm zones (e.g., Header, Primary Content, Secondary Action/Context) separated by generous negative space (`40–50%` breathing room, `space-y-6` to `space-y-10`).
2. **Hick’s Law (`<= 1` Primary CTA, `<= 4` Dock/Toolbar Controls):** Decision latency scales logarithmically with visible choices. Every screen gets **one** unmistakable high-contrast primary button (`bg-ink` or `bg-vermilion`). Secondary utilities collapse into progressive disclosures (`Options ▸`, `More ▾`, or tabs).
3. **Progressive Disclosure Over Data Dumping:** Show only what serves the user’s *immediate* cognitive task; reveal depth on demand (accordions for 24 lecturers, collapsed panel options on the slip, 3 focused tabs on the correction sheet).
4. **F-Pattern & Reading-Measure Discipline:** Text-heavy lists and corrections scan down a clean left anchor with `max-w-3xl` (~60–75 ch) prose measure and **at most 1 metadata line per list row**. Eliminate competing right-aligned badge clusters.
5. **High-Stakes Clinical Signal-to-Noise Ratio (CDS Pattern):** Reserve vermilion (`#B81D24` / `#D9262E`) strictly for Impossible mode, critical flags, and missed gaps; clinical sage (`#1C5C45` / `#3B9A76`) for active mic listening and verified strengths. Strip technical debug telemetry (`Browser Voice · Slide Engine`) and mid-exam anxiety scores (`θ 54`) off the live stage.

---

## 2. Screen-by-Screen Cut & Simplify Blueprint

### A. `ExaminationBoard.jsx` — Scannable Directory + 4-Chunk Slip

**Root Problem:** 12 top controls + all 24 lecturers × 155 slides expanded at once + 11 stacked elements inside the right Examination Slip cause immediate visual paralysis.

| Element | BEFORE (Cluttered) | AFTER (Human-Centered) |
|---|---|---|
| **Filter Header** | Eyebrow + H1 + Search + 4 inline Block buttons + `Surprise Panel` box + 6 Dept tabs (12 controls). | Compact H1 (`Examiners & Lecture Slides`) → **Row 1:** 6 bottom-border Dept tabs with faint counts. **Row 2 (single toolbar):** underline Search (`Search examiner or topic...`) + compact native `<select>` for Block (`All Blocks` / `Block 1–3`) + quiet `Random Viva` button. |
| **Lecturer List (Left 7–8 cols)** | All 24 lecturers and 155 slides expanded simultaneously; 4 lines per lecturer, 5 metadata points per slide (including raw `.pptx` filenames). | **Progressive Accordion:** By default, **ONLY** `selectedLecturer` is expanded. All other lecturers render as airy 1-line clickable rows (`py-4`, `divide-y divide-ink/15`): **`Dr. Eluyera`** (display serif) + muted department/title on `sm+` + right-aligned **`6 slides ▸`**. Clicking a collapsed lecturer expands it and selects its first slide. **Auto-expand** all matching lecturers when `searchQuery.trim()` is non-empty or `activeBlock !== 'all'` (showing only matching slides). |
| **Slide Rows** | Title + block + `sourceFile` + `highYieldTag` + `Selected` label. | Title (`15px`, medium) + **max 1 quiet metadata line** (`slide.block` + optional `highYieldTag`). **Remove** raw `sourceFile` filenames from the browse list. Keep `2px` left active bar (`border-ink` / `border-vermilion`). |
| **Sticky Examination Slip (Right 4–5 cols)** | 11 stacked blocks: Slip header, role label, name, `Voice · Hall Room`, `Selected Slide + Block`, title, 2-line summary, green `Desk Exhibit` badge, `Panel Format` 3-seg + External row + Swap, `Difficulty` 3-seg + turns + 2-line desc, `Candidate Name` input, CTA. | **Strictly 4 Clean Chunks** (fits comfortably above a `900px` fold with generous padding):<br>1. **Selection:** Examiner Name (`font-display`) + Slide Title (`font-editorial`) + crisp **1-line** topic brief (`line-clamp-1`). Cut `Voice`, `Hall Room`, `Desk Exhibit`, and `Block` spam.<br>2. **Difficulty:** 3-segment **Normal · Hard · Impossible** bar (`6 / 8 / 9 turns`) + max 1 short line cue.<br>3. **Progressive Disclosure (`Panel & Candidate Options ▸`):** Collapsed by default, showing 1 summary line (`UI + External · Prof. Balogun · Change` or `Solo UI · Change`). Expanding reveals `UI + External / Solo UI / External`, Visiting External `Swap`, and optional `Candidate Name` input.<br>4. **Primary CTA:** ONE bold **`Begin Viva →`** (`bg-ink`, or `bg-vermilion` in Impossible mode). |
| **Recent Scores & Mobile Bar** | Mobile bar jams 6 mini difficulty/panel toggle buttons into 2 rows. | Keep `Recent Scores (N)` collapsed below the slip. Simplify mobile sticky bar to **1 clean row**: truncated Examiner/Slide + current mode tag + `Begin Viva →` CTA. |

---

### B. `VivaChamber.jsx` — Zen Oral Theatre (3 Calm Focal Zones)

**Root Problem:** Two stacked telemetry bars (14 simultaneous status strings including live `θ` & phase), debug engine labels on stage, and 7 dock buttons hijack working memory while the candidate is trying to speak.

| Zone | BEFORE (Cluttered) | AFTER (Human-Centered) |
|---|---|---|
| **1. Single Quiet Header (`sticky top-16 z-30`)** | Two full-width strips: dual examiner seats with `Chairing`/`Observing` tags + `Phase I · Inspection` + `Demeanor` + `Pass Track · θ 54` + status string. | **DELETE the entire second status bar.** Keep ONE calm header row:<br>- **Left:** Active Speaker Name (`font-display`), with subtle inline co-examiner indicator in Panel mode (`Dr. Eluyera · + Prof. Balogun`, dimming the non-speaking seat) + crisp difficulty tag (`IMPOSSIBLE` in vermilion) + truncated slide title.<br>- **Right:** Minimal `LiveECGMonitor` (`hidden lg:block`) + `01:24 · Turn 2/9` + desktop **`Hide/Show Exhibit`** toggle (mobile `Exhibit` button on `< lg`) + **`End & Grade`**. |
| **2. Open Breathing Stage** | Oscillograph + verbose handoff banner + Newsreader quote + `Browser Voice · Slide Engine` debug label. | Generous matte dark open air (`my-auto py-8`):<br>- Clean horizontal `ArterialOscilloscope` (`height={72}`).<br>- Single quiet mono move cue directly above the quote (e.g., `Counter-Premise`).<br>- External Intervention / Red-Flag hairline cue appears **ONLY when triggered**.<br>- Large breathable `Newsreader` question (`text-2xl sm:text-[1.85rem] leading-[1.4]`).<br>- Attribution line: `— Dr. Eluyera` + discreet inline **`Replay`** icon button. **DELETE** `Browser Voice · Slide Engine` debug text from stage! |
| **3. Calm Bottom Voice Bar** | 7 competing controls (`Speak`, `Interrupt`, `Repeat`, `I Don't Know`, `Type`, `Hands-Free`, `Transcript`, `Abandon`) + verbose footer hint. | **1 Primary + 3 Quiet Controls (`<= 4` items):**<br>- **Primary:** Rounded pill **`Speak`** / **`Stop & Send`** (`Space` shortcut; contextual `Interrupt` link only while speaking).<br>- **Secondary (3 items):** **`I Don't Know`**, **`Type`** (opens inline input above bar), and **`More ▾`** upward popover (closes on outside click & `Escape`) containing: `Repeat`, `Hands-Free (On/Off)`, `Transcript (N)`, and `Exit Station`.<br>- Preserve **all** existing concurrency/voice guards (`inFlightRef`, spacebar debounce, mic stop on `Type`, retry rollback, `examinerTurnSeq`). |
| **Archival Paper Desk Exhibit** | Always locked open on desktop; 4-line masthead + caption + rows + `Source Deck` footer. | Add desktop `showDesktopExhibit` toggle (default `true`; when hidden, stage centers cleanly at `max-w-3xl mx-auto`). Inside the paper sheet: keep 2-line header (Category eyebrow + Display Title), drop redundant `UCH Ibadan · Desk Exhibit` & `Source Deck` footer, use airy `py-3.5` rows, spotlight **only** `examinerMessage.exhibitHighlight`. |

---

### C. `AutopsyReport.jsx` — Focused 3-Tab Correction Sheet (Biggest Win)

**Root Problem:** 10 stacked analytical sections (1,256 lines) dump scores, deliberations, charts, defended facts, missed gaps, traps, formulas, transcripts, and follow-ups in one exhausting wall of text.

| Section | BEFORE (Wall of Text) | AFTER (Focused 3-Tab Correction Sheet) |
|---|---|---|
| **Compact Editorial Header (Always Visible)** | Full masthead + 4-field `<dl>` metadata block + Score + Stamp + separate 180px Verdict/Deliberation section + CTAs buried 2,500px down at the bottom. | Clean single-screen header (`border-b border-ink/15 pb-8`):<br>- **Top row:** Slide Title (`font-display`) + **1 metadata line** (`Dr. Eluyera · Hard · Panel`) on left; monumental **`72 / 100`** + animated **Band Stamp** (+ vermilion `scoreCapNotice` only if applied) on right.<br>- **Verdict:** Short 1–2 sentence primary `report.verdict` (editorial serif, `max-w-3xl`).<br>- **Action Bar right below verdict:** **`Re-Examine`** (`bg-ink`), **`Try Impossible`** (`bg-vermilion`, omitted if already Impossible), and quiet **`Back to Board`** link. |
| **Tab Bar (`border-b border-ink/15`)** | None — all 10 sections stacked vertically. | **3 Calm Editorial Tabs** (with subtle tabular counts; show **one** tab at a time): **`Corrections`** (default!) · **`Turn-by-Turn`** · **`Score Breakdown`**. |
| **Tab 1: `Corrections` (Default)** | Buried beneath 5 other sections and competing side-by-side with defended facts. | Strictly actionable study priorities in a calm `max-w-3xl` single-column flow:<br>1. **Clinical Safety Red Flags:** Vermilion left-border alert cards **only if `redFlagsAudit.length > 0`**; if `0`, show ONE quiet single-line sage confirmation (`Zero clinical safety errors`).<br>2. **Missed Concepts & Model Answers:** Clean scannable list with `Model Answer` and muted `slideCitation`. Show `Partially Mentioned` cleanly beneath only if `partialItems.length > 0`.<br>3. **Distinction Traps:** Hairline-divided list (`trap`, status, concise `distinctionInsight`) — only if present.<br>4. **Key Formulas & Cutoffs:** Clean `bg-paper-alt` mono list — only if present. |
| **Tab 2: `Turn-by-Turn`** | Buried at bottom of page; reads only `t.note \|\| t.critique` and `t.idealPivot`. | Spacious 1-column Socratic replay (`max-w-3xl`) with clean accordion rows (first turn or first missed/red-flag turn open by default + quiet `Expand all` toggle): Speaker tag (`UI` / `External`), move label, Red-Flag badge, Examiner Question, Your Response, **Coaching Note** (`t.coachingNote \|\| t.note \|\| t.critique \|\| t.feedback`), and **Distinction Pivot** (`t.distinctionPivot \|\| t.idealPivot`). **UI dedup guard:** track normalized rendered pivots across turns so duplicate pivot copy can never render twice. |
| **Tab 3: `Score Breakdown`** | Spread across 5 separate full-width sections. | Summative analytics calmly grouped in one place: (1) **Joint Panel Deliberation** (Internal UI + Visiting External signed remarks when in Panel mode), (2) **Competency Breakdown** horizontal Swiss bars, (3) **Viva Trajectory** SVG sparkline, (4) **Concepts Defended** (sage-accent list), (5) **Follow-Up Study Questions** + quiet **`Export Docket (.txt)`** button. |

---

### D. `CalibrationModal.jsx` & `Navbar.jsx`

- **`CalibrationModal.jsx` — Clean 2-Tab Modal (No Desktop Scroll):**
  - Replace the 5-section scrolling stack with 2 crisp bottom-border tabs:
    1. **`Gemini API`**: One-line Backend Status indicator (`Gemini Live` vs `Built-in Slide Engine` + examiner/slide count), BYOK API Key input with show/hide toggle, `Save & Test` primary button, `Clear` button (if key set), inline verification alert, and 1-sentence privacy note.
    2. **`Voice & Audio`**: Clean 2-column grid for `Voice Engine` + `Speech Recognition`, `Browser Voice` selector with inline `Sample Voice` button, `Speech Rate` + `Silence Pause` sliders, 3 compact toggles (`Hands-Free`, `Exam Bell`, `ECG Pip`), `Live Microphone Check` bar, and concise PWA Install row (only when relevant).
- **`Navbar.jsx` (Minor Polish Only):**
  - Keep Foyer and Examination Board navigation untouched. When `screen === 'chamber'`, hide non-essential `Overview` and `Install App` buttons so the live examination hall stays quiet and uncluttered.

---

## 3. Implementation Checklist for `@layout-simplifier`

- [ ] `FoyerLanding.jsx` and `AccessGate.jsx` remain **100% untouched**.
- [ ] `ExaminationBoard.jsx`: 2-row filter bar (Dept tabs + Search / Block `<select>` / `Random Viva`), progressive accordion lecturer list (1 expanded by default; auto-expand on search/block filter), 4-chunk sticky slip with collapsed `Panel & Candidate Options ▸`, 1-row mobile bar.
- [ ] `VivaChamber.jsx`: Single quiet top header (second telemetry strip deleted), `Browser Voice · Slide Engine` removed from stage, `<= 4` bottom dock controls (`Speak`, `I Don't Know`, `Type`, `More ▾`), desktop `Hide/Show Exhibit` toggle, all voice/submit guards preserved.
- [ ] `AutopsyReport.jsx`: Compact header + top action bar + exact 3 tabs (`Corrections` [default], `Turn-by-Turn`, `Score Breakdown`), supports `coachingNote`/`distinctionPivot` + legacy keys with defensive pivot dedup guard.
- [ ] `CalibrationModal.jsx`: Clean 2 tabs (`Gemini API`, `Voice & Audio`), fits comfortably with generous whitespace, closes on `Escape`.
- [ ] Zero banned AI-slop classes (`backdrop-blur-xl`, neon glows, pulsing dots, corner brackets, nested boxed cards); `npm.cmd run build` exits `0`.
