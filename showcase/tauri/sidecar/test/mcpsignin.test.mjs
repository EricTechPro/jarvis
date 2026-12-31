// Sign in never hangs (mcpsignin.mjs), with gg's real client against a fake server: a sign-in that was taken back opens
// the browser, the callback port is free again however it ends, and a good saved sign-in is never lost. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-signin-test-'));
process.env.HOME = TMP; process.env.USERPROFILE = TMP; delete process.env.JARVIS_DATA_DIR;
fs.mkdirSync(path.join(TMP, '.gg'));
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
const { startFakeMcp } = await import('./fakemcpserver.mjs');
const { createMcp } = await import('../mcp.mjs');
const { createSignins } = await import('../mcpauth.mjs');

const port = await new Promise((r) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const free = () => new Promise((r) => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(port, '127.0.0.1', () => s.close(() => r(true))); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kv = new Map(), secrets = { get: async (k) => kv.get(k) ?? null, set: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); } };
const store = createSignins({ secrets });
// GG Coder's own sign-ins, with the same names: never read, changed or deleted.
const theirs = JSON.stringify({ version: 1, servers: { one: { tokens: { access_token: 'gg-own', refresh_token: 'gg-r' } }, x: { tokens: { access_token: 'gg-own' } } } }), ggFile = path.join(TMP, '.gg', 'mcp-auth.json');
fs.writeFileSync(ggFile, theirs);
const m = createMcp({ secrets, signins: store, paths: {}, callbackPort: port, noPageMs: 1500 });
const state = (n) => m.status().find((s) => s.name === n)?.state;

const real = globalThis.fetch, hosts = {};
globalThis.fetch = (u, init) => { const at = new URL(String(u?.url ?? u)); return real(hosts[at.origin] ? new URL(at.pathname + at.search, hosts[at.origin]) : u, init); };
// A server that needs a sign-in just to connect. Its answers: ok (which tokens it takes), refresh (what a refresh gets).
const servers = [];
async function server(name, o, more = {}) {
  const origin = `https://${name}.example.com`;
  const s = await startFakeMcp({ origin, lazyAuth: 'register', all: true, ...more, guard: (_, t) => o.ok.has(t), oauth: (f) => (f.get('grant_type') === 'refresh_token' ? o.refresh() : (o.ok.add('new'), [200, { access_token: 'new', token_type: 'Bearer', refresh_token: 'r2' }])) });
  hosts[origin] = s.url; servers.push(s);
  await store.patch(name, { clientInformation: { client_id: 'c', redirect_uris: [] }, tokens: { access_token: 'old', token_type: 'Bearer', refresh_token: 'r1' } });
  await m.add({ name, url: `${origin}/mcp` });
}
const REVOKED = () => [400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }];
const saved = async (n) => (await store.get(n)).tokens?.refresh_token;
// The browser: opens the page, and signs in there or not.
let pages = [];
const browser = (then = 'code=k') => (u) => { const at = new URL(u); pages.push(at); if (then) real(`${at.searchParams.get('redirect_uri')}?${then}&state=${at.searchParams.get('state')}`).catch(() => {}); };
const within = (p, ms = 8000) => Promise.race([p, sleep(ms).then(() => { throw new Error(`still waiting after ${ms} ms`); })]);
const opened = async (n = 1) => { for (let i = 0; i < 100 && pages.length < n; i++) await sleep(20); assert.equal(pages.length, n, 'the page opened'); };

{ // Taken back: the browser opens, and what comes back from it works.
  await server('revoked', { ok: new Set(), refresh: REVOKED });
  assert.equal(state('revoked'), 'needs-login');
  await within(m.login('revoked', browser()));
  assert.equal(pages.length, 1); assert.equal(state('revoked'), 'connected'); assert.equal(await saved('revoked'), 'r2');
  assert.ok(await free(), 'the port is free after a sign-in that worked');
}
{ // Refused in the browser, then left there: the port is free, and the saved sign-in is as it was.
  pages = [];
  await server('no', { ok: new Set(), refresh: REVOKED });
  await assert.rejects(within(m.login('no', browser('error=access_denied'))), /access_denied/);
  assert.ok(await free(), 'free after a no'); assert.equal(await saved('no'), 'r1');
}
{ // The sign-in service is down for a moment: nothing is thrown away, and once it's back no page is needed.
  pages = [];
  const o = { ok: new Set(), refresh: () => [503, {}] };
  await server('blip', o);
  const p = m.login('blip', browser(null)); p.catch(() => {});
  await opened(); await m.setEnabled('blip', false);
  await assert.rejects(within(p), /switched off/);
  assert.ok(await free(), 'free after it was switched off'); assert.equal(await saved('blip'), 'r1', 'the good sign-in is kept');
  o.refresh = () => (o.ok.add('again'), [200, { access_token: 'again', token_type: 'Bearer', refresh_token: 'r1' }]);
  await m.setEnabled('blip', true);
  assert.equal(state('blip'), 'connected'); assert.equal(pages.length, 1, 'no second page');
}
{ // Refreshed, but still not let in: nothing would ever open the page, so it starts again without the saved sign-in.
  pages = [];
  await server('stale', { ok: new Set(), refresh: () => [200, { access_token: 'useless', token_type: 'Bearer', refresh_token: 'r1' }] });
  await within(m.login('stale', browser()));
  assert.equal(pages.length, 1); assert.equal(state('stale'), 'connected'); assert.ok(await free());
}
{ // Asked again while it waits: the same page once more. Another one's Sign in ends it. Stopped from the chat: ended too.
  pages = [];
  await server('one', { ok: new Set(), refresh: REVOKED }); await server('two', { ok: new Set(), refresh: REVOKED });
  const p = m.login('one', browser(null)); p.catch(() => {}); await opened();
  assert.equal(m.login('one', browser(null)), p); await opened(2); assert.equal(pages[1].href, pages[0].href);
  await within(m.login('two', browser()));
  assert.equal(state('two'), 'connected'); await assert.rejects(within(p), /another sign-in/i);
  const stop = new AbortController(), q = m.login('one', browser(null), { signal: stop.signal }); q.catch(() => {}); await opened(4); stop.abort();
  await assert.rejects(within(q), /stopped/); assert.ok(await free());
  assert.equal(await saved('one'), 'r1');
}
{ // Removed while it waits: over, and its sign-in goes from Jarvis' own store. Another's stays.
  pages = [];
  const p = m.login('one', browser(null)); p.catch(() => {}); await opened();
  await m.remove('one'); await assert.rejects(within(p), /removed/); assert.ok(await free());
  assert.deepEqual(await store.get('one'), {}); assert.equal(await saved('two'), 'r2');
}
{ // Two started together: the later one goes on, and the first says why it didn't.
  pages = [];
  for (const n of ['x', 'y']) await server(n, { ok: new Set(), refresh: REVOKED });
  const p = m.login('x', browser()); p.catch(() => {});
  await within(m.login('y', browser())); await assert.rejects(within(p), /another sign-in/i);
  assert.equal(state('y'), 'connected'); assert.equal(state('x'), 'needs-login');
}
{ // Stopped, switched off or removed before it really began: no page, and nothing left waiting.
  pages = [];
  const over = AbortSignal.abort(), now = new AbortController();
  await assert.rejects(within(m.login('x', browser(null), { signal: over })), /stopped/, 'stopped before it was asked for');
  const p = m.login('x', browser(null), { signal: now.signal }); p.catch(() => {}); now.abort();
  await assert.rejects(within(p), /stopped/, 'in the same moment');
  const q = m.login('x', browser(null)); q.catch(() => {}); await m.setEnabled('x', false);
  await assert.rejects(within(q), /switched off/);
  await m.setEnabled('x', true);
  const r = m.login('x', browser(null)); r.catch(() => {}); await m.remove('x');
  await assert.rejects(within(r), /removed/);
  assert.equal(pages.length, 0); assert.ok(await free());
}
{ // A good sign-in on a slow server: it's let finish, with no page, even when one answer takes longer than the wait for one.
  pages = [];
  const lost = [], hear = (e) => lost.push(e), delay = { ms: 0 };
  process.on('unhandledRejection', hear);
  await server('slow', { ok: new Set(['old']), refresh: REVOKED }, { delay });
  delay.ms = 900; // three answers: longer than noPageMs in all
  await within(m.login('slow', browser())); assert.equal(pages.length, 0); assert.equal(state('slow'), 'connected');
  // Switched off while it connects: that's what it says, not that it worked.
  const p = m.login('slow', browser()); p.catch(() => {}); await sleep(400); await m.setEnabled('slow', false);
  await assert.rejects(within(p), /switched off/); assert.equal(state('slow'), 'off'); assert.ok(await free());
  assert.deepEqual(lost, [], 'no failure left unhandled');
  delay.ms = 0; await m.setEnabled('slow', true); delay.ms = 1800;
  await within(m.login('slow', browser()), 15_000); assert.equal(pages.length, 0, 'it worked, so no second try'); assert.equal(state('slow'), 'connected');
  process.off('unhandledRejection', hear);
}
assert.equal(fs.readFileSync(ggFile, 'utf8'), theirs, "GG Coder's file is as it was");
await m.dispose(); for (const s of servers) await s.close();
console.log('mcp sign-in tests: passed');
process.exit(0);
