'use strict';

const { ToolError } = require('./errors');

const VALID_ROLES = new Set(['teen', 'parent', 'coach']);

/**
 * Authenticates (caller_id, role) against the dataset and computes the exact
 * set of student IDs this caller is permitted to read or act for.
 */
function authenticateCaller(store, callerId, role) {
  if (typeof callerId !== 'string' || !callerId.trim()) {
    throw new ToolError('invalid_request', 'caller_id must be a non-empty string.');
  }
  if (typeof role !== 'string' || !VALID_ROLES.has(role)) {
    throw new ToolError(
      'invalid_request',
      "role must be one of 'teen', 'parent', or 'coach'."
    );
  }

  const normalizedCallerId = callerId.trim();

  if (role === 'teen') {
    const student = store.studentsById.get(normalizedCallerId);
    if (!student) {
      throw new ToolError(
        'forbidden',
        `Caller '${normalizedCallerId}' is not authorized as role 'teen'.`
      );
    }
    return {
      callerId: normalizedCallerId,
      role,
      allowedStudentIds: new Set([student.student_id]),
    };
  }

  if (role === 'parent') {
    const parent = store.parentsById.get(normalizedCallerId);
    if (!parent) {
      throw new ToolError(
        'forbidden',
        `Caller '${normalizedCallerId}' is not authorized as role 'parent'.`
      );
    }
    return {
      callerId: normalizedCallerId,
      role,
      allowedStudentIds: new Set(parent.student_ids),
    };
  }

  const coach = store.coachesById.get(normalizedCallerId);
  if (!coach) {
    throw new ToolError(
      'forbidden',
      `Caller '${normalizedCallerId}' is not authorized as role 'coach'.`
    );
  }
  return {
    callerId: normalizedCallerId,
    role,
    allowedStudentIds: new Set(coach.student_ids),
  };
}

/**
 * Enforces that the authenticated caller has access to `studentId`, checking
 * scope before existence so unauthorized callers cannot probe student IDs.
 */
function authorizeStudent(store, caller, studentId) {
  if (typeof studentId !== 'string' || !studentId.trim()) {
    throw new ToolError('invalid_request', 'student_id must be a non-empty string.');
  }
  const normalizedId = studentId.trim();
  if (!caller.allowedStudentIds.has(normalizedId)) {
    throw new ToolError(
      'forbidden',
      `Caller '${caller.callerId}' (${caller.role}) does not have access to student '${normalizedId}'.`
    );
  }
  const student = store.studentsById.get(normalizedId);
  if (!student) {
    throw new ToolError('not_found', `Student '${normalizedId}' was not found.`);
  }
  return student;
}

/**
 * Looks up a session and verifies the caller is authorized to act for its student.
 */
function authorizeSession(store, caller, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId.trim()) {
    throw new ToolError('invalid_request', 'session_id must be a non-empty string.');
  }
  const normalizedId = sessionId.trim();
  const session = store.sessionsById.get(normalizedId);
  if (!session) {
    throw new ToolError('not_found', `Session '${normalizedId}' was not found.`);
  }
  if (!caller.allowedStudentIds.has(session.student_id)) {
    throw new ToolError(
      'forbidden',
      `Caller '${caller.callerId}' (${caller.role}) does not have access to session '${normalizedId}'.`
    );
  }
  return session;
}

module.exports = {
  authenticateCaller,
  authorizeStudent,
  authorizeSession,
};
