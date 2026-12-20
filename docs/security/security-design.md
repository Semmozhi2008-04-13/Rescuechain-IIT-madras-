# RescueChain — Security Design

> **Document status:** Draft v1.0  
> **Scope:** Authentication, authorization, data protection, API/Socket.IO hardening, audit logging, and operational security

---

## 1. Security Goals & Threat Model Summary

RescueChain coordinates time-critical emergency referrals and processes minimum-necessary clinical requirement metadata. Primary threats addressed:

| Threat | Mitigation |
| :--- | :--- |
| Unauthorised access / privilege escalation | JWT HttpOnly cookie auth + strict server-side RBAC + resource-level ownership checks |
| Cross-hospital or cross-ambulance data leaks (IDOR) | Every repository query & service check scopes by `hospital_id`, active `ambulance_crew_assignments`, or active `referrals` |
| Unqualified alteration of clinical requirements | `roles.can_author_clinical_requirements = TRUE` **plus** active incident ambulance crew check; append-only versioning |
| SQL injection | Exclusive parameterised SQL (`$1, $2, ...`) via `pg`; zero dynamic SQL string interpolation |
| CSRF on cookie-authenticated endpoints | `SameSite=Lax` cookies + strict `CORS` origin allowlist + `Origin`/`Referer` check on state-changing requests (optional double-submit CSRF token if cross-site deployment needed) |
| XSS & token theft | Tokens never stored in `localStorage`/`sessionStorage`; `HttpOnly` cookies; `helmet` security headers & CSP |
| Credential stuffing / brute force / API abuse | Argon2id password hashing + tiered `express-rate-limit` (strict on `/auth/login`, `/auth/refresh`) |
| Tampering with operational history | Append-only tables (`audit_logs`, `referral_events`, `incident_status_history`, `hospital_readiness_verifications`, `ambulance_location_history`) + optional DB immutability triggers |
| Sensitive data exposure in logs | Pino redaction + `audit_logs` metadata sanitizer; never log passwords, tokens, DB URLs, or patient clinical notes |
| Spoofed / unauthorized real-time eavesdropping | Socket.IO handshake verifies JWT cookie; `room:join` verifies role & DB resource membership server-side |

---

## 2. Authentication & Session Management

### 2.1 Password Hashing
- Use Node.js built-in memory-hard **`crypto.scrypt`** (`N = 16384, r = 8, p = 1, keylen = 64`) with a per-user 16-byte random salt, stored as `scrypt$N$r$p$saltBase64$hashBase64` and verified via `crypto.timingSafeEqual`. This avoids native C++ build failures on Windows while providing strong memory-hard hashing. *(Argon2id may be swapped in behind `src/modules/auth/password.ts` if desired.)*
- Minimum password policy (Zod): ≥ 10 characters, non-empty mix; deny common leaked placeholders in non-dev environments.

### 2.2 Token & Cookie Strategy
- **Access Token (`rc_access`):** Signed JWT (HS256 with ≥ 256-bit random `JWT_ACCESS_SECRET` from env, or RS256 for multi-service future). TTL: **15 minutes**. Claims: `{ sub, roles, hospitalId, jti, iat, exp, iss, aud }`.
- **Refresh Token (`rc_refresh`):** Cryptographically random opaque token (256 bits) or signed JWT stored as **SHA-256 hash** in `refresh_tokens`. TTL: **7 days**. Path scoped to `/api/v1/auth`.
- **Rotation & Reuse Detection:** Every `/auth/refresh` atomically revokes the old token (`revoked_at = NOW()`, `replaced_by_id = new.id`) and issues a fresh pair. Presenting an already-revoked token triggers **full session revocation** for that user + `TOKEN_REFRESH_REUSE` audit alert.
- **Cookie Flags:**
  - `HttpOnly: true` (inaccessible to client JS)
  - `Secure: true` in production (`NODE_ENV === 'production'`, HTTPS required)
  - `SameSite: 'lax'`
  - Explicit `Path` (`/` for `rc_access`, `/api/v1/auth` for `rc_refresh`)
- **Account Deactivation / Logout:** Immediately revokes active `refresh_tokens` and rejects future API/Socket requests because sensitive checks and refresh verify `users.is_active`.

---

## 3. Authorisation Model (RBAC + Resource-Level Guards)

### 3.1 Two-Layer Enforcement
1. **Route-level RBAC (`requireRoles`):** Blocks unpermitted roles before controller execution (`403 FORBIDDEN`).
2. **Service-level Resource Authorization (IDOR Prevention):**
   - `HOSPITAL_REPRESENTATIVE`: `targetHospitalId === user.hospital_id` for hospital profile updates, capability edits, incoming referrals, and referral responses. Returning `403 RESOURCE_SCOPE_DENIED` (or `404` where existence shouldn't leak) on mismatch.
   - `MEDICAL_STAFF` / `AMBULANCE_DRIVER`: Must hold an active row in `ambulance_crew_assignments` (`is_active = TRUE`) matching the ambulance (`POST /ambulances/:id/locations`) or the incident's active assignment (`GET /incidents/:id`, `PATCH /assignments/:id/status`).
   - Clinical requirement writes: Must **both** hold a role with `can_author_clinical_requirements = TRUE` (`MEDICAL_STAFF`) **and** be actively rostered on the ambulance assigned to that incident (`403 CLINICAL_AUTH_REQUIRED`).
   - Destination selection: Restricted to `EMERGENCY_COORDINATOR` or `CONTROL_ROOM_OPERATOR`; overrides without accepted referral or fresh `CONFIRMED_READY` verification require explicit `overrideAcknowledged` + `overrideJustification` and trigger high-priority audit logging.

---

## 4. Network, Transport & HTTP Hardening

- **HTTPS:** Mandatory in production (terminate TLS at reverse proxy/load balancer with `trust proxy` explicitly configured for accurate IP rate limiting and `Secure` cookies).
- **CORS:** Strict allowlist parsed from `CORS_ALLOWED_ORIGINS` (no wildcard `*` when `credentials: true`).
- **Security Headers (`helmet`):** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Strict-Transport-Security` (prod), and tailored `Content-Security-Policy` allowing configured OSM tile URLs.
- **Rate Limiting (`express-rate-limit`):**
  - `/api/v1/auth/login`: e.g., 10 requests / 15 min / IP (+ per-email backoff recommended).
  - `/api/v1/auth/refresh`: e.g., 30 requests / 15 min / IP.
  - `/api/v1/ambulances/:id/locations`: tuned higher for live GPS streaming (e.g., 60 requests / min / user).
  - General `/api/v1/*`: e.g., 120 requests / min / IP.
- **Request Body Limits:** JSON body size limit (`100kb` default) to prevent payload exhaustion.
- **UUID Validation:** Reject malformed UUID path/query parameters before hitting PostgreSQL.

---

## 5. Secrets & Environment Hygiene

- All secrets (`DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CORS_ALLOWED_ORIGINS`, `OSRM_BASE_URL`) loaded strictly from environment variables and validated at startup with Zod.
- Provide `backend/.env.example` and `frontend/.env.example` with **placeholder comments only** (zero real secrets).
- Ensure `.gitignore` excludes `.env`, `.env.local`, `.env.*.local`, logs, and build artifacts.
- **Frontend exposure:** Only `NEXT_PUBLIC_*` variables contain public, non-secret values (API base URL, OSM tile URL). No JWT secrets or DB URLs ever reach Next.js.

---

## 6. Logging, Audit Trail & Privacy (Data Minimisation)

### 6.1 Minimum Necessary Patient Data
RescueChain intentionally avoids collecting:
- Patient full names, phone numbers, home addresses, or government/national IDs.
- Full medical history, diagnostic labels from automated systems, or billing/insurance records.

Only operationally essential emergency attributes (`patient_count`, `patient_age_group`, `patient_sex_code`, brief `caller_summary`, and structured clinical capability requirements) are stored.

### 6.2 Structured Logging (`pino`)
Every log line includes `requestId`, HTTP method, route path, status code, latency, and safe `userId` (when authenticated).

**Mandatory redaction paths:**
- `req.headers.authorization`
- `req.headers.cookie`
- `res.headers['set-cookie']`
- `*.password`, `*.currentPassword`, `*.newPassword`, `*.temporaryPassword`, `*.passwordHash`
- `*.token`, `*.refreshToken`, `*.accessToken`, `*.secret`, `*.databaseUrl`
- `*.clinicalSummary`, `*.stabilizationNotes`, `*.callerSummary`

### 6.3 Audit Logging (`audit_logs`)
Mandatory audited events:
- `AUTH_LOGIN_SUCCESS`, `AUTH_LOGIN_FAILED`, `AUTH_LOGOUT`, `AUTH_TOKEN_REFRESH_REUSE`, `AUTH_PASSWORD_CHANGED`
- `USER_CREATED`, `USER_UPDATED`, `USER_ROLES_CHANGED`, `USER_DEACTIVATED`
- `CONFIG_UPDATED`
- `HOSPITAL_CREATED`, `HOSPITAL_UPDATED`, `HOSPITAL_CAPABILITIES_UPDATED`
- `INCIDENT_CREATED`, `INCIDENT_STATUS_CHANGED`, `INCIDENT_CANCELLED`
- `AMBULANCE_ASSIGNED`, `ASSIGNMENT_STATUS_CHANGED`, `AMBULANCE_CREW_CHANGED`
- `CLINICAL_REQUIREMENTS_SUBMITTED` *(logs version number & capability codes, NOT clinical narrative)*
- `HOSPITAL_VERIFICATION_RECORDED` *(flags `isSimulated`)*
- `RECOMMENDATION_RUN_CREATED`
- `REFERRAL_CREATED`, `REFERRAL_STATUS_CHANGED`, `REFERRAL_RESPONDED`
- `DESTINATION_SELECTED` *(includes `isOverride: true/false` and `overrideJustification`)*
- `ACCESS_DENIED` *(captures attempted unauthorized resource access)*

---

## 7. Real-Time Socket.IO Security

- Reject unauthenticated upgrade handshakes (expired/missing/invalid `rc_access` cookie).
- Enforce `room:join` authorization against live database state (never trust client-supplied `role`, `hospitalId`, or `ambulanceId`).
- Emit minimal operational payloads; omit sensitive free-text clinical notes from Socket.IO broadcasts (authorised roles fetch full detail over REST).
- Never accept state-changing events directly from Socket.IO clients — all mutations go through validated REST endpoints with audit logging.

---

## 8. Prototype & Synthetic Data Controls

- Seed data **never** uses real patient information or real emergency calls.
- Synthetic hospitals, ambulances, GPS tracks, and simulated responses are tagged `is_simulated = TRUE` in PostgreSQL.
- `system_configurations.allow_simulated_responses` allows administrators to disable simulated readiness/referral responses completely outside demo environments.
