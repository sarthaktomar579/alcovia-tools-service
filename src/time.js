'use strict';

const IST_OFFSET_MINUTES = 330; // +05:30
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60 * 1000;

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Validates that year/month/day represent a real calendar date (no Feb 30 / Apr 31 rollover).
 */
function isValidCalendarDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Parses a strict ISO-8601 datetime string that includes an explicit timezone ('Z' or '±HH:MM').
 * Returns epoch milliseconds, or null if invalid.
 */
function parseIsoWithTimezone(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(
      trimmed
    );
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const tz = match[7];

  if (!isValidCalendarDate(year, month, day)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;

  if (tz !== 'Z') {
    const tzSign = tz[0] === '+' ? 1 : -1;
    const tzHours = Number(tz.slice(1, 3));
    const tzMins = Number(tz.slice(4, 6));
    if (tzHours > 23 || tzMins > 59) return null;
    const offsetMs = tzSign * (tzHours * 60 + tzMins) * 60 * 1000;
    return Date.UTC(year, month - 1, day, hour, minute, second) - offsetMs;
  }

  return Date.UTC(year, month - 1, day, hour, minute, second);
}

/**
 * Formats epoch milliseconds into an ISO-8601 timestamp in Asia/Kolkata (+05:30).
 */
function formatIstIso(ms) {
  const ist = new Date(ms + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = pad2(ist.getUTCMonth() + 1);
  const day = pad2(ist.getUTCDate());
  const hour = pad2(ist.getUTCHours());
  const minute = pad2(ist.getUTCMinutes());
  const second = pad2(ist.getUTCSeconds());
  return `${year}-${month}-${day}T${hour}:${minute}:${second}+05:30`;
}

/**
 * Returns YYYY-MM-DD in Asia/Kolkata (+05:30) for the given epoch milliseconds.
 */
function getIstDateString(ms) {
  const ist = new Date(ms + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${pad2(ist.getUTCMonth() + 1)}-${pad2(
    ist.getUTCDate()
  )}`;
}

/**
 * Returns YYYY-MM in Asia/Kolkata (+05:30) for the given epoch milliseconds.
 */
function getIstYearMonth(ms) {
  return getIstDateString(ms).slice(0, 7);
}

/**
 * Validates a strict YYYY-MM-DD date string. Returns the normalized string or null.
 */
function validateIsoDateOnly(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) return null;
  return trimmed;
}

/**
 * Normalizes stored date strings from messy data (supports YYYY-MM-DD and DD/MM/YYYY).
 */
function normalizeStoredDate(value) {
  const iso = validateIsoDateOnly(value);
  if (iso) return iso;

  if (typeof value === 'string') {
    const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
    if (dmy) {
      const day = Number(dmy[1]);
      const month = Number(dmy[2]);
      const year = Number(dmy[3]);
      if (isValidCalendarDate(year, month, day)) {
        return `${year}-${pad2(month)}-${pad2(day)}`;
      }
    }
  }
  throw new Error(`Unrecognized date format in dataset: ${value}`);
}

module.exports = {
  parseIsoWithTimezone,
  formatIstIso,
  getIstDateString,
  getIstYearMonth,
  validateIsoDateOnly,
  normalizeStoredDate,
};
