# Diskari

Diskari is a mobile-first prototype for building, replaying, and revising strategies for simulated binary event contracts. Live order execution is outside the prototype’s scope. Bots marked live paper-run in the worker.

## Repository layout

- `apps/web` contains the Next.js App Router app and the server-side `/api/strategy-proposals` endpoint. Read `apps/web/AGENTS.md` before editing the web app.
- `apps/worker` is the always-on process that paper-runs every account’s live bots. The same build and start command is what Railway runs.
- `apps/mobile` contains the Expo Router app for iOS and Android.
- `packages/core` (`@diskari/core`) owns strategy schemas, quote CSV imports, and deterministic replay.
- `packages/workspace` (`@diskari/workspace`) owns shared workspace state and persistence for both clients.
- `supabase/migrations` contains database schema and access policy changes.

## Local development

Use Node.js 22.13 or later and pnpm 10.33.0. Run these commands from the repository root.

| Command | Purpose |
| --- | --- |
| `pnpm install` | Install workspace dependencies. |
| `pnpm dev:web` | Start the Next.js development server. |
| `pnpm dev:mobile` | Start Expo. |
| `pnpm dev:worker` | Run the live-bot worker locally. |
| `pnpm typecheck` | Type-check the workspace. |
| `pnpm test` | Run the workspace Vitest suite. |
| `pnpm test:coverage` | Measure TypeScript coverage and enforce the CI thresholds. |
| `pnpm build` | Build the Next.js app, the worker, and export the Expo app. |

See `README.md`, `apps/web/.env.example`, `apps/worker/.env.example`, and `apps/mobile/.env.example` for configuration. Keep `OPENAI_API_KEY` on the Next.js server for strategy chat, and on the worker when a paper bot uses an agent. The agent is limited to admin accounts and accounts whose active plan includes it. Keep `SUPABASE_SERVICE_ROLE_KEY` in the worker environment. Do not put either key in the Expo app.

## Shared behavior

- Ship every user-facing feature, workflow, and behavior change in both the web and mobile apps in the same pull request. Use platform-appropriate controls and verify the affected flow in both clients.
- Define strategy rules and validation in `@diskari/core`. When changing the strategy schema, check the web and mobile editors, saved revisions, and the proposal endpoint, which uses the shared schemas.
- Keep replay deterministic for identical inputs. For replay or quote-import changes, run `pnpm --filter @diskari/core test`.
- Preserve account-scoped Supabase access and the per-bot revision checks in `save_bot` when changing persistence. Bots, drafts, and saved revisions sync to the account. Replay summaries stay on the device, and imported quotes last for the current session.
- Paper runs for deployed bots run in `apps/worker` using public Kalshi quotes. The worker claims deployments with the service-role key. Live order execution stays out of scope. Local and Railway use the same start command.
