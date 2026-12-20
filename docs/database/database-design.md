# RescueChain — Database Design (PostgreSQL 18 + PostGIS)

> **Document status:** Draft v1.1 (Updated for 20 requested domains — see Change Log below)  
> **Engine:** PostgreSQL 18.x (or 16/17 via PostGIS Docker) with PostGIS (`postgis` extension) and `pgcrypto`  
> **Environment note:** Local PostgreSQL 18.4 binary is installed, but `postgis.control` must be installed before running migrations. See [database-setup.md](./database-setup.md).

### Change Log (v1.0 → v1.1 — Explicit ERD Additions)
Per the 20-domain database implementation request, **three tables** were added to the v1.0 baseline (no silent changes):
1. **`clinical_categories`** *(Domain 9)* — Normalises `clinical_capabilities.category` from a static `TEXT + CHECK` column into a UUID-keyed reference table with `category_id` FK.
2. **`transfer_records`** *(Domain 18)* — Tracks physical transport/handover execution separately from coordination referrals (`referrals` / `referral_events`). Supports both `PRIMARY_TRANSPORT` (scene → hospital) and `INTER_HOSPITAL` transfers.
3. **`road_hazards`** *(Domain 19)* — Stores spatial road disruptions (`GEOGRAPHY(POINT, 4326)` + GIST index) for map overlays and advisory route awareness.

---

## 1. Database Engineering Standards

1. **Primary Keys:** `UUID` (`DEFAULT gen_random_uuid()`) for all major business entities. Natural keys (`key TEXT`) only for `system_configurations` and `schema_migrations`.
2. **Timestamps:** `TIMESTAMPTZ` everywhere (stored in UTC; rendered in client local timezone).
3. **Geospatial Columns:** `GEOGRAPHY(POINT, 4326)` for accurate spherical distance calculations in meters (`ST_DWithin`, `ST_Distance`) using WGS-84 coordinates `(longitude, latitude)` — **note PostGIS coordinate order is `(lng, lat)`**.
4. **Indexes:** `GIST` on all `GEOGRAPHY` columns; `B-tree` on FKs, statuses, timestamps, and common filter/sort predicates; partial `UNIQUE` indexes for active-record invariants.
5. **Constraints:** Explicit `FOREIGN KEY` with deliberate `ON DELETE` semantics (`RESTRICT` on historical/business records, `CASCADE` only on tightly owned child detail rows such as verification checklist items or refresh tokens), `UNIQUE`, and `CHECK` constraints (prefer `TEXT + CHECK` over PostgreSQL `ENUM` types so enum evolution stays easy in raw SQL migrations).
6. **Immutability:** Append-only tables (`audit_logs`, `ambulance_location_history`, `incident_status_history`, `incident_clinical_requirements`, `hospital_readiness_verifications`, `recommendation_runs`, `recommendation_items`, `referral_events`) are **never** updated or deleted by application code.
7. **Parameterised SQL Only:** Repositories execute `$1, $2, ...` queries via `pg`. Zero string concatenation of user inputs.
8. **Separation of Concerns:**
   - **Persistent hospital capabilities** (`hospital_capabilities`, `hospital_equipment`, `hospital_specialists`) are strictly separated from **incident-specific operational readiness** (`hospital_readiness_verifications`).
   - **Current ambulance location** (`ambulance_current_locations`) is strictly separated from **location history** (`ambulance_location_history`).
9. **Minimum Necessary Patient Data:** No full names, national IDs, addresses, or unnecessary medical records are stored for patients. Only operational fields (`patient_count`, `patient_age_group`, `patient_sex_code`, `caller_summary`) and structured clinical capability requirements exist.

---

## 2. Normalisation & Snapshot Decisions

| Decision | Choice | Rationale |
| :--- | :--- | :--- |
| Directory tables (`hospitals`, `hospital_contacts`, `clinical_capabilities`, `hospital_capabilities`, `hospital_equipment`, `hospital_specialists`) | **3NF normalised** | Avoids update anomalies when hospital profiles or capability names change. |
| User roles (`users`, `roles`, `user_roles`) | **3NF M:N** | Supports dual-role users (e.g., `AMBULANCE_MEDICAL_STAFF` + `AMBULANCE_DRIVER`) and extensible admin-visible role catalog. |
| `ambulance_current_locations` vs `ambulance_location_history` | **Controlled separation (1:1 hot table + 1:N append-only)** | Fast live map queries (`SELECT` on compact hot table with GIST index) without scanning millions of historical breadcrumbs. |
| `incident_clinical_requirements` + `incident_required_capabilities` | **Immutable versioned parent + child** | Editing clinical requirements preserves prior versions (`version_number`, `supersedes_id`) so recommendations & referrals always link to the exact requirement version used at the time. |
| `hospital_readiness_verifications` | **Append-only snapshot** | Records `contact_person_name` and `contact_phone_used` at call time alongside optional `contact_id` FK so later directory edits never falsify historical phone logs. |
| `recommendation_runs` + `recommendation_items` | **Immutable decision evidence snapshot** | Preserves exact `straight_line_distance_m`, `route_estimate_id`, `latest_verification_id`, `verification_freshness`, `missing_capability_ids`, and `evidence_summary` so coordinators can audit why options were presented. |
| `referrals.eta_minutes_at_creation` | **Intentional point-in-time snapshot** | Captures ETA displayed when the referral was initiated, independent of later route recalculations. |
| `audit_logs.actor_roles` | **Intentional point-in-time snapshot** | Preserves the exact roles held by the actor at the moment of the action even if roles change later. |

---

## 3. Complete Table Specifications (32 Tables)

### 3.1 System & Migration Metadata

#### `schema_migrations`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `version` | `TEXT` | `PRIMARY KEY` | e.g., `001_extensions_and_identity` |
| `checksum` | `TEXT` | `NOT NULL` | SHA-256 of SQL file |
| `applied_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

---

### 3.2 Domain 1: Identity, RBAC, Config & Audit

#### `roles`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `code` | `TEXT` | `NOT NULL UNIQUE` | `ADMIN`, `CONTROL_ROOM_OPERATOR`, `EMERGENCY_COORDINATOR`, `MEDICAL_STAFF`, `AMBULANCE_DRIVER`, `HOSPITAL_REPRESENTATIVE` |
| `name` | `TEXT` | `NOT NULL` | Human-readable label |
| `description` | `TEXT` | `NOT NULL DEFAULT ''` | |
| `is_system_role` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Prevents deletion of core roles |
| `can_author_clinical_requirements` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | True **only** for authorised medical roles |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

#### `users`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `email` | `TEXT` | `NOT NULL UNIQUE` | Stored lowercase; check `email = LOWER(email)` |
| `password_hash` | `TEXT` | `NOT NULL` | Argon2id (never logged/returned) |
| `full_name` | `TEXT` | `NOT NULL` | |
| `phone` | `TEXT` | `NULL` | Operational contact number |
| `hospital_id` | `UUID` | `NULL FK -> hospitals(id) ON DELETE RESTRICT` | Required for `HOSPITAL_STAFF` (enforced by app + migration check) |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Soft deactivation |
| `must_change_password` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | First-login flag for seeded/admin-created accounts |
| `last_login_at` | `TIMESTAMPTZ` | `NULL` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Indexes:** B-tree `(hospital_id)` WHERE `hospital_id IS NOT NULL`; B-tree `(is_active)`.

#### `user_roles`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `user_id` | `UUID` | `NOT NULL FK -> users(id) ON DELETE CASCADE` | |
| `role_id` | `UUID` | `NOT NULL FK -> roles(id) ON DELETE RESTRICT` | |
| `assigned_by` | `UUID` | `NULL FK -> users(id) ON DELETE SET NULL` | |
| `assigned_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **PK:** `(user_id, role_id)`.
- **Indexes:** B-tree `(role_id)`.

#### `refresh_tokens`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `user_id` | `UUID` | `NOT NULL FK -> users(id) ON DELETE CASCADE` | |
| `token_hash` | `TEXT` | `NOT NULL UNIQUE` | SHA-256 hex digest of random refresh token |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | |
| `revoked_at` | `TIMESTAMPTZ` | `NULL` | |
| `replaced_by_id` | `UUID` | `NULL FK -> refresh_tokens(id) ON DELETE SET NULL` | Rotation lineage |
| `user_agent` | `TEXT` | `NULL` | |
| `ip_address` | `INET` | `NULL` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Indexes:** B-tree `(user_id, expires_at)` WHERE `revoked_at IS NULL`.

#### `system_configurations`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `key` | `TEXT` | `PRIMARY KEY` | e.g., `default_search_radius_km`, `readiness_ttl_minutes`, `osrm_timeout_ms`, `route_cache_ttl_seconds`, `allow_simulated_responses` |
| `value_json` | `JSONB` | `NOT NULL` | Typed JSON value |
| `value_type` | `TEXT` | `NOT NULL CHECK (value_type IN ('STRING','NUMBER','BOOLEAN','JSON'))` | |
| `description` | `TEXT` | `NOT NULL DEFAULT ''` | |
| `is_sensitive` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Masked in API reads |
| `updated_by` | `UUID` | `NULL FK -> users(id) ON DELETE SET NULL` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

#### `audit_logs` *(Append-only)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `request_id` | `UUID` | `NULL` | Correlates with `X-Request-Id` |
| `actor_user_id` | `UUID` | `NULL FK -> users(id) ON DELETE SET NULL` | NULL for unauthenticated login failures |
| `actor_roles` | `TEXT[]` | `NOT NULL DEFAULT '{}'` | Snapshot of roles at event time |
| `action` | `TEXT` | `NOT NULL` | e.g., `INCIDENT_CREATED`, `DESTINATION_SELECTED`, `AUTH_LOGIN_FAILED` |
| `entity_type` | `TEXT` | `NOT NULL` | e.g., `incident`, `referral`, `hospital`, `user` |
| `entity_id` | `UUID` | `NULL` | Target entity ID |
| `outcome` | `TEXT` | `NOT NULL CHECK (outcome IN ('SUCCESS','DENIED','FAILURE'))` | |
| `metadata` | `JSONB` | `NOT NULL DEFAULT '{}'::jsonb` | Redacted details (no secrets/passwords/PII) |
| `ip_address` | `INET` | `NULL` | |
| `user_agent` | `TEXT` | `NULL` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Indexes:** B-tree `(created_at DESC)`, B-tree `(entity_type, entity_id, created_at DESC)`, B-tree `(actor_user_id, created_at DESC)`, B-tree `(action, created_at DESC)`.

---

### 3.3 Domain 2: Hospital Directory & Persistent Capabilities

> **Warning:** None of the tables in this domain represent live incident readiness.

#### `hospitals`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `code` | `TEXT` | `NOT NULL UNIQUE` | Short stable directory code |
| `name` | `TEXT` | `NOT NULL` | |
| `facility_type` | `TEXT` | `NOT NULL CHECK (facility_type IN ('TERTIARY','SECONDARY','PRIMARY','SPECIALTY','TRAUMA_CENTER','CLINIC'))` | |
| `address_line` | `TEXT` | `NOT NULL` | |
| `city` | `TEXT` | `NOT NULL` | |
| `state` | `TEXT` | `NOT NULL` | |
| `postal_code` | `TEXT` | `NULL` | |
| `location` | `GEOGRAPHY(POINT, 4326)` | `NOT NULL` | WGS-84 point `(lng, lat)` |
| `emergency_phone` | `TEXT` | `NOT NULL` | Primary emergency desk number |
| `switchboard_phone` | `TEXT` | `NULL` | |
| `trauma_level` | `TEXT` | `NOT NULL DEFAULT 'NONE' CHECK (trauma_level IN ('LEVEL_1','LEVEL_2','LEVEL_3','BASIC','NONE'))` | |
| `is_24x7` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Directory visibility |
| `is_simulated` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | True for synthetic prototype hospitals |
| `directory_verified_at` | `TIMESTAMPTZ` | `NULL` | Last static profile audit (NOT live readiness) |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Indexes:** **`GIST (location)`**; B-tree `(is_active, city)`; B-tree `(trauma_level)`.

#### `hospital_contacts`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `hospital_id` | `UUID` | `NOT NULL FK -> hospitals(id) ON DELETE CASCADE` | |
| `contact_type` | `TEXT` | `NOT NULL CHECK (contact_type IN ('EMERGENCY_DESK','REFERRAL_DESK','ICU_DESK','CARDIOLOGY_ONCALL','NEURO_ONCALL','TRAUMA_DESK','BLOOD_BANK','ADMIN','OTHER'))` | |
| `name` | `TEXT` | `NOT NULL` | Role/desk or person label |
| `phone` | `TEXT` | `NOT NULL` | |
| `extension` | `TEXT` | `NULL` | |
| `available_hours` | `TEXT` | `NOT NULL DEFAULT '24x7'` | |
| `is_primary` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Indexes:** B-tree `(hospital_id, contact_type)` WHERE `is_active = TRUE`.

#### `clinical_categories` *(Domain 9 — Normalised Reference Table)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `code` | `TEXT` | `NOT NULL UNIQUE` | e.g., `TRAUMA`, `CARDIAC`, `NEURO`, `ICU`, `DIAGNOSTIC`, `SURGICAL`, `BLOOD_BANK`, `BURN`, `PEDIATRIC`, `OBSTETRIC`, `RESPIRATORY`, `TOXICOLOGY`, `OTHER` |
| `name` | `TEXT` | `NOT NULL` | Display name |
| `description` | `TEXT` | `NOT NULL DEFAULT ''` | |
| `sort_order` | `INTEGER` | `NOT NULL DEFAULT 0` | UI ordering |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Indexes:** B-tree `(is_active, sort_order)`.

#### `clinical_capabilities` *(Master Catalog)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `category_id` | `UUID` | `NOT NULL FK -> clinical_categories(id) ON DELETE RESTRICT` | Normalised FK to Domain 9 |
| `code` | `TEXT` | `NOT NULL UNIQUE` | e.g., `CT_SCAN`, `CATH_LAB`, `ICU_VENTILATOR`, `NEUROSURGERY`, `TRAUMA_OT`, `BLOOD_BANK`, `DIALYSIS`, `BURN_UNIT`, `NICU`, `STROKE_THROMBOLYSIS` |
| `name` | `TEXT` | `NOT NULL` | |
| `description` | `TEXT` | `NOT NULL DEFAULT ''` | |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Indexes:** B-tree `(category_id, is_active)`.

#### `hospital_capabilities` *(Persistent Listed Capabilities — NOT Live Readiness)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `hospital_id` | `UUID` | `NOT NULL FK -> hospitals(id) ON DELETE CASCADE` | |
| `capability_id` | `UUID` | `NOT NULL FK -> clinical_capabilities(id) ON DELETE RESTRICT` | |
| `capability_level` | `TEXT` | `NOT NULL DEFAULT 'PRIMARY' CHECK (capability_level IN ('PRIMARY','SECONDARY','LIMITED'))` | |
| `service_schedule` | `TEXT` | `NOT NULL DEFAULT '24X7' CHECK (service_schedule IN ('24X7','ON_CALL','SCHEDULED'))` | |
| `notes` | `TEXT` | `NULL` | |
| `is_listed_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Profile-level flag only |
| `last_profile_updated_by` | `UUID` | `NULL FK -> users(id) ON DELETE SET NULL` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Constraints:** `UNIQUE (hospital_id, capability_id)`.
- **Indexes:** B-tree `(capability_id, hospital_id)` WHERE `is_listed_active = TRUE` (speeds mandatory capability filtering).

#### `hospital_equipment` *(Declared Directory Inventory — NOT Live Readiness)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `hospital_id` | `UUID` | `NOT NULL FK -> hospitals(id) ON DELETE CASCADE` | |
| `equipment_code` | `TEXT` | `NOT NULL` | e.g., `VENTILATOR`, `CT_64_SLICE`, `MRI_1_5T`, `DEFIBRILLATOR` |
| `equipment_name` | `TEXT` | `NOT NULL` | |
| `category` | `TEXT` | `NOT NULL` | |
| `declared_count` | `INTEGER` | `NOT NULL CHECK (declared_count >= 0)` | Declared total, NOT live free count |
| `notes` | `TEXT` | `NULL` | |
| `is_listed_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | |
| `last_profile_updated_by` | `UUID` | `NULL FK -> users(id) ON DELETE SET NULL` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Constraints:** `UNIQUE (hospital_id, equipment_code)`.
- **Indexes:** B-tree `(hospital_id)` WHERE `is_listed_active = TRUE`.

#### `hospital_specialists` *(Declared Roster Metadata — NOT Live On-Duty Guarantee)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `hospital_id` | `UUID` | `NOT NULL FK -> hospitals(id) ON DELETE CASCADE` | |
| `specialty_code` | `TEXT` | `NOT NULL` | e.g., `NEUROSURGEON`, `INTERVENTIONAL_CARDIOLOGIST`, `INTENSIVIST` |
| `specialty_name` | `TEXT` | `NOT NULL` | |
| `declared_count` | `INTEGER` | `NOT NULL CHECK (declared_count >= 0)` | |
| `on_call_policy` | `TEXT` | `NOT NULL CHECK (on_call_policy IN ('IN_HOUSE_24X7','ON_CALL','SCHEDULED','CONSULTANT'))` | |
| `notes` | `TEXT` | `NULL` | |
| `is_listed_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | |
| `last_profile_updated_by` | `UUID` | `NULL FK -> users(id) ON DELETE SET NULL` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Constraints:** `UNIQUE (hospital_id, specialty_code)`.
- **Indexes:** B-tree `(hospital_id)` WHERE `is_listed_active = TRUE`.

---

### 3.4 Domain 3: Ambulances & GPS Tracking

#### `ambulances`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `vehicle_number` | `TEXT` | `NOT NULL UNIQUE` | Registration plate |
| `call_sign` | `TEXT` | `NOT NULL UNIQUE` | e.g., `AMB-101` |
| `ambulance_type` | `TEXT` | `NOT NULL CHECK (ambulance_type IN ('BLS','ALS','MICU','NEONATAL','PATIENT_TRANSPORT'))` | |
| `home_station_name` | `TEXT` | `NOT NULL` | |
| `home_location` | `GEOGRAPHY(POINT, 4326)` | `NULL` | Optional base station |
| `status` | `TEXT` | `NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE','ASSIGNED','EN_ROUTE_TO_SCENE','ON_SCENE','EN_ROUTE_TO_HOSPITAL','AT_HOSPITAL','OUT_OF_SERVICE'))` | |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | |
| `is_simulated` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Indexes:** B-tree `(status)` WHERE `is_active = TRUE`; `GIST (home_location)` WHERE `home_location IS NOT NULL`.

#### `ambulance_crew_assignments`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `ambulance_id` | `UUID` | `NOT NULL FK -> ambulances(id) ON DELETE RESTRICT` | |
| `user_id` | `UUID` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | |
| `crew_role` | `TEXT` | `NOT NULL CHECK (crew_role IN ('MEDICAL_STAFF','DRIVER'))` | |
| `shift_start` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `shift_end` | `TIMESTAMPTZ` | `NULL` | `CHECK (shift_end IS NULL OR shift_end >= shift_start)` |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | |
| `assigned_by` | `UUID` | `NULL FK -> users(id) ON DELETE SET NULL` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Partial Unique Index:** `(user_id) WHERE is_active = TRUE` (a crew member is actively rostered to at most one ambulance at a time).
- **Indexes:** B-tree `(ambulance_id)` WHERE `is_active = TRUE`.

#### `ambulance_current_locations` *(Hot 1:1 snapshot)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `ambulance_id` | `UUID` | `PRIMARY KEY FK -> ambulances(id) ON DELETE CASCADE` | |
| `location` | `GEOGRAPHY(POINT, 4326)` | `NOT NULL` | Latest accepted coordinate |
| `accuracy_meters` | `NUMERIC(8,2)` | `NULL CHECK (accuracy_meters >= 0)` | |
| `speed_kmh` | `NUMERIC(6,2)` | `NULL CHECK (speed_kmh >= 0)` | |
| `heading_degrees` | `NUMERIC(5,2)` | `NULL CHECK (heading_degrees >= 0 AND heading_degrees < 360)` | |
| `source` | `TEXT` | `NOT NULL CHECK (source IN ('BROWSER_GPS','DEVICE_GPS','SIMULATED_GPS'))` | |
| `is_simulated` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `CHECK (source <> 'SIMULATED_GPS' OR is_simulated = TRUE)` |
| `recorded_at` | `TIMESTAMPTZ` | `NOT NULL` | Client GPS capture time |
| `received_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Server ingest time |
| `updated_by_user_id` | `UUID` | `NULL FK -> users(id) ON DELETE SET NULL` | |
- **Indexes:** **`GIST (location)`**; B-tree `(recorded_at DESC)`.

#### `ambulance_location_history` *(Append-only time-series)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `ambulance_id` | `UUID` | `NOT NULL FK -> ambulances(id) ON DELETE RESTRICT` | |
| `incident_id` | `UUID` | `NULL FK -> incidents(id) ON DELETE RESTRICT` | Populated if actively assigned |
| `location` | `GEOGRAPHY(POINT, 4326)` | `NOT NULL` | |
| `accuracy_meters` | `NUMERIC(8,2)` | `NULL CHECK (accuracy_meters >= 0)` | |
| `speed_kmh` | `NUMERIC(6,2)` | `NULL CHECK (speed_kmh >= 0)` | |
| `heading_degrees` | `NUMERIC(5,2)` | `NULL CHECK (heading_degrees >= 0 AND heading_degrees < 360)` | |
| `source` | `TEXT` | `NOT NULL CHECK (source IN ('BROWSER_GPS','DEVICE_GPS','SIMULATED_GPS'))` | |
| `is_simulated` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `CHECK (source <> 'SIMULATED_GPS' OR is_simulated = TRUE)` |
| `recorded_at` | `TIMESTAMPTZ` | `NOT NULL` | |
| `received_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `recorded_by_user_id` | `UUID` | `NULL FK -> users(id) ON DELETE SET NULL` | |
- **Indexes:** B-tree `(ambulance_id, recorded_at DESC)`; B-tree `(incident_id, recorded_at DESC)` WHERE `incident_id IS NOT NULL`; **`GIST (location)`**.

---

### 3.5 Domain 4: Incidents & Ambulance Assignments

#### `incidents`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `incident_code` | `TEXT` | `NOT NULL UNIQUE` | e.g., `INC-2026-000142` |
| `incident_type` | `TEXT` | `NOT NULL` | e.g., `ROAD_TRAFFIC_ACCIDENT`, `CARDIAC_EMERGENCY`, `STROKE_SUSPECTED`, `TRAUMA`, `OTHER` |
| `severity_level` | `TEXT` | `NOT NULL CHECK (severity_level IN ('CRITICAL','HIGH','MODERATE','LOW'))` | |
| `status` | `TEXT` | `NOT NULL DEFAULT 'REPORTED' CHECK (status IN ('REPORTED','AMBULANCE_ASSIGNED','EN_ROUTE_TO_SCENE','ON_SCENE','COORDINATING_DESTINATION','DESTINATION_SELECTED','EN_ROUTE_TO_HOSPITAL','ARRIVED_AT_HOSPITAL','HANDOVER_COMPLETE','CLOSED','CANCELLED'))` | |
| `location` | `GEOGRAPHY(POINT, 4326)` | `NOT NULL` | Scene point |
| `address_summary` | `TEXT` | `NOT NULL` | Human-readable scene location |
| `landmark` | `TEXT` | `NULL` | |
| `caller_summary` | `TEXT` | `NULL` | Brief operational report (no sensitive PII) |
| `patient_count` | `INTEGER` | `NOT NULL DEFAULT 1 CHECK (patient_count >= 1)` | |
| `patient_age_group` | `TEXT` | `NULL CHECK (patient_age_group IN ('NEONATE','INFANT','PEDIATRIC','ADULT','ELDERLY','UNKNOWN'))` | Minimum necessary |
| `patient_sex_code` | `TEXT` | `NULL CHECK (patient_sex_code IN ('F','M','O','UNKNOWN'))` | Minimum necessary |
| `selected_hospital_id` | `UUID` | `NULL FK -> hospitals(id) ON DELETE RESTRICT` | Set ONLY by explicit human selection |
| `selected_referral_id` | `UUID` | `NULL` *(FK -> referrals(id) added after `referrals` table)* | Linked accepted referral, if any |
| `destination_selected_by` | `UUID` | `NULL FK -> users(id) ON DELETE RESTRICT` | Authorised human actor |
| `destination_selected_at` | `TIMESTAMPTZ` | `NULL` | |
| `destination_selection_rationale` | `TEXT` | `NULL` | Mandatory when selecting destination |
| `created_by` | `UUID` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | |
| `is_simulated` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | |
| `closed_at` | `TIMESTAMPTZ` | `NULL` | |
| `cancelled_reason` | `TEXT` | `NULL` | Required when `status = 'CANCELLED'` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **CHECK constraints:**
  - `status <> 'CANCELLED' OR (cancelled_reason IS NOT NULL AND LENGTH(TRIM(cancelled_reason)) > 0)`
  - `selected_hospital_id IS NULL OR (destination_selected_by IS NOT NULL AND destination_selected_at IS NOT NULL)`
- **Indexes:** **`GIST (location)`**; B-tree `(status, severity_level, created_at DESC)`; B-tree `(selected_hospital_id)` WHERE `selected_hospital_id IS NOT NULL`; B-tree `(created_at DESC)`.

#### `incident_status_history` *(Append-only)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `incident_id` | `UUID` | `NOT NULL FK -> incidents(id) ON DELETE RESTRICT` | |
| `from_status` | `TEXT` | `NULL` | NULL on initial creation |
| `to_status` | `TEXT` | `NOT NULL` | |
| `changed_by` | `UUID` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | |
| `reason` | `TEXT` | `NULL` | |
| `metadata` | `JSONB` | `NOT NULL DEFAULT '{}'::jsonb` | |
| `changed_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Indexes:** B-tree `(incident_id, changed_at DESC)`.

#### `ambulance_assignments`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `incident_id` | `UUID` | `NOT NULL FK -> incidents(id) ON DELETE RESTRICT` | |
| `ambulance_id` | `UUID` | `NOT NULL FK -> ambulances(id) ON DELETE RESTRICT` | |
| `is_primary` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | |
| `status` | `TEXT` | `NOT NULL DEFAULT 'ASSIGNED' CHECK (status IN ('ASSIGNED','ACCEPTED','EN_ROUTE_TO_SCENE','ON_SCENE','TRANSPORTING','ARRIVED_AT_HOSPITAL','HANDOVER_COMPLETE','COMPLETED','REASSIGNED','CANCELLED'))` | |
| `assigned_by` | `UUID` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | |
| `assigned_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `accepted_at` | `TIMESTAMPTZ` | `NULL` | |
| `en_route_to_scene_at` | `TIMESTAMPTZ` | `NULL` | |
| `on_scene_at` | `TIMESTAMPTZ` | `NULL` | |
| `transporting_at` | `TIMESTAMPTZ` | `NULL` | |
| `arrived_at_hospital_at` | `TIMESTAMPTZ` | `NULL` | |
| `handover_completed_at` | `TIMESTAMPTZ` | `NULL` | |
| `completed_at` | `TIMESTAMPTZ` | `NULL` | |
| `cancelled_reason` | `TEXT` | `NULL` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Partial Unique Indexes:**
  - `UNIQUE (ambulance_id) WHERE status NOT IN ('COMPLETED','REASSIGNED','CANCELLED')` — prevents double-dispatching an ambulance.
  - `UNIQUE (incident_id) WHERE is_primary = TRUE AND status NOT IN ('COMPLETED','REASSIGNED','CANCELLED')` — at most one active primary ambulance per incident.
- **Indexes:** B-tree `(incident_id, assigned_at DESC)`; B-tree `(ambulance_id, status)`.

---

### 3.6 Domain 5: Clinical Requirements *(Append-only versioned)*

#### `incident_clinical_requirements`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `incident_id` | `UUID` | `NOT NULL FK -> incidents(id) ON DELETE RESTRICT` | |
| `version_number` | `INTEGER` | `NOT NULL CHECK (version_number >= 1)` | |
| `is_current` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Exactly one current per incident |
| `authored_by` | `UUID` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | Must be authorised medical staff |
| `author_role_code` | `TEXT` | `NOT NULL` | Snapshot (e.g., `AMBULANCE_MEDICAL_STAFF`) |
| `consciousness_level` | `TEXT` | `NOT NULL DEFAULT 'UNKNOWN' CHECK (consciousness_level IN ('ALERT','VERBAL','PAIN','UNRESPONSIVE','UNKNOWN'))` | AVPU scale input (NOT a diagnosis) |
| `airway_concern` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | |
| `oxygen_required` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | |
| `ventilator_likely_needed` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | |
| `stabilization_notes` | `TEXT` | `NULL` | Brief handover info only |
| `clinical_summary` | `TEXT` | `NULL` | Redacted from logs! |
| `supersedes_id` | `UUID` | `NULL FK -> incident_clinical_requirements(id) ON DELETE RESTRICT` | Version lineage |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Constraints:** `UNIQUE (incident_id, version_number)`.
- **Partial Unique Index:** `UNIQUE (incident_id) WHERE is_current = TRUE`.
- **Indexes:** B-tree `(incident_id, created_at DESC)`.

#### `incident_required_capabilities`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `clinical_requirement_id` | `UUID` | `NOT NULL FK -> incident_clinical_requirements(id) ON DELETE CASCADE` | |
| `capability_id` | `UUID` | `NOT NULL FK -> clinical_capabilities(id) ON DELETE RESTRICT` | |
| `priority` | `TEXT` | `NOT NULL CHECK (priority IN ('MANDATORY','PREFERRED'))` | |
| `notes` | `TEXT` | `NULL` | |
- **Constraints:** `UNIQUE (clinical_requirement_id, capability_id)`.
- **Indexes:** B-tree `(capability_id)`.

---

### 3.7 Domain 6: Routing, Readiness Verification & Recommendations

#### `hospital_route_estimates` *(Snapshot of OSRM / fallback calculations)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `incident_id` | `UUID` | `NOT NULL FK -> incidents(id) ON DELETE RESTRICT` | |
| `hospital_id` | `UUID` | `NOT NULL FK -> hospitals(id) ON DELETE RESTRICT` | |
| `origin_type` | `TEXT` | `NOT NULL CHECK (origin_type IN ('INCIDENT_SCENE','AMBULANCE_CURRENT'))` | |
| `origin_location` | `GEOGRAPHY(POINT, 4326)` | `NOT NULL` | |
| `origin_ambulance_id` | `UUID` | `NULL FK -> ambulances(id) ON DELETE SET NULL` | |
| `straight_line_distance_m` | `NUMERIC(10,2)` | `NOT NULL CHECK (straight_line_distance_m >= 0)` | PostGIS `ST_Distance` |
| `road_distance_m` | `NUMERIC(10,2)` | `NULL CHECK (road_distance_m >= 0)` | NULL if OSRM unavailable |
| `road_duration_seconds` | `INTEGER` | `NULL CHECK (road_duration_seconds >= 0)` | NULL if OSRM unavailable |
| `route_provider` | `TEXT` | `NOT NULL CHECK (route_provider IN ('OSRM','HAVERSINE_FALLBACK_ESTIMATE'))` | |
| `is_fallback_estimate` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `CHECK (route_provider <> 'HAVERSINE_FALLBACK_ESTIMATE' OR is_fallback_estimate = TRUE)` |
| `route_geometry_geojson` | `JSONB` | `NULL` | Optional GeoJSON LineString for map |
| `calculated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `expires_at` | `TIMESTAMPTZ` | `NULL` | Cache freshness hint |
- **Indexes:** B-tree `(incident_id, hospital_id, calculated_at DESC)`; `GIST (origin_location)`.

#### `hospital_readiness_verifications` *(Append-only — incident-specific readiness)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `incident_id` | `UUID` | `NOT NULL FK -> incidents(id) ON DELETE RESTRICT` | |
| `hospital_id` | `UUID` | `NOT NULL FK -> hospitals(id) ON DELETE RESTRICT` | |
| `verified_by` | `UUID` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | Coordinator |
| `contact_id` | `UUID` | `NULL FK -> hospital_contacts(id) ON DELETE SET NULL` | Optional link to directory contact |
| `contact_person_name` | `TEXT` | `NULL` | Snapshot at call time |
| `contact_phone_used` | `TEXT` | `NULL` | Snapshot at call time |
| `source_type` | `TEXT` | `NOT NULL CHECK (source_type IN ('PHONE_VERIFICATION','HOSPITAL_PORTAL','SIMULATED_RESPONSE'))` | |
| `is_simulated` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `CHECK (source_type <> 'SIMULATED_RESPONSE' OR is_simulated = TRUE)` |
| `response_status` | `TEXT` | `NOT NULL CHECK (response_status IN ('CONFIRMED_READY','CONDITIONALLY_READY','NOT_READY','UNREACHABLE','PENDING_CALLBACK'))` | |
| `estimated_acceptance_window_min` | `INTEGER` | `NULL CHECK (estimated_acceptance_window_min >= 0)` | Optional callback/prep window |
| `contact_notes` | `TEXT` | `NOT NULL DEFAULT ''` | Call outcome & caveats |
| `verified_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | When verification took place |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Server record creation time |
- **Indexes:** B-tree `(incident_id, hospital_id, verified_at DESC)`; B-tree `(hospital_id, verified_at DESC)`.

#### `hospital_verification_checklist_items`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `verification_id` | `UUID` | `NOT NULL FK -> hospital_readiness_verifications(id) ON DELETE CASCADE` | |
| `item_code` | `TEXT` | `NOT NULL CHECK (item_code IN ('BED_AVAILABLE','REQUIRED_CAPABILITY_ACTIVE','SPECIALIST_AVAILABLE','EQUIPMENT_OPERATIONAL','ACCEPTING_AMBULANCE','BLOOD_AVAILABLE','OTHER'))` | |
| `capability_id` | `UUID` | `NULL FK -> clinical_capabilities(id) ON DELETE RESTRICT` | Specific capability checked |
| `result` | `TEXT` | `NOT NULL CHECK (result IN ('YES','NO','UNCERTAIN','NOT_APPLICABLE'))` | |
| `detail_notes` | `TEXT` | `NULL` | |
- **Indexes:** B-tree `(verification_id)`.

#### `recommendation_runs` *(Append-only)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `incident_id` | `UUID` | `NOT NULL FK -> incidents(id) ON DELETE RESTRICT` | |
| `clinical_requirement_id` | `UUID` | `NULL FK -> incident_clinical_requirements(id) ON DELETE RESTRICT` | Requirement version used |
| `search_radius_meters` | `INTEGER` | `NOT NULL CHECK (search_radius_meters > 0 AND search_radius_meters <= 200000)` | |
| `origin_type` | `TEXT` | `NOT NULL CHECK (origin_type IN ('INCIDENT_SCENE','AMBULANCE_CURRENT'))` | |
| `triggered_by` | `UUID` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | |
| `algorithm_version` | `TEXT` | `NOT NULL DEFAULT 'filter-first-rank-second-v1'` | |
| `readiness_ttl_minutes` | `INTEGER` | `NOT NULL CHECK (readiness_ttl_minutes > 0)` | TTL snapshot used |
| `osrm_available` | `BOOLEAN` | `NOT NULL` | |
| `candidate_count` | `INTEGER` | `NOT NULL CHECK (candidate_count >= 0)` | |
| `eligible_count` | `INTEGER` | `NOT NULL CHECK (eligible_count >= 0)` | |
| `verified_ready_count` | `INTEGER` | `NOT NULL CHECK (verified_ready_count >= 0)` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Indexes:** B-tree `(incident_id, created_at DESC)`.

#### `recommendation_items` *(Append-only)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `recommendation_run_id` | `UUID` | `NOT NULL FK -> recommendation_runs(id) ON DELETE CASCADE` | |
| `hospital_id` | `UUID` | `NOT NULL FK -> hospitals(id) ON DELETE RESTRICT` | |
| `eligibility_status` | `TEXT` | `NOT NULL CHECK (eligibility_status IN ('ELIGIBLE','EXCLUDED_MISSING_CAPABILITY','EXCLUDED_OUT_OF_RADIUS','EXCLUDED_INACTIVE'))` | |
| `evidence_tier` | `INTEGER` | `NULL CHECK (evidence_tier BETWEEN 1 AND 4)` | NULL if excluded |
| `rank_position` | `INTEGER` | `NULL CHECK (rank_position >= 1)` | NULL if excluded |
| `mandatory_matched_count` | `INTEGER` | `NOT NULL DEFAULT 0` | |
| `mandatory_total_count` | `INTEGER` | `NOT NULL DEFAULT 0` | |
| `preferred_matched_count` | `INTEGER` | `NOT NULL DEFAULT 0` | |
| `missing_capability_ids` | `UUID[]` | `NOT NULL DEFAULT '{}'` | Exact missing mandatory capabilities |
| `straight_line_distance_m` | `NUMERIC(10,2)` | `NOT NULL CHECK (straight_line_distance_m >= 0)` | |
| `route_estimate_id` | `UUID` | `NULL FK -> hospital_route_estimates(id) ON DELETE RESTRICT` | |
| `latest_verification_id` | `UUID` | `NULL FK -> hospital_readiness_verifications(id) ON DELETE RESTRICT` | |
| `verification_freshness` | `TEXT` | `NOT NULL CHECK (verification_freshness IN ('FRESH','STALE','NONE'))` | |
| `verification_response_status` | `TEXT` | `NULL` | Snapshot of verification status at run time |
| `exclusion_reason` | `TEXT` | `NULL` | |
| `evidence_summary` | `JSONB` | `NOT NULL DEFAULT '{}'::jsonb` | Human-readable evidence breakdown |
| `disclaimer` | `TEXT` | `NOT NULL` | Advisory-only disclaimer |
- **Constraints:** `UNIQUE (recommendation_run_id, hospital_id)`.
- **Indexes:** B-tree `(recommendation_run_id, rank_position)` WHERE `rank_position IS NOT NULL`.

---

### 3.8 Domain 7: Referrals & Event History

#### `referrals`
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `referral_code` | `TEXT` | `NOT NULL UNIQUE` | e.g., `REF-2026-000311` |
| `incident_id` | `UUID` | `NOT NULL FK -> incidents(id) ON DELETE RESTRICT` | |
| `hospital_id` | `UUID` | `NOT NULL FK -> hospitals(id) ON DELETE RESTRICT` | |
| `clinical_requirement_id` | `UUID` | `NULL FK -> incident_clinical_requirements(id) ON DELETE RESTRICT` | Exact version shared |
| `verification_id` | `UUID` | `NULL FK -> hospital_readiness_verifications(id) ON DELETE RESTRICT` | Supporting readiness check |
| `route_estimate_id` | `UUID` | `NULL FK -> hospital_route_estimates(id) ON DELETE RESTRICT` | Supporting road ETA |
| `status` | `TEXT` | `NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SENT','VIEWED','ACCEPTED','CONDITIONALLY_ACCEPTED','REJECTED','EXPIRED','SELECTED_AS_DESTINATION','PATIENT_EN_ROUTE','ARRIVED','HANDOVER_COMPLETED','CANCELLED','WITHDRAWN'))` | |
| `is_simulated_hospital_response` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | True when response is simulated |
| `initiated_by` | `UUID` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | |
| `destination_selected_by` | `UUID` | `NULL FK -> users(id) ON DELETE RESTRICT` | Set only on `SELECTED_AS_DESTINATION` |
| `destination_selected_at` | `TIMESTAMPTZ` | `NULL` | |
| `eta_minutes_at_creation` | `INTEGER` | `NULL CHECK (eta_minutes_at_creation >= 0)` | Point-in-time display snapshot |
| `hospital_response_notes` | `TEXT` | `NULL` | |
| `rejection_reason` | `TEXT` | `NULL` | |
| `cancellation_reason` | `TEXT` | `NULL` | |
| `expires_at` | `TIMESTAMPTZ` | `NULL` | |
| `sent_at` | `TIMESTAMPTZ` | `NULL` | |
| `responded_at` | `TIMESTAMPTZ` | `NULL` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Partial Unique Index:** `UNIQUE (incident_id, hospital_id) WHERE status NOT IN ('REJECTED','EXPIRED','CANCELLED','WITHDRAWN')` (prevents duplicate active referrals to the same hospital for the same incident).
- **Partial Unique Index:** `UNIQUE (incident_id) WHERE status IN ('SELECTED_AS_DESTINATION','PATIENT_EN_ROUTE','ARRIVED','HANDOVER_COMPLETED')` (at most one active selected destination referral per incident).
- **Indexes:** B-tree `(hospital_id, status, created_at DESC)` (incoming hospital referrals queue); B-tree `(incident_id, status)`.

#### `referral_events` *(Append-only history)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `referral_id` | `UUID` | `NOT NULL FK -> referrals(id) ON DELETE RESTRICT` | |
| `from_status` | `TEXT` | `NULL` | NULL on creation |
| `to_status` | `TEXT` | `NOT NULL` | |
| `actor_user_id` | `UUID` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | |
| `actor_type` | `TEXT` | `NOT NULL CHECK (actor_type IN ('COORDINATOR','CONTROL_ROOM','HOSPITAL_STAFF','SYSTEM','SIMULATED_HOSPITAL'))` | |
| `notes` | `TEXT` | `NULL` | |
| `metadata` | `JSONB` | `NOT NULL DEFAULT '{}'::jsonb` | |
| `is_simulated` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `CHECK (actor_type <> 'SIMULATED_HOSPITAL' OR is_simulated = TRUE)` |
| `occurred_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Indexes:** B-tree `(referral_id, occurred_at ASC)`.

---

### 3.9 Domain 8: Transfer Records & Road Hazards *(v1.1 Additions)*

#### `transfer_records` *(Domain 18 — Physical Transport & Handover)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `transfer_code` | `TEXT` | `NOT NULL UNIQUE` | e.g., `TRF-2026-000101` |
| `incident_id` | `UUID` | `NOT NULL FK -> incidents(id) ON DELETE RESTRICT` | |
| `referral_id` | `UUID` | `NOT NULL FK -> referrals(id) ON DELETE RESTRICT` | Linked coordination referral |
| `ambulance_id` | `UUID` | `NULL FK -> ambulances(id) ON DELETE RESTRICT` | Transporting unit |
| `from_hospital_id` | `UUID` | `NULL FK -> hospitals(id) ON DELETE RESTRICT` | NULL for scene-to-hospital transport |
| `to_hospital_id` | `UUID` | `NOT NULL FK -> hospitals(id) ON DELETE RESTRICT` | Receiving hospital |
| `transfer_type` | `TEXT` | `NOT NULL CHECK (transfer_type IN ('PRIMARY_TRANSPORT','INTER_HOSPITAL'))` | |
| `status` | `TEXT` | `NOT NULL DEFAULT 'PLANNED' CHECK (status IN ('PLANNED','IN_TRANSIT','ARRIVED','HANDOVER_IN_PROGRESS','COMPLETED','ABORTED','DIVERTED'))` | |
| `initiated_by` | `UUID` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | |
| `handover_acknowledged_by` | `UUID` | `NULL FK -> users(id) ON DELETE RESTRICT` | Receiving clinician/desk user |
| `departed_at` | `TIMESTAMPTZ` | `NULL` | |
| `arrived_at` | `TIMESTAMPTZ` | `NULL` | `CHECK (arrived_at IS NULL OR departed_at IS NULL OR arrived_at >= departed_at)` |
| `handover_completed_at` | `TIMESTAMPTZ` | `NULL` | |
| `aborted_reason` | `TEXT` | `NULL` | Required when `ABORTED`/`DIVERTED` |
| `handover_notes` | `TEXT` | `NULL` | Minimum necessary handover note |
| `is_simulated` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **CHECK constraints:**
  - `transfer_type <> 'INTER_HOSPITAL' OR from_hospital_id IS NOT NULL`
  - `from_hospital_id IS NULL OR from_hospital_id <> to_hospital_id`
  - `status NOT IN ('ABORTED','DIVERTED') OR (aborted_reason IS NOT NULL AND LENGTH(TRIM(aborted_reason)) > 0)`
- **Indexes:** B-tree `(incident_id, created_at DESC)`; B-tree `(referral_id)`; B-tree `(to_hospital_id, status)`.

#### `road_hazards` *(Domain 19 — Spatial Road Disruptions)*
| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `hazard_code` | `TEXT` | `NOT NULL UNIQUE` | e.g., `HZD-2026-000042` |
| `hazard_type` | `TEXT` | `NOT NULL CHECK (hazard_type IN ('FLOODING','ROAD_CLOSURE','ACCIDENT_CONGESTION','CONSTRUCTION','LANDSLIDE','BRIDGE_DAMAGE','DEMONSTRATION','OTHER'))` | |
| `severity` | `TEXT` | `NOT NULL CHECK (severity IN ('CRITICAL','HIGH','MODERATE','LOW'))` | |
| `status` | `TEXT` | `NOT NULL DEFAULT 'REPORTED' CHECK (status IN ('REPORTED','ACTIVE','RESOLVED','EXPIRED','FALSE_REPORT'))` | |
| `title` | `TEXT` | `NOT NULL` | Short label |
| `description` | `TEXT` | `NOT NULL DEFAULT ''` | |
| `location` | `GEOGRAPHY(POINT, 4326)` | `NOT NULL` | WGS-84 `(lng, lat)` |
| `affected_radius_meters` | `INTEGER` | `NOT NULL DEFAULT 100 CHECK (affected_radius_meters >= 0 AND affected_radius_meters <= 50000)` | |
| `road_name` | `TEXT` | `NULL` | |
| `reported_by` | `UUID` | `NOT NULL FK -> users(id) ON DELETE RESTRICT` | |
| `verified_by` | `UUID` | `NULL FK -> users(id) ON DELETE SET NULL` | |
| `verified_at` | `TIMESTAMPTZ` | `NULL` | |
| `expires_at` | `TIMESTAMPTZ` | `NULL` | |
| `resolved_at` | `TIMESTAMPTZ` | `NULL` | |
| `is_simulated` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |
- **Indexes:** **`GIST (location)`**; B-tree `(status, severity)` WHERE `status IN ('REPORTED','ACTIVE')`; B-tree `(expires_at)` WHERE `expires_at IS NOT NULL`.

---

## 4. Planned SQL Migration Order & Dependencies

Migrations reside in `backend/migrations/` as paired `*.up.sql` and `*.down.sql` files (executed inside a transaction per migration by the migration runner).

| Order | Migration File | Creates / Alters | Depends On |
| :---: | :--- | :--- | :--- |
| 001 | `001_extensions_and_helpers` | `postgis`, `pgcrypto`, `set_updated_at()`, `prevent_modification()` immutability trigger | PostgreSQL + PostGIS |
| 002 | `002_hospitals_and_clinical_catalog` | `hospitals`, `clinical_categories`, `clinical_capabilities` | 001 |
| 003 | `003_identity_rbac_config_audit` | `roles`, `users`, `user_roles`, `refresh_tokens`, `system_configurations`, `audit_logs` | 002 (`users.hospital_id`) |
| 004 | `004_hospital_details` | `hospital_contacts`, `hospital_capabilities`, `hospital_equipment`, `hospital_specialists` | 002, 003 |
| 005 | `005_ambulances_and_roster` | `ambulances`, `ambulance_crew_assignments`, `ambulance_current_locations` | 001, 003 |
| 006 | `006_incidents_and_assignments` | `incidents` *(nullable `selected_referral_id`)*, `incident_status_history`, `ambulance_assignments`, `ambulance_location_history` | 002, 003, 005 |
| 007 | `007_clinical_requirements` | `incident_clinical_requirements`, `incident_required_capabilities` | 002, 003, 006 |
| 008 | `008_routing_verifications_recommendations` | `hospital_route_estimates`, `hospital_readiness_verifications`, `hospital_verification_checklist_items`, `recommendation_runs`, `recommendation_items` | 002, 003, 004, 005, 006, 007 |
| 009 | `009_referrals_and_cross_fks` | `referrals`, `referral_events`, `ALTER TABLE incidents` FK `selected_referral_id -> referrals(id)` | 002, 003, 006, 007, 008 |
| 010 | `010_transfers_and_road_hazards` | `transfer_records`, `road_hazards` | 002, 003, 005, 006, 009 |
| 011 | `011_reference_data_and_immutability_triggers` | Canonical 6 roles, initial `clinical_categories` & `clinical_capabilities`, default `system_configurations`, `prevent_modification()` triggers on append-only tables | 001–010 |

### Circular Foreign Key Resolution
`incidents.selected_referral_id` ↔ `referrals.incident_id` is cleanly resolved in Migration `009` by adding `selected_referral_id` as a nullable UUID column in `006` and attaching the FK constraint after `referrals` is created.

### Append-Only Database Hardening (Optional Trigger)
In addition to repository-level enforcement, a reusable `prevent_modification()` PostgreSQL trigger may be attached to `audit_logs`, `referral_events`, `incident_status_history`, `hospital_readiness_verifications`, and `ambulance_location_history` to block accidental `UPDATE`/`DELETE` statements at the database layer.
