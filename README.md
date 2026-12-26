
# 🚑 RescueChain
### GPS-Enabled Emergency Ambulance Coordination & Capability-Based Hospital Discovery Platform

RescueChain is a full-stack emergency response coordination platform designed to improve post-crash emergency care by connecting control rooms, ambulances, medical staff, and hospitals through real-time GPS tracking, intelligent hospital discovery, and capability-based recommendations.

Instead of recommending hospitals based only on geographical distance, RescueChain considers patient-specific emergency requirements, hospital specialties, available facilities, and verified readiness to support better destination decisions during the golden hour.

---

## 1. Problem Statement

Road-crash emergencies involve two major challenges that can delay critical medical care.

### 1.1 Ambulance Dispatch Delays
- Control rooms often lack a unified, live view of emergency incidents and available ambulances.
- Ambulance GPS information may be outdated or unavailable.
- Identifying and assigning the nearest available ambulance can take valuable time.

### 1.2 Distance-Based Hospital Selection
- The nearest hospital may not have the required medical specialty or emergency facilities.
- Trauma, cardiac, stroke, and neurosurgical emergencies require different levels of medical care.
- Sending patients to unsuitable hospitals can result in secondary transfers and additional delays.
- Existing mapping applications primarily provide location and distance information rather than verified hospital capability and readiness.

**The core problem:** Emergency response requires more than finding the nearest ambulance or hospital. It requires coordinating ambulance response and identifying an appropriate hospital based on patient-specific requirements and available evidence.

---

## 2. Proposed Solution

RescueChain provides an integrated emergency coordination system with four major operational workflows.

### 2.1 Control Room – Ambulance Dispatch
- Register emergency incidents using map selection, browser GPS, or manual coordinates.
- Display emergency locations and ambulance positions on a live map.
- Monitor ambulance GPS freshness and availability.
- Identify and dispatch the nearest available ambulance.
- Track incident and ambulance assignment status.

**Responsibility:** Dispatch coordination only. The control room does not select or recommend hospitals.

### 2.2 Ambulance Driver – Live GPS & Hospital Discovery
- Receive assigned emergency incidents in real time.
- Share device GPS using browser geolocation and `watchPosition()`.
- Automatically discover nearby hospitals using the ambulance's current location.
- View hospitals according to specialties, equipment, facilities, and patient requirements.
- Compare hospital readiness and verification status.
- Contact hospitals directly through phone calls.
- Record phone-based acceptance or readiness confirmation.
- Select the appropriate destination and open route navigation.

### 2.3 Medical Staff – Patient Care Requirements
- Record patient condition and emergency requirements.
- Capture AVPU consciousness status.
- Record airway, oxygen, and ventilator requirements.
- Select emergency condition presets.
- Specify mandatory specialties and medical facilities.
- Maintain versioned patient care requirements.

RescueChain supports clinical decision-making without performing automatic diagnosis.

### 2.4 Hospital & Emergency Coordination
- Maintain hospital capability information.
- Manage specialty and facility details.
- Record hospital readiness verification.
- Accept or reject incoming referrals with explicit reasons.
- Track referral and destination changes.
- Maintain emergency transfer coordination records.

### 2.5 Administration
- Manage users and role assignments.
- Maintain hospital and ambulance records.
- Monitor system activity.
- Access redacted audit logs.

---

## 3. Intelligent Hospital Recommendation Engine

One of RescueChain's main features is its **capability-based hospital recommendation system**.

Unlike conventional distance-only hospital discovery, RescueChain follows a filter-first, rank-second approach.

### Step 1: Live Location Detection
The ambulance driver's browser GPS provides the current ambulance coordinates.

Hospital discovery uses:
- `AMBULANCE_CURRENT` – Ambulance's current GPS position.
- `INCIDENT_SCENE` – Emergency incident coordinates.

PostGIS performs spatial searches to identify nearby hospitals.

### Step 2: Mandatory Capability Filtering
Hospitals are checked against the patient's mandatory requirements.

Examples:
- Trauma care
- Cardiology
- Neurology
- Neurosurgery
- Emergency department
- ICU
- Ventilator facilities
- Other required medical equipment

Hospitals missing mandatory requirements are classified as `EXCLUDED` before ranking.

### Step 3: Road Distance and ETA
OSRM calculates road-network distance and estimated travel duration.

If road routing is unavailable, the system explicitly identifies the fallback as `HAVERSINE_FALLBACK_ESTIMATE` and returns a null road ETA.

### Step 4: Evidence-Based Readiness Ranking

| Tier | Readiness | Description |
|---|---|---|
| Tier 1 | `VERIFIED_READY` | Fresh phone or portal confirmation (15-minute TTL) |
| Tier 2 | `CONDITIONALLY_READY` | Hospital provides conditional acceptance |
| Tier 3 | `UNVERIFIED_OR_STALE` | Directory information or expired verification |
| Tier 4 | `NOT_READY` | Hospital declined or reported unavailable |

Eligible hospitals are ranked using:
1. Readiness evidence.
2. Road ETA.
3. Preferred capability matches.
4. Straight-line distance.
5. Hospital name as a deterministic tie-breaker.

**Important:** A nearby hospital is not automatically considered suitable. Mandatory capability filtering happens before distance-based ranking.

---

## 4. System Architecture

### Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | Next.js 15, React 18, Chakra UI, Tailwind CSS |
| Mapping | Leaflet, OpenStreetMap |
| Backend | Node.js, Express.js, TypeScript |
| Database | Supabase PostgreSQL |
| Spatial Processing | PostGIS 3.3 |
| Real-Time Communication | Socket.IO |
| Hospital Discovery | Overpass API |
| Road Routing | OSRM |
| Authentication | JWT, HttpOnly Cookies |
| Testing | Vitest, TypeScript, ESLint |

### Architecture Overview

```text
             FRONTEND
     Next.js + React + Chakra UI
           Leaflet + OSM
                 |
          HTTPS / REST API
             Socket.IO
                 |
                 ▼
          BACKEND SERVER
       Express + TypeScript
                 |
      ┌──────────┼───────────┐
      ▼          ▼           ▼
 PostgreSQL   PostGIS    Socket.IO
  Supabase   Spatial     Real-Time
             Queries     Events
      |
      ├── Overpass API
      |   Hospital Discovery
      |
      └── OSRM
          Road Distance & ETA
```

### Database and Spatial Features
- 11 database migrations.
- PostGIS spatial queries.
- GiST spatial indexes.
- Spatial proximity using `ST_DWithin`.
- Append-only audit and event history.
- Ambulance location history.
- Hospital readiness verification records.
- Referral event tracking.

---

## 5. Real-Time Communication

RescueChain uses Socket.IO for real-time communication between authorized application roles.

Important events include:

| Event | Purpose |
|---|---|
| `ambulance:location_updated` | Updates ambulance GPS |
| `incident:created` | Announces a new emergency |
| `incident:status_changed` | Updates incident status |
| `ambulance:assigned` | Announces ambulance assignment |
| `assignment:status_changed` | Tracks assignment progress |
| `clinical_requirement:submitted` | Updates patient requirements |
| `verification:recorded` | Records hospital readiness |
| `recommendation:generated` | Announces hospital recommendations |
| `referral:created` | Creates a hospital referral |
| `referral:responded` | Records hospital response |
| `destination:selected` | Updates selected destination |
| `transfer:updated` | Tracks transfer progress |

### GPS Freshness

| Status | GPS Update |
|---|---|
| FRESH | Within 30 seconds |
| STALE | Within 120 seconds |
| OFFLINE | Older than 120 seconds |

---

## 6. Security and Reliability

RescueChain implements several security and reliability mechanisms:

- JWT access and refresh tokens using HttpOnly cookies.
- Active-user validation for authenticated requests.
- Strict PostgreSQL TLS configuration.
- Transaction locking using `FOR UPDATE`.
- Deadlock-safe lock ordering.
- Partial unique indexes to prevent duplicate active assignments.
- Append-only audit and incident history.
- Room-authorized Socket.IO events.
- Demo login and GPS simulation disabled in production.

---

## 7. Installation and Setup

### Prerequisites

- Node.js >= 20
- npm
- Supabase PostgreSQL project
- PostGIS extension enabled
- Git

Optional:
- Local OSRM routing server on port 5000.

### Step 1: Clone Repository

```bash
git clone https://github.com/Semmozhi2008-04-13/Rescuechain-IIT-madras-
cd Rescuechain-IIT-madras-
```

### Step 2: Backend Setup

```bash
cd backend
cp .env.example .env
npm install
```

Configure the backend `.env` file:

```env
DATABASE_URL=your_supabase_database_url
DB_SSL=true
DB_SSL_CA_PATH=./certs/prod-ca-2021.crt

CORS_ALLOWED_ORIGINS=http://localhost:3000

JWT_ACCESS_SECRET=your_access_secret
JWT_REFRESH_SECRET=your_refresh_secret
```

Run migrations and seed demo data:

```bash
npm run db:migrate
npm run db:seed:demo
npm run build
npm start
```

Backend:

```text
http://localhost:4000
```

Health check:

```text
http://localhost:4000/api/v1/health/ready
```

### Step 3: Frontend Setup

Open another terminal:

```bash
cd frontend
cp .env.example .env.local
npm install
```

Configure `.env.local`:

```env
NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1

NEXT_PUBLIC_SOCKET_URL=http://localhost:4000

NEXT_PUBLIC_OSM_TILE_URL=https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png
```

Start the frontend:

```bash
npm run dev
```

Frontend:

```text
http://localhost:3000
```

---

## 8. Demo Walkthrough

1. Open `http://localhost:3000/login`.
2. Select **Explore RescueChain Demo**.
3. Open the Control Room dashboard.
4. Start the GPS simulator to observe simulated ambulance movements.
5. Select an emergency and dispatch the nearest available ambulance.
6. Open the Ambulance Driver dashboard in another browser tab.
7. Allow browser GPS access or use the designated demo simulator.
8. View automatically discovered nearby hospitals.
9. Select an emergency condition preset and review hospital capabilities.
10. Compare specialties, facilities, and readiness evidence.
11. Contact the hospital directly.
12. Record the phone confirmation.
13. Select the destination and open route navigation.

---

## 9. Demo Dataset and External Services

| Component | Description | Cost |
|---|---|---|
| Chennai Demo Dataset | 9 hospitals, 12 ambulances, 4 incidents | Free |
| OpenStreetMap | Map tiles and geographical data | Free / ODbL |
| Leaflet | Interactive maps | Open Source |
| Overpass API | Hospital discovery | Free public API, rate-limited |
| OSRM | Road distance and ETA | Free / Self-hostable |
| Supabase | PostgreSQL database hosting | Free tier |
| PostGIS | Spatial database extension | Open Source |

### Synthetic Demo Data

The repository includes an idempotent Chennai demonstration dataset:

- 9 hospitals (`DEMO-CHN-H01` to `DEMO-CHN-H09`).
- 12 ambulances (`DEMO-CHN-A01` to `DEMO-CHN-A12`).
- 4 incidents (`DEMO-INC-CHN-001` to `DEMO-INC-CHN-004`).
- Hospital capabilities, equipment, and specialist information.

All seeded records are marked `is_simulated = TRUE`.

---

## 10. Testing and Results

The following checks were reported during development:

| Validation | Result |
|---|---|
| Backend TypeScript | PASS – 0 errors |
| Backend ESLint | PASS – 0 errors, 0 warnings |
| Backend Build | PASS – 0 errors |
| Backend Unit Tests | PASS – 77/77 tests |
| Frontend TypeScript | PASS – 0 errors |
| Database Migrations | PASS – 11/11 applied |
| PostGIS Connectivity | PASS – Version 3.3 |
| Demo Seed Idempotency | PASS – No duplicate rows |
| Overpass Hospital Discovery | PASS – 39 mapped hospitals in the tested Chennai 10 km query |
| GPS Simulator | PASS – 12 simulated ambulances updated through Socket.IO |
| Demo Authentication | PASS – 6/6 roles returned HTTP 200 |

*These are development validation results, not independent clinical or production certification.*

---

## 11. Limitations and Future Scope

### Current Limitations

- The application uses simulated Chennai emergency data.
- It is not connected to the real 108 ambulance dispatch network.
- Public OpenStreetMap data does not reliably provide live ICU bed availability, specialist duty schedules, or emergency ward readiness.
- Hospital readiness requires explicit phone or portal confirmation.
- OSRM routing is non-traffic-aware.
- Public Overpass services may experience rate limits or temporary outages.
- Browser GPS accuracy depends on device hardware and permissions.

### Future Enhancements

1. Integration with authorized ambulance dispatch networks.
2. Direct hospital integration for real-time bed and facility availability.
3. Verified hospital specialist availability.
4. Traffic-aware emergency routing.
5. Multilingual emergency communication.
6. Improved offline GPS and communication support.
7. Secure integration with authorized hospital information systems.
8. Production-grade security audits and deployment infrastructure.

---

## 12. Prototype Disclaimer

RescueChain is an academic decision-support prototype developed using simulated Chennai demonstration data.

It is not connected to the live 108 ambulance dispatch network or real hospital Electronic Health Records (EHRs). Hospital recommendations depend on available capability information and readiness evidence.

It is not a replacement for professional medical judgment, emergency dispatch procedures, or direct hospital confirmation.

---

## 13. Project Links

- **GitHub Repository:** https://github.com/Semmozhi2008-04-13/Rescuechain-IIT-madras-
- **Demo Video:** https://drive.google.com/file/d/1gvbgSU83uyh68r7A_RV9pXxt_HYC5R7d/view?usp=drive_link
- **Pitch Deck:** https://drive.google.com/file/d/1SMtJ23HYA3hKL5Yz0m7Ld2uqxtUf_tGG/view?usp=drive_link
- **Research References:** https://drive.google.com/file/d/1_d-kYMQRfxxrmkUStJVQ90Gd7Rg1QX1x/view?usp=drive_link

---

## 14. Team Members and Contributions

RescueChain was developed by a four-member team, with each member responsible for a major technical component of the platform.

### 1. Semmozhi A – Frontend Development & System Integration

**Primary Responsibility: Frontend Architecture and User Experience**

- Developed the Next.js and React frontend architecture.
- Designed and implemented the Control Room dashboard.
- Developed the Ambulance Driver interface and Hospital Finder UI.
- Integrated Leaflet and OpenStreetMap for interactive maps.
- Implemented responsive dashboards and role-based navigation.
- Integrated frontend components with backend REST APIs.
- Coordinated frontend and backend integration.

### 2. Abinaya R – Backend Development & Database Engineering

**Primary Responsibility: Backend Architecture and Data Management**

- Developed backend services using Node.js, Express.js, and TypeScript.
- Designed PostgreSQL database structures.
- Implemented Supabase database connectivity.
- Developed PostGIS spatial queries and location-based database operations.
- Managed database migrations and Chennai demo seed data.
- Implemented authentication and role-based API authorization.
- Maintained database consistency and audit history.

### 3. Megha Shree R – Hospital Recommendation & Clinical Requirements

**Primary Responsibility: Capability-Based Hospital Discovery**

- Designed the patient-specific medical requirement workflow.
- Developed hospital capability matching logic.
- Implemented mandatory specialty and facility filtering.
- Worked on hospital readiness classification and evidence-based ranking.
- Integrated nearby hospital discovery through Overpass API.
- Contributed to referral tracking and hospital verification workflows.
- Worked on recommendation logic using road distance, ETA, and capability matches.

### 4. Bhavani M – Real-Time Coordination & Quality Engineering

**Primary Responsibility: Ambulance Tracking and System Reliability**

- Implemented real-time ambulance location coordination.
- Worked on browser-based GPS tracking and location updates.
- Developed Socket.IO event integration.
- Contributed to ambulance dispatch and assignment workflows.
- Integrated OSRM routing and navigation support.
- Performed API, integration, and unit testing.
- Validated system workflows, error handling, and demo reliability.

---

## 15. Acknowledgement

We sincerely thank our institution, faculty mentors, and everyone who supported us in developing RescueChain.

This project reflects our collaborative effort to explore how geospatial technologies, real-time communication, and capability-based decision support can improve emergency healthcare logistics and post-crash response coordination.

**Built with the goal of reducing emergency response delays and helping patients reach the right care at the right time.**

---

### RescueChain – Beyond the Nearest Hospital. Towards the Right Emergency Care.
