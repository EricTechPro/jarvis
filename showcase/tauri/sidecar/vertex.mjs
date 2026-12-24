// Google Cloud Vertex AI adapter: reuses @google/genai (already a dependency) and matches the Agent surface
// sidekick.mjs and brain.mjs use from @kenkaiiii/gg-agent (AgentStream, events, tool execution, cancellation).
// Authenticates via Application Default Credentials (or explicit googleAuthOptions) — never falls back to a
// Gemini Developer / AI Studio API key, and never silently switches to another provider.
import { AgentStream, argumentHints, capToolResults, isAbortError, unknownToolMessage } from '@kenkaiiii/gg-agent';
import { resolveToolSchema } from '@kenkaiiii/gg-ai';
import { randomUUID } from 'node:crypto';
import { redactKeys } from './diagnostics.mjs';

export const VERTEX_DEFAULT_LOCATION = 'global';
export const VERTEX_DEFAULT_LIVE_LOCATION = 'asia-south1';
export const VERTEX_DEFAULT_MODEL = 'gemini-3.8-flash';
// Official Vertex AI model IDs verified for this repository. Other IDs may still be passed in config.model
// so users can target models enabled on their GCP project without editing source.
export const VERTEX_KNOWN_MODELS = Object.freeze([
  { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash (Vertex AI)', supportsImages: true, supportsThinking: true },
]);

const VALID_LOCATION = /^(global|[a-z]+-[a-z]+\d+)$/;
const RETRY_DELAY_MS = 500;
const MAX_RETRIES = 2;
const DEFAULT_MAX_TURNS = 24;

// ---------- configuration & authentication ----------

/**
 * Resolves Vertex AI configuration from explicit options and GCP env vars.
 * Deliberately ignores GEMINI_API_KEY / GOOGLE_API_KEY because AI Studio keys are not Vertex AI ADC credentials.
 * Returns { ok: true, project, location, authMode } or { ok: false, reason, message }.
 */
export function resolveVertexConfig({ project, location, googleAuthOptions } = {}, env = process.env) {
  const proj = String(project ?? env.GOOGLE_CLOUD_PROJECT ?? env.GCLOUD_PROJECT ?? '').trim();
  const loc = String(location ?? env.GOOGLE_CLOUD_LOCATION ?? env.VERTEX_LOCATION ?? VERTEX_DEFAULT_LOCATION).trim() || VERTEX_DEFAULT_LOCATION;
  if (!proj) {
    return {
      ok: false,
      reason: 'project',
      message: 'Vertex AI needs a Google Cloud project ID. Set vertexProject in settings.json or GOOGLE_CLOUD_PROJECT.',
    };
  }
  if (!VALID_LOCATION.test(loc)) {
    return {
      ok: false,
      reason: 'location',
      message: `Invalid Vertex AI location "${loc}". Use "global" or a GCP region such as "us-central1".`,
    };
  }
  const authMode = googleAuthOptions?.credentials || googleAuthOptions?.keyFile || env.GOOGLE_APPLICATION_CREDENTIALS
    ? 'service_account'
    : 'adc';
  return { ok: true, project: proj, location: loc, authMode };
}

/**
 * Resolves Vertex AI configuration for Gemini Live separately from text generation.
 * Never silently falls back to the text location (vertexLocation / GOOGLE_CLOUD_LOCATION).
 */
export function resolveVertexLiveConfig({ project, liveLocation, googleAuthOptions } = {}, env = process.env) {
  const loc = liveLocation ?? env.GOOGLE_CLOUD_LIVE_LOCATION ?? VERTEX_DEFAULT_LIVE_LOCATION;
  return resolveVertexConfig({ project, location: loc, googleAuthOptions }, env);
}

/** Lazy-loads @google/genai and creates a Vertex AI client using ADC (or caller-supplied googleAuthOptions). */
export async function createVertexClient(opts = {}, load = () => import('@google/genai')) {
  const cfg = resolveVertexConfig(opts);
  if (!cfg.ok) {
    const err = new Error(cfg.message);
    err.code = `vertex_${cfg.reason}`;
    err.reason = cfg.reason;
    throw err;
  }
  const { GoogleGenAI } = await load();
  return new GoogleGenAI({
    vertexai: true,
    project: cfg.project,
    location: cfg.location,
    ...(opts.googleAuthOptions ? { googleAuthOptions: opts.googleAuthOptions } : {}),
  });
}

// ---------- errors & retries ----------

const PRIVATE_KEY_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;

/** Scrubs tokens, API keys and private key blocks from error messages before surfacing or logging them. */
export function redactVertexMessage(text) {
  return redactKeys(String(text ?? '').replace(PRIVATE_KEY_RE, '<private-key>'));
}

const errorText = (err) => {
  if (!err) return '';
  if (typeof err !== 'object') return String(err);
  const parts = [];
  for (let e = err, n = 0; e != null && n < 4; e = e.cause, n++) {
    if (typeof e !== 'object') { parts.push(String(e)); break; }
    const meta = ['status', 'statusCode', 'code', 'reason'].filter((k) => e[k] != null && typeof e[k] !== 'object').map((k) => `${k}=${e[k]}`).join(' ');
    parts.push(`${e.message ?? ''}${meta ? ` [${meta}]` : ''}`);
  }
  return parts.join(' <- ');
};

/** Classifies a Vertex AI error for retry decisions and limits.mjs compatibility. */
export function classifyVertexError(err) {
  if (!err) return { kind: 'unknown', retryable: false };
  if (isAbortError(err) || err.name === 'AbortError') return { kind: 'aborted', retryable: false };
  const s = errorText(err);
  const status = Number(err.status ?? err.statusCode ?? err?.response?.status ?? 0) || 0;
  if (/billing|insufficient[_ ]quota|payment required|\b402\b/i.test(s) || status === 402) {
    return { kind: 'billing', retryable: false };
  }
  if (/application default credentials|could not load the default credentials|unauthenticated|permission[_ ]denied|invalid[_ ]grant|forbidden/i.test(s) || status === 401 || status === 403) {
    return { kind: 'auth', retryable: false };
  }
  if (/model.{0,40}not found|not supported|does not exist|publisher model/i.test(s) || status === 404) {
    return { kind: 'missing', retryable: false };
  }
  if (/rate.?limit|quota|resource.?exhausted|too many requests/i.test(s) || status === 429) {
    return { kind: 'rate_limit', retryable: true };
  }
  if (/overloaded|unavailable|deadline.?exceeded|internal error|bad gateway|gateway time-?out/i.test(s) || status === 500 || status === 502 || status === 503 || status === 504) {
    return { kind: 'overloaded', retryable: true };
  }
  if (/ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|socket hang up|network error/i.test(s)) {
    return { kind: 'network', retryable: true };
  }
  if (status === 400 || /invalid[_ ]argument/i.test(s)) {
    return { kind: 'invalid', retryable: false };
  }
  return { kind: 'unknown', retryable: false };
}

export function sanitizeVertexError(err) {
  if (isAbortError(err) || err?.name === 'AbortError') return err;
  const info = classifyVertexError(err);
  const msg = redactVertexMessage(err?.message ?? err ?? 'Vertex AI request failed');
  const wrapped = new Error(info.kind === 'auth' && !/Vertex AI/i.test(msg)
    ? `Vertex AI authentication failed: ${msg}. Run "gcloud auth application-default login" or configure GOOGLE_APPLICATION_CREDENTIALS.`
    : msg);
  wrapped.name = err?.name && err.name !== 'Error' ? err.name : 'VertexAIError';
  if (err?.status != null) wrapped.status = err.status;
  if (err?.statusCode != null) wrapped.statusCode = err.statusCode;
  if (err?.code != null) wrapped.code = err.code;
  if (err?.headers != null) wrapped.headers = err.headers;
  wrapped.vertexKind = info.kind;
  return wrapped;
}

const abortError = (signal) => signal?.reason instanceof Error ? signal.reason : Object.assign(new Error('Aborted'), { name: 'AbortError' });

function sleep(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const onAbort = () => { clearTimeout(timer); reject(abortError(signal)); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function retryAfterMs(err) {
  const h = err?.headers ?? err?.response?.headers;
  const ra = typeof h?.get === 'function' ? h.get('retry-after') : h?.['retry-after'];
  if (ra == null || ra === '') return null;
  const n = Number(ra);
  if (Number.isFinite(n) && n >= 0) return Math.min(n * 1000, 15_000);
  const d = Date.parse(String(ra));
  return Number.isFinite(d) ? Math.min(Math.max(0, d - Date.now()), 15_000) : null;
}

// ---------- schema, message & usage conversion ----------

const stripNulls = (v) => (Array.isArray(v) ? v.map(stripNulls)
  : v !== null && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, stripNulls(x)])) : v);

const parseToolArgs = (tool, args) => {
  try { return tool.parameters.parse(args ?? {}); } catch (first) {
    try { return tool.parameters.parse(stripNulls(args ?? {})); } catch { throw first; }
  }
};

/** Converts Jarvis AgentTools to Vertex AI functionDeclarations using gg-ai's resolveToolSchema. */
export function toVertexTools(tools = []) {
  const functionDeclarations = [];
  for (const t of tools) {
    let schema;
    try { schema = resolveToolSchema(t); } catch { continue; }
    functionDeclarations.push({ name: t.name, description: t.description, parametersJsonSchema: schema });
  }
  return functionDeclarations.length ? [{ functionDeclarations }] : undefined;
}

const contentText = (c) => (typeof c === 'string' ? c
  : Array.isArray(c) ? c.map((p) => (p?.type === 'text' ? p.text : p?.type === 'image' ? '[image]' : '')).join('\n')
  : String(c ?? ''));

function toUserParts(content) {
  if (typeof content === 'string') return content ? [{ text: content }] : [];
  if (!Array.isArray(content)) return [];
  const parts = [];
  for (const p of content) {
    if (!p) continue;
    if (p.type === 'text' && p.text) parts.push({ text: String(p.text) });
    else if (p.type === 'image' && p.data) parts.push({ inlineData: { mimeType: p.mediaType || 'image/png', data: p.data } });
  }
  return parts;
}

/** Converts gg-agent / Jarvis conversation history into @google/genai Vertex AI `contents`. */
export function toVertexContents(messages = []) {
  const contents = [];
  const toolNamesById = new Map();
  for (const m of messages) {
    if (!m || m.role === 'system') continue;
    if (m.role === 'user') {
      const parts = toUserParts(m.content);
      if (parts.length) contents.push({ role: 'user', parts });
      continue;
    }
    if (m.role === 'assistant') {
      const parts = [];
      if (typeof m.content === 'string') {
        if (m.content) parts.push({ text: m.content });
      } else if (Array.isArray(m.content)) {
        for (const p of m.content) {
          if (!p) continue;
          if (p.type === 'text' && p.text) parts.push({ text: p.text });
          else if (p.type === 'thinking' && p.text) parts.push({ text: p.text, thought: true, ...(p.signature ? { thoughtSignature: p.signature } : {}) });
          else if (p.type === 'tool_call') {
            if (p.id && p.name) toolNamesById.set(p.id, p.name);
            parts.push({
              functionCall: { ...(p.id ? { id: p.id } : {}), name: p.name, args: p.args ?? {} },
              ...(p.thoughtSignature ? { thoughtSignature: p.thoughtSignature } : {}),
            });
          }
        }
      }
      if (parts.length) contents.push({ role: 'model', parts });
      continue;
    }
    if (m.role === 'tool' && Array.isArray(m.content)) {
      const parts = [];
      for (const r of m.content) {
        if (!r) continue;
        const name = r.name ?? toolNamesById.get(r.toolCallId) ?? 'tool';
        const response = r.isError ? { error: contentText(r.content) } : { output: contentText(r.content) };
        parts.push({ functionResponse: { ...(r.toolCallId ? { id: r.toolCallId } : {}), name, response } });
        if (Array.isArray(r.content)) {
          for (const b of r.content) {
            if (b?.type === 'image' && b.data) parts.push({ inlineData: { mimeType: b.mediaType || 'image/png', data: b.data } });
          }
        }
      }
      if (parts.length) contents.push({ role: 'user', parts });
    }
  }
  return contents;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function toUsage(meta) {
  const cached = num(meta?.cachedContentTokenCount);
  const prompt = num(meta?.promptTokenCount);
  const usage = { inputTokens: Math.max(0, prompt - cached), outputTokens: num(meta?.candidatesTokenCount) };
  if (cached) usage.cacheRead = cached;
  const reasoning = num(meta?.thoughtsTokenCount);
  if (reasoning) usage.reasoningTokens = reasoning;
  return usage;
}

function addUsage(total, u) {
  total.inputTokens += u.inputTokens;
  total.outputTokens += u.outputTokens;
  for (const k of ['reasoningTokens', 'cacheRead', 'cacheWrite']) if (u[k]) total[k] = (total[k] ?? 0) + u[k];
}

function toStopReason(finishReason, hasToolCalls) {
  if (hasToolCalls) return 'tool_use';
  if (finishReason === 'MAX_TOKENS') return 'max_tokens';
  if (finishReason === 'SAFETY' || finishReason === 'RECITATION' || finishReason === 'PROHIBITED_CONTENT' || finishReason === 'SPII') return 'refusal';
  return 'end_turn';
}

function toThinkingConfig(level) {
  if (!level || level === 'off') return undefined;
  const map = { low: 'LOW', medium: 'MEDIUM', high: 'HIGH', xhigh: 'HIGH', max: 'HIGH', ultra: 'HIGH' };
  const thinkingLevel = map[String(level).toLowerCase()];
  return thinkingLevel ? { thinkingLevel } : undefined;
}

// ---------- VertexAgent ----------

/**
 * Drop-in companion to @kenkaiiii/gg-agent's Agent for Google Cloud Vertex AI.
 * Implements the surface used by sidekick.mjs and brain.mjs:
 *   getMessages(), setSignal(signal), running, steer(msg), followUp(msg), prompt(content) -> AgentStream
 */
export class VertexAgent {
  constructor(options = {}) {
    this.options = { maxTurns: DEFAULT_MAX_TURNS, maxRetries: MAX_RETRIES, retryDelayMs: RETRY_DELAY_MS, ...options };
    this.messages = Array.isArray(options.priorMessages) ? [...options.priorMessages] : [];
    this.signal = options.signal;
    this._running = false;
    this._steeringQueue = [];
    this._followUpQueue = [];
    this._client = options.client ?? null;
  }

  get running() { return this._running; }
  getMessages() { return this.messages.slice(); }
  setSignal(signal) { this.signal = signal; }
  steer(msg) { this._steeringQueue.push(msg); }
  followUp(msg) { this._followUpQueue.push(msg); }

  async _getClient() {
    if (this._client) return this._client;
    this._client = await createVertexClient(this.options, this.options.load);
    return this._client;
  }

  prompt(content) {
    if (this._running) throw new Error('VertexAgent is already running');
    this._running = true;
    const gen = this._run(content);
    return new AgentStream(gen, () => { this._running = false; });
  }

  async *_run(content) {
    const o = this.options;
    const maxTurns = o.maxTurns ?? DEFAULT_MAX_TURNS;
    const tools = Array.isArray(o.tools) ? o.tools : [];
    const vertexTools = toVertexTools(tools);
    const totalUsage = { inputTokens: 0, outputTokens: 0 };
    let totalTurns = 0;
    let lastAssistant = { role: 'assistant', content: [] };

    if (this.signal?.aborted) {
      yield { type: 'error', error: abortError(this.signal) };
      return { message: lastAssistant, totalTurns, totalUsage };
    }

    let client;
    try {
      client = await this._getClient();
    } catch (err) {
      const safeErr = sanitizeVertexError(err);
      yield { type: 'error', error: safeErr };
      return { message: lastAssistant, totalTurns, totalUsage };
    }

    this.messages.push({ role: 'user', content });
    const thinkingConfig = toThinkingConfig(o.thinking);

    for (let turn = 1; turn <= maxTurns; turn++) {
      if (this.signal?.aborted) {
        const err = abortError(this.signal);
        yield { type: 'error', error: err };
        return { message: lastAssistant, totalTurns, totalUsage };
      }

      totalTurns = turn;
      const startedAt = Date.now();
      let firstProviderEventAt;
      let text = '';
      let thinking = '';
      const blocks = [];
      const toolCalls = [];
      let finishReason = null;
      let usage = { inputTokens: 0, outputTokens: 0 };
      let modelError = null;

      const contextMessages = o.transformContext
        ? await o.transformContext(this.messages.slice(), { force: false, pendingMessages: [] })
        : this.messages;
      const contents = toVertexContents(contextMessages);
      const reqConfig = {
        ...(o.system ? { systemInstruction: o.system } : {}),
        ...(vertexTools ? { tools: vertexTools } : {}),
        ...(thinkingConfig ? { thinkingConfig } : {}),
        ...(this.signal ? { abortSignal: this.signal } : {}),
      };

      for (let attempt = 0; ; attempt++) {
        let emittedAny = false;
        try {
          const stream = await client.models.generateContentStream({
            model: o.model || VERTEX_DEFAULT_MODEL,
            contents,
            config: reqConfig,
          });
          for await (const chunk of stream) {
            if (this.signal?.aborted) throw abortError(this.signal);
            if (!firstProviderEventAt) firstProviderEventAt = Date.now();
            if (chunk?.usageMetadata) usage = toUsage(chunk.usageMetadata);
            const cand = chunk?.candidates?.[0];
            if (cand?.finishReason) finishReason = cand.finishReason;
            for (const part of cand?.content?.parts ?? []) {
              if (part.thought && typeof part.text === 'string' && part.text) {
                emittedAny = true;
                thinking += part.text;
                blocks.push({ type: 'thinking', text: part.text, ...(part.thoughtSignature ? { signature: part.thoughtSignature } : {}) });
                yield { type: 'thinking_delta', text: part.text };
              } else if (typeof part.text === 'string' && part.text) {
                emittedAny = true;
                text += part.text;
                yield { type: 'text_delta', text: part.text };
              } else if (part.functionCall?.name) {
                emittedAny = true;
                const call = {
                  type: 'tool_call',
                  id: part.functionCall.id || `vc_${randomUUID()}`,
                  name: part.functionCall.name,
                  args: part.functionCall.args ?? {},
                  ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {}),
                };
                toolCalls.push(call);
                yield { type: 'toolcall_delta', chars: JSON.stringify(call.args).length };
              }
            }
          }
          modelError = null;
          break;
        } catch (err) {
          if (this.signal?.aborted || isAbortError(err) || err?.name === 'AbortError') {
            const abort = abortError(this.signal);
            yield { type: 'error', error: abort };
            return { message: lastAssistant, totalTurns, totalUsage };
          }
          const info = classifyVertexError(err);
          const safeErr = sanitizeVertexError(err);
          if (!emittedAny && info.retryable && attempt < o.maxRetries) {
            const delayMs = retryAfterMs(err) ?? (o.retryDelayMs * (2 ** attempt));
            yield { type: 'retry', reason: info.kind === 'rate_limit' ? 'rate_limit' : info.kind === 'overloaded' ? 'overloaded' : 'provider_error', attempt: attempt + 1, maxAttempts: o.maxRetries, delayMs };
            try { await sleep(delayMs, this.signal); } catch {
              const abort = abortError(this.signal);
              yield { type: 'error', error: abort };
              return { message: lastAssistant, totalTurns, totalUsage };
            }
            continue;
          }
          modelError = safeErr;
          break;
        }
      }

      if (modelError) {
        yield { type: 'error', error: modelError };
        return { message: lastAssistant, totalTurns, totalUsage };
      }

      const completedAt = Date.now();
      const assistantContent = [...blocks, ...(text ? [{ type: 'text', text }] : []), ...toolCalls];
      lastAssistant = { role: 'assistant', content: assistantContent };
      this.messages.push(lastAssistant);
      addUsage(totalUsage, usage);
      const stopReason = toStopReason(finishReason, toolCalls.length > 0);
      yield {
        type: 'turn_end',
        turn,
        stopReason,
        usage,
        timing: {
          startedAt,
          ...(firstProviderEventAt ? { firstProviderEventAt, ttftMs: firstProviderEventAt - startedAt } : {}),
          completedAt,
          providerDurationMs: completedAt - startedAt,
        },
      };

      if (!toolCalls.length) {
        if (this._steeringQueue.length) {
          for (const msg of this._steeringQueue.splice(0)) {
            this.messages.push(msg);
            yield { type: 'steering_message', content: msg.content };
          }
          continue;
        }
        if (this._followUpQueue.length) {
          for (const msg of this._followUpQueue.splice(0)) {
            this.messages.push(msg);
            yield { type: 'follow_up_message', content: msg.content };
          }
          continue;
        }
        break;
      }

      const toolResults = [];
      for (const call of toolCalls) {
        if (this.signal?.aborted) {
          const abort = abortError(this.signal);
          yield { type: 'error', error: abort };
          return { message: lastAssistant, totalTurns, totalUsage };
        }
        yield { type: 'tool_call_start', toolCallId: call.id, name: call.name, args: call.args };
        const t0 = Date.now();
        let rawResult = '', details, isError = false;
        try {
          const tool = tools.find((t) => t.name === call.name);
          if (!tool) throw new Error(unknownToolMessage(call.name, tools.map((t) => t.name)));
          let parsed;
          try { parsed = parseToolArgs(tool, call.args); } catch (e) {
            const hints = argumentHints(tool, call.args);
            throw new Error(`Invalid arguments for ${call.name}: ${e?.message ?? e}${hints ? `\n${hints}` : ''}`);
          }
          const out = await tool.execute(parsed, { signal: this.signal, toolCallId: call.id });
          if (typeof out === 'string') rawResult = out;
          else if (out && typeof out === 'object') { rawResult = out.content ?? ''; details = out.details; }
        } catch (err) {
          if (this.signal?.aborted || isAbortError(err)) {
            const abort = abortError(this.signal);
            yield { type: 'error', error: abort };
            return { message: lastAssistant, totalTurns, totalUsage };
          }
          isError = true;
          rawResult = err?.message || String(err);
        }
        const durationMs = Date.now() - t0;
        const resultText = contentText(rawResult);
        toolResults.push({ type: 'tool_result', toolCallId: call.id, name: call.name, content: rawResult, ...(isError ? { isError: true } : {}) });
        yield { type: 'tool_call_end', toolCallId: call.id, result: resultText, ...(details !== undefined ? { details } : {}), isError, durationMs };
      }

      capToolResults(toolResults, o.maxToolResultChars);
      this.messages.push({ role: 'tool', content: toolResults });
      yield { type: 'checkpoint', turn };

      if (this._steeringQueue.length) {
        for (const msg of this._steeringQueue.splice(0)) {
          this.messages.push(msg);
          yield { type: 'steering_message', content: msg.content };
        }
      }

      if (turn === maxTurns) {
        yield { type: 'max_turns', totalTurns, maxTurns };
      }
    }

    yield { type: 'agent_done', totalTurns, totalUsage };
    return { message: lastAssistant, totalTurns, totalUsage };
  }
}
