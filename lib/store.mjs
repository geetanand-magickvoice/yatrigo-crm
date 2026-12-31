// Keeps the CRM's data in an online Redis database (Upstash REST API), for hosts whose disk is wiped on restart.
export function createRemoteStore({ url, token, key = 'yatrigo-crm', delayMs = 1500, metaEveryMs = 10 * 60e3, retryMs = 10e3 }) {
  const status = { ok: true, error: '', savedAt: null };
  let pending = null, timer = null, running = null, lastContent = '', lastPushAt = 0;

  async function command(args) {
    const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args), signal: AbortSignal.timeout(20000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error(data.error || `HTTP ${res.status}`);
    return data.result;
  }
  // The pull marker in `meta` moves every few seconds; it alone is not worth sending the whole database.
  const contentOf = db => JSON.stringify({ ...db, meta: { calls_cleared_at: db.meta?.calls_cleared_at } });

  function schedule(ms) { timer ??= setTimeout(() => { timer = null; flush(); }, ms); }

  /** Send the newest data now. Never throws: a failure is kept in `status` and retried. */
  async function flush() {
    if (running) await running;
    if (pending === null) return;
    clearTimeout(timer); timer = null;
    const { text, content } = pending; pending = null;
    running = command(['SET', key, text]).then(() => {
      lastContent = content; lastPushAt = Date.now();
      Object.assign(status, { ok: true, error: '', savedAt: new Date().toISOString() });
    }, e => {
      pending ??= { text, content };
      Object.assign(status, { ok: false, error: e.message });
      console.error('[storage] save failed, will retry:', e.message);
      schedule(retryMs);
    }).finally(() => { running = null; });
    await running;
  }

  return {
    status, flush,
    /** The saved database, or null if nothing has been saved yet. Throws if it can't be read. */
    async load() {
      const text = await command(['GET', key]);
      if (text === null || text === undefined) return null;
      const db = JSON.parse(text);
      lastContent = contentOf(db); lastPushAt = Date.now();
      return db;
    },
    save(db) {
      const content = contentOf(db);
      if (content === lastContent && pending === null && Date.now() - lastPushAt < metaEveryMs) return;
      pending = { text: JSON.stringify(db), content };
      schedule(delayMs);
    },
    keepCopy: db => command(['SET', `${key}:before-restore`, JSON.stringify(db)]),
  };
}
