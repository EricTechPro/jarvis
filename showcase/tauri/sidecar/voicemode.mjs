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
