# Diskari

Diskari is a mobile-first prototype for defining, replaying, and revising strategies for Kalshi-style event contracts. It includes a Next.js web app and an Expo app for iOS and Android. The strategy schema, quote import, and deterministic replay engine are shared TypeScript packages.

## Run locally

Use Node.js 22.13 or later and pnpm 10.33.

```sh
pnpm install
pnpm dev:web
```

Open [http://localhost:3000](http://localhost:3000). For the AI assistant, copy `apps/web/.env.example` to `apps/web/.env.local` and set `OPENAI_API_KEY`. The server defaults to `gpt-6-luna`. Set `OPENAI_MODEL` to use another OpenAI Responses model that supports Structured Outputs and low reasoning effort. Restart Next.js after changing the environment. For Kalshi quotes and historical replay in bot chat, configure the server’s read-only `KALSHI_ACCESS_KEY_ID` and `KALSHI_PRIVATE_KEY`. Manual rules and CSV replay use no API keys.

For account access, set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `apps/web/.env.local`. Open `/sign-up` and confirm the email address in the same browser. For a deployed app, set `AUTH_SITE_URL` to its public origin and add that origin’s `/auth/callback` to Supabase Auth’s redirect URLs. Configure [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) in Supabase for sign-ups outside the project team.

Copy `apps/mobile/.env.example` to `apps/mobile/.env.local` and set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to the same project URL and publishable key as the web app. In Supabase Auth URL Configuration, add `diskari://auth/callback` to Redirect URLs. Open the confirmation email on the device that started sign-up. A development or installed build registers the `diskari` scheme. On a local simulator, run `pnpm --filter @diskari/mobile exec expo run:ios` or `pnpm --filter @diskari/mobile exec expo run:android` to build and open the app.

Run `pnpm dev:mobile` to start Expo. If testing the Expo app in a browser, add that Expo origin’s `/auth/callback` to Supabase Redirect URLs. To enable the native AI assistant, point `EXPO_PUBLIC_API_URL` at the Next.js origin.

For the floating Liquid Glass workspace tab bar, press `Shift+i` in the Expo terminal and choose a simulator running iOS 26 or later. Expo opens the existing simulator when you press `i`, and earlier iOS versions render their standard native tab bar.

| Client | Example API origin |
| --- | --- |
| iOS simulator | `http://127.0.0.1:3000` |
| Android emulator | `http://10.0.2.2:3000` |
| Physical device on the same network | `http://192.168.1.20:3000` with the development computer's LAN address |

Restart Expo after changing the environment. The Next.js dev command binds to all interfaces for this workflow. Run the prototype on a trusted local network. The AI route uses the developer's OpenAI key and is intended for local development.

## Build and replay

1. On web, open a bot or create one in **My Bots**. Describe the rules and name a Kalshi series or market in chat. Sending the first message creates a named draft in **My Bots**. Use **Strategy** to edit rules directly. **Use as feedback** on a Feed comment opens a private fork with the comment attached.
2. Review the proposed rules and market, then select **Apply to draft**. Chat replays the rules on one settled market or up to five recent markets in a series and shows the simulated results. Select **Save revision** to save the rules and target. Use **Run replay** to replay the current draft again.
3. In the standalone **Replay** view, choose a synthetic market or import a quote CSV using the template in **Import CSV**. The CSV uses one market per file, with oldest-first, unique timestamps, YES bid and ask in dollars, and incremental traded volume per row. Provide a market close time in UTC. Add the settlement time and side together when available.
4. Run a revision or compare two revisions on identical replay settings. Quotes and fills are simulated with a flat fee per contract and next-quote bid or ask prices. The simulator assumes sufficient depth at the quoted price. A position without a recorded settlement remains open and is marked at the final available bid.

Bots, drafts, and saved revisions sync to your Supabase account. Recent replay summaries are stored on the device, and imported quotes last for the current session. The gallery uses fictional creators and synthetic data. Account sharing and live order execution are outside this prototype.

Bots marked live paper-run on the synthetic markets in one worker process. Copy `apps/worker/.env.example` to `apps/worker/.env`, set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, and apply the deployments migration. Then run `pnpm dev:worker`. The worker listens on port 8080 and advances one quote per second. Railway starts that same build with `node apps/worker/dist/index.js`.

## Checks

```sh
pnpm typecheck
pnpm test
pnpm test:coverage
pnpm build
```

Coverage includes production TypeScript in both apps and both shared packages. The CI gate requires 80% line, statement, and function coverage and 70% branch coverage. Open `coverage/index.html` after a coverage run for the file breakdown. To run just the replay and core suites, use `pnpm --filter @diskari/core test`.
