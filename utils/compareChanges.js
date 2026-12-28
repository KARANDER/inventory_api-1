/**
 * Helpers to compute field-level diffs and clean snapshots for Activity History & Undo.
 */

const SENSITIVE_FIELDS = new Set(['password', 'password_hash', 'token', 'jwt']);

const isEmptyVal = (v) => v === null || v === undefined || v === '';

const normalizeVal = (v) => {
  if (v instanceof Date) {
    return isNaN(v.getTime()) ? String(v) : v.toISOString();
  }
  return v;
};

const valuesEqual = (a, b) => {
  if (isEmptyVal(a) && isEmptyVal(b)) return true;
  if (a === b) return true;
  const na = normalizeVal(a);
  const nb = normalizeVal(b);
  if (na === nb) return true;

  if (typeof na === 'object' || typeof nb === 'object') {
    try {
      return JSON.stringify(na) === JSON.stringify(nb);
    } catch {
      return false;
    }
  }

  const sa = String(na).trim();
  const sb = String(nb).trim();
  if (sa === sb) return true;

  // Numeric equivalence e.g. "60.00" === "60" (only when both are pure numbers)
  if (/^-?\d+(\.\d+)?$/.test(sa) && /^-?\d+(\.\d+)?$/.test(sb)) {
    return parseFloat(sa) === parseFloat(sb);
  }
  return false;
};

const sanitizeRecord = (record, excludeFields = []) => {
  if (!record || typeof record !== 'object') return record;
  const excluded = new Set([...SENSITIVE_FIELDS, ...excludeFields]);
  const out = {};
  for (const [k, v] of Object.entries(record)) {
    if (excluded.has(k)) continue;
    out[k] = normalizeVal(v);
  }
  return out;
};

/**
 * Compare old and new values (supports scalars, arrays, and nested line items).
 * @returns {Object|null} { fieldName: { old, new } }
 */
const compareChanges = (oldValues, newValues, fieldsToTrack = null) => {
  if (!oldValues || !newValues) return null;

  const changes = {};
  const fields = fieldsToTrack || Object.keys(newValues);

  for (const field of fields) {
    if (SENSITIVE_FIELDS.has(field)) continue;
    const oldVal = oldValues[field];
    const newVal = newValues[field];

    if (oldVal === undefined && fieldsToTrack === null) continue;
    if (oldVal === undefined && !isEmptyVal(newVal)) {
      changes[field] = { old: null, new: normalizeVal(newVal) };
      continue;
    }
    if (valuesEqual(oldVal, newVal)) continue;

    changes[field] = {
      old: normalizeVal(oldVal),
      new: normalizeVal(newVal),
    };
  }

  return Object.keys(changes).length > 0 ? changes : null;
};

/**
 * Compare an array of old line items vs new line items (e.g., SI/PI items or cartons)
 * and return a human-readable + structured change entry.
 */
const compareArrayField = (oldArr = [], newArr = [], labelKey = 'item_code') => {
  const safeOld = Array.isArray(oldArr) ? oldArr : [];
  const safeNew = Array.isArray(newArr) ? newArr : [];
  if (valuesEqual(safeOld, safeNew)) return null;
  return {
    old: safeOld.map((r) => sanitizeRecord(r)),
    new: safeNew.map((r) => sanitizeRecord(r)),
    summary: `Before: ${safeOld.length} row(s), After: ${safeNew.length} row(s)`,
    labelKey,
  };
};

/**
 * Build a changes object for CREATE actions so Activity View shows all initial fields.
 */
const buildCreateSnapshot = (record, excludeFields = ['created_at', 'updated_at']) => {
  const clean = sanitizeRecord(record, excludeFields);
  if (!clean || typeof clean !== 'object') return null;
  const changes = {};
  for (const [k, v] of Object.entries(clean)) {
    if (isEmptyVal(v)) continue;
    changes[k] = { old: null, new: v };
  }
  return Object.keys(changes).length > 0 ? changes : null;
};

/**
 * Build a changes object for DELETE actions so Activity View shows deleted values.
 */
const buildDeleteSnapshot = (record, excludeFields = ['created_at', 'updated_at']) => {
  const clean = sanitizeRecord(record, excludeFields);
  if (!clean || typeof clean !== 'object') return null;
  const changes = {};
  for (const [k, v] of Object.entries(clean)) {
    if (isEmptyVal(v)) continue;
    changes[k] = { old: v, new: null };
  }
  return Object.keys(changes).length > 0 ? changes : null;
};

module.exports = {
  compareChanges,
  compareArrayField,
  buildCreateSnapshot,
  buildDeleteSnapshot,
  sanitizeRecord,
};
