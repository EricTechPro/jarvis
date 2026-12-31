// Sign-ins to connections that never hang. gg's client waits for the browser on one fixed port for up to 3 minutes and
// can't be told to stop, and it waits even when no page was ever opened: then nothing happens, and no other sign-in can
// start. So: a sign-in the service has taken back is left out of the next one, which opens the page, and every wait can
// be ended, which frees the port.
import http from 'node:http';

let active = null; // told whenever the sign-in under way is about to send something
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
    async tokens(...a) { if (this.onRedirect) active?.(); return out(this, 'tokens') ? undefined : tokens.apply(this, a); },
    async saveTokens(...a) { await saveTokens.apply(this, a); this.refused?.delete('tokens'); fresh.delete(this.serverName); },
    async clientInformation(...a) { return out(this, 'client') && !this.clientId ? undefined : clientInformation.apply(this, a); },
    async saveClientInformation(...a) { await saveClientInformation.apply(this, a); this.refused?.delete('client'); },
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// What the browser would bring back after a no: it ends gg's wait. Sent by http, so nothing else sees it.
const sayNo = (port) => new Promise((r) => { http.get({ host: '127.0.0.1', port, path: '/oauth/callback?error=stopped', agent: false, timeout: 1000 }, (res) => { res.resume(); res.on('close', r); }).on('error', r).on('timeout', function () { this.destroy(); }); });

/** One sign-in at a time. port: where gg waits; noPageMs: how long gg may do nothing without having opened a page. */
export function createSignIns({ port, noPageMs = 15_000 }) {
  const all = new Map(); // name → its sign-in, from the moment it's asked for
  // Ends gg's wait. Only once it does wait for the browser: before that a no would reach nobody, and until it's listening
  // the port may be another app's.
  async function release(w) {
    while (w.busy) { if (w.silent || (w.asked && Date.now() - w.asked > 300)) await sayNo(port); if (w.busy) await sleep(100); }
  }
  // gives: what it got by then still counts (another one only needs the port).
  const end = (w, why, gives = false) => { if (!w.why || (w.gives && !gives)) Object.assign(w, { why, gives }); return release(w); };
  return {
    /** Starts one: attempt() runs gg's login, done() ends it, why: what stopped it. */
    open(name) {
      const w = { why: null, gives: false, url: null, busy: false, asked: 0, silent: false };
      all.set(name, w);
      return {
        get why() { return w.gives ? null : w.why; },
        done() { if (all.get(name) === w) all.delete(name); },
        /** login(onUrl) is gg's. → its answer, with asked (a page opened) and noPage (it failed, and would never have
         *  opened one). without: leave the saved sign-in out from the start. */
        async attempt(login, onUrl, { without = false } = {}) {
          const list = [...all.values()];
          for (const b of list.slice(0, Math.max(0, list.indexOf(w)))) await end(b, 'Another sign-in was started.', true); // the ones before it
          if (w.why) return { ok: false, error: w.why, asked: false, noPage: false };
          let timer, noPage = false;
          Object.assign(w, { busy: true, asked: 0, silent: false, url: null });
          if (without) fresh.add(name);
          // gg asks for the saved sign-in before everything it sends. No page and nothing sent for this long: it waits for
          // a page that will never open.
          active = () => { clearTimeout(timer); timer = setTimeout(() => { if (w.asked) return; w.silent = noPage = true; release(w); }, noPageMs); };
          active();
          try {
            const r = await login((u) => { w.asked = Date.now(); if (w.why) return; w.url = u; return onUrl(u); }); // stopped: no page for it
            const ok = r.ok && (!w.why || w.gives);
            return { ...r, ok, error: ok ? null : w.why ?? (noPage ? 'Its sign-in page never opened.' : r.error), asked: !!w.url, noPage: noPage && !ok && !w.why };
          } finally {
            clearTimeout(timer); active = null; w.busy = false;
            if (without) fresh.delete(name);
          }
        },
      };
    },
    /** The page it's waiting for, once more. */
    again(name, onUrl) { const u = all.get(name)?.url; if (u) onUrl(u); },
    /** Ends it, if there is one; why: what its caller is told. */
    stop(name, why) { const w = all.get(name); if (w) end(w, why); },
  };
}
