# Launchmirror

For Solana token teams who today post DexScreener screenshots and numbers that holders cannot check. Launchmirror shows your token the way traders see it, with a source on every number. It ranks the token against pools launched beside it and watches it once a day. It drafts a community update, and your team signs it on Solana so holders can verify it.

Live demo: https://launchmirror.auroso.workers.dev

Try it with a public token that is not ours: mihao, `4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump`.

![Token page with its figures](docs/screenshots/token-page.png)

## What it does

- **Mirror.** Price, fully diluted value, liquidity, 24h volume, buys, sells, traders, holders, top 10 share and GT Score. Each figure has a CG badge that opens its source. A figure without a source is never shown.
- **Peers.** Percentile ranks and peer medians against pools on the same dex created around your pool.
- **Watch.** One snapshot a day per token. The hourly cron works through the list. Check now runs at most once an hour per token. Alerts appear on the page and in the agent activity list. Nothing is sent anywhere else.
- **Update.** A draft where every number is footnoted with its source.
- **Sign and verify.** The team signs the update in a wallet. Anyone can check it on the verify page.

![Peer ranks and the daily watch](docs/screenshots/peers-watch.png)

## How Coingecko API is used

All market data comes from the CoinGecko onchain API (Pro key, Analyst plan). These are the endpoints the worker calls:

| Endpoint | What it feeds |
| --- | --- |
| `/onchain/networks/solana/tokens/{mint}/info` | Name, image, holders, GT Score, launchpad details |
| `/onchain/networks/solana/tokens/{mint}/pools` | Price, fully diluted value, liquidity, 24h volume, price change, buys, sells and traders of the main pool |
| `/onchain/networks/solana/tokens/{mint}/top_holders` | Top 10 holder share |
| `/onchain/networks/solana/tokens/{mint}/holders_chart` | Holder history, read once when a token joins the watch list |
| `/onchain/networks/solana/pools/{pool}` | The main pool's dex and creation time |
| `/onchain/pools/megafilter` | The peer set: pools on the same dex created around the token's pool, with at least 1,000 USD liquidity |

The page shows each figure's endpoint and fetch time. The update numbers each figure and ends with its fetch time and the GeckoTerminal source page. The peer window starts at 12 hours either side of the token's pool and narrows, down to one minute, until the pools in it fit what the page cap reads in full, so a busy launch hour is not ranked against a different market.

The watch raises an alert when liquidity falls by 30% or more, holders fall by 10% or more, one wallet gains 5 points of supply, or the top 10 gain 10 points.

Data provided by [CoinGecko](https://www.coingecko.com/en/api).

## How Solana is used

The signed transaction carries one Memo instruction, `launchmirror:v1:<mint>:<sha256>`. The hash covers the exact update text, so one changed character breaks the match. The founder's own wallet signs through Wallet Standard (Phantom, Solflare and others). The app never holds a key.

![The drafted update with the sign panel](docs/screenshots/drafted-update.png)

The verify page runs in the visitor's browser against Solana RPC. It reads the memo, hashes the pasted text and compares. It then checks that the signer is one of:

- the update authority (Token-2022 metadata or Metaplex), except the shared pump.fun key
- the mint authority
- the creator: the one stored in the pump.fun bonding curve, or else the wallet that paid for the transaction that created the mint

The result says which one matched, or that none did.

Devnet example, for a test token we created: [verify it](https://launchmirror.auroso.workers.dev/verify?sig=21yo64ZBkCWS2Cwa2k3qtRQjtYgdD69aJrxFFsarueDmMX5DXwaYeqNcR6T6jz6rw5F7twaWMXhwmFM95ncYM1Sm&cluster=devnet) and press "Paste the example text", or open it on [Solana Explorer](https://explorer.solana.com/tx/21yo64ZBkCWS2Cwa2k3qtRQjtYgdD69aJrxFFsarueDmMX5DXwaYeqNcR6T6jz6rw5F7twaWMXhwmFM95ncYM1Sm?cluster=devnet). Details are in `deployments/devnet.json`.

![The devnet example verified](docs/screenshots/verify-devnet.png)

## AI rewrite

The draft is reworded by Llama 3.3 70B on Cloudflare Workers AI. It needs no key, is capped at 100 new rewrites a day and is cached for a week. A visitor can use their own Anthropic or OpenAI key instead. It stays in the browser and goes only to that provider. Either way the browser checks the reply: every figure token kept, no pinned line changed, no new number.

## Setup

You need Node 22.19 or newer.

**Try it without a key.** This serves recorded data for two tokens, so no CoinGecko key and no Cloudflare login are needed:

```sh
npm ci
npm run dev:mock
```

Open http://localhost:8787 and use the mints `D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump` (pump.fun) or `2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY` (Meteora DBC). The AI rewrite is stubbed there and returns the draft unchanged.

**Run it on live data.** This needs a CoinGecko **Pro** API key. The worker calls `pro-api.coingecko.com`, so a Demo key will not work.

```sh
npm ci
cp .dev.vars.example .dev.vars   # put your key in CG_API_KEY
npm run build
npx wrangler dev
```

Open http://localhost:8787. Without a key the page says that `CG_API_KEY` is not set. The AI binding always runs on Cloudflare, even locally, so `npx wrangler dev` will not start until you run `npx wrangler login`. It then uses the account's Workers AI allowance. To run without a Cloudflare login, use `npx wrangler dev --local`. The AI rewrite is not available there, so the page shows the original draft.

`.env.example` lists the one variable, `CG_API_KEY`. Wrangler reads it locally from `.dev.vars`.

Run every check (types, lint, format, tests, build) with `npm run gate`.

To deploy to Cloudflare Workers:

```sh
npx wrangler login
npx wrangler secret put CG_API_KEY
npm run deploy
```

The watch keeps its state in a Workers KV namespace bound as `WATCH`.
