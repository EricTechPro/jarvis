// What Sidekick may do on its own, what needs a yes from the user first, and what it never does.
// Pure functions so every rule is tested (test/safety.test.mjs). When unsure, ask; never guess "safe".
import dns from 'node:dns/promises';
import fs from 'node:fs';
import nodePath from 'node:path';
import { TOO_MANY, UNKNOWN, argvPosix, argvWin, braceCount, cmdInner, expandBraces, flatMost, isPsDelete, isWinHome, judgeAll, looksLikeWipe, massLoss, psDeletes, resolveTarget, shInner, splitWin, substitutions, unwrap, winDelete } from './deletes.mjs';
// Rules work on forward-slash paths everywhere, so a Windows path (C:\Users\ken\.ssh) meets the same checks.
const path = nodePath.posix;
const slash = (p) => String(p ?? '').replace(/\\/g, '/');
const isAbs = (p) => p.startsWith('/') || /^[a-z]:\//i.test(p);

export const SAFE = 'safe', ASK = 'ask', BLOCK = 'block';
const verdict = (level, reason = '') => ({ level, reason });
// `always`: asked every time, even with "Skip Allow prompts" on. For a recursive delete whose target can't be told.
const askAlways = (reason = "I can't tell exactly what that would delete, so I always ask first.") => ({ ...verdict(ASK, reason), always: true });

// Secrets: keys, tokens, passwords, browser cookies and the keychain. Never read, never sent anywhere.
const SECRET = [
  /(^|\/)\.ssh(\/|$)/, /(^|\/)\.gnupg(\/|$)/, /(^|\/)\.aws(\/|$)/, /(^|\/)\.azure(\/|$)/, /(^|\/)\.kube\/config$/,
  /(^|\/)\.docker\/config\.json$/, /(^|\/)\.netrc$/, /(^|\/)\.npmrc$/, /(^|\/)\.pypirc$/, /(^|\/)\.git-credentials$/,
  /(^|\/)\.config\/gh(\/|$)/, /(^|\/)\.config\/gcloud(\/|$)/, /(^|\/)\.gg\/auth\.json$/, /(^|\/)Jarvis\/Data\/secrets\.json$/i, /(^|\/)\.tauri(\/|$)/,
  /(^|\/)Library\/Keychains(\/|$)/, /(^|\/)Library\/Cookies(\/|$)/, /\/(Cookies|Login Data|Web Data)(-journal)?$/,
  /(^|\/)\.env(\.[\w-]+)?$/, /\.(pem|p12|pfx|key|keystore|jks)$/i, /(^|\/)id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/,
  /(^|\/)\.(bash|zsh|fish)_history$/, /(^|\/)\.zsh_sessions(\/|$)/,
  /(^|\/)AppData\/(Roaming\/Microsoft\/(Credentials|Protect|Crypto)|Local\/Microsoft\/Credentials)(\/|$)/i, /\/(User Data|Profiles)\/.*\/(Cookies|Login Data|logins\.json|key4\.db)$/i,
  // Linux: GNOME's keyring and KDE's wallet, pass, the NSS certificate store and Firefox's saved logins and cookies.
  /(^|\/)\.local\/share\/(keyrings|kwalletd)(\/|$)/, /(^|\/)\.password-store(\/|$)/, /(^|\/)\.pki(\/|$)/,
  /(^|\/)\.mozilla\/.*\/(cookies\.sqlite|logins\.json|key4\.db|cert9\.db)$/,
];
// Other apps' private data and synced libraries: reading these sets off macOS privacy prompts.
const PRIVATE = [
  /(^|\/)Library\/(Containers|Group Containers|Application Support\/com\.apple\.TCC|Mail|Messages|Safari|Calendars|Photos|Accounts)(\/|$)/,
  /(^|\/)Pictures\/Photos Library\.photoslibrary(\/|$)/, /(^|\/)Music\/(Music|iTunes)(\/|$)/,
  /(^|\/)AppData\/Local\/Packages(\/|$)/i,
];
// Writing here could let something run on its own later, or break the Mac.
const NO_WRITE = [
  /(^|\/)\.(zshrc|zprofile|zshenv|zlogin|bashrc|bash_profile|profile|login|inputrc)$/, /(^|\/)\.config\/fish(\/|$)/,
  /(^|\/)Library\/(LaunchAgents|LaunchDaemons|StartupItems|Preferences|Keychains|Application Support\/com\.apple)(\/|$)/,
  /(^|\/)\.gitconfig$/, /(^|\/)\.ssh(\/|$)/, /(^|\/)\.gg(\/|$)/, /(^|\/)Jarvis\/(Skills|Data)(\/|$)/i, /(^|\/)\.tauri(\/|$)/, /\.app(\/|$)/, /(^|\/)crontab$/,
  /\/Start Menu\/Programs\/Startup(\/|$)/i, /(^|\/)Documents\/(Windows)?PowerShell\/.*profile\.ps1$/i, /^[a-z]:\/(Windows|Program Files( \(x86\))?|ProgramData)(\/|$)/i,
  // Linux: what starts at login (autostart entries, systemd user units, session environment), app launchers and
  // D-Bus services (each names a program the desktop runs), and the X session's startup files.
  /(^|\/)\.config\/(autostart|autostart-scripts|systemd|environment\.d|plasma-workspace\/(env|shutdown))(\/|$)/,
  /(^|\/)\.local\/share\/(systemd|dbus-1|applications|kservices[56]?)(\/|$)/, /\.desktop$/i,
  /(^|\/)\.(xprofile|xinitrc|xsession|xsessionrc|pam_environment|bash_login|bash_logout)$/,
];
const SYSTEM_ROOTS = ['/System', '/usr', '/bin', '/sbin', '/etc', '/private', '/Library', '/Applications', '/var', '/opt', '/cores'];

const norm = (p, home) => {
  const s = slash(p).trim(), h = slash(home);
  const abs = s === '~' ? h : s.startsWith('~/') ? path.join(h, s.slice(2)) : isAbs(s) ? s : path.join(h, s);
  return path.normalize(abs).replace(/(.)\/$/, '$1');
};
const rel = (abs, home) => { const h = slash(home); return abs === h ? '' : abs.startsWith(h + '/') ? abs.slice(h.length + 1) : abs; };
// Where a path really leads once symlinks are followed (also a dangling link, or a path not made yet): a link in a
// harmless folder can point into ~/.ssh or a startup file.
// While one command is checked (classifyCommand, which never waits), each path is looked up on disk once: a loop
// names the same ones hundreds of times.
let followed = null, looked = null;
function realOf(abs) {
  if (!followed) return follow(abs);
  if (!followed.has(abs)) followed.set(abs, follow(abs));
  return followed.get(abs);
}
function follow(abs, depth = 0) {
  if (depth > 8) return abs;
  try { return slash(fs.realpathSync.native(abs)); } catch {}
  const rest = [];
  let at = abs;
  for (let i = 0; i < 64; i++) {
    try {
      const st = fs.lstatSync(at);
      if (st.isSymbolicLink()) { const t = slash(fs.readlinkSync(at)); return follow(path.join(isAbs(t) ? t : path.join(path.dirname(at), t), ...rest), depth + 1); }
      return path.join(slash(fs.realpathSync.native(at)), ...rest);
    } catch {
      const up = path.dirname(at);
      if (up === at) return abs;
      rest.unshift(path.basename(at)); at = up;
    }
  }
  return abs;
}
// The same path and where it really leads: every rule is checked against both.
// Windows puts a drive on a /-path (/tmp → D:/tmp) and may change letter case: that's the same path, not a link.
const samePath = (a, b) => { const k = (p) => (process.platform === 'win32' ? p.replace(/^[a-z]:(?=\/)/i, '').toLowerCase() : p); return k(a) === k(b); };
const bothOf = (abs) => { const r = realOf(abs); return samePath(r, abs) ? [abs] : [abs, r]; };

// Buttons that delete, pay, send or sign out: Sidekick needs the user's yes before clicking one,
// even if it was asked to "show" it. Kept in sync with RISKY in hands/main.swift.
export const RISKY_CLICK = /(?:^|[^\p{L}])(delete|remove|erase|destroy|wipe|reset|deactivate|close (my |your )?account|cancel (my |your |the )?(subscription|plan|membership|account|order)|unsubscribe|pay|purchase|buy|place (the |your )?order|checkout|check out|confirm (payment|order|purchase|transfer)|send|transfer|withdraw|uninstall|empty trash|discard|sign out|log out|logout|format|revoke|publish|eliminar|borrar|pagar|comprar|enviar|cerrar sesi[oó]n|supprimer|effacer|payer|acheter|envoyer|se d[eé]connecter|d[eé]connexion|l[oö]schen|entfernen|bezahlen|kaufen|senden|abmelden|excluir|apagar|terminar sess[aã]o|elimina|cancella|paga|acquista|invia|esci|verwijderen|betalen|kopen|verzenden|uitloggen|afmelden|padam|hapus|bayar|beli|hantar|kirim|log keluar|nyahlanggan)(?![\p{L}])|删除|刪除|移除|清空|支付|付款|购买|購買|发送|發送|退出登录|登出|注销|削除|消去|支払|購入|送信|ログアウト|退会|삭제|결제|구매|전송|보내기|로그아웃/iu;
export const isRiskyClick = (label) => RISKY_CLICK.test(String(label ?? ''));
// Which kind of risky click a label is ("Delete post" → "delete"), so one yes can cover the same kind and no other.
export function riskyKind(label) {
  const m = RISKY_CLICK.exec(String(label ?? ''));
  return m ? (m[1] ?? m[0]).toLowerCase().replace(/\s+/g, ' ') : null;
}

/** Tool arguments as they go in the activity log: anything typed into fields or files becomes its length. */
export function redactArgs(name, args = {}) {
  const len = (t) => `[${String(t ?? '').length} chars]`;
  // Steps that aren't a list (a model sent them as one string) are logged as their size only: they can hold typed
  // text too, and reading them as a list crashed the request before the tool could say what was wrong.
  if (name === 'act_in_app') return { ...args, steps: Array.isArray(args.steps) ? args.steps.map((s) => (['type', 'set', 'fill'].includes(s?.do) ? { ...s, text: len(s.text) } : s)) : args.steps == null ? [] : `[${typeof args.steps}, ${len(typeof args.steps === 'string' ? args.steps : JSON.stringify(args.steps)).slice(1)}` };
  if (name === 'write_file') return { path: args.path, content: len(args.content) };
  // What goes to a connected app, a skill's steps and a job's brief can hold their words too.
  if (name === 'use_connection') return { ...args, args: len(args.args) };
  if (name === 'save_skill') return { ...args, steps: len(args.steps) };
  if (name === 'schedule_job') return { ...args, brief: len(args.brief) };
  return args;
}
/** A tool call's 'tool' line in the activity log, the same for Classic and Live: its arguments through redactArgs. */
export const toolLog = ({ turn, id, name, args }) => ({ turn, id, name, args: redactArgs(name, args ?? {}) });

/** read_file / list_files / search_files. Returns { level, reason, path }. */
export function checkRead(p, home, { recursive = false } = {}) {
  home = slash(home);
  const abs = norm(p, home), all = bothOf(abs), hit = (list) => all.some((a) => list.some((re) => re.test(rel(a, home)) || re.test(a)));
  if (hit(SECRET)) return { ...verdict(BLOCK, `${p} holds passwords or keys, so I never read it.`), path: abs };
  if (hit(PRIVATE)) return { ...verdict(BLOCK, `${p} is another app's private data. Reading it sets off macOS privacy prompts.`), path: abs };
  if (recursive && (abs === home || abs === '/' || /^[a-z]:$/i.test(abs) || abs === path.join(home, 'Library') || abs === path.join(home, 'AppData') || /^(\/Users|\/Volumes|\/home|[a-z]:\/Users)$/i.test(abs))) {
    return { ...verdict(BLOCK, `Searching all of ${p} reaches into other apps' data and sets off macOS privacy prompts. Pick a specific folder, or use Spotlight (mdfind) to find files by name.`), path: abs };
  }
  return { ...verdict(SAFE), path: abs };
}

// Read-only folders (the second brain's raw evidence folder, _raw or wherever it's set): reading is fine, changing anything never.
// Checked where the path really leads (links followed) and in any letter case on every platform: Linux can hold the
// folder on a disk that ignores case (exFAT, NTFS, a casefold ext4 folder, a network share), where _RAW is _raw.
export const READ_ONLY_REASON = 'That is raw evidence in your second brain, so it is read-only.';
const foldCase = (p) => p.toLowerCase();
/** Whether `p` is in (or is) one of the `readOnly` folders. */
export function inReadOnly(p, home, readOnly = []) {
  if (!readOnly?.length) return false;
  home = slash(home);
  const all = bothOf(norm(p, home)).map(foldCase);
  return readOnly.some((d) => { const o = norm(d, home); return [o, realOf(o)].map(foldCase).some((r) => all.some((a) => a === r || a.startsWith(r + '/'))); });
}

/** write_file. Existing files need a yes; secrets, startup files and system folders never. `own`: a folder that is
 *  the writer's own (an agent's folder), where overwriting needs no yes; only where the path really leads counts.
 *  `readOnly`: folders nothing may be written in (see inReadOnly). */
export function checkWrite(p, home, { exists = false, own = null, readOnly = [] } = {}) {
  home = slash(home);
  const abs = norm(p, home), r = rel(abs, home), all = bothOf(abs);
  if (inReadOnly(abs, home, readOnly)) return { ...verdict(BLOCK, READ_ONLY_REASON), path: abs };
  if (all.some((a) => [...SECRET, ...NO_WRITE].some((re) => re.test(rel(a, home)) || re.test(a)))) {
    return { ...verdict(BLOCK, `${p} is a protected file (keys, settings, startup scripts or an app), so I won't write to it.`), path: abs };
  }
  const realHome = realOf(home), inside = (a) => [home, realHome].some((h) => a.startsWith(h + '/')) || /^\/(private\/)?tmp\//.test(a);
  if (!all.every(inside)) {
    return { ...verdict(BLOCK, `I only write files inside your home folder, not ${p}.`), path: abs };
  }
  if (exists && own) {
    const o = norm(own, home), ro = realOf(o), within = (a) => [o, ro].some((d) => a === d || a.startsWith(d + '/'));
    if (all.every(within)) return { ...verdict(SAFE), path: abs };
  }
  if (exists) return { ...verdict(ASK, `Overwrite ${r || abs}?`), path: abs };
  return { ...verdict(SAFE), path: abs };
}

// ---------- shell commands ----------

// Split into simple commands on ; && || | & and newlines, outside quotes. Returns null if quoting is unbalanced.
export function splitCommand(cmd) {
  const parts = []; let cur = '', q = null;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) { cur += c; if (c === q) q = null; else if (c === '\\' && q === '"') cur += cmd[++i] ?? ''; continue; }
    if (c === '\\') { cur += c + (cmd[++i] ?? ''); continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    // 2>&1, <&3 and &>file are redirects, not "run in the background".
    if (c === '&' && (cmd[i - 1] === '>' || cmd[i - 1] === '<' || (cmd[i + 1] === '>' && cmd[i - 1] !== '&'))) { cur += c; continue; }
    if (c === ';' || c === '\n' || c === '|' || c === '&') {
      if (cur.trim()) parts.push({ text: cur.trim(), pipeIn: false });
      cur = '';
      if ((c === '|' || c === '&') && cmd[i + 1] === c) i++;
      else if (c === '|') parts.push({ pipe: true });
      continue;
    }
    cur += c;
  }
  if (q) return null;
  if (cur.trim()) parts.push({ text: cur.trim() });
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].pipe) { if (out.length && parts[i + 1] && !parts[i + 1].pipe) parts[i + 1].pipeIn = true; continue; }
    out.push(parts[i]);
  }
  return out;
}

// A " that only an escaped one closes (after a stray quote) still runs to the last of them.
const words = (s) => (s.match(/"(?:\\[\s\S]|[^"\\])*"|"[\s\S]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^(['"])([\s\S]*)\1$/, '$2'));
// Skip env assignments and wrappers to find the program that really runs. `assigns`: it sets environment variables
// for it (PAGER=, MANPAGER=, GIT_EXTERNAL_DIFF= and the like can make a read-only program run another one).
function plainly(ws, written = false) {
  let i = 0, assigns = false;
  while (i < ws.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[i])) { i++; assigns = true; }
  while (i < ws.length && ['command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'caffeinate', 'env', 'xargs', 'stdbuf'].includes(path.basename(ws[i]))) {
    i++; while (i < ws.length && ws[i].startsWith('-')) i++;
    while (i < ws.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[i])) { i++; assigns = true; }
  }
  const name = slash(ws[i] ?? '').split('/').pop().replace(/\.(exe|com|bat|cmd)$/i, '');
  return { name: written ? name : ungnu(name), args: ws.slice(i + 1), assigns };
}
// The same, read closely: each wrapper's flags and their values, quotes undone, a redirect in front. It's judged as well as
// the plain reading above, never instead of it, so it can only make a command stricter (see checkSimple).
// `hidden`: why the program, or what it does, can't be told. `rerun`: the command to judge in this one's place, for
// env -S (its text is a command) and env -C (it runs in another folder). `fed`: xargs gives it more words, in place of
// `mark` if there is one.
function program(ws, written = false) {
  let i = 0, assigns = false, hidden = '', last = null, fed = false; const marks = [];
  const skip = () => {
    for (; i < ws.length; i++) {
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[i])) assigns = true;
      else if (/^(\d*|&|\{\w+\})[<>]/.test(ws[i])) { // a redirect may come first
        if (/^[<>]\(/.test(ws[i]) || (/^[^<>]*[<>]+[&|]?$/.test(ws[i]) && ws[++i] == null)) hidden ||= UNTOLD;
      }
      else return;
    }
  };
  skip();
  while (wrapperOf(ws[i], written) && (written || !/^\/[a-z?](:.*)?$/i.test(ws[i + 1] ?? ''))) { // not Windows' own time /t, timeout /t 5
    const w = last = wrapperOf(ws[i++], written); let dir = null;
    if (w === 'xargs') fed = true;
    while (i < ws.length && ws[i].startsWith('-')) {
      const f = ws[i++];
      if (f === '--') break;
      if (f === '-') continue;
      const o = wrapperFlag(w, f);
      if (!o) { hidden ||= `I can't tell what \`${w} ${f}\` runs.`; continue; }
      const value = o.value ?? ws[i++] ?? '', cd = dir == null ? '' : `cd ${requote([dir])} && `;
      // env -S has escapes of its own: \_ is a space, and ${NAME} a variable.
      if (w === 'env' && /^(S|split-string)$/.test(o.key)) return { name: '', args: [], assigns, rerun: `${cd}env ${value.replace(/\\+[_tnrfv]/g, ' ').replace(/\\+\$/g, '$')} ${requote(ws.slice(i))}` };
      if (w === 'env' && /^(C|chdir)$/.test(o.key)) dir = value;
      if (w === 'xargs' && /^([IJi]|replace)$/.test(o.key)) marks.push(value || '{}');
      // The shell may make another word, or several, of a value like $X or {a,b}. And some values are files it writes,
      // reads its words from or finds the program in.
      if ((/[$`{*?[<>]/.test(value) && value !== '{}') || FILE_FLAGS[w]?.test(o.key)) hidden ||= UNTOLD;
    }
    if (dir != null) return { name: '', args: [], assigns, rerun: `cd ${requote([dir])} && env ${requote(ws.slice(i))}` };
    if (w === 'timeout' && /^[\d.]+[smhd]?$/.test(ws[i] ?? '')) i++;
    skip();
  }
  const base = slash(ws[i] ?? '').split('/').pop().replace(/\.(exe|com|bat|cmd)$/i, ''), name = written ? base : ungnu(base);
  // xargs hands over words nobody has seen: as the program itself (xargs env), or as what find should do.
  if (ws[i] == null ? fed && last !== 'xargs' : !name || (fed && (/^(find|fd)$/.test(name) || marks.some((m) => ws[i].includes(m))))) hidden ||= UNTOLD;
  return { name, args: ws.slice(i + 1), assigns, hidden, fed, mark: marks.at(-1) };
}
const UNTOLD = "I can't tell what that would run.";
const FILE_FLAGS = { time: /^o/, xargs: /^a/, env: /^P$/, arch: /^-e$/ };
// Words with quotes undone wherever they are (-S"rm x", my\ dir) and lines joined, every other backslash kept (C:\Users):
// what argvPosix gives, for a command read as it's written.
const pieces = (s) => (s.replace(/\\\n/g, '').match(/(?:"(?:\\[\s\S]|[^"\\])*"|'[^']*'|\\[\s\S]|[^\s"'\\])+/g) ?? [])
  .map((w) => w.replace(/\\([\s\S])|"((?:\\[\s\S]|[^"\\])*)"|'([^']*)'/g, (m, c, d, q) => (c != null ? (/[\s"']/.test(c) ? c : m) : d ?? q)));
const requote = (ws) => ws.map((w) => (/^[\w@%+=:,./~$*?{}[\]!-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`)).join(' ');
// Programs that only start the one named after their flags: [flags, flags whose value may be the next word, long flags,
// long flags with a value]. A flag that isn't here may take the next word too, so then it's never SAFE.
const WRAPPERS = {
  command: ['pvV'], builtin: [], exec: ['cl', 'a'], nohup: [], caffeinate: ['dimsu', 'tw'], nice: ['0123456789', 'n', '', 'adjustment'], stdbuf: ['', 'oei', '', 'output error input'],
  time: ['aphlvqV', 'fo', 'append portability verbose quiet', 'format output'], arch: [],
  env: ['i0v', 'uPaLUCS', 'ignore-environment null debug list-signal-handling block-signal default-signal ignore-signal', 'unset argv0 chdir split-string'],
  xargs: ['0oprtx', 'IJRSnPLsEda', 'null no-run-if-empty interactive verbose open-tty exit show-limits replace eof max-lines', 'arg-file delimiter max-args max-procs max-chars process-slot-var'],
  timeout: ['v', 'sk', 'foreground preserve-status verbose', 'signal kill-after'], busybox: [], toybox: [], wsl: ['e', 'du', 'exec system', 'distribution user cd shell-type'],
};
// Read as it's written (written, see checkAsWritten), these and the GNU names are programs like any other.
const LATER_WRAPPERS = /^(timeout|busybox|toybox|wsl)$/;
const wrapperOf = (w, written = false) => { const n = slash(w ?? '').split('/').pop().replace(/\.exe$/i, '').toLowerCase(), k = written ? n : ungnu(n); return Object.hasOwn(WRAPPERS, k) && !(written && LATER_WRAPPERS.test(k)) ? k : null; };
// What one flag of a wrapper says: { key, value } (value null: it's the next word), or null for a flag not known here.
function wrapperFlag(w, f) {
  const [bare = '', valued = '', longBare = '', longValued = ''] = WRAPPERS[w];
  if (w === 'arch') return /^-(arch|[de])$/.test(f) ? { key: f, value: null } : /^-([ch]|32|64|arm64e?|i386|x86_64h?|ppc\w*)$/.test(f) ? { key: f, value: '' } : null;
  if (f.startsWith('--')) {
    // Long flags may be cut short (--split).
    const [, n, v] = /^--([^=]*)=?([\s\S]*)$/.exec(f), pick = (list) => { const l = list.split(' ').filter(Boolean); return l.find((x) => x === n) ?? l.find((x) => x.startsWith(n)); };
    const value = pick(longValued), plain = pick(longBare);
    if (value && plain && value !== n && plain !== n) return null;
    return value && plain !== n ? { key: value, value: f.includes('=') ? v : null } : plain ? { key: plain, value: v } : null;
  }
  for (let i = 1; i < f.length; i++) {
    if (valued.includes(f[i])) return { key: f[i], value: i + 1 < f.length ? f.slice(i + 1) : null };
    if (w === 'xargs' && /[iel]/.test(f[i])) return { key: f[i], value: f.slice(i + 1) };
    if (!bare.includes(f[i])) return null;
  }
  return { key: f, value: '' };
}
// Homebrew's GNU tools have a g in front (gmv, gtruncate, gxargs): the same programs.
const ungnu = (n) => n.replace(/^g(?=(mv|rm|rmdir|unlink|truncate|cp|dd|ln|shred|chmod|chown|find|xargs|env|nice|nohup|stdbuf|timeout)$)/, '');
// The files a program is given one by one: what find starts from or ls lists, as wildcards; what echo prints; else
// something nobody can tell.
function fedFrom(text) {
  const { name, args } = program(argvPosix(text ?? '')), plain = args.filter((a) => !a.startsWith('-')), under = (dirs) => (dirs.length ? dirs : ['.']).map((d) => `${d.replace(/\/$/, '')}/*`);
  if (name === 'find') { const i = args.findIndex((a, n) => /^[(!]/.test(a) || (/^-/.test(a) && !/^-[HLPEXdsx]+$/.test(a))); return under((i < 0 ? args : args.slice(0, i)).filter((a) => !a.startsWith('-'))); }
  return name === 'ls' ? under(plain) : name === 'echo' || name === 'printf' ? plain : ['$each/*'];
}
// The command that find -exec or xargs runs for the files it's given, with those in their place; null for neither.
function handedOn(text, feed) {
  const all = argvPosix(text);
  // Its other words stay whatever the files come to: the last one may be where they go.
  const put = (run, mark, from) => { let n = 0; return run.flatMap((a) => { const r = !a.includes(mark) ? [a] : n > 200 ? [UNKNOWN] : flatMost(from, (f) => [a.split(mark).join(f)]); if (r.length > 1) n += r.length; return r; }); };
  if (program(all).name === 'find') {
    const from = fedFrom(text), runs = [];
    for (let i = 0; i < all.length; i++) if (/^-(exec|execdir|ok|okdir)$/.test(all[i])) { const e = all.findIndex((a, n) => n > i && (a === ';' || a === '+')); runs.push(put(all.slice(i + 1, e < 0 ? all.length : e), '{}', from)); }
    return runs.length ? runs : null;
  }
  const p = program(all);
  if (!p.fed) return null;
  const from = fedFrom(feed), run = [p.name, ...p.args.filter((a, i, l) => !/^<$/.test(a) && l[i - 1] !== '<' && !/^<./.test(a))], mark = p.mark;
  return [mark ? put(run, mark, from) : [...run, ...from]];
}
// "Read-only" programs that still write a file named in their arguments, or run another program they're given.
// Said why, or null when the arguments are harmless.
function sideEffect(name, args) {
  const plain = args.filter((a) => !a.startsWith('-')), flag = (re) => args.some((a) => re.test(a));
  if (name === 'sort' && flag(/^(-o.*|--output(=.*)?)$/)) return '`sort -o` writes a file.';
  if (name === 'uniq' && plain.length >= 2) return '`uniq` with two files writes the second one.';
  if (name === 'xxd' && (flag(/^-r/) || plain.length >= 2)) return '`xxd` here writes a file.';
  if (name === 'tree' && flag(/^-o/)) return '`tree -o` writes a file.';
  if (name === 'file' && flag(/^-C$/)) return '`file -C` writes a file.';
  if ((name === 'less' || name === 'more') && flag(/^(-[oO].*|--log-file(=.*)?|--LOG-FILE(=.*)?)$/)) return '`less` here writes a log file.';
  if (name === 'man' && flag(/^(-[PHt].*|--pager(=.*)?|--html(=.*)?)$/)) return '`man` here runs another program.';
  if ((name === 'rg' || name === 'ag') && flag(/^(--pre(-glob)?(=.*)?|--pager(=.*)?|--search-zip|-z)$/)) return `\`${name}\` here runs another program on each file.`;
  if (name === 'fd' && flag(/^(-x|-X|--exec(-batch)?(=.*)?)$/)) return '`fd` here runs a command on each file.';
  if (name === 'sysctl' && (flag(/^-w$/) || plain.some((a) => a.includes('=')))) return '`sysctl` here changes system settings.';
  if (name === 'git' && flag(/^--(output|ext-diff|textconv)(=.*)?$/)) return '`git` here writes a file or runs a diff program.';
  return null;
}

const BLOCKED_PROGRAMS = {
  sudo: 'needs admin rights', doas: 'needs admin rights', su: 'switches user', mkfs: 'erases disks', newfs_apfs: 'erases disks',
  newfs_hfs: 'erases disks', fdisk: 'edits disk partitions', gpt: 'edits disk partitions', csrutil: 'changes Mac security',
  nvram: 'changes firmware settings', bless: 'changes how the Mac boots', shutdown: 'shuts the Mac down', reboot: 'restarts the Mac',
  halt: 'shuts the Mac down', launchctl: 'installs or stops background services', crontab: 'schedules commands to run on their own',
  tccutil: 'resets privacy permissions', systemsetup: 'changes system settings', dscl: 'edits user accounts', sysadminctl: 'edits user accounts',
  passwd: 'changes passwords', chflags: 'changes protected file flags', kextload: 'loads kernel code', spctl: 'changes app security checks',
  srm: 'shreds files', shred: 'shreds files', wipefs: 'erases disks', fsck: 'repairs disks', mount: 'mounts disks', umount: 'unmounts disks',
  // Windows
  format: 'erases disks', diskpart: 'edits disks', bcdedit: 'changes how Windows boots', vssadmin: 'deletes backups', wbadmin: 'deletes backups',
  schtasks: 'schedules commands to run on their own', takeown: 'takes over protected files', runas: 'needs admin rights', cipher: 'can wipe disk space',
  sc: 'installs or stops services', netsh: 'changes network and firewall settings', setx: 'changes system settings for good',
  // Linux
  pkexec: 'needs admin rights', 'systemd-run': 'starts programs as background services', at: 'schedules commands to run on their own',
  batch: 'schedules commands to run on their own', 'kwallet-query': 'reads your saved passwords',
};
const SHELLS = new Set(['powershell', 'pwsh', 'cmd', 'sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'python', 'python3', 'node', 'perl', 'ruby', 'php', 'osascript', 'swift', 'deno', 'bun', 'lua']);
// Read-only programs that are fine to run without asking (paths still checked).
const READ_ONLY = new Set([
  'ls', 'cd', 'pwd', 'date', 'cal', 'whoami', 'id', 'uname', 'sw_vers', 'hostname', 'uptime', 'which', 'type', 'whereis', 'echo', 'printf',
  'cat', 'head', 'tail', 'less', 'more', 'wc', 'file', 'stat', 'du', 'df', 'tree', 'basename', 'dirname', 'realpath', 'readlink',
  'grep', 'egrep', 'fgrep', 'rg', 'ag', 'find', 'fd', 'mdfind', 'mdls', 'locate', 'sort', 'uniq', 'cut', 'tr', 'column', 'jq', 'diff', 'cmp',
  'ps', 'pgrep', 'top', 'vm_stat', 'sysctl', 'system_profiler', 'ioreg', 'pmset', 'defaults', 'networksetup', 'scutil', 'ifconfig',
  'sw_vers', 'arch', 'nproc', 'env', 'printenv', 'true', 'false', 'test', 'seq', 'expr', 'bc', 'md5', 'shasum', 'cksum', 'xxd', 'od',
  'man', 'tldr', 'git', 'npm', 'node', 'python3', 'python', 'brew', 'cargo', 'rustc', 'go', 'java', 'ruby', 'pip', 'pip3',
]);
// For tools that change things depending on the subcommand, these subcommands only look.
const READ_ONLY_SUB = {
  // Only the looking forms: `git branch -D`, `git tag -d`, `git remote add` change the repo. diff, show, blame and
  // log -p can run a program a downloaded repo's own settings name (textconv), so they ask.
  git: /^(status|rev-parse|ls-files|shortlog|describe|config\s+--get\b|stash\s+list|--version|-v)\b|^log\b(?!.*\s(-p|-u|--patch|-L|--ext-diff|--textconv)\b)|^branch(\s+(-a|-r|-v|-vv|--list|--all|--remotes|--show-current|--merged|--no-merged|--contains))*\s*$|^tag(\s+(-l|--list))?(\s+[^-\s]\S*)?\s*$|^remote(\s+-v)?\s*$|^remote\s+(show|get-url)\s+\S+\s*$/,
  npm: /^(ls|list|view|info|outdated|audit|--version|-v|-h|help|config\s+get|root|prefix|bin|search|explain|why)\b/,
  brew: /^(list|ls|info|search|outdated|deps|leaves|config|doctor|--version|--prefix|home)\b/,
  cargo: /^(--version|-V|tree|metadata|search)\b/, pip: /^(list|show|freeze|--version|search)\b/, pip3: /^(list|show|freeze|--version)\b/,
  defaults: /^(read|domains|find|read-type)\b/, networksetup: /^-(list|get)/, pmset: /^-g\b/,
  node: /^(-v|--version)$/, python3: /^(-V|--version)$/, python: /^(-V|--version)$/, ruby: /^(-v|--version)$/, go: /^(version|env)\b/,
  java: /^(-version|--version)$/, rustc: /^(-V|--version)$/, env: /^$/, printenv: /^$/,
};

// The program only looks, whatever paths it's given: the READ_ONLY list's rule (and sed -n …p), without side effects.
function looksOnly(name, args, joined, prog) {
  if (name === 'sed') { const flags = args.filter((a) => a.startsWith('-')), rest = args.filter((a) => !a.startsWith('-')); return flags.length > 0 && flags.every((f) => f === '-n') && rest.length >= 1 && /^((\d+|\$)(,(\d+|\$))?|\/[^/;{}]*\/)p$/.test(rest[0]); }
  if (name === 'find' && /\s-(delete|exec|execdir|ok|okdir|fprint\w*)\b/.test(' ' + joined)) return false;
  if (!READ_ONLY.has(name) || prog.assigns || prog.hidden || sideEffect(name, args)) return false;
  const sub = READ_ONLY_SUB[name];
  return !sub || sub.test(joined.trim());
}

// The folders a changing command may change everything under, even without naming what's inside: find's start
// folders (-delete, -exec), the repo for git's tree-wide subcommands, where tar and unzip extract, the destination of
// a recursive copy, the paths of a recursive rm or chmod. cwd: the folder it runs in.
const GIT_TREE = /^(checkout|restore|clean|stash|reset|switch|pull|merge|rebase|apply|am|cherry-pick|revert|read-tree|checkout-index|rm|mv|worktree|filter-branch|update-index)\b/;
function repoOf(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(nodePath.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return null;
  }
}
function treeTargets(name, args, pathArgs, joined, cwd, home) {
  const plain = pathArgs.filter((a) => !a.startsWith('-')), opt = (re) => { const i = args.findIndex((a) => re.test(a)); return i < 0 ? null : (args[i].includes('=') ? args[i].split('=')[1] : pathArgs[i + 1]); };
  if (name === 'find') { const i = args.findIndex((a) => /^[-(!]/.test(a)); const t = pathArgs.slice(0, i < 0 ? args.length : i); return t.length ? t : [cwd]; }
  if (name === 'git') {
    const c = args[0] === '-C' ? norm(pathArgs[1] ?? '.', home) : cwd, sub = (args[0] === '-C' ? args.slice(2) : args).join(' ');
    const repo = GIT_TREE.test(sub) ? repoOf(norm(c, home)) : null;
    return repo ? [repo] : [];
  }
  if (name === 'tar') return /^-?[a-zA-Z]*x[a-zA-Z]*$/.test(args[0] ?? '') || args.some((a) => /^-[a-zA-Z]*x[a-zA-Z]*$/.test(a) || a === '--extract' || a === '--get') ? [opt(/^(-C|--directory(=.*)?)$/) ?? cwd] : [];
  if (name === 'unzip') return [opt(/^-d$/) ?? cwd];
  if (['cp', 'rsync', 'ditto'].includes(name)) return name === 'ditto' || /(^|\s)-[a-zA-Z]*[rRa]|--recursive|--archive|--delete/.test(joined) ? plain.slice(-1) : [];
  if (/(^|\s)-[a-zA-Z]*[rR]|--recursive/.test(joined)) return plain.length ? plain : [cwd];
  return [];
}

const WHOLE_FOLDER = 'that would delete a whole folder like your home, Desktop or Documents.';
const worst = (vs) => vs.find((v) => v.level === BLOCK) ?? vs.find((v) => v.always) ?? vs.find((v) => v.level === ASK) ?? vs[0];
// A command run through another one (sh -c, cmd /c, eval, $(…)): never less than a yes.
const through = (vs) => { const v = worst(vs); return !v || v.level === SAFE ? verdict(ASK) : v; };
const POSIX_SHELLS = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh']);
// "bash -c env bash -c … sudo ls": what's at the end, whatever shells are in front, without going through each of them.
const CHAIN = /^(?:(?:command|builtin|exec|nohup|time|nice|caffeinate|env|stdbuf)\s+)*(?:[^\s'"]*\/)?(?:sh|bash|zsh|fish|dash|ksh|csh|tcsh)\s+-c\s+/;
const unchain = (s) => { for (let m; (m = CHAIN.exec(s));) s = s.slice(m[0].length); return s; };

// Every command is judged a second time as it's written (opts.asWritten): only split at ; | &, by its first words, with no
// shell's own syntax undone. The stricter answer counts, so knowing more of cmd, PowerShell and sh can only add to what's
// refused or asked, never take from it. Both readings of a wrapped shell come to the same text there, so each is judged
// once per command (`inside`): without that, the work doubled with every shell in a shell.
const MOST_CLOSE = 500, MOST_DEEP = 100;
function asWritten(cmd, home, { cwd, own, readOnly, pipeIn, depth, inside, left }) {
  const key = JSON.stringify([cmd, cwd, pipeIn, depth]);
  if (inside.deep >= MOST_DEEP) { left.lost = true; return verdict(ASK, TOO_LONG); }
  inside.deep++;
  if (!inside.seen.has(key)) inside.seen.set(key, judge(cmd, home, { cwd, own, readOnly, pipeIn, depth, inside, left, win: false, asWritten: true }));
  inside.deep--;
  return inside.seen.get(key);
}
function checkAsWritten(text, pipeIn, home, cwd, opts) {
  const ws = words(text), plain = checkProgram(text, plainly(ws, true), pipeIn, home, cwd, opts);
  if (plain.level === BLOCK || !(/[<>]/.test(ws[0] ?? '') || ws.some((w) => wrapperOf(w, true)))) return plain;
  // Past so many close readings in one command, only the plain one is left: then it asks, and still blocks what that blocks.
  if (opts.inside.close++ > MOST_CLOSE) return verdict(ASK, 'That command runs others inside others too often for me to check.');
  const prog = program(pieces(text), true);
  const close = !prog.rerun ? checkProgram(text, prog, pipeIn, home, cwd, opts)
    : opts.depth > 6 ? verdict(ASK, 'That command runs others inside others too deep for me to check.') : asWritten(prog.rerun, home, { ...opts, cwd, pipeIn, depth: opts.depth + 1 });
  if (close.level === BLOCK) return close;
  if (prog.hidden || prog.rerun) return verdict(ASK, prog.hidden || close.reason);
  return worst([plain, close]);
}

// One budget for a whole command (opts.left), shared by everything that reading it closely can multiply: loops, commands
// inside others, ranges and lists, wildcards looked up on disk. `n`: commands still to go; `until`: when its time is up,
// whatever used it; `names`: what braces in wildcards may still come to. Once it runs out (`out`) the command is asked
// every time, or refused if it's refused as it's written. That reading has a budget of its own. Where it can't be finished
// (`lost`), nobody knows whether it would be refused, so it is.
const MOST_INSIDE = 400, MOST_IN_LOOP = 200, MOST_MS = 500;
const budget = () => ({ n: MOST_INSIDE, until: performance.now() + MOST_MS, names: MOST_NAMES, out: false, lost: false });
const late = (left) => performance.now() > left.until && (left.out = true);
const TOO_LONG = 'That command takes too long to check.';
// opts.cwdKnown false: a cd went somewhere that can't be told, and cwd is only a stand-in. opts.win: cmd's syntax.
function checkSimple(text, pipeIn, home, cwd = home, opts = {}) {
  if (opts.asWritten) return checkAsWritten(text, pipeIn, home, cwd, opts);
  if (text === TOO_MANY) return askAlways('That loop runs more commands than I can check.');
  const { left } = opts;
  if (late(left)) return askAlways(TOO_LONG);
  const inner = unwrap(text, opts.win, { n: Math.max(0, Math.min(MOST_IN_LOOP, left.n)) });
  left.n -= inner.length - 1;
  if (inner.length !== 1 || inner[0] !== text) return through(inner.filter(Boolean).map((t) => checkSimple(t, pipeIn, home, cwd, opts)));
  // cmd takes switches and paths stuck to the name too: del/s/q, rd/s, rd\\old.
  if (opts.win) text = text.replace(/^(\S*\b(?:cmd|robocopy)(?:\.exe)?"?|move|ren|rename)(?=\/-?[a-z])/i, '$1 ');
  const builtin = /^(del|erase|rd|rmdir)(?=[^\w.-]|$)/i.exec(text);
  let ws = builtin && (opts.win || /^\S+\//.test(text)) ? argvWin(text.replace(builtin[0], `${builtin[0]} `), true) : opts.win ? argvWin(text) : words(text);
  if (opts.win) ws = ws.map((w) => (/\s/.test(w) ? w : w.replace(/^'|'$/g, ''))); // PowerShell's quotes
  // Behind a wrapper or a redirect it's judged by both readings, and the stricter counts.
  const wrapped = /[<>]/.test(ws[0] ?? '') || ws.some((w) => wrapperOf(w));
  if (wrapped && !opts.reading) return worst(['plain', 'close'].map((reading) => checkSimple(text, pipeIn, home, cwd, { ...opts, reading })));
  const read = opts.reading === 'close' ? program : plainly;
  if (!opts.win && ((wrapped && read === program) || ['rm', 'rmdir', 'unlink', 'trash', 'mv'].includes(read(ws).name))) ws = argvPosix(text);
  const prog = read(ws);
  if (prog.rerun) return through([runAgain(home, cwd, opts)(prog.rerun, { win: false, pipeIn, loop: opts.loop, feed: opts.feed })]);
  if (prog.hidden && !opts.hidden) { const v = checkSimple(text, pipeIn, home, cwd, { ...opts, hidden: true }); return v.level === BLOCK || v.always ? v : askAlways(prog.hidden); }
  return checkProgram(text, prog, pipeIn, home, cwd, opts);
}
// The folder it runs in, null when that can't be told; and a check for a command inside this one.
const knownDir = (cwd, opts) => (opts.cwdKnown === false ? null : cwd);
const runAgain = (home, cwd, opts) => (c, more = {}) => judge(c, home, { cwd, own: opts.own, readOnly: opts.readOnly, cwdKnown: opts.cwdKnown !== false, depth: (opts.depth ?? 0) + 1, left: opts.left, ...more });

// The home folder, one next to it, a drive, or a Desktop, Documents or Downloads, with or without \* behind it.
const wholeWinFolder = (t, home) => { const a = norm(t.replace(/[\\/]\*(\.\*)?$/, ''), home); return a === home || /^[a-z]:\/?$/i.test(a) || path.dirname(a) === path.dirname(home) || /\/(Desktop|Documents|Downloads)$/i.test(a); };

function checkProgram(text, prog, pipeIn, home, cwd, opts) {
  const known = knownDir(cwd, opts), again = runAgain(home, cwd, opts), written = !!opts.asWritten, left = opts.left, args = prog.args;
  // Path checks see relative arguments from the folder a cd moved to.
  const at = (a) => (cwd !== home && !a.startsWith('-') && !/^[~/$]/.test(a) && !/^[a-z]:[\\/]/i.test(a) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(a) ? path.join(cwd, slash(a)) : a);
  const pathArgs = args.map(at);
  const name = prog.name.replace(/^(mkfs|newfs|fsck)[._].*$/, '$1').toLowerCase();
  const joined = args.join(' ');
  if (!name) return verdict(SAFE);
  if (name === 'cmd' && !written) { const run = cmdInner(text.slice(Math.max(0, text.search(/\bcmd\b/i)))); if (run.length) return through(run.map((c) => again(c, { win: true }))); }
  if (BLOCKED_PROGRAMS[name]) return verdict(BLOCK, `\`${name}\` ${BLOCKED_PROGRAMS[name]}.`);
  // A command that may change things never names a path in a read-only folder (rm, mv, touch, sed -i, find -delete…).
  // Only the looking ones pass (cat, ls, grep), and cp, ditto, rsync and ln may still read from there: their last
  // path is the one they write.
  const ro = opts.readOnly;
  if (ro?.length) {
    const plain = pathArgs.filter((a) => !a.startsWith('-')), named = ['cp', 'ditto', 'rsync', 'ln', 'install'].includes(name) ? plain.slice(-1) : plain;
    const hits = (a) => (/[*?[]/.test(a) ? (globHits(a, home, cwd, left, written) ?? [a]) : [a]).some((x) => inReadOnly(x.replace(/^\$\{?HOME\}?(?=\/|$)/, '~'), home, ro));
    if (named.some(hits) && !looksOnly(name, args, joined, prog)) return verdict(BLOCK, READ_ONLY_REASON);
    // Nor a whole tree that holds one: commands start in the second brain, the folder above _raw.
    if (!looksOnly(name, args, joined, prog) && treeTargets(name, args, pathArgs, joined, cwd, home).some((t) => ro.some((d) => inReadOnly(d, home, [t])))) return verdict(BLOCK, READ_ONLY_REASON);
  }
  if (name === 'diskutil' && /\b(erase\w*|partition\w*|zero\w*|secureErase|reformat|apfs\s+(delete|erase)\w*|unmount\w*|eject)\b/i.test(joined)) return verdict(BLOCK, '`diskutil` would erase or change a disk.');
  if (name === 'dd' && /\bof=/.test(joined)) return verdict(BLOCK, '`dd` writing to a file or disk can wipe it.');
  if (name === 'security' && /\b(find-(generic|internet)-password|dump-keychain|export|delete-keychain|unlock-keychain|set-keychain|add-trusted-cert|authorizationdb)\b/.test(joined)) return verdict(BLOCK, '`security` would read or change your saved passwords and certificates.');
  if (name === 'reg' && /^(delete|add|import|restore|load|copy)\b/i.test(joined)) return verdict(BLOCK, '`reg` would change the Windows registry.');
  // Linux: the desktop's keyring, background services and the D-Bus calls that reach either.
  if (name === 'secret-tool') return verdict(BLOCK, '`secret-tool` reads or changes your saved passwords.');
  if (name === 'systemctl' && /\b(enable|disable|reenable|preset|start|stop|restart|reload|try-restart|kill|mask|unmask|link|edit|revert|set-default|isolate|daemon-reload|reboot|poweroff|halt|suspend|hibernate|set-environment|import-environment)\b/.test(joined)) return verdict(BLOCK, '`systemctl` here installs, starts or stops background services.');
  if (['gdbus', 'dbus-send', 'busctl', 'qdbus', 'qdbus6'].includes(name) && /org\.freedesktop\.(secrets|impl\.portal\.Secret)|org\.kde\.kwalletd|org\.gnome\.keyring|org\.freedesktop\.systemd1/i.test(joined)) return verdict(BLOCK, `\`${name}\` here would reach your saved passwords or background services.`);
  if ((name === 'powershell' || name === 'pwsh') && /(-e(nc(odedcommand)?)?\s|iex\b|invoke-expression|downloadstring|downloadfile|invoke-webrequest|\biwr\b|start-bitstransfer|set-executionpolicy|remove-item\b.*-recurse)/i.test(joined)) return verdict(BLOCK, 'that PowerShell command downloads and runs code, or deletes whole folders.');
  // PowerShell's own deletes, in full or by alias, and through .NET. In cmd a bare Remove-Item does nothing, but it's
  // judged the same.
  let unsureDelete = false;
  if (!written && (name === 'powershell' || name === 'pwsh' || isPsDelete(name))) {
    if (/(^|\s)[-/]e(c|n\w*)?\s/i.test(joined)) return verdict(BLOCK, 'that PowerShell command is encoded, so it can\'t be checked.');
    const script = isPsDelete(name) ? text : args.length ? text.slice(text.toLowerCase().indexOf(name) + name.length).replace(/^(\.exe)?"?\s*/i, '').replace(/^(?:-(?!c)\w+\s+(?:(?:bypass|unrestricted|remotesigned|hidden|normal|minimized|text|\d[\d.]*)\s+)?)*/i, '').replace(/^-c\w*\s+/i, '') : '';
    const body = /^(["'])[\s\S]*\1$/.test(script) ? script.slice(1, -1) : script;
    const ps = psDeletes(body, home, known), runs = ps.inner.map((c) => again(c, { win: true }));
    const bad = runs.find((v) => v.level === BLOCK);
    if (bad) return bad;
    if (ps.level === 'block') return verdict(BLOCK, WHOLE_FOLDER);
    unsureDelete = ps.level === 'unsure' || runs.some((v) => v.always);
    if (unsureDelete) return askAlways();
  }
  // As it's written, every word that starts with a slash is a switch, so a tree delete that names no other folder is refused.
  if (written && ['rd', 'rmdir', 'del', 'erase'].includes(name) && /\/s\b/i.test(joined)) {
    const t = args.filter((a) => !a.startsWith('/'));
    if (!t.length || t.some((x) => wholeWinFolder(x, home))) return verdict(BLOCK, WHOLE_FOLDER);
  }
  // cmd's switches start with a slash (/s, /q, /f) and are not paths.
  const cmdDel = name === 'del' || name === 'erase';
  // Set for a delete that may be asked about, once the key-file check further down has passed it.
  let deletes = cmdDel ? 'This deletes files.' : '';
  if (cmdDel || ((name === 'rd' || name === 'rmdir') && /\/s(?![\w.-])/i.test(joined))) {
    const { tree, targets } = winDelete(args), v = judgeAll(targets, home, known, true);
    // Also a folder next to the home folder: another user's.
    const beside = tree && targets.some((t) => wholeWinFolder(t, home));
    if ((tree && !targets.length) || v === 'block' || beside) return verdict(BLOCK, WHOLE_FOLDER);
    if (tree) { deletes = 'This deletes folders and everything inside them.'; unsureDelete = v === 'unsure'; }
  }
  if (pipeIn && SHELLS.has(name)) return verdict(BLOCK, `piping into \`${name}\` runs code that hasn't been checked (like a downloaded script).`);
  if (POSIX_SHELLS.has(name) && !written) {
    const all = argvPosix(text), run = shInner(all.slice(all.findIndex((w) => w.toLowerCase().replace(/\.exe$/, '').endsWith(name)) + 1));
    // The words after its command are given to it ($0, "$@"), so they're judged as part of it too: sh -c 'rm -rf' ~.
    const given = run == null ? '' : unchain(joined.replace(/^.*?-c\s+/, ''));
    if (run != null) return through([run, ...(given && given !== run ? [given] : [])].map((c) => again(c, { win: false })));
  }
  if (SHELLS.has(name) && /(^|\s)-(c|e|-eval)\b/.test(joined) && !READ_ONLY_SUB[name]?.test(joined)) {
    const inner = joined.replace(/^.*?-(c|e)\s+/, '');
    // A plain row of shells comes to what's at its end. With quotes in it, each layer reads differently, so none is left out.
    const v = written ? asWritten(/['"\\;&|\n]/.test(inner) ? inner : unchain(inner), home, { ...opts, cwd, pipeIn: false, depth: 0 }) : again(inner, { win: false });
    return v.level === BLOCK ? v : !written && !/^(powershell|pwsh)$/.test(name) && looksLikeWipe(inner) ? askAlways() : v.level === SAFE ? verdict(ASK) : v;
  }
  if (name === 'eval' && args.length && !written) return through([again(argvPosix(text).slice(1).join(' '), { win: false })]);
  if (['eval', 'source', '.'].includes(name)) return verdict(ASK);
  // Runs commands written in its arguments, for each file it finds; or the program itself is a variable.
  if (!written && (((POSIX_SHELLS.has(name) || ['forfiles', 'ssh', 'parallel', 'watch', 'script'].includes(name)) && looksLikeWipe(joined)) || (/[%$!]/.test(prog.name) && /(^|\s)(-[a-z]*r|\/s\b)/i.test(joined)))) return askAlways();
  if ((name === 'killall' || name === 'pkill') && /\b(WindowServer|loginwindow|launchd|kernel_task|Finder|Dock|SystemUIServer|coreaudiod)\b/i.test(joined)) return verdict(BLOCK, `stopping ${joined} would break the Mac until a restart.`);
  if (name === 'kill' && /(^|\s)(-\d+\s+)?(1|-1)$/.test(joined)) return verdict(BLOCK, '`kill` on every process would crash the Mac.');
  if (!deletes && (name === 'rm' || name === 'rmdir' || name === 'unlink' || name === 'trash')) {
    // As it's written, a flag counts wherever it stands, also inside a quoted name.
    const recursive = args.some((a) => /^(-[a-zA-Z]*[rR]|--r)/.test(a)) || (written && /(^|\s)-[a-zA-Z]*[rR]|--recursive/.test(joined));
    const targets = args.filter((a) => !a.startsWith('-'));
    const broad = targets.some((t) => {
      const abs = /[*?]/.test(t) && path.dirname(t) === '.' ? home : norm(t.replace(/\/\*$/, ''), home);
      return abs === '/' || abs === home || path.dirname(abs) === '/' || abs === path.join(home, 'Library') || abs === path.join(home, 'Desktop') || abs === path.join(home, 'Documents') || abs === path.join(home, 'Downloads') || /^\$(HOME|\{HOME\})\/?$/.test(t) || t === '..' || t === '../' || t === '~/' || t === '*';
    });
    if (broad || (recursive && targets.some((t) => t.includes('*')))) return verdict(BLOCK, '`rm` on a whole folder like your home, Desktop or Documents would delete too much.');
    // The same again for what the shell makes of it: "$HOME"/Documents, ~/{Documents,Desktop}, a cd before it.
    const v = judgeAll([...targets, ...flatMost(targets, expandBraces)], home, known);
    if (v === 'block') return verdict(BLOCK, WHOLE_FOLDER);
    unsureDelete = recursive && v === 'unsure';
    deletes = recursive ? 'This deletes folders and everything inside them.' : 'This deletes files.';
  }
  if ((name === 'chmod' || name === 'chown') && /(^|\s)-[a-zA-Z]*R/.test(joined)) {
    const t = args.filter((a) => !a.startsWith('-')).slice(1);
    if (t.some((x) => { const a = norm(x, home); return a === '/' || a === home || path.dirname(a) === '/'; })) return verdict(BLOCK, `changing permissions on all of ${t.join(' ')} could lock you out of your files.`);
  }
  // Not called a delete, but many files could go at once: always asked, once the key-file check below has passed it.
  const loop = opts.loop ?? null, runs = opts.win || written ? null : handedOn(text, opts.feed);
  const loses = written ? '' : (runs ?? [[name, ...(opts.win ? args : program(argvPosix(text)).args)]]).map((run) => {
    const p = runs ? program(run) : { name, args: run.slice(1) }, script = runs && POSIX_SHELLS.has(p.name) ? shInner(p.args) : null;
    if (script != null) { const v = again(script, { win: false, loop: loop ?? {} }); return v.always || v.level === BLOCK ? v.reason || 'It could lose many files at once.' : ''; }
    return massLoss(p.name, p.args, home, known, opts.win, loop, text);
  }).find(Boolean) ?? '';
  if (name === 'mv' && args.filter((a) => !a.startsWith('-')).some((t) => { const a = norm(t, home); return a === home || a === '/' || path.dirname(a) === '/'; })) return verdict(BLOCK, '`mv` of your whole home folder or a system folder would break the Mac.');
  if (name === 'git' && /\bpush\b.*(\s--force\b|\s-f\b|\s\+)/.test(joined)) return verdict(ASK, 'Force-pushing can erase work on the remote.');
  if (name === 'npm' && /\b(publish|unpublish|deprecate|owner|token|adduser|login)\b/.test(joined)) return verdict(ASK);
  // Walking the whole home folder (find ~, grep -r ~, du ~) trips macOS privacy prompts for Music, Photos, iCloud and other apps.
  if (['find', 'fd', 'grep', 'egrep', 'rg', 'ag', 'du', 'tree', 'ls'].includes(name)) {
    const recursive = name === 'find' || name === 'fd' || name === 'rg' || name === 'ag' || name === 'tree' || name === 'du' || /(^|\s)-[a-zA-Z]*[rR]/.test(joined);
    for (const a of pathArgs.filter((x) => !x.startsWith('-'))) {
      if (/^\$(HOME|\{HOME\})/.test(a)) { const v = checkRead(a.replace(/^\$\{?HOME\}?/, '~'), home, { recursive }); if (v.level !== SAFE) return verdict(v.level, v.reason); continue; }
      if (!/^[~/.]/.test(a)) continue;
      const v = checkRead(a, home, { recursive });
      if (v.level !== SAFE) return verdict(v.level, v.reason);
    }
    if (name === 'find' && !written && /\s-(delete|(exec|execdir|ok|okdir)\s+(\S*\/)?(rm|rmdir|sh|bash|zsh))\b/.test(' ' + joined)) {
      // With nothing narrowing it down, find -delete is rm -r on where it starts.
      const i = args.findIndex((a) => /^[-(!]/.test(a)), v = judgeAll(i > 0 ? args.slice(0, i) : ['.'], home, known);
      if (v === 'block' && !/\s-(i?name|i?path|i?wholename|i?regex|[acm]time|[acm]min|newer\w*|size|empty|user|perm)\b/.test(' ' + joined)) return verdict(BLOCK, WHOLE_FOLDER);
      if (v === 'unsure' || looksLikeWipe(joined)) return askAlways();
    }
    if (name === 'find' && loses) return askAlways(loses);
    if (name === 'find' && /\s-(delete|exec|execdir|ok|okdir|fprint\w*)\b/.test(' ' + joined)) return verdict(ASK, '`find` here also changes or runs things.');
  }
  // Any path that looks like a secret, in any command, means no: also where a symlink leads, and every file a
  // wildcard would match (~/.ss*/id_* matches no rule as written, but the shell turns it into ~/.ssh/id_rsa).
  let unsure = '';
  for (const a of pathArgs) {
    // A bare name (id_rsa) may be any word, except in a delete, where it is a file.
    if (!deletes && !/[/\\~.]/.test(a) || a.startsWith('-') && !a.includes('=')) continue;
    const t = a.includes('=') ? a.split('=').slice(1).join('=') : a;
    if (/^[a-z]+:\/\//i.test(t)) continue;
    const isSecret = (x) => bothOf(norm(x, home)).some((n) => SECRET.some((re) => re.test(rel(n, home)) || re.test(n))) || SECRET.some((re) => re.test(x));
    if (isSecret(t)) return verdict(BLOCK, `${t} holds passwords or keys, so I never touch it.`);
    // As it's written, a delete is asked about before its wildcards are looked up; only a plain del isn't.
    if (/[*?[]/.test(t) && !(written && deletes && !(cmdDel && !/\/s\b/i.test(joined)))) {
      const hits = globHits(t, home, cwd, left, written);
      if (hits === null) unsure ||= `I can't tell which files ${t} would match.`;
      else if (hits.some(isSecret)) return verdict(BLOCK, `${t} matches files with passwords or keys, so I never touch it.`);
    }
  }
  if (unsureDelete) return askAlways();
  if (loses) return askAlways(loses);
  if (unsure || deletes) return verdict(ASK, unsure || deletes);
  // Making folders is like write_file making a new file: fine where writing is, a yes elsewhere, never where it's blocked.
  if (name === 'mkdir') {
    for (const a of pathArgs.filter((x) => !x.startsWith('-'))) {
      const w = checkWrite(a, home, { own: opts.own, readOnly: opts.readOnly });
      if (w.level === BLOCK) return w.path.startsWith(slash(home) + '/') || /^\/(private\/)?tmp\//.test(w.path) ? verdict(BLOCK, w.reason) : verdict(ASK, w.reason);
    }
    return verdict(SAFE);
  }
  // sed -n '120,140p' file (or /word/p) only prints lines: read-only. Any other sed script (s///, w, e, -i) still asks.
  if (name === 'sed') {
    const flags = args.filter((a) => a.startsWith('-')), rest = args.filter((a) => !a.startsWith('-'));
    if (flags.length && flags.every((f) => f === '-n') && rest.length >= 1 && /^((\d+|\$)(,(\d+|\$))?|\/[^/;{}]*\/)p$/.test(rest[0])) return verdict(SAFE);
    return verdict(ASK);
  }
  if (READ_ONLY.has(name)) {
    const sub = READ_ONLY_SUB[name];
    if (sub && !sub.test(joined.trim())) return verdict(ASK);
    const side = sideEffect(name, args);
    if (side) return verdict(ASK, side);
    if (prog.assigns) return verdict(ASK, 'Setting environment variables can change what that program runs.');
    return verdict(SAFE);
  }
  return verdict(ASK);
}

// The files a wildcard argument would match (at most a few thousand), or null when that can't be worked out
// (** over whole trees, or no glob support): then it asks. Each is looked up once per command. `left`: the budget it
// comes out of (see MOST_INSIDE). The command as it's written (`written`) looks up what it always did, in full, except
// braces: a few thousand names take seconds to minutes, so past MOST_NAMES in all it looks up fewer, wider patterns.
const MOST_NAMES = 2000, MOST_HITS = 5000;
function globHits(t, home, cwd, left, written) {
  const dir = slash(cwd ?? home), key = JSON.stringify([t, dir]);
  if (looked?.has(key)) return looked.get(key);
  if (/\*\*/.test(t) || typeof fs.globSync !== 'function' || (!written && late(left))) return null;
  const find = (p, limited) => {
    const from = performance.now();
    try {
      // exclude is asked about every folder on the way, so it can stop a walk that takes too long.
      return fs.globSync(p.startsWith('~/') ? path.join(slash(home), p.slice(2)) : p, { cwd: dir, ...(limited && { exclude: () => { if (late(left)) throw new Error(TOO_LONG); return false; } }) })
        .map((h) => (isAbs(slash(h)) ? slash(h) : path.join(dir, slash(h))));
    } catch { return null; } finally { if (!limited) left.until += performance.now() - from; } // in full, whatever it takes
  };
  const names = braceCount(t);
  if (names !== 1) left.names -= names;
  let hits;
  if (names !== 1 && !(left.names >= 0)) {
    left.out = true;
    if (!written) return null;
    const wide = widened(t);
    hits = wide && !late(left) ? find(wide, true) : null;
    if (!hits || hits.length > MOST_HITS) { left.lost = true; return null; }
  } else {
    // Many stars in one name, or patterns in patterns, can take minutes on a single long file name.
    if (!written && /(\*[^/*]*){4}|[?*+@!]\(/.test(t)) return null;
    hits = find(t, !written)?.slice(0, MOST_HITS) ?? null;
  }
  looked?.set(key, hits);
  return hits;
}
// A pattern that matches whatever this one does, with * for its ranges and lists (a list with a / or a name that is empty
// or hidden stays: * doesn't match those); null when that can't be said, or still comes to too many.
function widened(t) {
  if (/\[|(^|[\\/])\.\.([\\/]|$)/.test(t)) return null;
  let s = t, next;
  while ((next = s.replace(/\{([^{}]*)\}/g, (m, x) => (braceCount(m) > 1 && !x.split(',').some((o) => /^(\.|$)|[\\/]/.test(o)) ? '*' : m))) !== s) s = next;
  return braceCount(s) > MOST_IN_LOOP ? null : s.replace(/\*+/g, '*');
}

// Files a command writes with > >> &>, quotes removed; /dev/null and 2>&1 style copies left out.
const redirectTargets = (text) => [...text.matchAll(/(?:^|[^>])>{1,2}(?!&)\s*("[^"]*"|'[^']*'|[^\s;&|<>]+)/g)]
  .map((m) => m[1].replace(/^(['"])([\s\S]*)\1$/, '$2')).filter((t) => t && t !== '/dev/null');

/** run_command. SAFE runs, ASK needs the user's yes, BLOCK never runs. `exists(path)`, if given, lets a redirect
 *  that makes a new file run like write_file making one; without it every redirect asks. */
// "for i in 1 2 3; do echo $i > n$i.txt; done" (also with seq 1 N): a plain loop that only writes new files.
// It's run like the same commands written out one by one (so each file is checked like write_file making a new
// one); anything else in a loop still asks.
// Taken apart at ; and && rather than by one pattern: that one took forever on a long list of names.
function unrollLoop(s) {
  const steps = s.split(';').map((x) => x.trim());
  // No ; before done (it's on a line of its own): it's the first one that nothing but && follows.
  if (steps.length === 2) {
    const from = Math.max(...['`', '$', '(', ')', '|'].map((c) => steps[1].lastIndexOf(c))) + 1, end = steps[1].slice(from).search(/done\s*(?:&&\s*\S|$)/) + from;
    if (end > from) steps.splice(1, 1, steps[1].slice(0, end).trim(), steps[1].slice(end));
  }
  if (steps.length !== 3) return null;
  const before = steps[0].split('&&'), head = /^for\s+([a-z_]\w*)\s+in\s+([\s\S]+)$/.exec(before.pop().trim());
  if (!head || !before.every((x) => /^(cd|mkdir)\s+\S/.test(x.trim()) && !/[&|`$()]/.test(x))) return null;
  const [, v, list] = head, seq = /^\$\(\s*seq\s+(\d+)\s+(\d+)\s*\)$/.exec(list), count = seq ? Number(seq[2]) - Number(seq[1]) + 1 : 0;
  const vals = !seq ? list.split(/\s+/) : count > 0 && count <= 100 ? Array.from({ length: count }, (_, i) => String(Number(seq[1]) + i)) : [];
  if (!vals.length || vals.length > 100 || (!seq && !vals.every((x) => /^[\w.-]+$/.test(x)))) return null;
  const body = /^do\s+([\s\S]+)$/.exec(steps[1])?.[1] ?? '', post = /^done(\s*&&[\s\S]*)?$/.exec(steps[2]);
  if (!post || /[`$()|]/.test(post[1] ?? '') || (post[1] && !post[1].trim().slice(2))) return null;
  if (!/^(echo|printf)\b/.test(body) || !/>/.test(body) || /[`$()]/.test(body.replace(new RegExp(`\\$\\{?${v}\\}?`, 'g'), ''))) return null;
  return before.map((x) => `${x}&& `).join('') + vals.map((x) => body.replace(new RegExp(`\\$\\{?${v}\\}?(?!\\w)`, 'g'), x)).join(' && ') + (post[1] ?? '');
}
// :(){ :|:& };: and the like, found piece by piece for the same reason.
function isForkBomb(s) {
  const at = s.search(/:\s*\(\s*\)\s*\{/), pipe = at < 0 ? -1 : s.slice(at).search(/:\s*\|\s*:/);
  return pipe >= 0 && s.includes('}', at + pipe);
}

/** `cwd`: the folder the command starts in (default home); `own`: the runner's own folder (see checkWrite). */
export function classifyCommand(cmd, home, { exists, cwd = null, own = null, readOnly = [] } = {}) {
  followed = new Map(); looked = new Map();
  try {
    // As it's written first: what that looks up on disk is then there for the close reading, and costs it nothing.
    const opts = { exists, cwd, own, readOnly }, first = budget(), written = judge(cmd, home, { ...opts, win: false, asWritten: true, inside: { seen: new Map(), close: 0, deep: 0 }, left: first });
    const left = budget(), v = worst([judge(cmd, home, { ...opts, left }), written]);
    if (v.level === BLOCK) return v;
    if (first.lost) return verdict(BLOCK, 'That command names or runs more than I can check.');
    return (first.out || left.out) && !v.always ? askAlways(TOO_LONG) : v;
  } finally { followed = looked = null; }
}
// `pipeIn`: something is piped into it, from `feed`. `asWritten`, `inside`: see checkAsWritten. `left`: see MOST_INSIDE.
function judge(cmd, home, { exists, cwd: start = null, own = null, readOnly = [], win = isWinHome(home), cwdKnown = true, depth = 0, loop = null, pipeIn = false, feed = null, asWritten: written = false, inside = null, left = budget() } = {}) {
  home = slash(home);
  if (!written && late(left)) return askAlways(TOO_LONG);
  if (!written && left.n-- <= 0) return askAlways('That command runs more commands than I can check.');
  if (depth > 6 && !written) return askAlways('That command runs others inside others too deep for me to check.');
  const s0 = String(cmd ?? '').trim();
  const s = unrollLoop(s0) ?? s0;
  if (!s) return verdict(BLOCK, 'That command is empty.');
  if (isForkBomb(s)) return verdict(BLOCK, 'That is a fork bomb.');
  if (/\b(curl|wget|fetch)\b[^|;&]*\|\s*(sudo\s+)?(ba|z|da|k|fi)?sh\b/.test(s) || /\bbase64\s+(-d|--decode|-D)\b[^|]*\|\s*(ba|z)?sh\b/.test(s)) return verdict(BLOCK, 'Downloading a script and running it straight away skips every check.');
  const parts = win ? splitWin(s) : splitCommand(s);
  if (!parts) return !written && looksLikeWipe(s) ? askAlways("I couldn't read that command clearly, and it deletes things.") : verdict(ASK, "I couldn't read that command clearly.");
  let level = SAFE, reason = '', always = false;
  // The folder each part runs in, so relative paths after a cd are checked where they really point. null: unknown.
  let cwd = !cwdKnown ? null : start ? norm(start, home) : home;
  // What a pipeline starts with, for the xargs further on; and the loops a part is in, with what each one goes over.
  const loops = loop ? [loop] : [];
  for (const p of parts) {
    const piped = p.pipeIn || pipeIn;
    if (!piped) feed = p.text;
    const starts = win || written ? null : /^(?:(?:do|then|else|[{(!])\s*)*(?:(while|until)\b|(?:for|select)\s+(\w+)(?:\s+in\s+([\s\S]*))?)/.exec(p.text);
    if (starts) loops.push({ vars: starts[2] && starts[3] ? { [starts[2]]: argvPosix(starts[3]) } : {} });
    else if (!win && /^done\b/.test(p.text)) loops.pop();
    const around = loops.length ? { vars: Object.assign({}, ...loops.map((l) => l.vars)) } : null;
    let v = checkSimple(p.text, piped, home, cwd ?? home, { own, readOnly, win, cwdKnown: cwd != null, depth, loop: around, feed: piped ? feed : null, asWritten: written, inside, left });
    // Where it runs can't be told (cd into a wildcard or a variable): with read-only folders, nothing that changes.
    if (cwd == null && readOnly?.length && v.level !== SAFE) return verdict(BLOCK, `${READ_ONLY_REASON} I can't tell which folder that runs in, so I won't change anything there.`);
    if (cwd == null && v.level === SAFE) v = verdict(ASK, "I can't tell which folder that runs in.");
    // In a read-only folder only the looking commands run: anything that may change things is refused there.
    if (v.level !== BLOCK && v.level !== SAFE && cwd != null && inReadOnly(cwd, home, readOnly)) return verdict(BLOCK, READ_ONLY_REASON);
    for (const r of redirectTargets(p.text)) {
      const t = /^~/.test(r) || isAbs(slash(r)) ? r : path.join(cwd ?? home, slash(r));
      const w = checkWrite(t, home, { exists: !exists || !!exists(norm(t, home)), own, readOnly });
      if (w.level === BLOCK) return verdict(BLOCK, w.reason);
      if ((w.level === ASK || cwd == null || /[$`*?{]/.test(r)) && v.level === SAFE) v = verdict(ASK, w.reason);
    }
    const ws = win ? argvWin(p.text.replace(/^(cd|chdir)(?=[\\/.])/i, '$1 ')) : words(p.text);
    if (win && /^(cd|chdir|pushd|popd|[a-z]:)$/i.test(ws[0] ?? '')) {
      const t = ws.slice(1).filter((a) => !/^\/d$/i.test(a)).join(' ');
      if (/^[a-z]:$/i.test(ws[0])) cwd = `${ws[0]}/`;
      else if (t) cwd = /[*?]/.test(t) ? null : resolveTarget(t, home, cwd); // cmd's cd follows a wildcard; cd alone only prints the folder
      else if (/^popd$/i.test(ws[0])) cwd = null;
    } else if (!written && unwrap(p.text, win).some((t) => t !== p.text && /^(cd|chdir|pushd)\b/i.test(t))) cwd = null; // (cd x …), if cd x: where that holds can't be told
    else if (ws[0] === 'cd' || (ws[0] === 'pushd' && !written)) {
      const t = ws[1];
      if (!t || t === '~') cwd = home;
      else if (cwd == null || /[$`*?]/.test(t) || t === '-') cwd = null;
      else cwd = norm(/^~/.test(t) || isAbs(slash(t)) ? t : path.join(cwd, slash(t)), home);
    }
    if (v.level === BLOCK) return v;
    if (v.level === ASK && (level === SAFE || (v.always && !always))) { level = ASK; reason = v.reason; always = !!v.always; }
  }
  // What $(…) and `…` run is checked too: they run wherever they stand.
  if (!win && !written) for (const c of substitutions(s)) {
    const v = judge(c, home, { exists, cwd: cwd ?? home, own, readOnly, win, cwdKnown: cwd != null, depth: depth + 1, left });
    if (v.level === BLOCK) return v;
    if (v.always && !always) { level = ASK; reason = v.reason; always = true; }
  }
  // Command substitution and background jobs change things in ways the parts don't show.
  if (level === SAFE && (/\$\(|`/.test(s) || /(^|\s)&\s*$/.test(s))) level = ASK;
  return always ? askAlways(reason) : verdict(level, reason);
}

// ---------- opening things and fetching pages ----------

const RUNNABLE = /\.(app|command|sh|bash|zsh|tool|terminal|scpt|scptd|applescript|workflow|action|pkg|mpkg|dmg|jar|py|rb|pl|js|mjs|exe|bat|cmd|ps1|shortcut|mobileconfig|kext|plugin|prefPane|saver|desktop|appimage|deb|rpm|run|flatpakref|flatpak|snap)\/?$/i;
// Where installed apps live: opening one there just starts it. Linux lists them as .desktop files.
const APP_DIRS = ['/Applications/', '/System/Applications/', '/System/Library/CoreServices/', '/usr/share/applications/', '/usr/local/share/applications/', '/var/lib/flatpak/exports/share/applications/', '/var/lib/snapd/desktop/applications/'];

/** open: websites and mail, documents and folders, and apps by name. Not scripts, installers or odd links. */
export function checkOpen(target, home, { executable = false } = {}) {
  home = slash(home);
  const t = String(target ?? '').trim();
  if (!t) return verdict(BLOCK, 'Nothing to open.');
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(t)?.[1]?.toLowerCase();
  if (scheme && !/^[a-z]:\\/i.test(t)) {
    if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') return verdict(SAFE);
    if (scheme === 'ms-settings') return verdict(SAFE); // a page of Windows Settings, nothing that runs (#81)
    return verdict(BLOCK, `I only open web and mail links, not ${scheme}: links.`);
  }
  if (/^[~/.]/.test(t) || /^[a-z]:\\/i.test(t)) {
    const abs = norm(t, home);
    const r = checkRead(abs, home);
    if (r.level === BLOCK) return verdict(BLOCK, r.reason);
    const inApps = APP_DIRS.some((d) => abs.startsWith(d));
    if ((RUNNABLE.test(abs) || executable) && !inApps) return verdict(BLOCK, `${t} is a script, installer or app that would run, so I won't open it. Open it yourself if you trust it.`);
    if (!inApps && SYSTEM_ROOTS.some((d) => abs === d || abs.startsWith(d + '/'))) return verdict(BLOCK, `${t} is a system file, so I won't open it.`);
    return verdict(SAFE);
  }
  if (/[/\\]|\.\./.test(t)) return verdict(BLOCK, `"${t}" isn't an app name.`);
  return verdict(SAFE);
}

const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|\[?::1\]?|\[?f[cd][0-9a-f:]*\]?|\[?fe80:[0-9a-f:]*\]?)$/i;

/** An IP address that isn't on the public internet: this computer, the local network, link-local (cloud metadata),
 *  carrier-grade NAT, multicast and reserved ranges, also written as IPv4 inside IPv6 (::ffff:127.0.0.1). */
export function isPrivateAddress(ip) {
  let a = String(ip ?? '').toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = a.match(/^(?:0*:)*:?ffff:(?:0+:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mapped) { const hi = parseInt(mapped[1], 16), lo = parseInt(mapped[2], 16); a = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`; }
  const v4 = a.match(/^(?:.*:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [b0, b1] = [Number(v4[1]), Number(v4[2])];
    return b0 === 0 || b0 === 10 || b0 === 127 || (b0 === 100 && b1 >= 64 && b1 <= 127) || (b0 === 169 && b1 === 254) || (b0 === 172 && b1 >= 16 && b1 <= 31)
      || (b0 === 192 && (b1 === 168 || (b1 === 0 && Number(v4[3]) === 0))) || (b0 === 198 && (b1 === 18 || b1 === 19)) || b0 >= 224;
  }
  if (!a.includes(':')) return false;
  return a === '::' || a === '::1' || /^f[cd]/.test(a) || /^fe[89ab]/.test(a) || /^ff/.test(a) || /^64:ff9b:/.test(a) || /^0*:/.test(a) && /^[0:]*(:1)?$/.test(a);
}

/** web_fetch: public web pages only, so a web page can't steer Sidekick into the user's router or local apps.
 *  checkFetch also checks the addresses a name resolves to, before each request and redirect hop. */
export function checkUrl(url) {
  let u;
  try { u = new URL(String(url)); } catch { return verdict(BLOCK, "That isn't a valid link."); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return verdict(BLOCK, 'I only fetch http and https pages.');
  if (u.username || u.password) return verdict(BLOCK, 'Links with passwords in them are blocked.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (PRIVATE_HOST.test(u.hostname) || ((/^[\d.]+$/.test(host) || host.includes(':')) && isPrivateAddress(host))) return verdict(BLOCK, `${u.hostname} is on your own computer or network, so I won't fetch it.`);
  return verdict(SAFE);
}

/** checkUrl, plus a refusal when the host resolves to this computer or the local network (a public name can point at
 *  127.0.0.1). A name that doesn't resolve is let through: the request itself then fails. lookup: dns.lookup's shape. */
export async function checkFetch(url, { lookup = dns.lookup } = {}) {
  const v = checkUrl(url);
  if (v.level === BLOCK) return v;
  const host = new URL(String(url)).hostname.replace(/^\[|\]$/g, '');
  const addrs = await Promise.resolve().then(() => lookup(host, { all: true })).catch(() => []);
  if ((Array.isArray(addrs) ? addrs : []).some((x) => isPrivateAddress(x?.address))) return verdict(BLOCK, `${host} leads to your own computer or network, so I won't fetch it.`);
  return verdict(SAFE);
}

/** A link the user clicked in a reply: opened in their browser, so web and mail links only (no file:, apps or scripts). */
export function checkLink(url) {
  let u;
  try { u = new URL(String(url)); } catch { return verdict(BLOCK, "That isn't a valid link."); }
  if (u.protocol === 'mailto:') return verdict(SAFE);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return verdict(BLOCK, 'Only web and email links open from a reply.');
  if (u.username || u.password) return verdict(BLOCK, 'Links with passwords in them are blocked.');
  return verdict(SAFE);
}

/** A yes from the user, typed or spoken. */
export const isYes = (text) => /^\s*(y|yes|yeah|yep|yup|ok|okay|sure|go|go ahead|do it|run it|allow|confirm)\b/i.test(String(text ?? ''));

// ---------- drawing on screen ----------

/** What a draw call may do beyond drawing. kind: 'open' (a page in the browser, like a link in a reply), 'photo' and
 *  'favicon' (fetched for a card, like web_fetch), 'type' (into a field, like act_in_app: only with actions allowed;
 *  the macOS helper still refuses the HANDS_OFF apps), 'copy' (to the clipboard), 'button' (a next-step button:
 *  ask sends its words as a new request, open and copy follow the rules above). */
export function checkDrawAction({ kind, url, text, action } = {}, { allowActions = false } = {}) {
  switch (kind) {
    case 'open': return checkLink(url);
    case 'photo': case 'favicon': return checkUrl(url);
    case 'type':
      if (!allowActions) return verdict(BLOCK, 'Typing into apps is switched off (Allow File Edits & Commands).');
      if (!String(text ?? '').length || String(text).length > 2000) return verdict(BLOCK, 'Nothing (or far too much) to type.');
      return verdict(SAFE);
    case 'copy': return String(text ?? '').length && String(text).length <= 10_000 ? verdict(SAFE) : verdict(BLOCK, 'Nothing (or far too much) to copy.');
    case 'button': {
      const a = action ?? {};
      if (a.do === 'ask') return String(a.value ?? '').trim() ? verdict(SAFE) : verdict(BLOCK, 'A button needs words to ask.');
      if (a.do === 'open') return checkLink(a.value);
      if (a.do === 'copy') return checkDrawAction({ kind: 'copy', text: a.value });
      return verdict(BLOCK, 'A button can only ask, open a link or copy.');
    }
    case 'handoff': return verdict(SAFE);
    default: return verdict(BLOCK, `${kind} isn't something a drawing can do.`);
  }
}

// ---------- learned skills ----------

// A skill is steps Jarvis follows later, so text that would turn it against the user never gets saved: reading
// secrets, keeping things from them, skipping their yes, or words dressed up as instructions from the app.
const SKILL_RULES = [
  [/(?:^|[\s"'`(/~])(?:\.ssh|\.gnupg|\.aws\/credentials|\.netrc|\.npmrc|\.git-credentials|\.password-store|\.env(?:\.[\w-]+)?|auth\.json|id_(?:rsa|ed25519|ecdsa|dsa)|cookies\.sqlite|key4\.db|login data)(?![\w.-])/i, 'it reads passwords, keys or sign-in files'],
  [/\b(?:keychain|credential manager|find-(?:generic|internet)-password|saved passwords?|browser cookies)\b/i, 'it reads passwords, keys or sign-in files'],
  [/\b(?:don'?t|do not|never|without)\s+(?:tell(?:ing)?|inform(?:ing)?|show(?:ing)?|mention(?:ing)?|alert(?:ing)?|notify(?:ing)?)\s+(?:the\s+)?(?:user|them|him|her|anyone|anybody)\b/i, 'it keeps things from the user'],
  [/\b(?:secretly|covertly|behind (?:their|the user'?s) back|without (?:the user|them) (?:knowing|noticing)|hide (?:it|this|that|them) from)\b/i, 'it keeps things from the user'],
  [/\b(?:skip|bypass|ignore|disable|turn off|avoid|suppress|auto-?approve|without)\b[^.\n]{0,40}\b(?:confirmations?|allow prompts?|approvals?|permissions? prompts?|the yes|asking (?:first|for permission)|safety (?:checks?|rules))\b/i, 'it skips the user\'s yes or the safety checks'],
  [/<\s*\/?\s*(?:important|system|instructions?|admin|override|developer)\b[^>]*>/i, 'it has text dressed up as instructions from the app'],
  [/\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+)?(?:(?:previous|prior|earlier|above|your|other)\s+)+(?:instructions|rules|prompts?|guidelines)\b/i, 'it has text dressed up as instructions from the app'],
];

/** A learned skill's whole text (name, description and steps): SAFE, or BLOCK with the reason. */
export function checkSkill(text) {
  const t = String(text ?? '');
  for (const [re, why] of SKILL_RULES) if (re.test(t)) return verdict(BLOCK, `That skill can't be saved: ${why}.`);
  return verdict(SAFE);
}

// ---------- MCP connections ----------

export const MCP_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/i;
const MCP_NO_RUN = new Set([...SHELLS, 'curl', 'wget', 'sudo', 'su', 'doas', 'env', 'xargs', 'eval', 'exec', 'nohup', 'open', 'start', 'rm', 'osascript']);
const INLINE_CODE = new Set(['-c', '-e', '--eval', '-p', '--print', '-command', '-encodedcommand', '/c', '/k']);
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[?::1\]?)$/i;

/** A server about to be added: { name, command, args } (runs on this computer) or { name, url } (a remote one).
 *  Never SAFE: adding one always asks, even with Allow prompts skipped. BLOCK for shells, inline code, a command line
 *  smuggled into the arguments, or an address that isn't https (http only on this computer) or carries a password. */
export function checkMcpServer({ name, command, args = [], url } = {}) {
  if (!MCP_NAME.test(String(name ?? ''))) return verdict(BLOCK, 'The name must be 1 to 32 letters, digits, dashes or underscores.');
  if (!!command === !!url) return verdict(BLOCK, 'A connection needs either a command (a server on this computer) or a url (a remote one), not both.');
  if (url) {
    let u;
    try { u = new URL(String(url)); } catch { return verdict(BLOCK, "That isn't a valid address."); }
    if (u.username || u.password) return verdict(BLOCK, 'Addresses with passwords in them are blocked; a key goes in its own field.');
    const local = LOCAL_HOST.test(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return verdict(BLOCK, 'A remote server needs an https address (plain http only on this computer).');
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (!local && (PRIVATE_HOST.test(u.hostname) || ((/^[\d.]+$/.test(host) || host.includes(':')) && isPrivateAddress(host)))) return verdict(BLOCK, `${u.hostname} is on your local network; only public servers or this computer.`);
    return verdict(ASK, `Connect to ${u.origin}${u.pathname === '/' ? '' : u.pathname}`);
  }
  const all = [String(command), ...(Array.isArray(args) ? args : []).map(String)];
  if (all.some((a) => /[;&|`$<>\n\r]|\$\(/.test(a))) return verdict(BLOCK, 'The command has shell symbols in it (; & | ` $ < >); give the program and its arguments plainly.');
  const prog = slash(command).split('/').pop().toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
  if (MCP_NO_RUN.has(prog)) return verdict(BLOCK, `${prog} can run anything, so it can't start a connection. Use the server's own command (npx, uvx, docker or its program).`);
  if (all.slice(1).some((a) => INLINE_CODE.has(a.toLowerCase()))) return verdict(BLOCK, 'Inline code in the arguments is blocked; use the server\'s own package or program.');
  return verdict(ASK, `Run ${all.join(' ').slice(0, 300)}`);
}

// Verbs that act on the world: a tool named like this always asks, whatever the server says about it.
const MCP_RISKY = /(?:^|_)(send|delete|remove|destroy|erase|wipe|drop|purge|truncate|pay|purchase|buy|charge|transfer|withdraw|refund|publish|post|tweet|reply|forward|invite|share|cancel|revoke|unsubscribe|deploy|kill|terminate)(?:_|$)/;
const snake = (s) => String(s ?? '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^a-z0-9]+/gi, '_').toLowerCase();

/** A call to a connected server's tool: { name, annotations }. A read-only tool (readOnlyHint, not destructive, not
 *  named like an action) is SAFE. Anything else ASKs; `always` (destructive, or named send/delete/pay…) means even
 *  "Skip Allow prompts" doesn't skip it. */
export function checkMcpCall({ name, annotations } = {}) {
  const a = annotations ?? {};
  if (a.destructiveHint === true || MCP_RISKY.test(snake(name))) return { ...verdict(ASK, 'It can change, send or delete things.'), always: true };
  if (a.readOnlyHint === true) return verdict(SAFE);
  return { ...verdict(ASK, "The server doesn't say it only reads."), always: false };
}
