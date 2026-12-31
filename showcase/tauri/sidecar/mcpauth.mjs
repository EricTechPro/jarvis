// The sign-ins of Jarvis' connections (OAuth tokens, and the app registration with its client secret), kept in the
// secret store (secrets.mjs). gg's MCP client would keep them unencrypted in ~/.gg/mcp-auth.json, a file GG Coder also
// uses, by connection name; keepSignins swaps that storage inside this process, so Jarvis never reads, changes or
// deletes anything there.
import { createHash } from 'node:crypto';

const sha = (s) => createHash('sha256').update(s).digest('hex');
// The macOS helper takes at most 4096 characters per secret and trims it, and tokens can be longer: base64, in parts.
const PART = 3900, MAX_PARTS = 16;
/** A connection being tried out before it replaces a saved one: its sign-in is only ever in memory. */
export const trialName = (name) => `${name}#new`;
const isTrial = (name) => name.endsWith('#new');

/** secrets: { get, set, delete }. get/patch/clear work on one connection's record: { clientInformation, tokens } are
 *  saved; what a sign-in under way needs (codeVerifier, state) stays in memory. */
export function createSignins({ secrets, log = () => {} }) {
  const mem = new Map(), loading = new Map();
  let queue = Promise.resolve();
  const inTurn = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };
  const key = (name, i) => `mcp-auth-${sha(name).slice(0, 16)}-${i}`;
  const partsOf = (first) => { const m = /^(\d{1,2})\.([0-9a-f]{8})\.(.*)$/s.exec(first ?? ''); return m && { count: Number(m[1]), sum: m[2], data: m[3] }; };

  async function load(name) {
    const head = partsOf(await secrets.get(key(name, 0)));
    if (!head || head.count < 1 || head.count > MAX_PARTS) return {};
    let data = head.data;
    for (let i = 1; i < head.count; i++) data += await secrets.get(key(name, i)) ?? '';
    // Saved halfway (the app quit in between): not a sign-in, so it's asked for again.
    if (sha(data).slice(0, 8) !== head.sum) return {};
    try { return JSON.parse(Buffer.from(data, 'base64').toString('utf8')); } catch { return {}; }
  }
  async function record(name) {
    if (mem.has(name)) return mem.get(name);
    if (isTrial(name)) return {};
    if (!loading.has(name)) loading.set(name, load(name).finally(() => loading.delete(name)));
    let r;
    // Not remembered when the store can't be read (a locked keychain): the next read tries again.
    try { r = await loading.get(name); } catch (e) { log('mcp_signin', { name, error: `couldn't read the store: ${String(e?.message ?? e).slice(0, 100)}` }); return {}; }
    if (!mem.has(name)) mem.set(name, r);
    return mem.get(name);
  }
  const wipe = async (name, from = 0) => {
    const count = partsOf(await secrets.get(key(name, 0)))?.count ?? 0;
    for (let i = Math.min(count, MAX_PARTS); i-- > from;) await secrets.delete(key(name, i));
  };
  const save = (name) => inTurn(async () => {
    const { clientInformation, tokens } = mem.get(name) ?? {};
    if (!clientInformation && !tokens) return wipe(name);
    const { id_token: _unused, ...kept } = tokens ?? {};
    const data = Buffer.from(JSON.stringify({ ...(clientInformation ? { clientInformation } : {}), ...(tokens ? { tokens: kept } : {}) })).toString('base64');
    const count = Math.ceil(data.length / PART);
    if (count > MAX_PARTS) throw new Error('the sign-in is too large to keep');
    await wipe(name, count);
    for (let i = count; i-- > 0;) await secrets.set(key(name, i), `${i ? '' : `${count}.${sha(data).slice(0, 8)}.`}${data.slice(i * PART, (i + 1) * PART)}`);
  });

  const self = {
    get: async (name) => ({ ...await record(name) }),
    /** Merged into the record (undefined takes a field out). When the store refuses, it works until Jarvis quits. */
    async patch(name, fields) {
      const before = await record(name);
      const r = { ...(mem.get(name) ?? before), ...fields };
      for (const k of Object.keys(r)) if (r[k] === undefined) delete r[k];
      mem.set(name, r);
      if (isTrial(name) || !('clientInformation' in fields || 'tokens' in fields)) return;
      await save(name).catch((e) => log('mcp_signin', { name, error: `not saved, so it lasts until Jarvis quits: ${String(e?.message ?? e).slice(0, 100)}` }));
    },
    /** The record becomes exactly this. */
    put: (name, r) => self.patch(name, { clientInformation: undefined, tokens: undefined, codeVerifier: undefined, state: undefined, ...r }),
    async clear(name) {
      if (isTrial(name)) return void mem.delete(name);
      mem.set(name, {});
      await inTurn(() => wipe(name));
    },
    hasTokens: async (name) => !!(await record(name)).tokens?.access_token,
    /** Without waiting: false until the record was read once (connecting reads it). */
    signedIn: (name) => !!mem.get(name)?.tokens?.access_token,
  };
  return self;
}

/** Makes gg's OAuth store class keep everything in `signins`. Throws if a gg update changed the class, rather than let
 *  tokens go to its file. */
export function keepSignins(Store, signins) {
  const p = Store?.prototype;
  for (const m of ['get', 'patch', 'clear', 'hasTokens', 'readAll', 'writeAll']) if (typeof p?.[m] !== 'function') throw new Error(`gg's sign-in store has no ${m}(): Jarvis can't keep sign-ins safely with this version.`);
  const never = async () => { throw new Error('Jarvis keeps sign-ins in the secret store, not in a file.'); };
  Object.assign(p, {
    get: (name) => signins.get(name), patch: (name, fields) => signins.patch(name, fields), clear: (name) => signins.clear(name), hasTokens: (name) => signins.hasTokens(name),
    setClient: (name, id, secret) => signins.put(name, { clientInformation: { client_id: id, ...(secret ? { client_secret: secret } : {}) } }),
    readAll: never, writeAll: never,
  });
}
