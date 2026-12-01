// Spoken replies through local Python pyttsx3 (Jarvis voice, offline, zero rate limits).
// Same shape as GeminiVoice / FishVoice: open(), say(text), end(), abort(), onAudio(pcm, rate), onEnd(), onError(err).
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PYTTSX3_RATE = 22050;
export const PYTTSX3_MODELS = ['pyttsx3-sapi5'];
export const PYTTSX3_MODEL = 'pyttsx3-sapi5';
export const PYTTSX3_DEFAULT_VOICE = 'jarvis';

const HELPER_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pyttsx3_tts.py');

export const plain = (text) => String(text ?? '')
  .replace(/\[[^\]]*\]/g, ' ')
  .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
  .replace(/`([^`]+)`/g, '$1')
  .replace(/[*_~#>]+/g, '')
  .replace(/\s{2,}/g, ' ')
  .trim();

export async function pyttsx3Account() {
  return { ok: true, credit: null };
}

function defaultPythonBin() {
  return process.env.JARVIS_PYTHON || 'python';
}

export function runPyttsx3(text, { voice = PYTTSX3_DEFAULT_VOICE, rate = 180, pythonBin = defaultPythonBin(), spawnImpl = spawn } = {}) {
  let child = null;
  let aborted = false;
  const promise = new Promise((resolve, reject) => {
    const args = [HELPER_PATH, String(voice ?? PYTTSX3_DEFAULT_VOICE), String(rate)];
    child = spawnImpl(pythonBin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const out = [];
    const err = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', (e) => reject(e));
    child.on('close', (code) => {
      if (aborted) return reject(new Error('aborted'));
      if (code !== 0) {
        const msg = Buffer.concat(err).toString('utf8').trim() || `pyttsx3 exited with code ${code}`;
        return reject(new Error(msg));
      }
      try {
        const parsed = JSON.parse(Buffer.concat(out).toString('utf8'));
        const pcm = parsed.pcm ? Buffer.from(parsed.pcm, 'base64') : Buffer.alloc(0);
        resolve({ rate: Number(parsed.rate) || PYTTSX3_RATE, pcm: new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength) });
      } catch (e) {
        reject(new Error(`Invalid pyttsx3 output: ${e.message}`));
      }
    });
    child.stdin.end(String(text));
  });
  return {
    promise,
    abort() {
      aborted = true;
      try { child?.kill(); } catch {}
    },
  };
}

export class Pyttsx3Voice {
  constructor({ voice = PYTTSX3_DEFAULT_VOICE, model = PYTTSX3_MODEL, rate = 180, pythonBin = defaultPythonBin(), synthImpl = runPyttsx3, onAudio, onEnd, onError } = {}) {
    Object.assign(this, { voice, model, rate, pythonBin, synthImpl, onAudio, onEnd, onError });
    this.queue = [];
    this.state = 'new'; // new -> open -> done
    this.ending = false;
    this.busy = false;
    this.heard = false;
    this.currentTask = null;
  }

  open() {
    if (this.state === 'new') this.state = 'open';
    return this;
  }

  say(text) {
    if (this.state === 'done' || this.ending) return;
    const t = plain(text);
    if (!t) return;
    if (this.state === 'new') this.open();
    this.queue.push(t);
    this.pump();
  }

  end() {
    if (this.state === 'done' || this.ending) return;
    this.ending = true;
    if (this.state === 'new') {
      this.state = 'done';
      this.onEnd?.();
      return;
    }
    this.pump();
  }

  abort() {
    if (this.state === 'done') return;
    this.state = 'done';
    this.queue.length = 0;
    this.currentTask?.abort?.();
    this.currentTask = null;
  }

  async pump() {
    if (this.state !== 'open' || this.busy) return;
    const next = this.queue.shift();
    if (next == null) {
      if (this.ending) {
        this.state = 'done';
        this.onEnd?.();
      }
      return;
    }

    this.busy = true;
    const task = this.synthImpl(next, { voice: this.voice, rate: this.rate, pythonBin: this.pythonBin });
    this.currentTask = task;
    try {
      const { pcm, rate } = await task.promise;
      if (this.state === 'done') return;
      if (pcm?.length) {
        this.heard = true;
        this.onAudio?.(pcm, rate || PYTTSX3_RATE);
      }
    } catch (err) {
      if (this.state === 'done') return;
      err.heard = this.heard;
      this.state = 'done';
      this.onError?.(err);
      return;
    } finally {
      if (this.currentTask === task) this.currentTask = null;
      this.busy = false;
    }

    if (this.state === 'open') this.pump();
  }
}
