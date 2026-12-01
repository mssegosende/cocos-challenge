# Decisions

The main decisions behind this API, grouped by area. Each one says what was chosen, why, two options that were discarded, and the test that holds it in place.

## Stack

**Express, not NestJS.**
Chosen: Express 5, with the layers, the dependency wiring and the error handling written in the codebase.
Why: the statement allows either; with Express the architecture is visible in the code instead of being resolved by the framework's conventions.
Discarded: NestJS, which would resolve the layering, the dependency injection and the error handling through its own conventions instead of the code; Fastify, because speed isn't the bottleneck (the per-user database lock is), and Zod already validates the requests and generates the spec, so Fastify's JSON Schema validation would be a second source of truth.

## Data

**The provided schema as is, plus one table.**
Chosen: the API reads and writes the four provided tables without changing them. Placing orders also needs `idempotency_keys`, created by a hand-written migration; without it, `POST /api/v1/orders` answers `501` and stores nothing, and everything else works.
Why: the database may be shared, and a retried order must not spend twice.
Discarded: altering the provided tables (`NOT NULL`, `CHECK`), which could break whoever else uses them; keeping idempotency in memory, which is lost on restart and doesn't work with several instances.
Test: `tests/orders/idempotency.test.ts` (501 without the table, checked at startup and when it disappears at runtime).

**Two optional migrations: an index and a `UNIQUE`.**
Chosen: an index on `orders (userid, status)` and `UNIQUE (instrumentid, date)` on `marketdata`. Hand-written, additive, reversible and idempotent; the `UNIQUE` checks for duplicates first and fails with a clear message if there are any. The runner applies the required `idempotency_keys` first and each optional migration on its own, so a failing optional one is logged as a warning, the runner exits 0, and it never blocks the required table.
Why: every order reads the user's `FILLED` and `NEW` orders, and one price per instrument and day keeps "the latest close" unambiguous. Neither is needed to place orders, so neither may stop the migration that is.
Discarded: `migration:generate`, which proposes dropping and recreating columns against this schema; no migrations at all, which leaves the latest price ambiguous if a duplicate row ever appears.
Test: `tests/migrations/optional-migrations.test.ts` (with a duplicated price, `idempotency_keys` is created and the `UNIQUE` reported; it fails with the old single pass).

**Migrations only against a local database.**
Chosen: the runner refuses any `DATABASE_URL` whose host isn't `localhost`, `127.0.0.1` or `db` (the compose service), or that overrides it with a `host` or `hostaddr` parameter, before it creates any connection. `--allow-remote` lifts the check on purpose.
Why: a forgotten `.env` must not be enough to migrate someone else's database.
Discarded: trusting the README, which a stale `.env` defeats; checking `current_database()` after connecting, which has already reached the other database by then.
Test: `tests/migrations/optional-migrations.test.ts` (a non-local host, `?host=` and `?hostaddr=` never reach the data source).

**Timestamps in UTC.**
Chosen: `orders.datetime` is a `TIMESTAMP` without time zone, so `pg` is told to write and read it as UTC.
Why: otherwise the stored time depends on the time zone of the machine running Node (UTC in Docker, local time on a laptop).
Discarded: `TIMESTAMPTZ`, which means changing the provided schema; converting by hand in each query, which is easy to forget.
Test: `tests/orders/place-order.test.ts` (the stored time matches the response).

**Money as `Decimal`, and as strings with 2 decimals in JSON.**
Chosen: `NUMERIC` columns go through `decimal.js`; prices and amounts travel as strings.
Why: a JavaScript number is a float, and `0.1 + 0.2` isn't `0.3`.
Discarded: `number` with rounding at the end, which still adds float errors along the way; integer cents in the database, which means changing the schema.
Test: `tests/unit/balance.test.ts`, `tests/portfolio/get-portfolio.test.ts`.

## Orders

**Balances from the order history.**
Chosen: every order (inside the user's lock) and every portfolio read loads all the user's `FILLED` and `NEW` orders and computes the balance from them: cash is the sum of `FILLED` orders at their own price, a `NEW` LIMIT BUY reserves cash and a `NEW` LIMIT SELL reserves shares, and available = total − reserved. No balances table.
Why: the schema is used as given; `orders` is the single source of truth the statement defines, and a second table could disagree with it; and nothing changes for anyone else using the same database.
Discarded: a balances or portfolio table, which needs a schema change and its own consistency with `orders`; not reserving for `NEW` orders, which lets the same cash be spent twice.
What changes at scale: loading every order grows with each user's history. The opt-in balance snapshot below removes the `FILLED` part.
Test: `tests/unit/balance.test.ts`, `tests/portfolio/get-portfolio.test.ts` (user 1: 627,500.00 available out of 753,000.00).

**A balance snapshot of `FILLED` orders, opt-in at runtime.**
Chosen:
- **What's stored:** per user, the cash and the positions (quantity, shares bought and their value) of every `FILLED` order up to a cutoff order id, in two tables from an optional migration.
- **How a balance is computed:** the snapshot, plus the `FILLED` orders after the cutoff, plus every `NEW` order.
- **When it moves:** in the order's transaction, under the user lock, up to the id of the order just saved.
- **Reads:** a portfolio read takes the snapshot and the later orders in one `REPEATABLE READ` transaction.
- **Opt-in:** it's on only with `BALANCE_SNAPSHOT=enabled`; off, the tables are never read or written. Compose turns it on for the local `db`.
- **Fallback:** missing tables, at startup or while running, mean the full history.

The domain only gained a `Ledger` (an opening total plus the remaining orders) and one pure function, `foldFilled`, which both ways use.
Why:
- **Why it's safe to store:** a `FILLED` order never changes, so it can be added up once, while a `NEW` one can still be cancelled.
- **Why the cutoff holds:** under the user lock, every earlier order of that user is already committed.
- **Why it's opt-in:** that guarantee only holds if this API is the only writer of orders. Someone else's order committed with a lower id after the cutoff moved, or a `NEW` order filled elsewhere, would never be counted, and other people may be writing to the provided database. So it's opt-in, and off against a shared database.
- **Why toggling is safe:** while off the cutoff doesn't move, and later orders get higher ids.
- **Why S-s3 still holds:** `orders` stays the only source of truth; the snapshot is a cache of it.

Discarded:
- updating the snapshot after the response, or from a job, which leaves a window where balances don't add up;
- one row with a `JSONB` of positions, which loses types and foreign keys;
- a Postgres trigger, which would repeat the balance rule in SQL;
- the snapshot on by default, which trusts every other writer of the database.

Test: `tests/unit/balance-snapshot.test.ts`:
- 200 generated sequences plus the seed's user 1, compared at every cut, first and last included;
- each comparison covers cash, reserved, available, shares, traded instruments, average prices and the whole portfolio, at full precision;
- the sequences include sold-out-and-rebought positions, negative positions and cash out.

`tests/orders/balance-snapshot.test.ts`:
- every seed user, after each step of a sequence of real orders, cancels, rejections and cash in and out;
- the snapshot turned on, off and on again, and concurrent orders;
- the stored snapshot equals its orders added up from scratch;
- off, nothing written; tables dropped while running, still correct.

CI also runs the existing API suites (`tests/orders`, `tests/portfolio`) a second time with `BALANCE_SNAPSHOT=enabled`, with the same expectations. With the cutoff counted twice they pass with the snapshot off and fail with it on (the concurrency test among them), so a change can't break only the snapshot path unnoticed.
Counting the cutoff order twice fails 4 of them. Since both ways share `foldFilled`, an equality test can't catch a wrong rule inside it: forgetting earlier buys when a position sells out leaves those green, and it's the explicit average-price tests (200.00 and 928.95) that fail.

**Invalid → 400; valid but not possible → 201 `REJECTED`.**
Chosen: a malformed request is a `400` and nothing is stored. A valid request that the balance or the market doesn't allow is stored as `REJECTED` and answered with `201` and a `reason` (`INSUFFICIENT_CASH`, `INSUFFICIENT_SHARES`, `NO_MARKET_PRICE`, `ZERO_SHARES`).
Why: the statement asks to store rejected orders; a malformed one isn't an order.
Discarded: `422` for business rejections, which hides that the order was stored; storing invalid requests too, which fills the table with noise.
Test: `tests/orders/place-order.test.ts`.

**One lock per user.**
Chosen: a transaction with `SELECT … FOR UPDATE` on the user's row, held only around the balance check and the insert.
Why: two concurrent orders from the same user must not spend the same cash.
Discarded: a mutex in memory, which only works with one instance; an optimistic version column, which needs a schema change because the balance is computed, not stored.
Test: `tests/orders/place-order.concurrency.test.ts` (five simultaneous orders, cash for three: three `FILLED`, two `REJECTED`; it fails without the lock).

**A mandatory Idempotency-Key.**
Chosen: `POST /api/v1/orders` requires `Idempotency-Key` (1 to 255 printable ASCII characters, with or without the draft's quotes). The key, a hash of the normalized request, the order and its original status and reason are stored in the same transaction and under the same lock as the order. Same key and request → the original order, with `Idempotent-Replayed: true`; same key and another request → `422`; a key expires after 24 hours.
Why: a client that loses the response can't know whether its order went in; a retry must not buy twice.
Discarded: an optional key, which leaves the protection up to the client; Redis for the keys, which can't be written in the same transaction as the order.
Test: `tests/orders/idempotency.test.ts` (replays, 422, expiry, concurrent retries, the primary-key race).

**Timeouts on the order transaction.**
Chosen: `lock_timeout` 2 s and `statement_timeout` 5 s with `SET LOCAL`; a timeout answers `503` with `Retry-After: 1`, never the database message.
Why: a stuck transaction would otherwise block the user's orders and hold pool connections indefinitely.
Discarded: no timeout; a global timeout on the database or the pool, which affects every query.
Test: `tests/orders/idempotency.test.ts` (another transaction holds the lock → 503).

**Cancelling is one conditional `UPDATE`.**
Chosen: `UPDATE … SET status = 'CANCELLED' WHERE id AND userid AND status = 'NEW'`, without the user lock. An order that is already `CANCELLED` comes back with `200`; `FILLED` or `REJECTED` → `409`; another user's order → `404`, like an unknown one.
Why: cancelling only frees balance, so it can't spend twice; the row lock of the `UPDATE` lets exactly one concurrent call change it. Repeating a cancel after a lost response mustn't look like an error.
Discarded: the user lock, which adds waits and timeouts without protecting anything more; `409` on a repeat, which turns a successful retry into an error.
Test: `tests/orders/cancel-order.test.ts` (five simultaneous cancels: five `200`, exactly one row change).

**Input limits checked before the database.**
Chosen: `price` and `amount` are strings with up to 8 integer digits and 2 decimals (`NUMERIC(10,2)`); ids and sizes fit in an `INT`.
Why: a bigger value would reach Postgres and fail there as a `500`, or be rounded without a word.
Discarded: `z.number()` for money, which arrives as a float; rounding to 2 decimals, which changes what the client asked for.
Test: `tests/orders/place-order.test.ts`.

## Portfolio

**Average price from `FILLED` buys only.**
Chosen: the weighted average of `FILLED` buys; sells don't change it.
Why: a sale realizes part of the position at the price it was bought.
Discarded: counting the profit of what was already sold, which mixes closed trades with the open position; recomputing the average after each sale (FIFO), which the statement doesn't ask for.
Test: `tests/unit/portfolio.test.ts`.

**`null`, never `0`, when there's no data.**
Chosen: a negative position from the seed (BMA −10 for user 1) is shown as is, with `gain` and `totalReturnPct` as `null`; an instrument without prices has every price-based field as `null`.
Why: `0%` would say "neither gained nor lost", which is false; `null` says "no data".
Discarded: hiding the inconsistent position, which makes the total value stop adding up; inventing a cost basis.
Test: `tests/portfolio/get-portfolio.test.ts`.

**The latest price in one query.**
Chosen: `DISTINCT ON (instrumentid) … ORDER BY date DESC, id DESC`, skipping rows without a date.
Why: one query for every instrument (no N+1), and a deterministic winner if two rows share a date.
Discarded: one query per instrument; a fixed date, which breaks as soon as new prices arrive.
Test: `tests/portfolio/get-portfolio.test.ts` (two prices on the same day: the later row wins; it fails without `id DESC`).

## Search

**Stocks only, by type.**
Chosen: `type = 'ACCIONES'`, the same constant that placing an order checks.
Why: the search returns exactly what can be traded; a new type or a row without a type doesn't show up.
Discarded: `type <> 'MONEDA'`, which shows any new type and drops rows whose type is `NULL` without a word; filtering in code after loading everything.
Test: `tests/instruments/search-instruments.test.ts`.

**The user's text is matched literally.**
Chosen: `ILIKE … ESCAPE '\'`, escaping the backslash first and then `%` and `_`, always as a bound parameter.
Why: otherwise `_` matches everything and `\a` searches for `a`.
Discarded: no escaping; rejecting those characters with a `400`, when a name can contain them.
Test: `tests/instruments/search-instruments.test.ts` (it fails without the backslash escape).

## API surface

**One JSON log line per request, with a request id.**
Chosen: a small logger of our own writes `requestId`, `method`, route pattern, `status` and `durationMs` to stdout. Never bodies, headers or query strings; errors only by their code. A valid `X-Request-Id` from the client is kept, otherwise a UUID; it's returned on every response. A client that disconnects is logged with `aborted: true`, and `status: null` if no headers were sent yet.
Why: a request can be followed end to end without leaking data. The logger's fields accept only scalar values, so a body or a headers object can't be passed by mistake.
Discarded: pino and pino-http, two dependencies to write one line; logging the URL, which puts ids and queries in the logs.
Test: `tests/presentation/request-logging.test.ts`.

**The OpenAPI spec comes from the validation schemas.**
Chosen: Zod 4's `z.toJSONSchema` turns the request schemas, and new response schemas, into an OpenAPI 3.1 document served with Swagger UI at `/api/docs`.
Why: the docs can't drift from what the API validates.
Discarded: a zod-to-openapi library, which adds dependencies and patches Zod's prototype; a hand-written YAML file, which drifts.
Test: `tests/presentation/openapi.test.ts` (every route has an operation and every operation a route; examples pass their own schemas), plus `parse` of real responses in the endpoint tests.

## Operations

**Docker: two stages, an exact Node version, a non-root user.**
Chosen: `node:24.22.3-trixie-slim`; the final stage has production dependencies only, installed with `--ignore-scripts`; the container runs migrations against `db` and then starts the API, and shuts down cleanly on `SIGTERM`.
Why: a small, reproducible image without build tools or secrets, where the API isn't root.
Discarded: one stage, which ships the compiler and dev dependencies; a moving tag like `node:24`.
Test: `tests/app/shutdown.test.ts`, `tests/config/envs.test.ts` (the config starts without a `.env`).

**CI: build, lint, format, tests with coverage, audit and secret scanning.**
Chosen: GitHub Actions with a Postgres service container, actions pinned by commit SHA, and the gitleaks CLI (checksum-verified) over the whole history. The API suites run twice: with the balance snapshot off, its default, and on.
Why: none of these should depend on remembering to run them.
Discarded: `gitleaks-action`, which on a push skips merge commits and follows only the first parent, so with `merge --no-ff` it would scan none of the merged commits; Dependabot alone, which doesn't stop a push.
Test: the workflow itself (`.github/workflows/ci.yml`).

**Dependencies at least 7 days old, and no install scripts.**
Chosen: every new dependency is the newest version published at least a week earlier, with no advisories, checked against a control case; `.npmrc` enforces `min-release-age=7`. The install scripts of `esbuild`, `@parcel/watcher` and `@scarf/scarf` are denied in `allowScripts`.
Why: a hijacked release is usually caught within days, and none of those scripts is needed (one of them only sends install analytics).
Discarded: always the latest version; approving the scripts.
Test: `npm audit --omit=dev` in CI; `npm ci` runs no install script.

**Advisories: the production tree blocks, dev-only ones are reported.**
Chosen: CI fails on any advisory in the production tree (`npm audit --omit=dev`, which must stay at 0). The full `npm audit` runs as well, without blocking, and prints its report. A dev-only advisory is fixed once a fixed release passes the 7-day rule.
Why: the 7-day rule and a fresh advisory can collide. What the API ships with can't wait. A test or lint tool can wait a few days for a fix that has been out long enough to trust, and a CI that stays red for days would hide every other failure.
Discarded: an exception to the 7-day rule for the fix, which installs a release only days old, exactly what the rule guards against; dropping the full audit, which would let dev-only advisories go unnoticed.
Current case: `cross-spawn` GHSA-ghv9-86vm-4v8m (command injection on Windows when spawning batch files), pulled in by ESLint and Jest. Every fixed release was published on November 28 or 29. It's reported without blocking until December 5 at 18:48 UTC, when 7.1.0 turns 7 days old; then an override to `^7.1.0` goes in.
Test: the CI workflow (`npm audit --omit=dev` blocks; the full `npm audit` has `continue-on-error`).

**Logs in Grafana through Alloy and Loki, opt-in.**
Chosen: Grafana Alloy, Loki and Grafana, plus a Docker socket proxy, behind a compose profile (`observability`), so a plain `docker compose up` neither pulls nor starts them. Every image is pinned by version and digest and is at least 7 days old; ports are on `127.0.0.1` only, and Grafana is on 3002 because 3001 is kept for the front end. Grafana is provisioned from files with the Loki datasource and one dashboard: requests by status and by route, p95 `durationMs`, and the log lines filtered by request id. Alloy adds a single label (`service="api"`), and the JSON fields are parsed at query time. Usage reporting is off in all three.
Why: a request can be followed by its id without reading container logs by hand, and a reviewer gets the API alone unless they ask for more. Promtail reached end of life on March 2, 2026 ([Grafana's migration guide](https://grafana.com/docs/alloy/latest/set-up/migrate/from-promtail/)), and Alloy replaces it. One label keeps routes and request ids from becoming streams of their own.
Discarded: Promtail, no longer maintained; the API pushing its logs to Loki, which adds a dependency and ties the API to Loki.
Pending: Grafana 13.3.2 and Loki 3.7.11 are security releases, but under 7 days old when this was written; they go in a later bump.
Test: by hand. A plain `up` starts none of the four. A request with a known `X-Request-Id` shows up in Loki and, through Grafana as anonymous, in the dashboard's datasource; a `404` with no route shows up; a health check that answers `200`, including Docker's every 10 seconds, doesn't. After recreating the `api` container, its logs keep arriving.

**No credentials for Grafana.**
Chosen: anonymous access as Viewer, the login form hidden and basic auth off.
Why: nothing to commit and nothing to type. Hiding the form isn't enough: the HTTP API would still take the default `admin:admin` through basic auth.
Discarded: a committed admin password, even a throwaway one; an admin password in `.env`, one more step for a read-only dashboard.
Test: by hand. An anonymous request to save a dashboard gets `403`; `admin:admin` on an admin endpoint gets `403` (the credentials are ignored and the request is the anonymous Viewer). With basic auth turned back on, the same request gets `200`.

**Alloy reaches Docker through a socket proxy, never the socket.**
Chosen: `linuxserver/socket-proxy` mounts the socket read-only, publishes no port, and shares an internal network with Alloy alone. It answers `GET` on containers (list, inspect) and their logs; everything else is refused: `POST`, `exec`, `attach`, `archive`, images, networks, events, ping and version. Alloy reads the `api` container by name (`<project>-api-1`), which the Docker API takes in place of an id, because Alloy's container discovery also lists networks.
Why: whoever holds the Docker socket controls the machine, for example by starting a privileged container that mounts the host's disk. `:ro` on the socket doesn't change that: it only keeps the file from being replaced. Through the proxy, Alloy can read but not act. Reading still matters, though: inspect still shows other containers' environment variables, other projects' included. That's much less than root, but not nothing.
The image's rules let `GET /containers/<id>/attach/ws` through: a `GET` that opens a websocket able to write to a container's stdin. The image has no switch for it, so `observability/docker-proxy/haproxy.cfg` is the image's own template with one rule added that denies `attach`. Its header names the image, the upstream commit it matches, the license and what changed, and it has to be copied again when the image is bumped. That file is GPL-3.0, like the image it comes from, with its `LICENSE` next to it. It's a config file the proxy reads, not code linked into the API, and the only GPL-3.0 file in the repo.
Limits: scaling or renaming the `api` service stops the collection, because Alloy reads it by name. Container stats (CPU, memory, network usage) also stay readable through the proxy.
Discarded: the raw socket, even read-only; opening the networks endpoint for container discovery, the one thing it needed; reading the log files under `/var/lib/docker/containers`, which on Docker Desktop live inside its virtual machine; Docker's `loki` logging driver, a plugin installed by hand on every machine; `tecnativa/docker-socket-proxy`, whose newest version-pinned tag was from July.
Test: by hand, from a one-off container of the API's own image on the proxy's network: list, inspect and logs get `200`; `attach/ws` (also with a version prefix or URL-encoded) and `POST` `attach`, create, `exec` and `stop` get `403`, as do `archive`, images, networks, `_ping`, `version`, `info` and events. The `api` container can't resolve the proxy's name.

## Lock vs. idempotency

They protect against different things, and the API needs both.

| Situation | User lock | Idempotency-Key |
|---|---|---|
| Two different orders from one user at the same time | Protects: they run one after the other against the same balance | Doesn't apply: two keys are two orders |
| The same order sent twice at the same time | The second waits for the first | Protects: the second gets the original order |
| The same order retried later, after a lost response | Doesn't protect: by then the first one is done | Protects: same key and request → the original order |
| Several instances of the API | Protects: the lock lives in Postgres | Protects: the key lives in Postgres |

## What we ran into

**A deadlock that only happened in CI.** A test cuts the client while its order waits for the user's lock. Cutting the client doesn't stop the order: when the test released the lock, the order went on, and the next test's `DROP TABLE` could take `idempotency_keys` and wait for `users` while the order held `users` and waited for `idempotency_keys`. It passed 30 times out of 30 locally. Caught by CI; reproduced 30 out of 30 with a temporary delay before fixing it; fixed by making the test wait for the abandoned order's promise (and asserting the spy caught the call), with no sleeps. 0 out of 30 afterwards, with and without the delay. The same fact shows the design: a cut client's order still goes through, and the Idempotency-Key is what makes its retry safe.

**A `200` that never happened.** The log line of a request cut before any answer said `status: 200`, Express's default, not a response. Caught by deliberately asserting a wrong value and reading what came back; now `status` is `null` when no headers were sent.

**The route pattern lost its prefix.** Express resets `baseUrl` before the error handler runs, so a `409` logged `/:id/cancel` instead of `/api/v1/orders/:id/cancel`. Caught by a test of a response coming from the error handler; the pattern is now recorded when Express assigns the route.

**Shutdown waited for idle connections.** `server.close()` only drops connections idle at that moment; a keep-alive one that finished its request later kept the server open until the timeout. Caught by the shutdown test; idle connections are swept while closing.

**Line-ending ghosts.** On Windows, `core.autocrlf` left files with CRLF: Prettier rewrote 42 of them to LF and `git status` showed them as modified with no content change, and the seed's hash differed from the official one. Caught by comparing files without whitespace and by hashing the seed; `.gitattributes` now sets LF everywhere and leaves `db/database.sql` untouched (`-text`).

**A secret scanner that scanned nothing.** `gitleaks-action` only scans the commits of a push, skipping merges and following the first parent; with `merge --no-ff`, that's none of the merged work. Caught by reading the action's source; CI runs the gitleaks CLI over the whole history instead.

**An optional migration blocked the required one.** The runner applied the three migrations in timestamp order, and the optional `UNIQUE` ran before `idempotency_keys`. With a duplicated `(instrumentid, date)` in `marketdata`, the `UNIQUE` failed, the runner stopped, and `idempotency_keys` was never created: placing orders answered `501`, and in Docker the API didn't even start. Caught by a review question about running against another database, and proven against the test database with a duplicated row before changing anything. The runner now applies the required migration first and each optional one on its own.

**A `GET` that could type into a container.** The proxy's rules allowed `GET` on containers, and `attach/ws` is a `GET`: it opened a websocket (`101`) that can write to a container's stdin. Caught by probing the endpoints the switch leaves open, not only the ones it was meant for; the proxy now gets its own template with one rule that denies `attach`.

**Container discovery needed the networks.** With the networks endpoint closed, Alloy's container discovery failed with `403` every 5 seconds, because it also lists networks. Caught in Alloy's own logs before any request was checked; Alloy now reads the `api` container by name and lists nothing.

**A test that couldn't fail.** The first helper that checks the stored snapshot compared the snapshot with itself, so it passed whatever was stored. Caught by rereading the test before trusting it; it now compares against the orders added up from scratch. In the same review, a "sell the whole position" step left 5 shares reserved by a LIMIT SELL, so it wasn't a sell-out at all. Now each step asserts the status it expects.

**A clean package with a vulnerable tree.** The Bruno CLI had no advisories of its own, but `npm audit` of its dependency tree found 8 high (axios, a faker helper, form-data, js-yaml). It was never run; the collection is checked request by request instead.
