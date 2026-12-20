# RescueChain — Database Setup & Migration Guide

> **Engine:** PostgreSQL with PostGIS  
> **Note:** Never use real patient data. All synthetic seed records carry `is_simulated = TRUE`.

---

## 1. Current Environment Status

On this Windows host:
- **PostgreSQL 18.4** is installed at `C:\Program Files\PostgreSQL\18\bin\psql.exe`.
- **PostGIS is NOT yet installed** in `C:\Program Files\PostgreSQL\18\share\extension\` (`postgis.control` missing).
- **Docker Desktop** is installed, but its daemon must be started before running containers.

---

## 2. Installing / Running PostGIS (Choose Option A or B)

### Option A — Install PostGIS into Local PostgreSQL 18 (Recommended for native Windows)
1. Open **Application Stack Builder** (installed with PostgreSQL 18).
2. Select your PostgreSQL 18 installation.
3. Under **Spatial Extensions**, select **PostGIS** and complete installation.
4. Create databases (using `psql`):
   ```powershell
   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -c "CREATE DATABASE rescuechain;"
   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U postgres -c "CREATE DATABASE rescuechain_test;"
   ```

### Option B — Run PostGIS via Docker Desktop
1. Launch **Docker Desktop** and wait until the Linux engine is running.
2. Start a local PostGIS container (development & test DBs):
   ```powershell
   docker run -d `
     --name rescuechain-postgis `
     -e POSTGRES_USER=rescuechain `
     -e POSTGRES_PASSWORD=CHANGE_ME_LOCAL_ONLY `
     -e POSTGRES_DB=rescuechain `
     -p 5433:5432 `
     postgis/postgis:17-3.5
   ```
   *(Port `5433` avoids colliding with native PostgreSQL 18 on `5432`.)*
3. Create the test database:
   ```powershell
   docker exec rescuechain-postgis psql -U rescuechain -d rescuechain -c "CREATE DATABASE rescuechain_test;"
   ```

---

## 3. Environment Configuration

Copy `backend/.env.example` to `backend/.env` and set your local connection string:

```env
DATABASE_URL=postgresql://rescuechain:CHANGE_ME_LOCAL_ONLY@localhost:5433/rescuechain
TEST_DATABASE_URL=postgresql://rescuechain:CHANGE_ME_LOCAL_ONLY@localhost:5433/rescuechain_test
```

Never commit `backend/.env`.

---

## 4. Migration, Rollback & Seed Commands

All commands run from `backend/` using `npm.cmd` (or `npm` if PowerShell script execution policy allows):

| Command | Purpose |
| :--- | :--- |
| `npm.cmd run db:migrate` | Apply all pending `*.up.sql` migrations in dependency order (1 transaction per file) |
| `npm.cmd run db:rollback` | Roll back the latest applied migration using its paired `*.down.sql` |
| `npm.cmd run db:rollback:all` | Roll back all applied migrations in reverse order *(dev/test only)* |
| `npm.cmd run db:status` | Display applied vs pending migration versions and checksums |
| `npm.cmd run db:seed` | Load clearly labelled **synthetic, non-PII** prototype data (idempotent) |
| `npm.cmd run db:reset` | Roll back all, re-apply migrations, and re-seed *(dev/test only; refuses `NODE_ENV=production`)* |

---

## 5. Verification Checklist (After PostGIS Is Available)

Run integration tests against `TEST_DATABASE_URL`:

```powershell
Set-Location backend
npm.cmd run test:db
```

Integration tests verify:
1. Full `up` migration execution (001 → 011), clean `down` rollback, and re-apply idempotency.
2. Foreign-key enforcement and `ON DELETE RESTRICT` protection on historical records.
3. Spatial GIST indexes and PostGIS `ST_DWithin` / `ST_Distance` nearby hospital searches using **`(longitude, latitude)`** order.
4. Separation of `hospital_capabilities` vs `hospital_readiness_verifications`.
5. Separation of `ambulance_current_locations` vs `ambulance_location_history`.
6. Partial unique indexes (no double-assignment, no duplicate active referral, single current clinical requirement).
7. Append-only immutability triggers (`prevent_modification()` blocks `UPDATE`/`DELETE` on audit logs, referral events, incident history, verifications, GPS history).
8. Transaction rollback integrity on simulated failures.
