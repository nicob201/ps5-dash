# PS5 Deals Watcher

Get a Telegram message when a PS5 game on your watchlist goes on sale. There is no server and no database: GitHub Actions checks the prices and GitHub Pages hosts the web app.

**[Open the web app](https://nicob201.github.io/ps5-dash/)**

![The web app: a watchlist of discounted games with their prices and end dates](docs/screenshot.png)

## Features

- Prices are checked every 3 hours, and right after you add a game.
- One message per offer: you hear about it again only if the price or the end date changes.
- PS Plus discounts are included and labeled. Games that are free through the PS Plus Game Catalog do not count as a discount.
- Add and remove games from the web app with a GitHub token. Without one, the page is read-only.
- US PlayStation Store, prices in USD. Dates are shown in Argentina time (UTC-3).

## How it works

```
web app (GitHub Pages) ──► commits watchlist.json to the `data` branch
                       └─► starts the `check` workflow
                                      │
`check` workflow (every 3 h) ─────────┘
    reads the watchlist → reads each PS Store page
    → sends a Telegram message for each new offer
    → commits prices.json to the `data` branch

web app ◄── reads both files through the GitHub API
```

TypeScript throughout. The web app is React and Vite; the checker has no dependencies. [PLAN.md](PLAN.md) explains the design decisions.

## Run your own

1. **Fork** this repo. In your fork, enable Actions in the **Actions** tab, including the scheduled `check` workflow, and set **Settings → Pages → Source** to **GitHub Actions**.
2. **Point the code at your fork.** Replace `nicob201` (and `ps5-dash`, if you renamed the repo) in `checker/check.ts`, `checker/check.test.ts`, `vite.config.ts`, `web/src/App.tsx` and `web/src/github.ts`. Push to `main`, which deploys the web app.
3. **Create a Telegram bot** with [@BotFather](https://t.me/BotFather) and send it `/start`. Your chat id is in `https://api.telegram.org/bot<token>/getUpdates`.
4. **Add the secrets** to an environment that only `main` can use. In **Settings → Environments**, create `telegram` and limit its deployment branches to `main`, then:
   ```sh
   gh secret set TELEGRAM_BOT_TOKEN --env telegram
   gh secret set TELEGRAM_CHAT_ID --env telegram
   ```
   Also protect `main` so it only takes pull requests, with no bypass for admins. The token in your browser can push code, and this keeps it away from the secrets.
5. **Create the `data` branch**, which holds only the data:
   ```sh
   git switch --orphan data
   echo '[]' > watchlist.json
   git add watchlist.json
   git commit -m "Add empty watchlist"
   git push origin data
   git switch main
   ```
6. **Run the `check` workflow once** from the Actions tab. It creates `prices.json`.
7. **Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new)** limited to your fork, with read and write access to **Contents** and **Actions**. Paste it into your web app. It is stored only in that browser.

To add a game, paste its PS Store product link (`store.playstation.com/en-us/product/...`).

## Development

Needs Node 24.12 or later.

```sh
npm ci
npm run dev     # web app
npm run check   # type check, tests and build
```

To run the checker locally, which sends real Telegram messages:

```sh
git worktree add data data
TELEGRAM_BOT_TOKEN=... TELEGRAM_CHAT_ID=... node checker/check.ts
```

## Limitations

- The PS Store has no public API, so the checker reads the data embedded in each product page. If Sony changes the page, the workflow run fails and GitHub emails you.
- Without a token, GitHub allows 60 API requests per hour per IP, and each page load uses 2.
- GitHub pauses scheduled workflows after 60 days without repository activity. The checker commits at least every 30 days to avoid it; if the schedule stops anyway, enable it again in the Actions tab.

## License

[MIT](LICENSE). Not affiliated with Sony; game names and cover art belong to their owners.
