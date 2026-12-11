const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

const VALID_TTS_VOICES = new Set([
  'Zephyr',
  'Puck',
  'Charon',
  'Kore',
  'Fenrir',
  'Leda',
  'Orus',
  'Aoede',
  'Callirrhoe',
  'Autonoe',
  'Enceladus',
  'Iapetus',
  'Umbriel',
  'Algieba',
  'Despina',
  'Erinome',
  'Algenib',
  'Rasalgethi',
  'Laomedeia',
  'Achernar',
  'Alnilam',
  'Schedar',
  'Gacrux',
  'Pulcherrima',
  'Achird',
  'Zubenelgenubi',
  'Vindemiatrix',
  'Sadachbia',
  'Sadaltager',
  'Sulafat',
]);

export function getDefaultModel() {
  return (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
}

export function getDefaultTtsModel() {
  return (process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts').trim();
}

export function resolveApiKey(headerKey) {
  const candidate = (headerKey || process.env.GEMINI_API_KEY || '').trim();
  if (!candidate || candidate.length < 10) return '';
  if (/^(your[_-]|paste|placeholder|none|null|undefined)/i.test(candidate)) return '';
  return candidate;
}

export function stripCodeFencesAndParseJSON(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('Empty model response');
  }

  let cleaned = rawText.trim();
  // Remove leading/trailing markdown code fences if present
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    // Attempt extracting outermost JSON object
    const startIdx = cleaned.indexOf('{');
    const endIdx = cleaned.lastIndexOf('}');
    if (startIdx !== -1 && endIdx > startIdx) {
      const slice = cleaned.slice(startIdx, endIdx + 1);
      return JSON.parse(slice);
    }
    throw new Error('Model response was not valid JSON');
  }
}

export function pcmToWavBuffer(
  pcmBuffer,
  { sampleRate = 24000, channels = 1, bitsPerSample = 16 } = {}
) {
  const dataLength = pcmBuffer.length;
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataLength, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // Subchunk1Size for PCM
  header.writeUInt16LE(1, 20); // AudioFormat: 1 = PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataLength, 40);

  return Buffer.concat([header, pcmBuffer]);
}

function parseSampleRateFromMime(mimeType) {
  if (!mimeType) return 24000;
  const match = String(mimeType).match(/rate=(\d+)/i);
  if (match) {
    const parsed = Number(match[1]);
    if (parsed >= 8000 && parsed <= 96000) return parsed;
  }
  return 24000;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function extractTextFromCandidates(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => typeof p?.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('\n')
    .trim();
}

export async function verifyGeminiKey(apiKey) {
  const key = resolveApiKey(apiKey);
  if (!key) return { valid: false, reason: 'missing_key' };

  const model = getDefaultModel();
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}?key=${encodeURIComponent(key)}`;

  try {
    const res = await fetchWithTimeout(url, { method: 'GET' }, 6000);
    if (res.ok) {
      return { valid: true, model };
    }
    const errBody = await res.json().catch(() => ({}));
    return {
      valid: false,
      status: res.status,
      reason: errBody?.error?.message || `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      valid: false,
      reason: err.name === 'AbortError' ? 'timeout' : err.message,
    };
  }
}

export async function generateStructuredSocraticJSON({
  apiKey,
  model = getDefaultModel(),
  systemInstruction,
  prompt,
  temperature = 0.65,
  maxOutputTokens = 1024,
  thinkingBudget = 0,
  timeoutMs = 18000,
}) {
  const key = resolveApiKey(apiKey);
  if (!key) {
    const err = new Error('No Gemini API key configured');
    err.code = 'NO_API_KEY';
    throw err;
  }

  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;

  const buildPayload = (includeThinkingConfig) => {
    const generationConfig = {
      responseMimeType: 'application/json',
      temperature,
      maxOutputTokens,
    };
    if (includeThinkingConfig && model.includes('2.5')) {
      generationConfig.thinkingConfig = { thinkingBudget };
    }
    return {
      systemInstruction: {
        parts: [{ text: systemInstruction }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: prompt }],
        },
      ],
      generationConfig,
    };
  };

  let res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildPayload(true)),
    },
    timeoutMs
  );

  // If thinkingConfig isn't accepted by a custom model, retry once cleanly without it
  if (res.status === 400 && model.includes('2.5')) {
    const previewErr = await res.text().catch(() => '');
    if (/thinking/i.test(previewErr)) {
      res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildPayload(false)),
        },
        timeoutMs
      );
    } else {
      throw new Error(`Gemini 400: ${previewErr.slice(0, 260)}`);
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const err = new Error(`Gemini API HTTP ${res.status}: ${errText.slice(0, 260)}`);
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  const rawText = extractTextFromCandidates(data);
  if (!rawText) {
    throw new Error('Gemini returned empty text candidates');
  }

  return stripCodeFencesAndParseJSON(rawText);
}

export async function synthesizeSpeech({
  apiKey,
  text,
  voiceName = 'Charon',
  toneDescription = '',
  difficulty = 'normal',
  model = getDefaultTtsModel(),
  timeoutMs = 9000,
}) {
  const key = resolveApiKey(apiKey);
  if (!key) {
    return { fallbackToBrowserTTS: true, reason: 'no_api_key' };
  }

  const cleanText = String(text || '')
    .replace(/[*_`#>-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanText) {
    return { fallbackToBrowserTTS: true, reason: 'empty_text' };
  }

  const resolvedVoice = VALID_TTS_VOICES.has(voiceName) ? voiceName : 'Charon';

  const difficultyCadence =
    difficulty === 'impossible'
      ? 'stern, razor-sharp, high-pressure distinction medical examiner tone with deliberate pauses'
      : difficulty === 'hard'
        ? 'crisp, probing, authoritative senior medical school examiner tone'
        : 'composed, warm yet scholarly university medical examiner tone';

  const extraTone = toneDescription
    ? `, ${String(toneDescription).replace(/[\r\n]+/g, ' ').trim().slice(0, 110)}`
    : '';

  const ttsPrompt = `Say in a ${difficultyCadence}${extraTone}: ${cleanText}`;
  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;

  try {
    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: ttsPrompt }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: resolvedVoice,
                },
              },
            },
          },
        }),
      },
      timeoutMs
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        fallbackToBrowserTTS: true,
        reason: `gemini_tts_http_${res.status}`,
        detail: errText.slice(0, 180),
      };
    }

    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const audioPart = parts.find((p) => p?.inlineData?.data);

    if (!audioPart?.inlineData?.data) {
      return { fallbackToBrowserTTS: true, reason: 'no_audio_data' };
    }

    const rawMime = String(audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000');
    const rawBuffer = Buffer.from(audioPart.inlineData.data, 'base64');

    if (rawBuffer.length < 64) {
      return { fallbackToBrowserTTS: true, reason: 'audio_too_short' };
    }

    const isAlreadyWav =
      rawBuffer.length >= 12 &&
      rawBuffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      rawBuffer.subarray(8, 12).toString('ascii') === 'WAVE';

    if (isAlreadyWav) {
      return {
        audioBase64: rawBuffer.toString('base64'),
        mimeType: 'audio/wav',
        voiceName: resolvedVoice,
        fallbackToBrowserTTS: false,
      };
    }

    const isPcm = /audio\/(l16|pcm|raw)/i.test(rawMime) || !/audio\/(mpeg|mp3|ogg|webm|mp4)/i.test(rawMime);
    if (isPcm) {
      const sampleRate = parseSampleRateFromMime(rawMime);
      const wavBuffer = pcmToWavBuffer(rawBuffer, {
        sampleRate,
        channels: 1,
        bitsPerSample: 16,
      });
      return {
        audioBase64: wavBuffer.toString('base64'),
        mimeType: 'audio/wav',
        voiceName: resolvedVoice,
        fallbackToBrowserTTS: false,
      };
    }

    return {
      audioBase64: rawBuffer.toString('base64'),
      mimeType: rawMime,
      voiceName: resolvedVoice,
      fallbackToBrowserTTS: false,
    };
  } catch (err) {
    return {
      fallbackToBrowserTTS: true,
      reason: err.name === 'AbortError' ? 'tts_timeout' : 'tts_network_error',
    };
  }
}

export async function transcribeMedicalAudio({
  apiKey,
  audioBase64,
  mimeType = 'audio/webm',
  medicalContext = '',
  model = getDefaultModel(),
  timeoutMs = 18000,
}) {
  const key = resolveApiKey(apiKey);
  if (!key) {
    const err = new Error(
      'Gemini API key is required for medical audio transcription. Configure your key in Calibration or use browser speech recognition.'
    );
    err.status = 503;
    err.code = 'NO_API_KEY';
    throw err;
  }

  if (!audioBase64 || typeof audioBase64 !== 'string') {
    const err = new Error('Missing audioBase64 payload');
    err.status = 400;
    err.code = 'INVALID_AUDIO';
    throw err;
  }

  // Strip optional data URI prefix
  let cleanBase64 = audioBase64.trim();
  let resolvedMime = String(mimeType || 'audio/webm').split(';')[0].trim();
  const dataUriMatch = cleanBase64.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUriMatch) {
    resolvedMime = dataUriMatch[1].trim();
    cleanBase64 = dataUriMatch[2].trim();
  }

  if (cleanBase64.length < 32) {
    const err = new Error('Audio recording is too short to transcribe');
    err.status = 400;
    err.code = 'AUDIO_TOO_SHORT';
    throw err;
  }

  const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;

  const prompt = [
    'You are an exact medical speech-to-text transcriber for a University of Ibadan (UCH) MBBS Part II oral examination spoken in Nigerian English / West African English.',
    'Transcribe the candidate audio verbatim into clean medical English.',
    'Accurately recognise Nigerian English pronunciation of medical, pharmacological, haematological, microbiological, histopathology, and chemical pathology terms (for example: bilirubin, haemophilia, propranolol, metformin, ototoxicity, nephrotoxicity, cirrhosis, megaloblastic, diazepam, HAART, NSAIDs, GABA-A, G6PD, APTT, HbA1c, HbSS, warfarin, furosemide, cyclophosphamide, rifampicin, isoniazid, ethambutol, phenytoin, vancomycin, gentamicin, salbutamol, ketoconazole, spironolactone, omeprazole, Schistosoma haematobium, Klebsiella, Auer rods, Reed-Sternberg, Ziehl-Neelsen, MacConkey, Winter\'s formula, FENa, t(9;22), t(15;17), anion gap).',
    'Do NOT answer the question, do NOT correct medical mistakes made by the speaker, and do NOT invent words if the audio is silent.',
    medicalContext ? `Examination topic context (use ONLY for spelling disambiguation): ${String(medicalContext).slice(0, 600)}` : '',
    'Return strict JSON: { "transcript": "<verbatim transcript or empty string>", "confidence": <number between 0.0 and 1.0> }',
  ]
    .filter(Boolean)
    .join('\n');

  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: resolvedMime,
                  data: cleanBase64,
                },
              },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
          maxOutputTokens: 512,
        },
      }),
    },
    timeoutMs
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const err = new Error(`Transcription service failed (HTTP ${res.status}): ${errText.slice(0, 200)}`);
    err.status = res.status >= 500 ? 502 : res.status;
    err.code = 'TRANSCRIBE_FAILED';
    throw err;
  }

  const data = await res.json();
  const rawText = extractTextFromCandidates(data);
  let parsed;
  try {
    parsed = stripCodeFencesAndParseJSON(rawText);
  } catch {
    parsed = { transcript: rawText.replace(/^["']|["']$/g, '').trim(), confidence: 0.72 };
  }

  const transcript = String(parsed?.transcript || '').trim();
  const rawConf = Number(parsed?.confidence);
  const confidence = Number.isFinite(rawConf) ? Math.min(1, Math.max(0, rawConf)) : transcript ? 0.85 : 0;

  return { transcript, confidence };
}
