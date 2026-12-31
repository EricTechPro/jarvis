// MCP connections with a fake client: the saved list, secrets kept out of the file, connecting, sign-in, tools,
// switching off, removing, and importing from GG Coder or Claude Desktop. Runs against a throwaway HOME. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-mcp-test-'));
process.env.HOME = TMP; process.env.USERPROFILE = TMP; delete process.env.JARVIS_DATA_DIR;
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
const { SECRET_MARK, isSecretMark, createMcp, importPaths, toConfig, whereOf } = await import('../mcp.mjs');
// A key saved before the rename is marked '@roamies-secret': still a kept secret.
assert.ok(isSecretMark(SECRET_MARK) && isSecretMark('@roamies-secret') && !isSecretMark('tok-123456'));
const { DIR, flushWrites } = await import('../store.mjs');
const { createSignins } = await import('../mcpauth.mjs');

// A fake gg client: "notes" has two tools, "linear" needs sign-in until login, "broken" never connects.
const calls = [];
let signedIn = false, loginConfig = null;
const tool = (server, name, annotations) => ({ name: `mcp__${server}__${name}`, description: `${name} things`, rawInputSchema: { type: 'object' }, annotations, execute: async (args) => `ran ${name} ${JSON.stringify(args)}` });
const fake = {
  async connectAllDetailed(cfgs) {
    return cfgs.map((c) => {
      calls.push(['connect', c.name, c.env ?? null, c.headers ?? null]);
      if (c.name.startsWith('linear') && !signedIn) return { name: c.name, ok: false, toolCount: 0, tools: [], error: 'Requires login.', requiresAuth: true };
      if (c.name === 'broken') return { name: c.name, ok: false, toolCount: 0, tools: [], error: 'spawn ENOENT' };
      const tools = c.name === 'notes' ? [tool('notes', 'search_notes', { readOnlyHint: true }), tool('notes', 'delete_note', { destructiveHint: true })] : [tool(c.name, 'ping')];
      return { name: c.name, ok: true, toolCount: tools.length, tools };
    });
  },
  async probe(c) { calls.push(['probe', c.name]); return c.name.startsWith('broken') ? { ok: false, toolCount: 0, error: 'spawn ENOENT' } : { ok: true, toolCount: 2 }; },
  async login(c, onUrl) { loginConfig = c; onUrl('https://linear.app/oauth?x=1'); signedIn = true; return { ok: true, toolCount: 1 }; },
  async disconnect(name) { calls.push(['disconnect', name]); },
};
const kept = new Map();
const secrets = { get: async (k) => kept.get(k) ?? null, set: async (k, v) => { kept.set(k, v); }, delete: async (k) => { kept.delete(k); } };
const ggFile = path.join(TMP, '.gg', 'mcp.json'), claudeFile = path.join(TMP, 'claude.json');
const signins = createSignins({ secrets });
const mcp = createMcp({ secrets, signins, manager: fake, paths: { gg: ggFile, 'claude-desktop': claudeFile } });

assert.deepEqual(mcp.status(), [], 'nothing saved yet');
assert.equal(mcp.liveText(), '');

// Adding: the key goes to the secret store, the file only says where it is.
await mcp.add({ name: 'notes', command: 'npx', args: ['-y', '@acme/notes-mcp'], secretEnv: { NOTES_TOKEN: 'tok-123456' } });
await flushWrites();
const saved = JSON.parse(fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8'));
assert.deepEqual(saved.mcpServers.notes, { command: 'npx', args: ['-y', '@acme/notes-mcp'], enabled: true, env: { NOTES_TOKEN: SECRET_MARK } });
assert.ok(!fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8').includes('tok-123456'), 'no secret in the file');
assert.deepEqual(calls.find((c) => c[0] === 'connect' && c[1] === 'notes')[2], { NOTES_TOKEN: 'tok-123456' }, 'the client gets the real key');
assert.deepEqual(mcp.status()[0], { name: 'notes', remote: false, where: 'npx -y @acme/notes-mcp', enabled: true, alwaysAllow: false, state: 'connected', toolCount: 2, error: null });
assert.match(mcp.liveText(), /^- notes: connected, 2 tools ready as mcp_notes_search_notes, mcp_notes_delete_note\./, 'the live state names the tools the model can call');

// Tools: names without the mcp__server__ prefix, with schema and hints; a query narrows them; calls reach the server.
const list = await mcp.tools('notes');
assert.deepEqual(list.map((t) => t.name), ['search_notes', 'delete_note']);
assert.deepEqual(list[0].annotations, { readOnlyHint: true });
assert.deepEqual((await mcp.tools('notes', 'search')).map((t) => t.name), ['search_notes']);
assert.equal(await (await mcp.tool('notes', 'search_notes')).execute({ q: 'x' }), 'ran search_notes {"q":"x"}');
await assert.rejects(mcp.tool('notes', 'nope'), /no tool called nope[^]*connection_tools/);
await assert.rejects(mcp.tools('ghost'), /No connection called ghost/);

// A remote one that needs sign-in: shown as such until login, which opens the browser and connects it.
await mcp.add({ name: 'linear', url: 'https://mcp.linear.app/mcp' });
assert.equal(mcp.status().find((s) => s.name === 'linear').state, 'needs-login');
assert.match(mcp.liveText(), /linear: needs sign-in/);
let opened = '';
await mcp.login('linear', (u) => { opened = u; });
assert.equal(opened, 'https://linear.app/oauth?x=1');
assert.equal(mcp.status().find((s) => s.name === 'linear').state, 'connected');
// A forced login challenges the server with an intentionally invalid bearer, so servers that list tools
// anonymously (Google) still get a 401 and actually open the browser.
await mcp.login('linear', (u) => { opened = u; }, { force: true });
assert.equal(loginConfig.headers.Authorization, 'Bearer jarvis-force-auth', 'forced login forces an auth challenge');
await assert.rejects(mcp.login('notes', () => {}), /runs on this computer/);

// A confidential (Web application) OAuth client keeps its secret in the key store only.
await mcp.add({ name: 'gdocs', url: 'https://docsmcp.googleapis.com/mcp/v1self', auth: 'oauth', oauth: { clientId: 'web-id' }, oauthSecret: 'web-secret' });
await mcp.login('gdocs', () => {}, { force: true });
const seeded = (await signins.get('gdocs')).clientInformation;
assert.equal(seeded.client_secret, 'web-secret', 'the token exchange can use the secret');
assert.equal(seeded.token_endpoint_auth_method, 'client_secret_post', 'client id and secret go in the token request body');
assert.ok(!fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8').includes('web-secret'), 'the secret never reaches mcp.json');

// One Google client secret serves every Workspace connection; a second click reuses the in-flight login.
await mcp.setProviderSecret('google', 'provider-secret');
for (const k of kept.keys()) assert.match(k, /^[a-z0-9-]{1,40}$/, `valid key-store name: ${k}`);
await mcp.add({ name: 'googledrive', url: 'https://drivemcp.googleapis.com/mcp/v1self', auth: 'oauth', oauth: { clientId: 'web-id' } });
await mcp.login('googledrive', () => {}, { force: true });
assert.equal((await signins.get('googledrive')).clientInformation.client_secret, 'provider-secret', 'provider secret is reused');
const p1 = mcp.login('gdocs', () => {}, { force: true }), p2 = mcp.login('gdocs', () => {}, { force: true });
assert.equal(p1, p2, 'concurrent sign-in clicks share one flow');
await p1;

// Signing in again replaces the old grant only once the new one is there, and keeps the registered client. Removing the
// connection deletes the grant and its client secret too.
{
  const old = { access_token: 'old-token', refresh_token: 'old-refresh' };
  await signins.patch('gdocs', { tokens: old });
  const { login } = fake;
  fake.login = async () => ({ ok: false, error: 'Login timed out waiting for the browser callback.' });
  await assert.rejects(mcp.login('gdocs', () => {}, { force: true }), /timed out/);
  assert.deepEqual((await signins.get('gdocs')).tokens, old, 'a sign-in left in the browser keeps the one that works');
  fake.login = async (c) => { await signins.patch(c.name, { tokens: { access_token: 'new-token' } }); return { ok: true }; };
  await mcp.login('gdocs', () => {}, { force: true });
  assert.deepEqual((await signins.get('gdocs')).tokens, { access_token: 'new-token' }, 'the old grant is gone');
  assert.equal((await signins.get('gdocs')).clientInformation.client_id, 'web-id', 'the registered client stays');
  // Removed while the browser was open: it doesn't come back.
  await mcp.add({ name: 'gone', url: 'https://mcp.example.com/mcp', auth: 'oauth' });
  fake.login = async (c) => { await mcp.remove('gone'); await signins.patch(c.name, { tokens: { access_token: 'late' } }); return { ok: true }; };
  await assert.rejects(mcp.login('gone', () => {}), /removed meanwhile/, 'and nothing says it is connected');
  assert.ok(!mcp.has('gone'));
  assert.deepEqual(await signins.get('gone'), {});
  fake.login = login;
  await mcp.remove('googledrive');
  assert.deepEqual(await signins.get('googledrive'), {}, 'removing a connection forgets its OAuth record');
  assert.equal(await mcp.clientSecret('googledrive'), null, 'and its client secret');
}

// A browser flow can store a token while the panel is open: status must reflect it without a reconnect.
const liveMcp = createMcp({ secrets, signins, manager: fake, paths: { gg: ggFile, 'claude-desktop': claudeFile } });
await liveMcp.add({ name: 'live', url: 'https://drivemcp.googleapis.com/mcp/v1self', auth: 'oauth' });
assert.equal(liveMcp.status().find((s) => s.name === 'live').state, 'needs-login');
await signins.patch('live', { tokens: { access_token: 'ya29.live', token_type: 'Bearer' } });
assert.equal(liveMcp.status().find((s) => s.name === 'live').state, 'connected', 'a token saved after connect flips the panel state');

assert.ok(!fs.existsSync(path.join(TMP, '.gg', 'mcp-auth.json')), 'nothing goes to the file GG Coder uses');

// Probing reports a failure without saving anything; unsafe servers are refused before anything runs.
assert.deepEqual(await mcp.probe({ name: 'broken', command: 'broken-mcp' }), { ok: false, toolCount: 0, error: 'spawn ENOENT', requiresAuth: false });
assert.equal(mcp.has('broken'), false);
await assert.rejects(mcp.probe({ name: 'evil', command: 'bash', args: ['-c', 'echo hi'] }), /can run anything/);
await assert.rejects(mcp.add({ name: 'bad name!', command: 'npx' }), /The name must be/);
assert.ok(!calls.some((c) => c[1] === 'evil'), 'never started');

// A key that's gone from the store: the server says what it needs instead of starting without it.
kept.clear();
const again = createMcp({ secrets, manager: fake, paths: { gg: ggFile, 'claude-desktop': claudeFile } });
await again.ready();
assert.equal(again.status().find((s) => s.name === 'notes').state, 'needs-key');
assert.match(again.liveText(), /notes: needs a key \(needs NOTES_TOKEN\)/);

// Off and on again; removing deletes its secrets and its entry.
await mcp.setEnabled('notes', false);
assert.equal(mcp.status().find((s) => s.name === 'notes').state, 'off');
assert.ok(calls.some((c) => c[0] === 'disconnect' && c[1] === 'notes'));
await mcp.add({ name: 'gh', url: 'https://api.example.com/mcp', secretHeaders: { Authorization: 'Bearer abc' } });
assert.ok([...kept.values()].includes('Bearer abc'));
assert.ok(await mcp.remove('gh'));
assert.ok(![...kept.values()].includes('Bearer abc'), 'its secrets went too');
assert.equal(mcp.has('gh'), false);
assert.equal(await mcp.remove('gh'), false);

// Importing: what's in GG Coder's and Claude Desktop's lists (only files that exist).
assert.deepEqual(mcp.importable(), {});
fs.mkdirSync(path.dirname(ggFile), { recursive: true });
fs.writeFileSync(ggFile, JSON.stringify({ mcpServers: { github: { type: 'http', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer x' } } } }));
fs.writeFileSync(claudeFile, JSON.stringify({ mcpServers: { files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '~/Desktop'] }, 'bad name': { command: 'x' } } }));
const imp = mcp.importable();
assert.deepEqual(imp.gg.map((s) => [s.name, s.where, s.headers]), [['github', 'https://api.githubcopilot.com/mcp/', ['Authorization']]]);
assert.deepEqual(imp['claude-desktop'].map((s) => s.name), ['files'], 'names that would break tool names are left out');

// A password or key inside an argument or address: kept in the store, filled in only to connect, and nowhere else.
{
  const file = () => fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8');
  const seen = [], logged = [];
  const spy = { ...fake, probe: async (c) => { seen.push(c); return { ok: false, error: `cannot reach ${c.args?.at(-1)}` }; }, connectAllDetailed: async (cfgs) => cfgs.map((c) => { seen.push(c); return { name: c.name, ok: false, tools: [], error: `cannot reach ${c.args?.at(-1) ?? c.url}` }; }) };
  const m = createMcp({ secrets, manager: spy, paths: {}, log: (k, d) => logged.push(JSON.stringify(d)) });
  const dsn = 'postgresql://ken:hunter22@localhost:5432/db';
  await m.add({ name: 'pg', command: 'npx', args: ['-y', 'pg-mcp', '{{DSN}}'], secretArgs: { DSN: dsn } });
  assert.equal(seen.at(-1).args[2], dsn, 'the server gets the real address');
  await m.add({ name: 'copied', command: 'npx', args: ['-y', 'x-mcp', '--api-key', 'abc-123456', dsn] }); // as another app's list has it
  assert.deepEqual(seen.at(-1).args.slice(2), ['--api-key', 'abc-123456', dsn]);
  await m.add({ name: 'inurl', url: 'https://mcp.example.com/mcp?apiKey=abc%2B9876&x=1' });
  assert.equal(seen.at(-1).url, 'https://mcp.example.com/mcp?apiKey=abc%2B9876&x=1');
  await flushWrites();
  assert.deepEqual(JSON.parse(file()).mcpServers.copied.args, ['-y', 'x-mcp', '--api-key', '{{ARG3}}', '{{ARG4}}']);
  const shown = `${file()}${JSON.stringify(m.status())}${m.liveText()}${logged.join()}${JSON.stringify(await m.probe({ name: 'pg2', command: 'npx', args: ['{{DSN}}'], secretArgs: { DSN: dsn } }))}`;
  for (const v of ['hunter22', 'abc-123456', 'abc%2B9876', 'abc+9876']) assert.ok(!shown.includes(v), `${v} isn't in the file, the panel, the live state or the log`);
  assert.equal(whereOf({ command: 'npx', args: ['pg', dsn] }), 'npx pg •••', "another app's list is shown without it");
  for (const n of ['pg', 'copied', 'inurl']) await m.remove(n);
  assert.ok(![...kept.values()].some((v) => v.includes('hunter22') || v.includes('abc-123456')), 'removed with the connection');
}

// Helpers.
assert.deepEqual(toConfig('x', { type: 'sse', url: 'https://a.test/sse', enabled: false }), { name: 'x', url: 'https://a.test/sse', transport: 'sse', enabled: false });
assert.equal(whereOf({ command: 'uvx', args: ['mcp-server-time'] }), 'uvx mcp-server-time');
assert.match(importPaths({ home: '/Users/ken', platform: 'darwin' })['claude-desktop'].replaceAll('\\', '/'), /Library\/Application Support\/Claude\/claude_desktop_config\.json$/);
assert.equal(importPaths({ home: 'C:\\Users\\ken', platform: 'win32', env: { APPDATA: 'C:\\Users\\ken\\AppData\\Roaming' } })['claude-desktop'], path.join('C:\\Users\\ken\\AppData\\Roaming', 'Claude', 'claude_desktop_config.json'));
// ---------- a mcp.json edited by hand: entries that aren't servers are skipped, and the good ones still work ----------
{
  const dir = path.join(TMP, 'odd'), file = path.join(dir, 'mcp.json');
  fs.mkdirSync(dir, { recursive: true });
  const odd = { gone: null, words: 'npx thing', list: ['x'], blank: {}, number: { url: 5 }, badargs: { command: 'npx', args: 'one' }, badenv: { command: 'npx', env: null, headers: null }, objarg: { command: 'npx', args: [{}] } };
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { ...odd, good: { command: 'npx', args: ['good'] } } }));
  fs.mkdirSync(path.dirname(ggFile), { recursive: true });
  const before = fs.existsSync(ggFile) ? fs.readFileSync(ggFile) : null;
  fs.writeFileSync(ggFile, JSON.stringify({ mcpServers: { gone: null, good: { command: 'npx', args: ['good'] }, port: { command: 'npx', args: ['good', '--port', 3000, true] } } }));
  const m = createMcp({ file, secrets, signins, manager: fake, paths: { gg: ggFile } });
  const names = () => m.status().map((s) => s.name);
  assert.deepEqual(names(), ['badenv', 'good'], 'only the real servers');
  // Numbers and true/false in args, as people write them by hand, are as good as text.
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { ...odd, good: { command: 'npx', args: ['good', '--port', 3000, true] } } }));
  assert.deepEqual(names(), ['badenv', 'good']);
  assert.equal(m.status().find((s) => s.name === 'good').where, 'npx good --port 3000 true');
  await m.ready();
  assert.equal(m.status().find((s) => s.name === 'good').state, 'connected');
  assert.ok(!m.has('gone') && m.entry('words') === null && m.local('badargs') === null);
  assert.match(m.liveText(), /- good: connected/);
  assert.equal((await m.tools('good')).length, 1);
  await m.setEnabled('good', false); await flushWrites();
  const now = JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers;
  assert.equal(now.good.enabled, false);
  assert.deepEqual(Object.fromEntries(Object.keys(odd).filter((k) => k !== 'badenv').map((k) => [k, now[k]])), Object.fromEntries(Object.entries(odd).filter(([k]) => k !== 'badenv')), 'what was in the file for the others is left as it was');
  assert.deepEqual(m.importable().gg?.map((x) => x.name), ['good', 'port'], 'one odd entry does not hide the rest of an app\'s list');
  for (const mcpServers of [null, [], 'x', 3]) { fs.writeFileSync(file, JSON.stringify({ mcpServers })); assert.deepEqual(names(), []); }
  fs.writeFileSync(file, 'null'); assert.deepEqual(names(), []);
  if (before) fs.writeFileSync(ggFile, before); else fs.rmSync(ggFile);
}

// ---------- keys an older version (or a hand) left in mcp.json move to the key store, and none is ever lost ----------
{
  const file = path.join(TMP, 'plain', 'mcp.json'), bak = `${file}.bak`, disk = (f = file) => JSON.parse(fs.readFileSync(f, 'utf8')).mcpServers;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const plain = { mcpServers: {
    db: { command: 'npx', args: ['-y', '@acme/db', '--pat', 'fake-pat', '--port', '80'], env: { API_KEY: 'fake-env', LOG_LEVEL: 'debug', DB: 'postgres://u:fake@db.example.com/x' }, enabled: true, alwaysAllow: true },
    web: { url: 'https://mcp.example.com/mcp?sig=fake+sig&x={{URL0}}', headers: { Authorization: 'Bearer fake-header', 'X-Region': 'eu' }, secretArgs: ['URL0'], enabled: true },
    off: { command: 'npx', args: ['x', '--token', 'fake-off'], enabled: false },
    clean: { command: 'npx', args: ['-y', '@acme/clean'], enabled: true },
  } };
  const reset = () => { fs.writeFileSync(file, JSON.stringify(plain)); fs.writeFileSync(bak, JSON.stringify(plain)); };
  const store = (over = {}) => { const m = new Map(); return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); }, ...over }; };
  const start = async (st, logs = []) => {
    const seen = {};
    const manager = { connectAllDetailed: async (cs) => cs.map((c) => { seen[c.name] = c; return { ok: true, tools: [] }; }), disconnect: async () => {}, dispose: async () => {} };
    const m = createMcp({ file, secrets: st, signins: createSignins({ secrets: st }), manager, paths: {}, hasToken: async () => true, log: (...a) => logs.push(JSON.stringify(a)) });
    await m.ready(); await flushWrites();
    return { m, seen };
  };
  const works = (seen, msg) => {
    assert.deepEqual(seen.db.args, plain.mcpServers.db.args, msg);
    assert.deepEqual(seen.db.env, plain.mcpServers.db.env, msg);
    // web also needs {{URL0}}, which only the first store below has: without it, it isn't connected at all.
    if (seen.web) assert.equal(seen.web.headers.Authorization, 'Bearer fake-header', msg);
  };
  reset();
  const st = store(), logs = [];
  const kept0 = `mcp-${(await import('node:crypto')).createHash('sha256').update('web\0arg:URL0').digest('hex').slice(0, 16)}`;
  st.m.set(kept0, 'fake-zero');
  let r = await start(st, logs);
  works(r.seen, 'everything still connects with the same values');
  assert.equal(r.seen.web.url, 'https://mcp.example.com/mcp?sig=fake+sig&x=fake-zero');
  for (const f of [file, bak]) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /fake/, `no key left in ${path.basename(f)}`);
  assert.doesNotMatch(logs.join(), /fake/, 'nor in the log');
  assert.deepEqual([disk().db.env.LOG_LEVEL, disk().web.headers['X-Region'], disk().db.alwaysAllow], ['debug', 'eu', true], 'the rest stays readable');
  assert.deepEqual(disk().clean, plain.mcpServers.clean);
  assert.equal(disk().off.enabled, false);
  const after = fs.readFileSync(file, 'utf8');
  r = await start(st);
  works(r.seen, 'and after a restart');
  assert.equal(fs.readFileSync(file, 'utf8'), after, 'once');
  // The store fails, or keeps something else than it was given: the file is left as it was, and it still works.
  for (const [why, over] of [['locked', { set: async () => { throw new Error('locked'); } }], ['unreadable', { get: async () => { throw new Error('locked'); } }], ['keeps another value', (() => { const m = new Map(); return { set: async (k, v) => { m.set(k, v.slice(1)); }, get: async (k) => m.get(k) ?? null }; })()]]) {
    reset();
    const bad = await start(store(over));
    assert.deepEqual(disk(), plain.mcpServers, `${why}: nothing taken out of the file`);
    works(bad.seen, why);
  }
  // It fails partway: what's moved is in the store, what isn't is in the file; the next start finishes it.
  reset();
  let left = 4;
  const half = store(); const set = half.set;
  half.set = async (k, v) => { if (!left--) throw new Error('locked'); return set(k, v); };
  works((await start(half)).seen, 'halfway');
  half.set = set;
  works((await start(half)).seen, 'then finished');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8') + fs.readFileSync(bak, 'utf8'), /fake/);
  // A copy left behind by a crash between the two writes is cleaned up too.
  fs.writeFileSync(bak, JSON.stringify(plain));
  await start(half);
  assert.doesNotMatch(fs.readFileSync(bak, 'utf8'), /fake/);
  console.log('mcp key migration ok');
}
console.log('mcp ok');

// The chat's tools: adding always asks (even with Allow prompts skipped) and takes keys in masked asks; calls run
// read-only tools straight away and ask for the rest, destructive ones even with Allow prompts skipped.
{
  const { createMcpTools } = await import('../mcp.mjs');
  const { checkMcpCall, isYes } = await import('../safety.mjs');
  const asked = [];
  let answers = [];
  const ask = async (o) => { asked.push(o); return answers.shift() ?? null; };
  let skip = true;
  const m = createMcp({ secrets, manager: fake, paths: { gg: ggFile, 'claude-desktop': claudeFile } });
  const opened = [];
  const T = Object.fromEntries(createMcpTools({ mcp: m, ask, isYes, skipAllow: () => skip, openUrl: (u) => opened.push(u), userName: 'Ken', checkCall: checkMcpCall }).map((t) => [t.name, t]));
  assert.deepEqual(Object.keys(T), ['connection_catalog', 'add_connection', 'remove_connection', 'connection_tools', 'verify_connections', 'use_connection']);

  // Said no: nothing is asked for, nothing saved.
  answers = [null];
  await assert.rejects(T.add_connection.execute({ name: 'notes2', command: 'npx', args: ['-y', '@acme/notes-mcp'], env_keys: ['NOTES_TOKEN'] }), /Ken said no/);
  assert.equal(asked.length, 1, 'asked even with Allow prompts skipped');
  assert.match(asked[0].placeholder, /^Connect notes2\? Run npx -y @acme\/notes-mcp$/);
  assert.equal(m.has('notes2'), false);

  // Yes, then the key in a masked ask: saved to the store, never in the reply.
  asked.length = 0; answers = ['yes', 'tok-999'];
  const out = await T.add_connection.execute({ name: 'notes', command: 'npx', args: ['-y', '@acme/notes-mcp'], env_keys: ['NOTES_TOKEN'] }).catch((e) => e.message);
  assert.match(out, /already a connection called notes/, 'names are unique');
  answers = ['yes', 'tok-999'];
  const added = await T.add_connection.execute({ name: 'notes3', command: 'npx', args: ['-y', '@acme/notes-mcp'], env_keys: ['NOTES_TOKEN'] });
  assert.match(added, /^Connected notes3: 1 tool\./);
  assert.equal(asked.at(-1).mask, true, 'the key is asked for masked');
  assert.match(asked.at(-1).prompt, /Paste the NOTES_TOKEN for notes3/);
  assert.ok(!added.includes('tok-999') && [...kept.values()].includes('tok-999'), 'kept in the store, not in the reply');

  // Nothing secret can be given in the call itself, where it would be part of the conversation.
  const params = Object.keys(T.add_connection.parameters.shape);
  assert.deepEqual(params.filter((k) => /secret|token|password|key/.test(k)), ['env_keys', 'header_keys', 'needs_client_secret', 'token_sign_in']);
  const P = T.add_connection.parameters.shape;
  assert.ok(P.needs_client_secret.safeParse(true).success && !P.needs_client_secret.safeParse('cs').success && !P.token_sign_in.safeParse('ya29').success, 'yes or no, never the value');
  asked.length = 0;
  for (const bad of [{ command: 'npx', args: ['pg-mcp', 'postgres://u:hunter22@h/db'] }, { command: 'npx', args: ['x', '--api-key', 'abc'] }, { command: 'npx', args: ['x', `ghp_${'a1'.repeat(18)}`] }, { url: 'https://mcp.example.com/mcp?api_key=abc' }]) {
    const e = await T.add_connection.execute({ name: 'leaky', ...bad }).then(() => null, (x) => x);
    assert.match(e?.message ?? '', /Write \{\{NAME\}\} in its place/, JSON.stringify(bad));
    assert.ok(!/hunter22|abc|ghp_/.test(e.message), "the refusal doesn't repeat it");
  }
  assert.equal(asked.length, 0);
  // As {{NAME}} it's asked for in a hidden input.
  answers = ['yes', 'postgres://u:hunter22@h/db'];
  const db = await T.add_connection.execute({ name: 'db', command: 'npx', args: ['pg-mcp', '{{DATABASE_URL}}'] });
  assert.match(asked.at(-1).prompt, /Paste the DATABASE_URL for db/);
  assert.equal(asked.at(-1).mask, true);
  await flushWrites();
  assert.ok(!db.includes('hunter22') && !fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8').includes('hunter22'));
  assert.deepEqual(m.entry('db').secretArgs, ['DATABASE_URL']);
  answers = ['yes', 'cs-1'];
  await T.add_connection.execute({ name: 'own', url: 'https://mcp.example.com/mcp', oauth_client_id: 'id-1', needs_client_secret: true });
  assert.equal(asked.at(-1).mask, true);
  assert.equal(await m.clientSecret('own'), 'cs-1');
  await m.remove('db'); await m.remove('own');

  // One in another app's list is taken over, but shown nowhere: not in the listing, not in the question.
  const theirs = fs.existsSync(claudeFile) ? fs.readFileSync(claudeFile, 'utf8') : null;
  fs.writeFileSync(claudeFile, JSON.stringify({ mcpServers: { olddb: { command: 'npx', args: ['pg-mcp', 'postgres://u:hunter22@h/db', '--port', 5432] } } }));
  const listing = await T.add_connection.execute({ import_from: 'claude-desktop' });
  assert.match(listing, /olddb: npx pg-mcp ••• --port 5432/);
  answers = ['yes'];
  await T.add_connection.execute({ import_from: 'claude-desktop', name: 'olddb' });
  assert.ok(!`${listing}${asked.at(-1).placeholder}`.includes('hunter22'));
  assert.ok([...kept.values()].includes('postgres://u:hunter22@h/db'));
  await m.remove('olddb');
  if (theirs === null) fs.rmSync(claudeFile); else fs.writeFileSync(claudeFile, theirs);

  // No key given: not added.
  answers = ['yes', ''];
  await assert.rejects(T.add_connection.execute({ name: 'notes4', command: 'npx', args: ['x'], env_keys: ['K'] }), /didn't give the K/);
  assert.equal(m.has('notes4'), false);

  // A server run on this computer is a command: not with commands switched off (a remote one is fine).
  const off = Object.fromEntries(createMcpTools({ mcp: m, ask, isYes, allowActions: () => false, userName: 'Ken', checkCall: checkMcpCall }).map((t) => [t.name, t]));
  await assert.rejects(off.add_connection.execute({ name: 'local1', command: 'npx', args: ['x'] }), /commands are switched off/);

  // Blocked ones never ask.
  asked.length = 0;
  await assert.rejects(T.add_connection.execute({ name: 'sh', command: 'sh', args: ['-c', 'echo'] }), /Blocked for safety/);
  assert.equal(asked.length, 0);

  // A server that needs sign-in: the browser opens straight after it's added.
  signedIn = false; answers = ['yes'];
  assert.match(await T.add_connection.execute({ name: 'linear2', url: 'https://mcp.linear.app/mcp' }), /^Connected linear2/);
  assert.deepEqual(opened, ['https://linear.app/oauth?x=1'], 'sign-in opened in the browser');

  // Import: lists first, then copies one, its header kept as a secret.
  const listed = await T.add_connection.execute({ import_from: 'gg' });
  assert.match(listed, /- github: https:\/\/api\.githubcopilot\.com\/mcp\/ \(keys: Authorization\)/);
  answers = ['yes'];
  assert.match(await T.add_connection.execute({ import_from: 'gg', name: 'github' }), /Connected github/);
  assert.ok(!fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8').includes('Bearer x'), 'the imported header is a secret');

  // Tools and calls.
  await m.add({ name: 'notes', command: 'npx', args: ['-y', '@acme/notes-mcp'] });
  assert.match(await T.connection_tools.execute({ server: 'notes' }), /- search_notes \[read-only\]: search_notes things\n {2}args: \{"type":"object"\}/);
  asked.length = 0;
  assert.equal(await T.use_connection.execute({ server: 'notes', tool: 'search_notes', args: '{"q":"a"}' }), 'ran search_notes {"q":"a"}');
  assert.equal(asked.length, 0, 'read-only: no ask');
  answers = [null];
  await assert.rejects(T.use_connection.execute({ server: 'notes', tool: 'delete_note', args: '{}' }), /Ken said no/);
  assert.equal(asked.length, 1, 'destructive: asked even with Allow prompts skipped');
  await assert.rejects(T.use_connection.execute({ server: 'notes', tool: 'search_notes', args: '[1]' }), /JSON object/);
  await assert.rejects(T.use_connection.execute({ server: 'notes', tool: 'search_notes', args: 'nope' }), /JSON object/);

  // A call that failed for its own reasons, even one that says 401, isn't the connection's sign-in.
  const real = fake.connectAllDetailed;
  let failWith = '';
  fake.connectAllDetailed = async (cfgs) => cfgs.map((c) => ({ name: c.name, ok: true, toolCount: 1, tools: [{ ...tool(c.name, 'ping', { readOnlyHint: true }), execute: async () => { throw new Error(failWith); } }] }));
  await m.add({ name: 'mail', url: 'https://mail.example.com/mcp' });
  const mail = () => m.status().find((s) => s.name === 'mail').state;
  for (failWith of ['GitHub said 401 Unauthorized', 'MCP tool error: fetch failed', 'MCP tool error: Request timed out', 'MCP tool error: Row 401 not found', 'MCP tool error: GitHub API: 401 Unauthorized']) {
    await assert.rejects(T.use_connection.execute({ server: 'mail', tool: 'ping' }), (e) => e.message === failWith);
    assert.equal(mail(), 'connected', failWith);
  }
  failWith = 'MCP tool error: Unauthorized';
  await assert.rejects(T.use_connection.execute({ server: 'mail', tool: 'ping' }), /for want of a sign-in/);
  assert.equal(mail(), 'needs-login');
  // Its tools stay in the model's own list: only a call was refused.
  { const list = [], direct = (await import('../mcp.mjs')).createDirectMcpTools({ mcp: m, checkCall: checkMcpCall, confirm: async () => true }); await direct.refresh(list); assert.ok(list.some((t) => t.name === 'mcp_mail_ping'), 'still offered'); }
  await m.login('mail', () => {}); // the fake opens the browser, then it's signed in
  assert.equal(mail(), 'connected');
  // No sign-in to offer: a server on this computer, or one with a saved key. The error is passed on as it is.
  await m.add({ name: 'local', command: 'notes-mcp' });
  await m.add({ name: 'keyed', url: 'https://keyed.example.com/mcp', secretHeaders: { Authorization: 'Bearer x' } });
  await m.add({ name: 'cookie', url: 'https://cookie.example.com/mcp', secretHeaders: { Cookie: 'x' } });
  await m.add({ name: 'author', url: 'https://author.example.com/mcp', headers: { 'X-Author': 'x' } });
  await assert.rejects(T.use_connection.execute({ server: 'author', tool: 'ping' }), /for want of a sign-in/, 'X-Author is no key');
  await m.remove('author');
  for (const n of ['local', 'keyed', 'cookie']) {
    await assert.rejects(T.use_connection.execute({ server: n, tool: 'ping' }), (e) => e.message === failWith);
    assert.equal(m.status().find((s) => s.name === n).state, 'connected', n);
    await m.remove(n);
  }
  fake.connectAllDetailed = real;

  // Removing asks (skippable), then deletes.
  skip = false; answers = ['yes'];
  assert.equal(await T.remove_connection.execute({ name: 'notes3' }), 'Removed notes3.');
  assert.equal(m.has('notes3'), false);
  console.log('mcp tools ok');
}
