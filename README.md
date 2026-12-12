# Launchmirror

Token teams post numbers in Telegram and on X. Holders cannot tell when those numbers were taken, where they came from, or whether the team really posted them. Launchmirror shows a Solana token the way traders see it, with a source on every number. The team signs an update on Solana, and holders can check it.

Live demo: https://launchmirror.auroso.workers.dev

Try it with a public token I did not create: mihao, `4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump`.

![Token page with its figures](docs/screenshots/token-page.png)

## What it does

- **Mirror.** Price, fully diluted value, liquidity, 24h volume, buys, sells, traders, holders, top 10 share and GT Score. Each figure has a CG badge that shows its source.
- **Peers.** The token's rank among pools on the same dex launched within 12 hours of it, for example #1 of 59, with the peer median beside each rank.
- **Watch.** The watch is the agent. It takes one snapshot of each watched token a day, with no one pressing a button. A Check now button takes one on demand, at most once an hour per token. The watch compares each snapshot with the one before and raises an alert when liquidity falls by 30% or more, holders fall by 10% or more, one wallet gains 5 points of supply, or the top 10 gain 10 points. Alerts appear on the page and in the activity list. Nothing is sent anywhere else.
- **Update.** A community update drafted from the figures above.
- **Sign and verify.** The team signs the update in its wallet. Anyone can check it on the verify page.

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

In the update, each figure has a footnote with its fetch time and GeckoTerminal page.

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

Devnet example, for a test token I created: [verify it](https://launchmirror.auroso.workers.dev/verify?sig=21yo64ZBkCWS2Cwa2k3qtRQjtYgdD69aJrxFFsarueDmMX5DXwaYeqNcR6T6jz6rw5F7twaWMXhwmFM95ncYM1Sm&cluster=devnet) and press "Paste the example text", or open it on [Solana Explorer](https://explorer.solana.com/tx/21yo64ZBkCWS2Cwa2k3qtRQjtYgdD69aJrxFFsarueDmMX5DXwaYeqNcR6T6jz6rw5F7twaWMXhwmFM95ncYM1Sm?cluster=devnet). Details are in `deployments/devnet.json`.

![The devnet example verified](docs/screenshots/verify-devnet.png)

## AI rewrite

Llama 3.3 70B on Cloudflare Workers AI can rewrite the opening line of the update. The rest stays word for word. It needs no key, is capped at 100 new rewrites a day, and each rewrite is cached for a week. A visitor can use their own Anthropic or OpenAI key instead. The key stays in the browser and goes only to that provider. Either way the browser rejects the rewrite if it changes any other line or writes a number of its own.

## Setup

You need Node 22.19 or newer.

**Try it without a key.** This serves recorded data for two tokens, so no CoinGecko key and no Cloudflare login are needed:

```sh
npm ci
npm run dev:mock
```

Open http://localhost:8787 and use the mints `D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump` (pump.fun) or `2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY` (Meteora DBC). The AI rewrite is stubbed there and returns the update unchanged.

**Run it on live data.** This needs a CoinGecko **Pro** API key. The worker calls `pro-api.coingecko.com`, so a Demo key will not work.

```sh
npm ci
cp .dev.vars.example .dev.vars   # put your key in CG_API_KEY
npm run build
npx wrangler dev
```

Open http://localhost:8787. Without a key the page says that `CG_API_KEY` is not set. The AI binding always runs on Cloudflare, even locally, so `npx wrangler dev` will not start until you run `npx wrangler login`. It then uses the account's Workers AI allowance. To run without a Cloudflare login, use `npx wrangler dev --local`. The AI rewrite is not available there, so the page shows the original update.

The key goes in `.dev.vars`. `.env.example` lists the same variable for tools that expect that name.

Run every check (types, lint, format, tests, build) with `npm run gate`.

To deploy to Cloudflare Workers:

```sh
npx wrangler login
npx wrangler secret put CG_API_KEY
npm run deploy
```

The watch keeps its state in a Workers KV namespace bound as `WATCH`.
