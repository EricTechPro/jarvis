// Spoken replies through ElevenLabs' text-to-speech (the user's own key, a voice from their account). Like Gemini's: each
// sentence is its own streaming request, a few at a time, handed on in the order said (GeminiVoice does that part). The
// answer is raw 16-bit mono PCM. HTTP rather than its text socket: the errors are documented there, one by one.
// From elevenlabs.io/docs, 31 Dec 2026.
import { GeminiVoice } from './gemini.mjs';
import { plain } from './voicestudio.mjs';

export const ELEVEN_API = 'https://api.elevenlabs.io';
// Pricier first: a reply that fails on Multilingual before any audio is tried again on Flash.
export const ELEVEN_MODELS = ['eleven_multilingual_v2', 'eleven_flash_v2_5'];
export const ELEVEN_MODEL = 'eleven_flash_v2_5';
// The two the user picks between. perK: USD per 1,000 characters through the API. Turbo v2.5 is deprecated for Flash.
export const ELEVEN_CHOICES = [
  { id: 'eleven_flash_v2_5', name: 'Flash v2.5', perK: 0.04 },
  { id: 'eleven_multilingual_v2', name: 'Multilingual v2', perK: 0.08 },
];
export const ELEVEN_RATE = 24000; // 44.1 kHz PCM needs a Pro plan
const MAX_IN_FLIGHT = 2; // a free plan's limit on Multilingual v2
const BEFORE = 300; // characters of what was just said, sent along so the tone carries on
const VOICE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** What a refused request means: an error with a reason (key | permission | credit | plan | voice | busy | error) and the status. */
export function elevenProblem(status, body) {
  let d = null;
  try { d = JSON.parse(body)?.detail; } catch { /* not JSON */ }
  // detail is { code, message } (status is code's old name), a list of what's invalid, or plain text.
  const code = String(d?.code ?? d?.status ?? ''), said = Array.isArray(d) ? d[0]?.msg : typeof d === 'string' ? d : d?.message;
  const [reason, text] = code === 'invalid_api_key' ? ['key', "it didn't accept the key"]
    : /permission/.test(code) ? ['permission', "this key isn't allowed to speak: switch on Text to Speech for it at elevenlabs.io"]
    : /quota|credits/.test(code) || status === 402 ? ['credit', 'your credits there are used up']
    : /subscription|feature_not_available|paid/.test(code) ? ['plan', "your plan there doesn't include this voice or model"]
    : code === 'voice_not_found' ? ['voice', "that voice isn't in your account any more. Pick another on the Speaking page"]
    : status === 429 ? ['busy', "it's rate limiting (too many requests for now)"]
    : status === 401 ? ['key', "it didn't accept the key"]
    : ['error', said ? String(said).replace(/\bsk_\w+/g, '<key>').slice(0, 200) : `error ${status}`];
  return Object.assign(new Error(`ElevenLabs: ${text}`), { status, reason });
}

/** Is the key good, and which voices are in the account? Never throws. fishAccount's answer, plus voices: [{ id, name }]. */
export async function elevenAccount(key, { fetchImpl = fetch, base = ELEVEN_API, timeout = 8000 } = {}) {
  const voices = [];
  try {
    for (let page = 0, token = null; page < 10; page++) {
      const r = await fetchImpl(`${base}/v2/voices?page_size=100${token ? `&next_page_token=${encodeURIComponent(token)}` : ''}`, { headers: { 'xi-api-key': key }, signal: AbortSignal.timeout(timeout) });
      if (!r.ok) {
        const { reason } = elevenProblem(r.status, await r.text());
        if (reason === 'permission') return { ok: false, reason, message: "That key isn't allowed to list your voices. Switch on Voices (read) and Text to Speech for it at elevenlabs.io, then add it again." };
        return { ok: false, reason: reason === 'key' ? 'key' : 'network' };
      }
      const j = await r.json();
      for (const v of j.voices ?? []) if (VOICE_ID.test(v?.voice_id ?? '')) voices.push({ id: v.voice_id, name: String(v.name || v.voice_id).slice(0, 80) });
      token = j.next_page_token;
      if (!j.has_more || !token) break;
    }
  } catch {
    return { ok: false, reason: 'network' };
  }
  if (!voices.length) return { ok: false, reason: 'voices', message: 'There are no voices in that ElevenLabs account. Add one at elevenlabs.io, then add the key again.' };
  return { ok: true, credit: null, voices };
}

/** One reply's voice, FishVoice's shape. onError's err also has a reason (elevenProblem) and the HTTP status, if there was one. */
export class ElevenVoice extends GeminiVoice {
  constructor({ base = ELEVEN_API, model = ELEVEN_MODEL, maxInFlight = MAX_IN_FLIGHT, voice = null, ...o }) {
    super({ ...o, model, maxInFlight });
    this.voice = voice; // none of its own: the voices are the account's
    this.base = base;
    this.before = '';
  }

  say(text) {
    if (this.state !== 'open') return;
    const t = plain(text); // the voice cues are Fish Audio's: these models would read them out
    if (!/[\p{L}\p{N}]/u.test(t)) return;
    this.jobs.push({ text: t, before: this.before, chunks: [], state: 'waiting', odd: null, timer: null });
    this.before = `${this.before} ${t}`.trim().slice(-BEFORE);
    this.pump();
  }

  async run(job) {
    job.state = 'running';
    const arm = () => { clearTimeout(job.timer); job.timer = setTimeout(() => this.fail(new Error('ElevenLabs stopped sending audio')), this.audioTimeout); };
    try {
      if (!VOICE_ID.test(this.voice ?? '')) throw Object.assign(new Error('ElevenLabs: no voice is picked. Pick one on the Speaking page'), { reason: 'voice' });
      arm();
      const r = await this.fetchImpl(`${this.base}/v1/text-to-speech/${this.voice}/stream?output_format=pcm_${ELEVEN_RATE}`, {
        method: 'POST', headers: { 'xi-api-key': this.key, 'content-type': 'application/json' }, signal: this.stopper.signal,
        body: JSON.stringify({ text: job.text, model_id: this.model, ...(job.before ? { previous_text: job.before } : {}) }),
      }).catch((e) => { throw new Error("Couldn't reach ElevenLabs", { cause: e }); });
      if (!r.ok) throw elevenProblem(r.status, await r.text().catch(() => ''));
      let got = false;
      for await (const part of r.body) {
        if (this.state === 'done') return;
        const pcm = this.whole(job, Buffer.from(part));
        if (!pcm.length) continue;
        got = true; arm();
        job.chunks.push(pcm);
        this.drain();
      }
      if (!got) throw new Error('ElevenLabs sent no audio');
    } catch (e) {
      return this.fail(e);
    }
    if (this.state === 'done') return;
    clearTimeout(job.timer);
    job.state = 'done';
    this.pump();
    this.drain();
  }
}
