// Connections' sign-ins stay in the secret store (mcpauth.mjs): the store itself, then a Gmail-like server signed in to
// through the app library with gg's real client and a fake sign-in service on 127.0.0.1, with GG Coder's own sign-in
// file in place, which must come out untouched. No network beyond loopback, no browser, no real keys. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-mcpauth-test-'));
process.env.HOME = TMP; process.env.USERPROFILE = TMP; delete process.env.JARVIS_DATA_DIR;
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
const { createSignins, keepSignins, trialName } = await import('../mcpauth.mjs');
const { createMcp, createMcpTools } = await import('../mcp.mjs');
const { createConnectors, get } = await import('../connectors.mjs');
const { checkMcpCall, isYes } = await import('../safety.mjs');
const { DIR, flushWrites } = await import('../store.mjs');
const { startFakeMcp } = await import('./fakemcpserver.mjs');

// The macOS helper's rules: names of 40 characters at most, values trimmed and 4096 bytes at most.
const storeOf = (kept) => ({
  get: async (k) => kept.get(k) ?? null,
  set: async (k, v) => { assert.match(k, /^[a-z0-9-]{1,40}$/); assert.ok(Buffer.byteLength(v) <= 4096 && v === v.trim() && v, `fits: ${v.length}`); kept.set(k, v); },
  delete: async (k) => { kept.delete(k); },
});

// ---------- the store ----------
{
  const kept = new Map(), secrets = storeOf(kept), a = createSignins({ secrets });
  const long = { access_token: 'a'.repeat(6000), refresh_token: `r ${'é'.repeat(900)} `, id_token: 'who-they-are' };
  await a.patch('mail', { codeVerifier: 'v', state: 's' });
  assert.equal(kept.size, 0, 'a sign-in under way is only in memory');
  await a.patch('mail', { clientInformation: { client_id: 'id', client_secret: 'cs' }, tokens: long });
  assert.ok(kept.size > 1, 'a long one is kept in parts');
  assert.equal(a.signedIn('mail'), true);
  const b = createSignins({ secrets });
  assert.equal(b.signedIn('mail'), false, 'not known before it was read');
  const { id_token: _, ...tokens } = long;
  assert.deepEqual(await b.get('mail'), { clientInformation: { client_id: 'id', client_secret: 'cs' }, tokens }, 'back after a restart, without who they are');
  await b.patch('mail', { tokens: { access_token: 'short' } });
  assert.equal(kept.size, 1, 'the parts no longer needed are deleted');
  assert.equal((await createSignins({ secrets }).get('mail')).tokens.access_token, 'short');
  // Cut off halfway through saving: no sign-in, rather than a broken one.
  await b.patch('mail', { tokens: long });
  kept.delete([...kept.keys()].find((k) => k.endsWith('-1')));
  assert.deepEqual(await createSignins({ secrets }).get('mail'), {});
  await b.clear('mail');
  assert.equal(await b.hasTokens('mail'), false);
  assert.equal(kept.size, 0);
  // One being tried out is never saved.
  await b.patch(trialName('mail'), { tokens: { access_token: 't' } });
  assert.equal(kept.size, 0);
  assert.equal(await b.hasTokens(trialName('mail')), true);

  // A store that refuses: it still works until Jarvis quits, and the log says so without the token.
  const logged = [];
  const locked = createSignins({ secrets: { get: async () => { throw new Error('locked'); }, set: async () => { throw new Error('locked'); }, delete: async () => {} }, log: (k, d) => logged.push(JSON.stringify(d)) });
  await locked.patch('x', { tokens: { access_token: 'tok-secret' } });
  assert.equal(locked.signedIn('x'), true);
  assert.match(logged.join(), /lasts until Jarvis quits/);
  assert.ok(!logged.join().includes('tok-secret'));
  // gg changed its store: refuse, rather than let tokens go to its file.
  assert.throws(() => keepSignins(class { get() {} }, b), /can't keep sign-ins safely/);
  console.log('mcpauth store ok');
}

// ---------- #96: Gmail through the library, with gg's real client ----------
{
  const freePort = await new Promise((r) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
  const shared = path.join(TMP, '.gg', 'mcp-auth.json');
  fs.mkdirSync(path.dirname(shared), { recursive: true });
  const theirs = JSON.stringify({ version: 1, servers: { gmail: { tokens: { access_token: 'gg-coders-own', refresh_token: 'gg-refresh' } } } });
  fs.writeFileSync(shared, theirs);

  const signIn = { clientId: 'my-app.apps.googleusercontent.com', clientSecret: 'cs-very-secret', token: 'at-very-secret', refresh: 'rt-very-secret' };
  const origin = new URL(get('gmail').url).origin, real = globalThis.fetch;
  const server = await startFakeMcp({ origin, signIn });
  const sentAuth = [];
  globalThis.fetch = (u, init) => {
    const at = new URL(String(u?.url ?? u));
    if (at.origin !== origin) { assert.equal(at.hostname, '127.0.0.1', `no real network: ${at.origin}`); return real(u, init); }
    sentAuth.push(new Headers(init?.headers).get('authorization'));
    return real(new URL((at.pathname.startsWith('/mcp/') ? '/mcp' : at.pathname) + at.search, server.url), init);
  };

  const kept = new Map(), secrets = storeOf(kept), logged = [], log = (k, d) => logged.push(`${k} ${JSON.stringify(d)}`);
  const { MCPClientManager, McpOAuthStore } = await import('@kenkaiiii/ggcoder/mcp');
  // gg's client, answering on a free port instead of its fixed one (which a running Jarvis may be using).
  const loadManager = async (signins) => { keepSignins(McpOAuthStore, signins); const m = new MCPClientManager(), login = m.login.bind(m); m.login = (c, ...rest) => login({ ...c, oauth: { ...c.oauth, callbackPort: freePort } }, ...rest); return m; };
  const make = () => createMcp({ secrets, log, loadManager, paths: {} });
  // The "browser": they sign in, and it comes back with a code.
  const pages = [];
  let say = 'code=c1';
  const browser = (u) => { const at = new URL(u); pages.push(at); real(`${at.searchParams.get('redirect_uri')}?${say}&state=${at.searchParams.get('state')}`); };

  const mcp = make(), lib = createConnectors({ mcp, openUrl: browser, log });
  const r = await lib.connect('gmail', { clientId: signIn.clientId, clientSecret: signIn.clientSecret });
  assert.equal(r.entry.state, 'connected');
  assert.equal(pages.length, 1, 'the browser opened once');
  assert.equal(pages[0].searchParams.get('client_id'), signIn.clientId, 'as their own registered app');
  const T = Object.fromEntries(createMcpTools({ mcp, ask: async () => null, isYes, userName: 'Ken', checkCall: checkMcpCall }).map((t) => [t.name, t]));
  assert.match(JSON.stringify(await T.use_connection.execute({ server: 'gmail', tool: 'search_notes', args: '{"q":"x"}' })), /found/, 'and a call works, not only the list of tools');

  // Setting it up again keeps the working sign-in until the new one is done: not if they say no in the browser, or
  // paste another client's secret.
  const works = async () => { assert.equal(mcp.status()[0].state, 'connected'); assert.match(JSON.stringify(await (await mcp.tool('gmail', 'search_notes')).execute({ q: 'x' })), /found/); };
  let remembered = null;
  const again = createConnectors({ mcp, openUrl: browser, log, rememberClientId: (_p, id) => { remembered = id; } });
  say = 'error=access_denied';
  await assert.rejects(again.reconnect('gmail'), /didn't work: .*access_denied.*Your Gmail connection is unchanged/);
  await works();
  await assert.rejects(mcp.login('gmail', browser, { force: true }), /access_denied/);
  await works();
  say = 'code=c1';
  await assert.rejects(again.reconnect('gmail', { clientId: 'other-app', clientSecret: 'cs-of-another' }), /Your Gmail connection is unchanged/);
  await works();
  assert.equal(mcp.entry('gmail').oauth.clientId, signIn.clientId);
  assert.equal(remembered, null, "a client that didn't work isn't remembered for the other Google apps");
  signIn.token = 'at-very-secret-2'; // the old one is no longer accepted
  await again.reconnect('gmail');
  await works();

  // The token runs out while Google can't refresh it: Sign in goes on with the saved sign-in, without a page.
  const refused = async () => { await assert.rejects((await mcp.tool('gmail', 'search_notes')).execute({ q: 'x' }), /for want of a sign-in/); assert.equal(mcp.status()[0].state, 'needs-login'); };
  const n = pages.length;
  signIn.token = 'at-very-secret-3'; signIn.down = true;
  await refused();
  signIn.down = false;
  await mcp.login('gmail', browser);
  assert.equal(pages.length, n, 'no page: the saved sign-in still works');
  await works();
  // Refused again right after such a Sign in: the next one is a fresh one.
  signIn.token = 'at-very-secret-4'; signIn.down = true;
  await refused(); signIn.down = false; await mcp.login('gmail', browser);
  assert.equal(pages.length, n);
  signIn.token = 'at-very-secret-5'; signIn.down = true;
  await refused(); signIn.down = false; await mcp.login('gmail', browser);
  assert.equal(pages.length, n + 1, 'a page this time');
  await works();
  // Taken back for good: a fresh sign-in straight away.
  signIn.token = 'at-very-secret-6'; signIn.revoked = true;
  await refused(); await mcp.login('gmail', browser);
  assert.equal(pages.length, n + 2);
  await works();

  // After a restart it's still signed in.
  await flushWrites();
  const next = make();
  await next.ready();
  assert.equal(next.status()[0].state, 'connected');
  assert.match(JSON.stringify(await (await next.tool('gmail', 'search_notes')).execute({ q: 'x' })), /found/);

  // GG Coder's sign-in of the same name was never used, changed or, on removal, deleted.
  assert.ok(!sentAuth.some((a) => a?.includes('gg-coders-own')));
  await next.remove('gmail');
  assert.equal(fs.readFileSync(shared, 'utf8'), theirs);
  assert.ok(![...kept.values()].some((v) => Buffer.from(v.split('.').pop(), 'base64').toString().includes('very-secret')), 'what Jarvis kept for it is gone');

  // None of it is in any file, the log or what the panel gets.
  await flushWrites();
  const files = fs.readdirSync(TMP, { recursive: true }).map((f) => path.join(TMP, f)).filter((f) => fs.statSync(f).isFile());
  assert.ok(files.some((f) => f.startsWith(DIR)), 'the data folder was looked at');
  for (const f of files) assert.ok(!fs.readFileSync(f, 'utf8').includes('very-secret'), `not in ${f}`);
  assert.ok(!logged.join('\n').includes('very-secret') && !JSON.stringify(lib.status()).includes('very-secret'));
  await mcp.dispose(); await next.dispose(); await server.close();
  globalThis.fetch = real;
  console.log('mcpauth sign-in ok');
}
process.exit(0);
