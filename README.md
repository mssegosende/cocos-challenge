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

- Seeded test database: `localhost:5433` (user `test`, password `test`, database `cocos_test`)
- pgAdmin: http://localhost:5050 (`admin@local.dev` / `admin`)
