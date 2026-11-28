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

## Run with Docker (recommended)

Requires Docker Desktop only: Node runs inside the image.

macOS / Linux (zsh or bash):

```bash
docker compose up -d --build api
docker compose ps api
curl http://localhost:3000/api/health
```

Windows (PowerShell):

```powershell
docker compose up -d --build api
docker compose ps api
curl.exe http://localhost:3000/api/health
```

Once `docker compose ps api` shows `healthy`, the health check returns `{"status":"ok","db":"up"}`.

The `api` service starts the `db` service first and waits until it's healthy. At startup it runs the migrations against `db`, the local database, and then listens on `localhost:3000`. The container applies all three migrations at startup, including the two optional ones. The container always uses `db`, whatever your `.env` says: its `DATABASE_URL` is written in `docker-compose.yml`. Stop `npm run dev` first if it's running, because both use port 3000.

`docker compose stop api` lets the requests in flight finish before the container exits; `docker compose down` removes the containers.

## Run with Node (development)

Requires Node.js `^20.19.0 || ^22.13.0 || >=24.11.0` and the local infrastructure running.

macOS / Linux (zsh or bash):

```bash
cp .env.example .env
npm ci
npm run migration:run
npm run dev
```

Windows (PowerShell):

```powershell
Copy-Item .env.example .env
npm ci
npm run migration:run
npm run dev
```

`npm run migration:run` creates the `idempotency_keys` table that placing orders needs (see [Migrations](#migrations)). Without it the API still starts, logs a warning, and answers `501` to new orders.

Check it from another terminal:

```bash
curl http://localhost:3000/api/health        # macOS / Linux
```

```powershell
curl.exe http://localhost:3000/api/health    # Windows
```

Expected: `{"status":"ok","db":"up"}`. If the database is unreachable, the endpoint returns `503` with `{"status":"error","db":"down"}`.

By default the API uses the local database. To use the database provided by Cocos instead, set its URL as `DATABASE_URL` in `.env`.

## Place an order

With the API running, buy 10 PAMP at the market price as user 1. Every order needs an `Idempotency-Key` header:

```bash
curl -i -X POST http://localhost:3000/api/v1/orders -H "Content-Type: application/json" -H "Idempotency-Key: order-pamp-001" -d '{"userId":1,"instrumentId":47,"side":"BUY","type":"MARKET","size":10}'        # macOS / Linux
```

```powershell
Invoke-WebRequest -Method Post -Uri http://localhost:3000/api/v1/orders -Headers @{ 'Idempotency-Key' = 'order-pamp-001' } -ContentType 'application/json' -Body '{"userId":1,"instrumentId":47,"side":"BUY","type":"MARKET","size":10}'    # Windows
```

On the fresh seed it returns `201` (the `datetime` is the moment you send it):

```json
{ "id": 12, "instrumentId": 47, "side": "BUY", "type": "MARKET", "size": 10, "price": "925.85", "status": "FILLED", "datetime": "2026-11-27T18:30:00.000Z" }
```

Running the same command again returns the same order, without buying again, plus the header `Idempotent-Replayed: true`. The same key with another body returns `422`; a request without the header, or with it twice, returns `400`. Use a new key (a UUID, for example) for each new order; a key expires after 24 hours. A valid request is always stored and answered with `201`, even when the balance or the market rejects it: then `status` is `REJECTED` with a `reason`. If the user's orders are busy for more than 2 seconds, the API answers `503` with `Retry-After: 1`.

## Search instruments

With the API running:

```bash
curl "http://localhost:3000/api/v1/instruments?q=banco"        # macOS / Linux
```

```powershell
curl.exe "http://localhost:3000/api/v1/instruments?q=banco"    # Windows
```

On the fresh seed (trimmed to two of the four results):

```json
[
  { "id": 22, "ticker": "BBAR", "name": "Banco Frances", "lastPrice": "1038.10", "dailyReturnPct": "-0.87" },
  { "id": 31, "ticker": "BMA", "name": "Banco Macro S.A.", "lastPrice": "1502.80", "dailyReturnPct": "-1.15" }
]
```

The search is partial and case-insensitive, by ticker or name, and returns stocks only (never ARS), ordered by ticker. The text is matched literally: `%`, `_` and `\` aren't wildcards. An empty or missing `q` returns all 65 stocks, without pagination. Instruments without market data (PGR, IRCP) come with `lastPrice` and `dailyReturnPct` as `null`.

## Get a portfolio

With the API running:

```bash
curl http://localhost:3000/api/v1/portfolio/1        # macOS / Linux
```

```powershell
curl.exe http://localhost:3000/api/v1/portfolio/1    # Windows
```

User 1 on the fresh seed (positions trimmed to one):

```json
{
  "totalValue": "889756.00",
  "availableCash": "627500.00",
  "positions": [
    {
      "instrumentId": 31,
      "ticker": "BMA",
      "name": "Banco Macro S.A.",
      "quantity": -10,
      "availableQuantity": -10,
      "avgPrice": "1540.00",
      "lastPrice": "1502.80",
      "marketValue": "-15028.00",
      "gain": null,
      "totalReturnPct": null,
      "dailyReturnPct": "-1.15"
    }
  ]
}
```

Money and percentages are strings with 2 decimals. The seed leaves user 1 with −10 BMA (bought 20, sold 30): the position is shown as it is, and its return is `null` rather than a made-up number.

## Cancel an order

With the API running, cancel user 1's LIMIT BUY of 50 LOMA (order 5 on the fresh seed):

```bash
curl -X POST http://localhost:3000/api/v1/orders/5/cancel -H "Content-Type: application/json" -d '{"userId":1}'        # macOS / Linux
```

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/v1/orders/5/cancel -ContentType 'application/json' -Body '{"userId":1}'    # Windows
```

```json
{ "id": 5, "instrumentId": 45, "side": "BUY", "type": "LIMIT", "size": 50, "price": "710.00", "status": "CANCELLED", "datetime": "2023-07-12T15:14:20.000Z" }
```

Only the owner's `NEW` orders can be cancelled, and cancelling releases what they reserved (user 1's available cash goes from 627,500.00 to 663,000.00). Repeating a cancel returns the order again with `200`; a `FILLED` or `REJECTED` order returns `409`, and an unknown order or another user's returns `404`. Cancelling shares the rate limit of placing orders: 20 requests per minute per IP.

## API docs

With the API running, Swagger UI is at http://localhost:3000/api/docs, and the raw spec (OpenAPI 3.1) at http://localhost:3000/api/docs/openapi.json.

The spec is generated from the same Zod schemas that validate the requests, so the docs can't drift from the validation. A test fails if a route has no operation in the spec, or an operation has no route, and the tests check real responses against their documented schemas.

## Logs

The API writes one JSON line per request to stdout:

```bash
docker compose logs -f api
```

```json
{"time":"2026-11-27T22:55:41.749Z","level":"info","msg":"request","requestId":"9f0e5706-f711-4a6d-827a-25292e08bfce","method":"POST","route":"/api/v1/orders","status":201,"durationMs":44}
```

- `route` is the route pattern (`/api/v1/portfolio/:userId`), never the URL, so ids and query strings stay out; it's `null` when no route matched.
- Bodies, headers and credentials are never logged. Errors are logged only by their code (`"code":"42P01"`), with the same `requestId`.
- Every response carries an `X-Request-Id` header. A client may send its own (1 to 64 letters, digits, `.`, `_` or `-`, sent once); otherwise the API generates a UUID.
- If the client disconnects before the answer, the line has `"aborted": true`, and `status` is `null` when no headers had been sent yet (only then is there no real status).
- A health check that answers `200` isn't logged: Docker calls it every 10 seconds. A failing or cut one is.

Startup, migrations and shutdown use the same format.

## Run the tests

Requires Docker Desktop and the dependencies installed (`npm ci`). The tests use only the test database.

macOS / Linux (zsh or bash):

```bash
docker compose up -d postgres-test
npm test
```

Windows (PowerShell):

```powershell
docker compose up -d postgres-test
npm test
```

Each test reloads `db/database.sql` into the test database (`localhost:5433`, `cocos_test`) and creates `idempotency_keys`, so anything stored there is wiped. The connection is set in `tests/setup/test-env.ts`: the tests set `DATABASE_URL` themselves, so the value in `.env` is never used, and they refuse to run against any database other than `cocos_test`.

## Migrations

Three additive, reversible and idempotent migrations, written by hand. One is required to place orders:

- The `idempotency_keys` table: one row per user and key, tied to the order it created, so a retried request never places a second order. Without it, `POST /api/v1/orders` answers `501` and stores nothing; everything else works.

Two are optional:

- An index on `orders (userid, status)`: every order reads the user's `FILLED` and `NEW` orders to compute the balance.
- A `UNIQUE (instrumentid, date)` constraint on `marketdata`: one price per instrument and day, so the latest close is never ambiguous.

Every test runs on the schema as provided plus `idempotency_keys`; the two optional migrations only run in tests/migrations. The runner refuses any `DATABASE_URL` whose host isn't `localhost` or `127.0.0.1`, or that overrides it with a `host` or `hostaddr` parameter, before connecting. To place orders against the database provided by Cocos, idempotency needs the `idempotency_keys` table there: run `npm run migration:run -- --allow-remote` against it only if it's yours. No migrations were run against the database provided by Cocos.

In Docker they apply on their own: the `api` container runs all three against `db` every time it starts, and does nothing when they're already applied. Outside Docker, they use the `DATABASE_URL` in `.env` (the local `db` service by default). Before adding the `UNIQUE`, this query must return 0 rows; the migration checks it too and stops if it doesn't:

```sql
SELECT instrumentid, date, count(*) FROM marketdata GROUP BY 1, 2 HAVING count(*) > 1;
```

macOS / Linux (zsh or bash):

```bash
docker compose exec db psql -U cocos -d cocos -c "SELECT instrumentid, date, count(*) FROM marketdata GROUP BY 1, 2 HAVING count(*) > 1;"
npm run migration:run
npm run migration:revert    # reverts the last one; run it three times to revert all
```

Windows (PowerShell):

```powershell
docker compose exec db psql -U cocos -d cocos -c "SELECT instrumentid, date, count(*) FROM marketdata GROUP BY 1, 2 HAVING count(*) > 1;"
npm run migration:run
npm run migration:revert    # reverts the last one; run it three times to revert all
```

Each revert undoes the newest migration. The first one removes `idempotency_keys`, so placing orders returns `501` until you run `npm run migration:run` again.

TypeORM records what ran in a `migrations` table, created in the local database the first time.
