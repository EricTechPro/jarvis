// Voice mode: how Jarvis talks. 'classic' is on-device speech-to-text, the text brain, then text-to-speech; 'live' is a
// Gemini Live call (speech to speech). Stored in config as voiceMode; read at startup, flipped from Settings.
export const VOICE_MODES = ['classic', 'live'];
export const DEFAULT_VOICE_MODE = 'classic';
export const DEFAULT_LIVE_MODEL = 'gemini-3.8-live';
export const LIVE_BACKENDS = ['aistudio', 'vertex'];
export const DEFAULT_LIVE_BACKEND = 'aistudio';

/** Strictly validates config.liveBackend: unset defaults to 'aistudio'; unknown values fail without falling back. */
export function resolveLiveBackend(config) {
  const raw = config?.liveBackend;
  if (raw == null || raw === '') return { ok: true, backend: DEFAULT_LIVE_BACKEND };
  if (typeof raw === 'string' && LIVE_BACKENDS.includes(raw)) return { ok: true, backend: raw };
  return {
    ok: false,
    backend: null,
    reason: 'live_backend',
    message: `Invalid liveBackend "${String(raw)}". Use "aistudio" or "vertex".`,
  };
}

/** Sets config.liveBackend to 'aistudio' or 'vertex'; returns false (nothing changed) for any other value. */
export function setLiveBackend(config, backend) {
  if (typeof backend !== 'string' || !LIVE_BACKENDS.includes(backend)) return false;
  config.liveBackend = backend;
  return true;
}

const GCP_PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const KEY_LIKE_RE = /^(?:aiza|sk-|ghp_|ya29\.)/i;

/** Validates an optional GCP project ID (empty -> null for env fallback); rejects JSON/keys and malformed IDs. */
export function cleanVertexProject(raw) {
  if (raw == null) return { ok: true, project: null };
  if (typeof raw !== 'string') return { ok: false, message: 'Project ID must be text.' };
  const p = raw.trim();
  if (!p) return { ok: true, project: null };
  if (/[{}\s"']|private_key/i.test(p) || KEY_LIKE_RE.test(p)) {
    return { ok: false, message: 'Enter only the Google Cloud project ID (never paste a JSON key or token).' };
  }
  if (!GCP_PROJECT_ID_RE.test(p)) {
    return { ok: false, message: 'Project ID must be 6–30 characters using lowercase letters, digits, and hyphens, starting with a letter and ending with a letter or digit.' };
  }
  return { ok: true, project: p };
}

/** Whether a provider stays selected during another provider's sign-in or sign-out. */
export const shouldKeepProvider = (current, removed, isSignedIn) => !!current && current !== removed && (current === 'vertex' || !!isSignedIn(current));

// The active mode: anything but 'live' (a missing field, a hand-edit gone wrong) is Classic.
export const voiceModeOf = (config) => (config?.voiceMode === 'live' ? 'live' : DEFAULT_VOICE_MODE);

// Sets the mode; false (nothing changed) for a value that is not a mode.
export function setVoiceMode(config, mode) {
  if (!VOICE_MODES.includes(mode)) return false;
  config.voiceMode = mode;
  return true;
}

// The Gemini Live voice: the one in config, else the Gemini voice the current look speaks in (closest to Jarvis today).
export const liveVoiceOf = (config, lookVoice) => config?.liveVoice || lookVoice;

// Picks the Live voice (setup's reply step in Live); false (nothing changed) for a name not in the prebuilt list.
export function setLiveVoice(config, voice, voices) {
  if (!voices.some((v) => v.id === voice)) return false;
  config.liveVoice = voice;
  return true;
}
