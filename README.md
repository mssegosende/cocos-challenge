# Cocos Challenge — Backend

REST API for the Cocos Capital backend challenge. Work in progress.

## Local infrastructure

Requires Docker Desktop.

macOS / Linux (zsh or bash):

```bash
cp pgadmin/servers.example.json pgadmin/servers.json
docker compose up -d
```

Windows (PowerShell):

```powershell
Copy-Item pgadmin\servers.example.json pgadmin\servers.json
docker compose up -d
```

`servers.json` works as copied: it registers the local test database in pgAdmin. Editing it is optional, only to also connect to the database provided by Cocos (set its host and username in the "Provided DB" entry).

- API database: `localhost:5434` (user `cocos`, password `cocos`, database `cocos`), seeded with `db/database.sql`
- Test database: `localhost:5433` (user `test`, password `test`, database `cocos_test`), seeded with `db/database.sql`
- pgAdmin: http://localhost:5050 (`admin@local.dev` / `admin`)

## Run the API

Requires Node.js `^20.19.0 || ^22.13.0 || >=24.11.0` and the local infrastructure running.

macOS / Linux (zsh or bash):

```bash
cp .env.example .env
npm ci
npm run dev
```

Windows (PowerShell):

```powershell
Copy-Item .env.example .env
npm ci
npm run dev
```

Check it from another terminal:

```bash
curl http://localhost:3000/api/health        # macOS / Linux
```

```powershell
curl.exe http://localhost:3000/api/health    # Windows
```

Expected: `{"status":"ok","db":"up"}`. If the database is unreachable, the endpoint returns `503` with `{"status":"error","db":"down"}`.

By default the API uses the local database. To use the database provided by Cocos instead, set its URL as `DATABASE_URL` in `.env`.
