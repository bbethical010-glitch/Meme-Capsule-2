# Reports Backend Feature — Deep Structure Audit

**Audit date:** 2026-11-16
**Repository:** `bbethical010-glitch/Meme-Capsule-1`
**Scope:** Public report ingestion (`POST /api/report`), moderation desk (`/reports`), D1 persistence, destructive moderation actions, and supporting documentation/schema.
**Method:** Source inspection, git history review, checked-in schema comparison, and read-only remote D1 `PRAGMA table_info(...)` / `sqlite_master` inspection. No production data was modified.

## 1. Executive verdict

The reports feature has a clear two-surface shape:

1. A public, unauthenticated report-ingestion endpoint writes user-submitted safety reports to `meme_reports`.
2. A token-protected HTML moderation desk reads those reports and can change status, archive a meme, blacklist a meme, or mark it NSFW.

The ingestion path is operationally simple and uses bound D1 parameters. The moderation read path is also protected by the shared admin-token guard. However, the feature is **not fully reliable or schema-controlled in its current form**.

### Highest-priority finding

**`blacklist_meme` is incompatible with the live production `content_blacklist` schema.** The code searches for `meme_id`, `id`, or `content_id`, then prefers `id`. The live table has `id`, `type`, and `value`, with `type` and `value` required and `value` unique. The code therefore attempts to insert a meme ID into `id` while omitting required `type` and `value`, so the blacklist action fails before the report is resolved.

### Overall assessment

| Area | Assessment | Reason |
|---|---|---|
| Public ingestion | **Needs hardening** | No rate limit, weak type/domain validation, client-controlled timestamp, permissive CORS, and error-detail disclosure |
| Moderation authentication | **Acceptable baseline** | Shared `requireAdmin` guard protects JSON reads and mutations |
| Report queue read path | **Functional but incomplete** | Parameterized filters and bounded limit exist, but there is no pagination or queue cursor |
| Status moderation | **Functional but weakly governed** | No transition policy, actor attribution, audit history, or concurrency guard |
| Archive action | **Mostly functional** | Uses server-side `meme_id`, but writes are not atomic with report resolution |
| Blacklist action | **Broken in production** | Live schema mismatch described above |
| NSFW action | **Likely functional** | Remote `memes` schema contains `is_nsfw` and `nsfw_flagged_by`; still lacks atomicity/audit controls |
| Documentation/schema parity | **High risk** | Runtime tables exist remotely but are absent from checked-in migrations and `d1/schema.sql` |

## 2. Evidence and system boundary

### 2.1 Relevant implementation

| Component | Role | Evidence |
|---|---|---|
| `functions/api/report.ts` | Public report writer | Parses JSON, validates four required fields, inserts `pending` report |
| `functions/reports.ts` | HTML dashboard, JSON list API, PATCH moderation API | Serves UI, reads `meme_reports`, applies actions |
| `functions/_shared/d1r2.ts` | Shared admin authentication | `requireAdmin` accepts `Authorization: Bearer ...` or `X-Admin-Token` |
| `d1/schema.sql` | Checked-in baseline schema | Defines `memes`, but not `meme_reports` or `content_blacklist` |
| `d1/migrations/` | Migration history | No migration creates `meme_reports` or `content_blacklist` |
| `docs/DATABASE.md` | Human-readable schema contract | Describes report fields and moderation actions, but describes blacklist fields that do not match production |
| Companion client contract | Report producer | This repository contains the endpoint but not the mobile `ReportModal` implementation |

### 2.2 Verified remote schema

Read-only inspection of the configured remote D1 database on 2026-11-16 returned:

```sql
CREATE TABLE meme_reports (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  meme_id         TEXT,
  meme_url        TEXT NOT NULL,
  meme_title      TEXT NOT NULL,
  author          TEXT NOT NULL,
  source          TEXT NOT NULL,
  reason          TEXT NOT NULL,
  details         TEXT,
  device_id       TEXT NOT NULL,
  status          TEXT DEFAULT 'pending',
  moderator_notes TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE content_blacklist (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  type        TEXT NOT NULL,
  value       TEXT NOT NULL UNIQUE,
  reason      TEXT,
  banned_at   INTEGER NOT NULL
);
```

The remote `memes` table contains both `is_nsfw` and `nsfw_flagged_by`, so the NSFW update columns used by the moderation code are currently present. The remote queue contains **50 reports**: **44 pending**, **5 resolved**, and **1 dismissed**.

## 3. Current architecture

```mermaid
flowchart LR
    C[Consumer client / companion app] -->|POST /api/report| I[Cloudflare Pages Function<br/>functions/api/report.ts]
    I -->|Bound INSERT| R[(D1: meme_reports)]
    I -->|success + report_id| C

    A[Admin / moderator] -->|GET /reports| H[HTML moderation desk<br/>functions/reports.ts]
    H -->|format=json + Bearer token| L[JSON report list]
    L -->|SELECT + filters + LIMIT 250| R
    H -->|PATCH /reports + action| M[Moderation command handler]
    M -->|status update| R
    M -->|archive| MEM[(D1: memes)]
    M -->|mark NSFW| MEM
    M -->|blacklist| B[(D1: content_blacklist)]

    ADM[ADMIN_API_TOKEN] --> G[requireAdmin]
    G --> L
    G --> M
```

### Boundary observation

The report producer is outside this repository's visible `src/` implementation. The backend therefore owns the durable contract, validation, abuse controls, and moderation semantics, while the mobile client owns local hiding behavior and report UX. The endpoint must not rely on client-side assumptions for integrity.

## 4. End-to-end flows

### 4.1 Report submission flow

```mermaid
flowchart TD
    S[User selects report reason] --> B[Client builds JSON payload]
    B --> P[POST /api/report]
    P --> J{JSON parses?}
    J -- No --> E500[500 Server error]
    J -- Yes --> V{meme_url, author,<br/>reason, device_id present?}
    V -- No --> E400[400 Missing required fields]
    V -- Yes --> T[Use client timestamp if numeric,<br/>otherwise Date.now()]
    T --> N[Truncate selected strings]
    N --> D1[INSERT meme_reports<br/>status = pending]
    D1 -->|success| OK[200 { success, report_id }]
    D1 -->|failure| E500

    B -. local client behavior .-> HIDE[Client hides reported URL locally]
```

**Important:** Presence checks are not type/schema validation. Values such as arrays, objects, arbitrary strings, invalid URLs, oversized numeric timestamps, or malformed device identifiers can pass the initial gate or be coerced into strings.

### 4.2 Moderator read flow

```mermaid
sequenceDiagram
    participant Mod as Moderator browser
    participant Desk as /reports HTML
    participant Auth as requireAdmin
    participant DB as D1

    Mod->>Desk: Enter ADMIN_API_TOKEN
    Desk->>Desk: Store token in sessionStorage
    Desk->>Desk: GET /reports?format=json&limit=250
    Desk->>Auth: Bearer token
    Auth-->>Desk: 401 / 503 or continue
    Desk->>DB: SELECT reports ORDER BY created_at DESC LIMIT ?
    DB-->>Desk: Up to 250 rows
    Desk-->>Mod: Render cards, counts, filters
    Note over Desk: Search and status filters are applied again in browser
```

### 4.3 Moderation action flow

```mermaid
flowchart TD
    A[Moderator clicks action] --> C{Destructive archive/blacklist?}
    C -- Yes --> X[Browser confirmation]
    C -- No --> X2[Continue]
    X -->|Cancel| END[No request]
    X -->|Confirm| P[PATCH /reports]
    X2 --> P
    P --> AUTH{Admin token valid?}
    AUTH -- No --> 401[401 / 503]
    AUTH -- Yes --> V[Validate report id and action]
    V --> R[SELECT meme_id FROM meme_reports]
    R --> K{Action}

    K -- pending/resolved/dismissed --> U[UPDATE report status]
    K -- mark_nsfw --> N1[Check meme exists]
    N1 --> N2[UPDATE memes is_nsfw=1,<br/>nsfw_flagged_by=report]
    N2 --> U
    K -- archive_meme --> A1[Check meme exists]
    A1 --> A2[UPDATE memes status=archived,<br/>is_active=0]
    A2 --> U
    K -- blacklist_meme --> B1[PRAGMA content_blacklist]
    B1 --> B2[Choose first id column from<br/>meme_id, id, content_id]
    B2 --> B3[INSERT OR REPLACE blacklist]
    B3 --> A2

    U --> OK[Return success]
    B3 -. live schema mismatch .-> FAIL[500 / constraint failure;<br/>report remains pending]
```

## 5. Data model and invariants

```mermaid
erDiagram
    MEME_REPORTS {
        INTEGER id PK
        TEXT meme_id
        TEXT meme_url
        TEXT meme_title
        TEXT author
        TEXT source
        TEXT reason
        TEXT details
        TEXT device_id
        TEXT status
        TEXT moderator_notes
        INTEGER created_at
        INTEGER updated_at
    }

    MEMES {
        TEXT id PK
        TEXT status
        INTEGER is_active
        INTEGER is_nsfw
        TEXT nsfw_flagged_by
    }

    CONTENT_BLACKLIST {
        INTEGER id PK
        TEXT type
        TEXT value UK
        TEXT reason
        INTEGER banned_at
    }

    MEME_REPORTS }o--o| MEMES : "meme_id is logical, not FK"
    MEMES ||--o{ CONTENT_BLACKLIST : "no enforced relation; value is generic"
```

### Invariant gaps

- `meme_reports.meme_id` is nullable and has no foreign key. This is appropriate for reports of an unknown/deleted item, but the code should explicitly distinguish “unlinked report” from “invalid meme ID”.
- `status` has no database `CHECK` constraint in the verified remote schema. The application allows only three values, but direct SQL or future code can write anything.
- `content_blacklist.value` is the canonical unique content key in production. The moderation code treats a generic blacklist as if it were meme-ID-specific.
- `moderator_notes` exists remotely but is neither selected, displayed, accepted, nor written by the moderation API.
- No report-action history table exists in the verified schema. `updated_at` records only the last mutation time, not who acted or what changed.

## 6. Findings

### RPT-001 — Blacklist action is production-broken (**Critical**)

**Evidence:** `functions/reports.ts:357-381`; remote `content_blacklist` schema.

The handler detects available columns, then chooses the first of `meme_id`, `id`, and `content_id`. The live table contains `id`, so the handler chooses `id`, sets `id = memeId`, and omits required `type` and `value`. The insert cannot satisfy the live schema. Because report resolution happens later at lines 389-394, the report remains unresolved when the blacklist operation fails.

**Impact:** The advertised “Blacklist + Remove” control does not complete successfully. Moderators may believe a report was acted on while the global blacklist was not written. Depending on error handling, the meme is also not archived because the failure occurs before the archive update.

**Fix direction:** Define one canonical blacklist contract. For the verified schema, write:

```sql
INSERT INTO content_blacklist (type, value, reason, banned_at)
VALUES ('meme_id', ?, 'User report', ?)
ON CONFLICT(value) DO UPDATE SET reason = excluded.reason;
```

Use the actual stored value consistently and verify the resulting row before resolving the report.

### RPT-002 — Report tables are not reproducible from checked-in schema (**High**)

**Evidence:** `d1/schema.sql`, all files under `d1/migrations/`, remote `sqlite_master`.

The live database contains `meme_reports` and `content_blacklist`, but neither is defined in the checked-in schema or migration inventory. A new environment, local D1 database, disaster recovery restore, or migration replay cannot recreate the reports feature from repository artifacts.

**Impact:** Environment drift, failed local testing, unsafe future migrations, and inability to prove the production schema contract.

**Fix direction:** Add additive migrations for the existing tables only if the team confirms they are absent from the migration history, then update `d1/schema.sql` and `docs/DATABASE.md`. Do not modify historical migrations. Capture the existing live shape before writing the migration.

### RPT-003 — Moderation side effects are not atomic with report resolution (**High**)

**Evidence:** `functions/reports.ts:330-394`.

NSFW marking, blacklisting, and archiving are executed as separate D1 calls before the final report status update. A later failure can leave a meme changed while the report remains pending. Conversely, a concurrent moderator can repeat the action without a transition guard.

**Impact:** Queue state and content state can diverge; retries are not safely idempotent.

**Fix direction:** Use a single D1 batch/transactional unit where supported, or implement an explicit state machine with compensating failure handling. Resolve only after verifying every required side effect, and return a durable action result.

### RPT-004 — Public ingestion is abuseable as an unauthenticated write endpoint (**High**)

**Evidence:** `functions/api/report.ts:5-15`.

The endpoint allows `Access-Control-Allow-Origin: *`, has no rate limit, no payload-size guard before JSON parsing, no abuse key, no duplicate suppression, and no server-side validation of `device_id`, reason, or URL. Any caller can create arbitrary report volume.

**Impact:** D1 write amplification, queue flooding, moderation denial of service, and polluted safety metrics.

**Fix direction:** Add a bounded body limit, KV/IP/device rate limit, reason allowlist, strict field types and lengths, URL policy, duplicate window, and a server-generated received timestamp. Keep CORS limited to known client origins if the mobile/web contract permits.

### RPT-005 — Client controls the report creation timestamp (**Medium**)

**Evidence:** `functions/api/report.ts:37-38,55`.

Any numeric `timestamp` is accepted as `created_at`; there is no skew window or normalization. A client can place a report in the distant past or future, affecting queue ordering and operational metrics.

**Fix direction:** Store `received_at = Date.now()` as the authoritative ordering field. If client event time is needed, add a separate `client_created_at` field with bounded skew validation.

### RPT-006 — Internal error details are returned to public callers (**Medium**)

**Evidence:** `functions/api/report.ts:66-70`.

The 500 response includes `err.message`. D1, binding, or SQL errors can reveal implementation details to an unauthenticated caller.

**Fix direction:** Return a stable public error and log a request correlation ID plus the internal error server-side.

### RPT-007 — Input validation is coercive rather than contractual (**Medium**)

**Evidence:** `functions/api/report.ts:17-55`.

The endpoint checks truthiness, then coerces values with `String(...)`. It does not enforce that:

- `meme_id` is a string when present;
- `meme_url` is an allowed absolute URL;
- `reason` is one of the supported moderation categories;
- `device_id` is the documented 64-character SHA-256 form;
- `timestamp` is within an acceptable clock-skew window;
- `details` is a string before truncation.

**Fix direction:** Parse a typed request object, reject invalid values with field-level 400 responses, and keep the client contract documented separately from storage representation.

### RPT-008 — Queue visibility is capped without pagination (**Medium**)

**Evidence:** `functions/reports.ts:278-303` and embedded dashboard script.

The server caps each response at 250 rows. The dashboard always requests `limit=250`, then applies search and status filtering in memory. There is no cursor, page, or “oldest/newest” continuation. Once the queue exceeds 250 items, older reports disappear from the desk unless an operator uses the API manually.

**Fix direction:** Add cursor pagination ordered by `(created_at, id)`, server-side status/search filters, and explicit “next page” or infinite-scroll behavior. Keep the 250 limit as a page size, not a visibility limit.

### RPT-009 — No moderator identity or immutable action history (**Medium**)

**Evidence:** `functions/reports.ts:306-400`; remote `meme_reports.moderator_notes`.

The admin token proves that a privileged secret was supplied, but the report row does not record the actor, action, previous status, reason, or result. `moderator_notes` is unused.

**Impact:** Poor accountability, difficult incident reconstruction, and no reliable audit trail for takedowns.

**Fix direction:** Add a report action history table with report ID, action, actor identity/token fingerprint, target meme ID, outcome, timestamp, and error/result metadata. Never store the raw admin token.

### RPT-010 — Status transitions are unrestricted and not concurrency-safe (**Medium**)

**Evidence:** `functions/reports.ts:317-394`.

The API accepts `pending`, `resolved`, or `dismissed` for any existing report, including reopening or repeatedly changing a resolved report. The update predicate is only `WHERE id = ?`; it does not check the expected prior status or an updated-at/version value.

**Fix direction:** Define allowed transitions and use optimistic concurrency:

```sql
UPDATE meme_reports
SET status = ?, updated_at = ?
WHERE id = ? AND status = ?;
```

Return a conflict response when another moderator changed the report first.

### RPT-011 — Blacklist semantics are underspecified (**Medium**)

**Evidence:** `docs/DATABASE.md:289-301`, remote schema, `functions/reports.ts:365-374`.

The docs describe a meme-ID blacklist, while the live table is a generic `(type, value)` registry. The code has a compatibility heuristic but no explicit type/value mapping and attempts to write unsupported columns such as `source` and `report_id` only when present.

**Fix direction:** Document the canonical meaning of `type='meme_id'` and `value=<meme ID>`, then remove heuristic column selection after a migration-backed contract is established.

### RPT-012 — Privacy and retention controls are incomplete (**Medium**)

**Evidence:** `functions/api/report.ts:49-54`; `functions/reports.ts:201,218,290`; `docs/PRIVACY_COOKIES_AND_DATA_FLOWS.md`.

The report stores `author`, `device_id`, free-text details, and URL. The dashboard displays and searches device IDs. The endpoint does not verify that `device_id` is hashed, and no report retention or deletion policy is visible in the reviewed implementation.

**Fix direction:** Enforce the documented anonymized identifier format, minimize what is shown by default, restrict device-ID search to an explicit privileged workflow, define retention, and add deletion/redaction handling for report metadata.

### RPT-013 — Dashboard token handling increases browser-secret exposure (**Low/Medium**)

**Evidence:** embedded dashboard script in `functions/reports.ts:194-198,244-262`.

The admin token is held in `sessionStorage` and sent as a bearer token. This is workable for a small internal tool, but any script execution in the same origin can read it. The HTML has no explicit CSP in the reviewed route.

**Fix direction:** Prefer a short-lived authenticated admin session or a same-origin secure cookie with appropriate CSRF protection. If the token flow remains, add CSP and minimize inline script exposure.

## 7. What is working well

- D1 writes use prepared statements and bound values for report fields.
- The moderation JSON API uses the shared `requireAdmin` guard.
- The destructive handlers use the persisted report's `meme_id`, not the browser-supplied `meme_id`, for target selection.
- User-facing report text is HTML-escaped before dashboard rendering.
- The dashboard confirms archive/blacklist actions before sending them.
- `meme_url` and free-text fields are truncated before insertion.
- The NSFW source is explicitly recorded as `report`, aligning with the `memes.nsfw_flagged_by` model.
- The API distinguishes missing linked meme IDs from linked memes that no longer exist.

## 8. Recommended target structure

```mermaid
flowchart TB
    subgraph Ingestion["Public ingestion boundary"]
        RQ[Request] --> CT[Content-Type + body limit]
        CT --> SH[Strict schema validation]
        SH --> RL[Rate limit + duplicate window]
        RL --> NOR[Normalize server timestamp and reason]
    end

    subgraph Queue["Durable moderation queue"]
        NOR --> REP[(meme_reports)]
        REP --> IDX[Indexes: status, created_at, meme_id]
    end

    subgraph Review["Authenticated review"]
        IDX --> PAGE[Cursor-paginated list]
        PAGE --> MOD[Moderator decision]
        MOD --> CAS[Expected-status / version check]
    end

    subgraph Mutation["Atomic moderation mutation"]
        CAS --> TX[Atomic D1 batch]
        TX --> MEME[memes state]
        TX --> BL[content_blacklist type/value]
        TX --> HIST[report_action_history]
        TX --> REP2[report status]
    end

    TX --> RESULT[Action result + correlation ID]
```

### Suggested canonical action model

| Action | Required side effect | Report result |
|---|---|---|
| `resolve` | None | `resolved` |
| `dismiss` | None | `dismissed` |
| `archive_meme` | `memes.status='archived'`, `is_active=0` | `resolved` |
| `blacklist_meme` | `content_blacklist(type='meme_id', value=<meme_id>)` plus archive | `resolved` |
| `mark_nsfw` | `memes.is_nsfw=1`, `nsfw_flagged_by='report'` | `resolved` |

Every action should produce one history record, be safe to retry, and return whether the operation was newly applied or was already in the desired state.

## 9. Remediation priority

### P0 — Restore correctness

1. Fix `blacklist_meme` against the verified `(type, value)` schema.
2. Add a focused regression test that executes the live-shaped insert contract.
3. Make blacklist/archive/report resolution atomic or explicitly compensating.

### P1 — Make the queue safe to operate

1. Add ingestion body limits, strict validation, rate limiting, and duplicate suppression.
2. Replace client-authoritative `created_at` ordering with server receive time.
3. Add cursor pagination and server-side filters.
4. Add report action history and moderator attribution.
5. Add status transition and optimistic concurrency checks.

### P2 — Restore maintainability and privacy

1. Add additive migrations for `meme_reports` and `content_blacklist` if they are not represented in migration history.
2. Synchronize `d1/schema.sql`, `docs/DATABASE.md`, and project structure documentation.
3. Define report retention/redaction policy.
4. Harden dashboard token delivery and add a route CSP.
5. Add operational metrics: ingestion rejects, duplicate reports, queue age, action failures, and unresolved report age.

## 10. Verification checklist

Before calling the feature production-ready, verify:

- [ ] `POST /api/report` rejects non-JSON, oversized, malformed, and unsupported payloads.
- [ ] Repeated reports for the same device/meme/reason within the deduplication window do not flood D1.
- [ ] `GET /reports?format=json` returns stable cursor pages beyond 250 rows.
- [ ] `archive_meme` changes the meme and resolves the report exactly once.
- [ ] `blacklist_meme` creates `content_blacklist(type='meme_id', value=<meme_id>)`, archives the meme, and resolves the report.
- [ ] `mark_nsfw` sets the two NSFW columns and resolves the report exactly once.
- [ ] A failed side effect does not leave a falsely resolved report.
- [ ] Concurrent moderator actions return a conflict rather than silently overwriting state.
- [ ] Every moderation action records actor, action, target, timestamp, and result.
- [ ] Checked-in migrations can recreate every table and index used by the feature.
- [ ] Report metadata retention and deletion behavior is documented and tested.

## 11. Source reference index

- `functions/api/report.ts:5-12` — CORS and OPTIONS behavior.
- `functions/api/report.ts:15-71` — public ingestion, truncation, timestamp, insert, and error response.
- `functions/reports.ts:267-304` — HTML/JSON GET behavior, auth, filtering, and fixed limit.
- `functions/reports.ts:306-400` — PATCH validation, NSFW/archive/blacklist side effects, and report status update.
- `functions/reports.ts:194-262` — dashboard token storage, client filtering, rendering, and action dispatch.
- `functions/_shared/d1r2.ts:81-95` — shared admin-token verification.
- `docs/DATABASE.md:88-101` — documented `meme_reports` fields.
- `docs/DATABASE.md:289-301` — documented moderation behavior.
- `d1/schema.sql` — checked-in core schema; report tables are absent.
- `d1/migrations/` — checked-in migration inventory; report tables are absent.
