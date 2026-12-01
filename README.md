# Cocos Challenge — Backend

[![CI](https://github.com/mssegosende/cocos-challenge/actions/workflows/ci.yml/badge.svg)](https://github.com/mssegosende/cocos-challenge/actions/workflows/ci.yml)

A REST API for the Cocos Capital backend challenge: place and cancel orders, search instruments and read a user's portfolio, on top of the provided Postgres schema and seed. Node.js 24 with Express 5, TypeScript, TypeORM, Zod and decimal.js; tested with Jest against a real Postgres.

- **Run it:** `docker compose up -d --build api`, then open the [Swagger UI](http://localhost:3000/api/docs) ([details](#with-docker-recommended)).
- **Safe to retry and to race:** every order needs an `Idempotency-Key`, and a per-user lock in the database (`SELECT … FOR UPDATE`) keeps two concurrent orders from spending the same cash.
- **Balances that scale:** an opt-in [balance snapshot](#balance-snapshot-optional) (off by default) adds up filled orders once instead of on every request.
- **Easy to follow:** one JSON log line per request with its id, searchable in [Grafana](#observability-optional) (opt-in).
- **Docs that can't drift:** the OpenAPI spec is generated from the same Zod schemas that validate the requests; the design decisions, with the options discarded and the tests that back them, are in [docs/DECISIONS.md](docs/DECISIONS.md).

## Contents

- [Quick start](#quick-start): [Docker](#with-docker-recommended) · [Node](#with-node-development) · [Your own database](#against-your-own-database) · [Smoke test](#smoke-test) · [Ports and services](#ports-and-services)
- [Endpoints](#endpoints) · [Try it](#try-it) · [Bruno collection](#bruno-collection) · [Errors and idempotency](#errors-and-idempotency)
- [Architecture](#architecture) · [Business rules and assumptions](#business-rules-and-assumptions) · [Data findings](#data-findings)
- [Tests and CI](#tests-and-ci) · [Logs](#logs) · [Observability (optional)](#observability-optional)
- [Migrations](#migrations) · [Balance snapshot (optional)](#balance-snapshot-optional) · [Reload the seed](#reload-the-seed)
- [Known limits](#known-limits) · [Future improvements](#future-improvements) · [How I worked with AI](#how-i-worked-with-ai)

The repo has the API (`src/`), its tests (`tests/`), the seed (`db/database.sql`), a Docker setup, a [Bruno](https://www.usebruno.com/) collection (`bruno/`) and the main design decisions ([docs/DECISIONS.md](docs/DECISIONS.md)).

## Quick start

### With Docker (recommended)

Requires Docker Desktop only: Node runs inside the image.

macOS / Linux (zsh or bash):

```bash
docker compose up -d --build api
docker compose ps api
```

Windows (PowerShell):

```powershell
docker compose up -d --build api
docker compose ps api
```

The `api` service starts `db` (a local Postgres loaded with the seed), waits until it's healthy, applies the migrations and listens on `localhost:3000`. Once `docker compose ps api` shows `healthy`, run the smoke test below.

The container always uses the local `db`, whatever your `.env` says: its `DATABASE_URL` is written in `docker-compose.yml`. `docker compose stop api` lets the requests in flight finish before the container exits; `docker compose down` removes the containers, and if you started the [observability](#observability-optional) services, `docker compose --profile observability down` removes those too.

### With Node (development)

Requires Node.js `^20.19.0 || ^22.13.0 || >=24.11.0` (`.nvmrc` has 24.22.3) and Docker for the database.

macOS / Linux (zsh or bash):

```bash
docker compose up -d db
cp .env.example .env
npm ci
npm run migration:run
npm run dev
```

Windows (PowerShell):

```powershell
docker compose up -d db
Copy-Item .env.example .env
npm ci
npm run migration:run
npm run dev
```

`npm run migration:run` creates the `idempotency_keys` table that placing orders needs. Without it the API still starts, logs a warning and answers `501` to new orders. Stop the Docker `api` service first if it's running: both use port 3000.

### Against your own database

The API works on the provided schema as is, except for one table: `POST /api/v1/orders` needs `idempotency_keys`, and without it answers `501` and stores nothing (everything else works). To use another Postgres, set its URL as `DATABASE_URL` in `.env` and run the migrations there with Node; the Docker `api` service always uses the local `db`. The runner refuses any non-local host unless you pass `--allow-remote`, so use it only for a database that is yours:

```bash
npm run migration:run -- --allow-remote
```

The runner applies the required migration, `idempotency_keys`, first, and then the three optional ones, which the API doesn't need: the index on `orders (userid, status)`, the `UNIQUE (instrumentid, date)` on `marketdata`, and the [balance snapshot](#balance-snapshot-optional) tables. The snapshot tables stay unused unless `BALANCE_SNAPSHOT=enabled`, which a database other people also write to should never have. An optional migration that fails doesn't block the required one: for example, if `marketdata` has duplicated `(instrumentid, date)` rows, the `UNIQUE` is skipped with a warning that includes the query to find them, the runner still exits 0, and placing orders works.

### Smoke test

macOS / Linux:

```bash
curl http://localhost:3000/api/health
```

Windows:

```powershell
curl.exe http://localhost:3000/api/health
```

Expected: `{"status":"ok","db":"up"}` (`503` with `{"status":"error","db":"down"}` if the database is unreachable). Then open http://localhost:3000/api/docs for the interactive docs.

### Ports and services

| Service | Address | What it is |
|---|---|---|
| `api` | http://localhost:3000/api/docs | The API (Docker) and its docs; `npm run dev` uses the same port |
| `db` | `localhost:5434` (user `cocos`, password `cocos`, database `cocos`) | The API's database, loaded with `db/database.sql` |
| `postgres-test` | `localhost:5433` (user `test`, password `test`, database `cocos_test`) | The tests' database, reloaded before each test |
| `pgadmin` | http://localhost:5050 (`admin@local.dev` / `admin`) | Optional: browse both databases |
| `grafana` | http://localhost:3002 (anonymous viewer, no login) | Optional, `observability` profile: dashboard over the API's logs ([Observability](#observability-optional)) |
| `loki` | `localhost:3100` | Optional, `observability` profile: stores the API's logs. It has no UI: Grafana reads it |

Every port listens on `127.0.0.1` only. These are local, throwaway credentials. If a port is already in use, stop what uses it, or change the host side of that mapping in `docker-compose.yml` (the port right after `127.0.0.1:`, for example `127.0.0.1:5435:5432` for `db`).

To start pgAdmin too, copy its server list first (it works as copied):

```bash
cp pgadmin/servers.example.json pgadmin/servers.json        # macOS / Linux
docker compose up -d
```

```powershell
Copy-Item pgadmin\servers.example.json pgadmin\servers.json    # Windows
docker compose up -d
```

To use the database provided by Cocos, or any other, see [Against your own database](#against-your-own-database).

## Endpoints

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/health` | The API and its database are up |
| `GET` | `/api/v1/instruments?q=` | Search stocks by ticker or name, with the latest price and daily return |
| `GET` | `/api/v1/portfolio/{userId}` | Total value, available cash and positions |
| `POST` | `/api/v1/orders` | Place a MARKET or LIMIT order (requires `Idempotency-Key`) |
| `POST` | `/api/v1/orders/{id}/cancel` | Cancel one of the user's `NEW` orders |

Swagger UI at http://localhost:3000/api/docs is the source of truth: request and response schemas, every status, the headers and examples. The raw spec (OpenAPI 3.1) is at http://localhost:3000/api/docs/openapi.json; Postman and Insomnia can import that URL.

The spec is generated from the same Zod schemas that validate the requests, so the docs can't drift from the validation. A test fails if a route has no operation in the spec or an operation has no route, and the tests check real responses against their documented schemas.

## Try it

All numbers below come from the fresh seed. Money and percentages travel as strings with 2 decimals.

**Place an order.** Buy 10 PAMP at the market price as user 1:

```bash
curl -i -X POST http://localhost:3000/api/v1/orders -H "Content-Type: application/json" -H "Idempotency-Key: order-pamp-001" -d '{"userId":1,"instrumentId":47,"side":"BUY","type":"MARKET","size":10}'        # macOS / Linux
```

```powershell
Invoke-WebRequest -UseBasicParsing -Method Post -Uri http://localhost:3000/api/v1/orders -Headers @{ 'Idempotency-Key' = 'order-pamp-001' } -ContentType 'application/json' -Body '{"userId":1,"instrumentId":47,"side":"BUY","type":"MARKET","size":10}'    # Windows
```

`201` (the `datetime` is the moment you send it):

```json
{ "id": 12, "instrumentId": 47, "side": "BUY", "type": "MARKET", "size": 10, "price": "925.85", "status": "FILLED", "datetime": "2026-11-30T00:19:13.346Z" }
```

Sending the same command again returns the same order with `Idempotent-Replayed: true`, and buys nothing.

**Search.** `curl "http://localhost:3000/api/v1/instruments?q=banco"` (`curl.exe` on Windows) returns BBAR, BHIP, BMA and BPAT, for example:

```json
{ "id": 31, "ticker": "BMA", "name": "Banco Macro S.A.", "lastPrice": "1502.80", "dailyReturnPct": "-1.15" }
```

The search is partial and case-insensitive, by ticker or name, stocks only (never ARS), ordered by ticker; `%`, `_` and `\` are matched literally. An empty `q` returns all 65 stocks. PGR and IRCP have no market data: `lastPrice` and `dailyReturnPct` are `null`.

**Portfolio.** `curl http://localhost:3000/api/v1/portfolio/1` returns `"totalValue": "889756.00"` and `"availableCash": "627500.00"`, with three positions:

| Position | Quantity | Avg price | Last price | Value | Gain | Total return | Daily return |
|---|---|---|---|---|---|---|---|
| BMA | −10 | 1540.00 | 1502.80 | −15028.00 | `null` | `null` | −1.15 |
| METR | 500 | 250.00 | 229.50 | 114750.00 | −10250.00 | −8.20 | −1.08 |
| PAMP | 40 | 930.00 | 925.85 | 37034.00 | −166.00 | −0.45 | 0.44 |

**Cancel.** Order 5 is user 1's LIMIT BUY of 50 LOMA at 710.00, waiting as `NEW`:

```bash
curl -X POST http://localhost:3000/api/v1/orders/5/cancel -H "Content-Type: application/json" -d '{"userId":1}'        # macOS / Linux
```

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/v1/orders/5/cancel -ContentType 'application/json' -Body '{"userId":1}'    # Windows
```

```json
{ "id": 5, "instrumentId": 45, "side": "BUY", "type": "LIMIT", "size": 50, "price": "710.00", "status": "CANCELLED", "datetime": "2023-07-12T15:14:20.000Z" }
```

On the fresh seed, cancelling it releases its 35,500.00: user 1's available cash goes from 627,500.00 to 663,000.00.

### Bruno collection

Open the `bruno/` folder in the Bruno app and pick the `local` environment. It has one request per endpoint plus the error cases worth trying (400, 404, 409, 422), each with the status it expects. Order requests send a new `Idempotency-Key` each time; "Replay (send twice)" uses a fixed one on purpose. The collection creates and cancels orders, so reload the seed afterwards if you want the numbers above again (see [Reload the seed](#reload-the-seed)).

## Errors and idempotency

- **An invalid request is a `400`, and nothing is stored.** The body says which fields failed: `{ "error": "Invalid request", "fields": [{ "field", "message" }] }`.
- **A valid request that the balance or the market doesn't allow is stored as `REJECTED` and answered with `201`**, plus a `reason`: `INSUFFICIENT_CASH`, `INSUFFICIENT_SHARES`, `NO_MARKET_PRICE` or `ZERO_SHARES`.
- **Unknown user, instrument or order: `404`.** Another user's order is a `404` too, so ids can't be probed.
- **Every order needs an `Idempotency-Key`** (1 to 255 printable ASCII characters). The same key and request return the original order with `Idempotent-Replayed: true`; the same key with another request is a `422`. Keys expire after 24 hours. Without the `idempotency_keys` table, placing orders answers `501`.
- **Cancelling** a `FILLED` or `REJECTED` order is a `409`; repeating a cancel returns the order again with `200`.
- **Placing and cancelling share a rate limit** of 20 requests per minute per IP (`429`). If a user's orders are busy for more than 2 seconds, the API answers `503` with `Retry-After: 1`.

## Architecture

```
  presentation/       Express routes, Zod schemas, controllers, error handler, request logging, API docs
        │
        ▼
  domain/             use cases (PlaceOrder, CancelOrder, GetPortfolio, SearchInstruments),
                      pure rules (balance, prices, returns, idempotency), ports (store interfaces)
        ▲
        │ implements the ports
  infrastructure/     TypeORM stores: the SQL, the user lock, the timeouts, the idempotency table
```

The domain imports only itself, `decimal.js` and Node built-ins; a test fails if it imports TypeORM, Express or anything else.

A `POST /api/v1/orders` goes through: request logging (request id) → `express.json` (10 kb) → rate limit → the controller (Idempotency-Key and the Zod schema; a failure is a `400`) → `PlaceOrder` (user and instrument, price, amount to shares) → the store's transaction (lock the user, look up the key, compute the balance, store the order and the key) → `201`.

Where each rule lives:

| Rule | Where |
|---|---|
| Balance from `FILLED` orders; `NEW` LIMIT orders reserve | `src/domain/balance.ts` |
| Balance snapshot: add up `FILLED` orders once, advance it with each order | `src/domain/balance.ts` (`foldFilled`), `src/infrastructure/typeorm-order-store.ts` |
| Price, amount to shares, enough balance | `src/domain/order-rules.ts` |
| `REJECTED` (stored) vs. `400` (not stored) | `src/domain/use-cases/place-order.ts`, `src/presentation/orders/place-order.schema.ts` |
| One lock per user, timeouts | `src/infrastructure/typeorm-order-store.ts` |
| Idempotency: request hash, expiry | `src/domain/idempotency.ts`, `src/domain/use-cases/place-order.ts` |
| Cancel only the owner's `NEW` orders | `src/domain/use-cases/cancel-order.ts`, `src/infrastructure/typeorm-order-store.ts` |
| Average price, returns, `null` for inconsistent positions | `src/domain/portfolio.ts`, `src/domain/returns.ts` |
| Latest price | `src/infrastructure/latest-prices.ts` |
| Stocks-only search, literal matching | `src/infrastructure/typeorm-instrument-store.ts` |

## Business rules and assumptions

The IDs are the ones the test names use.

- **S-s1** Cash = `FILLED` orders of all four sides at each order's own price (CASH_IN +, CASH_OUT −, BUY −, SELL +). `NEW` only reserves; `REJECTED` and `CANCELLED` never count.
- **S-s2** A LIMIT BUY in `NEW` reserves cash; a LIMIT SELL in `NEW` reserves shares. Available = total − reserved.
- **S-s3** No balances table: `orders` is the only source of truth.
- **S-s4** Average price = weighted average of `FILLED` buys; sells don't change it.
- **O1 · S3** The API accepts BUY and SELL, MARKET and LIMIT. CASH_IN and CASH_OUT through the API are a `400` for now.
- **O2 · O-s1 · O-s2** Exactly one of `size` or `amount`. Amount → shares: `floor(amount / price)`, at the latest close for MARKET and the limit price for LIMIT. Zero shares → `REJECTED`.
- **O3 · O4** MARKET → `FILLED` at the latest close. LIMIT → `NEW` at the price sent. `price` is required for LIMIT and not allowed for MARKET.
- **O5** A BUY without enough available cash, or a SELL without enough available shares → `REJECTED`.
- **O-s3** A MARKET order on an instrument without market data → `REJECTED`.
- **O-s4** BUY and SELL only on stocks (`ACCIONES`); on ARS (`MONEDA`) → `400`.
- **O-s5** Two concurrent orders from the same user can't spend the same cash or shares.
- **U-s1** Unknown user or instrument → `404`.
- **O6** Only the owner's `NEW` orders can be cancelled; `FILLED` or `REJECTED` → `409`.
- **P-s1 · P-s3** `totalReturnPct = (close / avgPrice − 1) × 100`; `dailyReturnPct = (close / previousclose − 1) × 100`.
- **P-s2** Total value = full cash + the value of every position (reserved cash still counts).
- **P-s4** Inconsistent seed positions are shown as they are, with `gain` and `totalReturnPct` as `null`, never 0.
- **I-s1 · I-s2 · I-s3** ARS is worth 1. The search is partial and case-insensitive, by ticker or name, without ARS; an empty query returns everything.

Assumptions: there is no authentication, so `userId` comes in the request; the market isn't simulated, so LIMIT orders stay `NEW` until they're cancelled.

## Data findings

What the seed showed, and what was done with each:

- **User 1 holds −10 BMA** (bought 20, sold 30). Shown as is, with `gain` and `totalReturnPct` as `null` rather than a made-up number; the total value still adds up.
- **PGR and IRCP have no market data.** They appear in the search with `null` prices; a MARKET order on them is `REJECTED` (`NO_MARKET_PRICE`), while a LIMIT order is accepted as `NEW`.
- **The prices table has `date`, not `datetime`** as the statement says. The API maps `date`.
- **BBAR's `previousclose` on 14/07 doesn't match its `close` on 13/07.** The daily return uses the `previousclose` column, as the statement says.
- **Column names are lowercase** (`instrumentid`, `userid`, `previousclose`) and no column is `NOT NULL`. Every column is mapped by name, and every value is treated as possibly `null`.

## Tests and CI

Requires Docker and `npm ci`. The tests use only the test database: each one reloads `db/database.sql` into `cocos_test` (and creates `idempotency_keys`), and they refuse to run against any other database. They set their own `DATABASE_URL`, so `.env` is never used.

macOS / Linux:

```bash
docker compose up -d postgres-test
npm test
```

Windows:

```powershell
docker compose up -d postgres-test
npm test
```

`npm run lint` and `npm run format:check` run ESLint (with types) and Prettier. Commits go through Husky: lint and format of the staged files, and a check that the message starts with `NN: `.

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs on every push: `npm ci --engine-strict` on the Node version in `.nvmrc`, lint, format check, build, the tests with a coverage threshold against a Postgres service container, the API suites (`tests/orders`, `tests/portfolio`) again with `BALANCE_SNAPSHOT=enabled`, `npm audit`, and a checksum-verified gitleaks scan over the whole history.

To run that second pass locally:

```bash
BALANCE_SNAPSHOT=enabled npm test -- tests/orders tests/portfolio            # macOS / Linux
```

```powershell
$env:BALANCE_SNAPSHOT = 'enabled'; npm test -- tests/orders tests/portfolio; Remove-Item Env:BALANCE_SNAPSHOT    # Windows
```

## Logs

The API writes one JSON line per request to stdout (`docker compose logs -f api`):

```json
{"time":"2026-11-30T00:19:13.356Z","level":"info","msg":"request","requestId":"9f6dfda8-468c-4664-9de0-e96e4e81334b","method":"POST","route":"/api/v1/orders","status":201,"durationMs":24.4}
```

- `route` is the route pattern (`/api/v1/portfolio/:userId`), never the URL, so ids and query strings stay out; it's `null` when no route matched.
- Bodies, headers and credentials are never logged. Errors are logged only by their code (`"code":"42P01"`), with the same `requestId`.
- Every response carries `X-Request-Id`. A client may send its own (1 to 64 letters, digits, `.`, `_` or `-`, sent once); otherwise the API generates a UUID.
- If the client disconnects before the answer, the line has `"aborted": true`, and `status` is `null` when no headers had been sent yet.
- A health check that answers `200` isn't logged (Docker calls it every 10 seconds); a failing or cut one is.

Startup, migrations and shutdown use the same format. To search them in Grafana, see [Observability](#observability-optional).

## Observability (optional)

Grafana shows the `api` container's JSON logs. Its four services start only with the `observability` profile, so a plain `docker compose up` neither pulls nor starts them. This starts those four and nothing else (not pgAdmin or the tests' database), with `api` running as in the [quick start](#with-docker-recommended). The same command works on macOS, Linux and Windows:

```bash
docker compose --profile observability up -d docker-proxy alloy loki grafana
```

Then open http://localhost:3002. It opens as an anonymous viewer, with no login, on the **API requests** dashboard (last 15 minutes, refreshed every 10 seconds):

- **Requests by status** and **Requests by route**: requests per interval, from the `status` and `route` fields; a request that matched no route shows as `no route`.
- **p95 duration by route**: the 95th percentile of `durationMs`.
- **Log lines**: the raw lines. Type an id in **Request id** to see only that request, and any error logged with it.

![The API requests dashboard in Grafana](docs/grafana-dashboard.png)
*Requests by status and by route, p95 duration by route, and the log lines, filtered by request id when one is typed.*

Send a request with your own id to find it:

```bash
curl -H "X-Request-Id: my-test-1" "http://localhost:3000/api/v1/instruments?q=pamp"        # macOS / Linux
```

```powershell
curl.exe -H "X-Request-Id: my-test-1" "http://localhost:3000/api/v1/instruments?q=pamp"    # Windows
```

A health check that answers `200` isn't logged, so it never shows up. Loki keeps no volume: the logs go away with its container.

How it's wired: [Grafana Alloy](https://grafana.com/docs/alloy/latest/) reads the `api` container's output and sends it to Loki, and Grafana reads Loki. Promtail, the older collector, reached end of life on March 2, 2026, according to [Grafana's migration guide](https://grafana.com/docs/alloy/latest/set-up/migrate/from-promtail/).

- **Alloy never touches the Docker socket.** It goes through a socket proxy that only answers `GET` on containers and their logs, on a network nothing else is on; the proxy publishes no port.
- **No credentials:** Grafana has no login, and basic auth is off, so the default admin can't be used through its HTTP API either.
- **Images:** every image is pinned by version and digest and has arm64 builds.
- **No telemetry:** usage reporting is off in Grafana, Loki and Alloy.

**License:** `observability/docker-proxy/haproxy.cfg` is the proxy image's own rules file with one rule added. It's GPL-3.0, like the image it comes from, and its [LICENSE](observability/docker-proxy/LICENSE) is next to it. It's a config file the proxy reads, not code linked into the API, and it's the only GPL-3.0 file in the repo.

**Limits:**
- Alloy reads the `api` container by its name (`<project>-api-1`), so scaling or renaming the service stops the collection.
- The proxy still lets anyone on its network read container stats (CPU, memory, network usage) and inspect containers, including other projects' environment variables.

To stop only these four (the API and the databases keep running):

```bash
docker compose --profile observability stop alloy docker-proxy loki grafana
```

## Migrations

Four hand-written migrations, all additive, reversible and idempotent:

- **Required to place orders:** the `idempotency_keys` table, one row per user and key, tied to the order it created.
- **Optional:**
  - an index on `orders (userid, status)`, which every balance query uses;
  - `UNIQUE (instrumentid, date)` on `marketdata`, so the latest close is never ambiguous. Before adding it, the migration checks there are no duplicates; if there are, it's skipped with a warning and the query that finds them;
  - the `balance_snapshots` and `position_snapshots` tables, used only with `BALANCE_SNAPSHOT=enabled` (see [Balance snapshot](#balance-snapshot-optional)).

The runner applies the required one first and then each optional one on its own, so a failing optional migration never blocks `idempotency_keys`: the runner logs a warning and still exits 0. In Docker the `api` container runs them against `db` every time it starts and does nothing when they're already applied. With Node:

```bash
npm run migration:run
npm run migration:revert    # undoes the one applied last; four times to undo all
```

A revert undoes the migration that ran last (TypeORM goes by the order they ran). On a database migrated by this runner that's an optional one; once `idempotency_keys` is reverted, placing orders returns `501` until the next `migration:run`. TypeORM records what ran in a `migrations` table of the local database.

The runner only works against a local database: it refuses any `DATABASE_URL` whose host isn't `localhost`, `127.0.0.1` or `db`, or that overrides it with a `host` or `hostaddr` parameter, before it connects. `--allow-remote` lifts that check, on purpose, for a database that is yours. No migrations were run against the database provided by Cocos.

## Balance snapshot (optional)

Without it, every order and every portfolio read loads all the user's `FILLED` and `NEW` orders and adds them up. With it, a `FILLED` order is added up once:

- **What's stored:** per user, the cash and the positions (quantity, shares bought and their value, for the average price) of every `FILLED` order up to a cutoff order id. `orders` stays the only source of truth (S-s3): the snapshot is a cache of it that can be dropped at any time.
- **How a balance is computed:** the snapshot, plus the `FILLED` orders after its cutoff, plus every `NEW` order. `NEW` orders are always read in full, because a cancel can change them.
- **When it moves:** in the same transaction as each order, under the same user lock, never after the response. Cancelling a `NEW` order never touches it.

It's off by default and turned on with `BALANCE_SNAPSHOT=enabled`. The Docker `api` service turns it on, because its `db` is written only by this API.

**Turn it on only where this API is the only writer of orders.** The cutoff assumes that every order of a user below it is already committed and counted. Another system writing orders can break that: one that commits an order with a lower id after the snapshot moved past it, or that turns a `NEW` order into `FILLED`. That order would then never be counted. For the same reason, leave it off against a shared database such as the one provided by Cocos.

Turning it off and on again is safe. While it's off the cutoff doesn't move, and every order placed meanwhile gets a higher id, so it's counted when it's back on. If its tables are missing, the API logs a warning at startup and uses the full history; if they're dropped while it runs, it switches to the full history on the next request.

The tests check that both ways give the same balances. In the domain, 200 generated order sequences are compared at every cut, first and last included, with buys, sells, cash in and out, `NEW`, `REJECTED` and `CANCELLED` orders, positions sold out and bought again, and negative positions like BMA's. Against the test database, every seed user's portfolio is compared after a sequence of real orders, under concurrency, and with the snapshot turned off and on again.

## Reload the seed

To get the local database back to the seed (and the numbers above), remove the `db` container with its data and start it again; then restart `api` so it applies the migrations:

```bash
docker compose rm -sfv db
docker compose up -d --wait db
docker compose restart api
```

The same commands work in PowerShell. `--wait` holds until `db` is healthy: without it, `api` restarts while Postgres is still loading the seed, its migrations can't connect, and the container exits. This only touches the local `db`, never `postgres-test` or pgAdmin.

## Known limits

- **No authentication, on purpose.** `userId` comes in the request; in production it would come from a token (for example a JWT), and a user could only act on their own orders.
- **LIMIT orders stay `NEW`.** The statement doesn't ask to simulate the market, so nothing fills them; they only change when they're cancelled.
- **Migrations only on a local database, or one that is yours** (`--allow-remote`). Placing orders against another database needs its `idempotency_keys` table.
- **Balances read every `NEW` order, and every `FILLED` one when the snapshot is off.** By default, every order (inside the user's lock) and every portfolio read loads all the user's `FILLED` and `NEW` orders and sums them: instant on the seed, but it grows with each user's history. The [balance snapshot](#balance-snapshot-optional) removes the `FILLED` part, only where this API is the only writer of orders; open LIMIT orders are still read in full.

## Future improvements

- Authentication (JWT), with the user taken from the token instead of the request.
- Cleanup of expired idempotency keys (today a key older than 24 hours is taken over by the next order that uses it).
- Balances at scale, beyond the snapshot: add up the `NEW` orders in SQL instead of loading them; and, if LIMIT orders are ever filled, have that fill advance the snapshot in the same transaction, under the user lock.
- A front end to place orders and follow the portfolio.

## How I worked with AI

Built with Claude Code under a written method: one commit at a time, each one proposed, reviewed and approved before any code was written, verified with real output (build, tests, deliberate breaks), and staged and committed by hand. Some cases where review corrected the AI:

- **A CI-only deadlock.** The test passed 30 times out of 30 locally. Review required reproducing it before any fix (30 out of 30 with a temporary delay), fixing it by waiting for an observable event instead of a sleep, and asserting that the spy actually caught the call: the proposed fix didn't check it, so it could have waited for nothing and still passed.
- **A false `200`.** The log line of a cut request was supposed to say it was aborted. Review asked whether that was really implemented and tested; the test showed the line said `status: 200`, a default that was never sent. It's now `null` when no headers went out.
- **An unverified claim in a comment.** A comment justified a CSP change with a browser bug nobody had checked. Review had it rewritten with a reason that holds on its own.
- **The Docker socket and Grafana's default admin.** The first Grafana proposal mounted the Docker socket read-only, while noting that `:ro` doesn't limit what can be done through it, and only hid Grafana's login form. Review asked for a socket proxy instead, and pointed out that a hidden form still leaves basic auth open with `admin:admin`. Alloy now goes through the proxy and basic auth is off; turning it back on lets `admin:admin` in, which proves that setting is what keeps it out.
