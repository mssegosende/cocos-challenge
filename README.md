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

Each test reloads `db/database.sql` into the test database (`localhost:5433`, `cocos_test`), so anything stored there is wiped. The connection is set in `tests/setup/test-env.ts`: the tests set `DATABASE_URL` themselves, so the value in `.env` is never used, and they refuse to run against any database other than `cocos_test`.

## Optional migrations

Two additive, reversible and idempotent migrations, written by hand:

- An index on `orders (userid, status)`: every order reads the user's `FILLED` and `NEW` orders to compute the balance.
- A `UNIQUE (instrumentid, date)` constraint on `marketdata`: one price per instrument and day, so the latest close is never ambiguous.

The API works the same without them: every test outside tests/migrations runs on the schema exactly as provided. The migrations only run against a local database: the runner refuses any `DATABASE_URL` whose host isn't `localhost` or `127.0.0.1`, or that overrides it with a `host` or `hostaddr` parameter, before connecting. They were never run against the database provided by Cocos.

They use the `DATABASE_URL` in `.env` (the local `db` service by default). Before adding the `UNIQUE`, this query must return 0 rows; the migration checks it too and stops if it doesn't:

```sql
SELECT instrumentid, date, count(*) FROM marketdata GROUP BY 1, 2 HAVING count(*) > 1;
```

macOS / Linux (zsh or bash):

```bash
docker compose exec db psql -U cocos -d cocos -c "SELECT instrumentid, date, count(*) FROM marketdata GROUP BY 1, 2 HAVING count(*) > 1;"
npm run migration:run
npm run migration:revert    # reverts the last one; run it twice to revert both
```

Windows (PowerShell):

```powershell
docker compose exec db psql -U cocos -d cocos -c "SELECT instrumentid, date, count(*) FROM marketdata GROUP BY 1, 2 HAVING count(*) > 1;"
npm run migration:run
npm run migration:revert    # reverts the last one; run it twice to revert both
```

TypeORM records what ran in a `migrations` table, created in the local database the first time.
