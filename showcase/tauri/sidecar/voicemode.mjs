// Voice mode: how Jarvis talks. 'classic' is on-device speech-to-text, the text brain, then text-to-speech; 'live' is a
// Gemini Live call (speech to speech). Stored in config as voiceMode; read at startup, flipped from Settings.
export const VOICE_MODES = ['classic', 'live'];
export const DEFAULT_VOICE_MODE = 'classic';
export const DEFAULT_LIVE_MODEL = 'gemini-3.8-live';
// The Live models the user picks between (Settings > Speaking), from Google's Live API docs (aistudio.google.com/docs,
// 31 Dec 2026). All stable, at one price. Left out because this app's calls don't fit them: gemini-live-duplex-1 (Live
// Interactions only), gemini-3.8-live-extended-thinking (async tools only), gemini-3.1-flash-live-preview (no async tools), and
// gemini-2.5-flash-native-audio (shuts down in March 2027). beta: documented on v1beta, and a tool that doesn't say it
// blocks doesn't.
export const LIVE_CHOICES = [
  { id: 'gemini-3.8-live', name: '3.8 Live' },
  { id: 'gemini-4-live', name: '4 Live', beta: true },
  { id: 'gemini-live-1', name: 'Live 1', beta: true },
];
export const isBetaLive = (model) => LIVE_CHOICES.some((c) => c.id === model && c.beta);
// The model a call uses: the saved one, also when it's not one of the choices (put in the settings by hand).
export const liveModelOf = (config) => (typeof config?.liveModel === 'string' && config.liveModel.trim()) || DEFAULT_LIVE_MODEL;
// What the panel offers: the choices, and a saved model that isn't one of them, so it's never shown as something else.
export function liveModelChoices(config) {
  const id = liveModelOf(config);
  return LIVE_CHOICES.some((c) => c.id === id) ? LIVE_CHOICES : [...LIVE_CHOICES, { id, name: id, custom: true }];
}
// Picks one of the choices; false (nothing changed) for anything else.
export function setLiveModel(config, id) {
  if (!LIVE_CHOICES.some((c) => c.id === id)) return false;
  config.liveModel = id;
  return true;
}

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
