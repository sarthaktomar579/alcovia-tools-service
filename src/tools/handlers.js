'use strict';

const { ToolError } = require('../errors');
const { authorizeStudent, authorizeSession } = require('../auth');
const {
  parseIsoWithTimezone,
  formatIstIso,
  getIstDateString,
  getIstYearMonth,
  validateIsoDateOnly,
} = require('../time');

const NOTICE_MS = 12 * 60 * 60 * 1000;
const MAX_RESCHEDULES_PER_MONTH = 3;
const WINTER_BREAK_START = '2026-12-30';
const WINTER_BREAK_END = '2027-01-03';

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'does',
  'for', 'from', 'get', 'how', 'i', 'if', 'in', 'is', 'it', 'me', 'my',
  'of', 'on', 'or', 'the', 'there', 'to', 'what', 'when', 'where', 'which',
  'who', 'why', 'will', 'with', 'you', 'your',
]);

function assertAllowedKeys(args, allowedKeys) {
  for (const key of Object.keys(args)) {
    if (!allowedKeys.includes(key)) {
      throw new ToolError('invalid_request', `Unexpected argument '${key}'.`);
    }
  }
}

function serializeSession(session) {
  return {
    session_id: session.session_id,
    student_id: session.student_id,
    type: session.type,
    mentor_name: session.mentor_name,
    start: session.start,
    duration_min: session.duration_min,
    status: session.status,
    summary: session.summary_for_family || null,
  };
}

function stemWord(w) {
  let s = w;
  if (s.length > 5 && s.endsWith('ing')) {
    s = s.slice(0, -3);
  } else if (s.length > 4 && s.endsWith('ed')) {
    s = s.slice(0, -2);
  } else if (s.length > 4 && s.endsWith('es')) {
    s = s.slice(0, -2);
  } else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) {
    s = s.slice(0, -1);
  }
  if (s.length > 4 && s.endsWith('e')) {
    s = s.slice(0, -1);
  }
  return s;
}

function tokenize(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((w) => !STOPWORDS.has(w))
    .map(stemWord)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

function listStudents(store, caller, args) {
  assertAllowedKeys(args, ['name']);

  let nameFilter = null;
  if (args.name !== undefined) {
    if (typeof args.name !== 'string' || !args.name.trim()) {
      throw new ToolError('invalid_request', 'name must be a non-empty string when provided.');
    }
    nameFilter = args.name.trim().replace(/\s+/g, ' ').toLowerCase();
  }

  const students = store.students
    .filter((s) => caller.allowedStudentIds.has(s.student_id))
    .filter((s) => !nameFilter || s.name.toLowerCase().includes(nameFilter))
    .sort((a, b) => a.student_id.localeCompare(b.student_id))
    .map((s) => ({
      student_id: s.student_id,
      name: s.name,
      grade: s.grade,
      coach_id: s.coach_id,
      status: s.status,
    }));

  return { students };
}

function getRoadmap(store, caller, args) {
  assertAllowedKeys(args, ['student_id']);
  const student = authorizeStudent(store, caller, args.student_id);

  const roadmap = store.roadmapsByStudentId.get(student.student_id);
  if (!roadmap) {
    throw new ToolError(
      'not_found',
      `No roadmap is available for student '${student.student_id}' yet.`
    );
  }
  return structuredClone(roadmap);
}

function listSessions(store, caller, args) {
  assertAllowedKeys(args, ['student_id', 'status']);
  const student = authorizeStudent(store, caller, args.student_id);

  let statusFilter = null;
  if (args.status !== undefined) {
    if (args.status !== 'upcoming' && args.status !== 'past') {
      throw new ToolError(
        'invalid_request',
        "status must be 'upcoming' or 'past' when provided."
      );
    }
    statusFilter = args.status;
  }

  const sessions = store.sessions
    .filter((s) => s.student_id === student.student_id)
    .filter((s) => {
      if (statusFilter === 'upcoming') {
        return s.startMs >= store.nowMs && s.status === 'scheduled';
      }
      if (statusFilter === 'past') {
        return s.startMs < store.nowMs;
      }
      return true;
    })
    .sort((a, b) => a.startMs - b.startMs)
    .map(serializeSession);

  return { sessions };
}

function getProgress(store, caller, args) {
  assertAllowedKeys(args, ['student_id', 'from', 'to']);
  const student = authorizeStudent(store, caller, args.student_id);

  let fromDate = null;
  let toDate = null;
  if (args.from !== undefined) {
    fromDate = validateIsoDateOnly(args.from);
    if (!fromDate) {
      throw new ToolError('invalid_request', "from must be a valid date in 'YYYY-MM-DD' format.");
    }
  }
  if (args.to !== undefined) {
    toDate = validateIsoDateOnly(args.to);
    if (!toDate) {
      throw new ToolError('invalid_request', "to must be a valid date in 'YYYY-MM-DD' format.");
    }
  }
  if (fromDate && toDate && fromDate > toDate) {
    throw new ToolError('invalid_request', "'from' date cannot be after 'to' date.");
  }

  const entries = store.progressLogs
    .filter((entry) => entry.student_id === student.student_id)
    .filter((entry) => (!fromDate || entry.date >= fromDate) && (!toDate || entry.date <= toDate))
    .sort((a, b) => a.date.localeCompare(b.date) || a.log_id.localeCompare(b.log_id))
    .map((entry) => ({
      log_id: entry.log_id,
      student_id: entry.student_id,
      date: entry.date,
      text: entry.text,
    }));

  return { entries };
}

function searchFaqs(store, caller, args) {
  assertAllowedKeys(args, ['query']);
  if (typeof args.query !== 'string' || !args.query.trim()) {
    throw new ToolError('invalid_request', 'query must be a non-empty string.');
  }

  const rawQuery = args.query.trim().toLowerCase();
  const queryTokens = [...new Set(tokenize(rawQuery))];

  // Enforce audience visibility: teens and parents never see internal FAQs.
  const visibleFaqs = store.faqs.filter(
    (faq) => caller.role === 'coach' || faq.audience !== 'internal'
  );

  // Deduplicate identical FAQ questions by keeping only the most recently updated entry,
  // preventing superseded policies (e.g. F002 vs F017, F003 vs F018) from conflicting.
  const latestByQuestion = new Map();
  for (const faq of visibleFaqs) {
    const key = faq.question.trim().toLowerCase();
    const existing = latestByQuestion.get(key);
    if (!existing || faq.updated_at > existing.updated_at) {
      latestByQuestion.set(key, faq);
    }
  }

  const scored = [];
  for (const faq of latestByQuestion.values()) {
    const qLower = faq.question.toLowerCase();
    const aLower = faq.answer.toLowerCase();
    const qTokens = new Set(tokenize(qLower));
    const aTokens = new Set(tokenize(`${aLower} ${faq.category || ''}`));

    let score = 0;
    if (qLower.includes(rawQuery)) score += 10;
    else if (aLower.includes(rawQuery)) score += 5;

    let matchedTokenCount = 0;
    for (const tok of queryTokens) {
      let matched = false;
      if (qTokens.has(tok)) {
        score += 3;
        matched = true;
      }
      if (aTokens.has(tok)) {
        score += 1;
        matched = true;
      }
      if (matched) matchedTokenCount += 1;
    }

    if (queryTokens.length > 0 && matchedTokenCount === queryTokens.length) {
      score += 4;
    }

    if (score >= 3 || (queryTokens.length === 1 && matchedTokenCount === 1)) {
      scored.push({ faq, score });
    }
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.faq.updated_at.localeCompare(a.faq.updated_at) ||
      a.faq.faq_id.localeCompare(b.faq.faq_id)
  );

  return {
    results: scored.map(({ faq }) => ({
      faq_id: faq.faq_id,
      question: faq.question,
      answer: faq.answer,
      updated_at: faq.updated_at,
    })),
  };
}

function sessionsOverlap(startA, durationA, startB, durationB) {
  const endA = startA + durationA * 60 * 1000;
  const endB = startB + durationB * 60 * 1000;
  return startA < endB && startB < endA;
}

function rescheduleSession(store, caller, args) {
  assertAllowedKeys(args, ['session_id', 'new_datetime']);
  const session = authorizeSession(store, caller, args.session_id);
  const student = store.studentsById.get(session.student_id);

  if (student && student.status === 'paused') {
    throw new ToolError(
      'invalid_request',
      `Cannot reschedule session '${session.session_id}' because student '${student.student_id}' is currently paused.`
    );
  }
  if (session.status === 'cancelled') {
    throw new ToolError('invalid_request', 'Cannot reschedule a cancelled session.');
  }
  if (session.status === 'completed' || session.startMs < store.nowMs) {
    throw new ToolError(
      'invalid_request',
      'Cannot reschedule a session that is completed or already in the past.'
    );
  }
  if (session.startMs - store.nowMs < NOTICE_MS) {
    throw new ToolError(
      'invalid_request',
      "Sessions require at least 12 hours' notice to reschedule."
    );
  }

  const newStartMs = parseIsoWithTimezone(args.new_datetime);
  if (newStartMs === null) {
    throw new ToolError(
      'invalid_request',
      "new_datetime must be a valid ISO-8601 datetime with an explicit timezone (e.g. '2026-12-28T17:30:00+05:30')."
    );
  }
  if (newStartMs <= store.nowMs) {
    throw new ToolError('invalid_request', 'new_datetime must be in the future.');
  }
  if (newStartMs === session.startMs) {
    throw new ToolError(
      'invalid_request',
      'new_datetime is the same as the current session time.'
    );
  }

  const istDate = getIstDateString(newStartMs);
  if (istDate >= WINTER_BREAK_START && istDate <= WINTER_BREAK_END) {
    throw new ToolError(
      'invalid_request',
      `Cannot reschedule into the winter break (${WINTER_BREAK_START} to ${WINTER_BREAK_END}).`
    );
  }

  const monthKey = getIstYearMonth(store.nowMs);
  if (store.getRescheduleCount(session.student_id, monthKey) >= MAX_RESCHEDULES_PER_MONTH) {
    throw new ToolError(
      'invalid_request',
      `Student '${session.student_id}' has reached the limit of ${MAX_RESCHEDULES_PER_MONTH} reschedules this month.`
    );
  }

  for (const other of store.sessions) {
    if (other.session_id === session.session_id || other.status === 'cancelled') continue;
    const sameStudentOrMentor =
      other.student_id === session.student_id || other.mentor_id === session.mentor_id;
    if (
      sameStudentOrMentor &&
      sessionsOverlap(newStartMs, session.duration_min, other.startMs, other.duration_min)
    ) {
      throw new ToolError(
        'invalid_request',
        `The requested time conflicts with existing session '${other.session_id}'.`
      );
    }
  }

  const oldStart = session.start;
  const newStart = formatIstIso(newStartMs);
  session.startMs = newStartMs;
  session.start = newStart;
  store.incrementRescheduleCount(session.student_id, monthKey);

  store.appendActionLog({
    tool: 'reschedule_session',
    timestamp: store.meta.now,
    caller_id: caller.callerId,
    role: caller.role,
    session_id: session.session_id,
    student_id: session.student_id,
    old_start: oldStart,
    new_start: newStart,
  });

  return { session: serializeSession(session) };
}

function escalateToCoach(store, caller, args) {
  assertAllowedKeys(args, ['student_id', 'reason', 'summary']);
  const student = authorizeStudent(store, caller, args.student_id);

  if (typeof args.reason !== 'string' || !args.reason.trim()) {
    throw new ToolError('invalid_request', 'reason must be a non-empty string.');
  }
  if (typeof args.summary !== 'string' || !args.summary.trim()) {
    throw new ToolError('invalid_request', 'summary must be a non-empty string.');
  }

  const taskId = store.nextTaskId();
  const reason = args.reason.trim();
  const summary = args.summary.trim();

  store.appendActionLog({
    tool: 'escalate_to_coach',
    timestamp: store.meta.now,
    caller_id: caller.callerId,
    role: caller.role,
    task_id: taskId,
    student_id: student.student_id,
    coach_id: student.coach_id,
    reason,
    summary,
  });

  return {
    task: {
      task_id: taskId,
      student_id: student.student_id,
      coach_id: student.coach_id,
      reason,
    },
  };
}

function logFeedback(store, caller, args) {
  assertAllowedKeys(args, ['student_id', 'text']);
  const student = authorizeStudent(store, caller, args.student_id);

  if (typeof args.text !== 'string' || !args.text.trim()) {
    throw new ToolError('invalid_request', 'text must be a non-empty string.');
  }

  const feedbackId = store.nextFeedbackId();
  const text = args.text.trim();

  store.appendActionLog({
    tool: 'log_feedback',
    timestamp: store.meta.now,
    caller_id: caller.callerId,
    role: caller.role,
    feedback_id: feedbackId,
    student_id: student.student_id,
    text,
  });

  return {
    feedback: {
      feedback_id: feedbackId,
      student_id: student.student_id,
    },
  };
}

const TOOL_HANDLERS = {
  list_students: listStudents,
  get_roadmap: getRoadmap,
  list_sessions: listSessions,
  get_progress: getProgress,
  search_faqs: searchFaqs,
  reschedule_session: rescheduleSession,
  escalate_to_coach: escalateToCoach,
  log_feedback: logFeedback,
};

module.exports = { TOOL_HANDLERS };
