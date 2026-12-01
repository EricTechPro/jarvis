import assert from 'node:assert/strict';
import { Pyttsx3Voice, PYTTSX3_DEFAULT_VOICE, PYTTSX3_MODEL, PYTTSX3_RATE, plain, pyttsx3Account } from '../pyttsx3.mjs';
import { createSpeaker } from '../speaker.mjs';

{ // plain() strips Fish cues and markdown before speaking
  assert.equal(plain('[warm] **Hello**, `Sir`!'), 'Hello, Sir!');
  assert.equal(plain('```js\nconst x = 1;\n``` Done.'), 'Code block omitted. Done.');
}

{ // pyttsx3Account reports ready with no key needed
  const acct = await pyttsx3Account();
  assert.deepEqual(acct, { ok: true, credit: null });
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

{ // speaker with provider 'pyttsx3' works with no API key
  const out = [];
  const sp = createSpeaker({ emit: (m) => out.push(m), beatPhrases: [], bundled: () => null });
  sp.setProvider('pyttsx3');
  assert.equal(sp.on, true);
  assert.equal(sp.model, PYTTSX3_MODEL);
  const acct = await sp.check();
  assert.deepEqual(acct, { ok: true, credit: null });
  const probed = await sp.probe();
  assert.deepEqual(probed, { ok: true });
}

console.log('pyttsx3 tests: passed');
