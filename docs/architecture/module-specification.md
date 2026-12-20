# RescueChain — Backend Module Specification

> **Document status:** Draft v1.0  
> **Applies to:** `backend/src/modules/*`

---

## 1. Standard Internal Module Layout

Every backend domain module inside `backend/src/modules/<module>/` follows the strict layered structure defined in [AGENTS.md](../../agents.md):

```text
<module>/
├── <module>.routes.ts       # Express Router: path definitions, middleware chain (auth, RBAC, validate)
├── <module>.controller.ts   # HTTP layer: extracts validated input, invokes service, formats API envelope
├── <module>.service.ts      # Business logic: rules, state transitions, transactions, audit & socket emission
├── <module>.repository.ts   # Data access: parameterised SQL queries ONLY (accepts Pool | PoolClient)
├── <module>.schema.ts       # Zod schemas: request body, query params, path params
└── <module>.types.ts        # Module TypeScript DTOs, domain types, enums, error codes
```

### Strict Layer Rules
- **Routes** contain no logic beyond composing middleware (`requireAuth`, `requireRoles`, `validate`, rate limiters) and binding controller handlers.
- **Controllers** contain **no** SQL, **no** transaction management, and **no** business rules.
- **Services** own all invariants, state machine checks, resource-level authorization checks, transaction boundaries (`withTransaction(async (client) => ...)`), audit event creation, and post-commit Socket.IO broadcasts.
- **Repositories** execute **parameterised SQL exclusively** (`$1, $2, ...`), accept an optional `PoolClient` for transactional execution, and never catch/swallow DB constraint errors silently.
- **Cross-module calls** go strictly through another module's **service** interface (never reaching into another module's repository directly).

---

## 2. Module Inventory & Dependency Map

```mermaid
flowchart TD
    AUTH["auth"] --> USERS["users"]
    AUTH --> AUDIT["audit"]
    USERS --> AUDIT
    CONFIG["config"] --> AUDIT
    HOSPITALS["hospitals"] --> AUDIT
    AMBULANCES["ambulances"] --> AUDIT
    INCIDENTS["incidents"] --> AMBULANCES
    INCIDENTS --> AUDIT
    CLINICAL["clinical-requirements"] --> INCIDENTS
    CLINICAL --> HOSPITALS
    CLINICAL --> AUDIT
    ROUTING["routing"] --> HOSPITALS
    ROUTING --> INCIDENTS
    ROUTING --> AMBULANCES
    VERIFICATION["verifications"] --> INCIDENTS
    VERIFICATION --> HOSPITALS
    VERIFICATION --> AUDIT
    RECOMMENDATION["recommendations"] --> INCIDENTS
    RECOMMENDATION --> CLINICAL
    RECOMMENDATION --> HOSPITALS
    RECOMMENDATION --> ROUTING
    RECOMMENDATION --> VERIFICATION
    RECOMMENDATION --> CONFIG
    RECOMMENDATION --> AUDIT
    REFERRALS["referrals"] --> INCIDENTS
    REFERRALS --> HOSPITALS
    REFERRALS --> CLINICAL
    REFERRALS --> VERIFICATION
    REFERRALS --> ROUTING
    REFERRALS --> AUDIT
```

---

## 3. Detailed Module Responsibilities

### 3.1 `auth`
- **Purpose:** Authentication, credential verification, JWT access & refresh cookie lifecycle, session revocation, password change.
- **Owns Tables:** `refresh_tokens` (reads `users`, `user_roles`, `roles` via `users` service/repo interface).
- **Key Business Rules:**
  - Verify password using Argon2id (or bcryptjs fallback only if native build unavailable).
  - Issue short-lived access JWT (15 min) + rotating refresh JWT (7 days) in `HttpOnly`, `Secure` (prod), `SameSite=Lax` cookies.
  - Store **only SHA-256 hash** of refresh token in `refresh_tokens`.
  - Detect refresh-token reuse and revoke all active sessions for that user.
  - Log `LOGIN_SUCCESS`, `LOGIN_FAILED`, `LOGOUT`, `TOKEN_REFRESH_REUSE`, `PASSWORD_CHANGED` to `audit_logs` (never log passwords or tokens).
- **Emits Socket Events:** None (forces socket disconnect on logout/revocation if tracked).

### 3.2 `users`
- **Purpose:** User accounts, role catalog, role assignments, and hospital affiliation management.
- **Owns Tables:** `users`, `roles`, `user_roles`.
- **Key Business Rules:**
  - `HOSPITAL_STAFF` users must have a non-null `hospital_id`; non-hospital roles normally have `hospital_id = NULL`.
  - Only `ADMIN` can create/deactivate users or modify role assignments.
  - Prevent removing the last active `ADMIN` account.
  - Deactivating a user revokes all their active `refresh_tokens` inside the same transaction.
  - Expose internal read helper `userHasClinicalAuth(userId)` checking `roles.can_author_clinical_requirements`.

### 3.3 `audit`
- **Purpose:** Append-only security & operational audit logging and paginated admin inspection.
- **Owns Tables:** `audit_logs`.
- **Key Business Rules:**
  - Exposes `recordEvent(entry, client?)` so domain operations can commit audit records atomically inside the same DB transaction (and also log denied auth attempts outside failed transactions).
  - Recursively strips sensitive keys (`password`, `passwordHash`, `token`, `cookie`, `authorization`, `secret`, `clinicalSummary`) before writing `metadata`.
  - **No** update or delete endpoints or repository methods exist for `audit_logs`.

### 3.4 `config`
- **Purpose:** Runtime system configuration (search radius defaults, readiness TTL minutes, OSRM timeout, simulation flags).
- **Owns Tables:** `system_configurations`.
- **Key Business Rules:**
  - Strict Zod schema validation per configuration key (e.g., `default_search_radius_km` between 1 and 200; `readiness_ttl_minutes` between 1 and 120).
  - Sensitive keys are masked in list/read responses.
  - Changes require `ADMIN` and generate an audit log entry recording old/new key metadata.

### 3.5 `hospitals`
- **Purpose:** Hospital directory, spatial discovery queries, contact numbers, capability master catalog, persistent hospital capabilities, declared equipment, and declared specialists.
- **Owns Tables:** `hospitals`, `hospital_contacts`, `clinical_capabilities`, `hospital_capabilities`, `hospital_equipment`, `hospital_specialists`.
- **Key Business Rules:**
  - `ADMIN` manages full directory CRUD and capability master catalog.
  - `HOSPITAL_STAFF` may read/update **only their own** `hospital_id` profile metadata, contacts, capabilities, equipment, and specialists (cannot activate/deactivate hospital listing or modify `is_simulated` flag or another hospital's data).
  - **Strict separation invariant:** All fields in this module represent **persistent/declared directory attributes**, never live incident readiness.
  - Spatial discovery uses `ST_DWithin(h.location, point, radius_meters)` backed by GIST index and returns straight-line distance strictly labelled `straightLineDistanceMeters`.

### 3.6 `ambulances`
- **Purpose:** Ambulance fleet registry, crew shift bindings, current GPS state, and append-only GPS location history.
- **Owns Tables:** `ambulances`, `ambulance_crew_assignments`, `ambulance_current_locations`, `ambulance_location_history`.
- **Key Business Rules:**
  - Incoming coordinates validated: `latitude ∈ [-90, 90]`, `longitude ∈ [-180, 180]`, non-NaN, finite, optional `accuracyMeters >= 0`, `speedKmh >= 0`, `headingDegrees ∈ [0, 360)`.
  - Reject obviously stale/future timestamps (e.g., `recordedAt` more than 5 minutes in the future or older than existing `ambulance_current_locations.recorded_at` — out-of-order points may still be appended to history with a flag or rejected depending on policy; default: reject updating `current_locations` with older timestamps while optionally preserving history).
  - Single transaction updates `ambulance_current_locations` (UPSERT) and inserts into `ambulance_location_history`.
  - **Resource-level authorization:** `AMBULANCE_MEDICAL_STAFF` / `AMBULANCE_DRIVER` can submit GPS updates **only** for an ambulance where they hold an active `ambulance_crew_assignments` record.
  - Clearly distinguishes `BROWSER_GPS`, `DEVICE_GPS`, and `SIMULATED_GPS` (`is_simulated = true`).
- **Emits Socket Events:** `ambulance:location_updated`, `ambulance:status_updated` (to authorised rooms only).

### 3.7 `incidents`
- **Purpose:** Emergency incident creation, lifecycle transitions, ambulance assignment/reassignment, live status history, and final human destination recording.
- **Owns Tables:** `incidents`, `incident_status_history`, `ambulance_assignments`.
- **Key Business Rules:**
  - Incident lifecycle strictly follows the validated transition matrix (see `data-flow.md`). Every transition appends to `incident_status_history` inside a transaction.
  - Assigning an ambulance runs inside a transaction with row locking (`SELECT ... FOR UPDATE` on `ambulances` row) to prevent double-assignment race conditions.
  - Only `AVAILABLE` (and `is_active = true`) ambulances can receive a new active assignment; status atomically flips to `ASSIGNED`.
  - An incident supports one primary active assignment (`is_primary = true`) enforced by a partial unique index.
  - **Destination selection** (`POST /incidents/:id/select-destination`):
    - Restricted to `REFERRAL_COORDINATOR` or `CONTROL_ROOM_OPERATOR`.
    - Requires a hospital ID and explicit `rationale`.
    - Validates that either an `ACCEPTED`/`CONDITIONALLY_ACCEPTED` referral exists for `(incident_id, hospital_id)` OR a fresh readiness verification exists; if selecting a hospital **without** an accepted referral or fresh `CONFIRMED_READY` verification, requires explicit `overrideAcknowledged: true` and non-empty `overrideJustification` (logged to `audit_logs` as high-visibility event).
    - **Never** called automatically by the system or by hospital acceptance.
- **Emits Socket Events:** `incident:created`, `incident:status_updated`, `assignment:updated`, `incident:destination_selected`.

### 3.8 `clinical-requirements`
- **Purpose:** Append-only versioned clinical requirement submissions by authorised medical personnel.
- **Owns Tables:** `incident_clinical_requirements`, `incident_required_capabilities`.
- **Key Business Rules:**
  - **Strict authorisation:** Caller must hold a role with `can_author_clinical_requirements = true` (i.e., `AMBULANCE_MEDICAL_STAFF`) **AND** be actively assigned to the ambulance serving that incident (resource-level check). `ADMIN`, `CONTROL_ROOM_OPERATOR`, `AMBULANCE_DRIVER`, `HOSPITAL_STAFF`, and `REFERRAL_COORDINATOR` cannot author clinical requirements unless explicitly holding the medical staff role and assignment.
  - **No automatic diagnosis:** Accepts structured required capabilities (`MANDATORY` / `PREFERRED`) and stabilisation flags entered by the medical professional — never derives or infers diagnoses from symptoms.
  - Updates create a **new immutable version** (`version_number = previous + 1`, `supersedes_id = previous.id`, marks previous `is_current = false` inside the same transaction).
  - Transitions incident to `COORDINATING_DESTINATION` if currently `EN_ROUTE_TO_SCENE` or `ON_SCENE` (or keeps existing later status).
- **Emits Socket Events:** `incident:clinical_requirements_updated` (sends version ID & capability codes — avoids broadcasting free-text patient notes unnecessarily).

### 3.9 `routing`
- **Purpose:** Road distance, ETA, and polyline calculation via OSRM, persisted as timestamped snapshots.
- **Owns Tables:** `hospital_route_estimates`.
- **Key Business Rules:**
  - Uses `backend/src/integrations/osrm.client.ts` with configurable URL, timeout, and structured error handling.
  - Origin can be `INCIDENT_SCENE` or `AMBULANCE_CURRENT`.
  - Always stores `straight_line_distance_m` alongside OSRM `road_distance_m` and `road_duration_seconds`.
  - If OSRM fails or times out, stores `route_provider = 'HAVERSINE_FALLBACK_ESTIMATE'`, `is_fallback_estimate = true`, `road_duration_seconds = NULL`, `road_distance_m = NULL` — **never** masquerades straight-line distance as road ETA.
  - Provides cached fresh snapshot lookup (e.g., within `route_cache_ttl_seconds`) to reduce unnecessary external OSRM calls.

### 3.10 `verifications`
- **Purpose:** Incident-specific phone-based (and clearly tagged simulated/portal) hospital readiness verification records and structured checklist items.
- **Owns Tables:** `hospital_readiness_verifications`, `hospital_verification_checklist_items`.
- **Key Business Rules:**
  - **Append-only:** Records can **never** be updated or deleted. Re-verifying a hospital inserts a new row with a newer `verified_at`.
  - Must link to both a specific `incident_id` and `hospital_id`, coordinator `verified_by`, `response_status`, `source_type`, `verified_at`, checklist items, and `contact_notes`.
  - Simulated responses must set `source_type = 'SIMULATED_RESPONSE'` and `is_simulated = true` (explicitly restricted to non-production/prototype simulation mode configurable via `system_configurations.allow_simulated_responses`).
  - Freshness (`FRESH` vs `STALE` vs `NONE`) is computed dynamically against `system_configurations.readiness_ttl_minutes`.
  - Never marks an unverified hospital as `CONFIRMED_READY`.
- **Emits Socket Events:** `incident:hospital_verified`.

### 3.11 `recommendations`
- **Purpose:** Filter-first, rank-second evidence-based destination option engine.
- **Owns Tables:** `recommendation_runs`, `recommendation_items`.
- **Key Business Rules:**
  1. **Step 1 — Spatial discovery:** Fetch active hospitals within `searchRadiusMeters` of the incident (or ambulance origin) using PostGIS `ST_DWithin`.
  2. **Step 2 — Mandatory capability filter:** If clinical requirements exist, partition hospitals into `ELIGIBLE` (possess **all** `MANDATORY` capabilities with `is_listed_active = true`) vs `EXCLUDED_MISSING_CAPABILITY` (record exact missing capability IDs). Never silently drop excluded hospitals — return them transparently in a separate `excluded` list!
  3. **Step 3 — Road ETA calculation:** For eligible hospitals, obtain OSRM road distance & ETA (or flag `osrm_available = false` / `is_fallback_estimate = true`). Do **not** sort by straight-line distance when road ETA is absent without explicitly warning.
  4. **Step 4 — Current readiness enrichment:** Join the latest incident-specific `hospital_readiness_verifications` row per eligible hospital and compute freshness (`FRESH` / `STALE` / `NONE`).
  5. **Step 5 — Evidence ranking (advisory only):** Group & sort eligible options by evidence tier (never hiding unverified hospitals, never marking them ready):
     - Tier 1: `FRESH` + `CONFIRMED_READY` (sorted by road ETA ascending, then preferred capability match descending)
     - Tier 2: `FRESH` + `CONDITIONALLY_READY` (sorted by road ETA ascending)
     - Tier 3: `NONE` / `STALE` / `UNREACHABLE` / `PENDING_CALLBACK` — **requires phone verification** (sorted by road ETA ascending, or straight-line distance flagged clearly if OSRM unavailable)
     - Tier 4: `FRESH` + `NOT_READY` (displayed at bottom as unavailable unless status changes)
  6. **Step 6 — Human decision required:** Persist run + items + explicit `disclaimer` (`"Advisory evidence only. Final destination selection requires authorised human confirmation."`). Never auto-selects or creates referrals.
- **Emits Socket Events:** `incident:recommendations_generated`.

### 3.12 `referrals`
- **Purpose:** Referral creation, controlled lifecycle transitions, hospital acceptance/rejection tracking, destination selection linkage, and immutable event history.
- **Owns Tables:** `referrals`, `referral_events`.
- **Key Business Rules:**
  - Enforces strict transition matrix (see `data-flow.md`).
  - Every creation and status transition appends an immutable row to `referral_events` inside the same transaction.
  - **Hospital acceptance invariant:** Moving a referral to `ACCEPTED` or `CONDITIONALLY_ACCEPTED` does **NOT** modify `incidents.selected_hospital_id` or move the referral to `SELECTED_AS_DESTINATION`.
  - When a coordinator/control room operator selects a destination (`incidents.service.selectDestination`), the linked accepted referral transitions to `SELECTED_AS_DESTINATION` in the same transaction; other competing `SENT`/`VIEWED`/`ACCEPTED`/`CONDITIONALLY_ACCEPTED` referrals for the same incident are **not** silently deleted — the coordinator may keep them or explicitly transition them to `WITHDRAWN` (configurable option `withdrawOtherReferrals`, defaulting to explicit human confirmation).
  - **Resource-level authorization for `HOSPITAL_STAFF`:** Can view/respond **only** to referrals where `referral.hospital_id === user.hospital_id`.
- **Emits Socket Events:** `referral:created`, `referral:updated`, `referral:event_appended` (scoped to incident room + target hospital room).

### 3.13 `health` *(lightweight infra module)*
- **Purpose:** Liveness and readiness probes for deployment monitoring.
- **No owned tables.** Checks `SELECT PostGIS_Version()` for DB readiness and optionally pings OSRM base URL.

---

## 4. Shared Backend Infrastructure (`backend/src/`)

| File / Folder | Responsibility |
| :--- | :--- |
| `config/env.ts` | Zod-validated environment configuration; fails fast on missing secrets |
| `config/logger.ts` | Pino structured logger with redaction rules (`req.headers.cookie`, `req.headers.authorization`, `*.password`, `*.token`, `*.clinicalSummary`) |
| `db/pool.ts` | `pg.Pool` singleton with error handler and shutdown hook |
| `db/transaction.ts` | `withTransaction<T>(fn: (client: PoolClient) => Promise<T>)` with automatic `BEGIN` / `COMMIT` / `ROLLBACK` and client release |
| `middleware/requestId.ts` | Generates/validates UUID `X-Request-Id` and attaches to `req` & `res` |
| `middleware/authenticate.ts` | Extracts & verifies JWT from `HttpOnly` cookie, attaches `req.user` |
| `middleware/authorize.ts` | `requireRoles(...roles)` and `requireClinicalAuth()` helpers |
| `middleware/validate.ts` | Validates `body`, `query`, `params` via Zod; returns structured `400 VALIDATION_ERROR` |
| `middleware/rateLimiter.ts` | Tiered rate limits (strict on `/auth/*`, moderate on general API, tuned on GPS ingestion) |
| `middleware/errorHandler.ts` | Centralised error mapper (custom `AppError`, Zod, PG error codes `23505`/`23503`/`23514`/`22P02`) |
| `realtime/socketServer.ts` | Socket.IO server attached to HTTP server, CORS locked down, cookie JWT auth handshake, server-side room authorization |
| `integrations/osrm.client.ts` | Typed OSRM Table/Route HTTP client with timeout, validation, and explicit unavailability handling |
