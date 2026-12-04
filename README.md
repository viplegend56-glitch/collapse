# Collapse

Hold the coin. Every 30 minutes one holder wins the whole pot. The more you hold, and the longer
you've held it, the better your odds.

- **Tickets = tokens × hold bonus.** Every token earns +1× per day it's held, up to 5×
  (`HOLD_PER_DAY`, `HOLD_MAX`). New buys start at 1×. Sell any amount and the hold time on what you
  keep is cut in half (`SELL_RULE`); dropping under `MIN_HOLD` (200,000 tokens) resets you to 1×.
  A sell is seen as a lower balance at a draw than at the one before, so sending tokens to another
  wallet counts too.
- **Seal:** at :00 and :30 UTC, every wallet holding at least `MIN_HOLD` tokens is written into a
  snapshot with its tokens and its hold weight (token-draws), carried over from the previous
  draw's sealed list. Its SHA-256 is published straight away, then the current drand round number
  is noted.
- **Measure:** the draw uses the drand round 10 rounds (30 seconds) after the one noted. drand is
  the public randomness beacon run by the League of Entropy (Cloudflare, Protocol Labs, EPFL and
  others): a new value every 3 seconds, threshold-signed, so nobody (us included) can choose it or
  see it early. The server only accepts a round when two relays return the same signature.
- **Collapse:** `SHA-256(snapshot hash | round | randomness | k) mod total tickets` lands on the winner.
- **Pay:** you pay the winner from the pot wallet and paste the transaction on `/admin`; the site
  checks it on chain and links it.

Anyone can re-run a draw at `/verify`: the page hashes the snapshot, recomputes every holder's
hold weight from the previous draw's list, fetches the round from drand itself, checks its
signature, and runs `pick.js`, the same file the server runs.

Pools, the bonding curve and other program accounts never enter (they are off the ed25519 curve),
and neither do the pot wallet or anything in `EXCLUDE_WALLETS`. Once a round has picked, the result
stands: a draw can only be skipped while it is still waiting, and a prize can only be raised.

The site is themed around quantum collapse, but the randomness is drand, and the site says so.

## Put it online (Vercel)

The draws run in Vercel functions (`api/`). GitHub Pages and other static hosts only serve the files:
there `/api/state` answers 404, and the page stays in its before-launch state with no clock, pot or
draws. If your domain points at GitHub Pages, move it to the Vercel project (Vercel, Settings,
Domains) and turn Pages off.

1. Upload this folder to a new GitHub repository and import it in Vercel (no build settings).
2. Vercel, Storage: add **Upstash Redis** and connect it to the project. It adds
   `KV_REST_API_URL` and `KV_REST_API_TOKEN` by itself.
3. Vercel, Settings, Environment Variables:

| Name | What it is |
| --- | --- |
| `HELIUS_API_KEY` | Your Helius key. Reads holders, the pot balance and payout transactions. |
| `MINT` | The coin's contract address. Leave it empty until launch: the site shows "CA soon" and no draws run. Once it's set, the home page also shows the live market cap and price from DexScreener (free, no key, refreshed about every 15 seconds). The price is display only: entry and odds count tokens. |
| `POT_WALLET` | The public wallet the pot sits in. The site shows its live balance. |
| `EXCLUDE_WALLETS` | Wallets that can never win, comma-separated: dev, team, exchanges. |
| `MIN_HOLD` | Whole tokens needed to enter. Default 200000. |
| `PRIZE_PERCENT` | Share of the pot paid each draw. Default 100: the whole pot, minus `RESERVE_SOL` kept for transaction fees. |
| `RESERVE_SOL` | Kept in the pot wallet for fees. Default 0.02. |
| `WINNERS` | Winners per draw, 1 to 10. Default 1. |
| `DRAW_EVERY_MIN` | Minutes between draws: 5, 10, 15, 20, 30, 60 and so on (must divide a day). Default 30. |
| `SNAPSHOT_DAYS` | Days each holder list is kept. Default 14; 0 keeps them forever (more storage). Hold time carries over from the previous list, so if the site is down longer than this, everyone restarts at 1×. |
| `HOLD_PER_DAY` | Bonus each token earns per day held. Default 1 (+1× a day). |
| `HOLD_MAX` | The most a token can count for. Default 5 (5×, reached after 4 days at the default rate). |
| `SELL_RULE` | What a sell does to the hold time of the tokens kept. `half` (default) cuts it in half, `reset` starts it over, `none` leaves it alone (only the sold tokens lose theirs). |
| `DECIMALS` | Token decimals. Default 6 (pump.fun). |
| `BRAND`, `TICKER`, `X_URL` | Name, ticker and X link shown on the site. |
| `ADMIN_KEY` | Any long password (12+ characters) for `/admin`. |
| `CRON_SECRET` | Any random string. The scheduler sends it so nobody else can trigger draws. |

4. **The scheduler (needed for 30-minute draws).** Vercel's free plan only runs crons once a day, so
   use a free external one: at [cron-job.org](https://cron-job.org), create a job for
   `https://YOUR-SITE/api/cron`, **every minute**, with the request header
   `Authorization: Bearer YOUR_CRON_SECRET`. On Vercel Pro you can instead add
   `"crons": [{ "path": "/api/cron", "schedule": "* * * * *" }]` to `vercel.json` (Vercel sends
   `CRON_SECRET` itself). Page visits also move draws along, but don't rely on them.
5. Redeploy, then open `/api/health?beacon=1`: `sameChain` and `signatureMatches` should be true.
   After you set `MINT`, `/api/health?holders=1` shows how many wallets could enter right now.

## Fees into the pot

The site never holds or moves money. Point the coin's creator fees at the pot wallet (claim them and
send them there, or launch from that wallet). Whatever sits in it is the pot.

## Paying winners

Every draw's winner shows on `/admin` with the prize. Send it from the pot wallet, paste the
transaction signature, and the site checks it on chain before marking it paid. At 30-minute draws
that is up to 48 payouts a day.

## Costs

- Upstash: each scheduler call is a few Redis commands, and the home page's list of draws is two
  (a sorted set and one `MGET`). The free plan covers a minute-by-minute scheduler; heavy traffic may
  need pay-as-you-go.
- Storage: holder lists are gzipped and expire after `SNAPSHOT_DAYS`.
- Helius: one holder read per draw (paged), plus balance reads for the pot.

## The pages

- `index.html` home: the detector plate, the clock and the pot. `odds.html` your odds, `how.html` how
  a draw works, `draws.html` every draw, `verify.html` re-run a draw (`/verify#<draw id>`), `faq.html`.
  Vercel and GitHub Pages both serve them without the `.html` (`/odds`, `/verify`).
- They share `style.css` and `app.js`; each part of `app.js` only runs on the page that has it. The
  pages load them as `style.css?v=6` and `app.js?v=6`: when either file changes, raise that number in
  every page, so no browser pairs a new page with an old saved script.
- `brand/`: the logo (`collapse-logo.svg`, `collapse-logo-ink.svg` for light backgrounds), the mark,
  the favicons, `icon-1000.png` (the token image), `icon-400.png` and `x-banner.png` (X profile),
  and `og.png`, the picture shown when someone shares the link.
- The type is Latin Modern, the Computer Modern of physics papers, subset into `fonts/` (GUST Font
  License, renamed as it asks; see `fonts/README.txt`). With no API the pages show the rules and the
  before-launch state; they never show a number they don't have.
- `CNAME` is the domain for GitHub Pages; Vercel ignores it.

## Run it on your computer

```
FAKE=1 node test/local.js          # made-up holders and a stand-in drand, http://localhost:3000
FAKE=prelaunch node test/local.js  # the site before the coin exists
node --test "test/*.test.js"        # the tests
```
