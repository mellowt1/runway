# Runway

A phone-first page for one person: what is left this month, the forecast for the months ahead, their bank synced through Enable Banking, and MOTHER, a terminal where one of the two asks a question and the other answers. One person moves the sliders; the other sees the result on their own phone within a few seconds.

**No figures live in this repo.** The app ships empty and loads everything from the Worker using the code in the link, so the repo can be public without showing anyone's balance, salary or debts.

## The three documents

Each code holds three things in KV:

| | written by | what it is |
|---|---|---|
| `plan` | the owner, with the admin token | balances, fixed costs, loans, subscriptions, the debt list |
| `state` | the app, by whoever opens it | food / going out / misc, which subscriptions are kept, the assumed salary, which month the gemeente lands in |
| `spends` | the app, one entry per logged purchase or money in | date, category, amount, an optional note, and who logged it; money in (a repayment, a transfer) carries `dir: "in"`, adds to that month's money and goes into the forecast |

The app renders `plan` with `state` laid over it. "Back to the plan" deletes `state` and everything returns to the owner's figures. It never touches `spends`: those are facts, state is what-ifs. Spends live in their own document so a slider moved on a stale page (state is last-writer-wins) cannot erase them.

## The bank

Optional. Once connected, Runway reads the balance and booked payments of the reader's own bank accounts through [Enable Banking](https://enablebanking.com) (PSD2 account information: it can read, it can never pay). The Worker syncs four times a day by cron, and on demand at most every ten minutes.

- **A PIN guards it.** Plan and state still need only the link; the bank needs a device key, which a phone gets by entering the PIN once. The first phone chooses the PIN. Five wrong tries lock it for a day. `DELETE /api/pin/<code>` with the admin token clears it.
- **Buckets.** Every payment is everyday, bills, debt payments or a one-off. Payees matching the plan's `fixed` and `subs` are bills, `loans` are debt (an item's optional `payee` field names the payee), `bank.rules` in the plan come first, and a person's choice in the app ("this payment only" or "every payment to this payee") beats all of them. Money moved between two connected accounts is paired and never counted.
- **What it changes.** Everyday payments count against the month's budget together with cash (the spend log becomes "Cash"). One-offs move the forecast. Every month (under Bank) shows the four buckets, planned against actual.
- **Bills.** The Bills screen lists this month's bills as paid, coming or late. Each bill's usual day and account are learned from the last three months of payments. It also flags debits that came back, accounts too low for the next three days of bills, pockets not topped up, cancelled subscriptions still charging, payments that repeat without being in the plan, and bills whose amount changed. The page sends that schedule to the Worker, and every sync alerts on the same rules (`worker/src/watch.js`). None of it touches the forecast.
- **Money clerk.** After a sync, the Worker sends the payments it has not read yet, with the plan and how Runway counts each one, to Claude (`worker/src/clerk.js`, needs the secret `ANTHROPIC_API_KEY`). Claude asks about the ones that look counted wrong, in MOTHER, with up to three answers. Each answer is a change a person could make by hand (one payment's bucket, every payment to a payee, not spending), and the Worker applies it only when someone taps it. Code checks every question against the payments it was shown, a question is never asked twice, and an answer is refused when someone changed those payments by hand in the meantime. A payment someone pays back goes in **Paid back**, which counts nowhere. The clerk runs from the cron only, at most every two hours, and only when there are payments it has not read.
- **Typed-in balances.** `bank.manual` in the plan lists savings kept outside the connected banks; they count in the total. `bank.cards` lists credit cards (`id`, `name`, `bank`): a card balance is money to pay, so it never counts in the bank total or the forecast.
- **Documents.** `pin:<code>`, `bank:<code>` (connections, balances), `banktx:<code>` (payments), `tags:<code>` (what people changed), `watch:<code>` (the bills schedule and which alerts went out), `clerk:<code>` (how the page counts recent payments, which ones the clerk has read, its questions). See the header of `worker/src/bank.js`.

### Setting it up

1. The person whose bank it is signs up at Enable Banking and registers an application (restricted production mode only reads the accounts of whoever owns the application, so it has to be theirs). Redirect URL: `https://runway.paul-o-a04.workers.dev/api/bank/callback`. Link their accounts in the Control Panel to activate it.
2. Put its id and private key on the Worker:
   ```
   npx wrangler secret put EB_APP_ID
   npx wrangler secret put EB_PRIVATE_KEY     (paste the whole .pem)
   ```
3. Deploy the Worker (`npm run ship`; a push does not deploy it), then open Runway, Bank → Connect a bank.

## The link

```
https://mellowt1.github.io/runway/?c=<code>&me=<first name>
```

`c` is the code, six to sixteen letters and digits. `me` is the name shown on the other person's screen ("Ada's numbers · 2h ago"); it is remembered after the first visit, so the plain `?c=` link works from then on. Without a code the app asks for one.

## Setting it up

1. **KV** — Cloudflare dashboard → Workers & Pages → KV → Create, call it `RUNWAY`, and paste its id into `wrangler.toml` at the repo root.
2. **Worker** — run `npm install` once (the Worker bundles the Anthropic SDK and zod), then deploy with git-connected Workers Builds (root directory `/`, deploy command `npx wrangler deploy`) or by running `npm run ship` in the repo root (see Tests and deploying). `wrangler.toml` sits at the root and points at `worker/src/worker.js`, so the site and the Worker deploy from the same place. Set one secret:
   ```
   npx wrangler secret put ADMIN_TOKEN
   ```
   Any long random string. It is the only thing standing between the internet and overwriting the plan.
3. **Site** — GitHub Pages on this repo, `main` branch, root folder.
4. **The figures** — copy `seed.example.json` to `seed.json`, fill in the real numbers, then:
   ```
   RUNWAY_ADMIN_TOKEN=... ./seed.sh <code>
   ```
   `seed.json` is gitignored. Keep it somewhere outside the repo once you have pushed it.
5. **The logos** (optional) — whose logo stands beside a bill says who gets paid, so the pictures live on the Worker too (`worker/src/logos.js` has the shape). Put them in `logos.json`, also gitignored, then:
   ```
   RUNWAY_ADMIN_TOKEN=... ./logos.sh <code>
   ```
   Without a logo a bill shows its first letter.

If the Worker lives somewhere other than `runway.paul-o-a04.workers.dev`, add `&api=https://…` to the link, or change the default at the top of `web/src/engine.js` and build the page.

## How the live part works

The app polls `GET /api/plan/:code` every eight seconds while the tab is visible, and skips the request when a write of its own is still in flight. Every state write bumps `rev`, so a poll that sees the same `rev` costs one request and changes nothing on screen. Writes are debounced by 700ms, so dragging a slider sends one request, not fifty.

Plan and state are cached in `localStorage`, so the app opens instantly and still works with no signal — it just stops seeing the other person's changes until the connection is back.

## Shape of the plan document

See `seed.example.json`. A few fields carry weight:

- `path` — a plan by date, up to the next salary: every step in order, budgets for a stretch of days, and what the salary has to pay first. While a plan has one, Forecast and Today follow it and the monthly forecast (`months`, the What if menu, the month-end questions) is not shown. With the bank connected it runs from today's balance, and a step is done when the bank shows its payment.
- `months` — the monthly forecast is driven by this list. Add a month and every screen follows.
- `salary.from` and `extras[].from` — the month an amount starts counting, using a `months` key.
- `bridge` — who covers a month below zero (`month`), up to how much (`max`), and the words used for it. The forecast adds only what brings that month back to zero; any month still below zero is shown as not covered.
- `flex` — the budgets on the What if menu. Each needs `min`, `max`, `step` and `plan`.

## A note on the figures

Negative balances are never the headline and are never red. The forecast leads with where the money ends up, and the months below zero are drawn as a bridged stretch with the name of whoever covers them. The real figures stay visible in the month list, in grey. That is deliberate — see the `bridge` field.

## The page

The source is in `web/` (React, Vite). `index.html` at the root is made from it: one file with everything in it, which is what GitHub Pages serves. Never edit it by hand.

```
npm --prefix web install     once
npm run build                makes index.html; commit it with the source
```

- `web/src/engine.js` — the maths, the bank rules, saving and polling, the PIN, month-end, the sounds. No markup.
- `web/src/screens/`, `sheets.tsx`, `ui.tsx` — what is on screen. They read the engine and never keep figures of their own.
- `web/src/voyage.ts`, `nostromo.ts` — the scene on Forecast.

A release raises the version in `web/index.html` and `sw.js` by one. `npm test` fails when the two differ, or when `index.html` was not built from the source as it is now.

## Tests and deploying

```
npm test        the tests in test/, on this machine only: no bank, no push service, no live KV
npm run ship    npm test, and only when every test passes: npx wrangler deploy
```

There is no CI, and the Worker is deployed by hand, so `npm run ship` is the gate: a failing test stops it before anything is deployed. Use it instead of `npx wrangler deploy`. The page is not part of it: GitHub Pages serves `index.html` and `sw.js` from `main` on every push.

## Local

```
npm --prefix web run try     the built page with the real Worker code, on this machine only, with made-up money
npm --prefix web run taps    taps through every screen on two phones and checks what the Worker kept
```

`try` prints the address to open; the PIN is 1234. `taps` needs Playwright: set `PLAYWRIGHT` to the `package.json` of a project that has it. Add `-- webkit` for Safari's engine, or `-- <word>` for one part.
