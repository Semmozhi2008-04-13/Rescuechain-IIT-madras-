# RescueChain — Data Flows & Business Rules

> **Document status:** Draft v1.0  
> **Scope:** End-to-end operational flows, state machines, and core decision-support rules

---

## 1. End-to-End Emergency Coordination Workflow

```mermaid
sequenceDiagram
    actor CR as Control Room
    actor AMB as Ambulance Crew (Med/Driver)
    actor COORD as Referral Coordinator
    actor HOSP as Hospital (Phone / Portal)
    participant API as Express API
    participant DB as PostgreSQL + PostGIS
    participant OSRM as OSRM Engine
    participant WS as Socket.IO

    CR->>API: POST /incidents (coords, severity, type)
    API->>DB: TX: INSERT incidents + incident_status_history + audit_logs
    API-->>WS: emit incident:created (control-room, coordinators)

    CR->>API: POST /incidents/:id/assign-ambulance
    API->>DB: TX: SELECT ambulance FOR UPDATE -> INSERT assignment -> UPDATE statuses
    API-->>WS: emit assignment:updated (incident room, ambulance room, control-room)

    loop Live GPS Updates
        AMB->>API: POST /ambulances/:id/locations (lat, lng, accuracy, ts, source)
        API->>DB: TX: UPSERT current_locations + INSERT location_history
        API-->>WS: emit ambulance:location_updated (authorised rooms)
    end

    AMB->>API: POST /incidents/:id/clinical-requirements (AMBULANCE_MEDICAL_STAFF only)
    API->>DB: TX: INSERT versioned clinical_requirements + required_capabilities
    API-->>WS: emit incident:clinical_requirements_updated

    COORD->>API: POST /incidents/:id/recommendations
    API->>DB: PostGIS ST_DWithin nearby hospitals + mandatory capability filter
    API->>OSRM: Table API (road distance & ETA)
    API->>DB: Persist route_estimates + join latest verifications + persist recommendation_run
    API-->>COORD: Return eligible options (with evidence & freshness) + excluded list

    loop Phone Readiness Verification
        COORD->>HOSP: Phone call (outside app)
        COORD->>API: POST /incidents/:id/verifications (hospitalId, response, checklist, notes)
        API->>DB: TX: INSERT immutable verification + checklist items + audit_logs
        API-->>WS: emit incident:hospital_verified
    end

    COORD->>API: POST /referrals (draft/send referral to hospital)
    API->>DB: TX: INSERT referrals + referral_events
    API-->>WS: emit referral:created (incident room + hospital room)

    HOSP->>API: POST /referrals/:id/respond (or COORD records phone acceptance)
    API->>DB: TX: UPDATE status -> ACCEPTED + INSERT referral_events
    Note over API,DB: Acceptance does NOT auto-select destination!

    COORD->>API: POST /incidents/:id/select-destination (human decision + rationale)
    API->>DB: TX: UPDATE incidents.selected_hospital_id + referral -> SELECTED_AS_DESTINATION + histories + audit
    API-->>WS: emit incident:destination_selected (incident, ambulance, hospital, control-room)

    AMB->>API: PATCH /assignments/:id/status (TRANSPORTING -> ARRIVED -> HANDOVER_COMPLETE)
    API->>DB: TX: UPDATE assignment + incident + histories
    API-->>WS: emit assignment:updated & incident:status_updated
```

---

## 2. State Machines & Controlled Transitions

### 2.1 Incident Lifecycle (`incidents.status`)

```mermaid
stateDiagram-v2
    [*] --> REPORTED
    REPORTED --> AMBULANCE_ASSIGNED
    REPORTED --> CANCELLED
    AMBULANCE_ASSIGNED --> EN_ROUTE_TO_SCENE
    AMBULANCE_ASSIGNED --> COORDINATING_DESTINATION
    AMBULANCE_ASSIGNED --> CANCELLED
    EN_ROUTE_TO_SCENE --> ON_SCENE
    EN_ROUTE_TO_SCENE --> COORDINATING_DESTINATION
    EN_ROUTE_TO_SCENE --> CANCELLED
    ON_SCENE --> COORDINATING_DESTINATION
    ON_SCENE --> DESTINATION_SELECTED
    ON_SCENE --> CANCELLED
    COORDINATING_DESTINATION --> DESTINATION_SELECTED
    COORDINATING_DESTINATION --> CANCELLED
    DESTINATION_SELECTED --> EN_ROUTE_TO_HOSPITAL
    DESTINATION_SELECTED --> COORDINATING_DESTINATION
    DESTINATION_SELECTED --> CANCELLED
    EN_ROUTE_TO_HOSPITAL --> ARRIVED_AT_HOSPITAL
    EN_ROUTE_TO_HOSPITAL --> COORDINATING_DESTINATION
    ARRIVED_AT_HOSPITAL --> HANDOVER_COMPLETE
    HANDOVER_COMPLETE --> CLOSED
    CLOSED --> [*]
    CANCELLED --> [*]
```

- `DESTINATION_SELECTED` → `COORDINATING_DESTINATION` supports **mid-transport diversion** (requires mandatory reason & audit entry).
- `EN_ROUTE_TO_HOSPITAL` → `COORDINATING_DESTINATION` supports **emergency re-routing** if a hospital unexpectedly loses capacity (requires mandatory reason & audit entry).
- `CANCELLED` always requires a non-empty `cancelled_reason` and is blocked after `HANDOVER_COMPLETE`.
- Every transition inserts an immutable row in `incident_status_history`.

### 2.2 Ambulance Operational Status (`ambulances.status`)

| From | Allowed To | Trigger |
| :--- | :--- | :--- |
| `AVAILABLE` | `ASSIGNED`, `OUT_OF_SERVICE` | Assignment / Admin maintenance |
| `ASSIGNED` | `EN_ROUTE_TO_SCENE`, `AVAILABLE` (reassigned/cancelled), `OUT_OF_SERVICE` | Crew ack / cancel |
| `EN_ROUTE_TO_SCENE` | `ON_SCENE`, `AVAILABLE` (cancelled/reassigned) | Arrival at scene / cancel |
| `ON_SCENE` | `EN_ROUTE_TO_HOSPITAL`, `AVAILABLE` (cancelled/reassigned) | Departure with patient |
| `EN_ROUTE_TO_HOSPITAL` | `AT_HOSPITAL` | Arrival at hospital |
| `AT_HOSPITAL` | `AVAILABLE`, `OUT_OF_SERVICE` | Handover complete / cleaning / restock |
| `OUT_OF_SERVICE` | `AVAILABLE` | Admin returns unit to fleet |

### 2.3 Ambulance Assignment Status (`ambulance_assignments.status`)

- Forward path: `ASSIGNED` → `ACCEPTED` → `EN_ROUTE_TO_SCENE` → `ON_SCENE` → `TRANSPORTING` → `ARRIVED_AT_HOSPITAL` → `HANDOVER_COMPLETE` → `COMPLETED`.
- Alternate exits before `COMPLETED`: `REASSIGNED` or `CANCELLED` (mandatory reason; frees ambulance status back to `AVAILABLE` inside the same transaction).
- Guard: Only **one active assignment per ambulance** and **one primary active assignment per incident** (enforced via PostgreSQL partial unique indexes).

### 2.4 Referral Lifecycle (`referrals.status`)

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> SENT
    DRAFT --> CANCELLED
    SENT --> VIEWED
    SENT --> ACCEPTED
    SENT --> CONDITIONALLY_ACCEPTED
    SENT --> REJECTED
    SENT --> EXPIRED
    SENT --> CANCELLED
    SENT --> WITHDRAWN
    VIEWED --> ACCEPTED
    VIEWED --> CONDITIONALLY_ACCEPTED
    VIEWED --> REJECTED
    VIEWED --> EXPIRED
    VIEWED --> CANCELLED
    VIEWED --> WITHDRAWN
    ACCEPTED --> SELECTED_AS_DESTINATION
    ACCEPTED --> WITHDRAWN
    ACCEPTED --> CANCELLED
    CONDITIONALLY_ACCEPTED --> SELECTED_AS_DESTINATION
    CONDITIONALLY_ACCEPTED --> WITHDRAWN
    CONDITIONALLY_ACCEPTED --> CANCELLED
    SELECTED_AS_DESTINATION --> PATIENT_EN_ROUTE
    SELECTED_AS_DESTINATION --> WITHDRAWN
    SELECTED_AS_DESTINATION --> CANCELLED
    PATIENT_EN_ROUTE --> ARRIVED
    PATIENT_EN_ROUTE --> WITHDRAWN
    ARRIVED --> HANDOVER_COMPLETED
    HANDOVER_COMPLETED --> [*]
    REJECTED --> [*]
    EXPIRED --> [*]
    CANCELLED --> [*]
    WITHDRAWN --> [*]
```

**Critical invariant:** `ACCEPTED` / `CONDITIONALLY_ACCEPTED` **never** automatically advances to `SELECTED_AS_DESTINATION`. Transition to `SELECTED_AS_DESTINATION` happens **only** through the explicit human destination selection action (`POST /api/v1/incidents/:id/select-destination`).

---

## 3. Core Business Rules Reference

### 3.1 Hospital Capability vs. Operational Readiness
- `hospital_capabilities`, `hospital_equipment`, and `hospital_specialists` describe what a hospital **persistently lists** in the directory.
- A listed capability does **not** prove a bed, device, or specialist is available right now.
- Operational readiness **must** be verified per incident (`hospital_readiness_verifications`), recording:
  1. Target `hospital_id`
  2. Target `incident_id`
  3. Verifying coordinator (`verified_by`)
  4. Exact `verified_at` timestamp
  5. `response_status` (`CONFIRMED_READY`, `CONDITIONALLY_READY`, `NOT_READY`, `UNREACHABLE`, `PENDING_CALLBACK`)
  6. Structured checklist results (`hospital_verification_checklist_items`)
  7. Contact notes & contact person/phone used
  8. Source type (`PHONE_VERIFICATION`, `HOSPITAL_PORTAL`, or clearly labelled `SIMULATED_RESPONSE`)

### 3.2 Readiness Freshness Calculation
- `readiness_ttl_minutes` is read from `system_configurations` (default: `15`).
- Computed at query time (never mutating historical verification rows):
  - No row for `(incident_id, hospital_id)` → `NONE`
  - `NOW() - verified_at <= readiness_ttl_minutes` → `FRESH`
  - `NOW() - verified_at > readiness_ttl_minutes` → `STALE`

### 3.3 Clinical Matching Rules
- Only authorised medical staff (`roles.can_author_clinical_requirements = true`) assigned to the incident's ambulance may submit or revise clinical requirements.
- Requirements are **append-only versioned**; each edit creates a new version linked via `supersedes_id`.
- Matching operates on capability IDs:
  - **Mandatory requirements (`priority = 'MANDATORY'`):** Hard filter. A hospital must have `is_listed_active = true` for **every** mandatory capability to be marked `ELIGIBLE`. Missing even one puts the hospital in `EXCLUDED_MISSING_CAPABILITY` with the exact missing capability list attached.
  - **Preferred requirements (`priority = 'PREFERRED'`):** Used strictly as a secondary ranking signal and evidence item; never excludes a hospital.
- If **no** clinical requirements have been submitted yet for an incident, the engine still allows spatial discovery & routing, clearly marking `clinicalFilterApplied = false` and displaying a warning that clinical requirements are pending.

### 3.4 Filter-First, Rank-Second Recommendation Algorithm

Inputs:
- `incidentId`
- `searchRadiusMeters` (default from `system_configurations.default_search_radius_km * 1000`, e.g., 25,000 m; max 200,000 m)
- `originType` (`INCIDENT_SCENE` default, or `AMBULANCE_CURRENT`)

Procedure:
1. **Load context:** Incident location, active ambulance location (if `AMBULANCE_CURRENT`), current clinical requirement version + mandatory/preferred capability IDs, `readiness_ttl_minutes`.
2. **Step 1 — Spatial discovery:** Execute PostGIS query using `ST_DWithin(h.location, origin, $radius)` where `h.is_active = true`. Compute `straight_line_distance_m = ST_Distance(h.location, origin)`.
3. **Step 2 — Mandatory capability filter:** Split candidates into:
   - `ELIGIBLE`: all mandatory capabilities present & `is_listed_active = true`.
   - `EXCLUDED_MISSING_CAPABILITY`: missing ≥ 1 mandatory capability (store exact `missing_capability_ids`).
4. **Step 3 — Road ETA calculation (eligible hospitals only):** Batch-call OSRM Table API for `origin → [eligible hospitals]`.
   - On success: persist `hospital_route_estimates` with `route_provider = 'OSRM'`, `is_fallback_estimate = false`, `road_distance_m`, `road_duration_seconds`.
   - On OSRM failure/timeout: set `osrm_available = false`, persist fallback marker with `route_provider = 'HAVERSINE_FALLBACK_ESTIMATE'`, `is_fallback_estimate = true`, `road_duration_seconds = NULL`, `road_distance_m = NULL`.
5. **Step 4 — Readiness verification join:** Fetch latest `hospital_readiness_verifications` row (by `verified_at DESC, created_at DESC`) for each eligible hospital on this incident; calculate `FRESH` / `STALE` / `NONE`.
6. **Step 5 — Deterministic evidence-tier ranking (advisory):**
   - **Tier 1:** `FRESH` + `CONFIRMED_READY`
   - **Tier 2:** `FRESH` + `CONDITIONALLY_READY`
   - **Tier 3:** `NONE` or `STALE` or `UNREACHABLE` or `PENDING_CALLBACK` *(always flagged `REQUIRES_VERIFICATION`)*
   - **Tier 4:** `FRESH` + `NOT_READY` *(flagged `UNAVAILABLE_AT_LAST_CHECK`)*
   - **Within each tier sort by:**
     1. `road_duration_seconds ASC NULLS LAST` (if OSRM available)
     2. `preferred_matched_count DESC`
     3. `straight_line_distance_m ASC` (tie-breaker only; never primary recommendation rule!)
     4. `hospital.name ASC` (deterministic final tie-breaker)
7. **Step 6 — Persist & return:** Store `recommendation_runs` + all `recommendation_items` (both eligible and excluded) with an explicit `disclaimer` and full evidence payload. **Never** auto-assign a destination or auto-send a referral.

### 3.5 GPS Update Rules
- Incoming GPS payload must pass Zod validation (`lat ∈ [-90, 90]`, `lng ∈ [-180, 180]`, non-negative `accuracyMeters`/`speedKmh`, `headingDegrees ∈ [0, 360)`).
- Server records both client `recordedAt` and server `receivedAt`.
- Reject `recordedAt` more than 5 minutes in the future (clock-skew guard).
- Inside one transaction:
  - Insert into `ambulance_location_history` (with active `incident_id` if currently assigned).
  - Upsert `ambulance_current_locations` **only if** the new `recordedAt` is `>=` the currently stored `recordedAt` (prevents out-of-order packets from jumping the ambulance backward on live maps).
- Emit `ambulance:location_updated` after commit.

### 3.6 Role-Based Permissions Matrix

| Action / Resource | `ADMIN` | `CONTROL_ROOM_OPERATOR` | `REFERRAL_COORDINATOR` | `AMBULANCE_MEDICAL_STAFF` | `AMBULANCE_DRIVER` | `HOSPITAL_STAFF` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Manage users, roles & system config | ✅ | — | — | — | — | — |
| Inspect audit logs | ✅ | — | — | — | — | — |
| Administer hospital directory (all) | ✅ | Read | Read | Read | Read | Own hospital |
| Manage hospital profile/capabilities/equipment/specialists | ✅ | — | — | — | — | Own hospital |
| Administer ambulance fleet & crew roster | ✅ | Read / Roster | Read | Read | Read | — |
| Create / cancel incident | Read | ✅ | Read | — | — | — |
| View incidents | All | All | All | Assigned only | Assigned only | Referral target only |
| Assign / reassign ambulance | Read | ✅ | Read | — | — | — |
| Update assignment status milestones | — | ✅ (cancel/override) | — | Assigned only | Assigned only | — |
| Submit GPS location update | — | Sim only* | — | Assigned amb | Assigned amb | — |
| Submit / revise clinical requirements | — | — | — | Assigned inc | — | — |
| View clinical requirements | Audit meta** | Summary | ✅ | Assigned inc | — (or summary) | Active referral only |
| Run spatial discovery / recommendations | Read | ✅ | ✅ | — | — | — |
| Calculate OSRM route / ETA | Read | ✅ | ✅ | Assigned route | Assigned route | — |
| Record phone readiness verification | — | Read | ✅ | Read (assigned) | — | — |
| Create / send / withdraw referral | — | Read | ✅ | Read (assigned) | — | — |
| Respond to referral (`ACCEPTED`/`REJECTED`) | — | — | Log phone resp | — | — | Own hospital |
| Select final destination hospital | — | ✅ | ✅ | Read (assigned) | Read (assigned) | Read (if selected) |

\* Prototype simulation endpoint (if enabled by `system_configurations`) tags all records `is_simulated = true` and `source = 'SIMULATED_GPS'`.  
\** Admins inspect audit metadata without exposing clinical narrative notes unnecessarily.

---

## 4. Reconnection & Real-Time Consistency Flow

Because Socket.IO is **not** durable storage:
1. On initial page load, clients fetch canonical state from Express REST endpoints.
2. Clients open a Socket.IO connection and emit `room:join` for authorised rooms.
3. On network drop / Socket.IO reconnect (`connect` event after disconnect), the client **automatically**:
   - Re-emits `room:join` for active incident/ambulance/hospital subscriptions.
   - Re-fetches latest state from REST APIs to close any event gap that occurred while offline.
4. Client state merges incoming events by timestamp/version (e.g., ignoring `ambulance:location_updated` older than the current rendered `recordedAt`, and keeping highest `clinicalRequirement.versionNumber`).
