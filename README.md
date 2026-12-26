# RescueChain

GPS-enabled emergency ambulance coordination and capability-based hospital discovery platform for road-crash emergencies.

---

## 1. Theme and Problem

**Theme:** Emergency Healthcare Logistics & Smart Response Coordination

When a road crash is reported, emergency teams face two critical delays that cost lives:
1. **Dispatch friction:** Control rooms lack a live, map-first view showing accident coordinates alongside nearby available ambulances and real-time GPS freshness.
2. **Wrong-hospital ("distance-only") routing:** Transporting a trauma, cardiac, stroke, or neurosurgery patient to the *nearest* hospital instead of one with the **required specialty, equipment, and confirmed readiness** triggers dangerous inter-hospital transfers during the golden hour.

Existing mapping apps show raw locations and distances—they do **not** match patient-specific care requirements against verified hospital capabilities or enforce explicit readiness confirmation.

---

## 2. Solution Overview

RescueChain coordinates the full emergency journey across **four core operational workflows** (plus administration and referral coordination), while strictly separating responsibilities:

- **Control Room Operator (`/control-room`):** Registers emergencies (map click, browser GPS, or manual coordinates), views live ambulance GPS positions and freshness, and dispatches the nearest available ambulance. Does **not** select or recommend hospitals.
- **Ambulance Driver (`/ambulance`):** Receives dispatched incidents live, shares real browser/device GPS (`watchPosition()`), updates arrival/transport/handover milestones, views **automatic live-location-based hospital recommendations**, calls hospitals directly, records phone confirmations, and navigates to the confirmed destination.
- **Medical Staff (`/ambulance`):** Records versioned patient care requirements (AVPU consciousness, airway/oxygen/ventilator flags, emergency condition presets, and required specialties/facilities). Never auto-diagnoses.
- **Emergency Coordinator (`/coordination`) & Hospital Representative (`/hospital`):** Supports referral tracking, readiness verification, and hospital acceptance/rejection with explicit reasons.
- **System Administrator (`/admin`):** Manages users, role assignments, hospitals, ambulances, and redacted audit logs.

> **Prototype Disclaimer:** RescueChain is a decision-support prototype using simulated Chennai demo data (`is_simulated = TRUE`). It is **not** connected to the live 108 dispatch system or real hospital EHRs.

---

## 3. How It Works

### Architecture

```text
Next.js 15 + React 18 + Chakra UI + Tailwind + Leaflet (OpenStreetMap)
                         │  HTTPS / REST (HttpOnly JWT Cookies)
                         │  Socket.IO (Room-Authorized Live Events)
                         ▼
         Express + TypeScript Modular Monolith (backend/)
   ┌─────────────────────┼──────────────────────┬───────────────────┐
   ▼                     ▼                      ▼                   ▼
Supabase PostgreSQL   PostGIS 3.3         Overpass API        OSRM Client
(11 migrations,      (ST_DWithin,        (OSM hospital       (road distance/ETA;
 append-only logs,    GiST spatial        discovery, 10m      explicit fallback
 strict TLS CA)       indexes)            cache + throttle)   when offline)
```

### Core Matching Algorithm (Filter-First, Rank-Second)

1. **Spatial Discovery:** PostGIS `ST_DWithin` queries hospitals around the ambulance's live GPS (`AMBULANCE_CURRENT`) or incident scene (`INCIDENT_SCENE`).
2. **Hard Capability Filter:** Any hospital missing a `MANDATORY` patient requirement is placed in `EXCLUDED` **before** ranking (never hidden by distance or arbitrary scores).
3. **Road Routing:** OSRM calculates non-traffic-aware road distance and ETA; if unreachable, the API explicitly returns `HAVERSINE_FALLBACK_ESTIMATE` with `null` road ETA.
4. **Evidence-Tier Ranking:**
   - **Tier 1 (`VERIFIED_READY`):** Fresh phone/portal confirmation (15-min TTL).
   - **Tier 2 (`CONDITIONALLY_READY`):** Conditional confirmation.
   - **Tier 3 (`UNVERIFIED_OR_STALE`):** Directory/OSM only or expired verification (`Not verified`).
   - **Tier 4 (`NOT_READY`):** Declined / unavailable.
   - Tie-breakers: road ETA → preferred matches → straight-line distance → hospital name.

### Real-Time Socket.IO Events (Post-Commit, Room-Authorized)

- `ambulance:location_updated` (`FRESH` ≤ 30s, `STALE` ≤ 120s, `OFFLINE` > 120s)
- `incident:created`, `incident:status_changed`, `ambulance:assigned`, `assignment:status_changed`
- `clinical_requirement:submitted`, `verification:recorded`, `recommendation:generated`
- `referral:created`, `referral:sent`, `referral:responded`, `referral:withdrawn`, `destination:selected`, `transfer:updated`

### Key Security & Reliability Controls

- HttpOnly JWT access & refresh cookies with live `isUserActive` check per request.
- Strict PostgreSQL TLS (`rejectUnauthorized: true`) with optional `DB_SSL_CA_PATH`.
- `FOR UPDATE` locking, deadlock-safe lock ordering, and partial unique indexes preventing duplicate active assignments.
- Append-only immutability triggers on `audit_logs`, `incident_status_history`, `ambulance_location_history`, `hospital_readiness_verifications`, and `referral_events`.
- One-click **Demo Login** and **GPS Simulator** are automatically disabled when `NODE_ENV=production`.

---

## 4. Setup and Run

### Prerequisites

- **Node.js** `>= 20` and `npm`
- **Supabase PostgreSQL** project with **PostGIS** enabled
- *(Optional)* Local **OSRM** routing server on `http://localhost:5000`

### 1. Backend Setup

```bash
cd backend
cp .env.example .env
# Set DATABASE_URL (Supabase Session Pooler URL with percent-encoded password),
# DB_SSL=true, optional DB_SSL_CA_PATH=./certs/prod-ca-2021.crt,
# CORS_ALLOWED_ORIGINS=http://localhost:3000, JWT_ACCESS_SECRET, and JWT_REFRESH_SECRET.

npm install
npm run db:migrate       # Applies migrations 001–011
npm run db:seed:demo     # Seeds 9 Chennai hospitals, 12 ambulances, 4 incidents (idempotent)
npm run build
npm start                # Starts on http://localhost:4000 (or `npm run dev` for watch mode)
```

*(Health check: `GET http://localhost:4000/api/v1/health/ready`)*

### 2. Frontend Setup

```bash
cd frontend
cp .env.example .env.local
# Confirm:
# NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1
# NEXT_PUBLIC_SOCKET_URL=http://localhost:4000
# NEXT_PUBLIC_OSM_TILE_URL=https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png

npm install
npm run dev              # Starts on http://localhost:3000
```

### 3. Demo Walkthrough

1. Open `http://localhost:3000/login` and click **Explore RescueChain Demo**.
2. Open **Control Room Operator** (`/control-room`), click **Start Sim** to animate simulated Chennai GPS updates, select an emergency, and dispatch the nearest available ambulance (`★ Nearest:`).
3. In a second tab, open **Ambulance Driver** (`/ambulance`) — lands in `DEMO-CHN-A01`, auto-requests browser GPS permission, refreshes nearby hospitals automatically, lets you pick a condition preset, **Call Hospital**, **Record Phone Confirmation**, **Select as Destination**, and **Open Route Navigation**.

---

## 5. Data or Components

| Layer / Source | Description | Cost / License |
| --- | --- | --- |
| **Chennai Demo Dataset** (`backend/src/db/seedChennaiDemo.ts`) | Idempotent synthetic seed (`is_simulated = TRUE`): **9 hospitals** (`DEMO-CHN-H01..H09`), **12 ambulances** (`DEMO-CHN-A01..A12`), **4 incidents** (`DEMO-INC-CHN-001..004`), capabilities, equipment, and specialists. | Free (in-repo) |
| **OpenStreetMap + Leaflet** | Interactive map tiles & ambulance/incident/hospital markers. | Free / Open Source (ODbL) |
| **Overpass API** | Live discovery of mapped hospitals (`amenity=hospital` / `healthcare=hospital`) with 10-min backend cache & 1s throttle. | Free public API (rate-limited) |
| **OSRM** | Road-network distance & duration matrix (non-traffic-aware). | Free / Self-hostable |
| **Supabase PostgreSQL + PostGIS** | Managed relational + spatial database (`001`–`011` migrations). | Free tier |
| **Hardware** | Software-only prototype (runs on standard laptops/phones with browser GPS). | ₹0 |

---

## 6. Results

### Verified Checks & Numbers

| Check | Result |
| --- | --- |
| Backend TypeScript (`npm run typecheck`) | **PASS** — `0` errors |
| Backend ESLint (`npm run lint`) | **PASS** — `0` errors, `0` warnings |
| Backend Build (`npm run build`) | **PASS** — `0` errors |
| Backend Unit Tests (`vitest run --exclude "tests/integration/**"`) | **PASS** — **12/12 files, 77/77 tests passed** |
| Frontend TypeScript (`npm run typecheck`) | **PASS** — `0` errors |
| Database Migrations (`npm run db:status`) | **PASS** — **11/11 `[APPLIED]`** (PostGIS `3.3`, strict TLS) |
| Demo Seed Idempotency (`npm run db:seed:demo` × 2) | **PASS** — `0` duplicate rows |
| Live Overpass API (`GET /api/v1/hospitals/osm-nearby`, Chennai 10 km) | **PASS** — `39` mapped hospitals, cache hit verified on 2nd call |
| Live Demo Simulator (`POST /api/v1/demo-simulator/start` → `pause`) | **PASS** — moved all `12` simulated units via Socket.IO |
| Demo Login (`POST /api/v1/auth/demo-login`) | **PASS** — all `6/6` roles return `200` with HttpOnly cookies |

### Where It Fails / Known Limitations

- **OSRM not running locally:** Without an OSRM instance on port `5000`, road ETAs return `null` and map connectors explicitly display as straight-line estimates (no fabricated ETAs).
- **OpenStreetMap data gaps:** Public OSM tags rarely include live ICU bed counts, doctors on duty, or emergency ward acceptance; these are strictly labeled **`Not verified`** / **`UNKNOWN`** until confirmed by phone.
- **Public Overpass rate limits:** Subject to occasional throttling/timeouts; mitigated with backend caching and explicit error fallbacks.
- **Browser GPS accuracy & permissions:** If GPS permission is denied, automatic hospital discovery pauses cleanly with a retry option (never substitutes fake coordinates). Indoor accuracy degrades.
- **Next.js Windows SWC & build lock:** Running `next build` while `next dev` is active can trigger a `.next/` collision; stop `next dev` before running a production build.
- **Prototype scope:** Not cleared for live 108 dispatch or real patient EHR storage without formal hospital integrations, RLS hardening, security audit, and dedicated infrastructure.

---

## 7. Demo and Pitch Links

- **Live Repo:** https://github.com/Semmozhi2008-04-13/Rescuechain-IIT-madras-
- **Demo Video:** _[Add demo video link here]_
- **Pitch Deck:** _[Add pitch deck link here]_

---

## 8. Team

| Name | Role / Contributions |
| --- | --- |
| **_[Member 1 Name]_** | Backend API, Supabase PostgreSQL/PostGIS schema & migrations, recommendation engine, Socket.IO real-time server, Overpass/OSRM integration |
| **_[Member 2 Name]_** | Frontend Next.js UI/UX, map-first Control Room, Ambulance Driver live GPS & Hospital Finder, authentication & demo flows |
