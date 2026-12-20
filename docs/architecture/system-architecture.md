# RescueChain — System Architecture

> **Document status:** Draft v1.0 (Pre-implementation Architecture Baseline)  
> **Scope:** Modular monolith architecture for GPS-enabled emergency hospital intelligence and referral coordination  
> **Important disclaimer:** RescueChain is a **coordination and decision-support platform**. It does **not** replace official emergency dispatch systems (such as 108), licensed medical professionals, or hospital management systems (HMS). Prototype hospital directory entries, simulated GPS streams, and simulated hospital responses are explicitly labelled as simulated.

---

## 1. Architectural Principles

1. **Modular Monolith Separation:** The presentation layer (`frontend/` — Next.js App Router) and the application/API layer (`backend/` — Express.js) remain **separate deployable applications**. They share TypeScript contracts (types/schemas where appropriate) but never share runtime business logic.
2. **Single Source of Truth:** PostgreSQL with PostGIS is the sole persistent store for all operational, geospatial, clinical-requirement, verification, referral, and audit data. Socket.IO events are ephemeral notifications backed by persisted DB transactions.
3. **Human-in-the-Loop Decisions:** RescueChain gathers spatial, capability, routing, and phone-verification evidence. It **never** automatically diagnoses patients, **never** automatically selects the nearest hospital, and **never** treats a hospital's acceptance as automatic final destination selection.
4. **Capability ≠ Current Readiness:** Persistent hospital directory capabilities (`hospital_capabilities`) are strictly separated from incident-specific, time-stamped operational readiness (`hospital_readiness_verifications`).
5. **Filter-First, Rank-Second Recommendations:** Hospitals are discovered spatially, filtered by mandatory clinical capabilities, enriched with OSRM road ETAs, paired with incident-specific readiness verification status, and presented with full evidence for human selection.
6. **Immutable Operational History:** Historical ambulance GPS breadcrumbs, incident status changes, clinical requirement versions, hospital readiness verifications, recommendation runs, referral status events, and audit logs are append-only and never overwritten.
7. **Zero Unapproved Infrastructure:** Strictly adheres to the frozen stack in [AGENTS.md](../../agents.md). No MongoDB, Prisma, Redis, Kafka, or microservices are introduced.

---

## 2. High-Level System Context

```mermaid
flowchart LR
    subgraph Actors["Authorised Human Users"]
        CR["Control Room Operator"]
        AMB_MED["Ambulance Medical Staff"]
        AMB_DRV["Ambulance Driver"]
        COORD["Referral Coordinator"]
        HOSP["Hospital Staff"]
        ADMIN["System Administrator"]
    end

    subgraph Frontend["Next.js App Router (frontend/)"]
        UI["Protected Role Interfaces<br/>(Chakra UI + Tailwind)"]
        MAP["Client Map Engine<br/>(React Leaflet + Leaflet)"]
        GPS["Browser Geolocation API"]
        WS_C["Socket.IO Client"]
        API_C["Centralised Axios Client"]
    end

    subgraph Backend["Express.js Modular Monolith (backend/)"]
        REST["REST API Layer<br/>(/api/v1)"]
        AUTH["Auth, RBAC &<br/>Resource-Level Guard"]
        MODS["Domain Modules<br/>(routes / controller / service /<br/>repository / schema / types)"]
        WS_S["Socket.IO Server<br/>(Auth + Room Guard)"]
        ROUTE_SVC["OSRM Routing Client<br/>(with explicit fallback marking)"]
        LOG["Pino Structured Logger<br/>+ Request ID Middleware"]
    end

    subgraph Data["Persistence"]
        PG[("PostgreSQL 18 + PostGIS<br/>GIST + B-tree + Transactions")]
    end

    subgraph External["External Services"]
        OSM["OpenStreetMap Tile Server"]
        OSRM["OSRM Routing Engine<br/>(Road Distance & ETA)"]
    end

    Actors --> UI
    UI --> API_C
    UI --> MAP
    UI --> GPS
    UI --> WS_C
    MAP --> OSM
    API_C -->|"HTTPS + HttpOnly JWT Cookies"| REST
    WS_C -->|"WSS + Cookie/Auth Handshake"| WS_S
    REST --> AUTH --> MODS
    WS_S --> AUTH
    MODS --> PG
    MODS --> ROUTE_SVC --> OSRM
    MODS --> WS_S
    MODS --> LOG
```

---

## 3. Repository & Application Boundaries

Planned top-level directory layout (to be created only after architecture approval):

```text
Rescue chain/
├── AGENTS.md
├── README.md
├── docs/
│   ├── architecture/
│   │   ├── system-architecture.md
│   │   ├── module-specification.md
│   │   └── data-flow.md
│   ├── database/
│   │   ├── database-design.md
│   │   └── erd.md
│   ├── api/
│   │   └── api-specification.md
│   ├── security/
│   │   └── security-design.md
│   └── testing/
│       └── test-strategy.md
├── shared/                     # Pure TypeScript domain contracts & enums (no runtime logic)
│   └── src/
├── backend/                    # Standalone Express.js + TypeScript application
│   ├── migrations/             # Version-controlled raw SQL migrations
│   ├── seeds/                  # Clearly labelled synthetic prototype data only
│   ├── src/
│   │   ├── config/             # Env validation (Zod), DB pool, logger, CORS
│   │   ├── db/                 # pg pool wrapper, transaction helper, migration runner
│   │   ├── middleware/         # Request ID, Helmet, rate limit, auth, RBAC, validate, error handler
│   │   ├── realtime/           # Socket.IO server, handshake auth, room authorization, emitters
│   │   ├── integrations/       # OSRM HTTP adapter (timeouts, retries, fallback flagging)
│   │   ├── modules/            # Feature modules (each: routes, controller, service, repository, schema, types)
│   │   ├── app.ts              # Express app factory (exported for Supertest)
│   │   └── server.ts           # HTTP + Socket.IO bootstrap & graceful shutdown
│   ├── tests/                  # Vitest unit, Supertest API, PostGIS integration tests
│   └── .env.example
└── frontend/                   # Standalone Next.js App Router + TypeScript application
    ├── src/
    │   ├── app/                # Route groups: (auth), (protected)/control-room, ambulance, hospital, coordination, admin
    │   ├── components/         # Reusable UI primitives, layouts, status badges, simulation banners
    │   ├── features/           # Domain-scoped client components (maps, forms, tables, live feeds)
    │   ├── lib/                # Centralised Axios client, Socket.IO manager, Zod schemas, auth helpers
    │   └── theme/              # Chakra UI design tokens & theme config
    └── .env.example
```

### Responsibility Split

| Concern | Next.js (`frontend/`) | Express (`backend/`) | PostgreSQL + PostGIS |
| :--- | :---: | :---: | :---: |
| UI rendering, layouts, navigation | Owns | — | — |
| Map rendering (Leaflet / OSM tiles) | Owns (Client Component, dynamic SSR off) | — | — |
| Browser Geolocation capture | Owns (Client Component) | Validates & persists | Stores `GEOGRAPHY(POINT, 4326)` |
| Form UX & client-side pre-validation | Owns (React Hook Form + Zod) | Re-validates authoritatively | Enforces DB constraints |
| Authentication & session issuance | Sends credentials / stores HttpOnly cookie | Owns (Argon2id/bcrypt + JWT cookies + refresh rotation) | Stores users, roles, hashed refresh tokens |
| RBAC & resource-level authorisation | UX route guarding / hiding controls | **Authoritative enforcement** | Supports joins for ownership queries |
| Incident, assignment & referral rules | — | Owns (services + transactions) | Enforces FK/UNIQUE/CHECK integrity |
| Spatial hospital discovery | Displays results | Orchestrates query | Executes `ST_DWithin` / `ST_Distance` via GIST |
| Clinical matching & recommendation | Displays evidence & disclaimers | Owns filter-first/rank-second logic | Stores immutable runs & evidence |
| OSRM road ETA calculation | Renders route polyline & ETA | Owns OSRM adapter & caching snapshot | Persists `hospital_route_estimates` |
| Phone readiness verification | Form entry UI | Owns append-only recording | Persists immutable verification + checklist |
| Real-time updates | Subscribes & updates state / refetches | Validates auth/rooms & broadcasts | Authoritative source on reconnect |
| Audit logging | — | Writes redacted events | Append-only `audit_logs` |

> **Rule:** Next.js Route Handlers and Server Actions must **not** duplicate Express business logic or query PostgreSQL directly.

---

## 4. Frozen Technology Stack Summary

| Layer | Technologies | Notes |
| :--- | :--- | :--- |
| **Frontend** | Next.js (App Router), React, TypeScript, Chakra UI, Tailwind CSS (utility only where helpful), React Leaflet, Leaflet, Socket.IO Client, Axios, React Hook Form, Zod, Lucide React | Server Components by default; Client Components strictly for maps, GPS, interactive forms, and Socket.IO |
| **Backend** | Node.js, Express.js, TypeScript, Socket.IO, Zod, `pg` (node-postgres), Pino, JWT (`jsonwebtoken`), password hashing (`argon2` recommended, or `bcryptjs` fallback), Helmet, CORS, `express-rate-limit` | Parameterised SQL exclusively (`$1, $2, ...`); no ORM |
| **Database** | PostgreSQL 18 + PostGIS | UUID PKs, `TIMESTAMPTZ`, `GEOGRAPHY(POINT, 4326)`, GIST + B-tree indexes, explicit SQL transactions, raw SQL migrations |
| **External Services** | OpenStreetMap (raster map tiles), OSRM (road routing / ETA / geometry), Browser Geolocation API | Public OSM/OSRM instances are prototype-only; configurable base URLs via env vars |
| **Testing** | Vitest, Supertest, PostgreSQL/PostGIS test database | See [test-strategy.md](../testing/test-strategy.md) |

---

## 5. Protected Application Interfaces

| Interface | Route Prefix (Frontend) | Primary Authorised Roles | Core Capabilities |
| :--- | :--- | :--- | :--- |
| **Control Room** | `/control-room` | `CONTROL_ROOM_OPERATOR`, `ADMIN` (read/oversight) | Create incidents, monitor status, view ambulance availability & live map, assign/reassign ambulances, oversee destination confirmation |
| **Ambulance Interface** | `/ambulance` | `AMBULANCE_MEDICAL_STAFF`, `AMBULANCE_DRIVER` | View assigned incident, stream GPS location (Browser Geolocation or clearly labelled simulator), accident navigation, clinical requirement submission (`AMBULANCE_MEDICAL_STAFF` only), destination updates & hospital navigation |
| **Hospital Dashboard** | `/hospital` | `HOSPITAL_STAFF` (scoped strictly to own `hospital_id`) | Maintain hospital directory profile, persistent capabilities, equipment & specialist metadata; view incoming referrals for own hospital; record authenticated referral responses where supported |
| **Coordination Dashboard** | `/coordination` | `REFERRAL_COORDINATOR`, `CONTROL_ROOM_OPERATOR` (read/oversight) | Spatial hospital discovery, clinical capability matching, OSRM road ETA comparison, hospital contact directory, phone readiness verification log, recommendation evidence review, acceptance/rejection & referral lifecycle, human destination selection |
| **Administration** | `/admin` | `ADMIN` | User & role management, hospital directory administration, ambulance fleet administration, system configuration, audit log inspection |

---

## 6. External Service Integration Strategy & Resilience

### 6.1 OpenStreetMap (Tiles)
- Rendered client-side inside Leaflet using configurable `NEXT_PUBLIC_OSM_TILE_URL` (default `https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png`) with proper attribution.
- Operational coordinates remain usable in table/list views even if map tiles are unavailable.

### 6.2 OSRM (Road Routing & ETA)
- Called **exclusively from Express** (`backend/src/integrations/osrm.client.ts`) using configurable `OSRM_BASE_URL` and strict HTTP timeout (e.g., 5 seconds).
- Supports batched **Table API** (`/table/v1/driving/...`) for efficient multi-hospital ETA comparison during discovery, and **Route API** (`/route/v1/driving/...`) for detailed GeoJSON polylines on selected routes.
- **No silent fake ETAs:** If OSRM is unreachable or times out:
  - Straight-line distance is computed by PostGIS (`ST_Distance`), **not** presented as road ETA.
  - Any optional fallback estimate is explicitly tagged `route_provider = 'HAVERSINE_FALLBACK_ESTIMATE'`, `is_fallback_estimate = true`, and `road_duration_seconds = null` (or clearly separated from verified road ETA) so coordinators always see that live road routing was unavailable.
  - Recommendation runs record `osrm_available = false` in `recommendation_runs`.
- **Self-hosting path:** Prototype may target a configured public or local OSRM instance; production should run a dedicated regional OSRM server.

### 6.3 Browser Geolocation API
- Runs in a Client Component on the Ambulance Interface (`navigator.geolocation.watchPosition`).
- Validates latitude/longitude, accuracy, speed, heading, and timestamp on the client and **re-validates authoritatively on Express**.
- Clearly flags browser-sourced coordinates as `BROWSER_GPS` and demo/test GPS playback as `SIMULATED_GPS` (`is_simulated = true`).

### 6.4 Prototype Simulation Boundaries
The prototype explicitly does **not** connect to:
- Live 108 / national emergency dispatch systems.
- Live hospital EHR/HMS/bed-management APIs.
- Real telephony/IVR or SMS gateways (phone verification is a structured human-recorded call log).

Any synthetic seed hospital, simulated GPS update, or simulated hospital referral response **must** carry `is_simulated = true` in PostgreSQL and render a visible `SIMULATED` indicator in the UI.

---

## 7. Horizontal Scaling & Operational Readiness Note

Without introducing Redis/Kafka, a single Express + Socket.IO Node.js process backed by PostgreSQL/PostGIS cleanly supports prototype and moderate regional workloads. In-process Socket.IO rooms are authoritative within a single instance. If multi-instance horizontal scaling becomes necessary in the future, adding a Socket.IO PostgreSQL adapter (or Redis adapter with explicit architectural approval) can be evaluated at that stage.

---

## 8. Cross-Cutting Engineering Standards

- **API Versioning & Envelope:** All REST routes live under `/api/v1/...` and return a consistent JSON envelope (`success`, `data`, `meta`, `error`, `requestId`).
- **Request Traceability:** Every HTTP request receives a UUID `request_id` (`X-Request-Id` header), propagated to Pino logs, error responses, and `audit_logs`.
- **Graceful Degradation & Shutdown:** `SIGTERM`/`SIGINT` cleanly closes Socket.IO, HTTP server, and the `pg` connection pool.
- **Health Endpoints:** `GET /api/v1/health/live` (process alive) and `GET /api/v1/health/ready` (verifies PostgreSQL + PostGIS connectivity; reports OSRM reachability as informational status).
