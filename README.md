# Launchmirror

Launchmirror is a daily agent for a Solana token's team: it drafts a market update from CoinGecko data, ranks the token against pools launched beside it, and the team signs it so any holder can check onchain that the token's own authority posted it.

See it in two clicks: [open a live token](https://launchmirror.auroso.workers.dev/?mint=7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump), then the [devnet verify link](https://launchmirror.auroso.workers.dev/verify?sig=21yo64ZBkCWS2Cwa2k3qtRQjtYgdD69aJrxFFsarueDmMX5DXwaYeqNcR6T6jz6rw5F7twaWMXhwmFM95ncYM1Sm&cluster=devnet) and press "Paste the example text".

**What sets it apart.** Anyone can sign a memo. Launchmirror's verify page also checks who signed. The signer must be the token's update authority, mint authority or creator. Any other wallet is reported as none of them.

Live demo: https://launchmirror.auroso.workers.dev

The example token is TwoStrangers, a pump.fun token I did not create. On 12 Dec 2026 it ranked #1 of 64 PumpSwap pools by 24h volume ($1.71M), and #4 by liquidity ($106k). Pools are the ones launched within 2 hours 29 minutes either side of it.

![Home page with the agent's log](docs/screenshots/home.png)

## What it does

- **Mirror.** Ten market figures from CoinGecko, each with a CG badge naming its source.
- **Peers.** The token's rank among pools on the same dex launched around the same time, with the peer median beside each rank.
- **Watch.** The agent takes one snapshot of each watched token a day, with no one pressing a button. It raises an alert when liquidity falls by 30% or more, holders fall by 10% or more, one wallet gains 5 points of supply, or the top 10 gain 10 points. A Check now button takes one on demand, at most once an hour per token.
- **Compare.** A side-by-side table, scatter and 24-hour overlay of the token against chosen peers, shown only for launchpad tokens with at least 3 live peers.
- **Trading and pools.** 24h trading activity, every pool the token trades in (first page), and a 7-day price chart.
- **Update.** A community update drafted from the figures. Each figure has a footnote with its fetch time and GeckoTerminal page. A Rewrite button puts it in new words (see AI rewrite).
- **Sign and verify.** The team signs the update in its wallet. Anyone can check it on the verify page.

A token page has a left-hand list of views: Overview, Trading, Pools, Ranking, Side by side, Charts, Watch and Update. Pools, Side by side and Charts appear only when the data supports them.

![Heartbeat ranked against its peers](docs/screenshots/ranking.png)

![Heartbeat side by side with three peers](docs/screenshots/side.png)

The screenshots are of the live site, with data from CoinGecko, and show Heartbeat, `3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump`, on 13 Dec 2026.

## What the agent did on its own

The agent runs from a Cloudflare cron trigger, with no one pressing a button. Each night at 00:00 UTC it takes one snapshot of every watched token and records what it found. These entries come from [`/api/activity`](https://launchmirror.auroso.workers.dev/api/activity), the log the site keeps:

- **13 Dec 2026, 00:00 UTC.** Snapshot of 8 watched tokens: Heartbeat, Claudia, CoT, Justice For Poppy, Justice for punch, Claudeligula, TwoStrangers and Kosmo the Corgi.
- **13 Dec 2026, 00:00 UTC.** Alert on Justice for punch (`7gMi...pump`): "Holders fell". The rule fires when holders fall by 10% or more since the last snapshot.
- **12 Dec 2026, 19:00 UTC.** Snapshot taken for Heartbeat. It checked liquidity, holders and the top 10 wallets.

Heartbeat's snapshots recorded 6,121 holders on 12 Dec and 6,674 on 13 Dec, so none of its rules fired.

Anyone can see the same log. Open the [home page](https://launchmirror.auroso.workers.dev) and look under "What the agent did". Alerts are marked in red, and "Alerts only" hides the rest. The Watch view of a token shows its own history, rules and alerts.

## How Coingecko API is used

All market data comes from the CoinGecko onchain API (Pro key, Analyst plan). These are the endpoints the worker calls:

| Endpoint | What it feeds |
| --- | --- |
| `/onchain/networks/solana/tokens/{mint}/info` | Name, image, holders, GT Score, launchpad details |
| `/onchain/networks/solana/tokens/{mint}/pools` | Price, fully diluted value, liquidity, 24h volume, price change, buys, sells and traders of the main pool |
| `/onchain/networks/solana/tokens/{mint}/top_holders` | Top 10 holder share, leaving out labelled pool and vault wallets |
| `/onchain/networks/solana/tokens/{mint}/holders_chart` | Holder history, read once when a token joins the watch list |
| `/onchain/networks/solana/pools/{pool}` | The main pool's dex and creation time |
| `/onchain/networks/solana/pools/{pool}/ohlcv/minute` | The 24-hour price chart: 15-minute closes of the main pool, and the peer charts in the comparison |
| `/onchain/networks/solana/pools/{pool}/ohlcv/hour` | The 7-day price chart |
| `/onchain/pools/megafilter` | The peer set: pools on the same dex created around the token's pool, with at least 1,000 USD liquidity |
| `/onchain/networks/solana/pools/{pool}/trades` | Recent trades of the main pool |
| `/onchain/networks/solana/tokens/multi/{mints}` | Names and logos for the agent log and the peer lists |
| `/onchain/networks/solana/new_pools` | The "New on Solana" list: the newest pump.fun and PumpSwap launches |
| `/onchain/search/pools` | Search by name, ticker or mint address |

Peers are pools launched within 12 hours either side of the token's pool. The worker reads at most 10 pages of 20 pools, so in a busy hour it narrows the window, down to one minute, until every pool in it is counted. Ranks count only peers that traded at least $1,000 in the last day. When fewer than 20 did, the window widens until enough did or the widest window is reached, and a set that is still too thin is not ranked. Replies are cached in Workers KV for a short time to stay inside the rate limit.

Data provided by [CoinGecko](https://www.coingecko.com/en/api).

## How Solana is used

The signed transaction carries one Memo instruction, `launchmirror:v1:<mint>:<sha256>`. The hash covers the exact update text, so a single changed character breaks the match. The team's own wallet signs through Wallet Standard (Phantom, Solflare and others). The app never holds a key.

![The drafted update with the sign panel](docs/screenshots/update.png)

The verify page runs in the visitor's browser against Solana RPC. It reads the memo, hashes the pasted text and compares. It then checks that the signer is one of:

- the update authority (Token-2022 metadata or Metaplex), except the shared pump.fun key
- the mint authority
- the creator: the one stored in the pump.fun bonding curve, or else the wallet that paid for the transaction that created the mint

The result says which one matched, or that none did.

The devnet example is signed for a test token I created, so it shows the mechanism and not a team using it. [Verify it](https://launchmirror.auroso.workers.dev/verify?sig=21yo64ZBkCWS2Cwa2k3qtRQjtYgdD69aJrxFFsarueDmMX5DXwaYeqNcR6T6jz6rw5F7twaWMXhwmFM95ncYM1Sm&cluster=devnet), or open it on [Solana Explorer](https://explorer.solana.com/tx/21yo64ZBkCWS2Cwa2k3qtRQjtYgdD69aJrxFFsarueDmMX5DXwaYeqNcR6T6jz6rw5F7twaWMXhwmFM95ncYM1Sm?cluster=devnet). Details are in `deployments/devnet.json`.

## AI rewrite

The Rewrite button on the Update view puts the whole update in new words, in a calm tone. It uses Llama 3.3 70B on Cloudflare Workers AI through `/api/reword`, with a cap of 100 rewrites a day. The worker gives the model each figure as a `{fig:...}` token and the value behind it for reading only. The browser then checks the reply and keeps it only if every draft line is reworded, every `{fig:...}` token is kept, and no number was added that the evidence does not hold. If a reply fails, it asks once more with a stricter prompt. If that fails too, the original draft stays and a plain line says why.

Visitors can also use their own Anthropic or OpenAI key under "Use your own AI key". The key stays in the browser tab and goes only to that provider, never to this worker. The same check applies to its reply.

## Setup

You need Node 22.19 or newer.

**Try it without a key.** This serves recorded data for two tokens, with synthetic charts, peer volumes and watch history, so no CoinGecko key and no Cloudflare login are needed:

```sh
npm ci
npm run dev:mock
```

Open http://localhost:8787, click one of the two examples on the home page, or use the mints `3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump` (Heartbeat, pump.fun) or `7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump` (TwoStrangers, Meteora DBC). The AI rewrite is stubbed there, so a rewrite is rejected and the original draft stays.

**Run it on live data.** This needs a CoinGecko **Pro** API key. The worker calls `pro-api.coingecko.com`, so a Demo key will not work.

```sh
npm ci
cp .dev.vars.example .dev.vars   # put your key in CG_API_KEY
npm run build
npx wrangler dev
```

Open http://localhost:8787. Without a key the page says that `CG_API_KEY` is not set. `npx wrangler dev` needs `npx wrangler login` for the AI binding. `npx wrangler dev --local` runs without it and skips the rewrite.

The key goes in `.dev.vars`. `.env.example` lists the same variable for tools that expect that name.

Run every check (types, lint, format, tests, build) with `npm run gate`.

## Development

`npm run smoke:fit` builds the app, serves it with the mock worker and opens every view of both examples in headless Chromium at 1920x1080, 1440x900, 1280x800, 1280x720 and 390x844. It fails on a page scroll, on a scrolling pane that is not a long list, and on a phone view that is taller than the screen. It needs a browser once (`npx playwright install chromium`). Set `FIT_SHOTS` to a folder to keep a screenshot of each view.

To deploy to Cloudflare Workers:

```sh
npx wrangler login
npx wrangler secret put CG_API_KEY
npm run deploy
```

The watch, the agent log and the response cache keep their state in a Workers KV namespace bound as `WATCH`. A cron trigger runs every hour. Each run takes the day's snapshots for as many watched tokens as the subrequest limit allows, so every token gets one a day.
