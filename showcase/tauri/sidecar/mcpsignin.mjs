// Sign-ins to connections that never hang. gg's client waits for the browser on one fixed port for up to 3 minutes and
// can't be told to stop, and it waits even when no page was ever opened: then nothing happens, and no other sign-in can
// start. So: a sign-in the service has taken back is left out of the next one, which opens the page, and every wait can
// be ended, which frees the port.
import http from 'node:http';

const fresh = new Set(); // connections whose sign-in now under way leaves the saved one out
/** Teaches gg's OAuth provider what to do when the service says a sign-in or an app registration is no longer good: try
 *  without it. Only during a Sign in, and only in memory: what's saved stays until the new one is there. */
export function leaveOutRefused(Provider) {
  const p = Provider?.prototype;
  if (!p?.tokens || p.invalidateCredentials) return; // gg does it itself by now
  const { tokens, saveTokens, clientInformation, saveClientInformation } = p;
  const out = (it, what) => !!it.onRedirect && (it.refused?.has(what) || (what === 'tokens' && fresh.has(it.serverName)));
  Object.assign(p, {
    invalidateCredentials(what) { (this.refused ??= new Set()).add(what); },
    async tokens(...a) { return out(this, 'tokens') ? undefined : tokens.apply(this, a); },
    async saveTokens(...a) { await saveTokens.apply(this, a); this.refused?.delete('tokens'); fresh.delete(this.serverName); },
    async clientInformation(...a) { return out(this, 'client') && !this.clientId ? undefined : clientInformation.apply(this, a); },
    async saveClientInformation(...a) { await saveClientInformation.apply(this, a); this.refused?.delete('client'); },
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// What the browser would bring back after a no: it ends gg's wait. Sent by http, so nothing else sees it.
const sayNo = (port) => new Promise((r) => { http.get({ host: '127.0.0.1', port, path: '/oauth/callback?error=stopped', agent: false, timeout: 1000 }, (res) => { res.resume(); res.on('close', r); }).on('error', r).on('timeout', function () { this.destroy(); }); });

/** Runs one sign-in at a time. port: where gg waits; noPageMs: how long one may go on without opening a page. */
export function createSignIns({ port, noPageMs = 15_000 }) {
  const all = new Map(); // name → { url, why, over, since }
  async function end(w, why) {
    w.why ??= why;
    // Not in its first moment: until it's listening, that port may be another app's.
    while (!w.over) { if (Date.now() - w.since > 500) await sayNo(port); if (!w.over) await sleep(200); }
  }
  return {
    /** login(onUrl) is gg's. → its answer, with asked (a page opened) and noPage (it would never have opened one).
     *  without: leave the saved sign-in out from the start. */
    async run(name, login, onUrl, { without = false } = {}) {
      const before = [...all.values()], w = { url: null, why: null, over: false, noPage: false, since: Infinity };
      all.set(name, w);
      let timer;
      try {
        for (const b of before) await end(b, 'Another sign-in was started.');
        if (w.why) return { ok: false, error: w.why, asked: false };
        if (without) fresh.add(name);
        w.since = Date.now();
        timer = setTimeout(() => { if (!w.url && !w.why) { w.noPage = true; end(w, 'Its sign-in page never opened.'); } }, noPageMs);
        const r = await login((u) => { if (w.why) return; w.url = u; return onUrl(u); }); // over already: no page for it
        return { ...(r.ok || !w.why ? r : { ...r, error: w.why }), asked: !!w.url, noPage: w.noPage && !w.url };
      } finally {
        clearTimeout(timer);
        w.over = true;
        if (without) fresh.delete(name);
        if (all.get(name) === w) all.delete(name);
      }
    },
    /** The page it's waiting for, once more. */
    again(name, onUrl) { const u = all.get(name)?.url; if (u) onUrl(u); },
    /** Ends it, if it's waiting; why: what its caller is told. */
    stop(name, why) { const w = all.get(name); if (w) end(w, why); },
  };
}
