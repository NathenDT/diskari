# Worker

The worker is one Node process that paper-trades every account’s deployed bots. Bots are rows in Supabase, not threads inside the process. One loop claims a small batch, advances each run one step, writes the result back, and repeats. Live order execution is out of scope: the process never places an order and never holds a Kalshi credential.

It can run many bots. How many depends on the trading profile, and the limit is not process memory.

- **Public** (live Kalshi quotes). One worker keeps a 10 second tick for on the order of a hundred running bots while Kalshi answers quickly and most of a batch shares markets. A few dozen is the safer expectation when every bot watches a different ticker. The hard stop is Kalshi’s rate limit. A 429 is not a soft slowdown: the step drops the pending order and the five-minute quote window.
- **Beta** (shared synthetic market). One worker keeps the 10 second tick for on the order of several hundred runs, and a late worker replays missed ticks in order. Fills stay aligned with the shared market. The limit is how fast Postgres commits a batch of 12.

Those ranges are a latency model in [Capacity](#capacity), not a load test. Measure batch time before treating them as a budget. The first thing that grows without a bound is `paper_activity`, not the Node heap.

Railway runs this same build: `node apps/worker/dist/index.js`, with `/health` as the health check (`railway.toml`).

## Where it sits

Web and mobile save a revision, then ask Supabase to deploy it. The worker is the only process that reads public quotes and advances runs. Clients only read the rows the worker writes, on a five second refresh.

```mermaid
flowchart LR
  subgraph clients [Web and mobile]
    editor[Strategy editor]
    view[Paper activity view]
  end
  subgraph db [Supabase]
    deployFn[deploy_paper_bot or start_beta_paper_run]
    runs[(Live runs)]
    activity[(Activity and fills)]
  end
  subgraph worker [One worker process]
    loop[Poll loop]
    sim[Paper simulator]
  end
  kalshi[Kalshi public API]

  editor -->|signed-in RPC| deployFn
  deployFn --> runs
  loop -->|claim lease, service role| runs
  loop --> sim
  sim -->|public profile only| kalshi
  sim -->|commit step| runs
  sim --> activity
  view -->|account-scoped select| activity
  view --> runs
```

Two profiles never share a database. `DISKARI_TRADING_PROFILE` must equal `trading_profile()` in that Supabase project or the process exits at boot. Public mode calls `runPaperBatch`. Beta mode calls `runBetaBatch` and does not construct a quote source.

```mermaid
flowchart TD
  boot[Process start] --> env[Read env and append a random id]
  env --> profile{trading_profile matches DISKARI_TRADING_PROFILE?}
  profile -->|no| exit[Exit]
  profile -->|public| quotes[Create one public quote source]
  profile -->|beta| noQuotes[No Kalshi client]
  quotes --> listen[Listen on PORT and start the poll loop]
  noQuotes --> listen
```

The worker id is `WORKER_ID` plus a UUID generated at boot (`local-…` by default). A restart is a new owner, so it cannot resume another process’s lease. Shutdown on `SIGTERM` or `SIGINT` waits for the current batch, then releases every lease that owner still holds.

## The poll loop

The loop is single-flight. The next poll is scheduled only after the current batch settles, so a slow batch cannot pile up more Kalshi calls inside the same process.

```mermaid
stateDiagram-v2
  [*] --> Poll
  Poll --> Claim: public or beta batch
  Claim --> Drain: zero to twelve runs
  Drain --> Succeeded: claim RPC returned
  Drain --> Failed: claim RPC threw
  Succeeded --> Immediate: claimed count is 12
  Succeeded --> Wait: claimed count is under 12
  Failed --> Wait: claimed gauge reset to 0
  Immediate --> Poll: setTimeout 0
  Wait --> Poll: POLL_INTERVAL_MS, default 5s
```

A full batch skips the five second sleep and claims again on the next event-loop turn. That is the saturated mode. A quiet worker still wakes every five seconds, but a bot is not eligible until its own `next_poll_at`. The tick interval and the poll interval are different clocks:

| Clock | Default | What it controls |
| --- | --- | --- |
| `PAPER_TICK_MS` | 10s, minimum 1s | Soonest a public bot is due again after a successful step |
| `POLL_INTERVAL_MS` | 5s | How often the loop looks for work when the last batch held fewer than 12 runs |
| `LEASE_SECONDS` | 30s | How long a claimed row is hidden from every worker, including this one |

On a quiet worker the extra wait after a bot becomes due is at most one poll interval. On a saturated worker the five second sleep never runs, and the extra wait is the queue.

```mermaid
sequenceDiagram
  participant Bot as Due bot
  participant Poller as Poll loop
  participant Db as Supabase
  Note over Bot: next_poll_at reached
  Poller->>Poller: still sleeping out the last short batch
  Poller->>Db: claim up to 12
  Db-->>Poller: this bot, if it is among the oldest due
  Poller->>Db: record step, next_poll_at = now plus delay
  Note over Bot: not due again until that timestamp
```

`/health` returns 200 when the last batch that did not throw finished within `max(30s, 3 * POLL_INTERVAL_MS)`. The body is `{ ok, profile, workerId, lastPoll, claimed }`. Until the first successful batch, that timestamp is unset, so the route is 503. After that it is liveness of the loop, not the age of the oldest due bot. A worker that finishes a batch every 20 seconds stays green while bots slip.

## Public paper trading

### From a saved revision to a due row

`deploy_paper_bot` stores one deployment per account and bot. Deploying again stops the previous run and inserts a new `paper_runs` row with a fresh virtual balance of $1,000. The same revision and target is a no-op and returns the existing run. An exact market completes at settlement. A series carries that balance into the next open contract.

Who may be live is narrower than the worker:

- A member on an active trial can have one live bot. The database rejects a second deploy.
- When that trial ends, the next `claim_paper_runs` stops the member’s live deployments before it leases anyone.
- `record_paper_step` also refuses the write when the member’s trial has ended.
- Admin accounts are not capped by that migration. The 5-bot and 10-bot plans are product choices; this claim path does not enforce those counts.

Stopping a bot, or deleting it from the workspace, sets the run to `stopped` and clears the lease. The worker never sees it again.

### Claim

`claim_paper_runs` leases the oldest due rows, at most 12. The SQL clamps any limit to 1..100; the worker always sends 12. Selection uses `FOR UPDATE SKIP LOCKED`, ordered by `next_poll_at`, then account, then bot. A second worker, or a second poll, takes the next rows instead of waiting on the first batch.

```mermaid
flowchart TD
  start[claim_paper_runs] --> stopExpired[Stop live bots whose member trial has ended]
  stopExpired --> pick[Select live rows with run_id set, next_poll_at due, lease free]
  pick --> lock[Lock up to 12, skip rows already locked]
  lock --> stamp[Set lease_owner and lease_until]
  stamp --> join[Return run, strategy, target, sequence, ticker, state]
```

The lease is ownership for the duration of the step, not the tick period. A successful commit clears `lease_owner` immediately and sets `next_poll_at` to now plus the delay. The bot can be claimed again as soon as that timestamp arrives. If the process dies mid-batch, the row stays hidden until `lease_until` (30 seconds by default), then any worker may claim it. The uncommitted simulation is discarded. `sequence` is checked on write, so a late commit cannot apply twice.

```mermaid
sequenceDiagram
  participant W as Worker
  participant Row as bot_deployments

  W->>Row: lease_until = now + 30s
  Note over W: fetch quote, simulate, commit
  alt commit lands before lease_until
    W->>Row: clear lease, next_poll_at = now + delay
  else process dies or commit returns false
    Note over Row: hidden until lease_until
    Row->>W: later claim reads the previous state
  end
```

A commit that returns `false` (expired lease, sequence mismatch, or lapsed trial) does not throw. The worker treats it as success and does not log it. The row simply waits out the lease, unless the next claim stops it for a lapsed trial.

### One batch

Inside the batch the worker wraps the quote source in a promise cache. Every claim that asks for the same ticker shares one Kalshi request. The cache dies with the batch. The next tick must see a new book, so quotes are not reused across polls.

The 12 runs are processed in waves of four. A wave waits for its slowest run. The next wave then starts. One run’s exception is logged and does not fail the other three, or the claim.

```mermaid
flowchart TD
  claim[Claim 12] --> cache[Cache quote promises for this batch only]
  cache --> wave1[Wave of 4: quote, then commit]
  wave1 --> wave2[Next 4]
  wave2 --> wave3[Last 4]
  wave3 --> done[Return how many were claimed]
```

Shared ticker, four bots in a wave: one HTTP call, then four commits in parallel. Distinct tickers: four HTTP calls in parallel. The other two waves do not start until the first wave’s commits finish, even when the cache would have made their reads instant.

### One step

`stepRun` restores `paper_runs.state` and samples the book once. Statuses the client shows:

| Status | Meaning |
| --- | --- |
| `waiting` | Series has no open contract yet, or the market has not opened |
| `running` | A two-sided book was sampled and the strategy advanced |
| `paused` | No usable quote, Kalshi error, or a 429 |
| `settling` | Close time has passed and Kalshi has not finalized |
| `complete` | An exact-market run settled. The deployment is stored as `stopped` |
| `stopped` | The account stopped the bot, the trial lapsed, or the bot was removed |

```mermaid
flowchart TD
  load[Load strategy, target, saved state] --> kind{Series needs a contract?}
  kind -->|yes| series[List open markets in the series]
  kind -->|no| one[GET that market, then historical on 404]
  series --> book{Book}
  one --> book
  book -->|429| paused[paused, keep Retry-After]
  book -->|other error or empty book| pausedPlain[paused]
  book -->|no contract yet| waiting[waiting]
  book -->|finalized| settle[Settle position]
  settle --> seriesNext{Series?}
  seriesNext -->|yes| waitNext[waiting, carry cash]
  seriesNext -->|no| complete[complete]
  book -->|past close, not final| settling[settling]
  book -->|before open| waitingOpen[waiting]
  book -->|two-sided and active| run[running: advance one quote]
```

`paused`, `waiting`, and `settling` clear the pending order and the quote window before they are saved. A gap is not a pause of the same decision. The next good sample starts the window over.

Settlement of a series run records the fill, remembers `settledClose`, and returns to `waiting`. The next claim looks for an open contract whose close is after that time. Cash carries forward. A new ticker clears the window and the displayed market move.

### Signal on this quote, fill on the next

The simulator is the same `advancePaperTrading` used by replay. A rule match arms `state.pending`. The fill happens on the next sampled quote, at the ask for an entry and the bid for an exit, with a flat $0.02 fee per contract. Nothing fills on the quote that matched the rule.

```mermaid
sequenceDiagram
  participant Book as Kalshi book
  participant Step as stepRun
  participant State as Saved state

  Book->>Step: quote at t0
  Step->>State: rules match, pending entry, no trade yet
  Note over State: activity row is a quote, trade is null
  Book->>Step: quote at t1
  Step->>State: fill pending at the t1 ask, then evaluate again
  Note over State: activity row has the entry
```

The displayed market percent is the side the strategy trades, except `higher`, which follows YES for the whole contract. Move points are the change since the previous sample. Return percent is equity against the $1,000 start. Each `running` sample inserts one `paper_activity` row. Steps with no activity (`waiting`, `paused`, `settling` without a settlement) still update the run and the deployment, so they still cost a claim slot and two writes.

### The five-minute window

Each running sample is appended to `state.quotes`. Samples older than five minutes are dropped, except the single baseline at or just beyond that horizon. `priceChange5m` and `volume5m` use that baseline. At a 10 second tick the window holds about 30 samples. At a 1 second tick it holds about 300. The JSON stays on the run row and is rewritten every step.

If samples arrive more than five minutes apart, the baseline jumps and those signals get coarser. That is what queue delay does to a public bot. Beta does not have this problem: it replays every missed tick.

### What a 429 does

The quote source is one object for the life of the process. The first HTTP 429 sets `retryAt` to at least 10 seconds, or `Retry-After` when that is longer. Until then every later fetch throws 429 without calling Kalshi. Each of those steps is saved as `paused` with the pending order and the quote window cleared, and the bot’s delay becomes `max(PAPER_TICK_MS, Retry-After)`.

```mermaid
flowchart LR
  subgraph oneProcess [One worker]
    fetch[Any market or series fetch]
    gate[retryAt gate]
    bots[Every bot in later steps]
  end
  fetch -->|429| gate
  gate -->|throws until retryAt| bots
  bots --> drop[Clear pending and the 5 minute window]
```

A second Railway replica has its own gate. It does not see the first process’s cooldown, so it will call Kalshi during the pause. Replicas multiply requests. They do not share a budget.

Series lookups page `/markets` at 200 rows until the cursor ends. There is no page cap. One large series holds its slot for every page, and the other three runs in the wave wait. Several slow pages can push the batch toward the 30 second lease. A commit after `lease_until` returns false and the step is dropped.

Each Kalshi request aborts after 5 seconds. Three waves of timed-out unique markets are about 15 seconds, still inside the default lease. Uncapped series pagination is the path that can exceed it.

## Beta paper trading

Beta runs a shared synthetic market on a 15 minute UTC round. Ticks are every 10 seconds. The last quote is tick 83, at 13 minutes 50 seconds. The market closes at 14 minutes. Settlement is stored as tick 84, at 14 minutes 30 seconds. Enrollment closes before the last fill window. One account has one run per round.

There is no Kalshi call. `advanceBetaRun` walks from `next_tick` through every quote whose time is at or before `as_of_ms`, then settles when the round has reached settlement. A worker that was down commits the whole catch-up as one `record_beta_paper_batch`. Fills match a replay of the same ticks.

```mermaid
flowchart TD
  claim[Claim up to 12 due beta runs] --> parallel[All 12 in parallel, not waves of 4]
  parallel --> walk[Walk stored quotes from next_tick to as_of]
  walk --> fills[Collect fills, including settlement]
  fills --> write[One batch write: state, cash, fills, next_at]
```

`next_at` is the timestamp of the next 10 second tick, or the settlement timestamp when the run has reached tick 84. Every account in the round shares that grid, so the queue arrives as a burst, not a trickle.

```mermaid
sequenceDiagram
  participant Round as 15 minute round
  participant Runs as All open runs
  participant Worker as Worker

  Round->>Runs: tick boundary, every run is due together
  loop Until the burst is drained
    Worker->>Runs: lease 12
    Worker->>Runs: catch up every missed tick, one write each
  end
  Note over Runs: a run that waited past one tick commits both ticks on the next claim
```

Catch-up is why overload does not change beta fills. A public bot that is claimed late samples whatever the book is now and never sees the quotes it skipped. A beta run applies those quotes in order the next time it is claimed.

Beta claims do not re-check the plan. Starting a run requires workspace access. A run already in the round keeps going until it settles.

## What is stored

The worker holds only the batch it is in. Resident memory does not grow with the number of bots. Durable state is the database.

```mermaid
erDiagram
  bot_deployments ||--o| paper_runs : "run_id"
  paper_runs ||--o{ paper_activity : "one row per sample"
  beta_paper_runs ||--o{ beta_paper_fills : "fills in a round"

  bot_deployments {
    text status
    text lease_owner
    timestamptz lease_until
    timestamptz next_poll_at
  }
  paper_runs {
    text status
    int sequence
    jsonb state
  }
  paper_activity {
    int sequence
    numeric market_percent
    numeric return_percent
    jsonb trade
  }
  beta_paper_runs {
    int next_tick
    timestamptz next_at
    bigint cash
    text outcome
  }
```

`paper_runs.state` is the simulator: cash, position, pending order, and the five-minute quote window. It is replaced on every public step. `paper_activity` is append-only. Nothing in the migrations deletes it.

At a 10 second tick a bot that stays `running` writes 8,640 activity rows per day, plus an update of `paper_runs` and `bot_deployments` on every step whether or not a row is inserted. One thousand running bots is about 8.6 million activity rows per day. A paused or waiting bot skips the insert and still pays for the claim and the two updates.

## Capacity

A saturated worker does not sleep. Its tick throughput is the claim size divided by how long a batch takes.

```text
sustainable bots ≈ 12 * tick_ms / batch_ms
```

Public batch time is one claim, then three waves. A wave lasts as long as its slowest run. A run does its quote fetch, then its commit. Later waves pay the fetch only for tickers the cache has not already seen.

```mermaid
flowchart LR
  claimRpc[Claim RPC] --> w1[Wave 1 of 4]
  w1 --> w2[Wave 2 of 4]
  w2 --> w3[Wave 3 of 4]
  w3 --> formula["Bots at a 10s tick: 12 times tick / batch time"]
```

The table uses assumed latencies so the shape is visible. It is not a measurement of Kalshi or of this Supabase project. Substitute a real batch time from logs before sizing a fleet. Claim time is assumed at 40 ms and a commit at 80 ms.

| Shape of the batch | Assumed quote time | Batch time | Bots at a 10s tick |
| --- | --- | --- | --- |
| 12 runs, 12 distinct markets | 200 ms | 880 ms | 136 |
| 12 runs, one shared market | 200 ms | 480 ms | 250 |
| 12 runs, 12 distinct markets | 1,000 ms | 3,280 ms | 36 |
| 12 runs, each fetch hits the 5s abort | 5,000 ms | 15.3 s | 7 |
| Beta, 12 parallel commits, no fetch | none | 120–240 ms | 500–1,000 |

How the public rows are built: three waves of `quote + commit` when every ticker is distinct (`40 + 3 * (quote + 80)` ms). When every run shares a ticker, only the first wave pays for the fetch (`40 + quote + 80 + 80 + 80` ms). Beta issues all 12 commits at once, so the batch is the claim plus one commit’s wall time. The 120 ms and 240 ms rows are that wall time at 80 ms and 200 ms.

Reading the table:

- Distinct markets at a few hundred milliseconds are a low hundred bots per worker.
- The same market shared across the batch is roughly double that, because the extra waves only commit.
- A one second quote cuts the distinct-market case to a few dozen.
- A timeout storm still commits inside the 30 second lease, and the tick rate falls to a handful of bots.
- Beta’s ceiling is an order of magnitude higher, and only if the burst of a whole round drains inside 10 seconds. Past that, ticks coalesce instead of dropping.

```mermaid
flowchart TD
  more[More live bots] --> mem[Worker memory stays flat]
  more --> queue{Drain time versus 10s tick}
  queue -->|shorter| ontime[Samples stay on the tick]
  queue -->|longer, public| coarse[Samples get coarser, 5 minute signals drift]
  queue -->|longer, beta| coalesce[Missed ticks replay on the next claim]
  more --> kalshi{Public 429?}
  kalshi -->|yes| wipe[Pending order and quote window cleared]
  more --> rows[paper_activity grows by one row per running sample]
```

What gives way as the bot count grows:

1. **Tick fidelity on public**, once the oldest `next_poll_at` lags by more than a small fraction of the tick. Strategies still run. They see a slower tape.
2. **Kalshi 429s**, once unique-ticker traffic exceeds what that API allows. Each 429 also wipes state, so this is a correctness problem.
3. **`paper_activity` volume**, over days, at 8,640 rows per running bot per day. The worker will still be healthy.
4. **Lease expiry**, only when one step’s quote work exceeds 30 seconds. Uncapped series pagination is the realistic cause. Market GETs that hit the 5 second abort do not, on their own, expire a three-wave batch.

Beta fails differently. The whole round becomes due on the same timestamps. Drain time for a cohort of N is `ceil(N / 12) * batch_ms`. While that stays under 10 seconds, every run advances one tick per boundary. Above that, the next claim applies two or more ticks and still writes one row per fill. CPU for those ticks is small next to the commit.

## Ways to keep the tick rate

Do these in order. Adding replicas first makes public mode worse.

### Run the process you have

Keep one public replica until a measured batch is fast and Kalshi is quiet. A second process has its own 429 gate and its own four-wide fetch waves. `SKIP LOCKED` will split the queue correctly, and both processes will call Kalshi for the same popular tickers.

Leave the defaults unless a measured queue says otherwise.

- `PAPER_TICK_MS=10000`. A 1 second tick multiplies fetches, commits, and activity rows by ten, and it lengthens the JSON window from about 30 samples to about 300.
- `LEASE_SECONDS=30`. That covers three waves of 5 second aborts. Do not lower it.
- `POLL_INTERVAL_MS=5000`. This only affects short batches. Lowering it does not speed a full queue.

Watch worker logs for `Paper run` errors, and treat a 429 as a dropped decision, not as ordinary latency. `/health` staying 200 does not mean bots are on time.

Keep public and beta on separate Supabase projects and separate Railway services, as the README already requires. One process cannot do both.

### Measure the queue before changing knobs

The health payload needs two more facts: the age of the oldest due `next_poll_at`, and how long the last batch took. Page on age. A green health check only means the loop returned.

Log when `record_paper_step` or `record_beta_paper_batch` returns false. Today that result is ignored, so a run that can never commit looks like a healthy tick and then sits for the rest of its lease.

### Spend Kalshi calls on bots that are actually trading

Every claimed row costs a slot, including `waiting` and `paused`. A series with no open contract still paginates the open-market list every 10 seconds. That is the expensive idle case.

Give `waiting` a longer delay than `running`. Keep `settling` on a short delay so a finalized market is observed promptly. Keep a 429 on `Retry-After`. A paused empty book can stay near 10 seconds so a returning quote is not missed for long.

Group a claim by ticker when several due runs share a market. The cache already collapses duplicates inside a batch of 12, but the claim orders by `next_poll_at` only, so a batch is often 12 unrelated books. Preferring a shared ticker turns the expensive row of the capacity table into the cheap one.

Cap series pagination. A page budget protects the lease. Past the budget, save `paused` and try later instead of holding the wave.

### Raise parallelism only inside a shared budget

The interesting knobs are hardcoded: claim size 12, public waves of 4, beta `Promise.all` of the whole batch. The SQL already accepts a limit up to 100.

- Raising the claim size without raising the wave size makes a longer serial chain of waves. Batch time goes up with it.
- Raising the wave size sends more parallel GETs and moves the 429 threshold closer.
- Do either one only after batch time and 429 rate are visible, and keep a single shared budget if more than one process fetches. A counter in Postgres is enough. A second replica without that budget is the change to avoid.

Do not cache public quotes across ticks. The fill price is the next book, and a stale cache would freeze every bot on that ticker.

Do not overlap polls inside one process. The single-flight loop is what stops a slow batch from issuing another 12 fetches before the first 12 return.

The simulator itself is not the bottleneck. Profiling `advancePaperTrading` will not move the public tick rate.

### Bound the activity log

Retention matters before a second worker does. Keep raw `paper_activity` for a short window and leave the run’s current state, last return, and fills in place. Reads today are paged, 20 rows at a time, so clients do not need infinite history in the hot table.

The same arithmetic applies if the tick stays at 10 seconds and the bot count grows: rows per day equal `86400 / tick_seconds` per running bot.

### Size beta for the burst

Count the largest round, not the daily average. Every open run becomes due on the same 10 second boundary. One worker is enough while `ceil(cohort / 12) * batch_ms` stays under 10 seconds. Beyond that, catch-up still produces the right fills; Postgres just writes more fills per commit.

`betaMarket()` rebuilds the round’s quote array on every claim. That is cheap next to a commit. Cache it by round only if a profile says the rebuild shows up.

### Per-account caps do not protect the worker

A trial member deploys one bot. Admin accounts, which include every account that existed when plans shipped, are not limited by `deploy_paper_bot`. The advertised 5-bot and 10-bot plans are not the claim query’s limit. The worker’s load is the sum of live rows across accounts. A per-account product cap is still worth enforcing in `deploy_paper_bot`, because it is the only place a burst of deploys can be refused before they become due rows.

## Code map

| Piece | File |
| --- | --- |
| Boot, health, poll loop, shutdown | `apps/worker/src/index.ts` |
| Env and intervals | `apps/worker/src/env.ts` |
| Public batch, step, quote cache | `apps/worker/src/supervisor.ts` |
| Kalshi reads and the 429 gate | `apps/worker/src/quotes.ts` |
| Beta catch-up | `apps/worker/src/beta.ts` |
| HTTP timeout, public base URL | `packages/core/src/kalshi-public.ts` |
| Simulator shared with replay | `packages/core/src/replay.ts` |
| Synthetic round | `packages/core/src/beta-market.ts` |
| Claim, commit, leases | `supabase/migrations/20261203120000_live_paper_trading.sql` |
| Profile split and beta RPCs | `supabase/migrations/20261203130000_paper_trading_beta.sql` |
| Trial stop inside claim | `supabase/migrations/20261206120000_account_plans.sql` |
| Client read and 5s refresh | `packages/workspace/src/paper.ts` |
