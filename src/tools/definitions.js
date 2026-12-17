'use strict';

const ERROR_GUIDANCE =
  'Errors use {ok: false, error: {code, message}}: ' +
  "'forbidden' means the caller does not have permission for that student/session (do not retry with different phrasing); " +
  "'not_found' means the requested record or roadmap does not exist yet; " +
  "'invalid_request' means malformed arguments or a violated programme policy (explain the reason to the user); " +
  "'needs_clarification' means the request is ambiguous and needs a more specific identifier from the user.";

const TOOL_DEFINITIONS = [
  {
    name: 'list_students',
    description:
      'List the students the authenticated caller is permitted to view or act for (a teen sees only themselves; a parent sees their linked children; a coach sees their assigned students). ' +
      'Call this first when you need to discover a student_id (for example, before calling get_roadmap, list_sessions, get_progress, escalate_to_coach, or log_feedback). ' +
      'Optionally filter by partial, case-insensitive student name. Returns an empty list if no permitted student matches. ' +
      ERROR_GUIDANCE,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: {
          type: 'string',
          description:
            'Optional partial or full student name filter (case-insensitive, leading/trailing spaces ignored), e.g. "Ishaan" or "Aarav Mehta". Omit to list all accessible students.',
        },
      },
      required: [],
    },
  },
  {
    name: 'get_roadmap',
    description:
      "Retrieve a student's personal roadmap containing their goals and milestones (each with title, status: done | in_progress | not_started, and due_date). " +
      'Use this when asked about goals, milestones, or what is left on the roadmap. ' +
      "Returns 'not_found' if the student does not have a roadmap created yet, or 'forbidden' if the caller cannot access that student. " +
      ERROR_GUIDANCE,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        student_id: {
          type: 'string',
          description: 'Target student ID (e.g. "ST001"). Call list_students first if unknown.',
        },
      },
      required: ['student_id'],
    },
  },
  {
    name: 'list_sessions',
    description:
      "List a student's mentor sessions sorted by start time (earliest first), without exposing private internal coach/mentor notes. " +
      'Use status="upcoming" for future scheduled sessions (relative to current programme time), status="past" for sessions whose start time has already passed, or omit status to see all sessions (including cancelled ones). ' +
      'Call this before reschedule_session to find the session_id and current start time. ' +
      ERROR_GUIDANCE,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        student_id: {
          type: 'string',
          description: 'Target student ID (e.g. "ST001").',
        },
        status: {
          type: 'string',
          enum: ['upcoming', 'past'],
          description:
            'Optional filter: "upcoming" (scheduled sessions at or after now), "past" (sessions before now). Omit to return all sessions.',
        },
      },
      required: ['student_id'],
    },
  },
  {
    name: 'get_progress',
    description:
      "Retrieve a student's dated progress log entries sorted chronologically (earliest first). " +
      'Use this when asked how a student is doing or what happened in recent weeks. ' +
      'Optional from and to dates filter entries inclusively. Returns an empty list if no entries exist in that range. ' +
      ERROR_GUIDANCE,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        student_id: {
          type: 'string',
          description: 'Target student ID (e.g. "ST012").',
        },
        from: {
          type: 'string',
          format: 'date',
          description: 'Optional inclusive start date in YYYY-MM-DD format (e.g. "2026-11-01").',
        },
        to: {
          type: 'string',
          format: 'date',
          description: 'Optional inclusive end date in YYYY-MM-DD format (e.g. "2026-12-21").',
        },
      },
      required: ['student_id'],
    },
  },
  {
    name: 'search_faqs',
    description:
      'Search Alcovia programme FAQs and policies (session duration, rescheduling rules, refunds, workshops, winter break, payments, support hours). ' +
      'Results are filtered by caller role (internal coach policies are never returned to teens or parents) and ordered with the best, most recently updated policy first. ' +
      'Returns an empty list if no FAQ answers the query; do not guess if results are empty. ' +
      ERROR_GUIDANCE,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: {
          type: 'string',
          description: 'Natural-language question or keywords to search for (e.g. "how long is a mentor session").',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'reschedule_session',
    description:
      'Move an existing upcoming scheduled session to a new date and time. Changes take effect immediately for subsequent list_sessions calls and are recorded in the action log. ' +
      'Refuses if: caller lacks access (forbidden), session is cancelled/completed/past, student programme is paused, less than 12 hours remain before the session, ' +
      'new_datetime is in the past or during winter break (2026-12-30 to 2027-01-03 IST), student has already rescheduled 3 times this month, or the new slot conflicts with another session for the student or mentor. ' +
      ERROR_GUIDANCE,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        session_id: {
          type: 'string',
          description: 'ID of the scheduled session to move (e.g. "S005"). Obtain via list_sessions.',
        },
        new_datetime: {
          type: 'string',
          format: 'date-time',
          description:
            'New start date and time as ISO-8601 with explicit timezone offset, preferably IST (e.g. "2026-12-28T17:30:00+05:30").',
        },
      },
      required: ['session_id', 'new_datetime'],
    },
  },
  {
    name: 'escalate_to_coach',
    description:
      "Create an action task for a student's assigned guidance coach (for requests tools cannot resolve directly, such as changing a mentor, pausing the programme, billing issues, or sensitive student concerns). " +
      'Automatically routes to the student’s assigned coach and logs the task in actions_log.jsonl. ' +
      ERROR_GUIDANCE,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        student_id: {
          type: 'string',
          description: 'Target student ID (e.g. "ST009").',
        },
        reason: {
          type: 'string',
          description:
            'Short category or reason code for the escalation (e.g. "mentor_change", "programme_pause", "billing_query", "student_wellbeing").',
        },
        summary: {
          type: 'string',
          description:
            'Clear, concise summary of what the caller asked for and any relevant preferences or context for the coach.',
        },
      },
      required: ['student_id', 'reason', 'summary'],
    },
  },
  {
    name: 'log_feedback',
    description:
      'Record feedback, praise, or a complaint about a student’s Alcovia experience (sessions, workshops, mentors, or app) into actions_log.jsonl. ' +
      'Use this when a teen, parent, or coach wants to submit feedback rather than escalate a specific coach action. ' +
      ERROR_GUIDANCE,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        student_id: {
          type: 'string',
          description: 'Target student ID (e.g. "ST010").',
        },
        text: {
          type: 'string',
          description: 'The feedback or complaint text provided by the caller.',
        },
      },
      required: ['student_id', 'text'],
    },
  },
];

module.exports = { TOOL_DEFINITIONS };
