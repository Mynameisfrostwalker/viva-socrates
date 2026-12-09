import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import app from './app.js';
import { getCatalogStats } from './engine/catalogLoader.js';
import { getDefaultModel, resolveApiKey } from './engine/geminiClient.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 3001);

// In standalone production mode (`npm start`), serve built Vite assets if dist/ exists
if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  app.use(express.static(DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    return res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

const server = app.listen(PORT, HOST, () => {
  const { lecturerCount, slideCount } = getCatalogStats();
  const hasKey = Boolean(resolveApiKey(''));
  console.log(
    `[viva-socrates] Examination API ready on http://${HOST}:${PORT} | ` +
      `${lecturerCount} consultants, ${slideCount} slide decks | ` +
      `Gemini: ${hasKey ? getDefaultModel() : 'offline Socratic engine (BYOK ready)'}`
  );
});

server.on('error', (err) => {
  console.error(`[viva-socrates] Server failed to bind ${HOST}:${PORT}:`, err.message);
  process.exit(1);
});

let shuttingDown = false;
function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[viva-socrates] Received ${signal}; closing HTTP server gracefully...`);
  const forceTimer = setTimeout(() => {
    console.warn('[viva-socrates] Forced shutdown after 8s timeout.');
    process.exit(1);
  }, 8000);
  forceTimer.unref();

  server.close((err) => {
    clearTimeout(forceTimer);
    if (err) {
      console.error('[viva-socrates] Error while closing server:', err.message);
      process.exit(1);
    }
    process.exit(0);
  });
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
