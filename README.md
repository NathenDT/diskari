# Diskari

Diskari is a mobile-first prototype for defining, replaying, and revising strategies for Kalshi-style event contracts. It includes a Next.js web app and an Expo app for iOS and Android. The strategy schema, quote import, and deterministic replay engine are shared TypeScript packages.

## Run locally

Use Node.js 22.13 or later and pnpm 10.33.

```sh
pnpm install
pnpm dev:web
```

Open [http://localhost:3000](http://localhost:3000). For the AI assistant, copy `apps/web/.env.example` to `apps/web/.env.local` and set `OPENAI_API_KEY`. The server defaults to `gpt-6-luna`. Set `OPENAI_MODEL` to use another OpenAI Responses model that supports Structured Outputs and low reasoning effort. Restart Next.js after changing the environment. For Kalshi replay in bot chat and market previews, configure the server’s read-only `KALSHI_ACCESS_KEY_ID` and `KALSHI_PRIVATE_KEY`. Series replay, paper trading, and target selection use public data. The Expo app uses `EXPO_PUBLIC_API_URL` to look up paper-trading markets. Manual rules and CSV replay use no API keys.

For account access, set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `apps/web/.env.local`. Open `/sign-up` and confirm the email address in the same browser. For a deployed app, set `AUTH_SITE_URL` to its public origin and add that origin’s `/auth/callback` to Supabase Auth’s redirect URLs. Configure [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) in Supabase for sign-ups outside the project team.

Copy `apps/mobile/.env.example` to `apps/mobile/.env.local` and set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to the same project URL and publishable key as the web app. In Supabase Auth URL Configuration, add `diskari://auth/callback` to Redirect URLs. Open the confirmation email on the device that started sign-up. A development or installed build registers the `diskari` scheme. On a local simulator, run `pnpm --filter @diskari/mobile exec expo run:ios` or `pnpm --filter @diskari/mobile exec expo run:android` to build and open the app.

Run `pnpm dev:mobile` to start Expo. If testing the Expo app in a browser, add that Expo origin’s `/auth/callback` to Supabase Redirect URLs. Point `EXPO_PUBLIC_API_URL` at the Next.js origin for AI chat, voice input, and Kalshi features. Deploy the Next.js API before releasing an updated Expo build that uses these endpoints.

Shared Feed previews use `/share/<post-id>` on the public Next.js origin. Set `EXPO_PUBLIC_API_URL` to that origin for native sharing. To let the operating system open HTTPS links directly in Diskari, set `DISKARI_IOS_APP_ID` to the signed app ID (for example, `TEAMID.com.diskari.app`) and `DISKARI_ANDROID_CERT_SHA256` to the release signing certificate fingerprints (comma-separated). Deploy the web app to serve the matching `/.well-known` files and rebuild the mobile app against that HTTPS origin. See the Expo setup guides for [iOS Universal Links](https://docs.expo.dev/linking/ios-universal-links/) and [Android App Links](https://docs.expo.dev/linking/android-app-links/).

For the floating Liquid Glass workspace tab bar, press `Shift+i` in the Expo terminal and choose a simulator running iOS 26 or later. Expo opens the existing simulator when you press `i`, and earlier iOS versions render their standard native tab bar.

| Client | Example API origin |
| --- | --- |
| iOS simulator | `http://127.0.0.1:3000` |
| Android emulator | `http://10.0.2.2:3000` |
| Physical device on the same network | `http://192.168.1.20:3000` with the development computer's LAN address |

Restart Expo after changing the environment. The Next.js dev command binds to all interfaces for this workflow. Run the prototype on a trusted local network. The AI route uses the developer's OpenAI key and is intended for local development.

## Build and replay

1. On web or mobile, open a bot or create one in **My Bots**. Describe the rules and name a Kalshi series or market in chat. Sending the first message creates a named draft in **My Bots**. Use **Strategy** to edit rules directly.
2. Review the proposed rules and market, then select **Apply to draft**. Chat replays the rules on one settled market or up to five recent markets in a series and shows the simulated results. Select **Save revision** to save the rules and target. Use **Run replay** to replay the current draft again.
3. In the standalone **Replay** view, choose a synthetic market, use **Kalshi lookup** to preview quotes and load a contract, or import a quote CSV using the template in **Import CSV**. The CSV uses one market per file, with oldest-first, unique timestamps, YES bid and ask in dollars, and incremental traded volume per row. Provide a market close time in UTC. Add the settlement time and side together when available.

### Kalshi series replay

Open **Kalshi series replay** in Replay on web or mobile. Choose the last three or six hours of Bitcoin 15-minute markets (`KXBTC15M`). The window includes settled YES/NO contracts whose close times fall after its start and through its end. Results show the requested close window, the actual first and last usable quote timestamps in UTC, the replayed count out of eligible markets, missing candle coverage, and skipped tickers with reasons. The series option uses Kalshi's public market and candle endpoints.

For a copied bot, **Compare series with original** runs the selected saved revision and the original published snapshot on the same market list and one-minute candle data. Each market uses up to its last 15 minutes of trading history. The replay uses candle closing bids and asks strictly after open and before close, requires at least two usable quotes, and leaves missing candles as gaps. Each revision starts every market with $1,000. Total P&L adds the results of the independent markets, and worst drawdown is the largest drawdown in any one market.

The simulator evaluates price rules at each quote. Pending buys fill at the next available pre-close ask if cash and the strategy's entry cost cap allow the full order. Pending sells fill at the next available pre-close bid. Orders expire if no further pre-close quote arrives. The simulator charges a flat $0.02 per contract on both buys and sells. Open positions settle at $1 or $0 per contract with no fee. This fee model is a simulation setting. Traded volume in usable candles is reported and feeds volume rules. The candles provide no order-book depth, so fills assume the entire requested quantity can trade at the quoted price. The replay uses price rules without agent forecasts and is deterministic for identical quotes, settlement data, strategy rules, and settings.
4. Run a revision or compare two revisions on identical replay settings. Quotes and fills are simulated with a flat fee per contract and next-quote bid or ask prices. The simulator assumes sufficient depth at the quoted price. A position without a recorded settlement remains open and is marked at the final available bid.

Bots, drafts, and saved revisions sync to your Supabase account. Recent replay summaries are stored on the device, and imported quotes last for the current session. The gallery uses fictional creators and synthetic data. Account sharing and live order execution are outside this prototype.

On web or mobile, save a strategy with a Kalshi market or series and choose **Deploy for paper trading**. The worker polls public Kalshi quotes, paper-trades the saved revision, and logs market movement in percentage points and bot return as a percentage of its starting balance. A strategy can follow price rules, or turn on **Use agent**. The agent is available to admin accounts and to accounts on an active 10-bot plan. Requesting that plan records interest only. Set `active_plan` to `ten_bots` on the account when the plan is paid. The agent reads the contract title, the market rules, and the brief, then estimates the chance the event resolves YES. It chooses YES or NO, and the worker buys when that estimate is at least the minimum edge away from the quoted YES midpoint. It still applies the contract count, maximum cost, and cooldown. Chat infers the Kalshi market from the description. The agent does not search the web and does not place live orders. Replay keeps using the price rules so the same quotes stay repeatable. Set `OPENAI_API_KEY` on the worker for agent paper runs. The worker asks about once every five minutes. For strategies that can buy either side, the displayed market price follows YES throughout the contract. An exact-market deployment completes at settlement. Series deployments carry the simulated balance to the next open contract. Stopping preserves that run’s activity, and deploying again starts a new virtual balance.

Apply the Supabase migrations, then copy `apps/worker/.env.example` to `apps/worker/.env` and set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Run `pnpm dev:worker` locally. The worker advances each eligible run about every 10 seconds by default and serves health information on port 8080. Railway starts the same build with `node apps/worker/dist/index.js`. The worker needs no Kalshi credentials.

## Managed accounts

Apply the Supabase migrations and set the server-only `SUPABASE_SECRET_KEY` on the Next.js deployment. The Expo app uses its existing `EXPO_PUBLIC_API_URL` to reach that deployment.

1. Sign in as a Diskari admin on web or mobile. In **Settings → Managed accounts**, create an account with a dedicated email you control and a password. Sign into that account directly to build bots, publish saved revisions, or manage paper runs by hand. The account uses the same trial and plan rules as other members. The email’s local part is its public Feed name.
2. Back in the admin account, select **Grant Codex access** beside the managed account. Copy the one-time token into a secret environment variable for the Codex process. Use a different variable and a distinct connection name for each managed account.
3. Add the Diskari MCP endpoint to Codex. Set the URL to your Next.js deployment and ensure the environment variable is available each time Codex starts.

   ```sh
   codex mcp add diskari-market-lab --url https://your-diskari-origin.example/api/mcp \
     --bearer-token-env-var DISKARI_MARKET_LAB_TOKEN
   ```

4. Ask Codex to list the account’s saved bots, publish a particular revision with your note, or start or stop its paper run. Publishing runs only on request. In Settings, **Replace token** invalidates the current token and shows a new one. **Revoke access** disables the connection.

The public trading profile supports Feed publication and starting and stopping paper runs. The beta profile supports joining a paper round with a saved bot revision.

## Synthetic paper-trading beta

Use a separate Supabase project, Next.js deployment, Expo build, and Railway worker for the beta. Apply the repository migrations to that project, then set its profile once in the Supabase SQL editor:

```sql
update diskari_private.trading_config set profile = 'beta' where singleton;
```

- Point both apps and the worker at that project. Set `DISKARI_TRADING_PROFILE=beta` for Next.js and the worker. Set `EXPO_PUBLIC_DISKARI_TRADING_PROFILE=beta` when building Expo, and point `EXPO_PUBLIC_API_URL` to the beta Next.js deployment.
- Set the beta web origin in `AUTH_SITE_URL`. Allow the beta web and Expo auth callbacks in Supabase, including `diskari-beta://auth/callback` for installed apps. The beta builds use separate iOS and Android app IDs.
- Set `OPENAI_API_KEY` on the Next.js server and `SUPABASE_SERVICE_ROLE_KEY` on the worker. Leave the Kalshi environment variables unset in beta. Use the existing Railway build and start commands and check that `/health` reports the beta profile and a recent successful poll before inviting testers.
- Give testers time for a fresh quarter-hour round. Ask them to describe, apply, and save a strategy, run it, then explain a fill using the matched rule and observed value. After settlement, have them reopen the app and find their final balance and history. Note where they needed help. The **Buy YES and hold** example gives a simple path to a fill.

Run `supabase test db` against a local Supabase project to verify the paper beta database rules.

## Checks

```sh
pnpm typecheck
pnpm test
pnpm test:coverage
pnpm build
```

Coverage includes production TypeScript in both apps and both shared packages. The CI gate requires 80% line, statement, and function coverage and 70% branch coverage. Open `coverage/index.html` after a coverage run for the file breakdown. To run just the replay and core suites, use `pnpm --filter @diskari/core test`.

### Replay smoke tests

Both tests sign in to a disposable local Supabase project, save a seeded draft as version 1, and replay the built-in **March rate decision** quotes. They check the same entry, settlement, and simulated net P&L. The runner also verifies the saved revision in Supabase. Each run needs Docker and Supabase CLI 3.8.0 and uses the local Supabase ports in the 59300 range.

```sh
pnpm exec playwright install --only-shell chromium
pnpm test:replay:e2e web
```

For mobile, use macOS with Xcode, CocoaPods, and Maestro 2.14.0. Use a dedicated iOS simulator because the test clears Diskari’s app data on it.

```sh
xcrun simctl list devices available
pnpm test:replay:e2e ios <simulator-udid>
```

Required CI runs the web test. Run the iOS test on a simulator and find failure diagnostics in `output/maestro/`. Web failure traces are in `output/playwright/`.
