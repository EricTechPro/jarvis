// The offline voice (pyttsx3.mjs, pyttsx3_tts.py): found only where it really makes sound, checked without blocking, and
// each sentence made in order. A fake pyttsx3 module stands in for the real one, on this computer's own Python if it has
// one. Run: npm test
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Pyttsx3Voice, findPyttsx3, plain, pyttsx3Commands, runPyttsx3 } from '../pyttsx3.mjs';
import { PROVIDERS, createSpeaker } from '../speaker.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = JSON.stringify({ rate: 22050, pcm: Buffer.from([1, 0, 2, 0]).toString('base64') });
const calls = [], dirs = [];
// A fake Python: answer(bin, text) → what it prints, a number (it exits with that), an Error (it can't start), or null (it hangs).
const fake = (answer) => (bin, args, opts) => {
  const child = new EventEmitter();
  const call = { bin, args, opts, killed: false, text: null };
  calls.push(call); dirs.push(path.dirname(args.at(-1)));
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  child.kill = () => { call.killed = true; setImmediate(() => child.emit('close', null)); };
  child.stdin = Object.assign(new EventEmitter(), { end(text) {
    call.text = text;
    setImmediate(() => {
      const a = answer(bin, text);
      if (a === null) return;
      if (a instanceof Error) { child.emit('error', a); return; }
      if (typeof a === 'number') { child.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })); child.stderr.emit('data', Buffer.from('Traceback (most recent call last):\n  line 1\nModuleNotFoundError: No module named \'pyttsx3\'\n')); child.emit('close', a); return; }
      child.stdout.emit('data', Buffer.from(a)); child.emit('close', 0);
    });
  } });
  return child;
};

// Voice cues and markdown aren't read out.
assert.equal(plain('[warm] **Hello**, `Sir`!'), 'Hello, Sir!');
assert.equal(plain('[sighing]'), '');

{ // Which Python: JARVIS_PYTHON is tried first, like any other, and a Mac has none (pyttsx3 writes AIFF there).
  assert.deepEqual(pyttsx3Commands({ platform: 'win32', env: {} }), ['python', 'py', 'python3']);
  assert.deepEqual(pyttsx3Commands({ platform: 'linux', env: { JARVIS_PYTHON: '/opt/py/bin/python' } }), ['/opt/py/bin/python', 'python3', 'python']);
  assert.deepEqual(pyttsx3Commands({ platform: 'darwin', env: { JARVIS_PYTHON: 'x' } }), []);
}

{ // Found: the first that makes sound. One without Python, without pyttsx3, that hangs, or makes nothing is passed over.
  const answers = { a: Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }), b: 1, c: null, d: JSON.stringify({ rate: 22050, pcm: '' }), e: 'not json', f: ok, g: ok };
  const find = findPyttsx3({ commands: Object.keys(answers), spawnImpl: fake((bin) => answers[bin]), timeoutMs: 40 });
  let ticks = 0;
  const t = setInterval(() => ticks++, 5);
  assert.equal(await find, 'f');
  clearInterval(t);
  assert.ok(ticks >= 3, 'nothing else waits while it looks');
  assert.deepEqual(calls.map((c) => c.bin), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.equal(calls[2].killed, true, 'a hung Python is stopped');
  assert.equal(await findPyttsx3({ commands: ['b'], spawnImpl: fake(() => 1) }), null);
  assert.equal(await findPyttsx3({ commands: [] }), null);
}

{ // The words go in on stdin, never in the command, with no shell; the sound file's folder goes, however it ends.
  calls.length = 0;
  const words = '"; rm -rf ~ $(whoami) `id` & calc.exe';
  const r = await runPyttsx3(words, { bin: 'python3', spawnImpl: fake(() => ok) }).promise;
  assert.deepEqual([r.rate, [...r.pcm]], [22050, [1, 0, 2, 0]]);
  assert.equal(calls[0].text, words);
  assert.equal(calls[0].args.some((a) => a.includes('whoami')), false);
  assert.ok(!calls[0].opts.shell);
  await assert.rejects(runPyttsx3('x', { bin: 'p', spawnImpl: fake(() => 1) }).promise, /^Error: ModuleNotFoundError: No module named 'pyttsx3'$/);
  await assert.rejects(runPyttsx3('x', { bin: 'p', spawnImpl: fake(() => null), timeoutMs: 20 }).promise, /took too long/);
  await assert.rejects(runPyttsx3('x', { bin: 'p', spawnImpl: () => { throw new Error('EACCES'); } }).promise, /EACCES/);
  const stopped = runPyttsx3('x', { bin: 'p', spawnImpl: fake(() => null) });
  await wait(10); stopped.abort();
  await assert.rejects(stopped.promise);
  await wait(20);
  assert.equal(calls.at(-1).killed, true);
  assert.deepEqual(dirs.filter((d) => fs.existsSync(d)), []);
}

{ // Sentences are made one at a time, in order, each with its own rate; abort drops the rest.
  const said = [], audio = [];
  let ended = 0;
  const run = (text) => { said.push(text); return { promise: wait(5).then(() => ({ rate: 16000 + said.length, pcm: new Uint8Array(2) })), abort() { said.push('stopped'); } }; };
  const v = new Pyttsx3Voice({ key: 'python3', run, onAudio: (pcm, rate) => audio.push(rate), onEnd: () => ended++, onError: assert.fail }).open();
  v.say('[warm] One.'); v.say('[sighing]'); v.say('Two.'); v.end();
  assert.deepEqual(said, ['One.']);
  await wait(40);
  assert.deepEqual([said, audio, ended], [['One.', 'Two.'], [16001, 16002], 1]);
  said.length = 0;
  const w = new Pyttsx3Voice({ key: 'python3', run, onAudio: assert.fail, onEnd: assert.fail, onError: assert.fail }).open();
  w.say('One.'); w.say('Two.'); w.abort();
  await wait(30);
  assert.deepEqual(said, ['One.', 'stopped']);
}

{ // In the speaker: its Python is the "key"; the audio keeps its own rate; no beats are made ahead; a failure is told once.
  const out = [], problems = [], spoken = [];
  let bad = false;
  class V extends Pyttsx3Voice { constructor(o) { super({ ...o, run: (text) => { spoken.push([o.key, text]); return { promise: bad ? Promise.reject(new Error('no audio device')) : Promise.resolve({ rate: 11025, pcm: new Uint8Array(2) }), abort() {} }; } }); } }
  const s = createSpeaker({ emit: (m) => out.push(m), onProblem: (p) => problems.push(p), providers: { pyttsx3: { ...PROVIDERS.pyttsx3, Voice: V, warmDelay: 0 } } });
  s.setProvider('pyttsx3');
  assert.equal(s.on, false);
  assert.equal(s.start(), null, 'nothing speaks until a Python is found');
  s.setKey('python3');
  assert.equal(s.on, true);
  await wait(20);
  assert.deepEqual(spoken, []);
  const r = s.start(); r.say('Hi.'); r.end();
  await wait(20);
  assert.deepEqual(spoken, [['python3', 'Hi.']]);
  assert.equal(out.find((m) => m.pcm).rate, 11025);
  bad = true;
  const f = s.start(); f.say('Hi.'); f.end();
  await wait(20);
  assert.deepEqual(problems, ['no audio device']);
  assert.deepEqual(out.at(-1), { kind: 'speech', id: f.id, end: true });
}

// The helper itself, on a real Python with a made-up pyttsx3: the right voice is picked, stereo becomes mono.
let py = null;
for (const bin of ['python3', 'python']) { try { execFileSync(bin, ['--version'], { stdio: 'ignore', timeout: 5000 }); py = bin; break; } catch { /* the next */ } }
if (!py) console.log('pyttsx3 helper: skipped (no Python here)');
else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-py-'));
  fs.writeFileSync(path.join(dir, 'pyttsx3.py'), `import json, os, struct, wave
class V:
    def __init__(self, id, name): self.id, self.name, self.languages = id, name, []
class E:
    def __init__(self): self.p = {}
    def getProperty(self, k): return [V('1', 'Zira (Female)'), V('2', 'Denmark'), V('3', 'Microsoft George')]
    def setProperty(self, k, v): self.p[k] = v
    def save_to_file(self, text, file): self.job = (text, file)
    def runAndWait(self):
        text, file = self.job
        open(os.environ['FAKE_OUT'], 'w', encoding='utf-8').write(json.dumps([text, self.p['voice']]))
        with wave.open(file, 'wb') as w:
            w.setnchannels(2); w.setsampwidth(2); w.setframerate(8000); w.writeframes(struct.pack('<4h', 100, 300, -5, -7))
    def stop(self): pass
def init(*a): return E()
`);
  const env = { ...process.env, PYTHONPATH: dir, FAKE_OUT: path.join(dir, 'said.json') };
  const spawnImpl = (bin, args, o) => spawn(bin, args, { ...o, env: { ...env, ...(o.env?.PYTHONUTF8 ? { PYTHONUTF8: '1' } : {}) } });
  const r = await runPyttsx3('Olá, "señor" ✓', { bin: py, spawnImpl }).promise;
  assert.equal(r.rate, 8000);
  assert.deepEqual([...new Int16Array(r.pcm.slice().buffer)], [200, -6]);
  assert.deepEqual(JSON.parse(fs.readFileSync(env.FAKE_OUT, 'utf8')), ['Olá, "señor" ✓', '3']);
  assert.equal(await findPyttsx3({ commands: ['no-such-python', py], spawnImpl }), py);
  fs.rmSync(dir, { recursive: true, force: true });
}

{ // The app: offered only where it's found, never the fallback, no blocking checks, and the helper ships beside the bundle.
  const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const app = src('sidekick.mjs'), panel = src('../../panel/panel.js'), guide = src('../../onboarding/onboarding.js');
  assert.match(app, /const tts = \(\) => TTS\[config\.tts\] \?\? TTS\.fish;/);
  assert.match(app, /if \(TTS\[id\]\.noKey && !\(await offlinePython\(\)\)\)/);
  assert.match(panel, /x !== 'pyttsx3' \|\| state\.pyttsx3Key \|\| tts === x/);
  assert.match(guide, /id !== 'pyttsx3' \|\| state\?\.pyttsx3Key \|\| replies\.tts\(\) === id/);
  assert.match(src('bundle.sh'), /cp pyttsx3_tts\.py dist\//);
  assert.doesNotMatch(src('pyttsx3.mjs'), /spawnSync|execSync|shell: true|exec\(/);
}
console.log('pyttsx3 tests: passed');
