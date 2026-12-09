# Viva Socrates — Windows Native Desktop App Wrapper

A lightweight, zero-dependency Windows GUI launcher (`VivaSocrates.exe`) that opens **Viva Socrates** in a dedicated chromeless Microsoft Edge / Chromium WebView desktop window with persistent microphone permissions, custom Obsidian & Brass icon, and automatic local server startup.

## Quick Build (Windows)

Requires only Windows built-in `.NET Framework 4.x` (`csc.exe`) and Microsoft Edge (preinstalled on Windows 10/11).

### Option A — Point to your deployed Vercel URL
```powershell
cd desktop
powershell -ExecutionPolicy Bypass -File .\build-desktop.ps1 -Url "https://viva-socrates.vercel.app" -CreateShortcut
```

### Option B — Local Standalone Mode (auto-starts `server/index.js`)
First build the frontend once (`npm.cmd run build` from the project root), then build the desktop launcher:
```powershell
cd desktop
powershell -ExecutionPolicy Bypass -File .\build-desktop.ps1 -CreateShortcut
```

## Runtime URL Priority
When `VivaSocrates.exe` launches, it resolves the target URL in this exact order:
1. CLI argument: `VivaSocrates.exe --url=https://your-site.vercel.app`
2. Environment variable: `VIVA_URL`
3. Sibling `desktop/viva-config.json`: `{ "url": "https://your-site.vercel.app" }`
4. Default local fallback: `http://localhost:3001` (automatically boots `../server/index.js` silently in the background if Node is installed and the server is not already listening)

## Microphone & Voice Notes
- `VivaSocrates.exe` stores its isolated browser profile in `desktop/profile/`.
- Approve microphone access once inside the app window and Windows/Edge will remember it permanently across all future viva sessions.
