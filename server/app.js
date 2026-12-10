import express from 'express';
import cors from 'cors';
import {
  getCatalogStats,
  getCatalogSummary,
  getExternalExaminerById,
  getExternalExaminersForDepartment,
  getLecturerById,
  resolveLecturerAndSlide,
} from './engine/catalogLoader.js';
import {
  getDefaultModel,
  getDefaultTtsModel,
  resolveApiKey,
  synthesizeSpeech,
  transcribeMedicalAudio,
  verifyGeminiKey,
} from './engine/geminiClient.js';
import { processVivaResponse, startVivaSession } from './engine/socraticEngine.js';
import { generateDebriefReport } from './engine/debriefEngine.js';

const app = express();

app.disable('x-powered-by');

let cachedOriginsRaw = null;
let cachedAllowedOrigins = [];

function parseAllowedOrigins() {
  const raw = String(process.env.ALLOWED_ORIGINS || '').trim();
  if (raw !== cachedOriginsRaw) {
    cachedOriginsRaw = raw;
    cachedAllowedOrigins = raw
      ? raw
          .split(',')
          .map((item) => item.trim().replace(/\/+$/, ''))
          .filter(Boolean)
      : [];
  }
  return cachedAllowedOrigins;
}

export function buildCorsOptions() {
  const allowedList = parseAllowedOrigins();
  const allowAll = allowedList.length === 0 || allowedList.includes('*');

  return {
    origin: allowAll
      ? '*'
      : (origin, callback) => {
          if (!origin) return callback(null, true);
          const normalized = origin.replace(/\/+$/, '');
          return callback(null, allowedList.includes(normalized));
        },
    credentials: false,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'x-gemini-api-key', 'Authorization'],
  };
}

const corsMiddleware = cors((_req, callback) => {
  callback(null, buildCorsOptions());
});

app.use(corsMiddleware);
app.options('*', corsMiddleware);

app.use(express.json({ limit: '12mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

function extractClientGeminiKey(req) {
  return String(req.header('x-gemini-api-key') || '').trim();
}

function getEffectiveGeminiKey(req) {
  return resolveApiKey(extractClientGeminiKey(req));
}

// 1. GET /api/health
app.get('/api/health', async (req, res) => {
  const { lecturerCount, slideCount, externalExaminerCount, redFlagRuleCount } = getCatalogStats();
  const serverHasGeminiKey = Boolean(resolveApiKey(''));
  const clientKey = resolveApiKey(extractClientGeminiKey(req));
  const effectiveKey = clientKey || resolveApiKey('');

  const payload = {
    ok: true,
    serverHasGeminiKey,
    requestHasGeminiKey: Boolean(clientKey),
    geminiReady: Boolean(effectiveKey),
    lecturerCount,
    slideCount,
    externalExaminerCount,
    redFlagRuleCount,
    algorithmVersion: '2.0',
    model: getDefaultModel(),
    ttsModel: getDefaultTtsModel(),
    timestamp: new Date().toISOString(),
  };

  if (req.query.verifyKey === '1' || req.query.verifyKey === 'true') {
    payload.keyVerification = await verifyGeminiKey(effectiveKey);
  }

  res.json(payload);
});

// 2. GET /api/lecturers
app.get('/api/lecturers', (req, res) => {
  const { department, q } = req.query;
  const catalog = getCatalogSummary({ department, q });
  res.json(catalog);
});

// 2b. GET /api/external-examiners (supports ?department=)
app.get('/api/external-examiners', (req, res) => {
  const { department } = req.query;
  const externalExaminers = getExternalExaminersForDepartment(department);
  res.json({
    externalExaminers,
    total: externalExaminers.length,
    department: department ? String(department).trim().toLowerCase() : 'all',
  });
});

// 3. GET /api/lecturers/:id
app.get('/api/lecturers/:id', (req, res) => {
  const lecturer = getLecturerById(req.params.id);
  if (!lecturer) {
    return res.status(404).json({
      error: `Lecturer "${req.params.id}" was not found in the MB II catalog.`,
      code: 'LECTURER_NOT_FOUND',
    });
  }
  return res.json({ lecturer });
});

// 4. POST /api/viva/start
app.post('/api/viva/start', async (req, res, next) => {
  try {
    const {
      lecturerId,
      slideId,
      difficulty = 'normal',
      studentName,
      panelMode = null,
      externalExaminerId = null,
    } = req.body || {};

    if (!lecturerId && !slideId) {
      return res.status(400).json({
        error: 'Please provide lecturerId and slideId (or "random") to start a viva.',
        code: 'MISSING_SELECTION',
      });
    }

    const resolved = resolveLecturerAndSlide(lecturerId, slideId);
    if (!resolved) {
      return res.status(404).json({
        error: 'Selected lecturer or slide deck was not found in the catalog.',
        code: 'SLIDE_NOT_FOUND',
      });
    }

    const result = await startVivaSession({
      lecturer: resolved.lecturer,
      slide: resolved.slide,
      difficulty,
      studentName,
      panelMode,
      externalExaminerId,
      apiKey: getEffectiveGeminiKey(req),
    });

    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

// 5. POST /api/viva/respond
app.post('/api/viva/respond', async (req, res, next) => {
  try {
    const { sessionState, studentAnswer = '', responseTimeSec, requestedAction } = req.body || {};

    if (!sessionState || typeof sessionState !== 'object' || !sessionState.slideId) {
      return res.status(400).json({
        error: 'Valid sessionState with lecturerId and slideId is required.',
        code: 'INVALID_SESSION_STATE',
      });
    }

    const resolved = resolveLecturerAndSlide(sessionState.lecturerId, sessionState.slideId);
    if (!resolved) {
      return res.status(404).json({
        error: 'Lecturer or slide referenced by sessionState was not found.',
        code: 'SESSION_TARGET_NOT_FOUND',
      });
    }

    const externalExaminer = sessionState.externalExaminerId
      ? getExternalExaminerById(sessionState.externalExaminerId)
      : null;

    const result = await processVivaResponse({
      sessionState,
      lecturer: resolved.lecturer,
      slide: resolved.slide,
      externalExaminer,
      studentAnswer,
      responseTimeSec,
      requestedAction,
      apiKey: getEffectiveGeminiKey(req),
    });

    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

// 6. POST /api/viva/debrief
app.post('/api/viva/debrief', async (req, res, next) => {
  try {
    const { sessionState } = req.body || {};

    if (!sessionState || typeof sessionState !== 'object' || !sessionState.slideId) {
      return res.status(400).json({
        error: 'Valid sessionState is required to generate the Post-Viva Examiner Marking Sheet.',
        code: 'INVALID_SESSION_STATE',
      });
    }

    const resolved = resolveLecturerAndSlide(sessionState.lecturerId, sessionState.slideId);
    if (!resolved) {
      return res.status(404).json({
        error: 'Lecturer or slide referenced by sessionState was not found.',
        code: 'SESSION_TARGET_NOT_FOUND',
      });
    }

    const externalExaminer = sessionState.externalExaminerId
      ? getExternalExaminerById(sessionState.externalExaminerId)
      : null;

    const report = await generateDebriefReport({
      sessionState,
      lecturer: resolved.lecturer,
      slide: resolved.slide,
      externalExaminer,
      apiKey: getEffectiveGeminiKey(req),
    });

    return res.json(report);
  } catch (err) {
    return next(err);
  }
});

// 7. POST /api/voice/speak
app.post('/api/voice/speak', async (req, res) => {
  const { text, voiceName, toneDescription, difficulty } = req.body || {};
  if (!text || !String(text).trim()) {
    return res.status(400).json({
      error: 'Missing text to synthesize.',
      fallbackToBrowserTTS: true,
      reason: 'empty_text',
    });
  }

  const speechResult = await synthesizeSpeech({
    apiKey: getEffectiveGeminiKey(req),
    text,
    voiceName,
    toneDescription,
    difficulty,
  });

  if (speechResult.fallbackToBrowserTTS) {
    return res.json({
      fallbackToBrowserTTS: true,
      reason: speechResult.reason || 'tts_unavailable',
    });
  }

  return res.json({
    audioBase64: speechResult.audioBase64,
    mimeType: speechResult.mimeType || 'audio/wav',
    voiceName: speechResult.voiceName,
    fallbackToBrowserTTS: false,
  });
});

// 8. POST /api/voice/transcribe
app.post('/api/voice/transcribe', async (req, res) => {
  try {
    const { audioBase64, mimeType = 'audio/webm', medicalContext = '' } = req.body || {};
    const apiKey = getEffectiveGeminiKey(req);

    if (!apiKey) {
      return res.status(503).json({
        error:
          'No Gemini API key is configured for server-side medical audio transcription. Enter a key in Calibration or use live browser speech recognition.',
        code: 'NO_API_KEY',
      });
    }

    if (!audioBase64 || typeof audioBase64 !== 'string') {
      return res.status(400).json({
        error: 'Missing audioBase64 payload.',
        code: 'INVALID_AUDIO',
      });
    }

    const result = await transcribeMedicalAudio({
      apiKey,
      audioBase64,
      mimeType,
      medicalContext,
    });

    return res.json(result);
  } catch (err) {
    const status = Number.isInteger(err.status) ? err.status : 500;
    return res.status(status).json({
      error: err.message || 'Audio transcription failed.',
      code: err.code || 'TRANSCRIBE_ERROR',
    });
  }
});

// 404 for unknown API routes
app.use('/api', (req, res) => {
  res.status(404).json({
    error: `API route not found: ${req.method} ${req.originalUrl}`,
    code: 'ROUTE_NOT_FOUND',
  });
});

// Clean global JSON error handler
app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({
      error: 'Request payload too large (limit 12MB). Please record a shorter audio clip.',
      code: 'PAYLOAD_TOO_LARGE',
    });
  }
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      error: 'Malformed JSON request body.',
      code: 'BAD_JSON',
    });
  }

  console.error('[viva-socrates API error]', err?.message || err);
  const status = Number.isInteger(err?.status) ? err.status : 500;
  return res.status(status).json({
    error: err?.message || 'Internal server error',
    code: err?.code || 'INTERNAL_ERROR',
  });
});

export default app;
