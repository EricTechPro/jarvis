// Spoken replies through local Python pyttsx3 (Jarvis voice, offline, zero rate limits).
// Same shape as GeminiVoice / FishVoice: open(), say(text), end(), abort(), onAudio(pcm, rate), onEnd(), onError(err).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PYTTSX3_RATE = 22050;
export const PYTTSX3_MODELS = ['pyttsx3-sapi5'];
export const PYTTSX3_MODEL = 'pyttsx3-sapi5';
export const PYTTSX3_DEFAULT_VOICE = 'jarvis';
export const PYTTSX3_TIMEOUT_MS = 25_000;

const HELPER_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pyttsx3_tts.py');

export const plain = (text) => String(text ?? '')
  .replace(/\[[^\]]*\]/g, ' ')
  .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
  .replace(/`([^`]+)`/g, '$1')
  .replace(/[*_~#>]+/g, '')
  .replace(/\s{2,}/g, ' ')
  .trim();

let cachedPython = null;

export function resolvePythonBin({ env = process.env, spawnSyncImpl = spawnSync } = {}) {
  if (env.JARVIS_PYTHON) return env.JARVIS_PYTHON;
  if (cachedPython) return cachedPython;
  const candidates = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];
  for (const bin of candidates) {
    try {
      const res = spawnSyncImpl(bin, ['-c', 'import pyttsx3'], { stdio: 'ignore', timeout: 4000, windowsHide: true });
      if (res.status === 0) {
        cachedPython = bin;
        return bin;
      }
    } catch {}
  }
  return candidates[0];
}

export async function pyttsx3Account(opts = {}) {
  const { env = process.env, spawnSyncImpl = spawnSync, helperPath = HELPER_PATH } = opts ?? {};
  if (!fs.existsSync(helperPath)) {
    return { ok: false, reason: 'missing_helper', message: `Missing pyttsx3 helper at ${helperPath}` };
  }
  const bin = resolvePythonBin({ env, spawnSyncImpl });
  try {
    const res = spawnSyncImpl(bin, ['-c', 'import pyttsx3'], { stdio: 'pipe', timeout: 4000, windowsHide: true });
    if (res.status !== 0) {
      return { ok: false, reason: 'missing_runtime', message: 'Python pyttsx3 is not installed (run: pip install pyttsx3).' };
    }
  } catch (e) {
    return { ok: false, reason: 'missing_runtime', message: `Python runtime not found (${bin}): ${e.message}` };
  }
  return { ok: true, credit: null };
}

export function runPyttsx3(text, { voice = PYTTSX3_DEFAULT_VOICE, rate = 180, pythonBin = resolvePythonBin(), timeoutMs = PYTTSX3_TIMEOUT_MS, spawnImpl = spawn, helperPath = HELPER_PATH } = {}) {
  let child = null;
  let aborted = false;
  let settled = false;
  let timer = null;
  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const promise = new Promise((resolve, reject) => {
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      clearTimer();
      reject(err);
    };
    const finishOk = (val) => {
      if (settled) return;
      settled = true;
      clearTimer();
      resolve(val);
    };
    if (!fs.existsSync(helperPath)) {
      return finishErr(new Error(`Missing pyttsx3 helper script: ${helperPath}`));
    }
    const args = [helperPath, String(voice ?? PYTTSX3_DEFAULT_VOICE), String(rate)];
    child = spawnImpl(pythonBin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const out = [];
    const err = [];
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        try { child?.kill(); } catch {}
        finishErr(new Error(`pyttsx3 synthesis timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    }
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.stdin?.on('error', (e) => {
      if (aborted) return finishErr(new Error('aborted'));
      finishErr(e);
    });
    child.on('error', (e) => finishErr(e));
    child.on('close', (code) => {
      if (aborted) return finishErr(new Error('aborted'));
      if (code !== 0) {
        const msg = Buffer.concat(err).toString('utf8').trim() || `pyttsx3 exited with code ${code}`;
        return finishErr(new Error(msg));
      }
      try {
        const parsed = JSON.parse(Buffer.concat(out).toString('utf8'));
        const pcm = parsed.pcm ? Buffer.from(parsed.pcm, 'base64') : Buffer.alloc(0);
        finishOk({ rate: Number(parsed.rate) || PYTTSX3_RATE, pcm: new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength) });
      } catch (e) {
        finishErr(new Error(`Invalid pyttsx3 output: ${e.message}`));
      }
    });
    try {
      child.stdin.end(String(text));
    } catch (e) {
      finishErr(e);
    }
  });
  return {
    promise,
    abort() {
      aborted = true;
      clearTimer();
      try { child?.kill(); } catch {}
    },
  };
}

export class Pyttsx3Voice {
  constructor({ voice = PYTTSX3_DEFAULT_VOICE, model = PYTTSX3_MODEL, rate = 180, pythonBin = resolvePythonBin(), timeoutMs = PYTTSX3_TIMEOUT_MS, synthImpl = runPyttsx3, onAudio, onEnd, onError } = {}) {
    Object.assign(this, { voice, model, rate, pythonBin, timeoutMs, synthImpl, onAudio, onEnd, onError });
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
    const task = this.synthImpl(next, { voice: this.voice, rate: this.rate, pythonBin: this.pythonBin, timeoutMs: this.timeoutMs });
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
