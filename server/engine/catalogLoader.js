import fs from 'fs';

const DATA_URL = new URL('../data/lecturers.json', import.meta.url);

export const CANONICAL_DEPARTMENTS = [
  { id: 'chem-path', label: 'Chemical Pathology & Immunology', code: 'CHEM & IMM' },
  { id: 'haematology', label: 'Haematology', code: 'HAEM' },
  { id: 'histopathology', label: 'Histopathology', code: 'HISTO' },
  { id: 'mmp', label: 'Medical Microbiology & Parasitology', code: 'MMP' },
  { id: 'pharmacology', label: 'Pharmacology', code: 'PHARM' },
];

const DEPT_BY_ID = new Map(CANONICAL_DEPARTMENTS.map((d) => [d.id, d]));

let cachedMtimeMs = -1;
let cachedLecturers = [];
let warnedMissing = false;

function normalizeStringArray(val) {
  if (!Array.isArray(val)) return [];
  return val.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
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
  const initials = name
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
    slides,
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

export function getCatalogStats() {
  const lecturers = loadLecturers();
  const slideCount = lecturers.reduce((sum, l) => sum + (l.slides?.length || 0), 0);
  return {
    lecturerCount: lecturers.length,
    slideCount,
  };
}

export function getCatalogSummary({ department, q } = {}) {
  const allLecturers = loadLecturers();

  const deptCounts = new Map();
  for (const d of CANONICAL_DEPARTMENTS) {
    deptCounts.set(d.id, { ...d, lecturerCount: 0, slideCount: 0 });
  }

  for (const l of allLecturers) {
    if (!deptCounts.has(l.department)) {
      deptCounts.set(l.department, {
        id: l.department,
        label: l.departmentLabel,
        code: l.departmentCode,
        lecturerCount: 0,
        slideCount: 0,
      });
    }
    const entry = deptCounts.get(l.department);
    entry.lecturerCount += 1;
    entry.slideCount += l.slides.length;
  }

  let filtered = allLecturers;
  if (department && department !== 'all') {
    const targetDept = String(department).trim().toLowerCase();
    filtered = filtered.filter((l) => l.department === targetDept);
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
    departments: Array.from(deptCounts.values()),
    stats: {
      totalLecturers: allLecturers.length,
      totalSlides,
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
