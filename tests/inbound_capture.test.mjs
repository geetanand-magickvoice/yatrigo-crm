import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCallPayload, tripDetails, parseTranscript } from '../lib/calls.mjs';
import { buildInboundPrompt } from '../scripts/build-inbound-prompt.mjs';

test('trip details accept both field naming styles and skip empty answers', () => {
  assert.deepEqual(tripDetails({ preferred_car: 'Ertiga', days: 2, pickup_location: 'not_provided' }), { trip_car: 'Ertiga', trip_duration: '2 days' });
  assert.deepEqual(tripDetails({ preferred_vehicle: 'Creta', pickup_datetime: 'Tomorrow', rental_duration: 'Not provided' }), { trip_car: 'Creta', trip_pickup: 'Tomorrow' });
});

test('inbound call record gives caller, transcript and follow-up flag', () => {
  const p = parseCallPayload({ call_id: 'x', direction: 'inbound', inbound_from: '9000000123', inbound_to: '918000000000',
    conversation_log: [{ role: 'assistant', content: '"Hello"' }, { role: 'user', content: 'SUV please' }, { role: 'tool', content: 'x' }],
    call_analysis: { custom: { customer_name: 'Asha', escalation_or_followup_required: true } } });
  assert.equal(p.phone, '+919000000123');
  assert.equal(p.customer_name, 'Asha');
  assert.equal(p.needs_followup, true);
  assert.deepEqual(p.transcript.map(t => [t.role, t.text]), [['agent', 'Hello'], ['customer', 'SUV please']]);
  assert.deepEqual(parseTranscript(undefined), []);
});

test('inbound prompt carries the given fleet, not the demo one', () => {
  const { prompt, rows } = buildInboundPrompt({ cars: [{ car_id: 'YTG-900', car_name: 'Test Car $& X', category: 'SUV', description: '7 seater', active: true }] });
  assert.equal(rows, 1);
  assert.ok(prompt.includes('YTG-900 | Test Car $& X | SUV'));
  assert.ok(!prompt.includes('YTG-001') && !prompt.includes('{{'));
});
