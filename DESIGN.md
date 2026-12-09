# Viva Socrates — Design System & Brand Specification
**Aesthetic Direction:** *Swiss Editorial Anatomical Atlas*  
**Institution Context:** University of Ibadan · College of Medicine · MB II Oral Examination Practice  
**Design Precedents:** Pentagram editorial typography, Stripe Press monographs, Swiss medical journals, antique copperplate anatomical plates, and physical UCH Ibadan examination mark sheets.

---

## 1. Core Architectural Philosophy

Viva Socrates treats medical oral examination preparation as a serious academic instrument, not a gamified SaaS dashboard.

- **Daylight First, Architectural Inversion Once:** The Foyer, Examination Board, Autopsy Marking Sheet, and Settings Drawer live on warm **Archival Paper (`#F5F1E8`)** with high-contrast **Surgical Ink (`#141311`)** typography. Only the active **Viva Chamber** inverts into a flat, matte **Dark Examination Desk (`#121110`)**—creating immediate spatial gravity and letting the physical **Archival Paper Clinical Exhibit Sheet (`#F5F1E8`)** rest convincingly on the dark table beside the examiner.
- **Open Negative Space over Containers:** Target **40–50% uncluttered breathing room** on every viewport. Organize hierarchy through typographic scale, alignment, asymmetric Swiss 12-column grids, and single `1px` hairline horizontal rules—never nested boxes inside boxes.
- **Clinical Instrument Visuals:** Audio telemetry is rendered as a razor-sharp **Analog Polygraph / Linear Oscillograph Ribbon** and a minimal **Lead II ECG Sweep**, never as a glowing circular AI orb.

---

## 2. Color Tokens

| Token | Hex / Value | Semantic Role |
|---|---|---|
| `paper` | `#F5F1E8` | Primary daylight canvas (Foyer, Examination Board, Autopsy Sheet, Calibration Modal, Desk Exhibit Card) |
| `paper-bright` | `#FAF7F0` | Elevated printed paper surface (Sticky Examination Slip, focused specimen sheet) |
| `paper-alt` | `#ECE6D9` | Quiet tonal contrast for hover rows, secondary panels, subtle key/formula bands (zero borders needed) |
| `ink` | `#141311` | Primary typography, copperplate linework, crisp solid primary buttons |
| `ink-muted` | `#5E584F` | Secondary prose, lecturer titles, clinical subtitles |
| `ink-faint` | `#8F887D` | Slide filenames, quiet metadata, baseline axis labels |
| `rule` | `rgba(20, 19, 17, 0.14)` | Crisp 1px Swiss horizontal & vertical hairlines on paper |
| `rule-strong` | `rgba(20, 19, 17, 0.28)` | Active tab rules, table headers, printed mark-sheet borders |
| `vermilion` | `#B81D24` | **Sole bold accent color** on paper: Impossible mode, active selection left bar, critical lab flags, live recording mark, exposed gaps |
| `vermilion-bright` | `#D9262E` | High-contrast arterial accent on dark matte chamber desk |
| `sage` | `#1C5C45` | Clinical sage on paper: defended facts, healthy status, verified connections |
| `sage-bright` | `#3B9A76` | High-contrast clinical sage on dark matte chamber desk (live candidate microphone listening) |
| `chamber` | `#121110` | Flat matte examination desk canvas inside the live Viva Chamber (and Impossible specimen preview) |
| `chamber-alt` | `#1B1917` | Subtle flat secondary surface inside the dark chamber (transcript drawer, input bar) |
| `chamber-rule` | `rgba(245, 241, 232, 0.14)` | Crisp 1px hairline dividers inside the dark chamber |

---

## 3. Typography Scale & Pairing

Four purpose-built fonts, each with one clear job:

1. **Display Serif — `Instrument Serif`** (Regular & Italic, tight `-0.025em` to `-0.03em` tracking)
   - Hero broadsheet headline (`clamp(3.25rem, 7.2vw, 6.8rem)`, `line-height: 0.94`)
   - Page titles (`2.5rem`–`3.5rem`), Examiner names (`1.75rem`), Monumental composite score (`4.5rem`–`5.5rem`)
2. **Editorial Reading Serif — `Newsreader`** (Optical size, Regular & Italic, weights 400–500)
   - Live examiner spoken questions in the Viva Chamber (`1.5rem`–`2rem`, `leading-[1.35]`)
   - Sample clinical viva quotes, examiner verbatim verdicts, Socratic prompts
3. **Swiss UI Grotesk — `DM Sans`** (Weights 400, 500, 600)
   - Body explanations, navigation links, slide descriptions, buttons, form controls
4. **Clinical Tabular Monospace — `IBM Plex Mono`** (Weights 400, 500, 600, `tabular-nums`)
   - Lab exhibit values, ECG BPM, viva clock, turn counter, indices (`01`–`05`), department codes, slide filenames

---

## 4. Spatial Rhythm & Layout Grammar

- **Max Measure:** `max-w-[1360px]` centered with generous outer gutters (`px-5 sm:px-8 lg:px-12`).
- **Section Cadence:** `py-20 lg:py-28` between major editorial chapters on the Foyer.
- **Asymmetric Swiss Grids:** 12-column grids pairing narrow index/sticky left columns (`lg:col-span-4` or `5`) with spacious editorial right columns (`lg:col-span-7` or `8`).
- **Sticky Examination Slip:** Fits cleanly inside a `900px` desktop viewport without internal scrollbar clutter.
- **Live Viva Chamber Fit:** Top telemetry strip + open-air stage (oscillograph ribbon + Newsreader question + minimal bottom voice bar) + right archival paper Desk Exhibit fit comfortably above the fold at `1440×900`.
- **Overlay Layering:** All slide-over drawers and modals (`CalibrationModal`, `Stenographer Transcript`, `Mobile Desk Exhibit`) live at `z-[70]`, cleanly above the `z-40` header, and close reliably on `Escape`.

---

## 5. Motion & Acoustic Language

- **Easing Curve:** `[0.19, 1, 0.22, 1]` (crisp Swiss mechanical deceleration, zero bouncy spring overshoot except the weighted examination mark stamp).
- **Copperplate Engraving Draw:** Subtle `pathLength` reveal (`1.2s–1.6s`) on anatomical linework in the hero.
- **60fps Analog Instruments:**
  - `ArterialOscilloscope`: Horizontal calibrated baseline ribbon with real-time dual-harmonic ink/vermilion waveform driven by Web Audio `AnalyserNode` (or subtle pointer excitation on the Foyer).
  - `LiveECGMonitor`: Flat minimal Lead II P-QRS-T sweep with theme-aware ink (`light` / `dark`), zero cathode bloom blur.
- **Reduced Motion:** Respects `@media (prefers-reduced-motion: reduce)` across CSS transitions and SVG/canvas animations.

---

## 6. Explicit Anti-AI-Slop Ban List

The following clichés are strictly prohibited everywhere in `viva-socrates`:

1. **No dark-mode-everywhere with blurry radial ambient glows** (no spotlight radial backgrounds, no neon `box-shadow` halos, no red edge vignette box-shadows).
2. **No nested bordered cards inside bordered cards** (no wrapping every slide, badge, metric, and button in dark bordered boxes).
3. **No decorative corner brackets** (`.corner-brackets`), **no 10-bar strictness gauges**, **no scrolling marquee ticker strips**.
4. **No pill-badge above the hero H1**, **no symmetric 3-column feature card grids**, **no 5-card icon grids**.
5. **No pulsing/pinging status dots scattered across the UI.**
6. **No glowing circular sci-fi voice orb** (replaced by the horizontal Analog Clinical Oscillograph Ribbon).
7. **No inflated AI marketing copy** (`FOLIO I`, `TABULA I`, `Summon Examiner`, `Three Atmospheres of Examination`, `Voice-First Socratic Oral Viva Engine`). Use direct, grounded University of Ibadan medical school language (`Oral Viva`, `Begin Examination`, `Begin Spoken Viva`, `Chemical Pathology & Immunology`, `Medical Microbiology & Parasitology`, `Pass Table`, `Panel Viva`, `Impossible`).

---

## 7. Official UI MB II Discipline Taxonomy

| Index | ID | Official Department Name | Short Code |
|---|---|---|---|
| `01` | `chem-path` | Chemical Pathology & Immunology | `CHEM & IMM` |
| `02` | `haematology` | Haematology | `HAEM` |
| `03` | `histopathology` | Histopathology | `HISTO` |
| `04` | `mmp` | Medical Microbiology & Parasitology | `MMP` |
| `05` | `pharmacology` | Pharmacology | `PHARM` |
