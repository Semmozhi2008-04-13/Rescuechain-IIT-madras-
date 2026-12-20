# RescueChain — API & Socket.IO Specification

> **Document status:** Draft v1.0  
> **Base URL:** `/api/v1`  
> **Authentication:** Short-lived JWT access token (`rc_access`) + rotating refresh token (`rc_refresh`) stored in `HttpOnly`, `SameSite=Lax`, `Secure` (prod) cookies.  
> **Traceability:** Every response echoes `X-Request-Id` header and `requestId` in JSON body.

---

## 1. Standard Response & Error Envelopes

### Success Envelope
```json
{
  "success": true,
  "data": { ... },
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 42,
    "totalPages": 3
  },
  "error": null,
  "requestId": "9f3f3c41-4a7b-4f9d-b9f1-8b2f1f1f2f3f"
}
```
*(`meta` is omitted for non-paginated single-resource responses.)*

### Error Envelope
```json
{
  "success": false,
  "data": null,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request payload",
    "details": [
      { "field": "latitude", "message": "Must be between -90 and 90" }
    ]
  },
  "requestId": "9f3f3c41-4a7b-4f9d-b9f1-8b2f1f1f2f3f"
}
```

### Standard HTTP Status & Error Codes
| HTTP | Code | Meaning |
| :---: | :--- | :--- |
| `400` | `VALIDATION_ERROR`, `INVALID_COORDINATES` | Zod validation or malformed input |
| `401` | `UNAUTHENTICATED`, `TOKEN_EXPIRED`, `INVALID_CREDENTIALS` | Missing/invalid/expired auth cookie |
| `403` | `FORBIDDEN`, `RESOURCE_SCOPE_DENIED`, `CLINICAL_AUTH_REQUIRED` | Role or resource ownership denied |
| `404` | `NOT_FOUND` | Entity does not exist (or hidden outside scope) |
| `409` | `CONFLICT`, `INVALID_STATE_TRANSITION`, `AMBULANCE_UNAVAILABLE`, `DUPLICATE_ACTIVE_REFERRAL` | Unique/state/concurrency conflict |
| `422` | `OVERRIDE_JUSTIFICATION_REQUIRED`, `DESTINATION_EVIDENCE_REQUIRED` | Business invariant unmet |
| `429` | `RATE_LIMITED` | Too many requests |
| `502` | `EXTERNAL_ROUTING_UNAVAILABLE` | Upstream OSRM error (where hard failure requested) |
| `500` | `INTERNAL_ERROR` | Unexpected error (no stack trace or SQL leaked) |

### Pagination Query Convention
List endpoints accept `?page=1&limit=20&sortBy=<field>&sortOrder=asc|desc` (`limit` clamped `1..100`).

---

## 2. REST Endpoints by Module

### 2.1 Health (`health`)

| Method | URL | Auth / Role | Purpose | Request | Response (`data`) | Errors |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/health/live` | Public | Process liveness probe | — | `{ status: "ok", timestamp }` | — |
| `GET` | `/api/v1/health/ready` | Public | Checks PG + PostGIS + informational OSRM status | — | `{ status: "ready"\|"degraded", db: { ok, postgisVersion }, osrm: { configured, ok } }` | `503` if DB/PostGIS down |

---

### 2.2 Auth (`auth`)

| Method | URL | Auth / Role | Purpose | Request Body | Response (`data`) | Errors |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/login` | Public (strict rate limit) | Authenticate user & set HttpOnly JWT cookies | `{ email, password }` | `{ user: { id, email, fullName, roles[], hospitalId, activeAmbulanceId, mustChangePassword } }` | `400`, `401 INVALID_CREDENTIALS`, `403` (inactive user), `429` |
| `POST` | `/api/v1/auth/refresh` | Refresh cookie | Rotate refresh token & issue new access cookie | — (cookie) | `{ user: { ... } }` | `401 TOKEN_EXPIRED` / reuse revoked |
| `POST` | `/api/v1/auth/logout` | Auth (any) | Revoke refresh token & clear auth cookies | — | `{ loggedOut: true }` | `401` |
| `GET` | `/api/v1/auth/me` | Auth (any) | Fetch current user session & effective permissions | — | `{ user: { id, email, fullName, roles[], canAuthorClinicalRequirements, hospitalId, activeAmbulanceId } }` | `401` |
| `POST` | `/api/v1/auth/change-password` | Auth (any) | Change own password & revoke other sessions | `{ currentPassword, newPassword }` | `{ passwordChanged: true }` | `400`, `401` |

---

### 2.3 Users & Roles (`users`)

| Method | URL | Auth / Role | Purpose | Request | Response (`data`) | Errors |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/roles` | Auth: `ADMIN` | List all roles | — | `Role[]` | `401`, `403` |
| `GET` | `/api/v1/users` | Auth: `ADMIN` | Paginated user list | Query: `page, limit, role, hospitalId, isActive, search` | `UserSummary[]` + `meta` | `401`, `403` |
| `GET` | `/api/v1/users/:id` | Auth: `ADMIN` | User detail | Param: UUID `id` | `UserDetail` | `401`, `403`, `404` |
| `POST` | `/api/v1/users` | Auth: `ADMIN` | Create user & assign roles | `{ email, fullName, phone?, temporaryPassword, roleCodes[], hospitalId? }` | `UserDetail` (`201`) | `400`, `401`, `403`, `409` duplicate email, `422` missing `hospitalId` for `HOSPITAL_STAFF` |
| `PATCH` | `/api/v1/users/:id` | Auth: `ADMIN` | Update profile/active status/hospital link | `{ fullName?, phone?, isActive?, hospitalId? }` | `UserDetail` | `400`, `401`, `403`, `404`, `409` last admin |
| `PUT` | `/api/v1/users/:id/roles` | Auth: `ADMIN` | Replace user role set | `{ roleCodes: string[] }` | `UserDetail` | `400`, `401`, `403`, `404`, `409` last admin |

---

### 2.4 System Configuration & Audit (`config`, `audit`)

| Method | URL | Auth / Role | Purpose | Request | Response (`data`) | Errors |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/config` | Auth: `ADMIN` | List system config entries (sensitive masked) | — | `ConfigEntry[]` | `401`, `403` |
| `PUT` | `/api/v1/config/:key` | Auth: `ADMIN` | Update validated config value | `{ value: any }` | `ConfigEntry` | `400`, `401`, `403`, `404` |
| `GET` | `/api/v1/config/operational` | Auth (any) | Read non-sensitive operational defaults (search radius, readiness TTL, sim flags) | — | `{ defaultSearchRadiusKm, readinessTtlMinutes, allowSimulatedResponses }` | `401` |
| `GET` | `/api/v1/audit-logs` | Auth: `ADMIN` | Paginated audit inspection | Query: `page, limit, action, entityType, entityId, actorUserId, outcome, from, to` | `AuditLog[]` + `meta` | `400`, `401`, `403` |

---

### 2.5 Hospitals, Capabilities, Contacts, Equipment & Specialists (`hospitals`)

| Method | URL | Auth / Role | Purpose | Request | Response (`data`) | Errors |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/capabilities` | Auth (any) | List clinical capability catalog | Query: `category?, isActive?` | `ClinicalCapability[]` | `401` |
| `POST` | `/api/v1/capabilities` | Auth: `ADMIN` | Create capability definition | `{ code, name, category, description? }` | `ClinicalCapability` (`201`) | `400`, `401`, `403`, `409` |
| `PATCH` | `/api/v1/capabilities/:id` | Auth: `ADMIN` | Update capability definition | `{ name?, category?, description?, isActive? }` | `ClinicalCapability` | `400`, `401`, `403`, `404` |
| `GET` | `/api/v1/hospitals` | Auth (any) | Paginated hospital directory search | Query: `page, limit, city?, traumaLevel?, capabilityCode?, isActive?, search?` | `HospitalSummary[]` + `meta` | `400`, `401` |
| `GET` | `/api/v1/hospitals/nearby` | Auth: `REFERRAL_COORDINATOR`, `CONTROL_ROOM_OPERATOR`, `ADMIN` | PostGIS spatial discovery *(labels distance as straight-line, NOT ETA)* | Query: `lat, lng, radiusMeters?, capabilityCodes[]?` | `Array<{ hospital, straightLineDistanceMeters, matchedCapabilities, missingCapabilities, readinessNotice: "NOT_VERIFIED_LIVE" }>` | `400`, `401`, `403` |
| `GET` | `/api/v1/hospitals/:id` | Auth (any; `HOSPITAL_STAFF` own hospital or directory summary) | Full hospital profile, contacts, capabilities, equipment, specialists *(clearly marked as directory/declared)* | Param: UUID `id` | `HospitalDetail` | `401`, `403`, `404` |
| `POST` | `/api/v1/hospitals` | Auth: `ADMIN` | Create hospital directory entry | `{ code, name, facilityType, addressLine, city, state, postalCode?, latitude, longitude, emergencyPhone, switchboardPhone?, traumaLevel?, is24x7?, isSimulated? }` | `HospitalDetail` (`201`) | `400`, `401`, `403`, `409` |
| `PATCH` | `/api/v1/hospitals/:id` | Auth: `ADMIN`, or `HOSPITAL_STAFF` (own hospital; restricted fields) | Update hospital profile | `{ name?, addressLine?, emergencyPhone?, switchboardPhone?, traumaLevel?, is24x7?, latitude?, longitude?, isActive? (ADMIN only) }` | `HospitalDetail` | `400`, `401`, `403`, `404` |
| `PUT` | `/api/v1/hospitals/:id/capabilities` | Auth: `ADMIN`, or `HOSPITAL_STAFF` (own hospital) | Upsert hospital's persistent listed capabilities | `{ items: [{ capabilityId, capabilityLevel, serviceSchedule, notes?, isListedActive }] }` | `HospitalCapability[]` | `400`, `401`, `403`, `404` |
| `POST` | `/api/v1/hospitals/:id/contacts` | Auth: `ADMIN`, or `HOSPITAL_STAFF` (own hospital) | Add hospital contact desk/number | `{ contactType, name, phone, extension?, availableHours?, isPrimary? }` | `HospitalContact` (`201`) | `400`, `401`, `403`, `404` |
| `PATCH` | `/api/v1/hospitals/:id/contacts/:contactId` | Auth: `ADMIN`, or `HOSPITAL_STAFF` (own hospital) | Update contact | Partial contact fields + `isActive?` | `HospitalContact` | `400`, `401`, `403`, `404` |
| `PUT` | `/api/v1/hospitals/:id/equipment` | Auth: `ADMIN`, or `HOSPITAL_STAFF` (own hospital) | Replace/upsert declared equipment inventory | `{ items: [{ equipmentCode, equipmentName, category, declaredCount, notes?, isListedActive }] }` | `HospitalEquipment[]` | `400`, `401`, `403`, `404` |
| `PUT` | `/api/v1/hospitals/:id/specialists` | Auth: `ADMIN`, or `HOSPITAL_STAFF` (own hospital) | Replace/upsert declared specialist roster | `{ items: [{ specialtyCode, specialtyName, declaredCount, onCallPolicy, notes?, isListedActive }] }` | `HospitalSpecialist[]` | `400`, `401`, `403`, `404` |

---

### 2.6 Ambulances, Crew Roster & GPS (`ambulances`)

| Method | URL | Auth / Role | Purpose | Request | Response (`data`) | Errors |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/ambulances` | Auth: `ADMIN`, `CONTROL_ROOM_OPERATOR`, `REFERRAL_COORDINATOR` | List fleet with current status & latest GPS | Query: `page, limit, status?, ambulanceType?, isActive?` | `AmbulanceWithLocation[]` + `meta` | `400`, `401`, `403` |
| `GET` | `/api/v1/ambulances/my-active` | Auth: `AMBULANCE_MEDICAL_STAFF`, `AMBULANCE_DRIVER` | Fetch caller's active rostered ambulance & active assignment | — | `{ ambulance, currentLocation, activeAssignment }` | `401`, `403`, `404` |
| `GET` | `/api/v1/ambulances/:id` | Auth: `ADMIN`, `CONTROL_ROOM_OPERATOR`, `REFERRAL_COORDINATOR`, or assigned crew | Ambulance detail + active crew + current location | Param: UUID `id` | `AmbulanceDetail` | `401`, `403`, `404` |
| `POST` | `/api/v1/ambulances` | Auth: `ADMIN` | Register ambulance | `{ vehicleNumber, callSign, ambulanceType, homeStationName, homeLatitude?, homeLongitude?, isSimulated? }` | `AmbulanceDetail` (`201`) | `400`, `401`, `403`, `409` |
| `PATCH` | `/api/v1/ambulances/:id` | Auth: `ADMIN`, `CONTROL_ROOM_OPERATOR` (`status` -> `OUT_OF_SERVICE`/`AVAILABLE` only) | Update ambulance metadata/status | `{ ambulanceType?, homeStationName?, status?, isActive? }` | `AmbulanceDetail` | `400`, `401`, `403`, `404`, `409` |
| `POST` | `/api/v1/ambulances/:id/crew` | Auth: `ADMIN`, `CONTROL_ROOM_OPERATOR` | Assign crew user to active shift on ambulance | `{ userId, crewRole: "MEDICAL_STAFF"\|"DRIVER" }` | `CrewAssignment` (`201`) | `400`, `401`, `403`, `404`, `409` |
| `DELETE` | `/api/v1/ambulances/:id/crew/:crewAssignmentId` | Auth: `ADMIN`, `CONTROL_ROOM_OPERATOR` | End crew shift (`is_active = false, shift_end = NOW()`) | — | `CrewAssignment` | `401`, `403`, `404` |
| `POST` | `/api/v1/ambulances/:id/locations` | Auth: assigned `AMBULANCE_MEDICAL_STAFF`/`AMBULANCE_DRIVER` (or `CONTROL_ROOM_OPERATOR` only if `source: "SIMULATED_GPS"` & simulation enabled) | Persist validated GPS coordinate (updates `current` + appends `history`) | `{ latitude, longitude, accuracyMeters?, speedKmh?, headingDegrees?, source, isSimulated?, recordedAt }` | `{ currentLocation, historyRecordId, updatedCurrent: boolean }` (`201`) | `400 INVALID_COORDINATES`, `401`, `403`, `404` |
| `GET` | `/api/v1/ambulances/:id/locations/history` | Auth: `ADMIN`, `CONTROL_ROOM_OPERATOR`, `REFERRAL_COORDINATOR`, or assigned crew | Paginated GPS trail | Query: `page, limit, incidentId?, from?, to?` | `LocationHistoryPoint[]` + `meta` | `400`, `401`, `403`, `404` |

---

### 2.7 Incidents & Assignments (`incidents`)

| Method | URL | Auth / Role | Purpose | Request | Response (`data`) | Errors |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/incidents` | Auth: `ADMIN`, `CONTROL_ROOM_OPERATOR`, `REFERRAL_COORDINATOR` (all); crew (assigned only); hospital (referral targets only) | Paginated incident list | Query: `page, limit, status?, severityLevel?, from?, to?, search?` | `IncidentSummary[]` + `meta` | `400`, `401`, `403` |
| `GET` | `/api/v1/incidents/:id` | Auth (scoped as above) | Full incident detail including active assignment, current clinical requirement summary, selected hospital, status history | Param: UUID `id` | `IncidentDetail` | `401`, `403`, `404` |
| `POST` | `/api/v1/incidents` | Auth: `CONTROL_ROOM_OPERATOR` | Create incident (`REPORTED`) | `{ incidentType, severityLevel, latitude, longitude, addressSummary, landmark?, callerSummary?, patientCount?, patientAgeGroup?, patientSexCode?, isSimulated? }` | `IncidentDetail` (`201`) | `400`, `401`, `403` |
| `PATCH` | `/api/v1/incidents/:id/status` | Auth: `CONTROL_ROOM_OPERATOR`, `REFERRAL_COORDINATOR` (coordination/diversion transitions) | Controlled incident status transition | `{ status, reason? }` | `IncidentDetail` | `400`, `401`, `403`, `404`, `409 INVALID_STATE_TRANSITION` |
| `GET` | `/api/v1/incidents/:id/history` | Auth (scoped to incident access) | Append-only status transition history | — | `IncidentStatusHistoryItem[]` | `401`, `403`, `404` |
| `POST` | `/api/v1/incidents/:id/assign-ambulance` | Auth: `CONTROL_ROOM_OPERATOR` | Transactionally assign an `AVAILABLE` ambulance (`FOR UPDATE`) | `{ ambulanceId, isPrimary?: true }` | `AmbulanceAssignment` (`201`) | `400`, `401`, `403`, `404`, `409 AMBULANCE_UNAVAILABLE` |
| `PATCH` | `/api/v1/assignments/:assignmentId/status` | Auth: assigned crew (`AMBULANCE_MEDICAL_STAFF`/`AMBULANCE_DRIVER`) or `CONTROL_ROOM_OPERATOR` (`REASSIGNED`/`CANCELLED`) | Update assignment milestone | `{ status, reason? }` | `AmbulanceAssignment` | `400`, `401`, `403`, `404`, `409 INVALID_STATE_TRANSITION` |
| `POST` | `/api/v1/incidents/:id/select-destination` | Auth: `REFERRAL_COORDINATOR`, `CONTROL_ROOM_OPERATOR` | Explicit **human** final destination hospital decision | `{ hospitalId, referralId?, rationale, overrideAcknowledged?: boolean, overrideJustification?: string, withdrawOtherReferrals?: boolean }` | `{ incident, selectedReferral, withdrawnReferralIds[] }` | `400`, `401`, `403`, `404`, `409`, `422 OVERRIDE_JUSTIFICATION_REQUIRED` |

---

### 2.8 Clinical Requirements (`clinical-requirements`)

| Method | URL | Auth / Role | Purpose | Request | Response (`data`) | Errors |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/incidents/:id/clinical-requirements` | Auth: `REFERRAL_COORDINATOR`, `CONTROL_ROOM_OPERATOR` (summary), assigned `AMBULANCE_MEDICAL_STAFF`, target `HOSPITAL_STAFF` (active referral) | Current version + optional version history | Query: `includeHistory=true\|false` | `{ current, history[] }` | `401`, `403`, `404` |
| `POST` | `/api/v1/incidents/:id/clinical-requirements` | Auth: **`AMBULANCE_MEDICAL_STAFF` assigned to incident** (`can_author_clinical_requirements = true`) | Submit initial version or append new revision (never overwrites history) | `{ consciousnessLevel, airwayConcern, oxygenRequired, ventilatorLikelyNeeded, stabilizationNotes?, clinicalSummary?, requiredCapabilities: [{ capabilityId, priority: "MANDATORY"\|"PREFERRED", notes? }] }` | `ClinicalRequirementVersion` (`201`) | `400`, `401`, `403 CLINICAL_AUTH_REQUIRED`, `404` |

---

### 2.9 Routing, Verifications & Recommendations (`routing`, `verifications`, `recommendations`)

| Method | URL | Auth / Role | Purpose | Request | Response (`data`) | Errors |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/incidents/:id/routes/calculate` | Auth: `REFERRAL_COORDINATOR`, `CONTROL_ROOM_OPERATOR`, assigned crew | Calculate OSRM road distance, ETA & optional polyline | `{ hospitalIds: UUID[], originType?: "INCIDENT_SCENE"\|"AMBULANCE_CURRENT", includeGeometry?: boolean }` | `{ osrmAvailable, estimates: HospitalRouteEstimate[] }` | `400`, `401`, `403`, `404` |
| `GET` | `/api/v1/incidents/:id/verifications` | Auth: `REFERRAL_COORDINATOR`, `CONTROL_ROOM_OPERATOR`, assigned `AMBULANCE_MEDICAL_STAFF` | List append-only verification logs (with computed `freshness: FRESH\|STALE`) | Query: `hospitalId?, page, limit` | `HospitalReadinessVerification[]` + `meta` | `401`, `403`, `404` |
| `POST` | `/api/v1/incidents/:id/verifications` | Auth: `REFERRAL_COORDINATOR` | Record incident-specific phone readiness verification (append-only) | `{ hospitalId, contactId?, contactPersonName?, contactPhoneUsed?, sourceType: "PHONE_VERIFICATION"\|"SIMULATED_RESPONSE", responseStatus, estimatedAcceptanceWindowMin?, contactNotes, verifiedAt?, checklist: [{ itemCode, capabilityId?, result, detailNotes? }] }` | `HospitalReadinessVerification` (`201`) | `400`, `401`, `403`, `404`, `422` (if simulated disabled) |
| `POST` | `/api/v1/incidents/:id/recommendations` | Auth: `REFERRAL_COORDINATOR`, `CONTROL_ROOM_OPERATOR` | Execute filter-first, rank-second recommendation run & persist evidence | `{ searchRadiusMeters?, originType?: "INCIDENT_SCENE"\|"AMBULANCE_CURRENT" }` | `{ run, eligible: RecommendationItem[], excluded: RecommendationItem[], warnings[], disclaimer }` (`201`) | `400`, `401`, `403`, `404` |
| `GET` | `/api/v1/incidents/:id/recommendations` | Auth: `REFERRAL_COORDINATOR`, `CONTROL_ROOM_OPERATOR` | List historical recommendation runs | Query: `page, limit` | `RecommendationRunSummary[]` + `meta` | `401`, `403`, `404` |
| `GET` | `/api/v1/incidents/:id/recommendations/:runId` | Auth: `REFERRAL_COORDINATOR`, `CONTROL_ROOM_OPERATOR` | Retrieve persisted evidence snapshot for a specific run | — | `{ run, eligible[], excluded[], disclaimer }` | `401`, `403`, `404` |

---

### 2.10 Referrals (`referrals`)

| Method | URL | Auth / Role | Purpose | Request | Response (`data`) | Errors |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/referrals` | Auth: `REFERRAL_COORDINATOR`/`CONTROL_ROOM_OPERATOR`/`ADMIN` (all); `HOSPITAL_STAFF` (own `hospital_id` only) | Paginated referral list | Query: `page, limit, incidentId?, hospitalId?, status?` | `ReferralSummary[]` + `meta` | `400`, `401`, `403` |
| `GET` | `/api/v1/referrals/:id` | Auth (scoped as above + assigned crew read) | Referral detail + immutable `events[]` timeline | Param: UUID `id` | `ReferralDetail` | `401`, `403`, `404` |
| `POST` | `/api/v1/referrals` | Auth: `REFERRAL_COORDINATOR` | Create referral (`DRAFT` or immediately `SENT`) | `{ incidentId, hospitalId, clinicalRequirementId?, verificationId?, routeEstimateId?, sendImmediately?: boolean, expiresInMinutes?, notes? }` | `ReferralDetail` (`201`) | `400`, `401`, `403`, `404`, `409 DUPLICATE_ACTIVE_REFERRAL` |
| `POST` | `/api/v1/referrals/:id/send` | Auth: `REFERRAL_COORDINATOR` | Transition `DRAFT` → `SENT` | `{ notes? }` | `ReferralDetail` | `401`, `403`, `404`, `409 INVALID_STATE_TRANSITION` |
| `POST` | `/api/v1/referrals/:id/respond` | Auth: `HOSPITAL_STAFF` (own `hospital_id` only) **OR** `REFERRAL_COORDINATOR` (logging phone/simulated response) | Record hospital response (`VIEWED`, `ACCEPTED`, `CONDITIONALLY_ACCEPTED`, `REJECTED`). **Does NOT select final destination.** | `{ response: "VIEWED"\|"ACCEPTED"\|"CONDITIONALLY_ACCEPTED"\|"REJECTED", notes?, rejectionReason?, isSimulated? }` | `ReferralDetail` | `400`, `401`, `403`, `404`, `409 INVALID_STATE_TRANSITION` |
| `POST` | `/api/v1/referrals/:id/withdraw` | Auth: `REFERRAL_COORDINATOR` | Withdraw or cancel referral with mandatory reason | `{ status: "CANCELLED"\|"WITHDRAWN", reason }` | `ReferralDetail` | `400`, `401`, `403`, `404`, `409 INVALID_STATE_TRANSITION` |
| `GET` | `/api/v1/referrals/:id/events` | Auth (scoped to referral access) | Fetch append-only referral event timeline | — | `ReferralEvent[]` | `401`, `403`, `404` |

---

## 3. Socket.IO Real-Time Event Contracts

### 3.1 Connection & Authentication
- **Endpoint:** Same origin/port as Express HTTP server (`path: "/socket.io"`).
- **Handshake Auth:** Client connects with `withCredentials: true` so the browser sends the `rc_access` `HttpOnly` cookie automatically during the upgrade handshake.
- **Server Verification:** Socket middleware parses cookie, verifies JWT signature & expiry, loads active user/roles/hospital/active ambulance from DB, and attaches `socket.data.user`. Unauthenticated or inactive users are rejected immediately (`connect_error: UNAUTHENTICATED`).
- **CORS:** Strictly restricted to `ALLOWED_ORIGINS` (identical to Express CORS allowlist).

### 3.2 Room Naming & Server-Side Authorization

| Room Name | Who May Join | Validation Rule |
| :--- | :--- | :--- |
| `control-room` | `CONTROL_ROOM_OPERATOR`, `ADMIN` | Role check on `room:join` |
| `coordinators` | `REFERRAL_COORDINATOR`, `CONTROL_ROOM_OPERATOR`, `ADMIN` | Role check on `room:join` |
| `incident:<incidentId>` | `CONTROL_ROOM_OPERATOR`, `REFERRAL_COORDINATOR`, `ADMIN`, assigned ambulance crew, `HOSPITAL_STAFF` with active referral targeting their hospital | DB membership/ownership check on `room:join` |
| `ambulance:<ambulanceId>` | `CONTROL_ROOM_OPERATOR`, `REFERRAL_COORDINATOR`, `ADMIN`, crew actively rostered to `<ambulanceId>` | DB roster check on `room:join` |
| `hospital:<hospitalId>` | `ADMIN`, `REFERRAL_COORDINATOR`, `CONTROL_ROOM_OPERATOR`, `HOSPITAL_STAFF` whose `user.hospital_id === hospitalId` | Strict `hospital_id` match |

> **Client Events (`Client -> Server`):**
> - `room:join` — payload `{ room: string }`, ack `{ ok: boolean, error?: string }`
> - `room:leave` — payload `{ room: string }`, ack `{ ok: boolean }`
>
> Clients **cannot** broadcast operational updates directly over Socket.IO. All state mutations happen through validated REST APIs, persist to PostgreSQL in a transaction, and **then** Express broadcasts the corresponding event.

### 3.3 Server-to-Client Events (`Server -> Client`)

| Event Name | Target Rooms | Payload Schema | Notes |
| :--- | :--- | :--- | :--- |
| `incident:created` | `control-room`, `coordinators` | `{ incidentId, incidentCode, severityLevel, status, location: { lat, lng }, addressSummary, isSimulated, createdAt }` | No sensitive PII |
| `incident:status_updated` | `control-room`, `coordinators`, `incident:<id>` | `{ incidentId, fromStatus, toStatus, changedBy, reason?, changedAt }` | Triggered post-commit |
| `assignment:updated` | `control-room`, `coordinators`, `incident:<id>`, `ambulance:<id>` | `{ assignmentId, incidentId, ambulanceId, status, isPrimary, updatedAt }` | |
| `ambulance:status_updated` | `control-room`, `coordinators`, `ambulance:<id>` | `{ ambulanceId, callSign, status, updatedAt }` | |
| `ambulance:location_updated` | `control-room`, `coordinators`, `ambulance:<id>`, `incident:<activeIncidentId>` | `{ ambulanceId, callSign, incidentId?, lat, lng, accuracyMeters?, speedKmh?, headingDegrees?, source, isSimulated, recordedAt, receivedAt }` | Timestamped; client ignores older `recordedAt` |
| `incident:clinical_requirements_updated` | `coordinators`, `incident:<id>` | `{ incidentId, clinicalRequirementId, versionNumber, mandatoryCapabilityCodes[], preferredCapabilityCodes[], authoredBy, createdAt }` | Omits free-text `clinicalSummary` from broadcast |
| `incident:hospital_verified` | `coordinators`, `control-room`, `incident:<id>` | `{ verificationId, incidentId, hospitalId, responseStatus, sourceType, isSimulated, verifiedAt }` | Triggers UI refresh of readiness badge |
| `incident:recommendations_generated` | `coordinators`, `control-room`, `incident:<id>` | `{ runId, incidentId, candidateCount, eligibleCount, verifiedReadyCount, osrmAvailable, createdAt }` | Client fetches full evidence via REST |
| `incident:destination_selected` | `control-room`, `coordinators`, `incident:<id>`, `ambulance:<activeId>`, `hospital:<selectedId>` | `{ incidentId, selectedHospitalId, selectedHospitalName, selectedReferralId?, selectedBy, selectedAt }` | Authoritative human selection notice |
| `referral:created` | `coordinators`, `incident:<id>`, `hospital:<hospitalId>` | `{ referralId, referralCode, incidentId, hospitalId, status, isSimulated, createdAt }` | |
| `referral:updated` | `coordinators`, `incident:<id>`, `hospital:<hospitalId>` | `{ referralId, incidentId, hospitalId, fromStatus, toStatus, actorType, isSimulated, updatedAt }` | Never auto-marks destination selected |

### 3.4 Disconnect & Reconnect Handling
- Frontend Socket.IO Client uses built-in exponential backoff reconnection.
- On `reconnect` / subsequent `connect`, the client re-joins active rooms **and** refetches active REST resources so zero state updates are permanently missed.
