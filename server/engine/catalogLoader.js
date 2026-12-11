import fs from 'fs';

const DATA_URL = new URL('../data/lecturers.json', import.meta.url);
const EXTERNAL_DATA_URL = new URL('../data/external-examiners.json', import.meta.url);
const UI_PAST_VIVA_URL = new URL('../data/ui-past-viva-bank.json', import.meta.url);

export const CANONICAL_DEPARTMENTS = [
  { id: 'chem-path', label: 'Chemical Pathology & Immunology', code: 'CHEM & IMM' },
  { id: 'haematology', label: 'Haematology', code: 'HAEM' },
  { id: 'histopathology', label: 'Histopathology', code: 'HISTO' },
  { id: 'mmp', label: 'Medical Microbiology & Parasitology', code: 'MMP' },
  { id: 'pharmacology', label: 'Pharmacology', code: 'PHARM' },
];

const DEPT_BY_ID = new Map(CANONICAL_DEPARTMENTS.map((d) => [d.id, d]));

const MALE_CONTRAST_VOICES = ['Algenib', 'Alnilam', 'Sadaltager', 'Rasalgethi', 'Iapetus', 'Fenrir', 'Orus', 'Charon'];
const FEMALE_CONTRAST_VOICES = ['Gacrux', 'Erinome', 'Despina', 'Callirrhoe', 'Vindemiatrix', 'Aoede', 'Leda', 'Kore'];

let cachedMtimeMs = -1;
let cachedLecturers = [];
let warnedMissing = false;

let cachedExternalMtimeMs = -1;
let cachedExternals = [];
let warnedExternalMissing = false;

let cachedUiBankMtimeMs = -1;
let cachedUiBank = null;
let warnedUiBankMissing = false;

function normalizeStringArray(val) {
  if (!Array.isArray(val)) return [];
  return val.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
}

function normalizeRedFlagRule(rawRule, dept, idx) {
  const r = rawRule && typeof rawRule === 'object' ? rawRule : {};
  const rawSeverity = String(r.severity || 'fatal').trim().toLowerCase();
  const severity = ['fatal', 'critical', 'major'].includes(rawSeverity) ? rawSeverity : 'fatal';
  return {
    id: String(r.id || `rf-${dept}-${idx + 1}`).trim(),
    label: String(r.label || 'Clinical Safety Violation').trim(),
    triggerPatterns: normalizeStringArray(r.triggerPatterns),
    counterQuestion: String(
      r.counterQuestion ||
        'Stop right there, Doctor. Re-examine the physiological consequence of what you just proposed — what harm follows immediately?'
    ).trim(),
    severity,
    correctionNote: String(r.correctionNote || '').trim(),
    matchType: r.matchType === 'omission' ? 'omission' : 'trigger',
    requiredSafetyConcept: normalizeStringArray(r.requiredSafetyConcept),
    department: dept,
  };
}

function normalizeSlide(rawSlide, lecturerId, index) {
  const s = rawSlide && typeof rawSlide === 'object' ? rawSlide : {};
  const id = String(s.id || `${lecturerId}-slide-${index + 1}`).trim();
  const rawLadder = s.socraticLadder && typeof s.socraticLadder === 'object' ? s.socraticLadder : {};
  const rawVignette = s.openingVignette && typeof s.openingVignette === 'object' ? s.openingVignette : {};
  const rawExhibit = s.exhibit && typeof s.exhibit === 'object' ? s.exhibit : {};

  const exhibitItems = Array.isArray(rawExhibit.items)
    ? rawExhibit.items
        .filter((it) => it && typeof it === 'object')
        .map((it) => ({
          label: String(it.label || 'Finding').trim(),
          value: String(it.value ?? 'N/A').trim(),
          flag: ['NORMAL', 'HIGH', 'LOW', 'CRITICAL', 'KEY'].includes(String(it.flag || '').toUpperCase())
            ? String(it.flag).toUpperCase()
            : 'KEY',
        }))
    : [];

  return {
    id,
    title: String(s.title || 'Untitled MB II Topic').trim(),
    sourceFile: String(s.sourceFile || 'UI MB II Core Lecture Slides').trim(),
    block: String(s.block || 'MB II Core').trim(),
    highYieldTag: String(s.highYieldTag || 'MB II Core').trim(),
    summary: String(s.summary || '').trim(),
    openingVignette: {
      normal: String(rawVignette.normal || '').trim(),
      hard: String(rawVignette.hard || rawVignette.normal || '').trim(),
      impossible: String(rawVignette.impossible || rawVignette.hard || rawVignette.normal || '').trim(),
    },
    exhibit: {
      type: String(rawExhibit.type || 'lab_panel').trim(),
      title: String(rawExhibit.title || s.title || 'Clinical Examination Exhibit').trim(),
      caption: String(rawExhibit.caption || '').trim(),
      items: exhibitItems,
    },
    coreFacts: normalizeStringArray(s.coreFacts),
    distinctionTraps: normalizeStringArray(s.distinctionTraps),
    socraticLadder: {
      clarifying: normalizeStringArray(rawLadder.clarifying),
      probing: normalizeStringArray(rawLadder.probing),
      connecting: normalizeStringArray(rawLadder.connecting),
      counter: normalizeStringArray(rawLadder.counter),
      hypothetical: normalizeStringArray(rawLadder.hypothetical),
    },
    keyFormulasOrCutoffs: normalizeStringArray(s.keyFormulasOrCutoffs),
    crossDisciplinaryPivot: String(s.crossDisciplinaryPivot || '').trim(),
    redFlagIds: normalizeStringArray(s.redFlagIds),
    redFlags: Array.isArray(s.redFlags)
      ? s.redFlags.map((rf, i) => normalizeRedFlagRule(rf, id, i))
      : [],
  };
}

function normalizeLecturer(rawLecturer, index) {
  const l = rawLecturer && typeof rawLecturer === 'object' ? rawLecturer : {};
  const id = String(l.id || `examiner-${index + 1}`).trim();
  const department = String(l.department || 'chem-path').trim().toLowerCase();
  const canonicalDept = DEPT_BY_ID.get(department);

  const rawVoice = l.voiceProfile && typeof l.voiceProfile === 'object' ? l.voiceProfile : {};
  const rawStyle = l.examinerStyle && typeof l.examinerStyle === 'object' ? l.examinerStyle : {};

  const slides = Array.isArray(l.slides)
    ? l.slides.map((sl, idx) => normalizeSlide(sl, id, idx))
    : [];

  const name = String(l.name || 'Senior MB II Examiner').trim();
  const initials =
    name
      .replace(/^(Prof\.|Dr\.|Senior Examiner)\s*/i, '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'UI';

  return {
    id,
    name,
    title: String(l.title || 'Consultant Examiner · UCH Ibadan').trim(),
    institution: String(l.institution || 'College of Medicine, University of Ibadan (UCH)').trim(),
    department,
    departmentLabel: String(l.departmentLabel || canonicalDept?.label || department).trim(),
    departmentCode: String(l.departmentCode || canonicalDept?.code || 'MBII').trim().toUpperCase(),
    monogram: String(l.monogram || initials).trim().toUpperCase().slice(0, 3),
    hallRoom: String(l.hallRoom || 'College of Medicine Viva Hall').trim(),
    anatomyMotif: String(l.anatomyMotif || 'heart').trim().toLowerCase(),
    voiceProfile: {
      gender: rawVoice.gender === 'female' ? 'female' : 'male',
      geminiVoice: String(rawVoice.geminiVoice || (rawVoice.gender === 'female' ? 'Kore' : 'Charon')).trim(),
      pitch: Number.isFinite(Number(rawVoice.pitch)) ? Number(rawVoice.pitch) : 0.96,
      rate: Number.isFinite(Number(rawVoice.rate)) ? Number(rawVoice.rate) : 0.98,
      toneDescription: String(
        rawVoice.toneDescription || 'Measured, authoritative Nigerian university clinical consultant.'
      ).trim(),
    },
    examinerStyle: {
      temperament: String(rawStyle.temperament || 'Incisive and methodical').trim(),
      strictness: Math.min(10, Math.max(1, Number(rawStyle.strictness) || 8)),
      signaturePhrases: normalizeStringArray(rawStyle.signaturePhrases),
      petPeeves: normalizeStringArray(rawStyle.petPeeves),
    },
    vivaStyle: String(l.vivaStyle || '').trim(),
    signatureQuirks: normalizeStringArray(l.signatureQuirks),
    slides,
  };
}

function normalizeExternalExaminer(rawExternal, index) {
  const e = rawExternal && typeof rawExternal === 'object' ? rawExternal : {};
  const id = String(e.id || `external-examiner-${index + 1}`).trim();
  const department = String(e.department || 'chem-path').trim().toLowerCase();
  const canonicalDept = DEPT_BY_ID.get(department);

  const rawVoice = e.voiceProfile && typeof e.voiceProfile === 'object' ? e.voiceProfile : {};
  const rawStyle = e.examinerStyle && typeof e.examinerStyle === 'object' ? e.examinerStyle : {};
  const rawHandoffs =
    rawStyle.handoffOpeners && typeof rawStyle.handoffOpeners === 'object' ? rawStyle.handoffOpeners : {};

  const name = String(e.name || 'Visiting External Examiner').trim();
  const shortName =
    String(e.shortName || '').trim() ||
    name.replace(/\s*\(.*?\)\s*/g, '').trim() ||
    'Visiting External';

  const initials =
    shortName
      .replace(/^(Prof\.|Dr\.)\s*/i, '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'EX';

  const gender = rawVoice.gender === 'female' ? 'female' : 'male';
  const defaultVoice = gender === 'female' ? 'Gacrux' : 'Algenib';

  return {
    id,
    isExternal: true,
    isArchetype: e.isArchetype !== false,
    name,
    shortName,
    title: String(e.title || `Visiting External Examiner · ${canonicalDept?.label || department}`).trim(),
    institution: String(e.institution || 'Visiting Federal College of Medicine').trim(),
    department,
    departmentLabel: String(e.departmentLabel || canonicalDept?.label || department).trim(),
    departmentCode: String(e.departmentCode || canonicalDept?.code || 'MBII').trim().toUpperCase(),
    monogram: String(e.monogram || initials).trim().toUpperCase().slice(0, 3),
    hallRoom: String(e.hallRoom || 'External Chair · MB II Oral Table').trim(),
    anatomyMotif: String(e.anatomyMotif || 'microscope').trim().toLowerCase(),
    voiceProfile: {
      gender,
      geminiVoice: String(rawVoice.geminiVoice || defaultVoice).trim(),
      pitch: Number.isFinite(Number(rawVoice.pitch)) ? Number(rawVoice.pitch) : gender === 'female' ? 0.99 : 0.87,
      rate: Number.isFinite(Number(rawVoice.rate)) ? Number(rawVoice.rate) : 0.94,
      toneDescription: String(
        rawVoice.toneDescription ||
          'Authoritative Nigerian visiting professor probing universal first principles and patient safety.'
      ).trim(),
    },
    examinerStyle: {
      temperament: String(rawStyle.temperament || 'First-Principles Sceptic').trim(),
      strictness: Math.min(10, Math.max(1, Number(rawStyle.strictness) || 9)),
      interventionStyle: String(rawStyle.interventionStyle || 'devil_advocate').trim(),
      signaturePhrases: normalizeStringArray(rawStyle.signaturePhrases),
      handoffOpeners: {
        escalate: normalizeStringArray(rawHandoffs.escalate),
        rescue: normalizeStringArray(rawHandoffs.rescue),
        redFlag: normalizeStringArray(rawHandoffs.redFlag),
        pivot: normalizeStringArray(rawHandoffs.pivot),
      },
      petPeeves: normalizeStringArray(rawStyle.petPeeves),
    },
    crossSchoolProbes: normalizeStringArray(e.crossSchoolProbes),
    redFlagRules: Array.isArray(e.redFlagRules)
      ? e.redFlagRules.map((rule, i) => normalizeRedFlagRule(rule, department, i))
      : [],
  };
}

export function loadLecturers({ forceReload = false } = {}) {
  try {
    const stat = fs.statSync(DATA_URL);
    if (!forceReload && cachedLecturers.length > 0 && stat.mtimeMs === cachedMtimeMs) {
      return cachedLecturers;
    }

    const raw = fs.readFileSync(DATA_URL, 'utf8');
    if (!raw || !raw.trim()) {
      return cachedLecturers;
    }

    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.lecturers)
        ? parsed.lecturers
        : [];

    if (list.length === 0) {
      return cachedLecturers;
    }

    cachedLecturers = list.map((item, idx) => normalizeLecturer(item, idx));
    cachedMtimeMs = stat.mtimeMs;
    warnedMissing = false;
    return cachedLecturers;
  } catch (err) {
    if (!warnedMissing) {
      console.warn(
        `[catalogLoader] Unable to read server/data/lecturers.json (${err.code || err.message}). Returning cached/empty catalog.`
      );
      warnedMissing = true;
    }
    return cachedLecturers;
  }
}

export function loadExternalExaminers({ forceReload = false } = {}) {
  try {
    const stat = fs.statSync(EXTERNAL_DATA_URL);
    if (!forceReload && cachedExternals.length > 0 && stat.mtimeMs === cachedExternalMtimeMs) {
      return cachedExternals;
    }

    const raw = fs.readFileSync(EXTERNAL_DATA_URL, 'utf8');
    if (!raw || !raw.trim()) {
      return cachedExternals;
    }

    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.externalExaminers)
        ? parsed.externalExaminers
        : [];

    if (list.length === 0) {
      return cachedExternals;
    }

    cachedExternals = list.map((item, idx) => normalizeExternalExaminer(item, idx));
    cachedExternalMtimeMs = stat.mtimeMs;
    warnedExternalMissing = false;
    return cachedExternals;
  } catch (err) {
    if (!warnedExternalMissing) {
      console.warn(
        `[catalogLoader] Unable to read server/data/external-examiners.json (${err.code || err.message}). Returning cached/empty external catalog.`
      );
      warnedExternalMissing = true;
    }
    return cachedExternals;
  }
}

export function getExternalExaminerById(externalId) {
  if (!externalId) return null;
  const target = String(externalId).trim().toLowerCase();
  const externals = loadExternalExaminers();
  return externals.find((e) => e.id.toLowerCase() === target) || null;
}

export function getExternalExaminersForDepartment(department) {
  const externals = loadExternalExaminers();
  if (!department || department === 'all') return externals;
  const target = String(department).trim().toLowerCase();
  return externals.filter((e) => e.department === target);
}

export function getDepartmentRedFlagRules(department, externalExaminer = null) {
  const targetDept = String(department || externalExaminer?.department || '').trim().toLowerCase();
  const rulesById = new Map();

  // Prefer active external examiner's tailored counterQuestions first
  if (externalExaminer && Array.isArray(externalExaminer.redFlagRules)) {
    for (const rule of externalExaminer.redFlagRules) {
      if (rule?.id && !rulesById.has(rule.id)) {
        rulesById.set(rule.id, rule);
      }
    }
  }

  // Merge all department rules from external-examiners.json
  const deptExternals = targetDept ? getExternalExaminersForDepartment(targetDept) : loadExternalExaminers();
  for (const ext of deptExternals) {
    for (const rule of ext.redFlagRules || []) {
      if (rule?.id && !rulesById.has(rule.id)) {
        rulesById.set(rule.id, rule);
      }
    }
  }

  return Array.from(rulesById.values());
}

export function pickExternalExaminerForDepartment(
  department,
  { internalLecturer = null, difficulty = 'hard', externalExaminerId = null } = {}
) {
  if (externalExaminerId) {
    const explicit = getExternalExaminerById(externalExaminerId);
    if (explicit) return explicit;
  }

  const deptPool = getExternalExaminersForDepartment(department);
  const pool = deptPool.length > 0 ? deptPool : loadExternalExaminers();
  if (pool.length === 0) return null;
  if (pool.length === 1) return pool[0];

  const internalVoice = internalLecturer?.voiceProfile?.geminiVoice || '';
  const internalGender = internalLecturer?.voiceProfile?.gender || '';
  const normDiff = String(difficulty || 'hard').trim().toLowerCase();

  const scored = pool.map((ext) => {
    let score = 0;
    if (internalVoice && ext.voiceProfile?.geminiVoice !== internalVoice) {
      score += 40;
    }
    if (internalGender && ext.voiceProfile?.gender !== internalGender) {
      score += 18;
    }
    const strict = Number(ext.examinerStyle?.strictness) || 8;
    if (normDiff === 'impossible') {
      score += strict * 2;
    } else if (normDiff === 'normal') {
      score += (11 - strict) * 2;
    } else {
      score += strict;
    }
    return { ext, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0].ext;
}

export function resolveContrastingVoiceProfile(externalExaminer, internalLecturer = null) {
  if (!externalExaminer?.voiceProfile) return null;
  const base = { ...externalExaminer.voiceProfile };
  if (!internalLecturer?.voiceProfile) return base;

  const intVoice = internalLecturer.voiceProfile.geminiVoice;
  const intPitch = Number(internalLecturer.voiceProfile.pitch) || 0.96;

  if (base.geminiVoice === intVoice) {
    const candidates = base.gender === 'female' ? FEMALE_CONTRAST_VOICES : MALE_CONTRAST_VOICES;
    const alt = candidates.find((v) => v !== intVoice);
    if (alt) base.geminiVoice = alt;
  }

  if (Math.abs((Number(base.pitch) || 0.94) - intPitch) < 0.04) {
    const offset = base.gender === 'female' ? 0.08 : -0.08;
    base.pitch = Math.round(Math.min(1.25, Math.max(0.75, intPitch + offset)) * 100) / 100;
  }

  return base;
}

export function getCatalogStats() {
  const lecturers = loadLecturers();
  const externals = loadExternalExaminers();
  const slideCount = lecturers.reduce((sum, l) => sum + (l.slides?.length || 0), 0);
  const uniqueRedFlagIds = new Set();
  for (const ext of externals) {
    for (const r of ext.redFlagRules || []) {
      if (r?.id) uniqueRedFlagIds.add(r.id);
    }
  }
  return {
    lecturerCount: lecturers.length,
    slideCount,
    externalExaminerCount: externals.length,
    redFlagRuleCount: uniqueRedFlagIds.size,
  };
}

export function getCatalogSummary({ department, q } = {}) {
  const allLecturers = loadLecturers();
  const allExternals = loadExternalExaminers();

  const deptCounts = new Map();
  for (const d of CANONICAL_DEPARTMENTS) {
    deptCounts.set(d.id, { ...d, lecturerCount: 0, slideCount: 0, externalExaminerCount: 0 });
  }

  for (const l of allLecturers) {
    if (!deptCounts.has(l.department)) {
      deptCounts.set(l.department, {
        id: l.department,
        label: l.departmentLabel,
        code: l.departmentCode,
        lecturerCount: 0,
        slideCount: 0,
        externalExaminerCount: 0,
      });
    }
    const entry = deptCounts.get(l.department);
    entry.lecturerCount += 1;
    entry.slideCount += l.slides.length;
  }

  for (const ext of allExternals) {
    if (deptCounts.has(ext.department)) {
      deptCounts.get(ext.department).externalExaminerCount += 1;
    }
  }

  let filtered = allLecturers;
  let filteredExternals = allExternals;
  if (department && department !== 'all') {
    const targetDept = String(department).trim().toLowerCase();
    filtered = filtered.filter((l) => l.department === targetDept);
    filteredExternals = filteredExternals.filter((e) => e.department === targetDept);
  }

  if (q && String(q).trim()) {
    const query = String(q).trim().toLowerCase();
    filtered = filtered.filter((l) => {
      if (
        l.name.toLowerCase().includes(query) ||
        l.title.toLowerCase().includes(query) ||
        l.departmentLabel.toLowerCase().includes(query)
      ) {
        return true;
      }
      return l.slides.some(
        (s) =>
          s.title.toLowerCase().includes(query) ||
          s.sourceFile.toLowerCase().includes(query) ||
          s.highYieldTag.toLowerCase().includes(query) ||
          s.summary.toLowerCase().includes(query)
      );
    });
  }

  const totalSlides = allLecturers.reduce((sum, l) => sum + l.slides.length, 0);

  return {
    lecturers: filtered,
    externalExaminers: filteredExternals,
    externalExaminerCount: allExternals.length,
    departments: Array.from(deptCounts.values()),
    stats: {
      totalLecturers: allLecturers.length,
      totalSlides,
      totalExternalExaminers: allExternals.length,
      externalExaminerCount: allExternals.length,
    },
  };
}

export function getLecturerById(lecturerId) {
  if (!lecturerId) return null;
  const target = String(lecturerId).trim().toLowerCase();
  const lecturers = loadLecturers();
  return lecturers.find((l) => l.id.toLowerCase() === target) || null;
}

export function resolveLecturerAndSlide(lecturerId, slideId) {
  const lecturers = loadLecturers();
  if (lecturers.length === 0) return null;

  if (lecturerId === 'random' || slideId === 'random') {
    const pool = lecturers.filter((l) => l.slides.length > 0);
    if (pool.length === 0) return null;
    const pickedLecturer =
      lecturerId && lecturerId !== 'random'
        ? pool.find((l) => l.id === lecturerId) || pool[Math.floor(Math.random() * pool.length)]
        : pool[Math.floor(Math.random() * pool.length)];
    const pickedSlide =
      pickedLecturer.slides[Math.floor(Math.random() * pickedLecturer.slides.length)];
    return { lecturer: pickedLecturer, slide: pickedSlide };
  }

  if (lecturerId) {
    const lecturer = lecturers.find((l) => l.id === lecturerId);
    if (lecturer) {
      if (slideId) {
        const slide = lecturer.slides.find((s) => s.id === slideId);
        if (slide) return { lecturer, slide };
      } else if (lecturer.slides.length > 0) {
        return { lecturer, slide: lecturer.slides[0] };
      }
    }
  }

  if (slideId) {
    for (const lecturer of lecturers) {
      const slide = lecturer.slides.find((s) => s.id === slideId);
      if (slide) return { lecturer, slide };
    }
  }

  return null;
}

export function loadUiPastVivaBank({ forceReload = false } = {}) {
  try {
    const stat = fs.statSync(UI_PAST_VIVA_URL);
    if (!forceReload && cachedUiBank && stat.mtimeMs === cachedUiBankMtimeMs) {
      return cachedUiBank;
    }
    const raw = fs.readFileSync(UI_PAST_VIVA_URL, 'utf8');
    if (!raw || !raw.trim()) return cachedUiBank || {};
    const parsed = JSON.parse(raw);
    cachedUiBank = parsed && typeof parsed === 'object' ? parsed : {};
    cachedUiBankMtimeMs = stat.mtimeMs;
    warnedUiBankMissing = false;
    return cachedUiBank;
  } catch (err) {
    if (!warnedUiBankMissing) {
      console.warn(
        `[catalogLoader] Unable to read server/data/ui-past-viva-bank.json (${err.code || err.message}).`
      );
      warnedUiBankMissing = true;
    }
    return cachedUiBank || {};
  }
}

export function getWrittenEssaysForDepartment(department) {
  const bank = loadUiPastVivaBank();
  const deptKey = String(department || '').trim().toLowerCase();
  const essays = bank?.writtenEssays2026?.[deptKey];
  return Array.isArray(essays) ? essays : [];
}

export function pickWrittenEssayForSlide(department, slide = null, essayId = null) {
  const essays = getWrittenEssaysForDepartment(department);
  if (essays.length === 0) return null;

  if (essayId) {
    const targetId = String(essayId).trim().toLowerCase();
    const direct = essays.find(
      (e) =>
        String(e.id || '').toLowerCase() === targetId ||
        String(e.code || '').toLowerCase() === targetId
    );
    if (direct) return direct;
  }

  if (slide) {
    const hay = [
      slide.title,
      slide.summary,
      slide.highYieldTag,
      ...(Array.isArray(slide.coreFacts) ? slide.coreFacts.slice(0, 3) : []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    let best = null;
    let bestScore = 0;
    for (const essay of essays) {
      const kws = Array.isArray(essay.topicKeywords) ? essay.topicKeywords : [];
      let score = 0;
      for (const kw of kws) {
        const cleanKw = String(kw || '').trim().toLowerCase();
        if (cleanKw && hay.includes(cleanKw)) {
          score += cleanKw.length >= 6 ? 2 : 1;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        best = essay;
      }
    }
    if (best) return best;
  }

  // Deterministic spread based on slide id hash so different slides pull varied 2026 questions
  const seed = String(slide?.id || department || 'ui2026');
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return essays[hash % essays.length];
}

export function getDistinctionBluffTrapsForDepartment(department) {
  const bank = loadUiPastVivaBank();
  const list = Array.isArray(bank?.distinctionBluffTraps) ? bank.distinctionBluffTraps : [];
  const deptKey = String(department || '').trim().toLowerCase();
  if (!deptKey) return list;
  return list.filter((t) => String(t.dept || '').trim().toLowerCase() === deptKey);
}

export function getGenericSideEffects() {
  const bank = loadUiPastVivaBank();
  return Array.isArray(bank?.genericSideEffects) ? bank.genericSideEffects : [];
}

export function getRapidFireDrugBaskets() {
  const bank = loadUiPastVivaBank();
  return Array.isArray(bank?.rapidFireDrugBaskets) ? bank.rapidFireDrugBaskets : [];
}

export function getHighYieldUiPattern(department) {
  const bank = loadUiPastVivaBank();
  const deptKey = String(department || '').trim().toLowerCase();
  return bank?.highYieldUiPatterns?.[deptKey] || null;
}
