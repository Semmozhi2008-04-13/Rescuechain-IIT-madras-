# RescueChain — Entity Relationship Diagram (ERD)

> **Document status:** Draft v1.1 (Updated for `clinical_categories`, `transfer_records`, and `road_hazards` — see [database-design.md](./database-design.md) Change Log)  
> **Companion document:** [database-design.md](./database-design.md)  
> **Legend:** `PK` = Primary Key, `FK` = Foreign Key, `UK` = Unique Key, `GEO` = `GEOGRAPHY(POINT, 4326)` with GIST index.

---

## 1. High-Level Domain Relationships

```mermaid
flowchart LR
    ID["Identity & RBAC<br/>(roles, users, user_roles,<br/>refresh_tokens, audit_logs,<br/>system_configurations)"]
    HOSP["Hospital Directory<br/>(hospitals, contacts,<br/>capabilities, equipment, specialists)"]
    AMB["Ambulances & GPS<br/>(ambulances, crew_assignments,<br/>current_locations, location_history)"]
    INC["Incidents & Assignments<br/>(incidents, status_history,<br/>ambulance_assignments)"]
    CLIN["Clinical Requirements<br/>(incident_clinical_requirements,<br/>incident_required_capabilities)"]
    DEC["Routing, Readiness & Recs<br/>(route_estimates, verifications,<br/>checklist_items, rec_runs, rec_items)"]
    REF["Referrals & History<br/>(referrals, referral_events)"]

    HOSP -->|"staff affiliation"| ID
    ID -->|"crew roster"| AMB
    ID -->|"creates / transitions"| INC
    AMB -->|"assigned to"| INC
    INC -->|"versioned needs"| CLIN
    HOSP -->|"capability catalog"| CLIN
    INC -->|"spatial + ETA + verify"| DEC
    HOSP -->|"evaluated"| DEC
    CLIN -->|"filters"| DEC
    INC -->|"referral target"| REF
    HOSP -->|"receives"| REF
    DEC -->|"evidence linked"| REF
    REF -.->|"selected_referral_id"| INC
```

---

## 2. Detailed Relational ERD

```mermaid
erDiagram
    ROLES ||--o{ USER_ROLES : "granted via"
    USERS ||--o{ USER_ROLES : "holds"
    USERS ||--o{ REFRESH_TOKENS : "owns"
    USERS ||--o{ AUDIT_LOGS : "performs"
    USERS ||--o{ SYSTEM_CONFIGURATIONS : "updates"
    HOSPITALS |o--o{ USERS : "employs HOSPITAL_STAFF"

    HOSPITALS ||--o{ HOSPITAL_CONTACTS : "has"
    HOSPITALS ||--o{ HOSPITAL_CAPABILITIES : "lists persistent"
    CLINICAL_CATEGORIES ||--o{ CLINICAL_CAPABILITIES : "groups"
    CLINICAL_CAPABILITIES ||--o{ HOSPITAL_CAPABILITIES : "categorises"
    HOSPITALS ||--o{ HOSPITAL_EQUIPMENT : "declares"
    HOSPITALS ||--o{ HOSPITAL_SPECIALISTS : "declares"

    AMBULANCES ||--o{ AMBULANCE_CREW_ASSIGNMENTS : "staffed by"
    USERS ||--o{ AMBULANCE_CREW_ASSIGNMENTS : "rostered on"
    AMBULANCES ||--o| AMBULANCE_CURRENT_LOCATIONS : "has latest GPS"
    AMBULANCES ||--o{ AMBULANCE_LOCATION_HISTORY : "records trail"
    INCIDENTS |o--o{ AMBULANCE_LOCATION_HISTORY : "tags active"

    USERS ||--o{ INCIDENTS : "creates / selects dest"
    INCIDENTS ||--o{ INCIDENT_STATUS_HISTORY : "logs transitions"
    INCIDENTS ||--o{ AMBULANCE_ASSIGNMENTS : "dispatched"
    AMBULANCES ||--o{ AMBULANCE_ASSIGNMENTS : "serves"
    HOSPITALS |o--o{ INCIDENTS : "selected_hospital_id"

    INCIDENTS ||--o{ INCIDENT_CLINICAL_REQUIREMENTS : "has versions"
    USERS ||--o{ INCIDENT_CLINICAL_REQUIREMENTS : "authored_by (med staff)"
    INCIDENT_CLINICAL_REQUIREMENTS |o--o| INCIDENT_CLINICAL_REQUIREMENTS : "supersedes"
    INCIDENT_CLINICAL_REQUIREMENTS ||--o{ INCIDENT_REQUIRED_CAPABILITIES : "requires"
    CLINICAL_CAPABILITIES ||--o{ INCIDENT_REQUIRED_CAPABILITIES : "references"

    INCIDENTS ||--o{ HOSPITAL_ROUTE_ESTIMATES : "calculates ETA"
    HOSPITALS ||--o{ HOSPITAL_ROUTE_ESTIMATES : "destination"
    AMBULANCES |o--o{ HOSPITAL_ROUTE_ESTIMATES : "origin (optional)"

    INCIDENTS ||--o{ HOSPITAL_READINESS_VERIFICATIONS : "verified for"
    HOSPITALS ||--o{ HOSPITAL_READINESS_VERIFICATIONS : "readiness checked"
    USERS ||--o{ HOSPITAL_READINESS_VERIFICATIONS : "verified_by coord"
    HOSPITAL_CONTACTS |o--o{ HOSPITAL_READINESS_VERIFICATIONS : "contact used"
    HOSPITAL_READINESS_VERIFICATIONS ||--o{ HOSPITAL_VERIFICATION_CHECKLIST_ITEMS : "contains"
    CLINICAL_CAPABILITIES |o--o{ HOSPITAL_VERIFICATION_CHECKLIST_ITEMS : "checks"

    INCIDENTS ||--o{ RECOMMENDATION_RUNS : "evaluates"
    INCIDENT_CLINICAL_REQUIREMENTS |o--o{ RECOMMENDATION_RUNS : "uses version"
    RECOMMENDATION_RUNS ||--o{ RECOMMENDATION_ITEMS : "produces"
    HOSPITALS ||--o{ RECOMMENDATION_ITEMS : "scored/excluded"
    HOSPITAL_ROUTE_ESTIMATES |o--o{ RECOMMENDATION_ITEMS : "ETA evidence"
    HOSPITAL_READINESS_VERIFICATIONS |o--o{ RECOMMENDATION_ITEMS : "readiness evidence"

    INCIDENTS ||--o{ REFERRALS : "initiates"
    HOSPITALS ||--o{ REFERRALS : "target"
    INCIDENT_CLINICAL_REQUIREMENTS |o--o{ REFERRALS : "shares version"
    HOSPITAL_READINESS_VERIFICATIONS |o--o{ REFERRALS : "cites check"
    HOSPITAL_ROUTE_ESTIMATES |o--o{ REFERRALS : "cites ETA"
    REFERRALS ||--o{ REFERRAL_EVENTS : "append-only history"
    USERS ||--o{ REFERRAL_EVENTS : "actor"

    INCIDENTS ||--o{ TRANSFER_RECORDS : "transfers"
    REFERRALS ||--o{ TRANSFER_RECORDS : "executed by"
    AMBULANCES |o--o{ TRANSFER_RECORDS : "transports"
    HOSPITALS |o--o{ TRANSFER_RECORDS : "from_hospital_id"
    HOSPITALS ||--o{ TRANSFER_RECORDS : "to_hospital_id"
    USERS ||--o{ TRANSFER_RECORDS : "initiates / acknowledges"

    USERS ||--o{ ROAD_HAZARDS : "reports / verifies"
```

---

## 3. Core Entities Key-Column Summary

```mermaid
erDiagram
    HOSPITALS {
        uuid id PK
        text code UK
        text name
        text facility_type
        geography location "GEO + GIST"
        text trauma_level
        boolean is_24x7
        boolean is_active
        boolean is_simulated
    }

    INCIDENTS {
        uuid id PK
        text incident_code UK
        text severity_level
        text status
        geography location "GEO + GIST"
        uuid selected_hospital_id FK
        uuid selected_referral_id FK
        uuid destination_selected_by FK
        timestamptz destination_selected_at
        uuid created_by FK
    }

    AMBULANCES {
        uuid id PK
        text vehicle_number UK
        text call_sign UK
        text ambulance_type
        geography home_location "GEO + GIST"
        text status
        boolean is_active
        boolean is_simulated
    }

    AMBULANCE_CURRENT_LOCATIONS {
        uuid ambulance_id PK,FK
        geography location "GEO + GIST"
        text source
        boolean is_simulated
        timestamptz recorded_at
    }

    AMBULANCE_LOCATION_HISTORY {
        uuid id PK
        uuid ambulance_id FK
        uuid incident_id FK
        geography location "GEO + GIST"
        text source
        boolean is_simulated
        timestamptz recorded_at
    }

    AMBULANCE_ASSIGNMENTS {
        uuid id PK
        uuid incident_id FK
        uuid ambulance_id FK
        boolean is_primary
        text status
        timestamptz assigned_at
    }

    INCIDENT_CLINICAL_REQUIREMENTS {
        uuid id PK
        uuid incident_id FK
        int version_number
        boolean is_current
        uuid authored_by FK
        uuid supersedes_id FK
    }

    HOSPITAL_READINESS_VERIFICATIONS {
        uuid id PK
        uuid incident_id FK
        uuid hospital_id FK
        uuid verified_by FK
        text source_type
        boolean is_simulated
        text response_status
        timestamptz verified_at
    }

    REFERRALS {
        uuid id PK
        text referral_code UK
        uuid incident_id FK
        uuid hospital_id FK
        uuid clinical_requirement_id FK
        uuid verification_id FK
        uuid route_estimate_id FK
        text status
        boolean is_simulated_hospital_response
    }

    REFERRAL_EVENTS {
        uuid id PK
        uuid referral_id FK
        text from_status
        text to_status
        uuid actor_user_id FK
        text actor_type
        boolean is_simulated
        timestamptz occurred_at
    }
```

---

## 4. Cardinality & Key Invariants

| Relationship | Cardinality | Enforced Mechanism |
| :--- | :---: | :--- |
| `hospitals` ↔ `hospital_capabilities` | `1 : N` | `UNIQUE (hospital_id, capability_id)` — persistent capability catalog |
| `hospitals` ↔ `hospital_readiness_verifications` | `1 : N` | Append-only per incident; **never** overwrites previous checks |
| `ambulances` ↔ `ambulance_current_locations` | `1 : 0..1` | `ambulance_id` is both `PK` and `FK` |
| `ambulances` ↔ `ambulance_location_history` | `1 : N` | Append-only breadcrumb trail |
| `ambulances` ↔ active `ambulance_assignments` | `1 : 0..1` | Partial unique index where status not terminal |
| `incidents` ↔ active primary `ambulance_assignments` | `1 : 0..1` | Partial unique index where `is_primary = TRUE` and status not terminal |
| `incidents` ↔ current `incident_clinical_requirements` | `1 : 0..1` | Partial unique index where `is_current = TRUE` |
| `users` ↔ active `ambulance_crew_assignments` | `1 : 0..1` | Partial unique index where `is_active = TRUE` |
| `incidents` + `hospitals` ↔ active `referrals` | `1 : 0..1` | Partial unique index where status not `REJECTED`/`EXPIRED`/`CANCELLED`/`WITHDRAWN` |
| `incidents` ↔ selected destination `referrals` | `1 : 0..1` | Partial unique index where status in `SELECTED_AS_DESTINATION`..`HANDOVER_COMPLETED` |
| `referrals` ↔ `referral_events` | `1 : N` | Append-only history; every status change writes a row |
| `incidents` ↔ `incident_status_history` | `1 : N` | Append-only history; every status change writes a row |
