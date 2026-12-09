# VIVA SOCRATES — UI MBBS II Oral Examination Hall

A voice-first Socratic oral viva examination simulator built for **University of Ibadan (UI) MBBS II** students across all five MB II disciplines (**Chemical Pathology, Haematology, Histopathology, Medical Microbiology & Parasitology + Immunology, and Pharmacology**).

Grounded in real UI MB II lecture slide decks, clinical exhibits, high-yield past-question clusters, and the strict **Socratic Method Teaching Algorithm** — the examiner probes, challenges, exposes contradictions, and **never hands over the answer** until the post-viva Autopsy Marking Sheet.

## Features

- **20 Simulated UI / UCH Examiners & 55 Slide Decks** covering Chemical Pathology, Haematology, Histopathology, MMP + Immunology, and Pharmacology.
- **3 Examination Atmospheres**:
  - **Normal** (*Pass Table*) — foundational mechanisms and guided Socratic breakdown when stuck.
  - **Hard** (*Panel Viva*) — vignette-first cross-examination, lab discrepancy probes, zero tolerance for buzzwords.
  - **Impossible** (*No Mercy*) — distinction-table paradoxes, devil's-advocate counter-premises, crimson surgical theatre lighting, and live reactive ECG telemetry.
- **Strict Socratic Oral Engine**:
  - Escalates progressively across `Clarifying -> Probing -> Connecting -> Counter -> Hypothetical -> Synthesis`.
  - Refuses to leak direct answers even if asked directly; exposes contradictions via counter-questions.
  - Powered by **Gemini 2.5 Flash** (`GEMINI_API_KEY` on server or BYOK in the Calibration modal) with a complete slide-grounded offline Socratic fallback engine.
- **Live Voice Studio**:
  - Real-time 60fps **Arterial Voice Oscilloscope** (HTML5 Canvas + Web Audio `AnalyserNode`) reacting to both candidate microphone input and examiner audio.
  - Dual TTS (**Gemini Neural Voices** -> automatic natural Browser Speech fallback) and Dual STT (Hands-Free Web Speech Recognition -> MediaRecorder + **Gemini Medical Audio Transcription** fallback) plus a discreet quiet-library Type mode.
- **Examination Desk Exhibits & Post-Viva Autopsy Report**:
  - Live lab panels, peripheral blood films, museum specimen pots, microbiology bench results, and pharmacology charts with examiner spotlighting.
  - Post-viva Marking Sheet with composite score, MB II Viva Band stamp, 5-axis competency radar, defended vs unsealed missed slide facts (with slide citations & distinction model answers), and annotated turn replay.
- **Installable PWA + Native Windows Desktop App**:
  - Full Web App Manifest + Service Worker for phone/desktop installation straight from Vercel.
  - Native Windows WebView2 wrapper in `desktop/` (`build-desktop.ps1` compiles `VivaSocrates.exe`).

## Tech Stack

- **Frontend**: React 18, Vite, Tailwind CSS, Framer Motion, HTML5 Canvas, Web Audio API, PWA
- **Backend**: Node.js, Express (Vercel Serverless Functions via `api/index.js`)
- **AI & Voice**: Google Gemini REST API (`gemini-2.5-flash`, `gemini-2.5-flash-preview-tts`) + Web Speech API

## Local Development

```bash
npm install
cp .env.example .env   # Optional: add GEMINI_API_KEY (or paste it in the Calibration modal)
npm run dev
```

- Frontend dev server: `http://localhost:5173`
- Express API server: `http://localhost:3001`

## Production Build & Deployment (Vercel)

```bash
npm run build
npm start
```

Deployed on Vercel using `vercel.json` (`/api/*` -> Express serverless function `api/index.js`, SPA routes -> `dist/index.html`). Set `GEMINI_API_KEY` in Vercel Project Environment Variables (or calibrate per-browser via the in-app **Calibration** modal).

## Windows Desktop App

```powershell
cd desktop
.\build-desktop.ps1 -Url "https://viva-socrates.vercel.app"
```
