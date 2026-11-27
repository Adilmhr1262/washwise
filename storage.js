// WashWise data layer: storage, validation, status calculation.
// Pure functions only; no DOM access here so Node unit tests can import it.
export const STORAGE_KEY = 'washwise-v1';
export const CORRUPT_KEY = 'washwise-v1.corrupt';
export const DATA_VERSION = 1;

export const CATEGORIES = [
  'Shirts', 'T-shirts', 'Trousers', 'Jeans', 'Jackets',
  'Sweaters', 'Sportswear', 'Bedding', 'Towels', 'Other',
];

export const THEMES = ['light', 'dark', 'system'];

export function emptyData() {
  return { version: DATA_VERSION, items: [], history: [], settings: { theme: 'system' } };
}

export function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

// Local calendar date as YYYY-MM-DD. Never uses UTC, so no day shifts.
export function localDateString(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

export function isValidDateString(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

// Lexicographic comparison works for YYYY-MM-DD strings.
export function isFutureDate(dateStr, todayStr) {
  return dateStr > todayStr;
}

// Status is derived, never stored: 0 wears = Clean, below threshold = Worn,
// at or above threshold = Needs Washing.
export function computeStatus(item) {
  if (item.wearCount <= 0) return 'clean';
  if (item.wearCount >= item.threshold) return 'needs-washing';
  return 'worn';
}

export function wearRatio(item) {
  return item.threshold > 0 ? item.wearCount / item.threshold : 0;
}

export function statusLabel(status) {
  return { clean: 'Clean', worn: 'Worn', 'needs-washing': 'Needs Washing' }[status] || status;
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function isIntInRange(v, min, max) {
  return Number.isInteger(v) && v >= min && v <= max;
}

// Validate one clothing item. todayStr is a local YYYY-MM-DD string used to
// reject future dates. Returns { ok, errors, item } where item is the cleaned
// item when ok is true.
export function validateItem(raw, todayStr) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['Item must be an object.'], item: null };
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (name.length < 2 || name.length > 100) errors.push('Name must be 2-100 characters.');
  if (!CATEGORIES.includes(raw.category)) errors.push('Category is not one of the allowed categories.');
  const colour = raw.colour === undefined || raw.colour === null ? '' : String(raw.colour).trim();
  if (colour.length > 100) errors.push('Colour must be at most 100 characters.');
  if (!isIntInRange(raw.threshold, 1, 100)) errors.push('Washing threshold must be a whole number from 1 to 100.');
  if (!isIntInRange(raw.wearCount, 0, 100000)) errors.push('Wear count must be a non-negative whole number.');
  let lastWashed = null;
  if (raw.lastWashed !== undefined && raw.lastWashed !== null && raw.lastWashed !== '') {
    if (!isValidDateString(raw.lastWashed)) errors.push('Last washed date is not a valid date.');
    else if (isFutureDate(raw.lastWashed, todayStr)) errors.push('Last washed date cannot be in the future.');
    else lastWashed = raw.lastWashed;
  }
  let lastWorn = null;
  if (raw.lastWorn !== undefined && raw.lastWorn !== null && raw.lastWorn !== '') {
    const t = Date.parse(raw.lastWorn);
    if (Number.isNaN(t)) errors.push('Last worn time is not a valid date.');
    else lastWorn = new Date(t).toISOString();
  }
  const notes = raw.notes === undefined || raw.notes === null ? '' : String(raw.notes);
  if (notes.length > 500) errors.push('Notes must be at most 500 characters.');
  if (raw.createdAt !== undefined && raw.createdAt !== null && Number.isNaN(Date.parse(raw.createdAt))) {
    errors.push('Created date is not a valid date.');
  }
  if (raw.updatedAt !== undefined && raw.updatedAt !== null && Number.isNaN(Date.parse(raw.updatedAt))) {
    errors.push('Updated date is not a valid date.');
  }
  if (errors.length) return { ok: false, errors, item: null };
  const now = new Date().toISOString();
  return {
    ok: true,
    errors: [],
    item: {
      id: isNonEmptyString(raw.id) ? raw.id : newId(),
      name,
      category: raw.category,
      colour,
      threshold: raw.threshold,
      wearCount: raw.wearCount,
      lastWashed,
      lastWorn,
      notes,
      createdAt: raw.createdAt || now,
      updatedAt: raw.updatedAt || now,
    },
  };
}

export function validateHistoryEntry(raw, todayStr) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['History entry must be an object.'], entry: null };
  }
  if (!isNonEmptyString(raw.itemId)) errors.push('History entry needs an item id.');
  if (!isNonEmptyString(raw.itemName)) errors.push('History entry needs an item name.');
  if (!isValidDateString(raw.date)) errors.push('History entry date is not a valid date.');
  else if (isFutureDate(raw.date, todayStr)) errors.push('History entry date cannot be in the future.');
  if (!isIntInRange(raw.prevWearCount, 0, 100000)) errors.push('History entry wear count must be a non-negative whole number.');
  if (raw.washedAt !== undefined && raw.washedAt !== null && Number.isNaN(Date.parse(raw.washedAt))) {
    errors.push('History entry washed time is not a valid date.');
  }
  if (errors.length) return { ok: false, errors, entry: null };
  return {
    ok: true,
    errors: [],
    entry: {
      id: isNonEmptyString(raw.id) ? raw.id : newId(),
      itemId: raw.itemId,
      itemName: raw.itemName,
      date: raw.date,
      prevWearCount: raw.prevWearCount,
      washedAt: raw.washedAt || new Date().toISOString(),
    },
  };
}

// Validate a whole backup file before anything is replaced.
// Returns { ok, errors, data }.
export function validateBackup(parsed, todayStr) {
  const errors = [];
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, errors: ['Backup must be a JSON object.'], data: null };
  }
  if (parsed.version !== DATA_VERSION) errors.push('Backup version must be 1.');
  if (!Array.isArray(parsed.items)) errors.push('Backup items must be an array.');
  if (!Array.isArray(parsed.history)) errors.push('Backup history must be an array.');
  if (!parsed.settings || typeof parsed.settings !== 'object' || !THEMES.includes(parsed.settings.theme)) {
    errors.push('Backup theme must be light, dark or system.');
  }
  if (errors.length) return { ok: false, errors, data: null };
  const items = [];
  const seenItemIds = new Set();
  for (let i = 0; i < parsed.items.length; i++) {
    const r = validateItem(parsed.items[i], todayStr);
    if (!r.ok) return { ok: false, errors: ['Item ' + (i + 1) + ': ' + r.errors.join(' ')], data: null };
    if (seenItemIds.has(r.item.id)) return { ok: false, errors: ['Duplicate item id: ' + r.item.id], data: null };
    seenItemIds.add(r.item.id);
    items.push(r.item);
  }
  const history = [];
  const seenHistoryIds = new Set();
  for (let i = 0; i < parsed.history.length; i++) {
    const r = validateHistoryEntry(parsed.history[i], todayStr);
    if (!r.ok) return { ok: false, errors: ['History ' + (i + 1) + ': ' + r.errors.join(' ')], data: null };
    if (seenHistoryIds.has(r.entry.id)) return { ok: false, errors: ['Duplicate history id: ' + r.entry.id], data: null };
    seenHistoryIds.add(r.entry.id);
    history.push(r.entry);
  }
  return { ok: true, errors: [], data: { version: DATA_VERSION, items, history, settings: { theme: parsed.settings.theme } } };
}

// Store wrapper around a localStorage-like backend. Corrupt stored JSON is
// preserved under CORRUPT_KEY and the app starts empty instead of crashing.
// A throwing backend keeps an in-memory copy and reports storageOk false.
export function createStore(backend) {
  let memory = null;
  let storageOk = true;
  let corruptRaw = null;

  function readRaw() {
    try {
      return backend.getItem(STORAGE_KEY);
    } catch (e) {
      storageOk = false;
      return memory;
    }
  }

  function load(todayStr) {
    const raw = readRaw();
    if (raw === null || raw === undefined) return emptyData();
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      corruptRaw = raw;
      try { backend.setItem(CORRUPT_KEY, raw); } catch (e2) { /* keep going */ }
      return emptyData();
    }
    const checked = validateBackup(parsed, todayStr);
    if (!checked.ok) {
      corruptRaw = raw;
      try { backend.setItem(CORRUPT_KEY, raw); } catch (e2) { /* keep going */ }
      return emptyData();
    }
    return checked.data;
  }

  function save(data) {
    const raw = JSON.stringify(data);
    try {
      backend.setItem(STORAGE_KEY, raw);
      storageOk = true;
    } catch (e) {
      storageOk = false;
      memory = raw;
    }
  }

  function getCorruptRaw() {
    if (corruptRaw !== null) return corruptRaw;
    try { return backend.getItem(CORRUPT_KEY); } catch (e) { return null; }
  }

  function clearCorrupt() {
    corruptRaw = null;
    try { backend.removeItem(CORRUPT_KEY); } catch (e) { /* keep going */ }
  }

  function isStorageOk() { return storageOk; }
  function hasCorrupt() { return getCorruptRaw() !== null && getCorruptRaw() !== undefined; }

  return { load, save, getCorruptRaw, clearCorrupt, isStorageOk, hasCorrupt };
}

// Dashboard statistics, computed live from items.
export function computeStats(items) {
  let clean = 0, worn = 0, needsWashing = 0;
  for (const item of items) {
    const s = computeStatus(item);
    if (s === 'clean') clean++;
    else if (s === 'worn') worn++;
    else needsWashing++;
  }
  return { total: items.length, clean, worn, needsWashing };
}

// Items needing washing, most urgent first (highest wear ratio, then name).
export function needsWashingList(items) {
  return items
    .filter((i) => computeStatus(i) === 'needs-washing')
    .sort((a, b) => wearRatio(b) - wearRatio(a) || a.name.localeCompare(b.name));
}

// Recently worn items, most recent first.
export function recentlyWornList(items, limit = 5) {
  return items
    .filter((i) => i.lastWorn)
    .sort((a, b) => b.lastWorn.localeCompare(a.lastWorn))
    .slice(0, limit);
}

// Search matches name, colour and notes (case-insensitive, substring).
export function matchesSearch(item, query) {
  if (!query) return true;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [item.name, item.colour, item.notes].some(
    (v) => typeof v === 'string' && v.toLowerCase().includes(q),
  );
}

export function filterItems(items, { query = '', category = '', status = '' } = {}) {
  return items.filter((item) => {
    if (!matchesSearch(item, query)) return false;
    if (category && item.category !== category) return false;
    if (status && computeStatus(item) !== status) return false;
    return true;
  });
}

export function sortItems(items, mode) {
  const arr = [...items];
  if (mode === 'most-worn') return arr.sort((a, b) => b.wearCount - a.wearCount || a.name.localeCompare(b.name));
  if (mode === 'priority') {
    return arr.sort((a, b) => {
      const sa = computeStatus(a), sb = computeStatus(b);
      const rank = { 'needs-washing': 0, worn: 1, clean: 2 };
      if (rank[sa] !== rank[sb]) return rank[sa] - rank[sb];
      return wearRatio(b) - wearRatio(a) || a.name.localeCompare(b.name);
    });
  }
  if (mode === 'alphabetical') return arr.sort((a, b) => a.name.localeCompare(b.name));
  // recently-added default
  return arr.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.name.localeCompare(b.name));
}

// History newest first (by date, then washed time).
export function sortHistory(history) {
  return [...history].sort((a, b) =>
    b.date.localeCompare(a.date) || b.washedAt.localeCompare(a.washedAt));
}
