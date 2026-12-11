import crypto from 'crypto';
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
    allowedHeaders: ['Content-Type', 'x-gemini-api-key', 'x-viva-passphrase', 'Authorization'],
  };
}

export function getRequiredAccessPhrase() {
  return String(process.env.ACCESS_PHRASE || 'Learning is fun').trim();
}

function normalizePhraseForCompare(val) {
  return String(val).trim().replace(/\s+/g, ' ').toLowerCase();
}

export function isValidAccessPhrase(candidate) {
  if (typeof candidate !== 'string') return false;
  const expected = normalizePhraseForCompare(getRequiredAccessPhrase());
  const actual = normalizePhraseForCompare(candidate);
  if (!expected || !actual) return false;
  const expectedHash = crypto.createHash('sha256').update(expected).digest();
  const actualHash = crypto.createHash('sha256').update(actual).digest();
  return crypto.timingSafeEqual(expectedHash, actualHash);
}

export function requireAccessPhrase(req, res, next) {
  if (req.method === 'OPTIONS') return next();
  const provided = req.header('x-viva-passphrase');
  if (!isValidAccessPhrase(provided)) {
    return res.status(401).json({
      error: 'Access phrase required.',
      code: 'ACCESS_LOCKED',
    });
  }
  return next();
}

function resolveValidatedTarget(rawLecturerId, rawSlideId) {
  if (rawLecturerId !== undefined && rawLecturerId !== null && typeof rawLecturerId !== 'string') {
    return { errorStatus: 400, error: 'lecturerId must be a string.', code: 'INVALID_SELECTION' };
  }
  if (rawSlideId !== undefined && rawSlideId !== null && typeof rawSlideId !== 'string') {
    return { errorStatus: 400, error: 'slideId must be a string.', code: 'INVALID_SELECTION' };
  }

  const lecturerId = typeof rawLecturerId === 'string' ? rawLecturerId.trim() : '';
  const slideId = typeof rawSlideId === 'string' ? rawSlideId.trim() : '';

  if (!lecturerId && !slideId) {
    return {
      errorStatus: 400,
      error: 'Please provide lecturerId and slideId (or "random") to start a viva.',
      code: 'MISSING_SELECTION',
    };
  }

  if (lecturerId && lecturerId !== 'random') {
    const lecturer = getLecturerById(lecturerId);
    if (!lecturer) {
      return {
        errorStatus: 404,
        error: `Lecturer "${lecturerId}" was not found in the MB II catalog.`,
        code: 'LECTURER_NOT_FOUND',
      };
    }
    if (slideId && slideId !== 'random') {
      const slide = (lecturer.slides || []).find((s) => s.id === slideId);
      if (!slide) {
        return {
          errorStatus: 404,
          error: `Slide "${slideId}" was not found for lecturer "${lecturerId}".`,
          code: 'SLIDE_NOT_FOUND',
        };
      }
      return { lecturer, slide };
    }
  }

  const resolved = resolveLecturerAndSlide(lecturerId || undefined, slideId || undefined);
  if (!resolved) {
    return {
      errorStatus: 404,
      error: 'Selected lecturer or slide deck was not found in the catalog.',
      code: 'SLIDE_NOT_FOUND',
    };
  }

  return resolved;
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

// 1. GET /api/health (PUBLIC — no access phrase required)
app.get('/api/health', async (req, res) => {
  const { lecturerCount, slideCount, externalExaminerCount, redFlagRuleCount } = getCatalogStats();
  const serverHasGeminiKey = Boolean(resolveApiKey(''));
  const clientKey = resolveApiKey(extractClientGeminiKey(req));
  const effectiveKey = clientKey || resolveApiKey('');

  const payload = {
    ok: true,
    passphraseRequired: true,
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

// 1b. POST /api/access/verify (PUBLIC — validates access passphrase without leaking expected phrase)
app.post('/api/access/verify', (req, res) => {
  const phrase = req.body && typeof req.body === 'object' ? req.body.phrase : '';
  if (isValidAccessPhrase(phrase)) {
    return res.status(200).json({ ok: true, unlocked: true });
  }
  return res.status(401).json({
    ok: false,
    unlocked: false,
    error: 'Incorrect access phrase.',
  });
});

// 2. GET /api/lecturers
app.get('/api/lecturers', requireAccessPhrase, (req, res) => {
  const { department, q } = req.query;
  const catalog = getCatalogSummary({ department, q });
  res.json(catalog);
});

// 2b. GET /api/external-examiners (supports ?department=)
app.get('/api/external-examiners', requireAccessPhrase, (req, res) => {
  const { department } = req.query;
  const externalExaminers = getExternalExaminersForDepartment(department);
  res.json({
    externalExaminers,
    total: externalExaminers.length,
    department: department ? String(department).trim().toLowerCase() : 'all',
  });
});

// 3. GET /api/lecturers/:id
app.get('/api/lecturers/:id', requireAccessPhrase, (req, res) => {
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
app.post('/api/viva/start', requireAccessPhrase, async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const {
      lecturerId,
      slideId,
      difficulty = 'normal',
      studentName,
      panelMode = null,
      externalExaminerId = null,
      essayDefense = false,
      essayId = null,
    } = body;

    const resolved = resolveValidatedTarget(lecturerId, slideId);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({
        error: resolved.error,
        code: resolved.code,
      });
    }

    const result = await startVivaSession({
      lecturer: resolved.lecturer,
      slide: resolved.slide,
      difficulty,
      studentName,
      panelMode,
      externalExaminerId: typeof externalExaminerId === 'string' ? externalExaminerId : null,
      essayDefense: Boolean(essayDefense),
      essayId: typeof essayId === 'string' ? essayId.trim() || null : null,
      apiKey: getEffectiveGeminiKey(req),
    });

    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

// 5. POST /api/viva/respond
app.post('/api/viva/respond', requireAccessPhrase, async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { sessionState, studentAnswer = '', responseTimeSec, requestedAction } = body;

    if (
      !sessionState ||
      typeof sessionState !== 'object' ||
      Array.isArray(sessionState) ||
      typeof sessionState.slideId !== 'string' ||
      !sessionState.slideId.trim()
    ) {
      return res.status(400).json({
        error: 'Valid sessionState with lecturerId and slideId is required.',
        code: 'INVALID_SESSION_STATE',
      });
    }

    const resolved = resolveValidatedTarget(sessionState.lecturerId, sessionState.slideId);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({
        error: resolved.error,
        code: resolved.code === 'SLIDE_NOT_FOUND' ? 'SESSION_TARGET_NOT_FOUND' : resolved.code,
      });
    }

    const externalExaminer =
      typeof sessionState.externalExaminerId === 'string' && sessionState.externalExaminerId.trim()
        ? getExternalExaminerById(sessionState.externalExaminerId)
        : null;

    const safeStudentAnswer = typeof studentAnswer === 'string' ? studentAnswer : '';
    const safeRequestedAction = typeof requestedAction === 'string' ? requestedAction : null;

    const result = await processVivaResponse({
      sessionState,
      lecturer: resolved.lecturer,
      slide: resolved.slide,
      externalExaminer,
      studentAnswer: safeStudentAnswer,
      responseTimeSec,
      requestedAction: safeRequestedAction,
      apiKey: getEffectiveGeminiKey(req),
    });

    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

// 6. POST /api/viva/debrief
app.post('/api/viva/debrief', requireAccessPhrase, async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { sessionState } = body;

    if (
      !sessionState ||
      typeof sessionState !== 'object' ||
      Array.isArray(sessionState) ||
      typeof sessionState.slideId !== 'string' ||
      !sessionState.slideId.trim()
    ) {
      return res.status(400).json({
        error: 'Valid sessionState is required to generate the Post-Viva Examiner Marking Sheet.',
        code: 'INVALID_SESSION_STATE',
      });
    }

    const resolved = resolveValidatedTarget(sessionState.lecturerId, sessionState.slideId);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({
        error: resolved.error,
        code: resolved.code === 'SLIDE_NOT_FOUND' ? 'SESSION_TARGET_NOT_FOUND' : resolved.code,
      });
    }

    const externalExaminer =
      typeof sessionState.externalExaminerId === 'string' && sessionState.externalExaminerId.trim()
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
app.post('/api/voice/speak', requireAccessPhrase, async (req, res) => {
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
app.post('/api/voice/transcribe', requireAccessPhrase, async (req, res) => {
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

// 8b. POST /api/viva/transcribe (gracefully returns { transcript: '' } if no Gemini key!)
app.post('/api/viva/transcribe', requireAccessPhrase, async (req, res) => {
  try {
    const {
      audioBase64,
      mimeType = 'audio/webm',
      apiKey: bodyApiKey = '',
      topicHint = '',
      medicalContext = '',
    } = req.body || {};
    const apiKey = resolveApiKey(bodyApiKey) || getEffectiveGeminiKey(req);

    if (!apiKey) {
      return res.status(200).json({
        transcript: '',
        confidence: 0,
        fallback: true,
      });
    }

    if (!audioBase64 || typeof audioBase64 !== 'string') {
      return res.status(400).json({
        transcript: '',
        error: 'Missing audioBase64 payload.',
        code: 'INVALID_AUDIO',
      });
    }

    const result = await transcribeMedicalAudio({
      apiKey,
      audioBase64,
      mimeType,
      medicalContext: topicHint || medicalContext || '',
    });

    return res.json({
      transcript: result.transcript || '',
      confidence: result.confidence ?? 0,
    });
  } catch (err) {
    console.warn('[viva-socrates transcribe fallback]', err?.message || err);
    return res.status(200).json({
      transcript: '',
      confidence: 0,
      fallback: true,
      reason: err?.code || 'TRANSCRIBE_FALLBACK',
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
