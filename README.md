# Coaching Payment Bot

A WhatsApp bot (Baileys) for paid coachings and university tutoring cohorts. Customers message the number privately with a university codeword (e.g. `812`), pick a package, pay by bank transfer (full or partial transfers, with automatic trial session credit), and send a screenshot. The bot checks the receipt (OpenAI vision plus rules in code) and sends the invite link to the paid group.

## Central Configuration (`config/catalog.json`)

**`config/catalog.json` is the single central file** for universities, codewords, courses/packages, prices, and group links. Bank details and mode (`live` / `trial` / `test`) live in `config/payment.json`.

- **`packageTemplates`**: reusable course/package definitions (`PROBE`, `KOMPLETT`, `H1`, `H2`, plus any new courses you add).
  - `isTrial`: marks a package as a trial session (e.g. Probestunde).
  - `creditsTrial`: when `true`, any previously paid trial session in the **same university** is automatically credited toward this package price (e.g. `5 € trial + 95 € transfer = 100 €`).
  - `grantsGroupAccess`: `false` for trial sessions that receive a Zoom link instead of a group link.
- **`universities`**: list of universities (scales effortlessly to 15–20+ universities). Each entry has:
  - `id`: unique isolation key (`universityId`) — participants, balances, trial credits, and revenue never mix across universities.
  - `name` / `shortName`: displayed on the dashboard website tab and exports.
  - `triggers`: unique codeword(s) for this university (e.g. `["812"]`).
  - `groupLink`: WhatsApp group invite link for this university.
  - `packages`: list of course/package keys offered (defaults to all `packageTemplates`).
  - `prices`: per-university price overrides (e.g. `{ "PROBE": 10, "KOMPLETT": 120 }`).

Live prices can also be updated directly in the dashboard under **Einstellungen → Zahlungsdaten & zentrale Preise** without editing files or redeploying.

**How to apply a config file change:** edit `config/catalog.json` on GitHub (or locally) and commit. Render redeploys automatically in about 2–3 minutes. WhatsApp reconnects from the stored session, so no new QR code is needed.

## Test mode vs. live mode
`config/payment.json` holds two payment profiles:

- **`live`**: the client's account (Ilyas Lang, IBAN, EUR) with the prices from `coachings.json`.
- **`trial`**: the client's real account with tiny test prices, for a dry run before launch.
- **`test`**: your own test account (for example a Pakistani bank or wallet number, PKR) with tiny test prices (`"prices": { "C1": 1, "C2": 2, "C3": 3, "MAIN": 4 }`).

Set `"mode": "test"` or `"mode": "live"` and commit; Render redeploys by itself. In test mode the dashboard shows a red **TESTMODUS** banner. Optional `"extraAccounts": [...]` lists more accounts that are also accepted as recipient (only the first account is shown to customers). For test accounts, `accountType: "account"` makes the bot show "Kontonummer / Account number + Bank" instead of "IBAN". Number formats like `0300…`, `+92 300…`, masked `****4567`, or an IBAN that ends in the account number all count as a match.

**Going live:**
1. Set `"mode": "live"` and commit.
2. In the Google Sheet, delete the data rows (keep the header row) in the tabs `customers`, `payments` and `chat`. **Do not touch `session`**, or WhatsApp is logged out.
3. Restart the service on Render (Manual Deploy).

## Setup (once)

### 1. Google Sheet as storage
Render's free tier has no persistent disk. All data is kept in a Google Sheet: the WhatsApp session, customers, payments and chat. Screenshots go to a private Google Drive folder named "Coaching-Bot Belege".

1. Create a new Google Sheet, then go to **Extensions → Apps Script**.
2. Replace the code with the contents of [`apps-script/Code.gs`](apps-script/Code.gs) and save.
3. **Project Settings → Script properties → Add**: `SECRET` = a long random string.
4. **Deploy → New deployment → Web app**. Set *Execute as: Me* and *Who has access: Anyone*, then approve the Sheets/Drive permissions.
5. Copy the web-app URL (it ends in `/exec`).

If you later change `Code.gs`, use **Deploy → Manage deployments → Edit → Version: New version**. That keeps the same URL.

### 2. Render (Web Service, Free)
- Branch: `claude/happy-fermat-z3d5j0`
- Build: `npm install`
- Start: `npm start`
- Region: Frankfurt
- Health check path: `/health`
- Environment variables (secrets only here, never in the repo; see `.env.example`):
  - `SHEET_WEBHOOK_URL` – the `/exec` URL
  - `SHEET_SECRET` – the same value as the `SECRET` script property
  - `OPENAI_API_KEY`
  - `DASHBOARD_PASSWORD`
  - `NODE_VERSION=22`
  - `TZ=Europe/Berlin`

### 3. Connect WhatsApp
Open `https://<service>.onrender.com`, log in and go to **WhatsApp-Status**. There are two ways to log in:
- **QR code:** on the bot phone, go to WhatsApp → Settings → Linked devices → Link a device, and scan the code.
- **Pairing code:** enter the bot's number with country code (e.g. `49 170 1234567`) and click "Code anfordern". On the phone, go to Linked devices → Link a device → "Link with phone number instead", and type in the 8-character code.

The login is stored in the Google Sheet. After restarts or deploys the bot reconnects without a new QR or pairing code. On a deploy, the new instance waits about 25 s for the old one to save its last session changes, then re-reads the session before connecting.

### 4. Keep-alive without UptimeRobot (built-in self-ping + optional Apps Script trigger)
The server includes a built-in self-ping (`src/self-ping.js`) that automatically calls `${RENDER_EXTERNAL_URL}/health` every 4 minutes while running on Render (configurable with `SELF_PING_URL`, `SELF_PING_INTERVAL_MS`, or disabled with `SELF_PING_ENABLED=false`).

**Note on Render Free Tier:** self-ping keeps an already-awake service active by sending external traffic through Render's public URL, **but** if Render ever sleeps or restarts the container, a sleeping process cannot wake itself. To wake it up automatically without UptimeRobot, open **Extensions → Apps Script** in your Google Sheet, add Script Property `APP_URL = https://<service>.onrender.com`, and add a 5-minute time-driven trigger for `pingRender`.

`/health` needs no login and always returns 200.

## Dashboard
Menu on the left (☰ on phones): **Übersicht** (overview), **Offene Prüfungen** (open reviews), **Chats**, **WhatsApp verbinden** (connect WhatsApp), **Beleg testen** (test a receipt) and **Einstellungen** (settings). The top bar always shows whether WhatsApp is connected and whether the bot is on. Confirmations and messages appear as dialogs and notices inside the page, not as browser popups. Every page has a short explanation at the top. The language switch (Deutsch/English) is in the menu.

**Password:** the first password is `DASHBOARD_PASSWORD` from Render. Under **Einstellungen → Dashboard-Passwort ändern** you can set your own; only a salted hash is stored in the sheet, and other logged-in devices are logged out. Forgot it? Delete the `dashboardPassword` row in the `settings` tab and restart the service, and the Render password works again. After 8 wrong attempts, login from that IP address is blocked for 15 minutes.

## Dashboard extras
- **Bot on/off** (button at the top of every page, "● Bot an" / "■ Bot pausiert"): pausing keeps WhatsApp connected but the bot replies to nobody. Incoming messages and images are still saved under Chats and stay unread on the phone, so you can answer them yourself. Turn it back on with the same button; it only answers new messages, not the ones received while paused.
- **Chats:** every customer conversation in WhatsApp style, including the images and PDFs customers sent. "Beleg … öffnen" jumps to the payment.
- **Admin alerts** (Einstellungen → Benachrichtigungen): enter one or more admin numbers with country code. The bot messages them when a receipt needs review, and/or when a payment was confirmed automatically and the link was sent. Use "Testnachricht senden" to check. Write to the bot once from the admin phone first. Messages from admin numbers are ignored by the customer flow, so don't use your test-customer phone as the admin number.

## How a receipt is checked
OpenAI reads every receipt **and judges it itself**. It is told which account(s) and which amount we expect, and answers whether the transfer is completed, whether it went to our account, and whether the receipt looks edited, with a short note. Any "no" from the AI sends the receipt to review. The checks in code below must pass as well, so the AI never confirms a payment on its own.

OpenAI (`gpt-4o-mini`) only reads the receipt fields. The decision is made in code (`src/verify.js`):

- It is a payment receipt.
- The recipient IBAN matches (spaces and masking are ignored) **or** the recipient name is "Ilyas Lang". A fully readable IBAN that is different always fails.
- The amount equals the coaching price in EUR.
- The payment date is within the last 7 days, and, if the receipt shows a time, the payment is **not older than the moment the bot sent the bank details** to this customer (15 min tolerance) and not in the future. This catches old or reused receipts. Receipt times are read in the time zone set in `config/payment.json` (`Asia/Karachi` in test mode, `Europe/Berlin` live). "Heute", "Today" and "A few minutes ago" count as the day the WhatsApp message arrived.
- It is not a duplicate: not the same file, not the same picture re-compressed with the same amount, and not the same reference + amount + date + sender.

If every check passes, the payment is **VERIFIED** and the link is sent automatically. If any check fails, it goes to **NEEDS_REVIEW** with a German reason in **Offene Prüfungen**. Nothing is ever rejected automatically.

To check a receipt without saving anything or messaging anyone, use the command line:
`node scripts/check-receipts.js <folder> --coaching CHEM_KOMPLETT` (needs `OPENAI_API_KEY`).

## WhatsApp safety rules (built in)
- Plain text only: no buttons or interactive WhatsApp lists. Package menus (see above) are sent as plain numbered text, because Baileys cannot send interactive lists reliably.
- The bot only replies to private messages and ignores groups, status and broadcasts. It never writes first.
- Incoming messages are marked "seen" after about 1 second, then "typing…" shows for 2–3 seconds before every reply (configurable: `READ_MIN_MS`, `READ_MAX_MS`, `TYPING_MIN_MS`, `TYPING_MAX_MS`).
- **The bot only joins a booking.** When every coaching sits behind a menu, a message that is
  not the trigger code — and from someone who is not mid-booking — gets no reply and is
  deliberately left **unread**, so it still stands out on the owner's phone and he answers it
  himself. It is still logged under "Chats" in the dashboard. Once a booking is confirmed the
  bot goes quiet again; the customer sends the code again if they need their link back.
  With keyword coachings configured, the bot greets everyone as before.
- A chat is marked as read only when the bot actually answers it.
- The group link is sent only after the payment is verified. Customers never see a list of all coachings — a package menu shows only the packages of the one offer whose trigger code they sent.

## Zoom reminder for the Probestunde

A package whose menu entry has a `reminder` text gets that text sent automatically **one hour
before the meeting**, with the Zoom link. Set the meeting in the dashboard under
**Einstellungen → Probetermin: Zoom-Link**: a date/time and the link. The time is local wall
time in the configured time zone (`timezone` in `config/payment.json`), the way a Zoom
invitation reads it.

The card lists everyone who booked that package and whether they already have the link.
**Jetzt sofort senden** sends it immediately, ignoring the one-hour window — useful if the
meeting was arranged at short notice.

Each customer gets the link once per meeting (`zoomSent` in settings). Change the meeting
time and everyone is due again, which is how the next session is set up: new date, new link,
save. Someone who books after the window has opened still gets the link on the next check
(every minute). A send that fails is retried rather than being recorded as delivered.

The placeholders `{zoomlink}` and `{zeit}` are filled in at send time; the rest of the menu
placeholders work here too.

**Worth knowing:** the reminder only fires while the service is awake. On Render's free tier a
service that gets no traffic can be spun down — if that happens the link goes out late, on the
next check after it wakes. "Jetzt sofort senden" is the manual fallback.

## Clearing the trial data before launch

A trial run leaves test customers, payments and chat messages in the Google Sheet.
To empty them without logging WhatsApp out, take `SHEET_WEBHOOK_URL` and `SHEET_SECRET`
from Render → service → Environment and run:

```
SHEET_WEBHOOK_URL=... SHEET_SECRET=... node scripts/clear-trial-data.js         # dry run
SHEET_WEBHOOK_URL=... SHEET_SECRET=... node scripts/clear-trial-data.js --yes   # delete
```

It empties the `customers`, `payments` and `chat` tabs and keeps their header rows. The
`session` tab (the WhatsApp login) and `settings` are refused outright, so a typo cannot
log the bot out. Without `--yes` it only prints what would go.

Payment screenshots live in Google Drive, not in the Sheet: the rows pointing at them are
removed, the image files stay in the Drive folder and can be deleted by hand.

## Development
```
npm install
cp .env.example .env   # without SHEET_WEBHOOK_URL, data stays in memory only
npm start              # http://localhost:3000
npm test
```
