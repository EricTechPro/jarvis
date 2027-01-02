// Voice model download (Windows voice): resume, checksum, ready marker. Uses a local server, never the real model.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { MODEL, downloadModel, downloadProblem, isReady, totalBytes, helperModel } from '../voicemodel.mjs';

// Until a published mirror passes verification, existing installs and new downloads use these pins.
assert.equal(MODEL.id, 'parakeet-tdt-0.6b-v3-int8');
assert.equal(MODEL.mirror, undefined);
assert.equal(MODEL.base, 'https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/96a516af41686ac16739edcdf3f3292d8cab5789/');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-model-test-'));
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const A = Buffer.alloc(300_000, 7), B = Buffer.from('hello vocab\n');
const files = { 'enc.onnx': A, 'vocab.txt': B };
let requests = [], cutAfter = null, corrupt = false;
const server = http.createServer((req, res) => {
  const body = files[req.url.slice(1)];
  requests.push({ url: req.url, range: req.headers.range });
  if (!body) { res.writeHead(404).end(); return; }
  const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
  const slice = body.subarray(from);
  res.writeHead(from ? 206 : 200, { 'content-length': slice.length });
  if (cutAfter != null) { res.write(slice.subarray(0, cutAfter), () => setTimeout(() => res.destroy(), 30)); cutAfter = null; return; }
  res.end(corrupt ? Buffer.alloc(slice.length, 1) : slice);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const model = {
  id: 'test-model',
  base: `http://127.0.0.1:${server.address().port}/`,
  files: Object.entries(files).map(([name, b]) => ({ name, size: b.length, sha256: sha(b) })),
};
const opts = { model, retryDelay: 1 };

// A first try that drops mid-file resumes with a Range request, then everything verifies.
const dir = path.join(TMP, 'a');
assert.equal(isReady(dir, model), false);
cutAfter = 100_000;
const seen = [];
await downloadModel(dir, { ...opts, onProgress: (p) => seen.push(p) });
assert.equal(isReady(dir, model), true);
assert.deepEqual(fs.readFileSync(path.join(dir, 'enc.onnx')), A);
// Up to the 100 000 bytes sent: the cut resets the socket, and on a busy machine the last bytes may never be read.
const resumedAt = requests.map((r) => r.url === '/enc.onnx' && Number(/^bytes=(\d+)-$/.exec(r.range ?? '')?.[1])).find((n) => n > 0);
assert.ok(resumedAt > 0 && resumedAt <= 100_000, `resumed from where it stopped (${resumedAt})`);
assert.deepEqual(seen.at(-1), { done: totalBytes(model), total: totalBytes(model) });
assert.ok(seen.every((p) => p.done <= p.total), 'progress never overshoots');
assert.equal(fs.readdirSync(dir).some((f) => f.endsWith('.part')), false, 'no leftovers');

// Already there: verified from disk, nothing fetched.
requests = [];
await downloadModel(dir, opts);
assert.equal(requests.length, 0);

// A checked mirror can serve the same pins if the upstream revision disappears.
const mirror = 'https://mirror.invalid/pinned/';
const mirrored = { ...model, mirror };
for (const failure of ['missing', 'offline', 'corrupt', 'interrupted']) {
  const stage = path.join(TMP, failure);
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push(url);
    if (url.startsWith(model.base)) return fetch(url, options);
    if (failure === 'offline') throw new TypeError('offline');
    if (failure === 'missing') return new Response(null, { status: 404 });
    const bytes = files[url.slice(mirror.length)];
    return new Response(failure === 'corrupt' ? Buffer.alloc(bytes.length) : bytes.subarray(0, 5));
  };
  requests = [];
  await downloadModel(stage, { model: mirrored, fetchImpl, retries: 0 });
  assert.equal(calls[0], mirror + 'enc.onnx');
  assert.equal(calls[1], model.base + 'enc.onnx');
  if (failure === 'interrupted') assert.equal(requests[0].range, 'bytes=5-');
  assert.equal(isReady(stage, model), true);
  calls.length = 0;
  await downloadModel(stage, { model: mirrored, fetchImpl });
  assert.equal(calls.length, 0);
}

// With upstream unavailable, the mirror alone must supply every verified byte.
const mirrorOnly = path.join(TMP, 'mirror-only');
let interrupted = false;
await downloadModel(mirrorOnly, { ...opts, model: mirrored, fetchImpl: async (url, { headers }) => {
  if (!url.startsWith(mirror)) return new Response(null, { status: 410 });
  if (!interrupted) {
    interrupted = true;
    return new Response(A.subarray(0, 5));
  }
  if (url.endsWith('enc.onnx')) {
    assert.equal(headers.Range, 'bytes=5-');
    return new Response(A.subarray(5), { status: 206 });
  }
  return new Response(B);
} });
assert.equal(isReady(mirrorOnly, model), true);

const invalid = path.join(TMP, 'invalid');
await assert.rejects(downloadModel(invalid, { model: mirrored, retries: 0,
  fetchImpl: async () => new Response(Buffer.alloc(A.length)),
}), { code: 'checksum' });
assert.equal(isReady(invalid, model), false);

// A part file left by a quit app is picked up.
const dir2 = path.join(TMP, 'b');
fs.mkdirSync(dir2);
fs.writeFileSync(path.join(dir2, 'enc.onnx.part'), A.subarray(0, 250_000));
requests = [];
await downloadModel(dir2, opts);
assert.equal(isReady(dir2, model), true);
assert.equal(requests.find((r) => r.url === '/enc.onnx').range, 'bytes=250000-');

// Bad bytes never become a ready model.
const dir3 = path.join(TMP, 'c');
corrupt = true;
await assert.rejects(downloadModel(dir3, { ...opts, retries: 0 }), (e) => e.code === 'checksum');
assert.equal(isReady(dir3, model), false);
assert.equal(fs.existsSync(path.join(dir3, 'enc.onnx')), false);
corrupt = false;

// A wrong id in the marker or a truncated file means not ready.
fs.writeFileSync(path.join(dir2, 'ready.json'), JSON.stringify({ id: 'other' }));
assert.equal(isReady(dir2, model), false);
await downloadModel(dir2, opts);
fs.truncateSync(path.join(dir2, 'vocab.txt'), 3);
assert.equal(isReady(dir2, model), false);

// Stopping reports 'aborted'.
const ac = new AbortController(); ac.abort();
await assert.rejects(downloadModel(path.join(TMP, 'd'), { ...opts, signal: ac.signal }), (e) => e.code === 'aborted');

// The server answered, but not with the file: that's the server, never "check your internet" (#84).
const failing = async (over) => { try { await downloadModel(fs.mkdtempSync(path.join(TMP, 'f-')), { ...opts, retries: 1, ...over }); } catch (e) { return e; } assert.fail('should have failed'); };
requests = [];
const gone = await failing({ model: { ...model, files: [{ name: 'missing.bin', size: 5, sha256: 'x' }] } });
assert.deepEqual([gone.code, gone.status], ['http', 404]);
assert.equal(requests.length, 1, "a missing file isn't asked for again");
assert.match(downloadProblem(gone), /missing/);
let asked = 0;
const down = await failing({ fetchImpl: async () => { asked++; return new Response('', { status: 503 }); } });
assert.deepEqual([down.code, down.status, asked], ['http', 503, 2], 'a server having trouble is tried again');
assert.match(downloadProblem(down), /HTTP 503/);
for (const e of [gone, down]) assert.doesNotMatch(downloadProblem(e), /internet/i);
// No answer at all is still the internet; the others keep their own words.
const offline = await failing({ fetchImpl: async () => { throw new TypeError('fetch failed'); } });
assert.equal(offline.code, 'network');
assert.equal(downloadProblem(offline), 'Download failed. Check your internet.');
assert.match(downloadProblem({ code: 'disk' }), /^Not enough disk space/);
assert.match(downloadProblem({ code: 'checksum' }), /damaged/);
assert.match(fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8'), /voiceModel\.error = downloadProblem\(e\);/);

// A voice helper that started before the model was there (Live needs none) reads no speech until it starts again: it's
// restarted once the model is ready, but never in the middle of a call.
const helper = helperModel();
assert.equal(helper.restart({ enabled: true, ready: false }), false, 'started without the model');
assert.equal(helper.restart({ enabled: true, ready: false }), false, 'still downloading');
assert.equal(helper.restart({ enabled: true, ready: true, inCall: true }), false, 'a call is open: later');
assert.equal(helper.waiting, true);
assert.equal(helper.restart({ enabled: true, ready: true, inCall: false }), true, 'the call is over');
assert.equal(helper.restart({ enabled: true, ready: true }), false, 'once');
assert.equal(helper.waiting, false);
helper.restart({ enabled: true, ready: false });
assert.equal(helper.restart({ enabled: false, ready: false }), false, 'switched off: the helper is stopped');
assert.equal(helper.restart({ enabled: true, ready: true }), false, 'and starts with the model next time');
{
  const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(side, /if \(helperStart\.restart\(\{ enabled, ready: voiceReady\(\), inCall: liveCall\.open \}\)\) send\(\{ type: 'voice_config', enabled: false \}\);/);
  assert.match(side, /onClosed: \(why\) => \{ if \(why !== 'quit' && helperStart\.waiting\) voiceConfig\(\); \}/);
}

server.close();
console.log('voice model download tests: passed');
