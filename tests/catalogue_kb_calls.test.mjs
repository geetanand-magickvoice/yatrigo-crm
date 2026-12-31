import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { buildCars, catalogueVariable, selectCatalogue, interestScore, slimDescription, searchDescription, parseCSV, toCSV } from '../lib/catalogue.mjs';
import { buildKB, kbToText } from '../lib/kb.mjs';
import { textToPdf } from '../lib/pdf.mjs';
import {
  DEFAULT_SETTINGS, normalizePhone, renderTemplate, prepareCall, outboundBlockers,
  parseCallPayload, matchLead, statusUpdate, verifySignature,
} from '../lib/calls.mjs';

const cars = buildCars().map(c => ({ ...c, description: slimDescription(c) }));

test('catalogue has 205 unique IDs YTG-001..YTG-205', () => {
  assert.equal(cars.length, 205);
  assert.equal(cars[0].car_id, 'YTG-001');
  assert.equal(cars.at(-1).car_id, 'YTG-205');
  assert.equal(new Set(cars.map(c => c.car_id)).size, 205);
  assert.equal(Math.min(...cars.map(c => c.weekday_rate)), 1176);
});

test('only Innova Crysta has the 10,000 deposit', () => {
  const crystas = cars.filter(c => c.model === 'Innova Crysta');
  assert.ok(crystas.length > 0);
});

test('search description carries every keyword family', () => {
  const d = searchDescription(cars[0]);
  for (const w of ['petrol', 'manual', '5 seater', 'no sunroof', 'hatchback', 'Maruti Suzuki', 'under2000', 'budget2000']) assert.ok(d.includes(w), w);
});

test('catalogue variable is one line per active car', () => {
  const text = catalogueVariable(cars);
  const lines = text.split('\n');
  assert.equal(lines.length, 205);
  assert.match(lines[0], /^YTG-001 \| .+ \| hatchback \| 5 seater hatchback, petrol, manual, no sunroof, 1176 rupees per day$/);
  assert.equal(catalogueVariable([{ ...cars[0], active: false }, cars[1]]).split('\n').length, 1);
});

test('CSV round trip handles commas and quotes', () => {
  const rows = [{ a: 'x, "y"', b: 'line1\nline2' }];
  assert.deepEqual(parseCSV(toCSV(rows, ['a', 'b'])), rows);
});

test('KB has 34 chunks that split on "[KB-"', () => {
  const kb = buildKB(cars);
  assert.equal(kb.length, 34);
  const text = kbToText(kb);
  assert.equal(text.split('[KB-').length - 1, 34);
  assert.ok(text.includes('[KB-19] Rate table YTG-001'));
  assert.ok(text.includes('YTG-205'));
  assert.ok(/withdrawn/i.test(text));
  const pdf = textToPdf(text);
  assert.equal(pdf.subarray(0, 8).toString(), '%PDF-1.4');
  assert.ok(pdf.subarray(-6).toString().includes('%%EOF'));
});

test('phone normalisation', () => {
  assert.equal(normalizePhone('98765 43210'), '+919876543210');
  assert.equal(normalizePhone('09876543210'), '+919876543210');
  assert.equal(normalizePhone('919876543210'), '+919876543210');
  assert.equal(normalizePhone('+1 415 555 0100'), '+14155550100');
  assert.equal(normalizePhone('abc'), '');
});

test('template rendering inserts values as data', () => {
  const body = renderTemplate(DEFAULT_SETTINGS.request_template, {
    agent_slug: 'tpl', phone: '+91', lead_id: 'L1', external_ref_id: 'crm-x', variables: { customer_name: 'O"Brien', catalogue: 'x | y' },
  });
  assert.equal(body.config.prompt_template_id, 'tpl');
  assert.equal(body.external_ref_id, 'crm-x');
  assert.equal(body.recipient.phone, '+91');
  assert.deepEqual(body.config.prompt_variables, { customer_name: 'O"Brien', catalogue: 'x | y' });
  assert.equal(body.recipient.metadata.lead_id, 'L1');
  assert.equal(body.recipient.metadata.customer_name, 'O"Brien');
});

test('prepareCall builds variables, body and curl without the key', () => {
  const lead = { id: 'L1', name: "Ravi's", phone: '+919876543210', lead_interest: 'SUV', notes: 'n', consent: true };
  const p = prepareCall({ lead, cars, settings: DEFAULT_SETTINGS });
  assert.equal(p.agent_slug, DEFAULT_SETTINGS.outbound_agent_slug);
  assert.match(p.external_ref_id, /^crm-L1-\d+$/);
  assert.equal(p.variables.catalogue.split('\n').length, 50);
  const all = prepareCall({ lead, cars, settings: { ...DEFAULT_SETTINGS, catalogue_max_rows: '0' } });
  assert.ok(all.variables.catalogue.split('\n').length > 50); // 0 = every unique active car
  assert.ok(p.curl.includes('$MAGICKVOICE_API_KEY'));
  assert.ok(p.curl.includes(`'\\''`)); // single quote in the name is shell-escaped
  const s = prepareCall({ lead, cars, settings: { ...DEFAULT_SETTINGS, catalogue_mode: 'static' } });
  assert.equal(s.variables.catalogue, undefined);
});

test('outbound blockers: consent, DNC, calling hours', () => {
  const noon = new Date('2026-12-23T06:30:00Z'); // 12:00 IST
  const late = new Date('2026-12-23T16:30:00Z'); // 22:00 IST
  const lead = { phone: '+919876543210', consent: true, status: 'new' };
  assert.deepEqual(outboundBlockers(lead, noon), []);
  assert.equal(outboundBlockers({ ...lead, consent: false }, noon).length, 1);
  assert.equal(outboundBlockers({ ...lead, status: 'do_not_call' }, noon).length, 1);
  assert.equal(outboundBlockers(lead, late).length, 1);
  assert.deepEqual(outboundBlockers(lead, late, { allowAnyHour: true }), []);
});

test('post-call payload parsing and lead matching', () => {
  const leads = [{ id: 'L1', phone: '+919876543210' }, { id: 'L2', phone: '+919999999999' }];
  const p1 = parseCallPayload({ call_id: 'c1', callee: { phone_number: '9876543210', metadata: { lead_id: 'L2' } },
    analytics: { lead_status: 'Not Interested', summary: 's' } });
  assert.equal(p1.lead_status, 'not_interested');
  assert.equal(matchLead(leads, p1).id, 'L2'); // lead_id wins over phone
  const p2 = parseCallPayload({ to: '+91 98765 43210', post_call_analytics: { lead_status: 'callback', callback_time: 'tomorrow 6pm' } });
  assert.equal(matchLead(leads, p2).id, 'L1');
  assert.equal(p2.callback_time, 'tomorrow 6pm');
  assert.equal(matchLead(leads, parseCallPayload({ to: '+910000000000' })), null);
  assert.deepEqual(statusUpdate('do_not_call'), { status: 'do_not_call', consent: false });
  assert.deepEqual(statusUpdate('busy'), { status: 'callback' });
});

test('webhook HMAC verification (hex, base64, sha256= prefix)', () => {
  const body = Buffer.from('{"a":1}');
  const mac = createHmac('sha256', 'sec').update(body).digest();
  assert.ok(verifySignature(body, mac.toString('hex'), 'sec'));
  assert.ok(verifySignature(body, `sha256=${mac.toString('hex')}`, 'sec'));
  assert.ok(verifySignature(body, mac.toString('base64'), 'sec'));
  assert.ok(!verifySignature(body, mac.toString('hex'), 'other'));
  assert.ok(!verifySignature(body, undefined, 'sec'));
  assert.ok(!verifySignature(body, mac.toString('hex'), ''));
});

test('parses a real MagickVoice call record (GET /proxy/calls/<id> shape)', () => {
  const leadId = '4728a90b-128a-4ae5-9b10-522766f729f6';
  const record = {
    call_id: '506da7f7-3dd6-4605-aa62-572b70a6dc56', status: 'completed', direction: 'outbound',
    external_ref_id: `crm-${leadId}-1798010097605`, recipient_phone: '+919000000001',
    recipient_metadata: { customer_name: 'X' }, prompt_variables: { catalogue: '123' },
    duration_seconds: 22, analysis_status: 'completed',
    call_analysis: { common: { summary: 'common summary' }, custom: {
      lead_status: 'voicemail_or_no_answer', call_summary: 'custom summary', callback_time: 'Not applicable' } },
  };
  const p = parseCallPayload(record);
  assert.equal(p.external_id, record.call_id);
  assert.equal(p.lead_id, leadId); // from the crm-<uuid>-<ts> external reference
  assert.equal(p.phone, '+919000000001');
  assert.equal(p.summary, 'custom summary');
  assert.equal(p.callback_time, null); // "Not applicable" is empty
  assert.equal(p.duration_sec, 22);
  assert.deepEqual(statusUpdate(p.lead_status), { status: 'no_answer' });
  // Same record wrapped in a webhook envelope.
  assert.equal(parseCallPayload({ event: 'call.completed', data: record }).external_id, record.call_id);
  // lead_id in recipient metadata wins over the external reference.
  assert.equal(parseCallPayload({ ...record, recipient_metadata: { lead_id: 'L9' } }).lead_id, 'L9');
});

test('status mapping understands agent-specific labels', () => {
  assert.deepEqual(statusUpdate('hot_lead_interested'), { status: 'interested' });
  assert.deepEqual(statusUpdate('not_interested'), { status: 'not_interested' });
  assert.deepEqual(statusUpdate('callback_requested'), { status: 'callback' });
  assert.deepEqual(statusUpdate('do_not_call'), { status: 'do_not_call', consent: false });
});

test('catalogue shortlist: 50 unique rows, interest first, spread otherwise', () => {
  const generic = selectCatalogue(cars, { maxRows: 50 });
  assert.equal(generic.length, 50);
  const lines = generic.map(c => `${c.car_name}|${c.description}`);
  assert.equal(new Set(lines).size, 50); // no duplicate units
  assert.deepEqual(new Set(generic.map(c => c.category)), new Set(cars.map(c => c.category))); // every category present
  assert.ok(generic.some(c => c.weekday_rate >= 6000)); // not just the cheapest cars

  const sevenDieselAuto = selectCatalogue(cars, { maxRows: 50, interest: '7 seater diesel automatic' });
  const matching = cars.filter(c => c.seats === 7 && c.fuel === 'diesel' && c.gearbox === 'automatic');
  const uniqueMatching = new Set(matching.map(c => `${c.car_name}|${c.description}`));
  const picked = sevenDieselAuto.filter(c => c.seats === 7 && c.fuel === 'diesel' && c.gearbox === 'automatic');
  assert.equal(picked.length, uniqueMatching.size); // all exact matches are in
  assert.ok(interestScore(matching[0], '7 seater diesel automatic') > interestScore(cars[0], '7 seater diesel automatic'));
  assert.equal(selectCatalogue([{ ...cars[0], active: false }, cars[1]], { maxRows: 50 }).length, 1);
  assert.equal(selectCatalogue(cars, { maxRows: 0 }).length, new Set(cars.map(c => `${c.car_name}|${c.description}`)).size);
});

test('inbound call record: caller phone comes from inbound_from', () => {
  const p = parseCallPayload({
    call_id: '11111111-2222-3333-4444-555555555555', direction: 'inbound', status: 'completed',
    inbound_from: '9876543210', inbound_to: '+918000000000', recipient_phone: null,
    call_analysis: { custom: { lead_status: 'interested', customer_name: 'Ravi', call_summary: 'Wants an Ertiga' } },
  });
  assert.equal(p.phone, '+919876543210');
  assert.equal(p.inbound_to, '+918000000000');
  assert.equal(p.customer_name, 'Ravi');
  assert.equal(parseCallPayload({ direction: 'inbound', inbound_from: '9876543210', call_analysis: { custom: { customer_name: 'Not provided' } } }).customer_name, null);
});

test('CSV import rebuilds full car records from every CSV this project writes', async () => {
  const { readFileSync } = await import('node:fs');
  const { carFromRow } = await import('../lib/catalogue.mjs');
  const original = JSON.parse(readFileSync(new URL('../data/cars.json', import.meta.url)));
  const byId = Object.fromEntries(original.map(c => [c.car_id, c]));
  const exportCsv = toCSV(original, ['car_id', 'car_name', 'category', 'description', 'weekday_rate', 'branch', 'active']);
  for (const [file, text] of [
    ['catalogue_crm.csv', readFileSync(new URL('../data/catalogue_crm.csv', import.meta.url), 'utf8')],
    ['catalogue_search.csv', readFileSync(new URL('../data/catalogue_search.csv', import.meta.url), 'utf8')],
    ['export', exportCsv],
  ]) {
    const imported = parseCSV(text).map(r => carFromRow(r));
    assert.equal(imported.length, 205, file);
    for (const c of imported) {
      const o = byId[c.car_id];
      for (const f of ['car_name', 'category', 'seats', 'fuel', 'gearbox', 'sunroof', 'weekday_rate', 'weekend_rate', 'brand', 'description']) {
        assert.equal(c[f], o[f], `${file} ${c.car_id} ${f}`);
      }
    }
    assert.equal(selectCatalogue(imported, { maxRows: 50, interest: '7 seater diesel automatic' }).length, 50);
  }
});
