# RescueChain — Test Strategy

> **Document status:** Draft v1.0  
> **Frameworks:** Vitest (unit & integration runner), Supertest (HTTP API testing), PostgreSQL + PostGIS test database  
> **Completion policy:** No feature is considered complete until its relevant unit, API, and integration tests pass.

---

## 1. Testing Pyramid & Environments

| Layer | Tooling | Dependencies | Purpose |
| :--- | :--- | :--- | :--- |
| **Unit Tests** | Vitest | Pure functions & mocked repositories/OSRM client | Business rules, Zod schemas, state-transition matrices, freshness TTL math, recommendation ranking, redaction utilities |
| **API / Contract Tests** | Vitest + Supertest | Express `app` factory + test DB (or isolated mock for pure HTTP middleware tests) | Status codes, envelopes, auth cookies, RBAC, validation errors, pagination, request IDs, error mapping |
| **PostgreSQL / PostGIS Integration Tests** | Vitest + `pg` | Dedicated local `rescuechain_test` DB with PostGIS enabled & migrations applied | Real SQL queries, `ST_DWithin` / `ST_Distance`, GIST indexes, partial unique indexes, CHECK constraints, transaction rollbacks, concurrency locks (`FOR UPDATE`) |
| **External Integration Tests (OSRM)** | Vitest (`msw` / stubbed `fetch`) + optional smoke test | Mocked OSRM HTTP responses (default); live OSRM only in opt-in smoke check | Table/Route parsing, timeout handling, explicit fallback marking (`is_fallback_estimate = true`) |
| **Frontend Verification** | TypeScript `tsc --noEmit`, ESLint, Next.js `build` + manual E2E walkthrough | Running backend + frontend + test DB | Protected routes, Leaflet client-only loading, loading/error/empty states, simulation badges, Socket.IO reconnect |

### Test Database Isolation
- Never run tests against production or shared development data.
- Dedicated `TEST_DATABASE_URL` pointing to `rescuechain_test` (with PostGIS installed).
- Migrations run once in `globalSetup`; each test file runs inside a clean truncated state (or rolled-back transaction per test where appropriate).
- CI/test runs fail fast with a clear message if PostGIS extension is missing.

---

## 2. Mandatory Test Coverage Matrix (Per AGENTS.md §11)

| Area | Unit Tests | API (Supertest) | PG/PostGIS Integration |
| :--- | :---: | :---: | :---: |
| **Authentication** | Password hash/verify, JWT sign/verify, token hash | Login success/fail, inactive user blocked, cookie flags (`HttpOnly`, `SameSite`), refresh rotation, **reuse detection revokes all sessions**, logout | Refresh token stored hashed only; reuse transaction revokes sibling tokens |
| **Authorization (RBAC + Resource Scope)** | Role helper predicates, `canAuthorClinicalRequirements` | Every role matrix boundary (`401` unauth, `403` wrong role); `HOSPITAL_STAFF` blocked from other hospital; `AMBULANCE_DRIVER` blocked from clinical writes; crew blocked from unassigned ambulance/incident | DB crew-assignment & active-referral ownership queries verified |
| **Incident Creation & Lifecycle** | Incident transition matrix (valid & invalid jumps, cancel requires reason) | `POST /incidents`, invalid coords rejected (`400`), `PATCH /incidents/:id/status` invalid jump (`409`), history returned chronologically | `incident_status_history` append-only; CHECK constraint blocks empty `cancelled_reason` |
| **Ambulance Assignment** | Assignment transition matrix | Assign `AVAILABLE` succeeds (`201`); assign busy ambulance (`409 AMBULANCE_UNAVAILABLE`); cancel frees ambulance | **Concurrency test:** two simultaneous assigns to same ambulance → exactly one succeeds (`FOR UPDATE` + partial unique index); **transaction rollback test** on injected error leaves ambulance `AVAILABLE` |
| **GPS Validation & Tracking** | Lat/lng bounds, accuracy/speed/heading, future timestamp guard | Invalid coords (`400`), unassigned crew (`403`), valid `BROWSER_GPS` (`201`), `SIMULATED_GPS` flagged | `current_locations` updated **only** when `recorded_at >= existing`; older packet still recorded in `location_history` without moving live marker backward |
| **Spatial Hospital Discovery** | Radius bounds validation | `GET /hospitals/nearby` returns `straightLineDistanceMeters` + `readinessNotice: "NOT_VERIFIED_LIVE"` | Real PostGIS `ST_DWithin` returns hospitals inside radius and excludes hospitals outside radius; coordinate order `(lng, lat)` verified with known landmark distances |
| **Clinical Requirements & Filtering** | Mandatory vs preferred matching helper | Only assigned `AMBULANCE_MEDICAL_STAFF` can `POST` (`403` for driver, coordinator, admin, control room, hospital staff); updates bump `version_number` | Prior version preserved (`is_current = false`); partial unique index enforces single `is_current = true`; `EXCLUDED_MISSING_CAPABILITY` accurately lists missing IDs |
| **Verification Recording** | Freshness computation (`FRESH` / `STALE` / `NONE`) against TTL | `POST /incidents/:id/verifications` creates immutable record; `SIMULATED_RESPONSE` blocked if config disables it; unverified hospital never labelled `CONFIRMED_READY` | Re-verification inserts a second row without overwriting the first; checklist items FK integrity verified |
| **Recommendation Logic (Filter-First, Rank-Second)** | Tier sorting (Tier 1→4), ETA priority over straight-line distance, OSRM-down handling, disclaimer presence | `POST /incidents/:id/recommendations` returns separated `eligible` & `excluded` lists + disclaimer; does **not** alter `incidents.selected_hospital_id` | Full run persisted to `recommendation_runs` + `recommendation_items`; straight-line-closer hospital lacking mandatory capability is **excluded**; closer unverified hospital ranks **below** verified `CONFIRMED_READY` hospital |
| **Referral Lifecycle & Human Selection** | Referral state machine (all valid/invalid transitions) | Create → Send → Respond `ACCEPTED` **does NOT select destination**; `POST /incidents/:id/select-destination` requires rationale & override justification when unaccepted/unverified; hospital can only respond to own referral | `referral_events` preserves full ordered timeline; partial unique index blocks duplicate active referral to same hospital & blocks two selected destination referrals; rollback on failure leaves incident & referral unchanged |
| **Transaction Rollback** | Helper `withTransaction` unit test | Simulated mid-operation error returns `500` with clean envelope | Forced failure during: (a) incident creation + history, (b) ambulance assignment, (c) destination selection + referral transition — asserts **zero** partial writes remain |
| **Socket.IO Security** | Room parser & authorization predicate | Unauthenticated handshake rejected; unauthorized `room:join` (`incident:<other>`, `hospital:<other>`, `ambulance:<other>`) returns `{ ok: false }` | Authorised join succeeds; post-commit broadcast payload omits free-text clinical notes |
| **Audit & Log Redaction** | Redactor strips passwords, tokens, cookies, `clinicalSummary` | Triggered login/incident/destination/denied actions appear in `GET /api/v1/audit-logs` for `ADMIN` (`403` for non-admin) | Audit rows remain intact and immutable |

---

## 3. High-Value Edge Cases to Test Explicitly

1. **Nearest-Hospital Trap:** Hospital A is 2 km away (straight line) but lacks `CATH_LAB`. Hospital B is 8 km away with `CATH_LAB` and `FRESH` `CONFIRMED_READY`. Recommendation engine **must** exclude A and present B as Tier 1.
2. **Unverified ≠ Ready:** Hospital C is closer by road ETA and has all mandatory capabilities listed in `hospital_capabilities`, but has **no** verification for this incident. Hospital D has slightly longer road ETA and `FRESH` `CONFIRMED_READY`. Hospital C **must** stay in Tier 3 (`NONE` / `REQUIRES_VERIFICATION`) below Hospital D.
3. **Stale Verification:** Verification older than `readiness_ttl_minutes` (e.g., 20 min old with 15 min TTL) **must** evaluate as `STALE` and drop to Tier 3 without modifying the DB row.
4. **Acceptance ≠ Destination Selection:** Hospital accepts referral (`status = 'ACCEPTED'`). Verify `incidents.selected_hospital_id` remains `NULL` and `referrals.status` remains `'ACCEPTED'` until explicit `select-destination` call.
5. **OSRM Outage:** Mock OSRM timeout (`504` / abort). Verify `osrm_available = false`, `is_fallback_estimate = true`, `road_duration_seconds = null`, and straight-line distance is never returned as road ETA.
6. **Out-of-Order GPS Packet:** Send coordinate at `T=10:05`, then `T=10:02`. Verify `ambulance_current_locations` stays at `T=10:05` while `ambulance_location_history` stores both.
7. **PostGIS Coordinate Order Sanity:** Ensure `(lng, lat)` swap bugs cannot pass (use asymmetric test coordinates, e.g., Bengaluru `lat=12.9716, lng=77.5946`).

---

## 4. Test File Layout (Planned)

```text
backend/tests/
├── setup/
│   ├── globalSetup.ts          # Applies SQL migrations to rescuechain_test
│   ├── testDb.ts               # Pool, truncate helpers, seed factories
│   └── fixtures.ts             # Synthetic non-PII users, hospitals, ambulances
├── unit/
│   ├── gps.validation.test.ts
│   ├── stateMachines.test.ts
│   ├── freshness.test.ts
│   ├── recommendation.ranker.test.ts
│   └── redaction.test.ts
├── api/
│   ├── auth.api.test.ts
│   ├── rbac.api.test.ts
│   ├── incidents.api.test.ts
│   ├── ambulances.api.test.ts
│   ├── clinicalRequirements.api.test.ts
│   ├── verifications.api.test.ts
│   ├── recommendations.api.test.ts
│   └── referrals.api.test.ts
└── integration/
    ├── spatialDiscovery.postgis.test.ts
    ├── assignmentConcurrency.postgis.test.ts
    ├── transactionsRollback.postgis.test.ts
    └── socketAuth.test.ts
```

---

## 5. Quality Gates Before Marking Any Feature Complete

1. `npm.cmd run typecheck` (backend + frontend) passes with zero errors.
2. `npm.cmd run lint` passes with zero errors.
3. Relevant Vitest unit, Supertest API, and PostGIS integration tests pass.
4. No skipped tests hiding broken rules or auth checks.
5. Documentation (`api-specification.md`, `database-design.md`, `erd.md`) updated if any contract changed.
