'use strict';

const TOOL_DEFINITIONS = [
  {
    name: 'list_students',
    description:
      'Return the students accessible to the caller (self for teen, linked children for parent, assigned students for coach). ' +
      'Call this when you do not yet know a student_id or need to disambiguate a child by name. ' +
      'Returns an empty list when no permitted student matches the optional name filter.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: {
          type: 'string',
          description: 'Optional case-insensitive substring of the student name (e.g. "Ishaan" or "Aarav").',
        },
      },
      required: [],
    },
  },
  {
    name: 'get_roadmap',
    description:
      'Fetch a student’s personal goals and milestones (with status done | in_progress | not_started and due dates). ' +
      'Fails with not_found if a newly onboarded student does not have a roadmap yet, or forbidden if the caller cannot access that student.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        student_id: {
          type: 'string',
          description: 'Student ID such as "ST001". Resolve via list_students if unknown.',
        },
      },
      required: ['student_id'],
    },
  },
  {
    name: 'list_sessions',
    description:
      'List mentor 1-on-1 sessions for a student in chronological order (earliest start time first). ' +
      'Use status="upcoming" for scheduled future sessions, status="past" for sessions before now, or omit status to include all sessions (including cancelled ones). ' +
      'Internal staff notes are excluded; call this before reschedule_session to look up session_id and current start time.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        student_id: {
          type: 'string',
          description: 'Student ID such as "ST001".',
        },
        status: {
          type: 'string',
          enum: ['upcoming', 'past'],
          description: 'Optional time-window filter relative to current programme time.',
        },
      },
      required: ['student_id'],
    },
  },
  {
    name: 'get_progress',
    description:
      'Fetch dated coach progress notes for a student, ordered earliest-first. ' +
      'Supports optional inclusive from/to YYYY-MM-DD bounds; returns an empty list if nothing falls in range, or invalid_request if dates are malformed or inverted.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        student_id: {
          type: 'string',
          description: 'Student ID such as "ST012".',
        },
        from: {
          type: 'string',
          format: 'date',
          description: 'Optional inclusive start date (YYYY-MM-DD).',
        },
        to: {
          type: 'string',
          format: 'date',
          description: 'Optional inclusive end date (YYYY-MM-DD).',
        },
      },
      required: ['student_id'],
    },
  },
  {
    name: 'search_faqs',
    description:
      'Search Alcovia programme FAQs (session length, rescheduling rules, refunds, workshops, winter break, payments, support hours). ' +
      'Internal coach policies are filtered out for teen and parent callers, and superseded FAQ entries are resolved in favour of the latest updated_at date. ' +
      'Returns an empty list if no FAQ answers the query.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: {
          type: 'string',
          description: 'Question or keywords to match against programme FAQs.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'reschedule_session',
    description:
      'Move an upcoming scheduled session to a new date/time and persist the change for subsequent list_sessions calls. ' +
      'Refuses with forbidden if the caller cannot act for the student, or invalid_request if the session is cancelled/completed/past, ' +
      'the student is paused, fewer than 12 hours remain before the session, the target falls during winter break (2026-12-30 to 2027-01-03 IST) or in the past, ' +
      'the student has already rescheduled 3 times this month, or the target overlaps another session for the student or mentor.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        session_id: {
          type: 'string',
          description: 'Scheduled session ID (e.g. "S005").',
        },
        new_datetime: {
          type: 'string',
          format: 'date-time',
          description: 'Target start timestamp in ISO-8601 with explicit offset (e.g. "2026-12-28T17:30:00+05:30").',
        },
      },
      required: ['session_id', 'new_datetime'],
    },
  },
  {
    name: 'escalate_to_coach',
    description:
      'Create a follow-up task for the student’s assigned guidance coach (for mentor changes, programme pauses, billing requests, or concerns tools cannot handle directly). ' +
      'Routes automatically using the student’s assigned coach_id and logs the task.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        student_id: {
          type: 'string',
          description: 'Student ID such as "ST009".',
        },
        reason: {
          type: 'string',
          description: 'Short reason slug (e.g. "mentor_change", "programme_pause", "billing").',
        },
        summary: {
          type: 'string',
          description: 'Concise summary of the request, context, and preferences for the coach.',
        },
      },
      required: ['student_id', 'reason', 'summary'],
    },
  },
  {
    name: 'log_feedback',
    description:
      'Record student or parent feedback/complaints about workshops, sessions, or the programme. ' +
      'Use this for general feedback rather than tasks requiring coach intervention.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        student_id: {
          type: 'string',
          description: 'Student ID such as "ST010".',
        },
        text: {
          type: 'string',
          description: 'Verbatim or summarized feedback message.',
        },
      },
      required: ['student_id', 'text'],
    },
  },
];

module.exports = { TOOL_DEFINITIONS };
