// Yatrigo CRM server: serves the CRM page, stores data in a JSON file, places outbound calls through
// MagickVoice with the API key from the environment, and receives signed post-call webhooks.
// No dependencies: Node 20+ (`npm start` loads .env if present).
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogueVariable, slimDescription, toCSV, parseCSV, carFromRow } from '../lib/catalogue.mjs';
import { quote } from '../lib/pricing.mjs';
import {
  DEFAULT_SETTINGS, LEAD_STATUSES, normalizePhone, prepareCall, outboundBlockers,
  parseCallPayload, matchLead, statusUpdate, verifySignature, tripDetails, parseTranscript, TRIP_FIELDS,
} from '../lib/calls.mjs';
import { createRemoteStore } from '../lib/store.mjs';
import { buildInboundPrompt } from '../scripts/build-inbound-prompt.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const PORT = Number(env.PORT || 8787);
const HOST = env.HOST || '127.0.0.1';
const DB_PATH = env.DB_PATH || join(root, 'data', 'db.json');
const API_KEY = env.MAGICKVOICE_API_KEY || '';
const WEBHOOK_SECRET = env.MAGICKVOICE_WEBHOOK_SECRET || '';
const SIGNATURE_HEADER = (env.WEBHOOK_SIGNATURE_HEADER || 'x-magickvoice-signature').toLowerCase();
const ALLOW_UNSIGNED = env.ALLOW_UNSIGNED_WEBHOOKS === '1';
const ALLOW_ANY_HOUR = env.ALLOW_ANY_HOUR === '1';
const CRM_PASSWORD = env.CRM_PASSWORD || '';

if (HOST !== '127.0.0.1' && HOST !== 'localhost' && !CRM_PASSWORD) {
  console.error('Refusing to listen on a non-local address without CRM_PASSWORD set.');
  process.exit(1);
}

if (HOST !== '127.0.0.1' && HOST !== 'localhost' && CRM_PASSWORD.length < 16) {
  console.error('CRM_PASSWORD must be at least 16 characters when the CRM is reachable from outside this computer.');
  process.exit(1);
}

// --- storage --------------------------------------------------------------------------

function seedCars() {
  return JSON.parse(readFileSync(join(root, 'data', 'cars.json'), 'utf8'));
}

/** Calls stored before transcripts and trip details were captured: fill them in from the raw record. */
function backfill(db) {
  for (const call of db.calls) {
    if (call.transcript) continue;
    let raw = null; try { raw = JSON.parse(call.raw); } catch { /* cut off or not JSON */ }
    call.transcript = parseTranscript(raw?.conversation_log);
    call.needs_followup ??= call.analytics?.escalation_or_followup_required === true;
    const lead = db.leads.find(l => l.id === call.lead_id);
    if (lead && !lead.trip_captured_at) captureTrip(lead, call); // calls are newest first
  }
}

function captureTrip(lead, call) {
  const trip = tripDetails(call.analytics);
  if (Object.keys(trip).length) Object.assign(lead, trip, { trip_captured_at: call.at });
}

const REMOTE_URL = env.UPSTASH_REDIS_REST_URL || '';
const remote = REMOTE_URL && env.UPSTASH_REDIS_REST_TOKEN ? createRemoteStore({ url: REMOTE_URL, token: env.UPSTASH_REDIS_REST_TOKEN }) : null;
if (!remote && (REMOTE_URL || env.UPSTASH_REDIS_REST_TOKEN || (env.RENDER && !env.DB_PATH))) {
  console.error('Set both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN (or DB_PATH on a persistent disk). Without one, customers and calls would be lost at every restart.');
  process.exit(1);
}

/** The online copy wins. If it can't be read, stop: starting empty would overwrite it. */
async function loadRemote() {
  let db;
  try { db = await remote.load(); } catch (e) {
    console.error(`Could not read the online database: ${e.message}`);
    process.exit(1);
  }
  if (!db) return { leads: [], cars: seedCars(), calls: [], settings: { ...DEFAULT_SETTINGS } };
  db.settings = { ...DEFAULT_SETTINGS, ...db.settings };
  backfill(db);
  return db;
}

function loadDB() {
  if (existsSync(DB_PATH)) {
    const db = JSON.parse(readFileSync(DB_PATH, 'utf8'));
    db.settings = { ...DEFAULT_SETTINGS, ...db.settings };
    backfill(db);
    return db;
  }
  return { leads: [], cars: seedCars(), calls: [], settings: { ...DEFAULT_SETTINGS } };
}

let db = remote ? await loadRemote() : loadDB();
function save() {
  if (remote) return remote.save(db);
  mkdirSync(dirname(DB_PATH), { recursive: true });
  const tmp = `${DB_PATH}.tmp`;
  writeFileSync(tmp, JSON.stringify(db, null, 2));
  renameSync(tmp, DB_PATH);
}
if (remote || !existsSync(DB_PATH)) save();

const now = () => new Date().toISOString();

// --- helpers ----------------------------------------------------------------------------

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

function send(res, status, body, type = 'application/json; charset=utf-8', headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(data);
}

async function readRaw(req, limit = 2 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, 'request body too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function readJSON(req, limit) {
  const raw = await readRaw(req, limit);
  if (!raw.length) return {};
  try { return JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'body is not valid JSON'); }
}

function checkAuth(req) {
  if (!CRM_PASSWORD) return true;
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ')) return false;
  const pass = Buffer.from(h.slice(6), 'base64').toString('utf8').split(':').slice(1).join(':');
  const a = Buffer.from(pass), b = Buffer.from(CRM_PASSWORD);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Wrong passwords are answered slowly, and refused outright when many arrive at once. Correct sign-ins are never held up. */
let slowedSignIns = 0;
async function slowDownWrongPassword(req) {
  if (!req.headers.authorization) return; // a browser's first request has no password yet
  if (slowedSignIns >= 20) throw new HttpError(429, 'too many failed sign-ins; try again shortly');
  slowedSignIns++;
  try { await new Promise(r => setTimeout(r, 1000)); } finally { slowedSignIns--; }
}

const LEAD_FIELDS = ['name', 'phone', 'city', 'lead_interest', 'notes', 'status', 'callback_time', 'consent', 'source', ...TRIP_FIELDS];

function cleanLead(input, existing = {}) {
  const lead = { ...existing };
  for (const f of LEAD_FIELDS) if (f in input) lead[f] = input[f];
  lead.name = String(lead.name || '').trim();
  lead.phone = normalizePhone(lead.phone);
  if (!lead.phone) throw new HttpError(400, `invalid phone number for lead "${lead.name || '?'}"`);
  lead.status = LEAD_STATUSES.includes(lead.status) ? lead.status : 'new';
  lead.consent = lead.consent === true || lead.consent === 'true' || lead.consent === 'yes' || lead.consent === '1';
  for (const f of ['city', 'lead_interest', 'notes', 'callback_time', 'source', ...TRIP_FIELDS]) lead[f] = String(lead[f] ?? '').trim();
  return lead;
}

function findLead(id) {
  const lead = db.leads.find(l => l.id === id);
  if (!lead) throw new HttpError(404, 'lead not found');
  return lead;
}

function activeCars() { return db.cars.filter(c => c.active !== false); }

/** The call record echoes the ~23k-character catalogue back; drop it so the stored copy stays complete and valid JSON. */
function rawForLog(payload) {
  const strip = o => {
    if (!o || typeof o !== 'object') return o;
    if (Array.isArray(o)) return o.map(strip);
    return Object.fromEntries(Object.entries(o).map(([k, v]) =>
      [k, k === 'catalogue' && typeof v === 'string' && v.length > 200 ? `[catalogue: ${v.split('\n').length} lines omitted]` : strip(v)]));
  };
  const s = JSON.stringify(strip(payload));
  return s.length > 60000 ? s.slice(0, 60000) : s;
}

const UNNAMED_CALLER = 'Inbound caller';

/** Log a call outcome and update the matched lead. Used by both the webhook and the Calls tab. */
function ingestCall(payload, { source, verified }) {
  const parsed = parseCallPayload(payload);
  // One record per MagickVoice call: a webhook retry, a later webhook or a Sync updates the same row
  // (including the row created when the CRM placed the call).
  const existing = parsed.external_id ? db.calls.find(c => c.external_id === parsed.external_id) : null;
  let lead = matchLead(db.leads, parsed) || (existing?.lead_id ? db.leads.find(l => l.id === existing.lead_id) : null);
  if (!lead && parsed.direction === 'inbound' && parsed.phone) {
    // A new caller: add them as a lead. Calling in is not consent to be called back by Samar, so consent stays off.
    lead = { id: randomUUID(), name: parsed.customer_name || UNNAMED_CALLER, phone: parsed.phone, city: '', lead_interest: '',
      notes: '', status: 'new', callback_time: '', consent: false, source: 'inbound call', created_at: now(), updated_at: now() };
    db.leads.push(lead);
  }
  // Details are taken once, when the analysis first arrives; a later re-sync must not undo edits made in the CRM.
  const alreadyApplied = existing?.analysis_status === 'completed';
  const startedAt = Date.parse(parsed.created_at);
  const call = existing || { id: randomUUID(), at: Number.isNaN(startedAt) ? now() : new Date(startedAt).toISOString() };
  Object.assign(call, {
    ...parsed,
    source: existing?.source === 'api' ? 'api' : source,
    verified: Boolean(existing?.verified || verified),
    lead_id: lead?.id ?? existing?.lead_id ?? null,
    updated_at: now(),
    raw: rawForLog(payload),
  });
  if (!existing) { db.calls.push(call); db.calls.sort((a, b) => String(b.at).localeCompare(String(a.at))); }
  // Only touch the lead once the analysis is in (a still-running call has no outcome yet).
  const hasOutcome = Boolean(parsed.lead_status || parsed.summary);
  if (lead && parsed.customer_name && lead.name === UNNAMED_CALLER) lead.name = String(parsed.customer_name);
  if (lead && hasOutcome && !alreadyApplied) {
    // Without an explicit outcome, only move a new lead to "contacted"; don't downgrade e.g. "booked".
    if (parsed.lead_status || lead.status === 'new') Object.assign(lead, statusUpdate(parsed.lead_status));
    captureTrip(lead, call);
    if (!lead.lead_interest && lead.trip_car) lead.lead_interest = lead.trip_car;
    if (parsed.callback_time) lead.callback_time = String(parsed.callback_time);
    if (parsed.summary && !(lead.notes || '').includes(parsed.summary)) {
      lead.notes = [lead.notes, `[${call.at.slice(0, 16).replace('T', ' ')}] ${parsed.summary}`].filter(Boolean).join('\n');
    }
    lead.last_call_at = call.at;
    lead.updated_at = now();
  }
  save();
  return { call, lead, updated: Boolean(existing) };
}

async function magickvoice(method, path, body) {
  if (!API_KEY) throw new HttpError(400, 'MAGICKVOICE_API_KEY is not set in the server environment (.env).');
  const s = db.settings;
  if (!s.tenant_id || !s.account_id) throw new HttpError(400, 'Your MagickVoice IDs are missing. In Setup, use "Restore from file" with your data, or enter the Tenant ID and Account ID.');
  let res, text;
  try {
    res = await fetch(s.api_base_url.replace(/\/$/, '') + path, {
      method,
      headers: {
        'X-Platform-Key': API_KEY,
        'X-Tenant-Id': s.tenant_id,
        'X-Account-Id': s.account_id,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    text = await res.text();
  } catch (e) {
    throw new HttpError(504, `MagickVoice could not be reached (${e.name === 'TimeoutError' ? 'timed out' : 'network error'}).${method === 'GET' ? '' : ' The call may still have gone out; check the call log before trying again.'}`);
  }
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

/** MagickVoice's own reason, when it gives one. */
function refusal({ status, data }) {
  const why = [data?.message, data?.error].find(v => typeof v === 'string' && v.trim());
  return `MagickVoice refused the request (HTTP ${status})${why ? `: ${why.slice(0, 300)}` : ''}`;
}

// --- routes ---------------------------------------------------------------------------------

/** What the call lists need; the raw record and transcript are fetched per call. */
const callSummary = ({ raw, transcript, ...c }) => ({ ...c, turns: transcript?.length ?? 0 });

const routes = [];
const route = (method, pattern, handler) => routes.push({ method, re: new RegExp(`^${pattern}$`), handler });

route('GET', '/', () => ({ file: join(root, 'crm', 'index.html'), type: 'text/html; charset=utf-8' }));
route('GET', '/healthz', () => ({ ok: true })); // open to the host's health check; says nothing about the setup
route('GET', '/app.css', () => ({ file: join(root, 'crm', 'app.css'), type: 'text/css; charset=utf-8' }));
route('GET', '/app.js', () => ({ file: join(root, 'crm', 'app.js'), type: 'text/javascript; charset=utf-8' }));
route('GET', '/api/health', () => ({ ok: true, apiKeyConfigured: Boolean(API_KEY), webhookSecretConfigured: Boolean(WEBHOOK_SECRET) }));
route('GET', '/api/state', () => ({ leads: db.leads, cars: db.cars, calls: db.calls.slice(0, 200).map(callSummary), settings: db.settings, statuses: LEAD_STATUSES,
  server: { storage: remote ? { online: true, ok: remote.status.ok, error: remote.status.error } : { online: false, ok: true }, apiKeyConfigured: Boolean(API_KEY), webhookSecretConfigured: Boolean(WEBHOOK_SECRET), signatureHeader: SIGNATURE_HEADER, allowAnyHour: ALLOW_ANY_HOUR } }));

// Leads
route('POST', '/api/leads', async req => {
  const lead = cleanLead(await readJSON(req));
  if (db.leads.some(l => l.phone === lead.phone)) throw new HttpError(409, `a lead with phone ${lead.phone} already exists`);
  Object.assign(lead, { id: randomUUID(), created_at: now(), updated_at: now() });
  db.leads.push(lead); save();
  return lead;
});
route('PUT', '/api/leads/([\\w-]+)', async (req, [id]) => {
  const lead = findLead(id);
  const updated = cleanLead(await readJSON(req), lead);
  if (db.leads.some(l => l.id !== id && l.phone === updated.phone)) throw new HttpError(409, 'another lead has this phone number');
  Object.assign(lead, updated, { updated_at: now() }); save();
  return lead;
});
route('DELETE', '/api/leads/([\\w-]+)', (req, [id]) => {
  findLead(id);
  db.leads = db.leads.filter(l => l.id !== id); save();
  return { ok: true };
});
route('POST', '/api/leads/import', async req => {
  const { csv } = await readJSON(req);
  const rows = parseCSV(String(csv || ''));
  let added = 0, updated = 0; const errors = [];
  rows.forEach((row, i) => {
    try {
      const input = { ...row, notes: row.notes ?? row.crm_notes, lead_interest: row.lead_interest ?? row.interest };
      const lead = cleanLead(input);
      const existing = db.leads.find(l => l.phone === lead.phone);
      if (existing) { Object.assign(existing, cleanLead(input, existing), { updated_at: now() }); updated++; }
      else { db.leads.push({ ...lead, id: randomUUID(), created_at: now(), updated_at: now() }); added++; }
    } catch (e) { errors.push(`row ${i + 2}: ${e.message}`); }
  });
  save();
  return { added, updated, errors };
});
// Contact-list CSV for a MagickVoice campaign: only consenting, callable leads.
route('GET', '/api/leads/campaign.csv', (req, m, url) => {
  const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
  const leads = db.leads.filter(l => (!ids.length || ids.includes(l.id)) && l.consent && l.status !== 'do_not_call');
  const rows = leads.map(l => ({ phone_number: l.phone, customer_name: l.name, lead_interest: l.lead_interest, crm_notes: l.notes, lead_id: l.id }));
  return { body: toCSV(rows, ['phone_number', 'customer_name', 'lead_interest', 'crm_notes', 'lead_id']), type: 'text/csv; charset=utf-8',
    headers: { 'Content-Disposition': 'attachment; filename="yatrigo_campaign_contacts.csv"' } };
});

// Cars
route('PUT', '/api/cars/(YTG-\\d{3,})', async (req, [id]) => {
  const car = db.cars.find(c => c.car_id === id);
  if (!car) throw new HttpError(404, 'car not found');
  const input = await readJSON(req);
  for (const f of ['car_name', 'category', 'description', 'branch']) if (f in input) car[f] = String(input[f]).trim();
  if ('active' in input) car.active = Boolean(input.active);
  if ('weekday_rate' in input) {
    const r = Number(input.weekday_rate);
    if (!Number.isFinite(r) || r <= 0) throw new HttpError(400, 'weekday_rate must be a positive number');
    car.weekday_rate = Math.round(r); car.weekend_rate = Math.round(r * 1.34);
    if (!('description' in input)) car.description = slimDescription(car);
  }
  save();
  return car;
});
route('POST', '/api/leads/clear', () => { const n = db.leads.length; db.leads = []; save(); return { ok: true, removed: n }; });
route('POST', '/api/calls/clear', () => {
  const n = db.calls.length;
  db.calls = [];
  // Calls made before this moment must not come back on the next pull.
  db.meta = { ...(db.meta || {}), calls_cleared_at: now(), inbound_pulled_until: now() };
  save();
  return { ok: true, removed: n };
});
route('POST', '/api/cars/clear', () => { const n = db.cars.length; db.cars = []; save(); return { ok: true, removed: n }; });
route('POST', '/api/cars/reset', () => { db.cars = seedCars(); save(); return { ok: true, count: db.cars.length }; });
route('POST', '/api/cars/import', async req => {
  const { csv } = await readJSON(req);
  const rows = parseCSV(String(csv || ''));
  let updated = 0, added = 0; const errors = [];
  for (const [i, row] of rows.entries()) {
    if (!/^YTG-\d{3,}$/.test(row.car_id || '')) { errors.push(`row ${i + 2}: missing or bad car_id`); continue; }
    const i0 = db.cars.findIndex(c => c.car_id === row.car_id);
    const car = carFromRow(row, i0 >= 0 ? db.cars[i0] : {});
    if (!car.car_name) { errors.push(`row ${i + 2}: missing car_name`); continue; }
    if (!car.weekday_rate) errors.push(`row ${i + 2} (${row.car_id}): no price found; quotes won't work for this car`);
    if (i0 >= 0) { db.cars[i0] = car; updated++; } else { db.cars.push(car); added++; }
  }
  db.cars.sort((a, b) => a.car_id.localeCompare(b.car_id, 'en', { numeric: true }));
  save();
  return { updated, added, errors, total: db.cars.length };
});
route('GET', '/api/cars.csv', () => ({ body: toCSV(db.cars, ['car_id', 'car_name', 'category', 'description', 'weekday_rate', 'branch', 'active']),
  type: 'text/csv; charset=utf-8', headers: { 'Content-Disposition': 'attachment; filename="yatrigo_cars.csv"' } }));
route('GET', '/api/catalogue.txt', () => ({ body: catalogueVariable(activeCars()), type: 'text/plain; charset=utf-8' }));
route('POST', '/api/quote', async req => {
  const q = await readJSON(req);
  const car = db.cars.find(c => c.car_id === q.car_id);
  if (!car) throw new HttpError(404, 'car not found');
  try { return quote({ ...q, car, days: Number(q.days), weekdayFlat: Number(q.weekdayFlat) || 0, weekendDeliveryFee: q.weekendDeliveryFee ? Number(q.weekendDeliveryFee) : undefined }); }
  catch (e) { throw new HttpError(400, e.message); }
});

// Backup and restore: the whole database as one JSON file (customers, calls, cars, settings; no keys).
route('GET', '/api/backup', () => ({ body: JSON.stringify(db, null, 2), type: 'application/json; charset=utf-8',
  headers: { 'Content-Disposition': `attachment; filename="yatrigo-backup-${now().slice(0, 10)}.json"` } }));
route('POST', '/api/restore', async req => {
  const input = await readJSON(req, 50 * 1024 * 1024);
  const isRecord = v => v && typeof v === 'object' && !Array.isArray(v);
  const listOf = (v, key) => Array.isArray(v) && v.every(x => isRecord(x) && typeof x[key] === 'string');
  if (!isRecord(input) || !listOf(input.leads, 'id') || !listOf(input.cars, 'car_id') || !listOf(input.calls, 'id') || !isRecord(input.settings)) {
    throw new HttpError(400, 'That file is not a Yatrigo CRM backup.');
  }
  const settings = { ...DEFAULT_SETTINGS };
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in input.settings) settings[k] = String(input.settings[k]);
  // The API key is sent to this address, so hold it to the same rule as the Setup form.
  if (!/^https:\/\//.test(settings.api_base_url)) throw new HttpError(400, 'The backup has an API base URL that is not https.');
  const next = { leads: input.leads, cars: input.cars, calls: input.calls, settings, meta: isRecord(input.meta) ? input.meta : {} };
  backfill(next);
  if (remote) await remote.keepCopy(db); else writeFileSync(`${DB_PATH}.before-restore`, JSON.stringify(db, null, 2));
  db = next; save();
  if (remote) await remote.flush();
  return { leads: db.leads.length, cars: db.cars.length, calls: db.calls.length };
});

// Settings
route('PUT', '/api/settings', async req => {
  const input = await readJSON(req);
  const next = { ...db.settings };
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in input) next[k] = String(input[k]).trim();
  if (/key|secret|token/i.test(JSON.stringify(Object.keys(input)))) throw new HttpError(400, 'API keys and secrets belong in .env, not in settings.');
  try { JSON.parse(next.request_template); } catch { throw new HttpError(400, 'request_template is not valid JSON'); }
  if (!/^\d+$/.test(next.catalogue_max_rows)) throw new HttpError(400, 'catalogue_max_rows must be a whole number (0 = all)');
  if (next.call_endpoint_path && !next.call_endpoint_path.startsWith('/')) throw new HttpError(400, 'call_endpoint_path must start with /');
  if (!/^https:\/\//.test(next.api_base_url)) throw new HttpError(400, 'api_base_url must be https');
  db.settings = next; save();
  return db.settings;
});

// Calls
route('POST', '/api/calls/prepare', async req => {
  const { lead_id, direction } = await readJSON(req);
  const lead = findLead(lead_id);
  const prepared = prepareCall({ lead, cars: activeCars(), settings: db.settings, direction });
  const blockers = direction === 'inbound' ? [] : outboundBlockers(lead, new Date(), { allowAnyHour: ALLOW_ANY_HOUR });
  return { ...prepared, blockers };
});
const startingCalls = new Set();
route('POST', '/api/calls/start', async req => {
  const { lead_id } = await readJSON(req);
  const lead = findLead(lead_id);
  const blockers = outboundBlockers(lead, new Date(), { allowAnyHour: ALLOW_ANY_HOUR });
  if (blockers.length) throw new HttpError(409, blockers.join(' '));
  if (!db.settings.call_endpoint_path) throw new HttpError(400, 'The outbound call endpoint is not set yet. Capture it from the dashboard (New call -> DevTools -> Network) and add it in Setup.');
  const live = db.calls.find(c => c.lead_id === lead.id && c.direction === 'outbound' && Date.now() - Date.parse(c.at) < 2 * 60e3
    && /^(queued|initiated|ringing|answered|in[_-]progress|active)$/i.test(c.call_status || ''));
  if (startingCalls.has(lead.id) || live) throw new HttpError(409, 'A call to this customer is already under way.');
  if (!db.settings.outbound_agent_slug) throw new HttpError(400, 'The outbound agent ID is missing. Add it in Setup, or restore your data there.');
  const { body } = prepareCall({ lead, cars: activeCars(), settings: db.settings, direction: 'outbound' });
  startingCalls.add(lead.id);
  let result;
  try { result = await magickvoice(db.settings.call_method || 'POST', db.settings.call_endpoint_path, body); }
  finally { startingCalls.delete(lead.id); }
  const id = randomUUID();
  db.calls.unshift({ id, at: now(), source: 'api', verified: true, lead_id: lead.id, phone: lead.phone, direction: 'outbound',
    external_id: result.data?.call_id ?? null, external_ref_id: result.data?.external_ref_id ?? body.external_ref_id ?? null,
    call_status: result.ok ? result.data?.status ?? 'queued' : 'failed', lead_status: null,
    summary: result.ok ? 'Outbound call requested.' : `Call request failed (HTTP ${result.status}).`, raw: JSON.stringify(result.data).slice(0, 5000) });
  if (result.ok) { lead.status = lead.status === 'new' ? 'contacted' : lead.status; lead.last_call_at = now(); }
  save();
  if (!result.ok) throw new HttpError(502, refusal(result), { response: result.data });
  return { ...result, id };
});
route('GET', '/api/magickvoice/credits', async () => {
  const r = await magickvoice('GET', '/credits');
  if (!r.ok) throw new HttpError(502, refusal(r), { response: r.data });
  return r.data;
});
// Fetch a call's current record (status + analysis) from MagickVoice and apply it: a fallback when no webhook arrives.
route('POST', '/api/calls/sync', async req => {
  const { call_id } = await readJSON(req);
  if (!/^[0-9a-f-]{36}$/i.test(call_id || '')) throw new HttpError(400, 'call_id must be a MagickVoice call UUID');
  const base = (db.settings.call_endpoint_path || '/proxy/calls').replace(/\/$/, '');
  const r = await magickvoice('GET', `${base}/${call_id}`);
  if (!r.ok) throw new HttpError(502, refusal(r), { response: r.data });
  const out = ingestCall(r.data, { source: 'sync', verified: true });
  return { call_status: out.call.call_status, analysis_status: out.call.analysis_status, lead_status: out.call.lead_status, matched_lead: out.lead?.id ?? null };
});
/**
 * Pull Yatrigo calls from MagickVoice (the account also holds other calls):
 * - outbound calls the CRM placed whose analysis isn't in yet, fetched by ID;
 * - inbound calls to Setup's inbound_number, newest first, back to the last pull (first pull: 7 days).
 */
let pulling = null;
function pullCalls() {
  pulling ??= pullOnce().finally(() => { pulling = null; }); // the timer and open pages share one pull
  return pulling;
}
async function pullOnce() {
  const base = (db.settings.call_endpoint_path || '/proxy/calls').replace(/\/$/, '');
  const out = { outbound: 0, inbound: 0, new_leads: 0, errors: [] };
  const leadsBefore = db.leads.length;
  const day = 24 * 3600e3;
  for (const c of db.calls.filter(c => c.source === 'api' && c.external_id && c.analysis_status !== 'completed' && Date.now() - Date.parse(c.at) < 2 * day)) {
    const r = await magickvoice('GET', `${base}/${c.external_id}`);
    if (r.ok) { ingestCall(r.data, { source: 'sync', verified: true }); out.outbound++; } else out.errors.push(`call ${c.external_id}: HTTP ${r.status}`);
  }
  const number = normalizePhone(db.settings.inbound_number);
  if (number) {
    const since = Date.parse(db.meta?.inbound_pulled_until || 0) || Date.now() - 7 * day;
    const startedAt = new Date().toISOString();
    let cursor = '', pages = 0, done = false;
    while (!done && pages++ < 20) {
      const r = await magickvoice('GET', `${base}?direction=inbound&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      if (!r.ok) { out.errors.push(`inbound list: HTTP ${r.status}`); break; }
      for (const item of r.data.calls || []) {
        if (Date.parse(item.created_at) < since - 3600e3) { done = true; break; }
        if (db.meta?.calls_cleared_at && Date.parse(item.created_at) < Date.parse(db.meta.calls_cleared_at)) continue;
        if (String(item.inbound_to || '').replace(/\D/g, '').slice(-10) !== number.slice(-10)) continue;
        const known = db.calls.find(c => c.external_id === item.call_id);
        if (known?.analysis_status === 'completed') continue;
        let record = item;
        if (!item.call_analysis && item.analysis_status === 'completed') {
          const d = await magickvoice('GET', `${base}/${item.call_id}`);
          if (d.ok) record = d.data;
        }
        ingestCall(record, { source: 'sync', verified: true });
        out.inbound++;
      }
      cursor = r.data.next_cursor;
      if (!cursor) done = true;
    }
    if (!out.errors.length) { db.meta = { ...(db.meta || {}), inbound_pulled_until: startedAt }; save(); }
  }
  out.new_leads = db.leads.length - leadsBefore;
  return out;
}
route('POST', '/api/calls/pull', async () => pullCalls());

route('GET', '/api/calls/([\\w-]+)', (req, [id]) => {
  const call = db.calls.find(c => c.id === id);
  if (!call) throw new HttpError(404, 'call not found');
  return { ...callSummary(call), transcript: call.transcript ?? [], raw: call.raw };
});
// The inbound agent's prompt with today's active cars built in, ready to paste into MagickVoice.
route('GET', '/api/inbound-prompt', () => {
  if (!activeCars().length) throw new HttpError(400, 'There are no active cars to put in the prompt.');
  const { prompt, rows, chars } = buildInboundPrompt({ cars: activeCars() });
  return { prompt, rows, chars };
});

route('POST', '/api/calls/ingest', async req => {
  const { payload } = await readJSON(req);
  try { return ingestCall(payload, { source: 'manual', verified: false }); } catch (e) { throw new HttpError(400, e.message); }
});

// Post-call webhook (the only route that skips CRM_PASSWORD; it is authenticated by HMAC instead).
route('POST', '/webhooks/magickvoice', async req => {
  const raw = await readRaw(req);
  const verified = verifySignature(raw, req.headers[SIGNATURE_HEADER], WEBHOOK_SECRET);
  if (!verified && !ALLOW_UNSIGNED) {
    // Header names only (no values), to spot a different signature header without leaking secrets.
    console.warn(`[webhook] rejected ${raw.length}-byte delivery: ${req.headers[SIGNATURE_HEADER] ? 'signature mismatch' : `no ${SIGNATURE_HEADER} header`}; headers: ${Object.keys(req.headers).join(', ')}`);
    throw new HttpError(401, 'invalid or missing webhook signature');
  }
  console.log(`[webhook] accepted ${raw.length}-byte delivery (signed: ${verified})`);
  let payload; try { payload = JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'body is not valid JSON'); }
  const r = ingestCall(payload, { source: 'webhook', verified });
  return { ok: true, updated: r.updated, matched_lead: r.lead?.id ?? null };
});

// --- server ------------------------------------------------------------------------------------

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    const isWebhook = url.pathname.startsWith('/webhooks/');
    if (!isWebhook && url.pathname !== '/healthz' && !checkAuth(req)) {
      await slowDownWrongPassword(req);
      return send(res, 401, { error: 'authentication required' }, undefined, { 'WWW-Authenticate': 'Basic realm="Yatrigo CRM"' });
    }
    // Same-origin check for state-changing API calls from a browser.
    if (!isWebhook && req.method !== 'GET' && req.headers.origin) {
      const host = req.headers.host;
      if (new URL(req.headers.origin).host !== host) throw new HttpError(403, 'cross-origin request refused');
    }
    const r = routes.find(r => r.method === req.method && r.re.test(url.pathname));
    if (!r) throw new HttpError(404, 'not found');
    const out = await r.handler(req, url.pathname.match(r.re).slice(1), url);
    if (out?.file) return send(res, 200, readFileSync(out.file), out.type);
    if (out?.body !== undefined && out?.type) return send(res, 200, out.body, out.type, out.headers);
    send(res, 200, out);
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    send(res, status, { error: status === 500 ? 'internal error' : e.message, ...(e.extra || {}) });
  }
});

const AUTO_PULL_SECONDS = Number(env.AUTO_PULL_SECONDS ?? 120);
if (API_KEY && AUTO_PULL_SECONDS > 0) {
  setInterval(() => pullCalls().then(r => {
    if (r.outbound || r.inbound || r.errors.length) console.log(`[pull] outbound ${r.outbound}, inbound ${r.inbound}, new leads ${r.new_leads}${r.errors.length ? `, errors: ${r.errors.join('; ')}` : ''}`);
  }).catch(e => console.error('[pull] failed:', e.message)), AUTO_PULL_SECONDS * 1000).unref();
}

if (remote) {
  // The host stops the server on deploys and when idle: send anything unsaved first.
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, async () => { server.close(); await remote.flush(); process.exit(0); });
}

server.listen(PORT, HOST, () => {
  console.log(`Yatrigo CRM on http://${HOST}:${PORT}`);
  console.log(`  MagickVoice API key: ${API_KEY ? 'set' : 'NOT set (calls and credits disabled)'}`);
  console.log(`  Webhook secret: ${WEBHOOK_SECRET ? 'set' : ALLOW_UNSIGNED ? 'NOT set, unsigned webhooks ALLOWED (dev only)' : 'NOT set, webhooks will be rejected'}`);
  console.log(`  Auto-pull of call results: ${API_KEY && AUTO_PULL_SECONDS > 0 ? `every ${AUTO_PULL_SECONDS}s` : 'off'}`);
  console.log(`  Webhook URL path: /webhooks/magickvoice (signature header: ${SIGNATURE_HEADER})`);
});
