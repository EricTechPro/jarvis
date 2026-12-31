// Spoken replies through pyttsx3, a Python library that speaks with the computer's own voices: offline, no key. Used only
// where a Python that has it is found to work; nothing is ever installed. Same shape as FishVoice and GeminiVoice, its
// key being that Python's command. Each sentence is one run of pyttsx3_tts.py.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PYTTSX3_RATE = 22050; // each answer says its own
const HELPER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pyttsx3_tts.py'); // beside this file, or the bundle
const SENTENCE_MS = 25_000, CHECK_MS = 8000;

/** What's said: voice cues and markdown would be read out. */
export const plain = (text) => String(text ?? '').replace(/\[[^\]]*\]/g, ' ').replace(/[*_~#>`]+/g, '').replace(/\s+/g, ' ').trim();

/**
 * One sentence made: { promise: { rate, pcm }, abort() }. The words go in on stdin, never on the command line. The sound
 * file is made in a folder of its own, removed once Python is gone, even when it was stopped halfway.
 */
export function runPyttsx3(text, { bin, spawnImpl = spawn, timeoutMs = SENTENCE_MS } = {}) {
  let child = null, stop = () => {};
  const promise = new Promise((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-tts-'));
    const clean = () => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }, () => {});
    const fail = (e) => { clearTimeout(timer); reject(e); };
    stop = (why) => { fail(new Error(why)); try { child?.kill(); } catch { /* gone already */ } };
    const timer = setTimeout(() => stop('the offline voice took too long'), timeoutMs);
    try {
      // cwd: Windows looks for a bare command name there first.
      child = spawnImpl(bin, [HELPER, path.join(dir, 'speech.wav')], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, cwd: path.dirname(HELPER), env: { ...process.env, PYTHONUTF8: '1' } });
    } catch (e) { clean(); return fail(e); }
    const out = [];
    let err = '';
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    child.stdin.on('error', () => {}); // it quit before reading: how it quit says why
    child.on('error', (e) => { clean(); fail(e); });
    child.on('close', (code) => {
      clean();
      if (code !== 0) return fail(new Error(err.trim().split('\n').at(-1)?.slice(0, 200) || `Python stopped (${code})`)); // a traceback's last line is the reason
      try {
        const { rate, pcm } = JSON.parse(Buffer.concat(out).toString('utf8'));
        const bytes = Buffer.from(pcm, 'base64');
        if (!bytes.length || !(rate > 0)) throw new Error();
        clearTimeout(timer);
        resolve({ rate, pcm: new Uint8Array(bytes) });
      } catch { fail(new Error('the offline voice made no sound')); }
    });
    child.stdin.end(text);
  });
  return { promise, abort: () => stop('stopped') };
}

/** The Pythons worth trying. None on a Mac: pyttsx3 saves AIFF there, and running python3 can pop up an install dialog. */
export const pyttsx3Commands = ({ platform = process.platform, env = process.env } = {}) => (platform === 'darwin' ? []
  : [...(env.JARVIS_PYTHON ? [env.JARVIS_PYTHON] : []), ...(platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'])]);

/** The first of them that makes sound with pyttsx3, or null. One word is made with each, as having the library isn't enough. */
export async function findPyttsx3({ commands = pyttsx3Commands(), spawnImpl = spawn, timeoutMs = CHECK_MS } = {}) {
  for (const bin of commands) {
    if (await runPyttsx3('Hi.', { bin, spawnImpl, timeoutMs }).promise.catch(() => null)) return bin;
  }
  return null;
}

export class Pyttsx3Voice {
  constructor({ key, run = runPyttsx3, onAudio, onEnd, onError }) {
    Object.assign(this, { key, run, onAudio, onEnd, onError });
    this.queue = [];
    this.state = 'open'; // open → done
    this.ending = false; this.heard = false;
    this.task = null; // the sentence being made
  }

  open() { return this; }

  say(text) {
    const t = plain(text);
    if (this.state === 'done' || this.ending || !/[\p{L}\p{N}]/u.test(t)) return;
    this.queue.push(t);
    this.pump();
  }

  end() { this.ending = true; this.pump(); }

  abort() { this.state = 'done'; this.queue = []; this.task?.abort(); }

  async pump() {
    if (this.state === 'done' || this.task) return;
    const next = this.queue.shift();
    if (next === undefined) { if (this.ending) { this.state = 'done'; this.onEnd?.(); } return; }
    const task = this.task = this.run(next, { bin: this.key });
    try {
      const { pcm, rate } = await task.promise;
      if (this.state === 'done') return;
      this.heard = true;
      this.onAudio?.(pcm, rate);
    } catch (e) {
      if (this.state === 'done') return;
      this.state = 'done';
      this.onError?.(Object.assign(e, { heard: this.heard }));
      return;
    }
    this.task = null;
    this.pump();
  }
}
