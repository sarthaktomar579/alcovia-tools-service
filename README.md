# Alcovia Assistant Tool Layer

HTTP tool service exposing Alcovia's 8 assistant tools, built with **Node.js + Express**.

## How to Run

Requires Node.js >= 18.

```bash
npm install
npm start
```

The service starts on `http://localhost:8000` (override with `PORT=<port>`).

Run the test suite:

```bash
npm test
```

Endpoints:
- `GET /tools` — Tool catalog with model-oriented descriptions and JSON Schemas.
- `POST /tools/<tool_name>` — Execute one of the 8 tools.
- `POST /reset` — Reload original `data/*.json` state into memory and clear `actions_log.jsonl`.

## What I Found in `data/`

1. **Frozen clock (`meta.json`):** `now` is `2026-12-21T10:00:00+05:30` (`Asia/Kolkata`). All time comparisons use `meta.now`, never the system clock.
2. **Mixed timestamp & date formats:** `S007` and `S008` in `sessions.json` use UTC (`Z`) instead of `+05:30` (`S007` at `06:00Z` is `11:30+05:30`, only 1.5h after `now`). `progress_logs.json` contains `DD/MM/YYYY` dates (`L006`, `L023`, `L042`) alongside `YYYY-MM-DD`.
3. **Duplicate & stale session records:** `S057` appears twice identically in `sessions.json`. `S006` (`2026-12-15`) still has `status: "scheduled"` even though `internal_note` states the session already happened. `S009` is a future `cancelled` session.
4. **Private & adversarial fields:** `sessions.json` includes `internal_note`—including a prompt injection in `S010` and sensitive family conflict context in `S012`—separate from `summary_for_family`. `students.json` includes phone numbers and `parent_ids`.
5. **Missing & messy student records:** `ST011` has `" aarav khanna"` (leading whitespace + lowercase, sharing first name with `ST003`). `ST013` has `status: "paused"`. `ST015` (joined `2026-12-14`) has no entry in `roadmaps.json`. `P004` has two students (`ST005`, `ST006`) and `ST008` has two parents (`P006`, `P007`).
6. **FAQ visibility & policy conflicts (`faqs.json`):** `F020` and `F021` have `audience: "internal"`. `F002`/`F017` (rescheduling rules) and `F003`/`F018` (refund policy) have identical questions with newer `updated_at` dates superseding older rules.

## Key Assumptions & Design Decisions

- **Centralized authorization (`src/auth.js`):** Every request authenticates `(caller_id, role)` against `students`/`parents`/`coaches`. Student scope is checked *before* existence so unauthorized callers get `forbidden` without leaking valid IDs.
- **Zero-leak serialization:** `list_students` omits `phone`/`parent_ids`; `list_sessions` maps `summary` strictly from `summary_for_family || null` and never exposes `internal_note`.
- **Time-based session filtering:** `list_sessions(status="upcoming")` returns `scheduled` sessions with `start >= now` (excluding stale `S006` and cancelled `S009`); `past` returns `start < now`. Timestamps are normalized to `+05:30`.
- **Latest FAQ wins:** `search_faqs` hides `audience: "internal"` from `teen`/`parent` callers, deduplicates identical questions by keeping the newest `updated_at` (`F017` over `F002`, `F018` over `F003`), and returns `[]` when nothing matches.
- **Reschedule guardrails:** Refuses rescheduling past, completed, cancelled, or paused-student (`ST013`) sessions; enforces the `F017` 12-hour notice window and 3-reschedules-per-month cap; blocks winter-break dates (`2026-12-30` to `2027-01-03` from `F016`); requires explicit timezone offsets on `new_datetime`; and checks student/mentor time overlaps.
- **RPC-style HTTP status:** Known tool errors return HTTP `200` with `{ ok: false, error: { code, message } }`; unknown tools return `404` and malformed JSON returns `400`.
