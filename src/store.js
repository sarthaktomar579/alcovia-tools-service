'use strict';

const fs = require('fs');
const path = require('path');
const {
  parseIsoWithTimezone,
  formatIstIso,
  normalizeStoredDate,
} = require('./time');

function readJson(dataDir, filename) {
  const raw = fs.readFileSync(path.join(dataDir, filename), 'utf8');
  return JSON.parse(raw);
}

function normalizeName(name) {
  return String(name).trim().replace(/\s+/g, ' ');
}

class DataStore {
  /**
   * Loads synthetic operations data into memory and manages reset + action logging.
   */
  constructor({ dataDir, actionsLogPath }) {
    this.dataDir = dataDir;
    this.actionsLogPath = actionsLogPath;
    this.reset();
  }

  reset() {
    this.meta = readJson(this.dataDir, 'meta.json');
    this.nowMs = parseIsoWithTimezone(this.meta.now);
    if (this.nowMs === null) {
      throw new Error(`Invalid meta.now timestamp: ${this.meta.now}`);
    }

    const rawStudents = readJson(this.dataDir, 'students.json');
    this.students = rawStudents.map((s) => ({
      ...s,
      name: normalizeName(s.name),
      parent_ids: [...(s.parent_ids || [])],
    }));
    this.studentsById = new Map(this.students.map((s) => [s.student_id, s]));

    const rawParents = readJson(this.dataDir, 'parents.json');
    this.parents = rawParents.map((p) => ({
      ...p,
      name: normalizeName(p.name),
      student_ids: [...(p.student_ids || [])],
    }));
    this.parentsById = new Map(this.parents.map((p) => [p.parent_id, p]));

    const rawCoaches = readJson(this.dataDir, 'coaches.json');
    this.coaches = rawCoaches.map((c) => ({
      ...c,
      name: normalizeName(c.name),
      student_ids: [...(c.student_ids || [])],
    }));
    this.coachesById = new Map(this.coaches.map((c) => [c.coach_id, c]));

    const rawRoadmaps = readJson(this.dataDir, 'roadmaps.json');
    this.roadmapsByStudentId = new Map(
      rawRoadmaps.map((r) => [r.student_id, structuredClone(r)])
    );

    // Deduplicate sessions by session_id (e.g. S057 appears twice in sessions.json)
    // and normalize timestamps to +05:30 while preserving epoch milliseconds.
    const rawSessions = readJson(this.dataDir, 'sessions.json');
    this.sessions = [];
    this.sessionsById = new Map();
    for (const s of rawSessions) {
      if (this.sessionsById.has(s.session_id)) continue;
      const startMs = parseIsoWithTimezone(s.start);
      if (startMs === null) {
        throw new Error(`Invalid session start timestamp: ${s.session_id}`);
      }
      const normalized = {
        ...s,
        startMs,
        start: formatIstIso(startMs),
        summary_for_family: s.summary_for_family || null,
        internal_note: s.internal_note || null,
      };
      this.sessions.push(normalized);
      this.sessionsById.set(normalized.session_id, normalized);
    }

    const rawProgress = readJson(this.dataDir, 'progress_logs.json');
    this.progressLogs = rawProgress.map((p) => ({
      ...p,
      date: normalizeStoredDate(p.date),
    }));

    const rawFaqs = readJson(this.dataDir, 'faqs.json');
    this.faqs = rawFaqs.map((f) => ({ ...f }));

    this.rescheduleCountsByStudentMonth = new Map();
    this.taskCounter = 0;
    this.feedbackCounter = 0;

    fs.mkdirSync(path.dirname(this.actionsLogPath), { recursive: true });
    fs.writeFileSync(this.actionsLogPath, '', 'utf8');
  }

  nextTaskId() {
    this.taskCounter += 1;
    return `T-${String(this.taskCounter).padStart(4, '0')}`;
  }

  nextFeedbackId() {
    this.feedbackCounter += 1;
    return `FB-${String(this.feedbackCounter).padStart(4, '0')}`;
  }

  getRescheduleCount(studentId, yearMonth) {
    return this.rescheduleCountsByStudentMonth.get(`${studentId}:${yearMonth}`) || 0;
  }

  incrementRescheduleCount(studentId, yearMonth) {
    const key = `${studentId}:${yearMonth}`;
    this.rescheduleCountsByStudentMonth.set(key, this.getRescheduleCount(studentId, yearMonth) + 1);
  }

  appendActionLog(entry) {
    fs.appendFileSync(this.actionsLogPath, `${JSON.stringify(entry)}\n`, 'utf8');
  }
}

module.exports = { DataStore };
