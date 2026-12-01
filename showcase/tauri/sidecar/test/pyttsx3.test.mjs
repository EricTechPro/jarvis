import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Pyttsx3Voice, PYTTSX3_DEFAULT_VOICE, PYTTSX3_MODEL, plain, pyttsx3Account, runPyttsx3 } from '../pyttsx3.mjs';
import { PROVIDERS, createSpeaker } from '../speaker.mjs';

{ // plain() strips Fish cues and markdown before speaking
  assert.equal(plain('[warm] **Hello**, `Sir`!'), 'Hello, Sir!');
  assert.equal(plain('```js\nconst x = 1;\n``` Done.'), 'Code block omitted. Done.');
}

{ // pyttsx3Account fails cleanly when helper or runtime is missing
  const missingHelper = await pyttsx3Account({ helperPath: 'nonexistent_helper.py' });
  assert.equal(missingHelper.ok, false);
  assert.equal(missingHelper.reason, 'missing_helper');

  const missingRuntime = await pyttsx3Account({ spawnSyncImpl: () => ({ status: 1 }) });
  assert.equal(missingRuntime.ok, false);
  assert.equal(missingRuntime.reason, 'missing_runtime');
}

{ // Pyttsx3Voice queues sentences, emits PCM with sample rate, and ends cleanly
  const calls = [];
  const audio = [];
  let ended = false;
  const fakeSynth = (text, opts) => {
    calls.push({ text, opts });
    return {
      promise: Promise.resolve({ rate: 22050, pcm: new Uint8Array([1, 0, 2, 0]) }),
      abort() {},
    };
  };
  const v = new Pyttsx3Voice({
    voice: PYTTSX3_DEFAULT_VOICE,
    model: PYTTSX3_MODEL,
    synthImpl: fakeSynth,
    onAudio: (pcm, rate) => audio.push({ pcm, rate }),
    onEnd: () => { ended = true; },
    onError: (e) => assert.fail(`unexpected error: ${e}`),
  }).open();
  v.say('[warm] Good evening, Sir.');
  v.say('Systems are online.');
  v.end();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].text, 'Good evening, Sir.');
  assert.equal(calls[1].text, 'Systems are online.');
  assert.equal(audio.length, 2);
  assert.equal(audio[0].rate, 22050);
  assert.equal(ended, true);
}

{ // runPyttsx3 rejects on timeout and kills hung child process
  let killed = false;
  const fakeSpawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = { end() {} };
    child.kill = () => { killed = true; };
    return child;
  };
  const task = runPyttsx3('Hello', { spawnImpl: fakeSpawn, timeoutMs: 25 });
  await assert.rejects(task.promise, /timed out/);
  assert.equal(killed, true);
}

{ // Switching away from pyttsx3 aborts active reply; probe runs real synthesis check
  const out = [];
  let aborted = false;
  class FakePyttsx3 {
    constructor(o) { Object.assign(this, o); }
    open() { return this; }
    say() {}
    end() {}
    abort() { aborted = true; }
  }
  const sp = createSpeaker({
    emit: (m) => out.push(m),
    beatPhrases: [],
    bundled: () => null,
    providers: { pyttsx3: { ...PROVIDERS.pyttsx3, Voice: FakePyttsx3, account: async () => ({ ok: true, credit: null }) } },
  });
  sp.setProvider('pyttsx3');
  assert.equal(sp.on, true);
  assert.equal(sp.model, PYTTSX3_MODEL);
  const r = sp.start();
  r.say('Speaking...');
  sp.setProvider('fish');
  assert.equal(aborted, true, 'switching provider aborts active keyless pyttsx3 reply');

  // Probe actually invokes Voice and surfaces errors instead of faking ok:true
  class FailingPyttsx3 {
    constructor(o) { Object.assign(this, o); }
    open() { return this; }
    say() { this.onError?.(new Error('python missing')); }
    end() {}
    abort() {}
  }
  const sp2 = createSpeaker({
    emit: () => {},
    beatPhrases: [],
    bundled: () => null,
    providers: { pyttsx3: { ...PROVIDERS.pyttsx3, Voice: FailingPyttsx3, account: async () => ({ ok: false, reason: 'missing_runtime' }) } },
  });
  sp2.setProvider('pyttsx3');
  const probed = await sp2.probe();
  assert.deepEqual(probed, { ok: false, status: null, message: 'python missing' });
}

console.log('pyttsx3 tests: passed');
