import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRemoteStore } from '../lib/store.mjs';

test('online store saves, reloads, skips marker-only changes and retries failures', async () => {
  const data = new Map(); let sets = 0, fail = false;
  const srv = createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    const [cmd, k, v] = JSON.parse(b);
    if (fail || req.headers.authorization !== 'Bearer t') { res.writeHead(500); return res.end('{"error":"down"}'); }
    if (cmd === 'SET') { data.set(k, v); sets++; }
    res.end(JSON.stringify({ result: cmd === 'GET' ? data.get(k) ?? null : 'OK' }));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const open = token => createRemoteStore({ url: `http://127.0.0.1:${srv.address().port}`, token, retryMs: 20 });
  try {
    await assert.rejects(open('wrong').load(), /down/);
    const s = open('t');
    assert.equal(await s.load(), null);
    s.save({ leads: [1], meta: { inbound_pulled_until: 'a' } }); s.save({ leads: [1, 2], meta: {} }); await s.flush();
    assert.equal(sets, 1);
    s.save({ leads: [1, 2], meta: { inbound_pulled_until: 'b' } }); await s.flush();
    assert.equal(sets, 1);
    fail = true; s.save({ leads: [3] }); await s.flush();
    assert.equal(s.status.ok, false);
    fail = false; await new Promise(r => setTimeout(r, 120));
    assert.equal(s.status.ok, true);
    assert.deepEqual((await open('t').load()).leads, [3]);
  } finally { srv.closeAllConnections(); srv.close(); }
});
