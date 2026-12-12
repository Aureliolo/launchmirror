# Launchmirror

A founder of a Solana launchpad token pastes the mint and sees the token the way traders do, ranked against fair peers on the same dex as its main pool and watched on a schedule. A community update is drafted with every number sourced, and the founder signs it on Solana so holders can check it came from the team.

Live demo: https://launchmirror.auroso.workers.dev

Two public example tokens are one click away on the page. They are not ours.

- Sailor, on pump-fun: `D7A9w1mcLBcJNED4x1ixfb1jnP8eN4MRiPS4vzbLpump`
- KOSMO, on meteora-dbc: `2UtVPeBPYWgb8Z2A1CyAwK8J6NbJBFgoNe2oeTi8BWeY`

Every number on the page is a figure with a source. A figure without one is never shown.

## Screenshots

The mirror, with the source of one figure open:

![The mirror with a source tooltip](docs/screenshots/mirror-source.png)

The rank against same-launchpad peers:

![Peer rank](docs/screenshots/peer-rank.png)

The drafted community update, with its numbered sources:

![Drafted community update](docs/screenshots/drafted-update.png)

## How Coingecko API is used

Everything about a token's market comes from the CoinGecko onchain API (Pro key, Analyst plan). The worker calls these CoinGecko endpoints and nothing else (the AI rewrite is a separate Workers AI call):

| Endpoint | What it feeds |
| --- | --- |
| `/onchain/networks/solana/tokens/{mint}/info` | Name, image, holder count, GT Score, launchpad details |
| `/onchain/networks/solana/tokens/{mint}/pools` | Price, fully diluted value, liquidity, 24h volume, price change, buys, sells and unique traders of the main pool |
| `/onchain/networks/solana/tokens/{mint}/top_holders` | Top 10 holder share |
| `/onchain/networks/solana/tokens/{mint}/holders_chart` | Holder history, read once when a token is added to the watch list |
| `/onchain/networks/solana/pools/{pool}` | The token's main pool (the deepest by liquidity): its dex and creation time |
| `/onchain/pools/megafilter` | The peer set: pools on the same dex created around the token's pool |

Every figure carries the endpoint it came from and the time it was fetched. On the page, the CG badge next to a number opens that source. In the drafted update, each number has a numbered footnote with the same two facts. A figure that cannot name its source is refused before it reaches the user.

Peers are fair by construction. The megafilter window is sized to launch density: it starts at 12 hours either side of the token's pool and narrows, down to one minute, until the pools in it fit what the page cap can read in full. A busy launch hour gives a narrow window and a quiet one gives a wide window, so a token is ranked against what launched beside it and not against a different market. Peers need at least 1,000 USD of liquidity. The rank is a percentile for liquidity, fully diluted value, 24h volume, 24h transactions, unique traders and price change.

An hourly cron works through the watch list so each watched token gets one snapshot a day from `pools`, `info` and `top_holders`. Adding a token seeds 30 days of holder history from `holders_chart`. It raises an alert when liquidity falls by 30% or more, holders fall by 10% or more, one wallet gains 5 points of supply, or the top 10 gain 10 points.

Data provided by [CoinGecko](https://www.coingecko.com/).

## How Solana is used

A community update is only worth something if holders can tell the team wrote it. Launchmirror anchors each update to the token on Solana.

**Memo.** The signed transaction carries one Memo program instruction:

```
launchmirror:v1:<mint>:<sha256>
```

`<mint>` is the token and `<sha256>` is the hash of the exact update text. Change one character of the text and the hash no longer matches.

**Signing.** The update is signed by the founder's own wallet through Wallet Standard (Phantom, Solflare and any other compliant wallet). The app never holds a key. Nothing is signed until the founder presses the button in the wallet.

**Verify.** Anyone can paste a transaction signature and the update text on the verify page, or open a share link of the form `/verify?sig=<signature>&cluster=<cluster>`. The check runs in the visitor's browser, straight against Solana RPC: mainnet calls go to `solana-rpc.publicnode.com`, because the official mainnet host refuses browser origins, and devnet calls go to `api.devnet.solana.com`. Publicnode keeps only recent mainnet history, so an older mainnet signature is checked on Solana Explorer. The page reads the memo, hashes the pasted text and compares the hash. It then matches the transaction's signer to the token, by any of:

- the update authority (Token-2022 metadata or Metaplex), except the shared pump.fun key that proves nothing about one creator
- the mint authority
- the creator: the creator stored in the pump.fun bonding curve, or else the fee payer of the transaction that created the mint

The result says which one matched, or says plainly that none did and why.

**Devnet example.** A real signed update on devnet, for a test token we created:

- Token `477aQphnoBE2v9jPRbgUZa3LPa24RRKds1vHX6LKGDXV`: [explorer](https://explorer.solana.com/address/477aQphnoBE2v9jPRbgUZa3LPa24RRKds1vHX6LKGDXV?cluster=devnet)
- Token creation: [explorer](https://explorer.solana.com/tx/4RRoqSKa74fcAcMyGMkEQecktdyKHhJSE5JN4PXDpgNrLWgVT2iuo11oYU7BrBAf2QBtANAGcZPejEATKJa1Sp8N?cluster=devnet)
- Signed update: [explorer](https://explorer.solana.com/tx/mNgJ1XH7bGUivpLs2x7Qu2arbM6jcU2PtMF9JwfFMGhC5vQbKkT7KhpWxPTboSuoBeTfdy4M1qoaJsdnoHCSdsL?cluster=devnet)

Its memo is `launchmirror:v1:477aQphnoBE2v9jPRbgUZa3LPa24RRKds1vHX6LKGDXV:ebff73066b69fa829454f6da86380ceb3bade514418dd234947cc6ddb8e54a85`. The details are in `deployments/devnet.json`.

## Setup

You need Node 22.19 or newer (developed on Node 26) and a CoinGecko **Pro** API key. The worker calls `pro-api.coingecko.com` and sends the key as `x-cg-pro-api-key`. It does not support the Demo base URL, so a Demo key will not work.

```sh
npm ci
cp .dev.vars.example .dev.vars   # then put your key in CG_API_KEY
npm run build
npx wrangler dev
```

`.env.example` lists the one variable, `CG_API_KEY`. Locally Wrangler reads it from `.dev.vars`.

Run every check (types, lint, format, tests, build):

```sh
npm run gate
```

Deploy to Cloudflare Workers:

```sh
npx wrangler login
npx wrangler secret put CG_API_KEY
npm run deploy
```

The watch keeps its state in a Workers KV namespace bound as `WATCH`. Wrangler creates it on first deploy.

The update is reworded by AI as soon as the draft appears, with a button to see the original draft. The default is keyless: the worker's `ai` binding runs Llama 3.3 70B on Cloudflare Workers AI, on the free plan, capped at 100 new rewrites a day and cached for a week. Or you pick Anthropic or OpenAI and paste your own key, which stays in the browser and goes only to that provider. Either way the browser checks the reply afterwards: it must keep every figure token, change no pinned line and write no number of its own.
