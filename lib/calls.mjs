// Call preparation, post-call payload parsing and webhook signature checks.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { catalogueVariable, selectCatalogue } from './catalogue.mjs';

export const LEAD_STATUSES = ['new', 'contacted', 'interested', 'callback', 'busy', 'not_interested', 'wrong_number', 'no_answer', 'booked', 'do_not_call'];

export const DEFAULT_SETTINGS = {
  api_base_url: 'https://appi.magickvoice.com',
  tenant_id: '',
  // Your MagickVoice IDs and caller_id are entered in Setup, or come with a restored backup.
  account_id: '',
  // MagickVoice identifies an agent by its prompt template ID.
  inbound_agent_slug: '',
  outbound_agent_slug: '',
  // POST starts a call (202 + call_id); GET /proxy/calls/<call_id> returns the call with its analysis.
  call_endpoint_path: '/proxy/calls',
  call_method: 'POST',
  // "variables" mode sends {{catalogue}} on every call; "static" assumes the car list is pasted in the agent script.
  catalogue_mode: 'variable',
  // Most rows sent in {{catalogue}} per call (duplicates removed, best matches for the lead first). 0 = all.
  catalogue_max_rows: '50',
  // Your Yatrigo number that callers dial. Inbound calls to it are pulled into the CRM; empty = no inbound pull.
  inbound_number: '',
  // Payload captured from the dashboard's New call request. Strings may contain {{placeholders}};
  // a string that is exactly "{{variables}}" becomes the whole variables object.
  request_template: JSON.stringify({
    external_ref_id: '{{external_ref_id}}',
    recipient: {
      phone: '{{phone}}',
      language: 'en',
      metadata: { lead_id: '{{lead_id}}', customer_name: '{{customer_name}}', lead_interest: '{{lead_interest}}', crm_notes: '{{crm_notes}}' },
    },
    config: {
      ai_pipeline: 'platinum',
      prompt_template_id: '{{agent_slug}}',
      caller_id: '',
      prompt_variables: '{{variables}}',
      enable_recording: true,
      machine_detection: false,
      hangup_on_machine: false,
    },
  }, null, 2),
};

/** external_ref_id for CRM calls: "crm-<lead uuid>-<ms timestamp>", so results can be traced back to the lead. */
export function makeExternalRef(leadId, now = Date.now()) {
  return `crm-${leadId}-${now}`;
}
const EXTERNAL_REF_RE = /^crm-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-\d+$/i;

/** Normalise an Indian phone number to E.164 (+91XXXXXXXXXX). Returns '' if it doesn't look like a phone. */
export function normalizePhone(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  const digits = s.replace(/\D/g, '');
  if (s.startsWith('+')) return digits.length >= 8 ? `+${digits}` : '';
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return digits.length >= 8 ? `+${digits}` : '';
}

const last10 = p => String(p || '').replace(/\D/g, '').slice(-10);

export function buildVariables(lead, cars, settings) {
  const v = {
    customer_name: lead.name || '',
    lead_interest: lead.lead_interest || '',
    crm_notes: lead.notes || '',
    lead_id: lead.id,
    phone: lead.phone,
  };
  if (settings.catalogue_mode !== 'static') {
    const maxRows = Number(settings.catalogue_max_rows ?? 50) || 0;
    v.catalogue = catalogueVariable(selectCatalogue(cars, { maxRows, interest: lead.lead_interest }));
  }
  return v;
}

/** Fill the request template. Values are inserted as data, never spliced into JSON text, so quoting can't break. */
export function renderTemplate(templateText, ctx) {
  const tpl = JSON.parse(templateText);
  const fill = node => {
    if (typeof node === 'string') {
      if (node === '{{variables}}') return ctx.variables;
      return node.replace(/\{\{(\w+)\}\}/g, (m, k) => {
        if (k in ctx && typeof ctx[k] !== 'object') return String(ctx[k] ?? '');
        if (ctx.variables && k in ctx.variables) return String(ctx.variables[k] ?? '');
        return m;
      });
    }
    if (Array.isArray(node)) return node.map(fill);
    if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fill(v)]));
    return node;
  };
  return fill(tpl);
}

const shellQuote = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

export function buildCurl(settings, body) {
  const url = settings.api_base_url.replace(/\/$/, '') + (settings.call_endpoint_path || '/<CALL_ENDPOINT_PATH>');
  return [
    `curl -sS -X ${settings.call_method || 'POST'} ${shellQuote(url)}`,
    `  -H "X-Platform-Key: $MAGICKVOICE_API_KEY"`,
    `  -H ${shellQuote(`X-Tenant-Id: ${settings.tenant_id}`)}`,
    `  -H ${shellQuote(`X-Account-Id: ${settings.account_id}`)}`,
    `  -H 'Content-Type: application/json'`,
    `  --data-binary ${shellQuote(JSON.stringify(body))}`,
  ].join(' \\\n');
}

export function prepareCall({ lead, cars, settings, direction = 'outbound', now = Date.now() }) {
  const variables = buildVariables(lead, cars, settings);
  const agent_slug = direction === 'inbound' ? settings.inbound_agent_slug : settings.outbound_agent_slug;
  const external_ref_id = makeExternalRef(lead.id, now);
  const body = renderTemplate(settings.request_template, { agent_slug, phone: lead.phone, lead_id: lead.id, external_ref_id, variables });
  return { agent_slug, external_ref_id, variables, body, curl: buildCurl(settings, body), endpointKnown: Boolean(settings.call_endpoint_path) };
}

/** Reasons an outbound call to this lead must not be placed right now. Empty array means OK. */
export function outboundBlockers(lead, now = new Date(), { allowAnyHour = false } = {}) {
  const reasons = [];
  if (!lead.consent) reasons.push('Lead has not given consent to be called.');
  if (lead.status === 'do_not_call') reasons.push('Lead is marked do-not-call.');
  if (!normalizePhone(lead.phone)) reasons.push('Lead has no valid phone number.');
  if (!allowAnyHour) {
    const istHour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(now));
    if (istHour < 9 || istHour >= 21) reasons.push('Outside calling hours (9 AM to 9 PM IST).');
  }
  return reasons;
}

// --- Post-call payloads ----------------------------------------------------------

// The analysis model fills empty fields with phrases like "Not applicable"; treat those as empty.
const EMPTY_VALUES = /^(not applicable|not_applicable|not[ _]provided|n\/a|na|none|null|unknown|-)$/i;
const pick = (...vals) => vals.find(v => v !== undefined && v !== null && v !== '' && !(typeof v === 'string' && EMPTY_VALUES.test(v.trim())));
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

/** Webhooks may wrap the call record ({event, data: {...}} or {call: {...}}); return the record itself. */
function unwrap(p) {
  for (const k of ['data', 'call', 'payload', 'body']) {
    if (isObj(p[k]) && (p[k].call_id || p[k].recipient_phone || p[k].call_analysis)) return { ...p[k], _event: p.event ?? p.type };
  }
  return p;
}

function findAnalytics(p) {
  const ca = p.call_analysis;
  if (isObj(ca)) return { ...(isObj(ca.custom) ? ca.custom : {}), _common_summary: ca.common?.summary };
  const candidates = [p.analytics, p.post_call_analytics, p.postCallAnalytics, p.analysis, p.extracted_data, p.extractedData, p.result?.analytics];
  return candidates.find(isObj) || {};
}

/**
 * Pull the fields the CRM needs out of a MagickVoice call record: a webhook body, the response of
 * GET /proxy/calls/<call_id>, or JSON pasted in the Calls tab. MagickVoice's own shape is
 * recipient_phone / recipient_metadata / prompt_variables / call_analysis.custom; older guesses are still accepted.
 */
const TRIP_SOURCES = {
  trip_car: ['preferred_car', 'preferred_vehicle'],
  trip_pickup: ['pickup_date', 'pickup_datetime'],
  trip_return: ['return_date', 'return_datetime'],
  trip_duration: ['days', 'rental_duration'],
  trip_location: ['pickup_location'],
};
export const TRIP_FIELDS = Object.keys(TRIP_SOURCES);

/** Trip details the caller gave, from the agent's analysis fields. Only fields with a real value are returned. */
export function tripDetails(analytics = {}) {
  const out = {};
  for (const [field, names] of Object.entries(TRIP_SOURCES)) {
    const v = pick(...names.map(n => analytics[n]));
    if (v !== undefined && typeof v !== 'object') out[field] = field === 'trip_duration' && /^\d+$/.test(String(v)) ? `${v} day${Number(v) === 1 ? '' : 's'}` : String(v).trim();
  }
  return out;
}

/** The spoken turns of a call as [{role: 'agent'|'customer', text, at}]. */
export function parseTranscript(log) {
  if (!Array.isArray(log)) return [];
  return log
    .filter(t => t && typeof t.content === 'string' && t.content.trim() && ['assistant', 'agent', 'user', 'customer'].includes(t.role))
    .map(t => ({ role: t.role === 'user' || t.role === 'customer' ? 'customer' : 'agent', text: t.content.trim().replace(/^"([\s\S]*)"$/, '$1'), at: t.timestamp ?? null }));
}

export function parseCallPayload(input) {
  if (!isObj(input)) throw new Error('payload must be a JSON object');
  const p = unwrap(input);
  const a = findAnalytics(p);
  const callee = p.callee || p.recipient || {};
  const meta = { ...(p.prompt_variables || {}), ...(p.variables || {}), ...(p.metadata || {}), ...(callee.metadata || {}), ...(p.recipient_metadata || {}) };
  const refLead = EXTERNAL_REF_RE.exec(p.external_ref_id || '')?.[1];
  const phone = normalizePhone(pick(p.direction === 'inbound' ? p.inbound_from : undefined, p.recipient_phone, callee.phone_number, callee.phone, callee.number, p.to, p.to_number, p.phone,
    p.customer?.phone, meta.phone, a.phone));
  const leadStatus = pick(a.lead_status, p.lead_status);
  return {
    external_id: pick(p.call_id, p.callId, p.id) ?? null,
    external_ref_id: p.external_ref_id ?? null,
    lead_id: pick(meta.lead_id, refLead, p.lead_id) ?? null,
    phone,
    direction: pick(p.direction) || null,
    inbound_to: pick(p.inbound_to) ?? null,
    customer_name: pick(a.customer_name, p.recipient_name) ?? null,
    created_at: pick(p.created_at) ?? null,
    call_status: pick(p.status) ?? null,
    analysis_status: pick(p.analysis_status) ?? null,
    lead_status: leadStatus ? String(leadStatus).toLowerCase().replace(/[\s-]+/g, '_') : null,
    callback_time: pick(a.callback_time, p.callback_time) ?? null,
    summary: pick(a.call_summary, a.summary, a._common_summary, p.conversation_summary, p.summary, p.call_summary) ?? '',
    analytics: a,
    transcript: parseTranscript(p.conversation_log),
    needs_followup: a.escalation_or_followup_required === true || a.escalation_or_followup_required === 'true',
    duration_sec: pick(p.duration_seconds, p.duration) ?? null,
    recording_url: pick(p.recording_url, p.recordingUrl) ?? null,
  };
}

export function matchLead(leads, parsed) {
  if (parsed.lead_id) {
    const byId = leads.find(l => l.id === parsed.lead_id);
    if (byId) return byId;
  }
  const key = last10(parsed.phone);
  if (!key) return null;
  return leads.find(l => last10(l.phone) === key) || null;
}

/** Map an analytics lead_status to a CRM status update. */
export function statusUpdate(leadStatus) {
  const s = String(leadStatus || '');
  // The agent's analysis can use its own labels, e.g. "voicemail_or_no_answer"; map them by keyword.
  if (/do_not_call|dnc|stop_calling/.test(s)) return { status: 'do_not_call', consent: false };
  if (/voicemail|no_answer|not_reachable|unreachable|no_response/.test(s)) return { status: 'no_answer' };
  if (/wrong_number/.test(s)) return { status: 'wrong_number' };
  if (/not_interested/.test(s)) return { status: 'not_interested' };
  if (/callback|call_back|busy/.test(s)) return { status: 'callback' };
  if (/booked|confirmed/.test(s)) return { status: 'booked' };
  if (/interested|hot|warm/.test(s)) return { status: 'interested' };
  switch (leadStatus) {
    case 'interested': return { status: 'interested' };
    case 'callback': case 'busy': return { status: 'callback' };
    case 'not_interested': return { status: 'not_interested' };
    case 'wrong_number': return { status: 'wrong_number' };
    case 'no_answer': return { status: 'no_answer' };
    case 'do_not_call': return { status: 'do_not_call', consent: false };
    case 'booked': return { status: 'booked' };
    default: return { status: 'contacted' };
  }
}

// --- Webhook signatures -------------------------------------------------------------

/**
 * Check an HMAC-SHA256 signature of the raw request body. Accepts hex or base64, with or without a "sha256=" prefix.
 * The header name is configurable because MagickVoice's isn't documented.
 */
export function verifySignature(rawBody, signatureHeader, secret) {
  if (!secret || !signatureHeader) return false;
  const sig = String(signatureHeader).trim().replace(/^sha256=/i, '');
  const mac = createHmac('sha256', secret).update(rawBody);
  const digest = mac.digest();
  for (const expected of [Buffer.from(digest.toString('hex')), Buffer.from(digest.toString('base64'))]) {
    const got = Buffer.from(sig);
    if (got.length === expected.length && timingSafeEqual(got, expected)) return true;
  }
  return false;
}
