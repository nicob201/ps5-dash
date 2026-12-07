# PS5 Deals Watcher: action plan

## Context
A free, personal project with a public GitHub repo. A web page lets me add or remove PS5 games from the PlayStation Store. When a game has **any discount** (PS Plus discounts included, labeled as such), a Telegram message is sent. Telegram only notifies; it takes no commands.

Decisions made:
- **Everything on GitHub.** The web app is React and is published on GitHub Pages. The price checker runs on GitHub Actions. The data lives as JSON files in the repo. There is no server or database to fall asleep.
- **One language: TypeScript.** There is no Go/Node backend, because no server is needed.
- **The web "login" is a GitHub token** (fine-grained, limited to this repo). It is stored only in the browser. Without the token, the page is read-only.

## Verified so far
- **PS Store US** (`store.playstation.com/en-us/product/<ID>`): the page embeds the prices as JSON (`<script type="application/json">`), with no login. A plain Node `fetch` with no browser headers gets a 200 with the full data. Each edition has a `Price` object inside the `GameCTA:...:<SKU>:...` entry, with these fields: `basePriceValue`, `discountedValue` (cents), `currencyCode: "USD"`, `endTime` (ms), `serviceBranding` (`PS_PLUS` for PS Plus discounts) and `isFree`. The name is in `Product:<ID>.name`. Real example on 2026-12-07: Spider-Man 2 Deluxe, US$79.99 → US$39.99.
- **GitHub API**: accepts browser calls (CORS `*` with PUT and `Authorization`), so the web app can write to the repo directly.
- **Node 24+** runs `.ts` files directly (type stripping is stable since v24.12). The checker needs no build step.
- **Risk 1:** GitHub pauses scheduled workflows in a public repo after 60 days with no activity.
- **Risk 2 (cleared 2026-12-07):** the PS Store does not block GitHub Actions IPs. In the Phase 0 spike, an `ubuntu-latest` runner with Node 24 `fetch` got a 200 with the prices.
- **Region:** US store (`en-us`), prices in USD, because the PSN account is from the US. It is one constant.

## Architecture
```
[React web on GitHub Pages] --(token)--> commit watchlist.json on branch `data`
                               --(token)--> POST workflow_dispatch of check.yml
                                                  │
[GitHub Actions: every 3 h + workflow_dispatch] ──┘
   read watchlist → fetch each PS Store page → parse price
   → new discount: Telegram sendMessage
   → commit prices.json on branch `data`
[Web] reads watchlist.json + prices.json from the GitHub API (?ref=data)
```
- **Separate `data` branch.** It is an orphan branch that holds only `watchlist.json` and `prices.json`, at its root. Automated commits stay out of the code history, and `main` only gets code through PRs.
- **Why not trigger on push to `data`:** a push runs only the workflows found in the pushed commit, and the orphan `data` branch has none. The web app calls `workflow_dispatch` instead.
- **Two files, one writer each.** Only the web app writes `watchlist.json` and only the Action writes `prices.json`, so the two never conflict.
- **The workflow uses `concurrency`**, so two checks never run at the same time.

### Data
- `watchlist.json`: `[{ "id": "UP9000-PPSA03016_00-MSM2DDE000000000", "addedAt": "..." }]`
- `prices.json`: `{ "updatedAt": "...", "games": { "<id>": { "name", "image", "base", "price", "currency", "psPlus", "endTime", "notified" } } }`
- **Anti-spam:** `notified` stores `"<price>:<endTime>"` of the last offer that was notified. A message is sent only when it changes (a new or deeper offer). It is cleared when the offer ends.

## Repo layout
```
ps5-dash/
  checker/psstore.ts        # parseProduct(html, id) and parseStoreLink(link): pure, no network, also used by the web
  checker/format.ts         # prices and UTC-3 dates, shared by the Telegram message and the web
  checker/psstore.test.ts   # node:test with a trimmed real fixture
  checker/fixtures/*.html   # real pages trimmed to their JSON blocks; the PS Plus one is synthetic
  checker/check.ts          # orchestrates: read watchlist, fetch, parse, Telegram, write prices.json
  web/index.html, web/src/{main.tsx, App.tsx, github.ts, github.test.ts}
  .github/workflows/check.yml   # cron every 3 h + workflow_dispatch
  .github/workflows/pages.yml   # Vite build → GitHub Pages
  package.json, tsconfig.json, vite.config.ts, README.md, LICENSE (MIT)
```
**Dependencies** (approved): `react`, `react-dom`, `vite`, `@vitejs/plugin-react`, `typescript`, `@types/react`, `@types/react-dom`, `@types/node`. The checker uses no libraries, only Node's `fetch`, `fs` and `node:test`.

## Phases

**Phase 0: spike.** A manual workflow fetches one PS Store page from GitHub Actions and checks that the prices are there.
- If the store blocks it, stop and rethink before writing anything else.

**Phase 1: setup (manual).**
1. `git init`, a public `ps5-dash` repo on GitHub, and a `data` branch with an empty `watchlist.json`.
2. Telegram: create the bot with @BotFather (it gives the token), send it `/start`, and get the `chat_id` via `getUpdates`.
3. Add repo secrets: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
4. Create a fine-grained token with access to `ps5-dash` only and two permissions: Contents: read/write and Actions: read/write (for `workflow_dispatch`).

**Phase 2: checker, test-first.**
- `parseProduct`:
  - Takes the `Price` objects from the `GameCTA` entries whose SKU starts with the product ID.
  - Uses the lowest `discountedValue`, and sets `psPlus` when that price carries `PS_PLUS`.
  - Skips prices that are free with a subscription (`isFree` and `isTiedToSubscription`): the PS Plus Game Catalog entry has `discountedValue: 0` and is access, not a discount.
  - Unverified: the shape of a real PS Plus discount. None was live on 2026-12-07, so its fixture is synthetic. Replace it with a real page during the next PS Plus sale.
  - Throws a clear error when the expected JSON is missing. That means Sony changed the page, and it is never ignored silently.
- `check.ts`:
  - Validates each ID with a regex before building the URL.
  - Waits 1 s between requests.
  - Collects errors, saves whatever succeeded, and exits 1 if anything failed. GitHub emails you when a scheduled workflow fails.
- Telegram message, plain text: `🔥 <name>: US$39.99 (was US$79.99, -50%) until 22/12 04:59 [PS Plus] <link>`, then a second line `Add or remove games: https://nicob201.github.io/ps5-dash/`. Dates and times are shown in UTC-3 (Argentina) as `dd/mm HH:mm`.
- **Against the 60-day pause:** if `updatedAt` is older than 30 days, rewrite `prices.json` even when nothing changed.
  - Unverified: that a push to a non-default branch counts as activity. If it does not, the fallback is re-enabling the workflow from the Actions tab.

**Phase 3: `check.yml` workflow.**
- Triggers: `schedule` (every 3 h) and `workflow_dispatch` (the web app sends it after each save).
- Steps: `actions/setup-node` (Node 24), checkout of `main` (the code) and of `data` (into a subfolder), then `node checker/check.ts`.
- Then it commits with `GITHUB_TOKEN` (`permissions: contents: write`). A commit made with that token does not trigger the workflow again, so there is no loop.

**Phase 4: web app.** A single screen:
- A token field, stored in `localStorage`, with a button to clear it.
- An input for a PS Store link. It checks that the link is `/product/<ID>` and extracts the ID. For a `/concept/` link, it asks for the specific edition.
- The list shows cover, name, price, discount %, end date, link, and a remove button. Dates and times are shown in UTC-3 (Argentina) as `dd/mm HH:mm`; the JSON files keep ISO/UTC.
- Saving does a PUT of `watchlist.json` with its `sha`. On a 409 it reloads and retries once. After adding a game it does a POST to `workflow_dispatch` of `check.yml` on `main`, and within about a minute the new game shows its name and price. Removing a game needs no check: the next scheduled run drops it from `prices.json`.
- `pages.yml` builds with Vite (`base: '/ps5-dash/'`) and deploys.
- Confirm the Pages action versions in the docs during implementation.

## Verification
- Local: `npx tsc --noEmit`, `node --test checker/*.test.ts` and `npx vite build`. All three must pass.
- Local checker against the live store, with a test `chat_id`: Spider-Man 2 Deluxe (on sale on 2026-12-07) must produce 1 message. A second run must produce 0 messages (anti-spam).
- On GitHub:
  1. Run `check.yml` manually and confirm the Telegram message arrives and a commit lands on `data`.
  2. Add a game from the published web app and confirm the Action runs and the game shows up with its price.
  3. Without a token, the page is read-only.

## Out of scope (add on request)
Search by game name (needs Sony's internal GraphQL API, which is fragile), a target price per game, multiple regions, price history, and ESLint.
