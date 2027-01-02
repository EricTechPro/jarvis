// What a delete command would really delete, for safety.mjs: undoes the ways cmd, PowerShell and POSIX shells let the
// same command be written (wrappers, escapes, variables, \\?\ paths, wildcards), then judges each target.
// Pure functions over strings; tested through classifyCommand in test/safety.test.mjs.
import nodePath from 'node:path';
const path = nodePath.posix;
const slash = (p) => String(p ?? '').replace(/\\/g, '/');
export const isWinHome = (home) => /^[a-z]:/i.test(home);

// ---------- cmd's own syntax ----------

// Like safety.mjs's splitCommand, by cmd's rules: only " quotes, \ is an ordinary character, ^ escapes, an unclosed
// quote runs to the end, and ; is a space to the commands that matter here (elsewhere it still splits). Carets are undone, so r^d comes out as rd (^& as a quoted "&").
export function splitWin(cmd) {
  const parts = []; let cur = '', q = false, pipeIn = false;
  const s = cmd.replace(/%comspec%/gi, 'cmd');
  const end = (next) => { if (cur.trim()) { parts.push({ text: cur.trim(), pipeIn }); pipeIn = next; } cur = ''; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') { q = !q; cur += c; continue; }
    if (q && c !== '\n') { cur += c; continue; }
    if (c === '^') { const n = s[++i] ?? ''; if (/[&|<>()]/.test(n)) cur += `"${n}"`; else if (n !== '"' && n !== '\n') cur += n; continue; }
    if (c === '&' && (/[<>]/.test(s[i - 1] ?? '') || (s[i + 1] === '>' && s[i - 1] !== '&'))) { cur += c; continue; }
    if (c === ';' && !/^[@(\s]*(\S*[\\/])?(rd|rmdir|del|erase|for|if|start|call|cmd|powershell|pwsh)\b/i.test(cur)) { end(false); continue; }
    if (c === '\n' || c === '&' || c === '|') { q = false; const twice = s[i + 1] === c; end(c === '|' && !twice); if (c !== '\n' && twice) i++; continue; }
    cur += c;
  }
  end(false);
  return parts;
}
/** The words of a cmd command, quotes removed. `builtin`: del, rd and the like also split on , ; and =. */
export function argvWin(text, builtin = false) {
  const out = []; let cur = '', any = false, q = false;
  const push = () => { if (any) out.push(cur); cur = ''; any = false; };
  for (const c of text) {
    if (c === '"') { if (!q && builtin && /^(\/[a-z])+$/i.test(cur)) push(); q = !q; any = true; continue; }
    if (!q && (/\s/.test(c) || (builtin && /[,;=]/.test(c)))) { push(); continue; }
    cur += c; any = true;
  }
  push();
  return out;
}
/** The words of a POSIX command, with quotes and backslashes undone wherever they are ("$HOME"/x, Docu\ments). */
export function argvPosix(text) {
  const out = []; let cur = '', any = false, q = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q === "'") { if (c === "'") q = null; else cur += c; continue; }
    if (c === '\\' && text[i + 1] === '\n') { i++; continue; } // the line goes on
    if (c === '\\') { const n = text[++i] ?? ''; cur += q && !/["\\$`\n]/.test(n) ? c + n : n; any = true; continue; }
    if (q) { if (c === q) q = null; else cur += c; continue; }
    if (c === '"' || c === "'") { q = c; any = true; continue; }
    if (/\s/.test(c)) { if (any) out.push(cur); cur = ''; any = false; continue; }
    cur += c; any = true;
  }
  if (any) out.push(cur);
  return out;
}

const dropExtraParens = (s) => { let t = s; const n = (c) => t.split(c).length; while (/\)\s*$/.test(t) && n(')') > n('(')) t = t.replace(/\)\s*$/, ''); return t.trim(); };
/** What unwrap gives in place of the rest when loops in loops make more commands than can be looked at. */
export const TOO_MANY = '(too many commands)';
/** The command(s) inside grouping and control words: (rd …), @rd, if exist x rd …, for … do rd …; then rm …, { rm …; }. */
export function unwrap(text, win, left = { n: MOST }) {
  let t = text.trim();
  for (let i = 0; i < 20; i++) {
    let m;
    if (win && (m = /^for\s+(?:\/([dr])\s+(?:(?!%\w\s)("[^"]*"|\S+)\s+)?)?%{1,2}(\w)\s+in\s*\((.*?)\)\s*do\s+([\s\S]+)$/i.exec(t))) {
      // Each thing looped over takes the variable's place, so the loop is judged like the commands written out.
      const [, kind, root, v, set, body] = m, walks = /r/i.test(kind ?? ''), re = new RegExp(`%{1,2}(~[a-z]*)?${v}(?!\\w)`, 'g');
      // for /r walks a whole tree, so a delete in it counts as one with /s.
      const out = [];
      for (const x of set.trim() ? argvWin(set, true) : ['%?%']) {
        if (left.n <= 0) return [...out, TOO_MANY];
        out.push(...unwrap(body.replace(re, () => (walks ? `${root ?? '.'}\\${x}` : x)) + (walks && /^[@(\s]*(del|erase|rd|rmdir)\b/i.test(body) ? ' /s' : ''), win, left));
      }
      return out;
    }
    const next = win
      ? t.replace(/^[@(\s,;=]+/, '').replace(/^(?:call|else)\s+/i, '').replace(/^start\s+(?:"[^"]*"\s+)?(?:\/\w+\s+)*/i, '').replace(/^for\s+\/f\b.*?\)\s*do\s+/i, '')
        .replace(/^if\s+(?:\/i\s+)?(?:not\s+)?(?:(?:exist|defined|errorlevel)\s+(?:"[^"]*"|\S+)|(?:"[^"]*"|[^\s=]+)\s*(?:==|\s(?:equ|neq|lss|leq|gtr|geq)\s)\s*(?:"[^"]*"|\S+))\s+/i, '')
      : t.replace(/^(?:\(\s*|[{!]\s+|(?:then|do|else|elif|if|while|until)\s+)/, '');
    if (next === t) break;
    t = next;
  }
  left.n--;
  return [dropExtraParens(t)];
}
/** What `cmd /c …` or `cmd /k …` runs, read both ways cmd may take its quotes; [] when it runs nothing. */
export function cmdInner(text) {
  const m = /^(?:"[^"]*"|[^\s/]+)((?:\s*\/(?![ckr])[a-z](?::\w*)?)*)\s*\/[ckr]\s*([\s\S]+)$/i.exec(text.replace(/^\S*[\\/](?=cmd(\.exe)?\b)/i, ''));
  if (!m) return [];
  const inner = m[2].replace(/"([&|<>()])"/g, '$1').trim();
  return inner.startsWith('"') ? [inner.slice(1).replace(/"([^"]*)$/, '$1'), inner] : [inner];
}
/** What `sh -c '…' name args` runs, with $1, $@ and the like filled in; null when there's no -c. */
export function shInner(args) {
  let i = 0, c = false;
  for (; i < args.length && /^[-+]./.test(args[i]); i++) {
    if (/^--command=/.test(args[i])) return args[i].slice(10);
    if (/^-[a-z]*c/i.test(args[i]) || args[i] === '--command') c = true;
    if (/^([-+][a-z]*o|--rcfile|--init-file)$/i.test(args[i])) i++;
  }
  if (!c || args[i] == null) return null;
  const pos = args.slice(i + 1);
  return args[i].replace(/\$\{?([@*]|\d)\}?/g, (m, n) => (/\d/.test(n) ? pos[n] ?? m : pos.slice(1).join(' ') || m));
}
/** The commands inside $(…) and `…`, which run wherever they stand (not in '…'). */
export function substitutions(s) {
  const out = []; let q = false, dq = false;
  for (let i = 0; i < s.length; i++) {
    if (q) { if (s[i] === "'") q = false; continue; }
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === '"') { dq = !dq; continue; }
    if (s[i] === "'" && !dq) { q = true; continue; }
    if (s[i] === '`') { const e = s.indexOf('`', i + 1); if (e < 0) break; out.push(s.slice(i + 1, e)); i = e; continue; }
    if (s[i] === '$' && s[i + 1] === '(' && s[i + 2] !== '(') {
      let d = 0, j = i + 1;
      for (; j < s.length; j++) { if (s[j] === '(') d++; else if (s[j] === ')' && !--d) break; }
      out.push(s.slice(i + 2, j)); i = j;
    }
  }
  return out.filter((x) => x.trim());
}

// ---------- where a target leads ----------

/** A target as a plain absolute path (drive first on Windows), or null when it can't be told: a variable
 *  nobody here knows, or a relative path when the folder isn't known (cwd null). `cmd`: read %VARS% even off Windows. */
export function resolveTarget(raw, home, cwd, cmd = isWinHome(home)) {
  home = slash(home);
  const win = isWinHome(home), drive = win ? home.slice(0, 2) : '', user = path.basename(home);
  const vars = {
    userprofile: home, home, homedrive: drive, homepath: home.slice(drive.length), username: user, user, systemdrive: drive, systemroot: `${drive}/Windows`, windir: `${drive}/Windows`,
    onedrive: `${home}/OneDrive`, onedriveconsumer: `${home}/OneDrive`, onedrivecommercial: `${home}/OneDrive`, appdata: `${home}/AppData/Roaming`, localappdata: `${home}/AppData/Local`,
    temp: `${home}/AppData/Local/Temp`, tmp: `${home}/AppData/Local/Temp`, programfiles: `${drive}/Program Files`, 'programfiles(x86)': `${drive}/Program Files (x86)`, programw6432: `${drive}/Program Files`,
    programdata: `${drive}/ProgramData`, allusersprofile: `${drive}/ProgramData`, public: `${drive}/Users/Public`, cd: cwd ?? undefined, pwd: cwd ?? undefined,
  };
  if (!win) { delete vars.temp; delete vars.tmp; }
  const known = (m, n) => { const k = n.toLowerCase(); return Object.hasOwn(vars, k) && vars[k] != null ? vars[k] : m; };
  let t = String(raw ?? '').replace(/["\0]/g, '').trim();
  t = t.replace(/\$\{env:([\w()]+)\}|\$env:(\w+)/gi, (m, a, b) => known(m, a ?? b)).replace(/\$\{(\w+)\}|\$(\w+)/g, (m, a, b) => known(m, a ?? b));
  if (cmd) t = t.replace(/%([^%\s]+(?: \([^%]*\))?)%/g, known).replace(/!([^!\s]+)!/g, known);
  if (/\$[\w{(?@*]|`|\{\}/.test(t) || (cmd && /%|![^!]+!/.test(t))) return null;
  t = slash(t).replace(/^(?:microsoft\.powershell\.core\/)?filesystem::/i, '');
  // \\?\C:\x, \\.\C:\x and \\this-computer\C$\x are C:\x. A whole volume by its id counts as a drive.
  if (/^\/\/[?.]\/volume\{[^}]*\}\/?$/i.test(t)) return 'c:';
  t = t.replace(/^\/\/[?.]\/|^\/\?\?\//, '').replace(/^unc\//i, '//').replace(/^\/\/[^/]+\/([a-z])\$(?=\/|$)/i, '$1:');
  if (/^(volume\{|globalroot)/i.test(t)) return null;
  if (/^\/\/[^/]/.test(t) && win) return t.replace(/\/+$/, '').split('/').length > 4 ? t : null;
  if (/^~/.test(t)) {
    const m = /^~([^/]*)(.*)$/.exec(t);
    if (m[1] === '' || m[1].toLowerCase() === user.toLowerCase()) t = home + m[2];
    else if (!/^\d/.test(m[1])) return null;
  }
  if (win) t = t.replace(/^\/(?:mnt\/)?([a-z])(?=\/|$)/i, '$1:');
  t = t.replace(/^([a-z]:)(?=[^/])/i, '$1/');
  if (/^\//.test(t)) t = (win ? (/^[a-z]:/i.exec(cwd ?? '')?.[0] ?? drive) : '') + t;
  else if (!/^[a-z]:/i.test(t)) { if (cwd == null) return null; t = `${slash(cwd)}/${t}`; }
  const d = /^[a-z]:/i.exec(t)?.[0] ?? '';
  let p = path.normalize(`/${t.slice(d.length)}`).replace(/^\/+/, '/');
  // Windows ignores dots and spaces at the end of a name.
  if (d) p = p.split('/').map((x) => (/^\.{0,2}$/.test(x) ? x : x.replace(/[. ]+$/, ''))).join('/');
  p = p.replace(/^\/System\/Volumes\/Data(?=\/|$)/i, '').replace(/\/+$/, '');
  return d + p || '/';
}

const POSIX_SYSTEM = /^\/(system|usr|bin|sbin|etc|lib|lib64|boot|private)(\/[^/]+)?$/;
const WIN_SYSTEM = /^[a-z]:\/(windows(?!\/temp\/.)(\/.*)?|program files( \(x86\))?|programdata)$/;
// A folder nothing may clear out: a drive, home or one above it, another user's, Desktop, Documents, Downloads, system.
function broad(a, h) {
  if (a === '/' || /^[a-z]:$/.test(a) || a === h || h.startsWith(`${a}/`)) return true;
  if (WIN_SYSTEM.test(a) || /^[a-z]:\/(users(\/[^/]+)?|.*\/(desktop|documents|downloads))$/.test(a)) return true;
  if (isWinHome(h)) return path.dirname(a) === path.dirname(h) || /\/(desktop|documents|downloads)$/.test(a) || (a.startsWith(`${h}/`) && /^(onedrive( - [^/]+)?|appdata(\/(local|locallow|roaming))?)$/.test(a.slice(h.length + 1)));
  return path.dirname(a) === '/' || POSIX_SYSTEM.test(a) || (a.startsWith(`${h}/`) && /^(library|desktop|documents|downloads)$/.test(a.slice(h.length + 1)));
}
const guarded = (h) => {
  const d = /^[a-z]:/.exec(h)?.[0];
  const own = ['desktop', 'documents', 'downloads'], up = [];
  for (let a = h; a !== '/' && a !== '.'; a = path.dirname(a)) up.push(a);
  return [...up, ...own.map((x) => `${h}/${x}`), ...(d ? [`${h}/appdata`, `${h}/onedrive`, ...own.map((x) => `${h}/onedrive/${x}`), ...['windows', 'program files', 'program files (x86)', 'programdata'].map((x) => `${d}/${x}`)] : [`${h}/library`, '/system', '/usr', '/etc', '/applications', '/library'])];
};
const WILD = /[*?[]|~\d/;

/** 'block' for a folder nothing may clear out (also as everything in it: *, *.*, ?*), 'unsure' when what it means
 *  can't be told, 'ok' otherwise. */
export function judgeDelete(raw, home, cwd, cmd) {
  let a = resolveTarget(raw, home, cwd, cmd)?.toLowerCase();
  if (a == null) return 'unsure';
  const h = slash(home).toLowerCase().replace(/\/$/, '');
  while (/\/[*?.]*[*?][*?.]*$/.test(a)) a = a.replace(/\/[^/]*$/, '') || '/';
  if (broad(a, h)) return 'block';
  if (!WILD.test(a)) return 'ok';
  // A wildcard or a short name (DOCUME~1) that one of those folders would match.
  const esc = (s) => s.replace(/[.+^${}()|\\]/g, '\\$&');
  let re;
  try { re = new RegExp(`^${esc(a.replace(/~\d+(\.\w*)?(?=\/|$)/g, '*')).replace(/\[!/g, '[^').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')}$`); } catch { return 'unsure'; }
  if (guarded(h).some((g) => re.test(g) || re.test(g.replace(/ /g, '')))) return 'block';
  // Some of everything under one of them (del /s C:\Users\ken\*.txt).
  return /[*?[]/.test(path.basename(a)) && broad(path.dirname(a), h) ? 'unsure' : 'ok';
}
// Loops in loops and braces in braces multiply: this many are looked at, and more is UNKNOWN.
const MOST = 200;
/** Stands for things nobody can tell, maybe many: judged 'unsure', and a wildcard. */
export const UNKNOWN = '$(unknown)/*';
/** At most MOST of what make(x) gives for each of list, then UNKNOWN when there's more. */
export function flatMost(list, make) {
  const out = [];
  for (const x of list) for (const y of make(x)) { if (out.length >= MOST) return [...out, UNKNOWN]; out.push(y); }
  return out;
}
// What {1..9}, {a..f} or {01..09..2} stands for (one more than MOST at most), or null. `size`: how many in full.
function braceRange(m) {
  const r = /^(-?\d+|[a-z])\.\.(-?\d+|[a-z])(?:\.\.(-?\d+))?$/i.exec(m);
  if (!r || /\d/.test(r[1]) !== /\d/.test(r[2])) return null;
  const num = /\d/.test(r[1]), at = (x) => (num ? Number(x) : x.charCodeAt(0)), [a, b] = [at(r[1]), at(r[2])], step = Math.abs(Number(r[3] ?? 1)) || 1, wide = /^-?0\d/.test(r[1]) ? r[1].length : 0;
  const size = Math.floor(Math.abs(b - a) / step) + 1;
  const of = Array.from({ length: Math.min(size, MOST + 1) }, (_, i) => { const n = a + (b < a ? -i : i) * step; return num ? String(n).padStart(wide, '0') : String.fromCharCode(n); });
  return Object.assign(of, { size });
}
/** About how many names {a,b}{1..9} stands for, without writing them out: never too few. */
export function braceCount(s) {
  let n = 1, t = s, next;
  const one = (_, m) => { n *= m.includes(',') ? m.split(',').length : braceRange(m)?.size ?? 1; return ''; };
  while ((next = t.replace(/\{([^{}]*)\}/g, one)) !== t) t = next;
  return n;
}
/** ~/{Documents,Desktop} → both. */
export function expandBraces(s) {
  const out = [], todo = [s];
  while (todo.length) {
    const t = todo.pop();
    if (out.length + todo.length > MOST) return [...out, t, ...todo.reverse().slice(0, MOST), UNKNOWN];
    let of = null, m;
    for (m of t.matchAll(/\{([^{}]*)\}/g)) if ((of = m[1].includes(',') ? m[1].split(',') : braceRange(m[1]))) break;
    if (!of) { out.push(t); continue; }
    if (of.length > MOST) todo.unshift(UNKNOWN);
    // Backwards, so the first comes off first.
    for (const x of of.slice(0, MOST).reverse()) todo.push(t.slice(0, m.index) + x + t.slice(m.index + m[0].length));
  }
  return out;
}
/** The worst of several: block, then unsure (also with nothing named), then ok. */
export function judgeAll(targets, home, cwd, cmd) {
  const all = targets.map((t) => judgeDelete(t, home, cwd, cmd));
  return all.includes('block') ? 'block' : !all.length || all.includes('unsure') ? 'unsure' : 'ok';
}
/** cmd's del, erase, rd, rmdir: { tree (/s), targets }, with switches in any order, glued, or stuck to the path. */
export function winDelete(args) {
  const sw = new Set(), targets = [];
  for (let a of args) {
    if (a.startsWith('/')) {
      const m = /(?:[a-z]:(?=[\\/]|$)|\\|%|~).*$/i.exec(a.slice(2)), flags = m ? a.slice(0, a.length - m[0].length) : a;
      for (const x of flags.matchAll(/\/([a-z])/gi)) sw.add(x[1].toLowerCase());
      if (m) targets.push(m[0]);
      continue;
    }
    const m = /^([^/]*[^/:])((?:\/[a-z])+)$/i.exec(a);
    if (m) { for (const x of m[2].matchAll(/\/([a-z])/gi)) sw.add(x[1].toLowerCase()); a = m[1]; }
    targets.push(a);
  }
  return { tree: sw.has('s'), targets };
}

// ---------- losing files without a delete ----------

const MOVES = /^(mv|move|ren|rename)$/i, RENAMES = /^(ren|rename|rename-item|rni)$/i;
const PS_MOVE = /^(move-item|mi|rename-item|rni)$/i, PS_MOVES = /^(move-item|mi|mv|move|rename-item|rni|ren)$/i;
const MOVED = 'This moves a whole folder like your home, Desktop or Documents away.', MIRRORED = 'This deletes everything in the destination that isn\'t in the source.';
const LOOP_VAR = /[$`]|%~?[a-z]/i;
// Targets with a loop's variable filled in: loop is { vars: { f: [what it goes over] } }, or null outside one.
const spread = (targets, loop) => flatMost(Object.entries(loop?.vars ?? {}).reduce((all, [v, vals]) => {
  const re = new RegExp(`\\$(?:\\{${v}\\}|${v}(?!\\w))`, 'g');
  return flatMost(all, (t) => (t.search(re) < 0 ? [t] : flatMost(vals, (x) => [t.replace(re, () => x)])));
}, targets), expandBraces);
/** Why taking these away could lose a lot, or '': one is a whole personal folder, or stands for many files (a
 *  wildcard, a loop's variable) right in one, or for many that can't be told. */
function takesMuch(targets, home, cwd, cmd, loop) {
  const all = spread(targets, loop), judged = all.map((t) => judgeDelete(t, home, cwd, cmd));
  if (judged.includes('block')) return MOVED;
  const looped = (t) => LOOP_VAR.test(t) && (!!loop || (cmd && /%~?\w*$/.test(t) && !/%[^%]+%/.test(t)));
  return all.some((t, i) => judged[i] === 'unsure' && (/[*?[]/.test(t) || looped(t))) ? 'This moves many files at once, from a folder like Documents or one I can\'t tell.' : '';
}
// A variable outside quotes, or "$@", may be many words.
const manyWords = (text) => /\$\{?(@|\w+\[@\])|\$[\w{*]/.test(text.replace(/\\[\s\S]|'[^']*'|"((?:\\.|[^"\\])*)"/g, (m, q) => (/\$\{?(@|\w+\[@\])/.test(q ?? '') ? '$@' : '""')));
/** Whether these are more than one file. */
const several = (targets, loop) => { const all = spread(targets, loop); return all.length > 1 || all.some((t) => /[*?[]/.test(t) || (!!loop && LOOP_VAR.test(t))); };

// rsync's -n and robocopy's /L only say what would happen. A -n that may be another option's value isn't one.
const dryRsync = (args) => args.some((a, i) => (a === '--dry-run' || /^-[^-efTBM@]*n/.test(a)) && !/^-[^-]*[efTBM@]$|^--(?!del|archive|recursive|verbose|progress|stats|remove-source-files)[^=]*$/.test(args[i - 1] ?? '')) && !args.some((a) => /^--no-(n|dry-run)$/.test(a));

// truncate: { files, grows }; grows: the size only ever makes a file longer. Long options may be cut short (--siz).
function truncated(args) {
  const files = [], sizes = []; let like = false;
  for (let i = 0; i < args.length; i++) {
    const m = /^(?:-[co]*(s|r)|--(s|r)[a-z]*(?:=|$))(.*)$/s.exec(args[i]);
    if (!m) { if (!/^-/.test(args[i])) files.push(args[i]); continue; }
    const v = m[3] || args[++i] || '';
    if ((m[1] ?? m[2]) === 'r') like = true; else sizes.push(v);
  }
  return { files, grows: !like && sizes.every((v) => /^\s*[+>%]/.test(v)) };
}

// PowerShell's parameters that take a value which isn't the thing acted on.
const PS_VALUE = /^-(ea|erroraction|wa|warningaction|filter|fi|include|exclude|depth|credential)$/i, PS_TO = /^-(?!debug)(d|n)\w*(:|$)/i;
/** What a Move-Item or Rename-Item moves: -Destination and -NewName say where to, whatever the order. */
function psMoved(args) {
  const what = [];
  for (let i = 0; i < args.length; i++) {
    if (PS_VALUE.test(args[i]) || (PS_TO.test(args[i]) && !args[i].includes(':'))) i++;
    else if (/^-(path|literalpath|lp|pspath):/i.test(args[i])) what.push(args[i].replace(/^[^:]*:/, ''));
    else if (!/^-/.test(args[i])) what.push(args[i]);
  }
  if (!args.some((a) => PS_TO.test(a)) && what.length > 1) what.pop();
  return what;
}

/** Why a command that isn't a delete could still lose many files at once, or '': mirroring (robocopy /MIR or /PURGE,
 *  rsync --delete), rsync removing its sources, truncate on several files, and moving or renaming home, Desktop,
 *  Documents and the like. loop: see spread. text: the command as written, for its quotes. */
export function massLoss(name, args, home, cwd, cmd, loop = null, text = '') {
  const away = (targets) => takesMuch(targets, home, cwd, cmd, loop);
  if (name === 'robocopy') {
    const has = (re) => args.some((a) => re.test(a));
    if (has(/^\/l$/i)) return '';
    return has(/^\/(mir|purge)$/i) ? MIRRORED : has(/^\/mov(e)?$/i) ? away(args.filter((a) => !/^\/[a-z]+(:.*)?$/i.test(a)).slice(0, 1)) : '';
  }
  if (name === 'rsync') return dryRsync(args) ? '' : args.some((a) => /^--del(ete(-[a-z-]+)?)?$/.test(a)) ? MIRRORED : args.some((a) => /^--remove-(source|sent)-files$/.test(a)) ? 'This deletes the files it copied from where they were.' : '';
  if (name === 'truncate') { const t = truncated(args); return !t.grows && (several(t.files, loop) || (t.files.some((f) => /\$/.test(f)) && manyWords(text))) ? 'This empties or cuts several files at once.' : ''; }
  if (PS_MOVE.test(name)) return away(psMoved(args));
  if (!MOVES.test(name)) return '';
  const from = []; let into = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^(-[a-z]*t|--t[a-z-]*)$/.test(a)) { into = true; i++; } else if (/^(-t.|--t[a-z-]*=)/.test(a)) into = true; // --target-directory may be cut short
    else if (!/^-/.test(a) && !/^\/-?y$/i.test(a)) from.push(a);
  }
  if (RENAMES.test(name)) from.splice(1); else if (!into && from.length > 1) from.pop();
  return away(from);
}

// ---------- PowerShell ----------

const PS_DELETE = /^(?:.*[\\/])?(remove-item|ri|rm|rmdir|rd|del|erase)$/i, PS_LIST = /^(get-childitem|gci|ls|dir|get-item|gi)$/i, PS_PICKS = /^(where-object|where|\?|sort-object|sort|select-object|select)$/i;
export const isPsDelete = (name) => /^(remove-item|ri)$/i.test(name);
/** A PowerShell script: 'block' or 'unsure' for a delete in it, 'ok' for none (or an ordinary one), and `inner`: the
 *  cmd commands it runs. */
export function psDeletes(script, home, cwd) {
  const found = [], inner = [];
  // Backticks are escapes; statements end at ; and newlines, and { } ( ) & only group.
  const src = script.replace(/`([\s\S])/g, '$1');
  // inside: in the { } of a stage that something is piped into (gci | % { … }), where $_ is each of those.
  // head: in the ( ) of a foreach, whose list may be in parentheses, pipelines and sums of its own.
  const stages = [], blocks = []; let heads = 0, parens = 0, words = [], cur = '', any = false, q = null, piped = false;
  const word = () => { if (any) words.push(cur); cur = ''; any = false; };
  const stage = (pipe) => { word(); if (words.length) { stages.push({ words, piped, inside: blocks.includes(true), head: parens ? heads : 0 }); piped = pipe; } else piped = pipe && stages.length > 0; words = []; };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === q) q = null; else cur += c; continue; }
    if (c === '"' || c === "'") { q = c; any = true; continue; }
    if (c === '$' && src[i + 1] === '{') { const e = src.indexOf('}', i); if (e > 0) { cur += src.slice(i, e + 1); any = true; i = e; continue; } }
    if (c === '|') { stage(true); continue; }
    if (c === '{') { const fed = piped; stage(false); blocks.push(fed); continue; }
    if (c === '}') { stage(false); piped = blocks.pop() ?? false; continue; }
    if (c === '(' && /^[$@]$/.test(cur)) { cur = ''; any = false; } // $(…) and @(…)
    if (c === '(' && !parens) { word(); const loops = words.length === 1 && /^foreach$/i.test(words[0]); stage(false); if (loops) { parens = 1; heads++; } continue; }
    if (/[;\n()&]/.test(c)) { stage(false); if (parens) parens += c === '(' ? 1 : c === ')' ? -1 : 0; continue; }
    if (/[\s,]/.test(c)) { word(); continue; }
    cur += c; any = true;
  }
  stage(false);
  let source = null; // what a pipeline started with
  const each = {}; let over = null; // foreach ($f in …): what $f goes over, and the list being read: { head, name }
  // Things named or piped in, with $_ and a foreach's variable as what they stand for.
  const meant = (targets, inside) => flatMost(targets, (t) => { const v = /^\$(\w+)(\.(fullname|pspath|name))?$/i.exec(t)?.[1].toLowerCase(); return (v && ((each[v]?.length === 0 ? [UNKNOWN] : each[v]) ?? (inside && /^(_|psitem)$/.test(v) ? source?.targets : null))) || [t]; });
  for (const { words: [name = '', ...args], piped: fed, inside, head } of stages) {
    const flags = args.filter((a) => /^-[a-z]/i.test(a)), rest = [];
    for (let i = 0; i < args.length; i++) {
      if (PS_VALUE.test(args[i])) { i++; continue; }
      if (/^-(path|literalpath|lp|pspath):/i.test(args[i])) rest.push(args[i].replace(/^[^:]*:/, ''));
      else if (!/^-[a-z]/i.test(args[i])) rest.push(args[i]);
    }
    const deep = flags.some((f) => /^-r(e(c(u(r(se?)?)?)?)?)?(:|$)/i.test(f));
    if (/^(set-location|sl|cd|chdir|push-location|pushd)$/i.test(name)) { cwd = resolveTarget(rest[0] ?? '~', home, cwd); source = null; continue; }
    if (/^(cmd(\.exe)?)$/i.test(name) || (/^(start-process|saps|start)$/i.test(name) && /^cmd(\.exe)?$/i.test(rest[0] ?? ''))) { inner.push(['cmd', ...args.filter((a) => !/^cmd(\.exe)?$/i.test(a) && !/^-/.test(a)).map((a) => (/^[^/].*\s/.test(a) ? `"${a}"` : a))].join(' ')); continue; }
    if (PS_DELETE.test(name)) {
      const from = rest.length ? { deep, targets: rest } : fed && source ? { deep: deep || source.deep, targets: source.targets } : { deep, targets: [] };
      const v = judgeAll(from.targets, home, cwd);
      if (v === 'block' || (v === 'unsure' && (from.deep || fed))) found.push(v);
      continue;
    }
    // Moving things away, or emptying files, by what's named or what's piped in.
    const verb = name.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase(), loop = inside || fed || Object.keys(each).length ? {} : null;
    if (PS_MOVES.test(verb) || /^(clear-content|clc)$/.test(verb)) {
      const moves = PS_MOVES.test(verb), what = fed ? source?.targets ?? ['$_'] : meant(moves ? psMoved(args) : rest, inside);
      if (moves ? takesMuch(what, home, cwd, false, loop) : fed || inside || several(what, loop) || what.some((t) => /^\$\{?\w+\}?$/.test(t)) || flags.some((f) => /^-(i(?!nf)|exc|fi)\w*/i.test(f))) found.push('unsure');
      continue;
    }
    if (/^\$\w+$/.test(name) && /^in$/i.test(args[0] ?? '')) { const v = name.slice(1).toLowerCase(), listed = PS_LIST.test(args[1] ?? ''), of = rest.slice(listed ? 2 : 1); each[v] = of.length ? of : listed ? ['.'] : []; over = { head, v }; continue; }
    if (massLoss(verb, args, home, cwd)) { found.push('unsure'); continue; }
    // The rest of a foreach's list: more listings add to it, sorting and picking don't change where it's from, and
    // what anything else gives can't be told.
    if (head && over?.head === head) {
      if (!fed && PS_LIST.test(name)) { source = { deep, targets: rest.length ? rest : ['.'] }; each[over.v].push(...source.targets); }
      else if (!inside && !/^\W+$|^\./.test(name) && !(fed && PS_PICKS.test(name))) each[over.v].push(UNKNOWN);
      continue;
    }
    if (PS_LIST.test(name)) source = { deep, targets: rest.length ? rest : ['.'] };
    else if (!fed && !inside) source = null;
  }
  // [IO.Directory]::Delete('…') and (Get-Item …).Delete(); [IO.File]::Delete is a single file.
  for (const m of src.matchAll(/(\[[\w.]+\]::|\.)delete\(\s*(?:(['"])(.*?)\2)?/gi)) if (!/io\.file\]/i.test(m[1])) found.push(m[3] && judgeDelete(m[3], home, cwd) === 'block' ? 'block' : 'unsure');
  return { level: found.includes('block') ? 'block' : found.length ? 'unsure' : 'ok', inner };
}

/** Code handed to another program (python -c, node -e, forfiles /c) that looks like it deletes whole folders. */
export const looksLikeWipe = (s) => /\brm\s+(-\S+\s+)*(-[a-z]*r|--r)|\b(rd|rmdir|del|erase)\b[^&|\n]*\/s\b|\bremove-item\b|\brmtree\b|\brm(dir)?Sync\b|\bfs\.(promises\.)?rm\b|\brimraf\b|\brm_rf?\b|\bremove_tree\b|\bdirectory\]?(::|\.)delete\b/i.test(s)
  || [...s.matchAll(/\b(rsync|robocopy|truncate)\b([^;|&\n]*)/gi)].some(([, name, args]) => massLoss(name.toLowerCase(), args.split(/[\s"'`()[\]]+/).filter(Boolean), '/', '/'));
