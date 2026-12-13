# Launchmirror

Launchmirror is a daily agent for a Solana token's team: it drafts a market update from CoinGecko data, ranks the token against pools launched beside it, and the team signs it so any holder can check onchain that the token's own authority posted it.

See it in two clicks: [open a live token](https://launchmirror.auroso.workers.dev/?mint=7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump), then the [devnet verify link](https://launchmirror.auroso.workers.dev/verify?sig=21yo64ZBkCWS2Cwa2k3qtRQjtYgdD69aJrxFFsarueDmMX5DXwaYeqNcR6T6jz6rw5F7twaWMXhwmFM95ncYM1Sm&cluster=devnet) and press "Paste the example text".

**What sets it apart.** Anyone can sign a memo. Launchmirror's verify page also checks who signed. The signer must be the token's update authority, mint authority or creator. Any other wallet is reported as none of them.

Live demo: https://launchmirror.auroso.workers.dev

The example token is TwoStrangers, a pump.fun token I did not create. On 12 Dec 2026 it ranked #1 of 64 PumpSwap pools by 24h volume ($1.71M), and #4 by liquidity ($106k). Pools are the ones launched within 2 hours 29 minutes either side of it.

![Token page with its figures](docs/screenshots/token-page.png)

## What it does

- **Mirror.** Ten market figures from CoinGecko, each with a CG badge naming its source.
- **Peers.** The token's rank among pools on the same dex launched around the same time, with the peer median beside each rank.
- **Watch.** The agent takes one snapshot of each watched token a day, with no one pressing a button. It raises an alert when liquidity falls by 30% or more, holders fall by 10% or more, one wallet gains 5 points of supply, or the top 10 gain 10 points. A Check now button takes one on demand, at most once an hour per token.
- **Compare.** A side-by-side table, scatter and 24-hour overlay of the token against chosen peers, shown only for launchpad tokens with at least 10 peers.
- **Trading and pools.** 24h trading activity, every pool the token trades in (first page), and a 7-day price chart.
- **Update.** A community update drafted from the figures. Each figure has a footnote with its fetch time and GeckoTerminal page.
- **Sign and verify.** The team signs the update in its wallet. Anyone can check it on the verify page.

![Peer ranks and the daily watch](docs/screenshots/peers-watch.png)

This screenshot comes from the key-free mock: its peer volumes, charts and watch history are synthetic, not CoinGecko data.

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

Peers are pools launched within 12 hours either side of the token's pool. The worker reads at most 200 pools, so in a busy hour it narrows the window, down to one minute, until every pool in it is counted.

Data provided by [CoinGecko](https://www.coingecko.com/en/api).

## How Solana is used

The signed transaction carries one Memo instruction, `launchmirror:v1:<mint>:<sha256>`. The hash covers the exact update text, so a single changed character breaks the match. The team's own wallet signs through Wallet Standard (Phantom, Solflare and others). The app never holds a key.

![The drafted update with the sign panel](docs/screenshots/drafted-update.png)

The verify page runs in the visitor's browser against Solana RPC. It reads the memo, hashes the pasted text and compares. It then checks that the signer is one of:

- the update authority (Token-2022 metadata or Metaplex), except the shared pump.fun key
- the mint authority
- the creator: the one stored in the pump.fun bonding curve, or else the wallet that paid for the transaction that created the mint

The result says which one matched, or that none did.

The devnet example is signed for a test token I created, so it shows the mechanism and not a team using it. [Verify it](https://launchmirror.auroso.workers.dev/verify?sig=21yo64ZBkCWS2Cwa2k3qtRQjtYgdD69aJrxFFsarueDmMX5DXwaYeqNcR6T6jz6rw5F7twaWMXhwmFM95ncYM1Sm&cluster=devnet), or open it on [Solana Explorer](https://explorer.solana.com/tx/21yo64ZBkCWS2Cwa2k3qtRQjtYgdD69aJrxFFsarueDmMX5DXwaYeqNcR6T6jz6rw5F7twaWMXhwmFM95ncYM1Sm?cluster=devnet). Details are in `deployments/devnet.json`.

![The devnet example verified](docs/screenshots/verify-devnet.png)

## AI rewrite

Llama 3.3 70B on Cloudflare Workers AI can rewrite the opening line of the update, written above the draft. The browser rejects the rewrite if it changes any draft line or adds a number.

## Setup

You need Node 22.19 or newer.

**Try it without a key.** This serves recorded data for two tokens, with synthetic charts, peer volumes and watch history, so no CoinGecko key and no Cloudflare login are needed:

```sh
npm ci
npm run dev:mock
```

Open http://localhost:8787, click one of the two examples on the home page, or use the mints `3yEaiiDXzAsvSkEpoksMH6UPMhoMym1bwDTfqyd4pump` (Heartbeat, pump.fun) or `7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump` (TwoStrangers, Meteora DBC). The AI rewrite is stubbed there and returns the update unchanged.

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

The watch keeps its state in a Workers KV namespace bound as `WATCH`.
