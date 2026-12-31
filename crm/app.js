const state = { leads: [], cars: [], calls: [], settings: {}, statuses: [], server: {} };
const ui = { selected: new Set(), dir: '', callId: null, detail: null, drawer: null, lastState: '', lastPull: 0 };
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = n => Number(n).toLocaleString('en-IN');
const words = s => { const t = String(s ?? '').replace(/[_-]+/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
const last10 = p => String(p || '').replace(/\D/g, '').slice(-10);
const phoneText = p => /^\+91\d{10}$/.test(p || '') ? `+91 ${p.slice(3, 8)} ${p.slice(8)}` : p || 'Number hidden';
const plate = (p, large) => `<span class="plate ${large ? 'large' : ''}">${esc(phoneText(p))}</span>`;
const pill = (s, cls = s) => `<span class="pill ${esc(cls)}">${esc(words(s))}</span>`;
const leadOf = id => state.leads.find(l => l.id === id);
const TRIP = { trip_car: 'Car', trip_pickup: 'Pickup', trip_return: 'Return', trip_duration: 'Duration', trip_location: 'Pickup place' };

function when(iso) {
  const d = new Date(iso); if (!iso || Number.isNaN(+d)) return '';
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  return `${days === 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time}`;
}
const length = s => s == null ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

function toast(msg, ms = 3500) { const t = $('#toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => t.style.display = 'none', ms); }

async function api(path, method = 'GET', body) {
  const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw Object.assign(new Error(data?.error || `Request failed (HTTP ${res.status})`), { data });
  return data;
}

async function load() {
  const next = await api('/api/state');
  const key = JSON.stringify(next);
  if (key === ui.lastState) return;
  const carsChanged = JSON.stringify(next.cars) !== JSON.stringify(state.cars);
  ui.lastState = key;
  Object.assign(state, next);
  renderToday(); renderLeads(); renderCalls(); renderSetup();
  if (carsChanged) renderCars();
  if (ui.drawer && $('#drawer').open) renderDrawer();
}

// --- call state

const ENDED = /complet|fail|no.?answer|busy|cancel|ended|voicemail|reject|error|unreach/i;
const age = c => Date.now() - Date.parse(c.at);
const isLive = c => !ENDED.test(c.call_status || '') && !c.lead_status && c.analysis_status !== 'completed' && Boolean(c.external_id) && age(c) < 20 * 60e3;
const isSummarising = c => /complet|ended/i.test(c.call_status || '') && c.analysis_status !== 'completed' && Boolean(c.external_id) && age(c) < 20 * 60e3;
const incoming = c => c.direction === 'inbound';
const callName = c => leadOf(c.lead_id)?.name || c.customer_name || phoneText(c.phone);

function callStatus(c) {
  if (isLive(c)) return pill(c.call_status || 'Calling', 'live');
  if (isSummarising(c)) return pill('Writing summary', 'live');
  if (c.lead_status) return pill(c.lead_status);
  return pill(c.call_status || 'Logged', /fail|error/i.test(c.call_status || '') ? 'failed' : '');
}
const arrow = c => `<svg class="${incoming(c) ? 'in' : 'out'}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${incoming(c) ? 'Incoming' : 'Outgoing'}"><path d="${incoming(c) ? 'M16 4 5 15M5 7v8h8' : 'M4 16 15 5M7 5h8v8'}"/></svg>`;
const callRow = c => `<button class="call" data-act="open-call" data-id="${esc(c.id)}" ${c.id === ui.callId ? 'aria-current="true"' : ''}>${arrow(c)}<b>${esc(callName(c))}</b>${callStatus(c)}<small>${incoming(c) ? 'Incoming' : 'Outgoing'}, ${esc(when(c.at))}</small><small>${length(c.duration_sec)}</small></button>`;

// --- today

function hoursProblem() {
  if (state.server.allowAnyHour) return '';
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date()));
  return h < 9 || h >= 21 ? 'Samar can call between 9 AM and 9 PM, India time.' : '';
}
function setHours(form) {
  const msg = !state.server.apiKeyConfigured ? 'The MagickVoice key is not set on the server, so calls are off.' : hoursProblem();
  const p = form.querySelector('.hours'); p.textContent = msg; p.hidden = !msg;
  form.querySelector('.big').disabled = Boolean(msg);
}

function followups() {
  return state.leads.map(l => {
    if (l.status === 'do_not_call' || l.status === 'booked') return null;
    const last = state.calls.find(c => c.lead_id === l.id);
    if (l.status === 'callback' || l.status === 'busy') return { l, rank: 0, why: l.callback_time ? `Call back: ${l.callback_time}` : 'Asked for a call back' };
    if (last?.needs_followup) return { l, rank: 1, why: last.summary || 'Needs an answer from the team' };
    if (l.status === 'interested') return { l, rank: 2, why: `Interested${l.lead_interest ? ` in ${l.lead_interest}` : ''}` };
    if (l.status === 'new' && last && incoming(last)) return { l, rank: 3, why: 'New caller' };
    return null;
  }).filter(Boolean).sort((a, b) => a.rank - b.rank || String(a.l.callback_time).localeCompare(String(b.l.callback_time)));
}

function renderToday() {
  const n = state.settings.inbound_number, last = state.calls.find(incoming);
  $('#line-plate').innerHTML = n ? plate(n, true) : '<a class="button" href="#setup">Add your incoming number</a>';
  $('#line-text').textContent = n ? 'Customers call this number. When a call ends, the caller, their trip and the conversation appear here.' : 'Add the number customers call to bring incoming calls in here.';
  $('#line-last').textContent = last ? `Last incoming call: ${callName(last)}, ${when(last.at)}` : 'No incoming calls yet.';
  setHours($('#dial-form'));
  $('#phones').innerHTML = state.leads.map(l => `<option value="${esc(l.phone)}">${esc(l.name)}</option>`).join('');
  const week = state.calls.filter(c => age(c) < 7 * 864e5);
  const count = s => state.leads.filter(l => s.includes(l.status)).length;
  $('#counts').innerHTML = [[week.filter(incoming).length, 'incoming, last 7 days'], [week.filter(c => !incoming(c)).length, 'outgoing, last 7 days'], [count(['interested']), 'interested'], [count(['callback', 'busy']), 'waiting for a call back']]
    .map(([v, t]) => `<div><b>${v}</b><span>${t}</span></div>`).join('');
  $('#followups').innerHTML = followups().slice(0, 8).map(({ l, why }) => `<div class="item"><div><button class="link" data-act="open-lead" data-id="${esc(l.id)}">${esc(l.name)}</button><p>${esc(why)}</p></div><button data-act="call-lead" data-id="${esc(l.id)}">Call</button></div>`).join('') || '<p class="empty">Nobody is waiting. Customers who ask for a call back or show interest will be listed here.</p>';
  $('#recent').innerHTML = state.calls.slice(0, 7).map(callRow).join('') || '<p class="empty">No calls yet. Place one above, or ring your incoming number to test it.</p>';
  const live = state.calls.filter(isLive).length;
  $('#live-count').hidden = !live; $('#live-count').textContent = `${live} live`;
  $('#server-state').textContent = state.server.apiKeyConfigured ? 'MagickVoice key set' : 'MagickVoice key missing';
}

/** Save the customer, then place the call. Used by the Today form and the call dialog. */
async function submitCall(form) {
  const btn = form.querySelector('.big'), err = form.querySelector('.error');
  const f = Object.fromEntries(new FormData(form)), consent = form.consent.checked;
  err.hidden = true;
  const fail = m => { err.textContent = m; err.hidden = false; };
  if (!consent) return fail('Tick the box to confirm they agreed to be called.');
  btn.disabled = true; btn.textContent = 'Calling…';
  try {
    let lead = f.id ? leadOf(f.id) : state.leads.find(l => last10(l.phone) === last10(f.phone) && last10(f.phone).length === 10);
    const body = { name: f.name, consent };
    if (f.lead_interest || f.id) body.lead_interest = f.lead_interest;
    if ('notes' in f) body.notes = f.notes;
    lead = lead ? await api(`/api/leads/${lead.id}`, 'PUT', body) : await api('/api/leads', 'POST', { ...body, phone: f.phone, source: 'crm call' });
    const r = await api('/api/calls/start', 'POST', { lead_id: lead.id });
    if (form.id === 'dial-form') form.reset(); else $('#modal').close();
    $('#drawer').close();
    await load(); openCall(r.id); tick();
  } catch (e) { await load().catch(() => {}); fail(e.message); }
  finally { btn.textContent = 'Call now'; btn.disabled = false; setHours(form); }
}
$('#dial-form').onsubmit = e => { e.preventDefault(); submitCall(e.target); };
$('#dial-form').phone.onchange = e => {
  const l = state.leads.find(x => last10(x.phone) === last10(e.target.value) && last10(e.target.value).length === 10), f = e.target.form;
  if (l) { f.name.value = l.name; f.lead_interest.value = l.lead_interest; f.consent.checked = l.consent; }
};

function callDialog(id) {
  const l = leadOf(id); if (!l) return;
  if (l.status === 'do_not_call') return toast(`${l.name} asked not to be called. Change their status first if that's wrong.`, 6000);
  $('#modal').innerHTML = `<form class="stack" id="call-form"><div class="bar"><h2>Call ${esc(l.name)}</h2>${plate(l.phone)}</div>
    <input type="hidden" name="id" value="${esc(l.id)}"><input type="hidden" name="name" value="${esc(l.name)}">
    <p class="hint">Samar sees what you write here before the call.</p>
    <label>Looking for<input name="lead_interest" value="${esc(l.lead_interest)}"></label>
    <label>Notes for Samar<textarea name="notes" rows="5">${esc(l.notes)}</textarea></label>
    <label class="check"><input type="checkbox" name="consent" ${l.consent ? 'checked' : ''}> They agreed to be called</label>
    <p class="hours" hidden></p><p class="error" role="alert" hidden></p>
    <div class="bar"><button class="big">Call now</button><button type="button" data-act="close">Cancel</button></div>
    <details id="tech"><summary>Request details</summary><p class="hint">Built from the saved customer record.</p><div></div></details></form>`;
  const form = $('#call-form');
  form.onsubmit = e => { e.preventDefault(); submitCall(form); };
  $('#tech').ontoggle = async e => {
    if (!e.target.open) return;
    const box = e.target.querySelector('div');
    try {
      const p = await api('/api/calls/prepare', 'POST', { lead_id: id, direction: 'outbound' });
      const full = { Variables: JSON.stringify(p.variables, null, 2), Body: JSON.stringify(p.body, null, 2), curl: p.curl };
      box.innerHTML = Object.entries(full).map(([k, v]) => `<div class="bar"><h3>${k}</h3><button type="button" data-copy="${k}">Copy</button></div><pre>${esc(v.length > 3000 ? `${v.slice(0, 3000)}\n… Copy gets the rest` : v)}</pre>`).join('');
      box.onclick = ev => { const k = ev.target.dataset.copy; if (k) copy(full[k], `${k} copied`); };
    } catch (x) { box.textContent = x.message; }
  };
  setHours(form); $('#modal').showModal();
}

// --- customers

function renderLeads() {
  const sel = $('#lead-filter'), cur = sel.value;
  sel.innerHTML = '<option value="">Every status</option>' + state.statuses.map(s => `<option value="${esc(s)}">${esc(words(s))}</option>`).join(''); sel.value = cur;
  const rows = shownLeads();
  $('#lead-table tbody').innerHTML = rows.map(l => `<tr>
    <td><input type="checkbox" data-sel="${esc(l.id)}" aria-label="Select ${esc(l.name)}" ${ui.selected.has(l.id) ? 'checked' : ''}></td>
    <td><button class="link" data-act="open-lead" data-id="${esc(l.id)}">${esc(l.name || 'No name')}</button><div class="hint">${esc(l.city || l.source)}</div></td>
    <td>${plate(l.phone)}</td>
    <td>${esc(l.lead_interest || l.trip_car || '')}${l.trip_pickup ? `<div class="hint">${esc(l.trip_pickup)}</div>` : ''}</td>
    <td>${pill(l.status)}</td><td class="nowrap">${esc(when(l.last_call_at)) || '<span class="hint">Never</span>'}</td>
    <td><button data-act="call-lead" data-id="${esc(l.id)}">Call</button></td></tr>`).join('')
    || `<tr><td colspan="7" class="empty">${state.leads.length ? 'No customers match.' : 'No customers yet. Add one, import a CSV, or let incoming callers fill this list.'}</td></tr>`;
}
function shownLeads() {
  const q = $('#lead-search').value.toLowerCase().trim(), st = $('#lead-filter').value;
  return state.leads.filter(l => (!st || l.status === st) && (!q || [l.name, l.phone, l.lead_interest, l.notes, l.city, l.trip_car].join(' ').toLowerCase().includes(q) || (/^[\d\s+]{4,}$/.test(q) && l.phone.includes(q.replace(/\D/g, '')))))
    .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
}
$('#lead-search').oninput = $('#lead-filter').onchange = renderLeads;
$('#lead-all').onchange = e => { shownLeads().forEach(l => ui.selected[e.target.checked ? 'add' : 'delete'](l.id)); renderLeads(); };
$('#lead-table').onchange = e => { const id = e.target.dataset.sel; if (id) ui.selected[e.target.checked ? 'add' : 'delete'](id); };

const tripList = (o, extra = '') => { const r = Object.entries(TRIP).filter(([k]) => o[k]); return r.length || extra ? `<dl class="trip">${r.map(([k, t]) => `<div><dt>${t}</dt><dd>${esc(o[k])}</dd></div>`).join('')}${extra}</dl>` : ''; };

function renderDrawer() {
  const l = leadOf(ui.drawer); if (!l) return $('#drawer').close();
  const calls = state.calls.filter(c => c.lead_id === l.id), trip = tripList(l);
  $('#drawer').innerHTML = `<div class="stack">
    <div class="bar"><h2>${esc(l.name || 'No name')}</h2><button data-act="close">Close</button></div>
    <div class="bar">${plate(l.phone)}${pill(l.status)}<span class="hint">${esc([l.city, l.source && `from ${l.source}`].filter(Boolean).join(', '))}</span></div>
    <div class="bar"><button class="primary" data-act="call-lead" data-id="${esc(l.id)}">Call</button><button data-act="edit-lead" data-id="${esc(l.id)}">Edit</button><button class="danger" data-act="delete-lead" data-id="${esc(l.id)}">Delete</button></div>
    ${l.consent ? '<p class="hint">Agreed to be called.</p>' : `<div class="consent">Hasn't agreed to be called yet.<button data-act="consent" data-id="${esc(l.id)}">Record agreement</button></div>`}
    ${l.callback_time ? `<p><b>Call back:</b> ${esc(l.callback_time)}</p>` : ''}
    <div><h3>Wants</h3><p>${esc(l.lead_interest || 'Not known yet')}</p></div>
    ${trip ? `<div><h3>Trip</h3>${trip}${l.trip_captured_at ? `<p class="hint">As said on the call: ${esc(when(l.trip_captured_at))}. "Tomorrow" means the day after.</p>` : ''}</div>` : ''}
    <div><h3>Calls</h3>${calls.map(callRow).join('') || '<p class="hint">None yet.</p>'}</div>
    ${l.notes ? `<div><h3>Notes</h3><p class="notes">${esc(l.notes)}</p></div>` : ''}</div>`;
}
function openLead(id) { ui.drawer = id; renderDrawer(); if (!$('#drawer').open) $('#drawer').showModal(); }

function leadForm(l) {
  const inp = (k, t, extra = '') => `<label>${t}<input name="${k}" value="${esc(l?.[k])}" ${extra}></label>`;
  $('#modal').innerHTML = `<form class="stack"><h2>${l ? 'Edit customer' : 'Add customer'}</h2><div class="fields">
    ${inp('name', 'Name', 'required')}${inp('phone', 'Phone', 'required type="tel"')}${inp('city', 'City')}${inp('source', 'Source')}
    <label>Status<select name="status">${state.statuses.map(s => `<option value="${esc(s)}" ${s === (l?.status || 'new') ? 'selected' : ''}>${esc(words(s))}</option>`).join('')}</select></label>
    ${inp('callback_time', 'Call back at', 'placeholder="2027-01-05 18:00"')}
    ${inp('lead_interest', 'Looking for')}${Object.entries(TRIP).map(([k, t]) => inp(k, t)).join('')}
    <label class="wide">Notes<textarea name="notes" rows="4">${esc(l?.notes)}</textarea></label>
    <label class="check wide"><input type="checkbox" name="consent" ${l?.consent ? 'checked' : ''}> They agreed to be called</label></div>
    <p class="error" role="alert" hidden></p><div class="bar"><button class="primary">Save</button><button type="button" data-act="close">Cancel</button></div></form>`;
  const form = $('#modal form');
  form.onsubmit = async e => {
    e.preventDefault();
    try {
      await api(l ? `/api/leads/${l.id}` : '/api/leads', l ? 'PUT' : 'POST', { ...Object.fromEntries(new FormData(form)), consent: form.consent.checked });
      $('#modal').close(); toast('Customer saved'); await load();
    } catch (x) { const p = form.querySelector('.error'); p.textContent = x.message; p.hidden = false; }
  };
  $('#modal').showModal();
}

// --- calls

function renderCalls() {
  const rows = state.calls.filter(c => !ui.dir || (ui.dir === 'inbound') === incoming(c));
  $('#call-list').innerHTML = rows.map(callRow).join('') || `<p class="empty">${ui.dir === 'inbound' ? 'No incoming calls yet. Ring your number to test it; the call shows up here within a minute.' : 'No calls yet.'}</p>`;
  if (!ui.callId && rows[0]) ui.callId = rows[0].id;
  renderDetail();
}

async function renderDetail() {
  const id = ui.callId, c = state.calls.find(x => x.id === id), el = $('#call-detail');
  if (!c) { el.dataset.key = ''; el.innerHTML = '<p class="empty">Choose a call to read the conversation.</p>'; return; }
  if (ui.detail?.id !== id || ui.detail.updated_at !== c.updated_at) {
    try { const d = await api(`/api/calls/${id}`); if (ui.callId !== id) return; ui.detail = d; } catch (e) { el.dataset.key = ''; el.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
  }
  const d = ui.detail, l = leadOf(c.lead_id), a = c.analytics || {};
  const val = (...k) => k.map(n => a[n]).find(v => v !== undefined && v !== null && !/^(|n\/a|na|none|null|unknown|-|not[ _](applicable|provided))$/i.test(String(v).trim()));
  const known = { trip_car: val('preferred_car', 'preferred_vehicle'), trip_pickup: val('pickup_date', 'pickup_datetime'), trip_return: val('return_date', 'return_datetime'), trip_duration: /^\d+$/.test(val('days', 'rental_duration')) ? `${val('days', 'rental_duration')} days` : val('days', 'rental_duration'), trip_location: val('pickup_location') };
  const more = [['Name', val('customer_name')], ['Call back', c.callback_time], ['Discount', val('applicable_discount')], ['Language', val('language') && words(val('language'))], ['Question', val('customer_query_or_complaint')]].filter(x => x[1]).map(([t, v]) => `<div><dt>${t}</dt><dd>${esc(v)}</dd></div>`).join('');
  const s = c.call_status || '', at = isSummarising(c) ? 3 : /progress|answer|active|talk/i.test(s) ? 2 : /ring|initiat|dial/i.test(s) ? 1 : 0;
  const steps = isLive(c) || isSummarising(c) ? `<ol class="steps">${['Queued', 'Ringing', 'Talking', 'Writing summary'].map((t, i) => `<li class="${i < at ? 'done' : i === at ? 'now' : ''}">${t}</li>`).join('')}</ol>` : '';
  const rec = /^https:\/\//.test(c.recording_url || '') ? `<div><h3>Recording</h3><audio controls preload="none" src="${esc(c.recording_url)}"></audio></div>` : '';
  // Redraw only when this call changed, so playback and the open raw record aren't reset by polling.
  const key = [id, c.updated_at, c.call_status, steps, callName(c), Boolean(l)].join('|');
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  let raw = d.raw || ''; try { raw = JSON.stringify(JSON.parse(raw), null, 2); } catch { /* shown as stored */ }
  el.innerHTML = `<button class="back" data-act="back">All calls</button>
    <div class="who"><h2>${esc(callName(c))}</h2>${plate(c.phone)}${steps ? '' : callStatus(c)}
      <span class="end">${l ? `<button data-act="open-lead" data-id="${esc(l.id)}">Customer</button><button class="primary" data-act="call-lead" data-id="${esc(l.id)}">Call back</button>` : ''}</span></div>
    <p class="hint">${incoming(c) ? 'Incoming' : 'Outgoing'}, ${esc(when(c.at))}${c.duration_sec != null ? `, ${length(c.duration_sec)} long` : ''}${c.source === 'webhook' && !c.verified ? ', from an unsigned webhook' : ''}</p>
    ${steps}${c.summary && !steps ? `<p class="summary">${esc(c.summary)}</p>` : ''}
    ${tripList(known, more) && `<div><h3>What they told Samar</h3>${tripList(known, more)}</div>`}${rec}
    <div><h3>Conversation</h3>${d.transcript.length ? `<div class="turns">${d.transcript.map(t => `<div class="turn ${t.role === 'customer' ? 'customer' : ''}"><small>${t.role === 'customer' ? 'Customer' : 'Samar'}</small>${esc(t.text)}</div>`).join('')}</div>` : `<p class="hint">${steps ? 'Appears when the call ends.' : 'No conversation was recorded.'}</p>`}</div>
    <details><summary>Raw record</summary>${c.external_id ? `<button data-act="sync" data-id="${esc(c.external_id)}">Refresh from MagickVoice</button>` : ''}<pre>${esc(raw)}</pre></details>`;
}
function openCall(id) {
  ui.callId = id; $('#drawer').close(); $('.split').classList.add('open');
  if (location.hash !== '#calls') location.hash = 'calls';
  renderCalls();
}

function ingestDialog() {
  $('#modal').innerHTML = `<form class="stack"><h2>Add a call from JSON</h2><p class="hint">Paste a MagickVoice webhook body or call record. It is matched to a customer by lead ID, then by phone.</p>
    <textarea name="json" rows="10" class="code" required aria-label="Call JSON"></textarea><p class="error" role="alert" hidden></p>
    <div class="bar"><button class="primary">Add call</button><button type="button" data-act="close">Cancel</button></div></form>`;
  const form = $('#modal form');
  form.onsubmit = async e => {
    e.preventDefault();
    const fail = m => { const p = form.querySelector('.error'); p.textContent = m; p.hidden = false; };
    let payload; try { payload = JSON.parse(form.json.value); } catch { return fail('That is not valid JSON.'); }
    try { const r = await api('/api/calls/ingest', 'POST', { payload }); $('#modal').close(); toast(r.lead ? `Added to ${r.lead.name}` : 'Added, but no customer matched', 5000); await load(); openCall(r.call.id); } catch (x) { fail(x.message); }
  };
  $('#modal').showModal();
}

// --- cars

function carMatches(c, q) {
  const seat = q.match(/(\d)\s*-?\s*seat(?:er|s)?\b/);
  if (seat && Number(seat[1]) !== c.seats) return false;
  q = q.replace(/(\d)\s*-?\s*seat(?:er|s)?\b/, ' ').trim();
  const hay = [c.car_id, c.car_name, c.category, c.description, c.fuel, c.gearbox, c.brand, c.branch].join(' ').toLowerCase();
  return !q || q.split(/\s+/).every(w => hay.includes(w));
}
function renderCars() {
  const sel = $('#car-cat'), cur = sel.value;
  sel.innerHTML = '<option value="">Every category</option>' + [...new Set(state.cars.map(c => c.category))].map(c => `<option value="${esc(c)}">${esc(words(c))}</option>`).join(''); sel.value = cur;
  const q = $('#car-search').value.toLowerCase().trim(), act = $('#car-active').value;
  const rows = state.cars.filter(c => carMatches(c, q) && (!sel.value || c.category === sel.value) && (act === '' || String(Number(c.active !== false)) === act));
  $('#car-table tbody').innerHTML = rows.map(c => `<tr><td><span class="plate">${esc(c.car_id)}</span></td><td><b>${esc(c.car_name)}</b>${c.branch ? `<div class="hint">${esc(c.branch)}</div>` : ''}</td><td>${esc(c.description)}</td>
    <td class="num"><input type="number" min="1" value="${esc(c.weekday_rate)}" data-rate="${esc(c.car_id)}" aria-label="Weekday rate for ${esc(c.car_name)}"></td><td class="num">${c.weekend_rate ? inr(c.weekend_rate) : ''}</td>
    <td><input type="checkbox" data-active="${esc(c.car_id)}" aria-label="${esc(c.car_name)} active" ${c.active !== false ? 'checked' : ''}></td><td><button data-act="quote" data-id="${esc(c.car_id)}">Quote</button></td></tr>`).join('') || `<tr><td colspan="7" class="empty">${state.cars.length ? 'No cars match.' : 'No cars yet. Import a CSV to add your fleet.'}</td></tr>`;
  $('#car-stats').textContent = `${state.cars.filter(c => c.active !== false).length} active of ${state.cars.length}`;
}
$('#car-search').oninput = $('#car-cat').onchange = $('#car-active').onchange = renderCars;
$('#car-table').onchange = async e => {
  const { active, rate } = e.target.dataset; if (!active && !rate) return;
  try { await api(`/api/cars/${active || rate}`, 'PUT', active ? { active: e.target.checked } : { weekday_rate: Number(e.target.value) }); toast('Car updated. Copy the inbound prompt again in Setup so Samar knows.', 5000); await load(); } catch (x) { toast(x.message, 5000); renderCars(); }
};

function quoteDialog(id) {
  const c = state.cars.find(x => x.car_id === id), d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  $('#modal').innerHTML = `<form class="stack"><h2>Quote for ${esc(c.car_name)}</h2><div class="fields">
    <label>Pickup date<input type="date" name="pickupDate" value="${today}" required></label><label>Days<input type="number" name="days" min="1" value="3" required></label>
    <label>Protection<select name="protection"><option value="basic">Basic (included)</option><option value="scratch">Scratches &amp; Damage Pass</option><option value="plus">Pass Plus</option><option value="full">Full Protection (proposed)</option></select></label>
    <label>Weekday flat discount<select name="weekdayFlat"><option value="0">None</option><option>500</option><option>1000</option><option>1500</option></select></label>
    <label>Weekend delivery fee<input type="number" name="weekendDeliveryFee" min="300" max="1000" placeholder="300 to 1000"></label></div>
    <div class="bar"><label class="check"><input type="checkbox" name="delivery"> Delivery</label><label class="check"><input type="checkbox" name="firstBooking"> First booking</label><label class="check"><input type="checkbox" name="zeroDeposit"> Zero deposit</label></div>
    <div class="bar"><button class="primary">Work out price</button><button type="button" data-act="close">Close</button></div><div id="quote-out"></div></form>`;
  const f = $('#modal form');
  f.onsubmit = async e => {
    e.preventDefault();
    const body = { ...Object.fromEntries(new FormData(f)), car_id: id }; for (const k of ['delivery', 'firstBooking', 'zeroDeposit']) body[k] = f[k].checked;
    if (!body.weekendDeliveryFee) delete body.weekendDeliveryFee;
    try {
      const q = await api('/api/quote', 'POST', body), weekend = q.blocks.filter(b => b.weekend).length;
      const row = (t, v, neg) => v ? `<tr><td>${esc(t)}</td><td class="num">${neg ? '−' : ''}₹${inr(v)}</td></tr>` : '';
      $('#quote-out').innerHTML = `<table>${row(`${q.days} days (${q.days - weekend} weekday, ${weekend} weekend)`, q.rentalBeforeDiscounts)}${row(`Duration discount (${q.tier})`, q.durationDiscount, true)}${row('First booking', q.firstBookingDiscount, true)}${row('Weekday flat discount', q.weekdayFlatDiscount, true)}${row(q.protectionPlan, q.protection)}${row('Weekend delivery', q.delivery)}
        <tr><td><b>Total</b></td><td class="num"><b>₹${inr(q.total)}</b></td></tr>${row('Refundable deposit', q.refundableDeposit)}${row('Late return, per hour', q.lateFeePerHour)}</table>${q.notes.map(n => `<p class="hint">${esc(n)}</p>`).join('')}`;
    } catch (x) { $('#quote-out').innerHTML = `<p class="error">${esc(x.message)}</p>`; }
  };
  $('#modal').showModal();
}

// --- setup

function renderSetup() {
  const f = $('#settings-form'), s = state.server, n = state.settings.inbound_number, last = state.calls.find(incoming);
  if (!f.dataset.dirty) for (const el of f.elements) if (el.name in state.settings) el.value = state.settings[el.name];
  $('#setup-plate').innerHTML = n ? plate(n, true) : '<p class="error">Add your incoming number below.</p>';
  $('#prompt-cars').textContent = state.cars.filter(c => c.active !== false).length;
  $('#inbound-state').textContent = last && /fail|error/i.test(last.call_status || '') ? `Not working: the last incoming call failed, ${when(last.at)}. Open it in Calls to see why.` : last ? `Working: the last incoming call arrived ${when(last.at)}.` : 'No incoming call has arrived yet. Ring the number once to test it.';
  const row = (t, v, bad) => `<div><dt>${t}</dt><dd class="${bad ? 'error' : ''}">${v}</dd></div>`;
  $('#server-info').innerHTML = row('MagickVoice key', s.apiKeyConfigured ? 'Set' : 'Missing', !s.apiKeyConfigured) + row('Webhook secret', s.webhookSecretConfigured ? 'Set' : 'Missing', !s.webhookSecretConfigured) + row('Data saved in', s.storage?.online ? (s.storage.ok ? 'Online database' : `Online database: not saving (${esc(s.storage.error)})`) : 'A file on the server', s.storage?.ok === false) + row('Webhook path', '<code>/webhooks/magickvoice</code>') + row('Signature header', `<code>${esc(s.signatureHeader)}</code>`) + row('Calling hours', s.allowAnyHour ? 'Any time (check is off)' : '9 AM to 9 PM, India time');
}
$('#settings-form').oninput = e => { e.currentTarget.dataset.dirty = '1'; };
$('#settings-form').onsubmit = async e => {
  e.preventDefault();
  try { await api('/api/settings', 'PUT', Object.fromEntries(new FormData(e.target))); delete e.target.dataset.dirty; toast('Settings saved'); await load(); } catch (x) { toast(x.message, 6000); }
};

// --- actions

async function copy(text, msg) { try { await navigator.clipboard.writeText(text); toast(msg); } catch { toast('The browser blocked copying. Click the page and try again.', 5000); } }
async function importCSV(input, path) {
  const file = input.files[0]; if (!file) return;
  try { const r = await api(path, 'POST', { csv: await file.text() }); toast(`${r.added} added, ${r.updated} updated${r.errors.length ? `. ${r.errors.length} problems, first: ${r.errors[0]}` : ''}`, 7000); await load(); } catch (x) { toast(x.message, 5000); }
  input.value = '';
}
$('#lead-import').onchange = e => importCSV(e.target, '/api/leads/import');
$('#restore').onchange = async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    let data; try { data = JSON.parse(await file.text()); } catch { throw new Error('That file is not valid JSON.'); }
    if (!confirm(`Replace everything in this CRM with ${file.name}? It has ${data?.leads?.length ?? 0} customers, ${data?.calls?.length ?? 0} calls and ${data?.cars?.length ?? 0} cars.`)) return;
    const r = await api('/api/restore', 'POST', data);
    delete $('#settings-form').dataset.dirty; ui.callId = null;
    toast(`Restored ${r.leads} customers, ${r.calls} calls and ${r.cars} cars`, 6000); await load();
  } catch (x) { toast(x.message, 6000); } finally { e.target.value = ''; }
};
$('#car-import').onchange = e => importCSV(e.target, '/api/cars/import');

async function wipe(question, path, done) { if (confirm(question)) { await api(path, 'POST'); toast(done); await load(); } }
async function pull(quiet) {
  ui.lastPull = Date.now();
  if (!quiet) $('#pull-out').textContent = 'Checking…';
  try { const r = await api('/api/calls/pull', 'POST'); if (!quiet || r.errors.length) $('#pull-out').textContent = r.errors[0] || `${r.inbound} incoming and ${r.outbound} outgoing updated`; } catch (x) { $('#pull-out').textContent = x.message; }
  await load();
}

const actions = {
  'open-call': openCall, 'open-lead': openLead, 'call-lead': callDialog, quote: quoteDialog, ingest: ingestDialog,
  'add-lead': () => leadForm(null), 'edit-lead': id => leadForm(leadOf(id)),
  close: (id, el) => el.closest('dialog').close(),
  back: () => $('.split').classList.remove('open'),
  'delete-lead': async id => { const l = leadOf(id); if (!confirm(`Delete ${l.name} (${l.phone})? This can't be undone.`)) return; await api(`/api/leads/${id}`, 'DELETE'); $('#drawer').close(); toast('Customer deleted'); await load(); },
  consent: async id => { if (!confirm(`Did ${leadOf(id).name} agree to be called by Yatrigo?`)) return; await api(`/api/leads/${id}`, 'PUT', { consent: true }); await load(); },
  campaign: () => { location.href = `/api/leads/campaign.csv${ui.selected.size ? `?ids=${encodeURIComponent([...ui.selected].join(','))}` : ''}`; },
  'clear-leads': async () => { await wipe(`Remove all ${state.leads.length} customers? This can't be undone.`, '/api/leads/clear', 'Customers removed'); ui.selected.clear(); },
  'clear-calls': () => wipe(`Clear all ${state.calls.length} calls? Earlier calls won't be fetched again.`, '/api/calls/clear', 'Call log cleared'),
  'clear-cars': () => wipe(`Remove all ${state.cars.length} cars? Export a CSV first if you want them back.`, '/api/cars/clear', 'Cars removed'),
  'reset-cars': () => wipe('Replace your cars with the 205-car demo fleet? Your own cars and prices will be lost.', '/api/cars/reset', 'Demo fleet loaded'),
  'copy-catalogue': async () => copy(await api('/api/catalogue.txt'), 'Catalogue copied'),
  'copy-prompt': async () => { const p = await api('/api/inbound-prompt'); await copy(p.prompt, `Inbound prompt copied (${p.rows} different cars)`); },
  pull: () => pull(false),
  sync: async id => { const r = await api('/api/calls/sync', 'POST', { call_id: id }); toast(`Call ${words(r.call_status || 'unknown').toLowerCase()}, summary ${r.analysis_status || 'pending'}`); await load(); },
  credits: async () => { const o = $('#credits-out'); o.textContent = 'Checking…'; try { o.innerHTML = `<code>${esc(JSON.stringify(await api('/api/magickvoice/credits')).slice(0, 300))}</code>`; } catch (x) { o.textContent = x.message; } },
};
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (el) { try { await actions[el.dataset.act](el.dataset.id, el); } catch (x) { toast(x.message, 5000); } return; }
  const dir = e.target.closest('[data-dir]');
  if (dir) { ui.dir = dir.dataset.dir; ui.callId = null; $$('[data-dir]').forEach(b => b.setAttribute('aria-pressed', String(b === dir))); renderCalls(); }
});
$('#drawer').onclick = e => { if (e.target === e.currentTarget) e.currentTarget.close(); };

function route() {
  const v = ['today', 'customers', 'calls', 'cars', 'setup'].find(x => `#${x}` === location.hash) || 'today';
  $$('.view').forEach(s => s.classList.toggle('on', s.id === `view-${v}`));
  $$('nav a').forEach(a => a.hash === `#${v}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  scrollTo(0, 0);
}
addEventListener('hashchange', route);

// Follow calls in progress every 4 seconds; look for new incoming calls every 30 while the page is visible.
let ticking = false;
async function tick() {
  if (ticking || document.hidden) return;
  ticking = true;
  try {
    const open = state.calls.filter(c => isLive(c) || isSummarising(c)).slice(0, 5);
    for (const c of open) await api('/api/calls/sync', 'POST', { call_id: c.external_id }).catch(() => {});
    if (state.server.apiKeyConfigured && Date.now() - ui.lastPull > 30e3) await pull(true); else await load();
  } catch { /* server restarting; try again next time */ } finally { ticking = false; }
}
route();
load().catch(e => toast(`Could not load data: ${e.message}`, 8000)).finally(() => { ui.lastPull = Date.now() - 25e3; setInterval(tick, 4000); });
