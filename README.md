# Collapse

Hold the coin. Every 30 minutes one holder wins the whole pot. The more you hold, and the longer
you've held it, the better your odds.

- **Tickets = tokens × hold bonus.** Every token earns +1× per day it's held, up to 5×
  (`HOLD_PER_DAY`, `HOLD_MAX`). New buys start at 1×. Sell and the hold time on what you keep drops by
  the share you sold: sell 25%, it drops 25% (`SELL_RULE`). Sending tokens to another wallet counts
  as a sell.
- **Hold time comes from the chain**, like a trading terminal's: each wallet's buys, sells and
  transfers of the coin are read from Solana through Helius (`lib/age.js`), from its first buy, so
  people who held before the CA was set here keep their hold time, and a sell lowers it whenever it
  happened. The scheduler reads the wallets it hasn't read yet and those whose balance moved, a
  minute at a time (`HISTORY_RPS`, default 5 Helius calls a second). On a paid Helius plan that is
  one call per wallet (`getTransactionsForAddress`); on the free plan it reads each wallet's
  transactions with the coin, so the first full read of a big coin takes a while. A wallet not read
  yet counts from the last sealed list until it is. The Holders page says how far the reading has got.
- **Seal:** at :00 and :30 UTC, every wallet holding at least `MIN_HOLD` tokens is written into a
  snapshot with its tokens and its hold weight (token-draws), from its history on Solana (or carried
  over from the previous draw's sealed list until that's read). Its SHA-256 is published straight away, then the current drand round number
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

Two places, one repository:

- **GitHub Pages** serves the site at your domain (`CNAME`), as before. The pages read the draws from
  the Vercel address in each page's `<meta name="api">` (set in `pages.py`, now
  `https://collapse-virid.vercel.app`; change it there if the Vercel address changes).
- **Vercel** runs the draws (`api/`) and shows the **admin panel at the root of its link**
  (`https://collapse-virid.vercel.app`): its build copies `admin.html` in as the home page, so the
  site itself is not served there. `admin.html` opened anywhere else sends you to the Vercel link.

1. Upload this folder to a GitHub repository and import it in Vercel (no build settings).
2. Vercel, Storage: add **Upstash Redis** (free) and connect it to the project, then redeploy. It
   adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` by itself. Everything else is set in the panel.
3. Open the **Vercel link** straight away and set the panel's password (12+ characters): until one is set, whoever
   opens the page first can set it. Then paste the **pot wallet** (its address), the **CA** and your
   **Helius API key**, and save. Each is checked first: the key has to answer, the CA has to be a token
   (its decimals, name, ticker and picture are read from the chain; the home page's coin card shows the ticker and the picture), the pot has to be a wallet. Anything that looks
   like a private key or a seed phrase is refused. The Helius key stays on the server; the panel only
   shows its last four characters.
4. **The scheduler (needed for 30-minute draws).** The panel shows an address with its own key: at
   [cron-job.org](https://cron-job.org) (free), make a job that opens it **every minute**. The panel
   shows when it last ran. (On Vercel Pro you can instead add
   `"crons": [{ "path": "/api/cron", "schedule": "* * * * *" }]` to `vercel.json` with a
   `CRON_SECRET`.) Page visits also move draws along, but don't rely on them.
5. Check `/api/health?beacon=1`: `sameChain` and `signatureMatches` should be true. `/holders` lists
   the coin's holders as soon as the CA and the key are in.

Forgot the panel's password? Add `ADMIN_KEY` (any 12+ characters) in Vercel, redeploy, and sign in
with that: it takes over.

**Test a win.** In the panel, paste a wallet that holds the minimum and make a test draw: the home
page collapses onto it and you can try the payout. The site marks it "Test, set by hand" everywhere
(home, Draws, Verify), never as a real draw, and it never counts for anyone's hold time. Real draws
can't be set by hand.

**Start over.** When you're done testing, "Reset the draws" in the panel clears every draw for the CA,
restarts the timer (the next draw is a full interval after the reset, then every interval from there)
and starts everyone's hold time again from the reset, even though hold time is otherwise read from the
chain's history.

The panel's settings take the place of these Vercel variables, which still work if you'd rather use
them (the panel's value wins when both are set):

| Name | What it is |
| --- | --- |
| `HELIUS_API_KEY` | Your Helius key. Reads holders, the pot balance and payout transactions. |
| `MINT` | The coin's contract address. Empty: the site shows "CA soon" and no draws run. Once it's set, the home page also shows the live market cap and price from DexScreener (display only: entry and odds count tokens). Each CA keeps its own record: switch from a test coin to the real one and the site starts clean (no test draws shown, everyone at 1×). |
| `POT_WALLET` | The public wallet the pot sits in. The site shows its live balance. |
| `EXCLUDE_WALLETS` | Wallets that can never win, comma-separated: dev, team, exchanges. |
| `X_URL` | The X link shown on the site. |

These have defaults and are only set in Vercel:

| Name | What it is |
| --- | --- |
| `MIN_HOLD` | Whole tokens needed to enter. Default 200000. |
| `PRIZE_PERCENT` | Share of the pot paid each draw. Default 100: the whole pot, minus `RESERVE_SOL` kept for transaction fees. |
| `RESERVE_SOL` | Kept in the pot wallet for fees. Default 0.02. |
| `WINNERS` | Winners per draw, 1 to 10. Default 1. |
| `DRAW_EVERY_MIN` | Minutes between draws: 5, 10, 15, 20, 30, 60 and so on (must divide a day). Default 30. Draws run on the clock from midnight UTC, or from the panel's last reset. |
| `SNAPSHOT_DAYS` | Days each holder list is kept. Default 14; 0 keeps them forever (more storage). |
| `HISTORY_RPS` | Helius calls a second spent reading holders' history for hold times. Default 5 (the free plan allows 10). |
| `HOLD_PER_DAY` | Bonus each token earns per day held. Default 1 (+1× a day). |
| `HOLD_MAX` | The most a token can count for. Default 5 (5×, reached after 4 days at the default rate). |
| `SELL_RULE` | What a sell does to the hold time of the tokens kept. `part` (default) cuts it by the share sold (sell 25%, it drops 25%), `half` cuts it in half, `reset` starts it over, `none` leaves it alone (only the sold tokens lose theirs). Changing it re-reads every wallet's hold time under the new rule. |
| `DECIMALS` | Token decimals, if not set from the panel (which reads them from the chain). Default 6. |
| `BRAND`, `TICKER` | Name and ticker. |
| `ADMIN_KEY` | Optional: a password for `/admin` that takes over from the one set in the panel. |
| `CRON_SECRET` | Optional: for Vercel's own cron, which sends it. |

## Who's in the next draw

`/api/holders` answers with every wallet that would be in the next draw if nothing changed before it
is sealed: its tokens and the hold time it carries (the same arithmetic as the seal, so the odds on the
Holders page are the ones the next list will give), plus how many wallets were left out and why. It
works as soon as the CA and the Helius key are in, before any draw, so a test coin shows up
straight away.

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
- Helius: one holder read per draw (paged), plus balance reads for the pot. The Holders page adds at
  most one holder read a minute, and only while someone has it open: the list is kept in Redis for a
  minute and the CDN for 30 seconds, however many people look.

## The pages

- `index.html` home: the holders' wavefunction, the clock and the pot. `holders.html` every wallet in
  the next draw right now with its odds (from `/api/holders`), `odds.html` your odds, `how.html` how a
  draw works, `draws.html` every draw, `verify.html` re-run a draw (`/verify#<draw id>`). Vercel and
  GitHub Pages both serve them without the `.html` (`/holders`, `/verify`). There is no FAQ page any
  more: if `faq.html` is still in your repository, delete it.
- Moving between pages doesn't reload: `app.js` fetches the next page (usually already, on hover),
  swaps its content in and starts its parts. A direct visit, the back button and a refresh work as
  before; if anything goes wrong it falls back to a normal load.
- They share `style.css`, `fx.js` and `app.js`; each part of `app.js` only runs on the page that has
  it. The pages load them as `style.css?v=18`, `fx.js?v=18` and `app.js?v=18`: when any of them
  changes, raise that number in every page and in `version.json`, so no browser pairs a new page
  with an old saved script.
- Updates reach people without a hard refresh. GitHub Pages lets browsers (and its own servers) reuse
  a page for about ten minutes, so right after an upload a visitor can be handed the old page. Each
  page checks `version.json` (past every cache) and, if it is behind, loads the new version: at once
  if it has just opened or is in the background, otherwise on the next link. Upload `version.json`
  with the rest.
- A device set to reduce motion (on Windows: Settings, Accessibility, Visual effects, Animation
  effects off) gets a still page: the whole wave, no moving parts. The home page says so and has a
  "Turn them on" link, and the footer a "Turn animations on/off" button; the choice is kept in that
  browser.
- The quantum is drawn, not claimed: the home page's wave is the holders' odds as a wavefunction
  (its height over a holder is the amplitude, its square the share of the tickets) and it collapses
  onto each winner; `how` walks through a draw's five steps with the last real draw's numbers; `holders` shows every wallet as a point
  orbiting the pot (nearer the middle and brighter means better odds). The randomness is drand's,
  and the site says so.
- `fx.js` holds the effects: headings and the wordmark arrive as a wave of points that lands in the
  letters, left to right, the real text showing where they land; while a draw is being measured the
  wordmark fizzes with points; a mouse over it knocks a few loose; and the holders' cloud. Moving
  between pages is a quick fade. When a draw lands while you're on another page, a note names the
  winner (test draws say they are tests). With "reduce motion" on, none of it moves.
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
