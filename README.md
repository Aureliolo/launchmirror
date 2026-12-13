# Launchmirror

Launchmirror is a daily agent for a Solana token's team: it drafts a market update from CoinGecko data, ranks the token against pools launched beside it, and the team signs it so any holder can check onchain that the token's own authority posted it.

Built for the Superteam x CoinGecko Long Tail hackathon, AI Agents track.

Live app: https://launchmirror.auroso.workers.dev

Demo video: https://youtu.be/3XIbnJl3Or8

![Home page with the agent's log](docs/screenshots/home.png)

## What it does

- **Ranking.** The token's rank among pools on the same dex launched around the same time, with the peer median beside each rank.
- **Watch.** One snapshot of each watched token a day, with alerts on falling liquidity or holders and on growing wallet concentration.
- **Compare.** A side-by-side table, scatter and 24-hour overlay against chosen peers.
- **Update.** A community update drafted from the figures, signed by the team's wallet and checked on the verify page.

![Heartbeat ranked against its peers](docs/screenshots/ranking.png)

![The drafted update with the sign panel](docs/screenshots/update.png)

## What the agent did on its own

A Cloudflare cron trigger runs every hour and takes one snapshot of every watched token a day. On 13 Dec 2026 at 00:00 UTC it snapshotted 8 tokens and raised an alert on Justice for punch: "Holders fell", which fires when holders fall by 10% or more. Open the [home page](https://launchmirror.auroso.workers.dev) and look under "What the agent did" to see the full log.

## How Coingecko API is used

All market data comes from the CoinGecko onchain API (Pro key, Analyst plan). These are the endpoints the worker calls:

| Endpoint | What it feeds |
| --- | --- |
| `/onchain/networks/solana/tokens/{mint}/info` | Name, image, holders, GT Score, launchpad details |
| `/onchain/networks/solana/tokens/{mint}/pools` | Price, fully diluted value, liquidity, 24h volume, price change, buys, sells and traders of the main pool |
| `/onchain/networks/solana/tokens/{mint}/top_holders` | Top 10 holder share |
| `/onchain/networks/solana/tokens/{mint}/holders_chart` | Holder history, read once when a token joins the watch list |
| `/onchain/networks/solana/pools/{pool}` | The main pool's dex and creation time |
| `/onchain/networks/solana/pools/{pool}/ohlcv/minute` | The 24-hour price chart, and the peer charts |
| `/onchain/networks/solana/pools/{pool}/ohlcv/hour` | The 7-day price chart |
| `/onchain/pools/megafilter` | The peer set: pools on the same dex created around the token's pool, with at least 1,000 USD liquidity |
| `/onchain/networks/solana/pools/{pool}/trades` | Recent trades of the main pool |
| `/onchain/networks/solana/tokens/multi/{mints}` | Names and logos for the agent log and the peer lists |
| `/onchain/networks/solana/new_pools` | The "New on Solana" list: the newest pump.fun and PumpSwap launches |
| `/onchain/search/pools` | Search by name, ticker or mint address |

Peers are pools launched within 12 hours either side of the token's pool, narrowed in a busy hour until every pool in the window is counted. Ranks count only peers that traded at least $1,000 in the last day, and a set that is too thin is not ranked. Replies are cached in Workers KV.

## How Solana is used

The signed transaction carries one Memo instruction, `launchmirror:v1:<mint>:<sha256>`, where the hash covers the exact update text. The team's own wallet signs through Wallet Standard, so the app never holds a key. The verify page runs in the visitor's browser against Solana RPC. It reads the memo, hashes the pasted text and checks that the signer is the token's update authority, mint authority or creator, and it reports which one matched or that none did. The devnet example is signed for a test token I created: [verify it](https://launchmirror.auroso.workers.dev/verify?sig=21yo64ZBkCWS2Cwa2k3qtRQjtYgdD69aJrxFFsarueDmMX5DXwaYeqNcR6T6jz6rw5F7twaWMXhwmFM95ncYM1Sm&cluster=devnet) and press "Paste the example text".

## AI rewrite

The Rewrite button puts the update in new words using Llama 3.3 70B on Cloudflare Workers AI. The browser keeps the reply only if every figure is kept and no number was added. Otherwise the original draft stays.

## Setup

You need Node 22.19 or newer.

Try it without a key, on recorded data:

```sh
npm ci
npm run dev:mock
```

Run it on live data. This needs a CoinGecko Pro API key. Copy `.dev.vars.example` to `.dev.vars` and set `CG_API_KEY`. `.env.example` lists the same variable.

```sh
npm ci
cp .dev.vars.example .dev.vars
npm run build
npx wrangler dev
```

Open http://localhost:8787.

## Development

```sh
npm run gate
```

Data from [CoinGecko](https://www.coingecko.com).
