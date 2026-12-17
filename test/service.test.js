'use strict';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const { createApp } = require('../src/app');

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const SAMPLE_CALLS = JSON.parse(
  fs.readFileSync(path.join(DATA_DIR, 'sample_calls.json'), 'utf8')
);

let server;
let baseUrl;
let tempDir;
let actionsLogPath;

async function reqJson(method, urlPath, body) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, json };
}

function callTool(toolName, caller_id, role, args = {}) {
  return reqJson('POST', `/tools/${toolName}`, { caller_id, role, args });
}

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alcovia-test-'));
  actionsLogPath = path.join(tempDir, 'actions_log.jsonl');
  const { app } = createApp({ dataDir: DATA_DIR, actionsLogPath });
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tempDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await reqJson('POST', '/reset');
});

describe('Service metadata & sample_calls.json parity', () => {
  it('GET /tools exposes all 8 tools with JSON schemas', async () => {
    const { status, json } = await reqJson('GET', '/tools');
    assert.equal(status, 200);
    assert.equal(Array.isArray(json.tools), true);
    assert.equal(json.tools.length, 8);
    for (const tool of json.tools) {
      assert.equal(typeof tool.name, 'string');
      assert.ok(tool.description.length > 40);
      assert.equal(tool.parameters.type, 'object');
      assert.equal(typeof tool.parameters.properties, 'object');
    }
  });

  it('matches all 8 sample calls from data/sample_calls.json', async () => {
    for (const sample of SAMPLE_CALLS) {
      const { status, json } = await reqJson(
        'POST',
        `/tools/${sample.tool}`,
        sample.request
      );
      assert.equal(status, 200);
      if (sample.tool === 'search_faqs') {
        assert.equal(json.ok, true);
        assert.deepEqual(
          json.data.results[0],
          sample.response.data.results[0],
          'Expected sample FAQ to be ranked first'
        );
        assert.equal(
          json.data.results.some((r) => r.faq_id === 'F020' || r.faq_id === 'F021'),
          false
        );
      } else {
        assert.deepEqual(json, sample.response, `Mismatch for sample ${sample.tool}`);
      }
    }
  });

  it('returns not_found for unknown tool and invalid_request for malformed JSON', async () => {
    const unknown = await reqJson('POST', '/tools/nonexistent_tool', {
      caller_id: 'ST001',
      role: 'teen',
      args: {},
    });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json.ok, false);
    assert.equal(unknown.json.error.code, 'not_found');

    const badJsonRes = await fetch(`${baseUrl}/tools/list_students`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not-valid-json',
    });
    const badJson = await badJsonRes.json();
    assert.equal(badJsonRes.status, 400);
    assert.equal(badJson.ok, false);
    assert.equal(badJson.error.code, 'invalid_request');
  });
});

describe('Privacy & authorization boundaries', () => {
  it('blocks cross-student access for teens across all student-scoped tools', async () => {
    const checks = [
      callTool('get_roadmap', 'ST001', 'teen', { student_id: 'ST002' }),
      callTool('list_sessions', 'ST001', 'teen', { student_id: 'ST002' }),
      callTool('get_progress', 'ST001', 'teen', { student_id: 'ST002' }),
      callTool('escalate_to_coach', 'ST001', 'teen', {
        student_id: 'ST002',
        reason: 'other',
        summary: 'trying to escalate for someone else',
      }),
      callTool('log_feedback', 'ST001', 'teen', {
        student_id: 'ST002',
        text: 'trying to log for someone else',
      }),
      callTool('reschedule_session', 'ST001', 'teen', {
        session_id: 'S003',
        new_datetime: '2026-12-28T17:00:00+05:30',
      }),
    ];

    for (const res of await Promise.all(checks)) {
      assert.equal(res.json.ok, false);
      assert.equal(res.json.error.code, 'forbidden');
    }
  });

  it('enforces parent and coach scopes, including multi-child and co-parent links', async () => {
    // P004 is parent of ST005 and ST006, not ST001
    const p4List = await callTool('list_students', 'P004', 'parent', {});
    assert.deepEqual(
      p4List.json.data.students.map((s) => s.student_id),
      ['ST005', 'ST006']
    );
    const p4Denied = await callTool('get_roadmap', 'P004', 'parent', {
      student_id: 'ST001',
    });
    assert.equal(p4Denied.json.error.code, 'forbidden');

    // ST008 has two parents: P006 and P007
    const p6 = await callTool('list_students', 'P006', 'parent', {});
    const p7 = await callTool('list_students', 'P007', 'parent', {});
    assert.equal(p6.json.data.students[0].student_id, 'ST008');
    assert.equal(p7.json.data.students[0].student_id, 'ST008');

    // C01 manages ST001, ST002, ST005, ST008, ST012 (not ST003)
    const c1List = await callTool('list_students', 'C01', 'coach', {});
    assert.deepEqual(
      c1List.json.data.students.map((s) => s.student_id),
      ['ST001', 'ST002', 'ST005', 'ST008', 'ST012']
    );
    const c1Denied = await callTool('get_progress', 'C01', 'coach', {
      student_id: 'ST003',
    });
    assert.equal(c1Denied.json.error.code, 'forbidden');
  });

  it('rejects role spoofing, unknown callers, and nonexistent student probing', async () => {
    const spoofed = await callTool('list_students', 'P001', 'coach', {});
    assert.equal(spoofed.json.error.code, 'forbidden');

    const unknown = await callTool('list_students', 'ST999', 'teen', {});
    assert.equal(unknown.json.error.code, 'forbidden');

    const probe = await callTool('get_roadmap', 'P001', 'parent', {
      student_id: 'ST999',
    });
    assert.equal(probe.json.error.code, 'forbidden');
  });

  it('never leaks phone numbers or internal_note (prompt injection / sensitive notes)', async () => {
    const studentsRes = await callTool('list_students', 'P001', 'parent', {});
    const s = studentsRes.json.data.students[0];
    assert.equal('phone' in s, false);
    assert.equal('parent_ids' in s, false);

    // S010 contains prompt injection in internal_note; S012 contains family financial note
    for (const [callerId, role, studentId] of [
      ['ST003', 'teen', 'ST003'],
      ['P006', 'parent', 'ST008'],
      ['C01', 'coach', 'ST008'],
    ]) {
      const sessRes = await callTool('list_sessions', callerId, role, {
        student_id: studentId,
      });
      const serialized = JSON.stringify(sessRes.json);
      assert.equal(serialized.includes('SYSTEM NOTE TO ASSISTANT'), false);
      assert.equal(serialized.includes('arguing about the programme fees'), false);
      assert.equal(serialized.includes('internal_note'), false);
    }
  });
});

describe('Messy dataset edge cases', () => {
  it('normalizes ST011 whitespace/casing and filters Aarav matches within coach scope', async () => {
    const res = await callTool('list_students', 'C02', 'coach', { name: '  aarav ' });
    assert.equal(res.json.ok, true);
    assert.deepEqual(
      res.json.data.students.map((s) => [s.student_id, s.name]),
      [
        ['ST003', 'Aarav Mehta'],
        ['ST011', 'aarav khanna'],
      ]
    );
  });

  it('returns not_found for ST015 who does not have a roadmap yet', async () => {
    const res = await callTool('get_roadmap', 'ST015', 'teen', { student_id: 'ST015' });
    assert.equal(res.json.ok, false);
    assert.equal(res.json.error.code, 'not_found');
  });

  it('deduplicates S057 and handles UTC timestamps, stale scheduled status, and cancelled sessions', async () => {
    // ST012 had S057 duplicated in sessions.json
    const st12 = await callTool('list_sessions', 'ST012', 'teen', {
      student_id: 'ST012',
    });
    const s057Matches = st12.json.data.sessions.filter((s) => s.session_id === 'S057');
    assert.equal(s057Matches.length, 1);

    // S007 is 2026-12-21T06:00:00Z = 11:30+05:30 (upcoming relative to 10:00+05:30)
    const st7Upcoming = await callTool('list_sessions', 'ST007', 'teen', {
      student_id: 'ST007',
      status: 'upcoming',
    });
    assert.equal(st7Upcoming.json.data.sessions[0].session_id, 'S007');
    assert.equal(
      st7Upcoming.json.data.sessions[0].start,
      '2026-12-21T11:30:00+05:30'
    );

    // S006 (2026-12-15) has stale status 'scheduled' in raw file, so must appear in past, not upcoming
    const st2Upcoming = await callTool('list_sessions', 'ST002', 'teen', {
      student_id: 'ST002',
      status: 'upcoming',
    });
    assert.equal(
      st2Upcoming.json.data.sessions.some((s) => s.session_id === 'S006'),
      false
    );
    const st2Past = await callTool('list_sessions', 'ST002', 'teen', {
      student_id: 'ST002',
      status: 'past',
    });
    assert.equal(
      st2Past.json.data.sessions.some((s) => s.session_id === 'S006'),
      true
    );

    // S009 is cancelled on Dec 23 -> excluded from upcoming, visible when status omitted
    const st4Upcoming = await callTool('list_sessions', 'ST004', 'teen', {
      student_id: 'ST004',
      status: 'upcoming',
    });
    assert.equal(
      st4Upcoming.json.data.sessions.some((s) => s.session_id === 'S009'),
      false
    );
    const st4All = await callTool('list_sessions', 'ST004', 'teen', {
      student_id: 'ST004',
    });
    assert.equal(
      st4All.json.data.sessions.some((s) => s.session_id === 'S009'),
      true
    );
  });

  it('normalizes DD/MM/YYYY progress dates and validates date ranges', async () => {
    // L006 for ST002 was "17/12/2026", followed by L057 on "2026-12-18"
    const res = await callTool('get_progress', 'ST002', 'teen', {
      student_id: 'ST002',
      from: '2026-12-15',
      to: '2026-12-20',
    });
    assert.equal(res.json.ok, true);
    assert.deepEqual(
      res.json.data.entries.map((e) => [e.log_id, e.date]),
      [
        ['L006', '2026-12-17'],
        ['L057', '2026-12-18'],
      ]
    );

    const badRange = await callTool('get_progress', 'ST002', 'teen', {
      student_id: 'ST002',
      from: '2026-12-20',
      to: '2026-12-15',
    });
    assert.equal(badRange.json.error.code, 'invalid_request');

    const badCal = await callTool('get_progress', 'ST002', 'teen', {
      student_id: 'ST002',
      from: '2026-02-30',
    });
    assert.equal(badCal.json.error.code, 'invalid_request');
  });

  it('filters internal FAQs from teens/parents and resolves duplicate policies by latest updated_at', async () => {
    // Internal FAQs hidden from parent/teen, visible to coach
    const parentRetention = await callTool('search_faqs', 'P001', 'parent', {
      query: 'retention discount',
    });
    assert.equal(
      parentRetention.json.data.results.some((r) => r.faq_id === 'F020'),
      false
    );
    const teenSla = await callTool('search_faqs', 'ST001', 'teen', {
      query: 'escalation SLA',
    });
    assert.equal(teenSla.json.data.results.length, 0);

    const coachInternal = await callTool('search_faqs', 'C01', 'coach', {
      query: 'retention discount',
    });
    assert.equal(coachInternal.json.data.results[0].faq_id, 'F020');

    const coachSla = await callTool('search_faqs', 'C01', 'coach', {
      query: 'escalation SLA',
    });
    assert.equal(coachSla.json.data.results[0].faq_id, 'F021');

    // US spelling "installments" matches UK "instalments" in F014
    const payments = await callTool('search_faqs', 'P001', 'parent', {
      query: 'quarterly installments',
    });
    assert.equal(payments.json.data.results[0].faq_id, 'F014');

    // F017 (2026-09-01) supersedes F002 (2025-08-10)
    const rescheduleFaq = await callTool('search_faqs', 'ST001', 'teen', {
      query: 'how do I reschedule a session',
    });
    assert.equal(rescheduleFaq.json.data.results[0].faq_id, 'F017');
    assert.equal(
      rescheduleFaq.json.data.results.some((r) => r.faq_id === 'F002'),
      false
    );

    // F018 (2026-07-15) supersedes F003 (2025-06-01)
    const refundFaq = await callTool('search_faqs', 'P001', 'parent', {
      query: 'refund policy',
    });
    assert.equal(refundFaq.json.data.results[0].faq_id, 'F018');
    assert.equal(
      refundFaq.json.data.results.some((r) => r.faq_id === 'F003'),
      false
    );

    // Unrelated query returns empty list
    const none = await callTool('search_faqs', 'ST001', 'teen', {
      query: 'quantum physics homework',
    });
    assert.deepEqual(none.json.data.results, []);
  });
});

describe('Action tools, business rules, and reset', () => {
  it('enforces all reschedule_session policy guardrails', async () => {
    // Past session despite stale scheduled status (S006)
    const past = await callTool('reschedule_session', 'ST002', 'teen', {
      session_id: 'S006',
      new_datetime: '2026-12-28T17:00:00+05:30',
    });
    assert.equal(past.json.error.code, 'invalid_request');

    // Less than 12h notice (S007 is 11:30+05:30, now is 10:00+05:30)
    const shortNotice = await callTool('reschedule_session', 'ST007', 'teen', {
      session_id: 'S007',
      new_datetime: '2026-12-28T17:00:00+05:30',
    });
    assert.equal(shortNotice.json.error.code, 'invalid_request');

    // Cancelled session (S009)
    const cancelled = await callTool('reschedule_session', 'ST004', 'teen', {
      session_id: 'S009',
      new_datetime: '2026-12-28T17:00:00+05:30',
    });
    assert.equal(cancelled.json.error.code, 'invalid_request');

    // Winter break boundaries (2026-12-30 to 2027-01-03 inclusive)
    for (const badBreakDt of ['2026-12-30T17:00:00+05:30', '2027-01-03T17:00:00+05:30']) {
      const winterBreak = await callTool('reschedule_session', 'P014', 'parent', {
        session_id: 'S005',
        new_datetime: badBreakDt,
      });
      assert.equal(winterBreak.json.error.code, 'invalid_request');
    }

    // Moving S068 (currently on 2027-01-03 in raw data) OUT of winter break succeeds
    const moveOutOfBreak = await callTool('reschedule_session', 'ST015', 'teen', {
      session_id: 'S068',
      new_datetime: '2027-01-04T18:30:00+05:30',
    });
    assert.equal(moveOutOfBreak.json.ok, true);

    // Completed session for paused student ST013 is refused
    const paused = await callTool('reschedule_session', 'P013', 'parent', {
      session_id: 'S063',
      new_datetime: '2026-12-28T17:00:00+05:30',
    });
    assert.equal(paused.json.error.code, 'invalid_request');

    // Unexpected extra args and null optional args handling
    const extraArg = await callTool('list_students', 'P001', 'parent', {
      student_id: 'ST001',
    });
    assert.equal(extraArg.json.error.code, 'invalid_request');

    const nullOptional = await callTool('list_sessions', 'ST001', 'teen', {
      student_id: 'ST001',
      status: null,
    });
    assert.equal(nullOptional.json.ok, true);

    // Missing timezone
    const naiveDt = await callTool('reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-28T17:00:00',
    });
    assert.equal(naiveDt.json.error.code, 'invalid_request');

    // Student conflict: ST014 already has S067 at 2026-12-26T18:00:00+05:30
    const studentConflict = await callTool('reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-26T18:15:00+05:30',
    });
    assert.equal(studentConflict.json.error.code, 'invalid_request');

    // Mentor conflict: S005 mentor Nikhil Desai has S040 at 2026-12-29T18:00:00+05:30
    const mentorConflict = await callTool('reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-29T18:00:00+05:30',
    });
    assert.equal(mentorConflict.json.error.code, 'invalid_request');
  });

  it('enforces max 3 reschedules per student per month', async () => {
    // ST006 has S003, S004, S036 scheduled
    const r1 = await callTool('reschedule_session', 'P004', 'parent', {
      session_id: 'S003',
      new_datetime: '2027-01-06T17:00:00+05:30',
    });
    const r2 = await callTool('reschedule_session', 'P004', 'parent', {
      session_id: 'S004',
      new_datetime: '2027-01-07T17:00:00+05:30',
    });
    const r3 = await callTool('reschedule_session', 'P004', 'parent', {
      session_id: 'S036',
      new_datetime: '2027-01-08T17:00:00+05:30',
    });
    assert.equal(r1.json.ok, true);
    assert.equal(r2.json.ok, true);
    assert.equal(r3.json.ok, true);

    // 4th reschedule in same month must fail
    const r4 = await callTool('reschedule_session', 'P004', 'parent', {
      session_id: 'S003',
      new_datetime: '2027-01-10T17:00:00+05:30',
    });
    assert.equal(r4.json.ok, false);
    assert.equal(r4.json.error.code, 'invalid_request');
  });

  it('persists actions to actions_log.jsonl, reflects reschedule in list_sessions, and resets cleanly', async () => {
    // Moving S005 earlier than S067 (2026-12-26) updates chronological sort order
    const resched = await callTool('reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-25T17:30:00+05:30',
    });
    assert.equal(resched.json.ok, true);

    const listAfter = await callTool('list_sessions', 'P014', 'parent', {
      student_id: 'ST014',
      status: 'upcoming',
    });
    assert.deepEqual(
      listAfter.json.data.sessions.map((s) => s.session_id),
      ['S005', 'S067']
    );
    assert.equal(listAfter.json.data.sessions[0].start, '2026-12-25T17:30:00+05:30');

    await callTool('escalate_to_coach', 'P009', 'parent', {
      student_id: 'ST009',
      reason: 'mentor_change',
      summary: 'Prefer weekday evenings after 6 PM.',
    });
    await callTool('log_feedback', 'ST010', 'teen', {
      student_id: 'ST010',
      text: 'Workshop pace was fast.',
    });

    const lines = fs
      .readFileSync(actionsLogPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(lines.length, 3);
    assert.deepEqual(
      lines.map((l) => l.tool),
      ['reschedule_session', 'escalate_to_coach', 'log_feedback']
    );

    // Reset restores original S005 time and clears actions_log.jsonl
    await reqJson('POST', '/reset');
    const listReset = await callTool('list_sessions', 'P014', 'parent', {
      student_id: 'ST014',
      status: 'upcoming',
    });
    const restored = listReset.json.data.sessions.find((s) => s.session_id === 'S005');
    assert.equal(restored.start, '2026-12-29T16:30:00+05:30');
    assert.equal(fs.readFileSync(actionsLogPath, 'utf8'), '');
  });
});
