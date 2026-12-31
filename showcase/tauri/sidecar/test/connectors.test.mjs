// The app library: a curated catalog of MCP servers, one-click connect from the panel, and the chat tools that
// use it. Fakes only: no network, no real keys, no browser. Run with npm test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-connectors-test-'));
process.env.HOME = TMP; process.env.USERPROFILE = TMP; delete process.env.JARVIS_DATA_DIR;
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));

const { CATALOG, CATEGORIES, OAUTH_REDIRECT, categories, configFor, createConnectors, get, list, publicEntry } = await import('../connectors.mjs');

// A 403 after signing in: only Google's own hosts are called Google, by the whole host name.
{
  const { refusedCall } = await import('../connectors.mjs');
  for (const url of ['https://drivemcp.googleapis.com/mcp/v1', 'https://googleapis.com/mcp']) {
    assert.match(refusedCall('drive', url).note, /Google refused.*AI-powered agent/); assert.match(refusedCall('drive', url).say, /blocked by Google/);
    assert.match(refusedCall('drive', url, 'API  not\nenabled').note, /Google refused the call \(403\): API not enabled$/);
  }
  for (const url of ['https://mcp.linear.app/mcp', 'https://notgoogleapis.com/mcp', 'https://googleapis.com.evil.example/mcp', 'https://evil.example/googleapis.com', undefined, 'nonsense']) {
    const r = refusedCall('linear', url), why = refusedCall('linear', url, 'No seat');
    assert.ok(!/google/i.test(r.note + r.say + why.note + why.say), `${url} isn't Google`);
    assert.match(why.note, /its server refused the call \(403\): No seat$/);
  }
}
const { createDirectMcpTools, createMcp, createMcpTools, directToolName } = await import('../mcp.mjs');
const { MCP_NAME, checkMcpCall } = await import('../safety.mjs');
const { DIR, flushWrites } = await import('../store.mjs');

// ---------- the catalog itself ----------
{
  assert.ok(CATALOG.length >= 20, 'a whole series of servers');
  const ids = new Set();
  for (const e of CATALOG) {
    assert.ok(MCP_NAME.test(e.id), `valid id: ${e.id}`);
    assert.ok(!ids.has(e.id), `unique id: ${e.id}`); ids.add(e.id);
    assert.ok(!!e.url !== !!e.command, `one transport: ${e.id}`);
    if (e.command) assert.ok(e.args?.length, `args: ${e.id}`);
    assert.ok(['oauth', 'key', 'none'].includes(e.auth), `auth: ${e.id}`);
    assert.ok(e.docs?.startsWith('https://'), `docs: ${e.id}`);
    const keys = new Set();
    for (const k of e.keys ?? []) {
      assert.ok(!keys.has(k.field), `unique key field: ${e.id}/${k.field}`); keys.add(k.field);
      if (k.kind === 'arg') assert.ok((e.args ?? []).some((a) => a.includes(`{{${k.into}}}`)), `placeholder exists: ${e.id}/${k.into}`);
    }
  }
  assert.deepEqual(categories(), CATEGORIES);
  assert.ok(get('github')?.popular && get('notion')?.name === 'Notion');
  // Services without dynamic client registration ask for a registered OAuth app up front, and say where to
  // create it; without that, the first click would fail with a raw "registration" error and no next step.
  for (const id of ['slack', 'asana', 'box', 'figma']) {
    const e = get(id);
    assert.ok(e.keys.some((k) => k.kind === 'oauth' && k.required), `${id}: asks for its OAuth client ID`);
    assert.ok(e.confidential, `${id}: its client also has a secret`);
    assert.ok(e.authorizeUrl?.startsWith('https://'), `${id}: links to the app console`);
    assert.match(e.note ?? '', /registration/i, `${id}: explains why it needs an app`);
  }
  assert.equal(get('nope'), null);
  assert.ok(list({ q: 'issues' }).some((e) => e.id === 'linear'));
  assert.ok(list({ category: 'Local' }).every((e) => !e.url));
  assert.ok(list({ popular: true }).every((e) => e.popular));
  assert.ok(list({ q: 'zzzz-not-an-app' }).length === 0);
  assert.ok(publicEntry(get('github'), { installed: true, state: 'connected', toolCount: 3 }).installed);
  assert.ok(!JSON.stringify(publicEntry(get('context7'))).includes('secret'), 'no secrets in panel data');
  console.log('connectors catalog ok');
}

// ---------- building an mcp.add config from a card ----------
{
  // GitHub's sign-in server has no dynamic client registration: the card asks for a PAT as a bearer header.
  assert.equal(get('github').auth, 'key');
  assert.deepEqual(configFor('github', { Authorization: 'ghp_secret' }).secretHeaders, { Authorization: 'Bearer ghp_secret' });
  // What runs on this computer is an exact version, never "whatever is newest", and nothing from the archived servers.
  for (const e of CATALOG.filter((x) => x.command)) {
    const pkg = e.args.find((a) => !a.startsWith('-'));
    assert.match(pkg, e.command === 'npx' ? /^(@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+$/ : e.command === 'uvx' ? /^[\w.-]+==\d+(\.\d+)+$/ : /^$/, `${e.id}: an exact version`);
    assert.ok(!/servers-archived/.test(e.docs), `${e.id}: maintained`);
  }
  assert.ok(!get('githublocal') && !get('postgres'), 'the archived GitHub and PostgreSQL servers are gone');

  assert.throws(() => configFor('github', {}), /needs Personal access token/);
  const gh = configFor('github', { Authorization: 'ghp_secret' });
  assert.equal(gh.url, 'https://api.githubcopilot.com/mcp/');
  assert.equal(gh.transport, 'http');

  const anon = configFor('context7', { Authorization: '' });
  assert.deepEqual(anon.secretHeaders, {}, 'an optional key left empty is skipped');
  const keyed = configFor('context7', { Authorization: 'c7-secret' });
  assert.deepEqual(keyed.secretHeaders, { Authorization: 'Bearer c7-secret' }, 'a token goes in as a bearer header');
  const withBearer = configFor('context7', { Authorization: 'Bearer c7-secret' });
  assert.equal(withBearer.secretHeaders.Authorization, 'Bearer c7-secret', 'no double Bearer');

  const fsCfg = configFor('filesystem', { PATH: ' C:\\Users\\me\\Docs ' });
  assert.deepEqual(fsCfg.args, ['-y', '@modelcontextprotocol/server-filesystem@2.6.0', 'C:\\Users\\me\\Docs']);
  const env = configFor('bravesearch', { BRAVE_API_KEY: 'brave-secret' });
  assert.deepEqual(env.secretEnv, { BRAVE_API_KEY: 'brave-secret' });
  assert.throws(() => configFor('filesystem', {}), /needs Folder it may access/);
  assert.throws(() => configFor('nope', {}), /isn't in the catalog/);

  // An argument that is itself a secret stays out of args: only its {{NAME}} is there.
  const pg = { id: 'pg', name: 'PG', command: 'npx', args: ['pg-mcp@1.0.0', '{{URL}}'], keys: [{ field: 'URL', label: 'Address', kind: 'arg', into: 'URL', secret: true }] };
  assert.deepEqual(configFor(pg, { URL: 'postgresql://u:pw@h/db' }), { name: 'pg', command: 'npx', args: ['pg-mcp@1.0.0', '{{URL}}'], secretEnv: {}, secretHeaders: {}, secretArgs: { URL: 'postgresql://u:pw@h/db' } });
  assert.equal(publicEntry(pg).keys[0].mask, true);
  assert.equal(publicEntry(get('filesystem')).keys[0].mask, false, "a folder isn't a secret");

  // Google's OAuth client id is public config, not a secret: gg uses it instead of dynamic registration.
  assert.equal(OAUTH_REDIRECT, 'http://localhost:41999/oauth/callback');
  const drive = configFor('googledrive', { clientId: 'client-123.apps.googleusercontent.com' });
  assert.deepEqual(drive.oauth, { clientId: 'client-123.apps.googleusercontent.com' });
  assert.deepEqual(drive.secretHeaders, {});
  assert.deepEqual(configFor('composio', { 'x-consumer-api-key': 'consumer-secret' }).secretHeaders, { 'x-consumer-api-key': 'consumer-secret' });
  assert.throws(() => configFor('googledrive', {}), /needs OAuth client ID/);
  // A confidential, non-Google client: both id and secret reach the MCP client, neither is saved in mcp.json.
  const slackCfg = configFor('slack', { clientId: 'slack-id', clientSecret: 'slack-secret' });
  assert.deepEqual(slackCfg.oauth, { clientId: 'slack-id' });
  assert.equal(slackCfg.oauthSecret, 'slack-secret');
  assert.throws(() => configFor('slack', {}), /needs OAuth client ID/);
  // The whole Google Workspace suite, from the official "Supported products" list (9 GA + 2 preview).
  const GOOGLE = ['googledrive', 'gmail', 'gdocs', 'gsheets', 'gslides', 'gcalendar', 'gchat', 'gtasks', 'gpeople', 'gclassroom', 'guniversal'];
  for (const id of GOOGLE) {
    const e = get(id);
    assert.ok(e?.url?.startsWith('https://') && /\/mcp\/v1(self)?$/.test(e.url), `${id}: official MCP endpoint`);
    assert.ok(e.keys.some((k) => k.kind === 'oauth' && k.required), `${id} needs a client id`);
    assert.match(e.docs, /developers\.google\.com/, `${id}: official docs`);
    assert.ok(e.tags.includes('google'), `${id}: findable as Google`);
  }
  assert.ok(list({ q: 'google' }).length >= GOOGLE.length, 'all Google servers turn up in search');
  assert.ok(list({ category: 'Communication' }).some((e) => e.id === 'gchat'), 'Chat is in Communication');
  console.log('connectors config ok');
}

// ---------- connect from the panel, through the real mcp manager with a fake client ----------
const kept = new Map();
const secrets = { get: async (k) => kept.get(k) ?? null, set: async (k, v) => { kept.set(k, v); }, delete: async (k) => { kept.delete(k); } };
let authNeeded = false, probed = [], opened = [];
const manager = {
  connectAllDetailed: async (cfgs) => cfgs.map((c) => ({ ok: !authNeeded, requiresAuth: authNeeded, tools: [{ name: `mcp__${c.name}__ping`, description: 'ping', rawInputSchema: { type: 'object' }, execute: async (a) => ({ ok: true, args: a }) }] })),
  probe: async (cfg) => { probed.push(cfg); return { ok: true, toolCount: 2 }; },
  disconnect: async () => {},
  login: async (cfg, onUrl) => { onUrl('https://example.com/signin'); authNeeded = false; return { ok: true }; },
  dispose: async () => {},
};
const mcp = createMcp({ secrets, paths: { gg: path.join(TMP, 'none-gg.json'), 'claude-desktop': path.join(TMP, 'none-claude.json') }, manager });

{
  const c = createConnectors({ mcp, log: () => {} });
  const r = await c.connect('github', { Authorization: 'ghp_test' });
  assert.equal(r.entry.name, 'GitHub');
  assert.deepEqual(probed.at(-1).headers, { Authorization: 'Bearer ghp_test' }, 'the token is sent as a bearer header, never written to mcp.json');
  assert.equal(r.tools.length, 1);
  assert.equal(probed.at(-1).url, 'https://api.githubcopilot.com/mcp/');
  await flushWrites();
  const savedFile = fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8');
  assert.ok(JSON.parse(savedFile).mcpServers.github, 'saved to mcp.json');
  assert.ok(!savedFile.includes('ghp_test'), 'no token in mcp.json');
  assert.equal(c.status().find((e) => e.id === 'github').state, 'connected');
  assert.equal(c.status().find((e) => e.id === 'notion').state, 'new');
  await assert.rejects(c.connect('github', {}), /already connected/);
  console.log('connectors connect ok');
}
{
  // An old Google connection saved without a client ID lists tools but every call fails. It shows as needing
  // a key, Reconnect replaces it, and once a client ID is known it is reused and repairs old entries silently.
  const driveMcp = createMcp({ secrets, paths: { gg: path.join(TMP, 'none-gg.json'), 'claude-desktop': path.join(TMP, 'none-claude.json') }, manager, hasToken: async () => true });
  await driveMcp.add({ name: 'googledrive', url: 'https://drivemcp.googleapis.com/mcp/v1' });
  const c = createConnectors({ mcp: driveMcp, log: () => {} });
  assert.equal(c.status().find((e) => e.id === 'googledrive').state, 'needs-key');
  assert.equal(c.status().find((e) => e.id === 'googledrive').error, 'needs OAuth client ID');

  let remembered = null;
  const shared = createConnectors({ mcp: driveMcp, clientIdFor: () => 'shared-client.apps.googleusercontent.com',
    rememberClientId: (p, id) => { remembered = [p, id]; }, log: () => {} });
  await shared.repair();
  assert.equal(driveMcp.entry('googledrive').oauth.clientId, 'shared-client.apps.googleusercontent.com', 'repair adds the saved client id');
  assert.ok(driveMcp.entry('googledrive').url.endsWith('/mcp/v1self'), 'repair moves to the self-mode endpoint');
  assert.equal(driveMcp.entry('googledrive').auth, 'oauth', 'repair marks the connection as OAuth so a missing token is detected');
  assert.equal(shared.status().find((e) => e.id === 'googledrive').state, 'connected');

  await driveMcp.remove('googledrive');
  const reused = await shared.connect('googledrive', {});
  assert.deepEqual(probed.at(-1).oauth, { clientId: 'shared-client.apps.googleusercontent.com' }, 'client id is reused automatically');
  assert.equal(remembered, null, 'the same client id is not saved twice');
  await driveMcp.remove('googledrive');
  const r = await c.reconnect('googledrive', { clientId: 'client-new.apps.googleusercontent.com' });
  assert.equal(r.entry.state, 'connected');
  assert.equal(driveMcp.entry('googledrive').oauth.clientId, 'client-new.apps.googleusercontent.com');
  assert.deepEqual(probed.at(-1).oauth, { clientId: 'client-new.apps.googleusercontent.com' }, 'the client id reaches the MCP client');
  await driveMcp.remove('googledrive');
  const fresh = createConnectors({ mcp: driveMcp, clientIdFor: () => '', rememberClientId: (p, id) => { remembered = [p, id]; }, log: () => {} });
  await fresh.connect('googledrive', { clientId: 'fresh-client.apps.googleusercontent.com' });
  assert.deepEqual(remembered, ['google', 'fresh-client.apps.googleusercontent.com'], 'a new client id is remembered for all Google apps');

  // Reauthorizing starts a clean sign-in but keeps the OAuth app: neither the client id nor the secret is asked
  // for again.
  await fresh.reconnect('googledrive', { clientSecret: 'kept-secret' });
  const reauthed = await fresh.reconnect('googledrive', {});
  assert.deepEqual(probed.at(-1).oauth, { clientId: 'fresh-client.apps.googleusercontent.com' }, 'the saved client id is reused');
  assert.equal(await driveMcp.clientSecret('googledrive'), 'kept-secret', 'the client secret is kept across reauthorization');
  assert.equal(reauthed.entry.state, 'connected');
  await driveMcp.remove('googledrive'); // same mcp.json as `mcp`; leave it clean for the chat tests
  console.log('connectors oauth client id ok');
}
{
  // OAuth: a successful sign-in reconnects, and the browser link goes through the injected opener.
  authNeeded = true; opened = [];
  const c = createConnectors({ mcp, openUrl: (u) => opened.push(u), log: () => {} });
  const r = await c.connect('notion', {});
  assert.equal(opened.length, 1, 'the browser was opened for sign-in');
  assert.equal(r.entry.id, 'notion');
  console.log('connectors sign-in ok');
}
{
  // Google-style server: tools/list works without a token, so tool count alone must NOT mean "connected".
  let has = false, opened = 0;
  const authMcp = createMcp({ secrets, paths: { gg: path.join(TMP, 'none-gg.json'), 'claude-desktop': path.join(TMP, 'none-claude.json') }, manager, hasToken: async () => has });
  await authMcp.add({ name: 'gdocs', url: 'https://docsmcp.googleapis.com/mcp/v1self', auth: 'oauth', oauth: { clientId: 'id.apps.googleusercontent.com' } });
  const row = () => authMcp.status().find((s) => s.name === 'gdocs');
  assert.equal(row().toolCount, 1, 'tools can be listed without authorization');
  assert.equal(row().state, 'needs-login', 'but the connection is not authorized yet');
  assert.match(authMcp.liveText(), /gdocs: needs sign-in/);
  has = true; // simulate a successful browser sign-in storing a token
  await authMcp.login('gdocs', () => opened++, { force: true });
  assert.equal(opened, 1, 'the browser was opened');
  assert.equal(row().state, 'connected', 'now it is really connected');
  await authMcp.remove('gdocs');
  console.log('mcp authorization state ok');
}
{
  // Safety and the actions switch still apply to a catalog click.
  await assert.rejects(createConnectors({ mcp, checkServer: () => ({ level: 'block', reason: 'nope' }) }).connect('memory', {}), /Blocked for safety: nope/);
  await assert.rejects(createConnectors({ mcp, allowActions: () => false }).connect('filesystem', { PATH: path.join(TMP, 'Documents') }), /Allow File Edits & Commands/);
  const deadMcp = createMcp({ secrets, paths: { gg: path.join(TMP, 'none-gg.json'), 'claude-desktop': path.join(TMP, 'none-claude.json') }, manager: { ...manager, probe: async () => ({ ok: false, error: 'not answering' }) } });
  const down = createConnectors({ mcp: deadMcp, log: () => {} });
  await assert.rejects(down.connect('memory', {}), /Couldn't reach Memory[\s\S]*Nothing was saved/);
  assert.equal(deadMcp.has('memory'), false, 'nothing saved when the probe fails');
  console.log('connectors safety ok');
}

// ---------- a new setup replaces a working connection only once it works ----------
{
  // Only 'Bearer good…' is let in; anything else is refused. `flaky`: passes the test, then doesn't connect.
  const ok = (c) => /^Bearer good/.test(c.headers?.Authorization ?? '');
  const using = [];
  const strict = { ...manager, disconnect: async (n) => { using.push(`-${n}`); },
    probe: async (c) => { using.push(`?${c.name}`); return ok(c) ? { ok: true, toolCount: 1 } : { ok: false, error: '403 forbidden' }; },
    connectAllDetailed: async (cfgs) => cfgs.map((c) => { using.push(c.headers?.Authorization); return ok(c) && !/flaky/.test(c.headers.Authorization) ? { ok: true, tools: [{ name: `mcp__${c.name}__ping` }] } : { ok: false, tools: [], error: 'gone away' }; }) };
  const m = createMcp({ file: path.join(TMP, 'replace.json'), secrets, paths: {}, manager: strict });
  const c = createConnectors({ mcp: m });
  const state = () => m.status().find((s) => s.name === 'github').state;
  await c.connect('github', { Authorization: 'good-1' });
  using.length = 0;
  await assert.rejects(c.reconnect('github', { Authorization: 'bad' }), /Couldn't reach GitHub: 403 forbidden\. Your GitHub connection is unchanged\./);
  assert.deepEqual(using, ['?github#new'], 'the working one was never disconnected, and the test ran under another name');
  assert.equal(state(), 'connected');
  await assert.rejects(c.reconnect('github', { Authorization: 'good-flaky' }), /gone away\. Your GitHub connection is unchanged/);
  assert.equal(using.at(-1), 'Bearer good-1', 'the old key is back');
  assert.equal(state(), 'connected');
  await c.reconnect('github', { Authorization: 'good-2' });
  assert.equal(using.at(-1), 'Bearer good-2');
  assert.ok(![...kept.values()].includes('Bearer good-1'), 'the old key is gone');
  await assert.rejects(c.reconnect('github', {}), /needs Personal access token/);
  assert.equal(state(), 'connected');
  await m.remove('github');

  // A connection of theirs that only shares an app's name isn't shown as that app, repaired or replaced.
  await m.add({ name: 'github', url: 'https://git.example.com/mcp', secretHeaders: { Authorization: 'Bearer good-own' } });
  await m.add({ name: 'gmail', url: 'https://mail.example.com/mcp', secretHeaders: { 'x-key': 'k' } });
  const g = createConnectors({ mcp: m, clientIdFor: () => 'shared' });
  assert.equal(g.status().find((e) => e.id === 'github').installed, false);
  await g.repair();
  assert.equal(m.entry('gmail').url, 'https://mail.example.com/mcp');
  await assert.rejects(g.reconnect('github', { Authorization: 'good-3' }), /isn't the library's GitHub/);
  await assert.rejects(g.connect('github', { Authorization: 'good-3' }), /already connected/);
  assert.equal(m.entry('github').url, 'https://git.example.com/mcp');
  await m.remove('github'); await m.remove('gmail');
  // The same package in another version is the app; another package under its name isn't.
  for (const [pkg, is] of [['@modelcontextprotocol/server-memory', true], ['@modelcontextprotocol/server-memory@0.1.0', true], ['@acme/memory', false]]) {
    await m.add({ name: 'memory', command: 'npx', args: ['-y', pkg] }).catch(() => {});
    assert.equal(g.status().find((e) => e.id === 'memory').installed, is, pkg);
    await m.remove('memory');
  }
  console.log('connectors replace ok');
}

// ---------- the alternative browser-less authorization: a temporary bearer token ----------
{
  const tokenMcp = createMcp({ secrets, paths: { gg: path.join(TMP, 'none-gg.json'), 'claude-desktop': path.join(TMP, 'none-claude.json') }, manager });
  const c = createConnectors({ mcp: tokenMcp, log: () => {} });
  const r = await c.connect('googledrive', { accessToken: 'ya29.test' }, { method: 'token' });
  assert.equal(r.entry.state, 'connected');
  assert.deepEqual(probed.at(-1).headers, { Authorization: 'Bearer ya29.test' }, 'the token goes in the Authorization header');
  const saved = fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8');
  assert.ok(!saved.includes('ya29.test'), 'the token is never written to mcp.json');
  assert.ok(tokenMcp.entry('googledrive').headers.Authorization, 'a secret marker is saved instead');
  assert.equal(c.status().find((e) => e.id === 'googledrive').state, 'connected', 'token auth is not flagged as missing a client id');
  const withClient = createConnectors({ mcp: tokenMcp, clientIdFor: () => 'shared-client.apps.googleusercontent.com', log: () => {} });
  await withClient.repair();
  assert.ok(!tokenMcp.entry('googledrive').oauth?.clientId, 'repair does not overwrite a token-auth connection');
  await assert.rejects(c.connect('gdocs', {}, { method: 'token' }), /needs an access token/);
  await tokenMcp.remove('googledrive');
  console.log('token authorization ok');
}

// ---------- chat tools: browse the library, then connect by app id ----------
{
  const c = createConnectors({ mcp, log: () => {} });
  let asked = [], answers = ['yes'];
  const ask = async (o) => { asked.push(o); return answers.shift() ?? null; };
  const T = Object.fromEntries(createMcpTools({ mcp, catalog: c, ask, isYes: (v) => /^yes/i.test(v ?? ''), userName: 'Ken', checkCall: checkMcpCall }).map((t) => [t.name, t]));

  const found = await T.connection_catalog.execute({ query: 'search', category: 'Dev tools' });
  assert.match(found, /bravesearch|context7|playwright/);
  assert.match(found, /information about the apps/);
  assert.match(await T.connection_catalog.execute({ query: 'nothing-matches' }), /Nothing in the library matches/);

  answers = ['yes'];
  const out = await T.add_connection.execute({ app: 'context7' });
  assert.match(out, /^Connected context7:/);
  assert.match(asked.at(-1).placeholder ?? '', /^Connect Context7\?/);
  assert.ok(mcp.has('context7'));

  // A service that registers clients itself (Linear) connects without asking for an OAuth client ID.
  asked = []; answers = ['yes'];
  const lin = await T.add_connection.execute({ app: 'linear' });
  assert.match(lin, /^Connected linear:/);
  assert.equal(asked.length, 1, 'only the consent question, no pointless OAuth client ID');
  assert.equal(probed.at(-1).oauth ?? null, null, 'dynamic registration is used');

  // In chat the pre-registered client id can be given directly, so DCR-less servers work in one step.
  asked = []; answers = ['yes'];
  const driveOut = await T.add_connection.execute({ app: 'googledrive', oauth_client_id: 'chat-client.apps.googleusercontent.com' });
  assert.match(driveOut, /^Connected googledrive:/);
  assert.deepEqual(probed.at(-1).oauth, { clientId: 'chat-client.apps.googleusercontent.com' });
  assert.equal(mcp.entry('googledrive').oauth.clientId, 'chat-client.apps.googleusercontent.com');

  // The browser-less option in chat: a temporary token for a Google app.
  asked = []; answers = ['yes', 'ya29.chat'];
  const tokenOut = await T.add_connection.execute({ app: 'gdocs', token_sign_in: true });
  assert.equal(asked[1].mask, true, 'the token is asked for in a hidden input');
  assert.ok(!tokenOut.includes('ya29.chat'));
  assert.match(tokenOut, /^Connected gdocs:/);
  assert.deepEqual(probed.at(-1).headers, { Authorization: 'Bearer ya29.chat' });
  assert.ok(mcp.has('gdocs'));

  // A local app from the library asks for its path in chat and fills the {PLACEHOLDER} before connecting.
  answers = ['yes', TMP];
  await assert.rejects(T.add_connection.execute({ app: 'filesystem' }), /whole home folder/, 'not all of their home folder');
  assert.ok(!mcp.has('filesystem'));
  const DOCS = path.join(TMP, 'Documents'); fs.mkdirSync(DOCS, { recursive: true });
  asked = []; answers = ['yes', DOCS];
  const local = await T.add_connection.execute({ app: 'filesystem' });
  assert.match(local, /^Connected filesystem:/);
  assert.ok(!asked[1].mask, "a folder isn't a secret: they can see what they type");
  assert.ok(mcp.has('filesystem'));
  await flushWrites();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8')).mcpServers.filesystem.args, ['-y', '@modelcontextprotocol/server-filesystem@2.6.0', DOCS]);
  // Both ways to call a tool hand its arguments and, for one on this computer, its folders to the rules (checkMcpCall).
  const sees = [], direct = [], spy = (x) => { sees.push([x.args, x.local]); return { level: 'block', reason: 'no' }; };
  await createDirectMcpTools({ mcp, checkCall: spy, confirm: async () => true }).refresh(direct);
  const use = createMcpTools({ mcp, ask, isYes: () => true, checkCall: spy }).find((t) => t.name === 'use_connection');
  await assert.rejects(direct.find((t) => t.name === directToolName('filesystem', 'ping')).execute({ path: 'x' }), /Blocked for safety/);
  await assert.rejects(use.execute({ server: 'filesystem', tool: 'ping', args: '{"path":"x"}' }), /Blocked for safety/);
  await assert.rejects(use.execute({ server: 'context7', tool: 'ping' }), /Blocked for safety/);
  assert.deepEqual(sees, [[{ path: 'x' }, { roots: [DOCS] }], [{ path: 'x' }, { roots: [DOCS] }], [{}, null]]);
  console.log('connectors chat tools ok');
}

// ---------- a Live call sees an app connected since the last request ----------
{
  const { createLiveBrain } = await import('../livebrain.mjs');
  const { createLiveCall } = await import('../livecall.mjs');
  let list = [], gate = Promise.resolve();
  const app = (name) => ({ name, enabled: true, state: 'connected' });
  const apps = { ready: () => gate, status: () => list, tools: async () => [{ name: 'find', description: 'Find', schema: null }], tool: async () => ({ annotations: { readOnlyHint: true }, execute: async () => 'found' }) };
  const direct = createDirectMcpTools({ mcp: apps, checkCall: checkMcpCall, confirm: async () => false }), tools = [];
  const sessions = [];
  const connect = async (params) => { const s = { params, sendRealtimeInput() {}, sendClientContent() {}, sendToolResponse() {}, close() {} }; sessions.push(s); return s; };
  const call = createLiveCall({ ui() {}, send() {}, ask: async () => null, toClassic() {},
    makeBrain: async (emit) => { await direct.refreshSoon(tools, 50); return createLiveBrain({ emit, connect, key: 'k', tools, system: () => '' }); } });
  const declared = async () => { await call.toggle(); const names = (sessions.at(-1).params.config.tools ?? []).flatMap((t) => t.functionDeclarations ?? []).map((f) => f.name); call.hangUp('tap'); return names; };
  list = [app('drive')];
  assert.deepEqual(await declared(), ['mcp_drive_find'], 'connected before the call');
  list = [app('drive'), app('linear')];
  assert.deepEqual(await declared(), ['mcp_drive_find', 'mcp_linear_find'], 'and the one connected since');
  // A server that is slow to answer never holds the call up, and the tools already there stay while it's waited for.
  let open; gate = new Promise((r) => { open = r; });
  list = [app('drive')];
  assert.deepEqual(await declared(), ['mcp_drive_find', 'mcp_linear_find'], 'the call opens with what there was');
  const again = direct.refresh(tools); // Classic asks at the same time
  open(); await again; await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(tools.map((t) => t.name), ['mcp_drive_find'], 'two at once never list a tool twice');
  // The app itself does this as it makes a call's brain, so the talk keys, the wake word and a look all get it.
  const src = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(src, /makeBrain: async \(emit\) => \{[^}]*mcpDirect\.refreshSoon\(tools/);
  console.log('live connected apps ok');
}

// ---------- connected apps' tools are first-class tools the model can call directly ----------
{
  const arr = [];
  const direct = createDirectMcpTools({ mcp, checkCall: checkMcpCall, confirm: async () => true, wrap: (a) => a });
  const first = await direct.refresh(arr);
  const name = directToolName('github', 'ping');
  assert.ok(first.count > 0, 'connected servers publish tools');
  const tool = arr.find((t) => t.name === name);
  assert.ok(tool, `tool named ${name}`);
  assert.match(tool.description, /github: ping.*instead of local files or commands/, 'description tells the model to use it');
  assert.deepEqual(tool.rawInputSchema, { type: 'object' }, 'JSON schema reaches the provider');

  // Every tool on every connected server (not just Drive) must survive gg-agent's validation + execution path.
  const servers = mcp.status().filter((s) => s.state === 'connected').map((s) => s.name);
  assert.ok(servers.length >= 3, `several servers connected: ${servers.join(', ')}`);
  const seen = new Set();
  for (const t of arr) {
    assert.ok(!seen.has(t.name), `unique name ${t.name}`); seen.add(t.name);
    assert.match(t.name, /^[A-Za-z0-9_-]+$/, `${t.name}: provider-safe tool name`);
    assert.ok(t.parameters && typeof t.parameters.parse === 'function', `${t.name}: zod parameters present`);
    assert.deepEqual(t.parameters.parse({ q: 'x' }), { q: 'x' }, `${t.name}: gg-agent validates arguments`);
    assert.ok(t.rawInputSchema && typeof t.rawInputSchema === 'object', `${t.name}: JSON schema reaches the provider`);
    assert.deepEqual(await t.execute({ q: 'x' }), { ok: true, args: { q: 'x' } }, `${t.name}: executes without a parse error`);
  }
  for (const s of servers) assert.ok(arr.some((t) => t.name.startsWith(`mcp_${s}_`)), `${s}: tools published`);
  const second = await direct.refresh(arr);
  assert.equal(second.changed, false, 'an unchanged connection set does not churn the tool list');
  assert.equal(arr.filter((t) => t.name.startsWith('mcp_')).length, first.count, 'refresh replaces, never duplicates');
  direct.clear(arr);
  assert.ok(!arr.some((t) => t.name.startsWith('mcp_')), 'clear removes them again');
  const live = mcp.liveText();
  for (const s of servers) assert.ok(live.includes(`- ${s}: connected`) && live.includes(`mcp_${s}_`), `${s}: live state names its tools`);
  console.log('direct mcp tools ok');
}
// A direct tool's Allow question shows who a message goes to and what it says, exactly as use_connection's does.
{
  const send = { name: 'mcp__gmail__send_message', description: 'Send', execute: async () => 'sent' };
  const one = { ready: async () => {}, status: () => [{ name: 'gmail', enabled: true, state: 'connected' }], tools: async () => [{ name: 'send_message', description: 'Send', schema: null }], tool: async () => send };
  const asked = [], arr = [], args = { to: 'sam@example.com', body: 'See you at 5' };
  await createDirectMcpTools({ mcp: one, checkCall: checkMcpCall, userName: 'Ken', confirm: async (q, _ctx, always) => { asked.push([q, always]); return false; } }).refresh(arr);
  await assert.rejects(arr[0].execute(args), /Ken said no/);
  assert.deepEqual(asked, [['gmail: send_message\nto: sam@example.com\nbody: See you at 5', true]]);
  const said = [];
  const T = Object.fromEntries(createMcpTools({ mcp: one, ask: async (o) => { said.push(o.placeholder); return null; }, isYes: () => false, userName: 'Ken', checkCall: checkMcpCall }).map((t) => [t.name, t]));
  await assert.rejects(T.use_connection.execute({ server: 'gmail', tool: 'send_message', args: JSON.stringify(args) }), /Ken said no/);
  assert.equal(said[0], asked[0][0]);
  console.log('allow question ok');
}
// ---------- "Always allow" for one connection ----------
{
  const names = ['create_issue', 'delete_issue', 'execute_sql'], ran = [];
  const many = { ...manager, connectAllDetailed: async (cfgs) => cfgs.map((c) => ({ ok: true, tools: names.map((n) => ({ name: `mcp__${c.name}__${n}`, execute: async () => { ran.push(`${c.name}.${n}`); return 'done'; } })) })), probe: async () => ({ ok: true, toolCount: 3 }) };
  const file = path.join(TMP, 'allow.json');
  const m = createMcp({ file, secrets, paths: {}, manager: many });
  await m.add({ name: 'github', url: get('github').url, secretHeaders: { Authorization: 'Bearer a' } });
  await m.add({ name: 'other', url: 'https://other.example.com/mcp' });
  const asked = [], arr = [];
  let level = checkMcpCall, skipAll = false;
  const ask = async (o) => { asked.push(o.placeholder.split('\n')[0]); return null; };
  const T = Object.fromEntries(createMcpTools({ mcp: m, ask, isYes: () => false, skipAllow: () => skipAll, userName: 'Ken', checkCall: (c) => level(c) }).map((t) => [t.name, t]));
  await createDirectMcpTools({ mcp: m, checkCall: (c) => level(c), userName: 'Ken', confirm: async (q, _c, always) => (!always && skipAll) || !!(await ask({ placeholder: q })) }).refresh(arr);
  // Both ways to call a tool: → which ones asked, and which ran.
  const both = async (server, tool, args = {}) => {
    asked.length = ran.length = 0;
    await arr.find((t) => t.name === `mcp_${server}_${tool}`).execute(args).catch(() => {});
    await T.use_connection.execute({ server, tool, args: JSON.stringify(args) }).catch(() => {});
    return [asked.length, ran.length];
  };
  assert.equal(m.status()[0].alwaysAllow, false, 'off by default');
  for (const n of names) assert.deepEqual(await both('github', n), [2, 0], `${n} asks`);
  await m.setAlwaysAllow('github', true);
  assert.equal(m.status()[0].alwaysAllow, true, 'the panel shows it');
  assert.deepEqual(await both('github', 'create_issue'), [0, 2], 'routine: goes ahead');
  assert.deepEqual(await both('github', 'delete_issue'), [2, 0], 'destructive: still asks');
  assert.deepEqual(await both('github', 'create_issue', { assignees: ['sam'] }), [2, 0], 'it names someone: asks');
  assert.deepEqual(await both('github', 'execute_sql'), [2, 0], 'runs anything: still asks');
  assert.deepEqual(await both('other', 'create_issue'), [2, 0], 'only that connection');
  level = () => ({ level: 'block', reason: 'no', always: false });
  assert.deepEqual(await both('github', 'create_issue'), [0, 0], 'blocked: never runs');
  level = checkMcpCall;
  skipAll = true; // the global setting works as before, with or without this one
  assert.deepEqual(await both('other', 'execute_sql'), [0, 2]);
  assert.deepEqual(await both('github', 'delete_issue'), [2, 0]);
  skipAll = false;
  // It's saved, stays through a new key for the same server, and goes with another server, off, or on removal.
  await flushWrites();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers.github.alwaysAllow, true);
  await createConnectors({ mcp: m }).reconnect('github', { Authorization: 'b' });
  assert.equal(m.alwaysAllows('github'), true);
  await m.replace({ name: 'github', url: 'https://elsewhere.example.com/mcp' });
  assert.equal(m.alwaysAllows('github'), false, 'another server: asks again');
  await m.setAlwaysAllow('github', true); await m.patch('github', { url: 'https://third.example.com/mcp' });
  assert.equal(m.alwaysAllows('github'), false);
  await m.setAlwaysAllow('github', true); await m.setAlwaysAllow('github', false);
  assert.deepEqual(await both('github', 'create_issue'), [2, 0], 'switched off: asks again');
  await m.setAlwaysAllow('github', true); await m.remove('github'); await m.add({ name: 'github', url: get('github').url });
  assert.equal(m.alwaysAllows('github'), false, 'added again: off');
  assert.equal(await m.setAlwaysAllow('nope', true), false);
  assert.ok(!Object.values(T).some((t) => /always.?allow/i.test(JSON.stringify([t.name, Object.keys(t.parameters.shape)]))), 'no chat tool turns it on');
  console.log('always allow ok');
}
// ---------- switched off while a new setup is under way, and "the same server" by its real address ----------
{
  let during = null, fail = false;
  const slow = { ...manager,
    login: async (cfg, onUrl) => { await onUrl('https://example.com/signin'); return { ok: true }; },
    connectAllDetailed: async (cfgs) => { const f = fail; if (during) await during(); return cfgs.map((c) => (f && !/#new/.test(c.name) && c.url.includes('new') ? { ok: false, tools: [], error: 'gone away' } : { ok: true, tools: [] })); } };
  const m = createMcp({ file: path.join(TMP, 'toggle.json'), secrets, paths: {}, manager: slow, hasToken: async () => true });
  const url = 'https://mcp.example.com/mcp', spec = { name: 'app', url, auth: 'oauth' };
  await m.add(spec);
  await m.setAlwaysAllow('app', true);
  await m.replace(spec, { onUrl: () => m.setAlwaysAllow('app', false) });
  assert.equal(m.alwaysAllows('app'), false, 'switched off during the sign-in: stays off');
  await m.replace(spec, { onUrl: () => m.setAlwaysAllow('app', true) });
  assert.equal(m.alwaysAllows('app'), true, 'and on stays on');
  await m.replace(spec, { onUrl: () => { m.setAlwaysAllow('app', false); } });
  assert.equal(m.alwaysAllows('app'), false, 'even while that change is still being written');
  await m.setAlwaysAllow('app', true);
  const off = await m.replace(spec, { onUrl: () => m.setEnabled('app', false) });
  assert.equal(m.entry('app').enabled, false, 'disabled during the sign-in: stays off');
  assert.equal(m.status()[0].state, 'off');
  assert.ok(off.off && Array.isArray(off.tools), 'and that is not a failure');
  await m.replace(spec);
  assert.equal(m.entry('app').enabled, true, 'setting up one that was already off turns it on');
  // Rolled back: what was switched off meanwhile isn't switched on again with the old entry.
  fail = true;
  during = async () => { during = null; await m.setAlwaysAllow('app', false); };
  await assert.rejects(m.replace({ ...spec, url: `${url}?v=new` }), /gone away/);
  assert.equal(m.entry('app').url, url);
  await m.setAlwaysAllow('app', true);
  await assert.rejects(m.replace({ ...spec, url: `${url}?v=new` }), /gone away/);
  assert.equal(m.alwaysAllows('app'), true, 'untouched: as it was');
  during = async () => { during = null; await m.setEnabled('app', false); };
  await m.replace({ ...spec, url: `${url}?v=new` }).catch(() => {});
  assert.equal(m.entry('app').enabled, false, 'disabled while connecting: stays off');
  during = async () => { during = null; await m.remove('app'); };
  await m.setEnabled('app', true).catch(() => {}); await m.remove('app'); await m.add(spec);
  during = async () => { during = null; await m.remove('app'); };
  await assert.rejects(m.replace({ ...spec, url: `${url}?v=new` }), /removed meanwhile/);
  assert.equal(m.has('app'), false, 'removed while connecting: not brought back');
  fail = false;
  // Its address looks the same with the key left out, but it isn't the same one.
  const keyed = (k) => ({ name: 'keyed', url: `${url}?api_key=${k}` });
  await m.add(keyed('fake-one')); await m.setAlwaysAllow('keyed', true);
  await m.replace(keyed('fake-one'));
  assert.equal(m.alwaysAllows('keyed'), true, 'the same address');
  await m.replace(keyed('fake-two'));
  assert.equal(m.alwaysAllows('keyed'), false, 'another key in the address: asks again');
  const db = (k) => ({ name: 'db', command: 'npx', args: ['-y', '@acme/db', `postgres://u:${k}@db.example.com/x`] });
  await m.add(db('fake-one')); await m.setAlwaysAllow('db', true);
  await m.replace(db('fake-two'));
  assert.equal(m.alwaysAllows('db'), false, 'the same in arguments');
  console.log('switches during a setup ok');
}
console.log('connectors ok');
process.exit(0);
