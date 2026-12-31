// ElevenLabs as the voice (elevenlabs.mjs), against a fake server on this computer: no real key, nothing sent out.
// First the voice itself, then the real sidekick.mjs with its calls to api.elevenlabs.io sent to that server. Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ELEVEN_API, ELEVEN_CHOICES, ELEVEN_MODEL, ELEVEN_MODELS, ELEVEN_RATE, ElevenVoice, elevenAccount, elevenProblem } from '../elevenlabs.mjs';
import { createSpeaker, voiceProblemText } from '../speaker.mjs';

const KEY = `sk_${'0123456789abcdef'.repeat(3)}`; // made up
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 15000) => { for (const t0 = Date.now(); ;) { const v = f(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`timed out: ${what}`); await wait(10); } };
const detail = (code, message = 'why') => JSON.stringify({ detail: { type: 'x', code, message, status: code } });

// The server. speak(req, res) answers one text-to-speech request; voices: the pages of GET /v2/voices.
const calls = [];
let speak, voices, deny;
const pcm = (req, res) => { res.writeHead(200, { 'content-type': 'audio/pcm' }); res.end(Buffer.from([1, 0, 2, 0])); };
const reset = () => { calls.length = 0; speak = pcm; deny = null; voices = [[{ voice_id: 'v1', name: 'Ann', category: 'cloned' }, { voice_id: 'v2', name: 'Bo', category: 'premade' }]]; };
reset();
const server = http.createServer(async (req, res) => {
  let body = '';
  for await (const d of req) body += d;
  const url = new URL(req.url, 'http://x'), call = { method: req.method, path: url.pathname, q: url.searchParams, key: req.headers['xi-api-key'], body: body ? JSON.parse(body) : null };
  calls.push(call);
  const no = (status, code) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(detail(code)); };
  if (call.key !== KEY) return no(401, 'invalid_api_key');
  if (url.pathname === '/v2/voices') {
    if (deny) return no(...deny);
    const i = Number(url.searchParams.get('next_page_token') ?? 0), more = i + 1 < voices.length;
    return res.end(JSON.stringify({ voices: voices[i], has_more: more, next_page_token: more ? String(i + 1) : null, total_count: 0 }));
  }
  if (/^\/v1\/text-to-speech\/[^/]+\/stream$/.test(url.pathname)) return speak(call, res);
  no(404, 'not_found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const said = () => calls.filter((c) => c.path.startsWith('/v1/text-to-speech/'));

// The choices: Flash unless they pick; the pricier one falls back to it.
assert.equal(ELEVEN_API, 'https://api.elevenlabs.io');
assert.equal(ELEVEN_MODEL, 'eleven_flash_v2_5');
assert.equal(ELEVEN_MODELS.at(-1), ELEVEN_MODEL);
assert.deepEqual(ELEVEN_CHOICES.map((c) => c.id).sort(), [...ELEVEN_MODELS].sort());

const voice = (opts = {}) => {
  const got = { audio: [], ended: 0, errors: [] };
  const v = new ElevenVoice({ key: KEY, voice: 'v1', base, onAudio: (a) => got.audio.push(...a), onEnd: () => got.ended++, onError: (e) => got.errors.push(e), ...opts });
  return { v, got };
};

{ // A sentence is one streaming request for raw PCM a free plan can have; cues are never sent; order is kept.
  const first = [];
  speak = (c, res) => { if (c.body.text === 'One.') first.push(res); else pcm(c, res); };
  const { v, got } = voice();
  v.open().say('[warm] One.'); v.say('Two, [chuckling] ha.'); v.say('[sighing]'); v.end();
  await until(() => said().length === 2, 'both requests');
  const c = said().find((x) => x.body.text === 'One.');
  assert.equal(c.method, 'POST');
  assert.equal(c.path, '/v1/text-to-speech/v1/stream');
  assert.equal(c.q.get('output_format'), `pcm_${ELEVEN_RATE}`);
  assert.equal(c.key, KEY);
  assert.deepEqual(c.body, { text: 'One.', model_id: ELEVEN_MODEL });
  assert.deepEqual(said().find((x) => x.body.text !== 'One.').body, { text: 'Two, ha.', model_id: ELEVEN_MODEL, previous_text: 'One.' }, 'what came before, so it carries on in the same tone');
  await wait(30);
  assert.deepEqual(got.audio, [], 'the second waits for the first');
  first[0].writeHead(200); first[0].write(Buffer.from([9]));
  await wait(30);
  assert.deepEqual(got.audio, [], 'half a sample is held');
  first[0].write(Buffer.from([8, 7]));
  await until(() => got.audio.length === 2, 'streamed before the request is over');
  first[0].end(Buffer.from([6]));
  await until(() => got.ended, 'the end');
  assert.deepEqual(got.audio, [9, 8, 7, 6, 1, 0, 2, 0]);
  assert.equal(got.errors.length, 0);
}

{ // Two at a time at most (what a free plan allows), and stopping drops the rest.
  reset();
  let open = 0, most = 0, gone = 0;
  speak = (c, res) => { most = Math.max(most, ++open); res.on('close', () => { open--; if (!res.writableEnded) gone++; }); };
  const { v, got } = voice();
  for (let i = 0; i < 5; i++) v.say(`Line ${i}.`);
  await until(() => said().length === 2, 'two'); await wait(40);
  assert.equal(most, 2);
  v.abort();
  await until(() => gone === 2, 'the requests are dropped');
  assert.deepEqual([got.ended, got.errors.length, said().length], [0, 0, 2]);
}

{ // Each failure in words they can act on, with its code and status; never the key.
  reset();
  const cases = [
    [401, detail('invalid_api_key'), 'key', /didn't accept the key/],
    [401, detail('quota_exceeded'), 'credit', /credits/],
    [402, detail('insufficient_credits'), 'credit', /credits/],
    [403, detail('subscription_required'), 'plan', /plan/],
    [401, detail('missing_permissions'), 'permission', /Text to Speech/],
    [403, detail('insufficient_permissions'), 'permission', /Text to Speech/],
    [404, detail('voice_not_found'), 'voice', /Pick another/],
    [429, detail('concurrent_limit_exceeded'), 'busy', /rate limiting/],
    [422, JSON.stringify({ detail: [{ loc: ['body', 'text'], msg: 'too long', type: 'x' }] }), 'error', /too long/],
    [500, '<html>', 'error', /error 500/],
  ];
  for (const [status, body, reason, words] of cases) {
    speak = (c, res) => { res.writeHead(status); res.end(body); };
    const { v, got } = voice();
    v.say('Hi.'); v.end();
    const e = await until(() => got.errors[0], `${status} ${reason}`);
    assert.deepEqual([e.status, e.reason, e.heard], [status, reason, false]);
    assert.match(e.message, words);
    assert.equal(e.message.includes(KEY), false);
    assert.equal(got.ended, 0);
  }
  assert.equal(elevenProblem(400, detail('x', `bad ${KEY}`)).message.includes(KEY), false, 'a message that repeats the key');
  // No voice picked: said without asking the server.
  calls.length = 0;
  const none = voice({ voice: null });
  none.v.say('Hi.');
  assert.equal((await until(() => none.got.errors[0], 'no voice')).reason, 'voice');
  assert.equal(calls.length, 0);
  // Silence, an empty answer, and nobody there.
  speak = () => {};
  const slow = voice({ audioTimeout: 40 });
  slow.v.say('Hi.');
  assert.match((await until(() => slow.got.errors[0], 'timeout')).message, /stopped sending audio/);
  speak = (c, res) => res.end();
  const empty = voice();
  empty.v.say('Hi.');
  assert.match((await until(() => empty.got.errors[0], 'empty')).message, /no audio/);
  const off = voice({ base: 'http://127.0.0.1:1' });
  off.v.say('Hi.');
  assert.match((await until(() => off.got.errors[0], 'offline')).message, /Couldn't reach ElevenLabs/);
  assert.equal(voiceProblemText('ElevenLabs: too long', 'ElevenLabs'), "My voice isn't working right now: too long. Replies are text for now.");
}

{ // The key check reads the voices, every page of them.
  reset();
  voices = [[{ voice_id: 'a', name: 'Ann' }], [{ voice_id: 'b', name: '' }, { voice_id: '../x', name: 'odd' }, { name: 'no id' }]];
  assert.deepEqual(await elevenAccount(KEY, { base }), { ok: true, credit: null, voices: [{ id: 'a', name: 'Ann' }, { id: 'b', name: 'b' }] });
  assert.deepEqual(calls.map((c) => [c.q.get('page_size'), c.q.get('next_page_token')]), [['100', null], ['100', '1']]);
  assert.deepEqual(await elevenAccount('sk_wrong', { base }), { ok: false, reason: 'key' });
  deny = [401, 'missing_permissions'];
  const p = await elevenAccount(KEY, { base });
  assert.deepEqual([p.ok, p.reason], [false, 'permission'], 'a good key that may not list voices is not a wrong key');
  assert.match(p.message, /Voices/);
  deny = [500, 'x'];
  assert.deepEqual(await elevenAccount(KEY, { base }), { ok: false, reason: 'network' });
  assert.deepEqual(await elevenAccount(KEY, { base: 'http://127.0.0.1:1' }), { ok: false, reason: 'network' });
  reset(); voices = [[]];
  assert.equal((await elevenAccount(KEY, { base })).reason, 'voices');
}

{ // In the speaker: its rate goes out with the audio, the voices are handed on, and the pricier model falls back to Flash.
  reset();
  const sent = [], lists = [], problems = [];
  class Local extends ElevenVoice { constructor(o) { super({ ...o, base }); } }
  const eleven = { id: 'elevenlabs', name: 'ElevenLabs', Voice: Local, account: (k) => elevenAccount(k, { base }), models: ELEVEN_MODELS, pick: ELEVEN_MODEL, freeModel: null, rate: ELEVEN_RATE, defaultVoice: null, warmDelay: 60_000 };
  const s = createSpeaker({ emit: (m) => sent.push(m), providers: { elevenlabs: eleven }, onVoices: (v) => lists.push(v), onProblem: (w) => problems.push(w) });
  s.setProvider('elevenlabs'); s.setVoice('v2'); s.setModel('eleven_multilingual_v2'); s.setKey(KEY);
  await until(() => lists.length, 'the voices');
  assert.deepEqual(lists[0].map((v) => v.id), ['v1', 'v2']);
  speak = (c, res) => { if (c.body.model_id === ELEVEN_MODEL) return pcm(c, res); res.writeHead(500); res.end(); };
  const r = s.start(); r.say('Hi.'); r.end();
  await until(() => sent.some((m) => m.end), 'the reply');
  assert.deepEqual(said().map((c) => [c.path.split('/')[3], c.body.model_id]), [['v2', 'eleven_multilingual_v2'], ['v2', ELEVEN_MODEL]]);
  assert.equal(sent.find((m) => m.pcm).rate, ELEVEN_RATE);
  assert.deepEqual(problems, []);
  // The key stops working: that's what is said.
  speak = (c, res) => { res.writeHead(401); res.end(detail('invalid_api_key')); };
  s.setProvider('gemini'); s.setProvider('elevenlabs'); s.setVoice('v1');
  s.setKey('sk_wrong');
  const bad = s.start(); bad.say('Hi.'); bad.end();
  await until(() => problems.length, 'the problem');
  assert.deepEqual(problems, ['key']);
  s.setKey(null);
}

if (process.platform !== 'win32') { // The app itself (as on a Mac, where a test's keys go in a file): a wrong key is refused, a good one saved and used, a voice and a model picked, the key removed.
  reset();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-eleven-')), data = path.join(home, 'data');
  const file = path.join(data, 'Jarvis', 'Data', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ onboarded: true, setupVersion: 99, voice: true }));
  // Its requests to ElevenLabs go to the fake server, and to anything else nowhere. macOS: with no helper, keys are in the test file.
  const hook = path.join(home, 'hook.mjs');
  fs.writeFileSync(hook, `const real = globalThis.fetch; Object.defineProperty(process, 'platform', { value: 'darwin' });
globalThis.fetch = (u, o) => (String(u).startsWith('${ELEVEN_API}/') ? real(String(u).replace('${ELEVEN_API}', '${base}'), o) : String(u).startsWith('http://127.0.0.1') ? real(u, o) : Promise.reject(new TypeError('fetch failed')));`);
  const env = { ...process.env, HOME: home, USERPROFILE: home, JARVIS_DATA_DIR: data };
  for (const k of Object.keys(env)) if (/_API_KEY$|^JARVIS_HANDS$|^JARVIS_AGENT$/.test(k)) delete env[k];
  const child = spawn(process.execPath, ['--import', pathToFileURL(hook).href, fileURLToPath(new URL('../sidekick.mjs', import.meta.url))], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const out = [];
  let buf = '', err = '';
  child.stderr.on('data', (d) => { err += d; });
  child.stdout.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) try { out.push(JSON.parse(buf.slice(0, i))); } catch {} });
  const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
  const next = (pred, what, from = 0) => until(() => out.slice(from).find(pred), `${what}\n${err}`);
  const state = async (pred, what) => { const from = out.length; send({ type: 'panel_open' }); return (await next((m) => m.type === 'panel' && m.msg?.kind === 'state' && pred(m.msg.state), what, from)).msg.state; };
  const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const secrets = () => { try { return JSON.parse(fs.readFileSync(path.join(data, 'Jarvis', 'Data', 'test-secrets.json'), 'utf8')); } catch { return {}; } };
  try {
    await next((m) => m.type === 'menu', 'start');
    await state(() => true, 'the panel');
    let from = out.length;
    send({ type: 'panel_elevenlabskey', key: 'sk_wrong_key' });
    await next((m) => m.msg?.kind === 'note' && m.msg.bad && /That key didn't work/.test(m.msg.text), 'the refusal', from);
    assert.equal(saved().tts ?? 'fish', 'fish');
    assert.equal(secrets().elevenlabs, undefined);

    from = out.length;
    send({ type: 'panel_elevenlabskey', key: KEY });
    await next((m) => m.msg?.kind === 'note' && /ElevenLabs key saved/.test(m.msg.text), 'saved', from);
    await next((m) => m.msg?.kind === 'speech' && m.msg.pcm, 'its voice', from);
    assert.equal(secrets().elevenlabs, KEY);
    assert.equal(fs.readFileSync(file, 'utf8').includes(KEY), false, 'the key is not in the settings');
    let s = await state((x) => x.elevenVoices?.length, 'the voices');
    assert.deepEqual([s.tts, s.elevenlabsKey, s.replies, s.elevenVoice, s.elevenModel], ['elevenlabs', true, 'voice', 'v1', ELEVEN_MODEL]);
    assert.deepEqual(s.elevenVoices, [{ id: 'v1', name: 'Ann' }, { id: 'v2', name: 'Bo' }]);

    send({ type: 'menu', id: 'elevenvoice:v2' });
    await until(() => said().some((c) => c.path.includes('/v2/stream')), 'the new voice');
    send({ type: 'menu', id: 'elevenvoice:nobody' });
    send({ type: 'menu', id: 'elevenmodel:eleven_multilingual_v2' });
    s = await state((x) => x.elevenModel === 'eleven_multilingual_v2', 'the model');
    assert.equal(s.elevenVoice, 'v2');
    await until(() => saved().elevenVoices?.jarvis === 'v2', 'the voice in the settings file'); // written a moment after the panel hears
    assert.deepEqual(saved().elevenVoices, { jarvis: 'v2' });

    // Setup's reply step shows the same.
    from = out.length;
    send({ type: 'ob_hello' });
    const ob = (await next((m) => m.type === 'onboard' && m.msg?.kind === 'state', 'setup', from)).msg;
    assert.deepEqual([ob.tts, ob.elevenlabsKey, ob.elevenVoice, ob.elevenVoices.length], ['elevenlabs', true, 'v2', 2]);
    send({ type: 'ob_closed' });

    send({ type: 'menu', id: 'elevenlabskey_remove' });
    s = await state((x) => !x.elevenlabsKey, 'the key gone');
    assert.equal(s.replies, 'text');
    assert.equal(secrets().elevenlabs, undefined);
    const logs = fs.readdirSync(path.join(data, 'Jarvis', 'Data', 'logs')).map((f) => fs.readFileSync(path.join(data, 'Jarvis', 'Data', 'logs', f), 'utf8')).join('');
    assert.equal((logs + err).includes(KEY), false, 'nor in the logs');
  } finally {
    child.stdin.end(); child.kill();
    await new Promise((r) => (child.exitCode != null || child.signalCode ? r() : child.once('exit', r)));
    fs.rmSync(home, { recursive: true, force: true });
  }
}
{ // The Speaking page and setup's reply step offer it, with its key field, voices and models.
  const src = (p) => fs.readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'), panel = src('panel/panel.js'), guide = src('onboarding/onboarding.js');
  assert.match(panel, /const TTS_NAMES = \{[^}]*elevenlabs: 'ElevenLabs'/);
  assert.match(panel, /act\(`elevenvoice:\$\{e\.target\.value\}`\)/);
  assert.match(panel, /act\(`elevenmodel:\$\{x\}`\)/);
  assert.match(guide, /elevenlabs: \{ name: 'ElevenLabs',[^}]*send: 'ob_elevenlabskey' \}/);
  assert.match(guide, /send\(\{ type: 'ob_elevenvoice', voice: v \}\)/);
  assert.match(fs.readFileSync(new URL('../../../../PRIVACY.md', import.meta.url), 'utf8'), /\*\*ElevenLabs\*\*, whichever you pick/);
}
server.close(); server.closeAllConnections();
console.log('elevenlabs tests: passed');
