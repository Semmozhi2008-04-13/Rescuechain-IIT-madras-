# RescueChain

Real-time emergency coordination platform connecting ambulances, hospitals, and control rooms.

## Tech Stack

- **Backend**: Node.js (>= 20), Express, TypeScript, Socket.IO, Zod, Pino, PostgreSQL + PostGIS (`pg`), OSRM routing integration
- **Frontend**: Next.js 15 (App Router), React 18, TypeScript, Tailwind CSS, Chakra UI, Leaflet / React-Leaflet, Socket.IO Client, Axios, React Hook Form + Zod

## Repository Structure

```text
Rescue chain/
├── backend/                  # Express + TypeScript modular monolith API & Socket.IO server
│   ├── migrations/           # Ordered PostgreSQL + PostGIS SQL migrations (up/down)
│   ├── seeds/                # Synthetic prototype seed data
│   ├── src/
│   │   ├── config/           # Environment validation, CORS, logger
│   │   ├── db/               # Connection pool & migration runner
│   │   ├── integrations/     # OSRM routing client
│   │   ├── middleware/       # Auth, RBAC, rate limiting, validation, error handling
│   │   ├── modules/          # Domain modules: ambulances, audit, auth, clinical-requirements,
│   │   │                     #   health, hospitals, incidents, recommendations, referrals,
│   │   │                     #   routing, users, verifications
│   │   ├── realtime/         # Socket.IO server & live location events
│   │   ├── app.ts
│   │   └── server.ts
│   └── tests/                # Vitest unit & PostGIS integration tests
└── frontend/                 # Next.js App Router web application
    └── src/
        ├── app/              # Role routes: /admin, /ambulance, /control-room,
        │                     #   /coordination, /hospital, /login
        ├── components/       # Auth context, protected shell, shared UI states
        ├── features/         # Dashboards & live Leaflet GPS tracking views
        └── lib/              # API client, typed service contracts, Socket.IO client
```

## Prerequisites

- **Node.js** `>= 20` and `npm`
- **PostgreSQL 18** with **PostGIS** extension enabled
- *(Optional)* **OSRM** routing server (defaults to `http://localhost:5000`)

## Setup

### 1. Backend

```bash
cd backend
cp .env.example .env
# Edit .env with your local PostgreSQL credentials and random JWT secrets

npm install
npm run db:migrate
npm run db:seed
npm run dev
```

The backend runs on `http://localhost:4000` by default (health check: `GET /api/v1/health`).

### 2. Frontend

```bash
cd frontend
cp .env.example .env.local
# Confirm NEXT_PUBLIC_API_BASE_URL and NEXT_PUBLIC_SOCKET_URL match your backend

npm install
npm run dev
```

The frontend runs on `http://localhost:3000`.

## Useful Scripts

### Backend (`backend/`)

| Command | Description |
| --- | --- |
| `npm run dev` | Start dev server with `tsx watch` |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run compiled server (`dist/server.js`) |
| `npm run typecheck` | Type-check without emitting |
| `npm run lint` | Run ESLint on `src` and `tests` |
| `npm test` | Run Vitest test suite |
| `npm run test:db` | Run PostGIS integration tests |
| `npm run db:status` | Check migration status |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:rollback` | Roll back the latest migration |
| `npm run db:seed` | Load synthetic prototype seed data |

### Frontend (`frontend/`)

| Command | Description |
| --- | --- |
| `npm run dev` | Start Next.js dev server on port `3000` |
| `npm run build` | Build production bundle |
| `npm start` | Start production server on port `3000` |
| `npm run typecheck` | Type-check without emitting |
| `npm run lint` | Run Next.js ESLint checks |
