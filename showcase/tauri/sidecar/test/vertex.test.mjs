// Mocked unit tests for Google Cloud Vertex AI text adapter, Live backend, and auth/config validation.
// Zero network calls and zero real credentials — real authenticated tests require user GCP/ADC setup.
import assert from 'node:assert/strict';
import { z } from 'zod';
import { agentEvents } from '../agentstream.mjs';
import { redact } from '../diagnostics.mjs';
import { limitFrom } from '../limits.mjs';
import { createLive, geminiConnect, reasonFor, vertexConnect } from '../live.mjs';
import { createLiveCall, liveErrorText } from '../livecall.mjs';
import { resolveLiveBackend, shouldKeepProvider } from '../voicemode.mjs';
import { canLiveTalk, micSettingsUrl } from '../platform.mjs';
import fs from 'node:fs';
import {
  VERTEX_DEFAULT_LIVE_LOCATION,
  VERTEX_DEFAULT_LOCATION,
  VertexAgent,
  classifyVertexError,
  createVertexClient,
  redactVertexMessage,
  resolveVertexConfig,
  resolveVertexLiveConfig,
  toVertexContents,
  toVertexTools,
} from '../vertex.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));

const asyncStream = (chunks, { onYield } = {}) => (async function* () {
  for (const c of chunks) {
    if (c instanceof Error) throw c;
    if (onYield) await onYield(c);
    yield c;
  }
})();

const collect = async (stream) => {
  const events = [];
  for await (const e of agentEvents(stream)) events.push(e);
  return events;
};

// ---------- 1. configuration, authentication & redaction ----------
{
  const explicit = resolveVertexConfig({ project: 'my-gcp-project', location: 'us-central1' }, {});
  assert.deepEqual(explicit, { ok: true, project: 'my-gcp-project', location: 'us-central1', authMode: 'adc' });

  const envFallback = resolveVertexConfig({}, { GOOGLE_CLOUD_PROJECT: 'env-proj' });
  assert.deepEqual(envFallback, { ok: true, project: 'env-proj', location: VERTEX_DEFAULT_LOCATION, authMode: 'adc' });

  const svcAccount = resolveVertexConfig({}, { GOOGLE_CLOUD_PROJECT: 'env-proj', GOOGLE_APPLICATION_CREDENTIALS: 'C:\\creds\\sa.json' });
  assert.equal(svcAccount.authMode, 'service_account');

  // AI Studio keys must NEVER satisfy Vertex AI authentication config.
  const noProject = resolveVertexConfig({}, { GEMINI_API_KEY: 'AIzaFakeKey1234567890123456789012345', GOOGLE_API_KEY: 'AIzaFakeKey' });
  assert.equal(noProject.ok, false);
  assert.equal(noProject.reason, 'project');
  assert.match(noProject.message, /GOOGLE_CLOUD_PROJECT/);

  const badLocation = resolveVertexConfig({ project: 'my-proj', location: 'invalid/region!' }, {});
  assert.equal(badLocation.ok, false);
  assert.equal(badLocation.reason, 'location');

  let seenOpts = null;
  class FakeGenAI { constructor(opts) { seenOpts = opts; } }
  await createVertexClient({ project: 'p1', location: 'global' }, async () => ({ GoogleGenAI: FakeGenAI }));
  assert.equal(seenOpts.vertexai, true);
  assert.equal(seenOpts.project, 'p1');
  assert.equal(seenOpts.location, 'global');
  assert.equal(seenOpts.apiKey, undefined, 'never sends an AI Studio apiKey for Vertex');

  await assert.rejects(
    createVertexClient({ project: '' }, async () => ({ GoogleGenAI: FakeGenAI })),
    (err) => err.code === 'vertex_project',
  );

  // Redaction covers private keys, Bearer tokens, JWTs and AIza keys.
  const leaked = 'Bearer abcdef1234567890 -----BEGIN PRIVATE KEY-----\nMIIEvAIBADANBgkqhkiG\n-----END PRIVATE KEY----- AIzaSyA1234567890abcdefghijklmnopqrs';
  const scrubbed = redactVertexMessage(leaked);
  assert.ok(!scrubbed.includes('abcdef1234567890'));
  assert.ok(!scrubbed.includes('MIIEvAIBADANBgkqhkiG'));
  assert.ok(!scrubbed.includes('AIzaSyA1234567890'));
  assert.match(scrubbed, /<private-key>/);
  assert.ok(!redact(leaked, { home: '/home/u', user: 'u' }).includes('MIIEvAIBADANBgkqhkiG'));
}

// ---------- 2. message & tool conversion ----------
{
  const contents = toVertexContents([
    { role: 'system', content: 'ignored here (passed as systemInstruction)' },
    { role: 'user', content: [{ type: 'text', text: 'What is this?' }, { type: 'image', mediaType: 'image/png', data: 'aGVsbG8=' }] },
    { role: 'assistant', content: [
      { type: 'thinking', text: 'checking', signature: 'sig1' },
      { type: 'tool_call', id: 'tc1', name: 'read_note', args: { path: 'a.md' }, thoughtSignature: 'ts1' },
    ] },
    { role: 'tool', content: [
      { type: 'tool_result', toolCallId: 'tc1', content: 'hello note' },
    ] },
  ]);
  assert.equal(contents.length, 3);
  assert.equal(contents[0].role, 'user');
  assert.deepEqual(contents[0].parts[1], { inlineData: { mimeType: 'image/png', data: 'aGVsbG8=' } });
  assert.equal(contents[1].role, 'model');
  assert.equal(contents[1].parts[0].thought, true);
  assert.equal(contents[1].parts[1].thoughtSignature, 'ts1');
  assert.deepEqual(contents[2], {
    role: 'user',
    parts: [{ functionResponse: { id: 'tc1', name: 'read_note', response: { output: 'hello note' } } }],
  });

  const decls = toVertexTools([
    { name: 'ping', description: 'Ping a host.', parameters: z.object({ host: z.string() }), execute: async () => 'pong' },
  ]);
  assert.equal(decls[0].functionDeclarations[0].name, 'ping');
  assert.equal(decls[0].functionDeclarations[0].parametersJsonSchema.type, 'object');
}

// ---------- 3. streaming text, thinking, usage & conversation history ----------
{
  const calls = [];
  const client = {
    models: {
      generateContentStream: async (req) => {
        calls.push(req);
        return asyncStream([
          { candidates: [{ content: { parts: [{ text: 'Thinking...', thought: true }] } }] },
          { candidates: [{ content: { parts: [{ text: 'Hello ' }] } }] },
          { candidates: [{ content: { parts: [{ text: 'world.' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 120, cachedContentTokenCount: 20, candidatesTokenCount: 15, thoughtsTokenCount: 5 } },
        ]);
      },
    },
  };
  const agent = new VertexAgent({
    client,
    model: 'gemini-3.8-flash',
    system: 'You are Jarvis.',
    thinking: 'low',
    priorMessages: [{ role: 'user', content: 'earlier' }, { role: 'assistant', content: [{ type: 'text', text: 'remembered' }] }],
  });
  const events = await collect(agent.prompt('Hi'));
  assert.equal(calls[0].model, 'gemini-3.8-flash');
  assert.equal(calls[0].config.systemInstruction, 'You are Jarvis.');
  assert.deepEqual(calls[0].config.thinkingConfig, { thinkingLevel: 'LOW' });
  assert.equal(calls[0].contents.length, 3, 'priorMessages preserved');
  assert.equal(events.filter((e) => e.type === 'thinking_delta').map((e) => e.text).join(''), 'Thinking...');
  assert.equal(events.filter((e) => e.type === 'text_delta').map((e) => e.text).join(''), 'Hello world.');
  const end = events.find((e) => e.type === 'turn_end');
  assert.equal(end.stopReason, 'end_turn');
  assert.deepEqual(end.usage, { inputTokens: 100, outputTokens: 15, cacheRead: 20, reasoningTokens: 5 });
  assert.ok(events.some((e) => e.type === 'agent_done'));
  assert.equal(agent.running, false);
  assert.equal(agent.getMessages().length, 4);
}

// ---------- 4. tool / function calling, validation, unknown tool & maxTurns ----------
{
  let step = 0;
  const seen = [];
  const client = {
    models: {
      generateContentStream: async (req) => {
        seen.push(req);
        if (step++ === 0) {
          return asyncStream([
            { candidates: [{ content: { parts: [
              { functionCall: { id: 'c1', name: 'lookup', args: { key: 'color', opt: null } }, thoughtSignature: 'sig-tc' },
              { functionCall: { id: 'c2', name: 'nope', args: {} } },
              { functionCall: { id: 'c3', name: 'lookup', args: { wrong: 123 } } },
            ] }, finishReason: 'STOP' }] },
          ]);
        }
        return asyncStream([
          { candidates: [{ content: { parts: [{ text: 'It is blue.' }] }, finishReason: 'STOP' }] },
        ]);
      },
    },
  };
  const lookup = {
    name: 'lookup',
    description: 'Look up a value.',
    parameters: z.object({ key: z.string(), opt: z.string().optional() }),
    execute: async ({ key }) => `value:${key}`,
  };
  const agent = new VertexAgent({ client, model: 'gemini-3.8-flash', tools: [lookup] });
  const events = await collect(agent.prompt('What color?'));
  const starts = events.filter((e) => e.type === 'tool_call_start');
  const ends = events.filter((e) => e.type === 'tool_call_end');
  assert.equal(starts.length, 3);
  assert.equal(ends[0].isError, false);
  assert.equal(ends[0].result, 'value:color', 'stripNulls fallback allowed optional omitted field');
  assert.equal(ends[1].isError, true, 'unknown tool reported as error');
  assert.match(ends[1].result, /nope/);
  assert.equal(ends[2].isError, true, 'invalid args reported with hints');
  assert.match(ends[2].result, /Invalid arguments/);
  assert.equal(seen[1].contents.at(-2).parts[0].thoughtSignature, 'sig-tc', 'thoughtSignature preserved on round-trip');
  assert.equal(seen[1].contents.at(-1).parts[0].functionResponse.response.output, 'value:color');
  assert.equal(events.filter((e) => e.type === 'text_delta').map((e) => e.text).join(''), 'It is blue.');
}

{ // maxTurns stops tool loops cleanly and emits max_turns.
  const client = {
    models: {
      generateContentStream: async () => asyncStream([
        { candidates: [{ content: { parts: [{ functionCall: { id: 'loop', name: 'echo', args: { x: 'a' } } }] } }] },
      ]),
    },
  };
  const echo = { name: 'echo', description: 'Echo.', parameters: z.object({ x: z.string() }), execute: async ({ x }) => x };
  const agent = new VertexAgent({ client, model: 'gemini-3.8-flash', tools: [echo], maxTurns: 2 });
  const events = await collect(agent.prompt('Loop'));
  assert.ok(events.some((e) => e.type === 'max_turns' && e.totalTurns === 2));
}

// ---------- 5. cancellation ----------
{
  let called = 0;
  const ac = new AbortController();
  ac.abort();
  const client = { models: { generateContentStream: async () => { called++; return asyncStream([]); } } };
  const agent = new VertexAgent({ client, model: 'gemini-3.8-flash', signal: ac.signal });
  const events = await collect(agent.prompt('Hello'));
  assert.equal(called, 0, 'pre-aborted signal makes zero network calls');
  assert.equal(events.at(-1).type, 'error');
  assert.equal(events.at(-1).error.name, 'AbortError');
}

{
  const ac = new AbortController();
  let seenSignal = null;
  const client = {
    models: {
      generateContentStream: async (req) => {
        seenSignal = req.config.abortSignal;
        return asyncStream([
          { candidates: [{ content: { parts: [{ text: 'part1 ' }] } }] },
          { candidates: [{ content: { parts: [{ text: 'part2' }] } }] },
        ], { onYield: (c) => { if (c.candidates[0].content.parts[0].text === 'part1 ') ac.abort(); } });
      },
    },
  };
  const agent = new VertexAgent({ client, model: 'gemini-3.8-flash', signal: ac.signal });
  const events = await collect(agent.prompt('Stream'));
  assert.equal(seenSignal, ac.signal, 'abortSignal propagated to SDK');
  assert.equal(events.at(-1).type, 'error');
  assert.equal(events.at(-1).error.name, 'AbortError');
  assert.equal(agent.running, false);

  // setSignal allows continuing the same agent instance after an abort.
  const ac2 = new AbortController();
  agent.setSignal(ac2.signal);
  client.models.generateContentStream = async () => asyncStream([
    { candidates: [{ content: { parts: [{ text: 'recovered' }] }, finishReason: 'STOP' }] },
  ]);
  const next = await collect(agent.prompt('Again'));
  assert.equal(next.filter((e) => e.type === 'text_delta').map((e) => e.text).join(''), 'recovered');
}

// ---------- 6. error handling & retries ----------
{ // Transient 429 before any output retries and succeeds.
  let tries = 0;
  const client = {
    models: {
      generateContentStream: async () => {
        tries++;
        if (tries === 1) throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), { status: 429 });
        return asyncStream([{ candidates: [{ content: { parts: [{ text: 'ok after retry' }] }, finishReason: 'STOP' }] }]);
      },
    },
  };
  const agent = new VertexAgent({ client, model: 'gemini-3.8-flash', maxRetries: 2, retryDelayMs: 1 });
  const events = await collect(agent.prompt('Hi'));
  assert.equal(tries, 2);
  assert.ok(events.some((e) => e.type === 'retry' && e.reason === 'rate_limit'));
  assert.equal(events.filter((e) => e.type === 'text_delta').map((e) => e.text).join(''), 'ok after retry');
}

{ // Auth / ADC error is NOT retried and produces an actionable redacted message compatible with limitFrom.
  let tries = 0;
  const authErr = Object.assign(new Error('Could not load the default credentials Bearer secret_tok_123456'), { status: 401 });
  const client = { models: { generateContentStream: async () => { tries++; throw authErr; } } };
  const agent = new VertexAgent({ client, model: 'gemini-3.8-flash', maxRetries: 2, retryDelayMs: 1 });
  const events = await collect(agent.prompt('Hi'));
  assert.equal(tries, 1, 'auth errors are never retried');
  const errEvent = events.at(-1);
  assert.equal(errEvent.type, 'error');
  assert.ok(!errEvent.error.message.includes('secret_tok_123456'));
  assert.match(errEvent.error.message, /gcloud auth application-default login/);
  assert.equal(limitFrom(errEvent.error)?.kind, 'auth');
  assert.equal(classifyVertexError(Object.assign(new Error('model not found'), { status: 404 })).retryable, false);
  assert.equal(classifyVertexError(Object.assign(new Error('billing disabled'), { status: 402 })).retryable, false);
  assert.equal(classifyVertexError(Object.assign(new Error('503 unavailable'), { status: 503 })).retryable, true);
}

{ // Never retries after text has already streamed to the caller.
  let tries = 0;
  const client = {
    models: {
      generateContentStream: async () => {
        tries++;
        return asyncStream([
          { candidates: [{ content: { parts: [{ text: 'partial' }] } }] },
          Object.assign(new Error('503 unavailable'), { status: 503 }),
        ]);
      },
    },
  };
  const agent = new VertexAgent({ client, model: 'gemini-3.8-flash', maxRetries: 2, retryDelayMs: 1 });
  const events = await collect(agent.prompt('Hi'));
  assert.equal(tries, 1);
  assert.equal(events.at(-1).type, 'error');
}

// ---------- 7. Vertex AI Live backend & AI Studio preservation ----------
{
  let seen = null;
  class FakeGenAI {
    constructor(opts) { seen = opts; this.live = { connect: async (p) => ({ p }) }; }
  }
  const params = { model: 'gemini-3.8-live' };
  const out = await vertexConnect({ project: 'v-proj', location: 'global' }, async () => ({ GoogleGenAI: FakeGenAI }))(params);
  assert.equal(seen.vertexai, true);
  assert.equal(seen.project, 'v-proj');
  assert.equal(seen.location, 'global');
  assert.equal(seen.apiKey, undefined);
  assert.equal(seen.httpOptions?.apiVersion, undefined, 'uses SDK Vertex default (v1beta1), not AI Studio v1alpha');
  assert.equal(out.p, params);

  await assert.rejects(
    vertexConnect({ project: '' }, async () => ({ GoogleGenAI: FakeGenAI }))(params),
    (err) => err.code === 'vertex_project',
  );

  // AI Studio geminiConnect remains unchanged.
  let studioOpts = null;
  class FakeStudio { constructor(opts) { studioOpts = opts; this.live = { connect: async (p) => ({ p }) }; } }
  await geminiConnect('studio-key', async () => ({ GoogleGenAI: FakeStudio }))(params);
  assert.equal(studioOpts.apiKey, 'studio-key');
  assert.equal(studioOpts.httpOptions?.apiVersion, 'v1alpha');
  assert.equal(studioOpts.vertexai, undefined);
}

{ // createLive({ vertex }) opens without an API key, streams audio, handles tools & resumption.
  const calls = [];
  const connect = async (params) => {
    const sent = [];
    const s = {
      params, sent,
      sendRealtimeInput: (m) => sent.push({ realtime: m }),
      sendToolResponse: (m) => sent.push({ tool: m }),
      close: () => {},
      server: (m) => params.callbacks.onmessage(m),
      drop: (code = 1000, reason = '') => params.callbacks.onclose?.({ code, reason }),
    };
    calls.push(s);
    return s;
  };
  const out = [];
  const live = createLive({
    vertex: { project: 'v-proj', location: 'global' },
    connect,
    emit: (e) => out.push(e),
    model: 'gemini-3.8-live',
    voice: 'Charon',
    systemInstruction: 'You are Jarvis.',
  });
  await live.start();
  assert.equal(calls.length, 1);
  assert.equal(live.state, 'listening');
  live.pushAudio('AQID');
  assert.deepEqual(calls[0].sent[0], { realtime: { audio: { data: 'AQID', mimeType: 'audio/pcm;rate=16000' } } });
  calls[0].server({ sessionResumptionUpdate: { newHandle: 'vh1', resumable: true } });
  calls[0].server({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'BAUG' } }] } } });
  assert.equal(out.find((e) => e.type === 'audio')?.rate, 24000);
  calls[0].drop(1000, '');
  await tick();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].params.config.sessionResumption, { handle: 'vh1' });
  live.stop();
}

{ // Missing project fails cleanly with vertex_config (not Gemini API key instructions), without opening a socket.
  let opened = 0;
  const out = [];
  const prev = process.env.GOOGLE_CLOUD_PROJECT;
  const prevG = process.env.GCLOUD_PROJECT;
  delete process.env.GOOGLE_CLOUD_PROJECT;
  delete process.env.GCLOUD_PROJECT;
  try {
    const live = createLive({
      vertex: { project: '' },
      key: 'studio-key-should-not-be-used',
      connect: async () => { opened++; },
      emit: (e) => out.push(e),
      model: 'gemini-3.8-live',
    });
    await live.start();
    assert.equal(opened, 0);
    assert.equal(out.find((e) => e.type === 'error')?.reason, 'vertex_config');
    assert.match(out.find((e) => e.type === 'error')?.message, /project ID/i);
  } finally {
    if (prev !== undefined) process.env.GOOGLE_CLOUD_PROJECT = prev;
    if (prevG !== undefined) process.env.GCLOUD_PROJECT = prevG;
  }
  // Existing AI Studio reasonFor stays 'key'; with vertex: true it returns 'vertex_auth'.
  assert.equal(reasonFor('Could not load the default credentials.'), 'key');
  assert.equal(reasonFor('Could not load the default credentials.', { vertex: true }), 'vertex_auth');
  assert.equal(reasonFor('UNAUTHENTICATED: invalid credentials', { vertex: true }), 'vertex_auth');
  assert.equal(reasonFor('API key not valid.'), 'key');
}

// ---------- 8. Stage A.1 hardening tests ----------
{ // Fix 1: provider sign-in/sign-out never silently wipes config.provider === 'vertex'.
  const signedIn = new Set(['anthropic', 'gemini']);
  const check = (p) => signedIn.has(p);
  assert.equal(shouldKeepProvider('vertex', null, check), true, 'keep vertex on unrelated sign-in');
  assert.equal(shouldKeepProvider('vertex', 'anthropic', check), true, 'keep vertex on unrelated sign-out');
  assert.equal(shouldKeepProvider('vertex', 'vertex', check), false, 'clear vertex only if explicitly removed');
  assert.equal(shouldKeepProvider('anthropic', 'anthropic', check), false, 'existing sign-out unchanged');
  assert.equal(shouldKeepProvider('openai', null, check), false, 'existing unsigned provider still resets');
  assert.equal(shouldKeepProvider('gemini', 'openai', check), true, 'existing signed-in provider stays');
  assert.equal(shouldKeepProvider(null, null, check), false);
}

{ // Fix 2: strict liveBackend validation with zero silent fallback to AI Studio.
  assert.deepEqual(resolveLiveBackend({}), { ok: true, backend: 'aistudio' });
  assert.deepEqual(resolveLiveBackend({ liveBackend: null }), { ok: true, backend: 'aistudio' });
  assert.deepEqual(resolveLiveBackend({ liveBackend: '' }), { ok: true, backend: 'aistudio' });
  assert.deepEqual(resolveLiveBackend({ liveBackend: 'aistudio' }), { ok: true, backend: 'aistudio' });
  assert.deepEqual(resolveLiveBackend({ liveBackend: 'vertex' }), { ok: true, backend: 'vertex' });
  for (const bad of ['veretx', 'VERTEX', 'google', 123, true]) {
    const r = resolveLiveBackend({ liveBackend: bad });
    assert.equal(r.ok, false, `reject invalid liveBackend: ${String(bad)}`);
    assert.equal(r.reason, 'live_backend');
    assert.match(r.message, /Invalid liveBackend/);
  }
}

{ // Fix 3: Vertex-specific Live error texts never instruct users to add a Gemini API key.
  for (const reason of ['vertex_config', 'vertex_auth', 'live_backend']) {
    const txt = liveErrorText(reason);
    assert.ok(!/gemini key/i.test(txt), `${reason} must not mention Gemini API key`);
  }
  assert.match(liveErrorText('vertex_config'), /vertexProject/i);
  assert.match(liveErrorText('vertex_auth'), /application-default login/i);
  assert.match(liveErrorText('live_backend'), /liveBackend/i);
  assert.match(liveErrorText('key'), /Gemini key/i, 'AI Studio error text unchanged');

  // createLiveCall preserves err.reason thrown by makeBrain (e.g., invalid liveBackend).
  const asks = [];
  const call = createLiveCall({
    makeBrain: async () => { throw Object.assign(new Error('Invalid liveBackend "bad".'), { reason: 'live_backend' }); },
    ui: () => {},
    send: () => {},
    ask: async (o) => { asks.push(o.placeholder); return null; },
    toClassic: () => {},
  });
  await call.toggle();
  assert.equal(asks[0], liveErrorText('live_backend'));
}

{ // Fix 4: Live WebSocket close reasons are redacted for both Vertex and AI Studio.
  const secretClose = 'UNAUTHENTICATED Bearer secret_ws_token_123456 AIzaSyA1234567890abcdefghijklmnopqrs -----BEGIN PRIVATE KEY-----\nMIIEprivkeydata\n-----END PRIVATE KEY-----';
  for (const isVertex of [true, false]) {
    const out = [];
    let dropFn;
    const live = createLive({
      ...(isVertex ? { vertex: { project: 'v-proj', location: 'global' } } : { key: 'k' }),
      connect: async (params) => {
        dropFn = (code, reason) => params.callbacks.onclose({ code, reason });
        return { sendRealtimeInput() {}, sendToolResponse() {}, close() {} };
      },
      emit: (e) => out.push(e),
      model: 'gemini-3.8-live',
    });
    await live.start();
    dropFn(1008, secretClose);
    await tick();
    const err = out.find((e) => e.type === 'error');
    assert.equal(err.reason, isVertex ? 'vertex_auth' : 'key');
    assert.ok(!err.message.includes('secret_ws_token_123456'));
    assert.ok(!err.message.includes('AIzaSyA1234567890'));
    assert.ok(!err.message.includes('MIIEprivkeydata'));
    assert.match(err.message, /<private-key>/);
  }
}

{ // Fix 5: agentrun.mjs integrates VertexAgent for md.route === 'vertex', and VertexAgent handles background-agent tools.
  const agentrunSrc = fs.readFileSync(new URL('../agentrun.mjs', import.meta.url), 'utf8');
  assert.match(agentrunSrc, /import \{ VertexAgent \} from '\.\/vertex\.mjs'/);
  assert.match(agentrunSrc, /md\.route === 'vertex'/);
  let finished = null;
  let step = 0;
  const client = {
    models: {
      generateContentStream: async () => {
        if (step++ === 0) {
          return asyncStream([{ candidates: [{ content: { parts: [{ functionCall: { id: 'f1', name: 'finish', args: { outcome: 'done' } } }] }, finishReason: 'STOP' }] }]);
        }
        return asyncStream([{ candidates: [{ content: { parts: [{ text: 'Finished.' }] }, finishReason: 'STOP' }] }]);
      },
    },
  };
  const finishTool = { name: 'finish', description: 'Finish.', parameters: z.object({ outcome: z.string() }), execute: async ({ outcome }) => { finished = outcome; return 'Saved'; } };
  const bg = new VertexAgent({ client, model: 'gemini-3.8-flash', tools: [finishTool], priorMessages: [], transformContext: (m) => m });
  const events = await collect(bg.prompt('Do task'));
  assert.equal(finished, 'done');
  assert.ok(events.some((e) => e.type === 'agent_done'));
}

// ---------- 9. Stage C1: separate Live location, Windows liveTalk & mic privacy settings ----------
{
  assert.equal(VERTEX_DEFAULT_LOCATION, 'global', 'text location stays global');
  assert.equal(VERTEX_DEFAULT_LIVE_LOCATION, 'asia-south1', 'Live location defaults to asia-south1');

  const textCfg = resolveVertexConfig({ project: 'example-project' }, {});
  const liveCfg = resolveVertexLiveConfig({ project: 'example-project' }, { GOOGLE_CLOUD_LOCATION: 'global' });
  assert.equal(textCfg.location, 'global');
  assert.equal(liveCfg.location, 'asia-south1', 'Live location never silently inherits text GOOGLE_CLOUD_LOCATION');

  const liveOverride = resolveVertexLiveConfig({ project: 'example-project', liveLocation: 'us-central1' }, { GOOGLE_CLOUD_LIVE_LOCATION: 'eu' });
  assert.equal(liveOverride.location, 'us-central1');

  const liveEnv = resolveVertexLiveConfig({ project: 'example-project' }, { GOOGLE_CLOUD_LIVE_LOCATION: 'us-central1', GOOGLE_CLOUD_LOCATION: 'global' });
  assert.equal(liveEnv.location, 'us-central1');

  const liveBad = resolveVertexLiveConfig({ project: 'example-project', liveLocation: 'bad/loc' }, {});
  assert.equal(liveBad.ok, false);
  assert.equal(liveBad.reason, 'location');

  // Windows Live gate enabled without Classic speech model; Classic & Linux unchanged.
  assert.equal(canLiveTalk('darwin', 'live'), true);
  assert.equal(canLiveTalk('win32', 'live'), true);
  assert.equal(canLiveTalk('linux', 'live'), false);
  assert.equal(canLiveTalk('win32', 'classic'), false);
  assert.equal(canLiveTalk('darwin', 'classic'), false);

  // OS microphone privacy URI.
  assert.equal(micSettingsUrl('win32'), 'ms-settings:privacy-microphone');
  assert.equal(micSettingsUrl('darwin'), 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
  assert.equal(micSettingsUrl('linux'), null);

  // Ensure sidekick.mjs wires vertexLiveOpts ONLY to Live and keeps text/agents on vertexOpts.
  const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(side, /vertexLocation:\s*VERTEX_DEFAULT_LOCATION/);
  assert.match(side, /vertexLiveLocation:\s*VERTEX_DEFAULT_LIVE_LOCATION/);
  assert.equal((side.match(/vertexLiveOpts\(\)/g) ?? []).length, 1, 'called only by liveCall.makeBrain');
  assert.match(side, /vertex:\s*vertexLiveOpts\(\)/);
  assert.match(side, /new VertexAgent\(\{ \.\.\.common, \.\.\.vertexOpts\(\) \}\)/);
  assert.match(side, /const liveTalk = \(\) => canLiveTalk\(process\.platform, voiceModeOf\(config\)\)/);
  assert.match(side, /micSettingsUrl\(process\.platform\)/);
}

// ---------- 10. Stage D2: Classic/Live audio guards, CLI Live, error wording & 1008 classification ----------
{
  // Vertex config, model/region, and platform-neutral mic permission error texts.
  const vcfg = liveErrorText('vertex_config');
  assert.match(vcfg, /vertexLiveLocation/);
  assert.match(vcfg, /GOOGLE_CLOUD_LIVE_LOCATION/);
  assert.doesNotMatch(vcfg, /\bvertexLocation\b/);
  assert.doesNotMatch(vcfg, /\bGOOGLE_CLOUD_LOCATION\b/);

  const vmodel = liveErrorText('vertex_model');
  assert.match(vmodel, /liveModel/);
  assert.match(vmodel, /vertexLiveLocation/);
  assert.match(vmodel, /GOOGLE_CLOUD_LIVE_LOCATION/);

  const micPerm = liveErrorText('mic_permission');
  assert.doesNotMatch(micPerm, /macOS/i);
  assert.match(micPerm, /Privacy settings/);

  // Vertex WS close code 1008 publisher-model error classifies as vertex_model (auth, quota & AI Studio unchanged).
  const modelClose = 'Publisher model projects/example-project/locations/global/publishers/google/models/gemini-3.8-live was not found or your project does not have access to it.';
  assert.equal(reasonFor(modelClose, { vertex: true, code: 1008 }), 'vertex_model');
  assert.equal(reasonFor('your project does not have access to this model', { vertex: true, code: 1008 }), 'vertex_model');
  assert.equal(reasonFor('PERMISSION_DENIED: your project does not have access', { vertex: true, code: 1008 }), 'vertex_auth');
  assert.equal(reasonFor('RESOURCE_EXHAUSTED: quota exceeded', { vertex: true, code: 1008 }), 'quota');
  assert.equal(reasonFor('Policy violation: bad input', { vertex: true, code: 1008 }), null);
  assert.equal(reasonFor('your project does not have access', { vertex: false, code: 1008 }), null);
  assert.equal(reasonFor('does not have access', { vertex: true, code: 1011 }), null);
  assert.equal(reasonFor('UNAUTHENTICATED: bad creds', { vertex: true, code: 1008 }), 'vertex_auth');
  assert.equal(reasonFor('API key not valid.', { vertex: false, code: 1007 }), 'key');
  assert.equal(reasonFor('Internal error', { vertex: true, code: 1011 }), null);

  // Full createLive close handling emits reason 'vertex_model' on 1008 publisher-model close.
  const out = [];
  let dropFn;
  const live = createLive({
    vertex: { project: 'example-project', location: 'global' },
    connect: async (params) => {
      dropFn = (code, reason) => params.callbacks.onclose({ code, reason });
      return { sendRealtimeInput() {}, sendToolResponse() {}, close() {} };
    },
    emit: (e) => out.push(e),
    model: 'gemini-3.8-live',
  });
  await live.start();
  dropFn(1008, modelClose);
  await tick();
  const err = out.find((e) => e.type === 'error');
  assert.equal(err?.reason, 'vertex_model');

  // Sidekick wiring: Classic TTS never starts or stops over an open Live call; CLI --talk works in Live without Parakeet.
  const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(side, /const voice = liveCall\.open \? null : \(VOICE_ON\(\) \? speech\.start\(\) : \(speech\.stop\(\), null\)\);/);
  assert.match(side, /function speakLine\(text, mood = 'happy'\) \{\r?\n  say\(text, mood\);\r?\n  const v = config\.replies === 'voice' && !liveCall\.open \? speech\.start\(\) : null;/);
  assert.match(side, /async function playTour\(\) \{[^]*?VOICE_ON\(\) && !liveCall\.open \? speech\.start\(\) : null;/);
  assert.match(side, /async function playShowcase\(\) \{[^]*?VOICE_ON\(\) && !liveCall\.open \? speech\.start\(\) : null;/);
  assert.match(side, /if \(changed && VOICE_ON\(\) && !busy && !liveCall\.open\)/);
  assert.match(side, /if \(mode === 'text'\) \{ if \(!liveCall\.open\) speech\.stop\(\); speech\.stopWarm\?\.\(\); \}/);
  assert.match(side, /if \(VOICE_ON\(\) && !liveCall\.open\) speech\.prewarm\(\);/);
  assert.match(side, /if \(action !== 'talk' \|\| !VOICE_OK\) return;\r?\n  if \(liveTalk\(\)\) \{ send\(\{ type: 'talk_toggle' \}\); return; \}/);
  assert.match(side, /let liveCallOpen = \(\) => false;/);
  assert.match(side, /isLive: \(\) => liveCallOpen\(\),/);
  assert.match(side, /liveCallOpen = \(\) => liveCall\.open;/);
}

// ---------- 11. Stage D3: Settings & Onboarding Vertex UI wiring & safe ADC status ----------
{
  const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
  assert.match(side, /function vertexStatus\(\)/);
  assert.match(side, /return \{ adcDetected, projectFromEnv \};/, 'never exposes ADC path or contents');
  assert.match(side, /function switchLiveBackend\(backend\)/);
  assert.match(side, /if \(!was\.ok \|\| was\.backend !== backend\) liveCall\.hangUp\('switch'\);/);
  assert.match(side, /const prevProject = config\.vertexProject \|\| null;/);
  assert.match(side, /const prevLiveLocation = config\.vertexLiveLocation \|\| VERTEX_DEFAULT_LIVE_LOCATION;/);
  assert.match(side, /const changed = prevProject !== cleaned\.project \|\| prevLiveLocation !== liveCheck\.location;/);
  assert.match(side, /if \(changed && liveCall\.open\) liveCall\.hangUp\('switch'\);/);
  assert.match(side, /\/\^livebackend_\(aistudio\|vertex\)\$\/\.test\(id\)\) switchLiveBackend\(id\.slice\(12\)\);/);
  assert.match(side, /m\.type === 'panel_vertex'\) \{ saveVertexSettings\(m, panelNote\); panel\(\); \}/);
  assert.match(side, /m\.type === 'ob_livebackend'\) \{ switchLiveBackend\(m\.backend\); obState\(\); \}/);
  assert.match(side, /m\.type === 'ob_vertex'\)/);
  assert.match(side, /if \(saved\) obState\(\);\r?\n    if \(result\) ob\(result\);/);
  assert.match(side, /voiceMode: voiceModeOf\(config\), \.\.\.vertexUiState\(\), replies:/);
  assert.match(side, /voiceMode: voiceModeOf\(config\), \.\.\.vertexUiState\(\), \/\/ the step-2 pick/);
  const panel = fs.readFileSync(new URL('../../../panel/panel.js', import.meta.url), 'utf8');
  assert.match(panel, /picks\('Live backend'/);
  assert.match(panel, /panel_vertex/);
  assert.match(panel, /Never paste service-account JSON keys/);
  const obJs = fs.readFileSync(new URL('../../../onboarding/onboarding.js', import.meta.url), 'utf8');
  assert.match(obJs, /ob_livebackend/);
  assert.match(obJs, /ob_vertex/);
  assert.match(obJs, /Google Cloud Vertex AI/);
  assert.match(obJs, /ai\.vertexNote \?\?/);
  assert.match(obJs, /onNext: \(\) => ai\.next\(\)/);
  assert.match(obJs, /if \(ai\.vertexDirty\(\)\) \{ ai\.saveVertex\(true\); return true; \}/);
  assert.match(obJs, /if \(advance && at\('ai'\)\) forward\(\);/);
}

// ---------- 12. Stage D3.1.1: Behavioural saveVertexSettings normalized hang-up check ----------
{
  const { cleanVertexProject } = await import('../voicemode.mjs');
  const makeHarness = (initialConfig, open = true) => {
    const config = { ...initialConfig };
    const hangUps = [];
    const notes = [];
    const liveCall = { get open() { return open; }, hangUp(why) { hangUps.push(why); } };
    const saveVertexSettings = (m, note) => {
      const cleaned = cleanVertexProject(m?.project);
      if (!cleaned.ok) { note?.(cleaned.message, true); return false; }
      const liveLocation = String(m?.liveLocation ?? '').trim() || 'asia-south1';
      const location = String(m?.location ?? '').trim() || 'global';
      const prevProject = config.vertexProject || null;
      const prevLiveLocation = config.vertexLiveLocation || 'asia-south1';
      const changed = prevProject !== cleaned.project || prevLiveLocation !== liveLocation;
      config.vertexProject = cleaned.project;
      config.vertexLiveLocation = liveLocation;
      config.vertexLocation = location;
      if (changed && liveCall.open) liveCall.hangUp('switch');
      return true;
    };
    return { config, hangUps, notes, saveVertexSettings };
  };

  // Saving blank over undefined (env-provided project) and default region must NOT hang up.
  const h1 = makeHarness({});
  assert.equal(h1.saveVertexSettings({ project: '', liveLocation: 'asia-south1', location: 'global' }), true);
  assert.deepEqual(h1.hangUps, []);

  // Changing actual project or Live region MUST hang up.
  const h2 = makeHarness({ vertexProject: 'example-project', vertexLiveLocation: 'asia-south1' });
  assert.equal(h2.saveVertexSettings({ project: 'other-project', liveLocation: 'asia-south1', location: 'global' }), true);
  assert.deepEqual(h2.hangUps, ['switch']);

  // Text-only region change does NOT hang up an active Live call.
  const h3 = makeHarness({ vertexProject: 'example-project', vertexLiveLocation: 'asia-south1', vertexLocation: 'global' });
  assert.equal(h3.saveVertexSettings({ project: 'example-project', liveLocation: 'asia-south1', location: 'us-central1' }), true);
  assert.deepEqual(h3.hangUps, []);

  // Invalid project ID aborts without changing config or hanging up.
  const h4 = makeHarness({ vertexProject: 'example-project', vertexLiveLocation: 'asia-south1' });
  assert.equal(h4.saveVertexSettings({ project: 'AIzaFakeKey123456', liveLocation: 'us-central1', location: 'global' }, (t, bad) => h4.notes.push({ t, bad })), false);
  assert.equal(h4.config.vertexProject, 'example-project');
  assert.equal(h4.config.vertexLiveLocation, 'asia-south1');
  assert.deepEqual(h4.hangUps, []);
  assert.equal(h4.notes[0]?.bad, true);
}

console.log('vertex tests: passed');
