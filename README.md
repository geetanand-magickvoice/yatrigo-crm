# Yatrigo × MagickVoice

Voice-agent setup for **Yatrigo**, a fictional self-drive car rental brand in Hyderabad, on the MagickVoice platform:

- **Samar**, a male voice agent (Telugu by default, also Hindi and English), with prompts for v2 (catalogue search) and v3 (CRM, inbound and outbound)
- A **pricing and policy knowledge base**: 34 chunks split on `[KB-`, as a PDF for document search
- A **205-car catalogue** (YTG-001 to YTG-205) in a search CSV, a slim CRM CSV and a `{{catalogue}}` variable
- A **CRM** (Leads, Cars, Calls, Setup) with a small Node server that places outbound calls with the API key from `.env` and receives signed post-call webhooks

No dependencies. Needs Node 22 or later.

```bash
npm run build:data
```

```bash
npm test
```

```bash
cp .env.example .env
```

```bash
npm start
```

Then open http://127.0.0.1:8787.

## Layout

| Path | What it is |
|---|---|
| `lib/pricing.mjs` | Pricing and policy engine: tiers, offers, protection, deposit, late fees, refunds, Indian number words for TTS. The single source for everything else. |
| `lib/catalogue.mjs` | Fleet spec (one row per variant with unit counts), which yields the 205 cars, plus descriptions and CSV helpers |
| `lib/kb.mjs`, `lib/pdf.mjs` | Builds the KB text and writes it as a PDF with no dependencies |
| `scripts/build-data.mjs` | Regenerates everything in `data/` and `kb/` |
| `data/catalogue_search.csv` | **Upload to MagickVoice catalogue search.** Map Name→`car_name`, Category→`category`, Description→`description`, Price→`standard_rate_inr_per_day`. Every keyword (fuel, gearbox, seats, sunroof/luxury, body type, brand, `budget2000`/`under2000`) is in those three searchable columns. |
| `data/catalogue_crm.csv` | Slim 4-column version: `car_id, car_name, category, description` |
| `data/catalogue_variable.txt` | The `{{catalogue}}` value: 205 lines of `car_id \| car_name \| category \| description`, about 23k characters (about 6.5k tokens) |
| `data/cars.json` | Full car records; seeds the CRM |
| `kb/yatrigo_kb.pdf` / `.txt` | **Upload to document search.** KB-01 to KB-18 are policies (KB-17 is the search keywords); KB-19 to KB-34 are per-car rate tables keyed by car ID |
| `agents/samar_v2.md` | v2 prompt, using `search_catalog` and document search |
| `agents/samar_crm_inbound_v3.md` | `yatrigo-samar-crm-inbound-v3` |
| `agents/samar_crm_outbound_v3.md` | `yatrigo-samar-crm-outbound-v3`, with the consent, busy, wrong-number and not-interested flow and its own closing line |
| `agents/analytics_fields.json` | Post-call analytics fields (`lead_status`, `callback_time`, …) for both agents |
| `crm/index.html` | CRM page, served by the server |
| `server/server.mjs` | CRM API, JSON-file storage (`data/db.json`), MagickVoice proxy, webhook receiver |
| `tests/` | `node --test` suite: pricing rules, catalogue, KB split, payload parsing, HMAC |

## Pricing rules (from the brief)

- Per 24 hours. Weekday (Mon–Thu) from ₹1,176; weekend (Fri–Sun) from ₹1,576.
- Duration: 1–3 days none · 4–5 days 10% · 6–8 days 15% · 9 days 18% · 10–29 days pay 10 get 3 free (23.1%) · 30+ days pay 30 get 12 free (28.6%). "Book 4 get 1 free" is withdrawn.
- ₹200 off a first booking (stacks with duration discounts). ₹500/₹1,000/₹1,500 weekday flat discounts only for 1–3 day weekday bookings, never with a duration discount.
- Free weekday branch delivery; weekend delivery ₹300–₹1,000.
- Protection: Basic included (liability up to ₹50,000), Scratches & Damage Pass ₹199 (covers ₹5,000), Pass Plus ₹299 (covers ₹10,000). Proposed Full Protection ₹149/₹199/₹249/₹349 per day by price band.
- Deposit ₹5,000 or zero-deposit; Innova Crysta ₹10,000, no zero-deposit.
- Late return ₹200/hr (5 seats), ₹400/hr (6–8 seats). Refunds 100% at 12+ hrs, 50% at 6–12 hrs, 25% under 6 hrs.

### Assumptions to check

These weren't in the brief, so I filled them in. They are marked `ASSUMPTION` in `lib/`:

- Weekend rate = weekday rate × 1.34 for every car (this is the ratio of ₹1,576 to ₹1,176).
- The car list itself: models, variants, unit counts, rates, branches. I rebuilt it, since the original 205-car file wasn't available here. Replace `FLEET_SPEC` with the real fleet and run `npm run build:data`; IDs are assigned in order.
- Full Protection band edges: under ₹2,000 / ₹2,000–3,499 / ₹3,500–5,999 / ₹6,000+.
- The passes are charged per booking, not per day.
- The weekday flat discount and the ₹200 first-booking discount don't stack; the larger one applies.
- KB-15 (documents and eligibility) and KB-16 (fuel, tolls, roadside help) are generic placeholders. Replace them with the real policies.
- Branches are in Hyderabad (Gachibowli, Madhapur, Kukatpally, Secunderabad, Shamshabad Airport).

## MagickVoice setup

1. Put your API key in `.env` as `MAGICKVOICE_API_KEY`. The CRM page never sees it.
2. In the CRM's Setup, enter your tenant ID, account ID and outbound agent ID, and the `caller_id` in the request template.
3. Upload `kb/yatrigo_kb.pdf` to document search (split on `[KB-`).
4. For v2, upload `data/catalogue_search.csv` to catalogue search with the column mapping above.
5. Create the agents from the `agents/*.md` files (paste everything below the `---`) and add the analytics fields from `agents/analytics_fields.json`.
6. **Static catalogue option:** instead of sending `{{catalogue}}` on every call, paste `data/catalogue_variable.txt` into the v3 prompts in place of `{{catalogue}}`, and set Setup → Catalogue to "Static list". That makes request bodies smaller, but you have to re-paste whenever cars change.

## CRM

- **Today:** your incoming number, a form that saves a customer and calls them, who to follow up with, and the latest calls.
- **Customers:** search, add, edit, CSV import (`data/sample_leads.csv` shows the columns) and **Export for campaign** (consenting customers only). A customer's page shows the trip details they gave on calls, consent, notes and call history.
- **Calls:** incoming and outgoing. Each call shows live progress, then the summary, what the customer asked for, the recording and the conversation. **Add from JSON** logs a pasted webhook body or call record.
- **Cars:** edit the weekday rate (the weekend rate follows), set active or inactive, quote, import and export CSV. **Load demo fleet** replaces your cars with the 205 demo cars.
- **Setup:** incoming number, **Copy inbound prompt**, connection status, credits and MagickVoice settings.

An outgoing call is blocked unless the customer has agreed to be called, isn't do-not-call, it is 9 AM to 9 PM IST (`ALLOW_ANY_HOUR=1` to override), and no call to them is already under way. **Request details** in the call dialog shows the variables, body and a `curl`.

Trip details, status and name are taken from a call once, when its analysis arrives. Refreshing an old call won't undo your edits.

### Post-call webhook

`POST /webhooks/magickvoice` checks an HMAC-SHA256 of the raw body (hex or base64, with or without `sha256=`) against `MAGICKVOICE_WEBHOOK_SECRET`, in the header named by `WEBHOOK_SIGNATURE_HEADER`. Unsigned requests are rejected unless `ALLOW_UNSIGNED_WEBHOOKS=1`. Repeated call IDs are ignored.

Keep the server on `127.0.0.1` and expose it with a tunnel, for example `cloudflared tunnel --url http://127.0.0.1:8787`. Point the automation at `https://<tunnel>/webhooks/magickvoice`. Note that the tunnel exposes the whole server, so set `CRM_PASSWORD` (Basic auth for everything except `/webhooks/`) whenever a tunnel is running. The server refuses to bind a non-local `HOST` without it.

## Inbound calls

Nothing fills `{{variables}}` before an inbound call, so the inbound agent uses `agents/samar_inbound_static.md`: the v3 inbound prompt with no variables and all 102 distinct cars built in (regenerated by `npm run build:data`; `node scripts/build-inbound-prompt.mjs 50` makes a 50-car version).

1. In the CRM, use Setup → **Copy inbound prompt**: it has the cars that are active in the CRM right now. (`agents/samar_inbound_static.md` is the same prompt with the *demo* fleet.) Create the inbound agent in the MagickVoice dashboard from it, with document search on `kb/yatrigo_kb.pdf` and the `inbound` analytics fields from `agents/analytics_fields.json`.
2. Assign your Yatrigo phone number to that agent for incoming calls (dashboard only; the API has no phone-number endpoint).
3. In the CRM, Setup → **Inbound number**: the same number. The server pulls inbound calls to it every 2 minutes (`AUTO_PULL_SECONDS`), every 30 seconds while the CRM page is open, or use Calls → **Check for new calls**. A caller who isn't a lead yet is added as one, with consent off (calling in isn't consent to be called back).

The same pull also fetches results for outbound calls the CRM placed, so the CRM stays current even without the webhook. The MagickVoice account holds other teams' calls too; the pull only takes CRM-placed calls (`external_ref_id` starting `crm-`) and inbound calls to your number.

## Still to do

1. **Rebuild the knowledge base for your fleet.** `kb/yatrigo_kb.pdf` still has rate tables for the demo cars.
2. **Check how call scripts read contact-list columns.** Contact data shows up as `callee.metadata.<key>` and `variables.<key>`. Confirm which one `{{customer_name}}` resolves to and adjust the campaign export column names if needed.
3. **Check the webhook signature header name and payload shape** against a real delivery. `parseCallPayload` in `lib/calls.mjs` already looks in the common places.
4. **Replace the assumptions** listed above with the real fleet and policies.

## Deploying to Render (free)

`render.yaml` describes a free web service. Free services have no disk, so the data is kept in a free Upstash Redis database.

1. At upstash.com, create a Redis database and copy its **REST URL** and **REST token** (the full one, not read-only).
2. In Render: New → Blueprint, choose this repository, fill in the four values it asks for, and deploy.
3. Copy the generated `CRM_PASSWORD` from the service's Environment page and sign in (any username).
4. Stop any other copy of the CRM, then Setup → **Restore from file** with your `data/db.json` or a backup. Until then it has demo cars and no MagickVoice IDs.
5. In MagickVoice, point the post-call webhook at `https://<service>.onrender.com/webhooks/magickvoice`.

A free service sleeps after 15 minutes without visits; the next visit or webhook wakes it. For an always-on service, use a paid plan. `DB_PATH` on a persistent disk works instead of Upstash.

This repository is public: never commit `.env`, `data/db.json` or backups. They are in `.gitignore`.
