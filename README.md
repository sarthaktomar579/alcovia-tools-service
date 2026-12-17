# Alcovia Assistant Tool Layer

HTTP service exposing Alcovia's eight assistant tools, built with Node.js and Express.

## Running & Testing

Requires Node.js >= 18.

```bash
npm install
npm start   # listens on http://localhost:8000 (override via PORT)
npm test    # runs test/service.test.js against an ephemeral port
```

Endpoints:
- `GET /tools` — Tool definitions and JSON Schemas for model consumption.
- `POST /tools/<tool_name>` — Execute a tool under caller identity `{ caller_id, role, args }`.
- `POST /reset` — Reload clean state from `data/*.json` and truncate `actions_log.jsonl`.

## What Was Messy in `data/`

- **Clock & timezones:** `meta.json` pins `now` to `2026-12-21T10:00:00+05:30` (`Asia/Kolkata`). Two sessions (`S007`, `S008`) are stored in UTC (`Z`) instead of `+05:30`; `S007` (`06:00Z` = `11:30 IST`) is only 90 minutes after `now`.
- **Stale & duplicate sessions:** `S057` appears twice identically in `sessions.json`. `S006` (`2026-12-15`) is still marked `scheduled` even though its `internal_note` says it already happened. `S009` (`2026-12-23`) is `cancelled`.
- **Sensitive & adversarial text:** `sessions.json` carries `internal_note` (including a prompt-injection string in `S010` and a private family note in `S012`) alongside `summary_for_family`. `students.json` contains phone numbers and `parent_ids`.
- **Mixed date & name formats:** `progress_logs.json` mixes `DD/MM/YYYY` (`L006`, `L023`, `L042`) with `YYYY-MM-DD`. `ST011` has leading whitespace and lowercase (`" aarav khanna"`), colliding on first name with `ST003`.
- **Incomplete/paused records:** `ST015` (joined `2026-12-14`) has no entry in `roadmaps.json`. `ST013` is `paused`. `P004` has two linked children; `ST008` has two parents.
- **Conflicting & internal FAQs:** `F020` and `F021` are marked `audience: "internal"`. Rescheduling (`F002` vs `F017`) and refunds (`F003` vs `F018`) appear twice with newer `updated_at` dates superseding older policies.

## Design Decisions & Assumptions

- **Single auth boundary (`src/auth.js`):** Every tool call resolves `(caller_id, role)` against `students`/`parents`/`coaches` first. Student scope is checked before existence so unauthorized callers always get `forbidden` without leaking which IDs exist.
- **Minimal DTO projections:** `list_students` omits `phone` and `parent_ids`. `list_sessions` maps `summary` from `summary_for_family || null` and never exposes `internal_note` to any caller.
- **In-memory store + `actions_log.jsonl`:** The dataset is ~80 KB, so keeping a deep-copied in-memory store with synchronous JSONL action logging avoids database setup while keeping `POST /reset` instant and deterministic.
- **Time-first session filtering:** `list_sessions(status="upcoming")` checks `start >= now && status === "scheduled"` (excluding `S006` and `S009`); `past` checks `start < now`. All timestamps are normalized to `+05:30`.
- **Policy enforcement on `reschedule_session`:** Blocks cancelled/completed/past sessions, paused students (`ST013`), reschedules within 12 hours of session start (`F017`), target slots inside winter break (`2026-12-30` to `2027-01-03` IST, `F016`), more than 3 reschedules per student in the current month (`F017`), naive timestamps without a timezone offset, and student or mentor time overlaps.
- **FAQ hygiene:** `search_faqs` hides `internal` entries from teens/parents, deduplicates identical questions in favour of the latest `updated_at`, normalizes UK/US spellings (`instalments`/`installments`), and returns `[]` when nothing matches.
- **HTTP status codes:** Tool-level errors (`forbidden`, `not_found`, `invalid_request`, `needs_clarification`) return HTTP `200` inside `{ ok: false, error }` so standard HTTP clients don't fail before reading `error.code`; unknown tools return `404` and malformed JSON returns `400`.
