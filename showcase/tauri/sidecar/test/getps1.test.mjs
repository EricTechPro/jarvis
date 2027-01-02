// get.ps1's download check: a match installs, a mismatch never does, and no checksum stops it unless told otherwise.
// The real script is piped into Windows PowerShell, as the README's command does, against a local server. Starting
// the installer is a stub, so nothing is installed. Windows only; elsewhere, set JARVIS_TEST_PWSH to a pwsh to run it.
// Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const shell = process.env.JARVIS_TEST_PWSH || (process.platform === 'win32' ? 'powershell' : '');
if (!shell) { console.log('get.ps1: skipped (Windows only)'); process.exit(0); }

const NAME = 'Jarvis-windows-x64-setup.exe';
const FILE = Buffer.alloc(1024 * 1024 + 1, 'pretend installer '); // get.ps1 refuses anything under 1 MB
const good = createHash('sha256').update(FILE).digest('hex'), bad = 'a'.repeat(64);

let routes = {}, asked = [];
const server = createServer((req, res) => {
  asked.push(req.url);
  const body = routes[req.url];
  res.writeHead(body === undefined ? 404 : 200, { 'content-type': 'application/octet-stream' }).end(body ?? 'not here');
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;

const script = readFileSync(fileURLToPath(new URL('../../../../get.ps1', import.meta.url)), 'utf8');
const local = script.replaceAll('https://api.github.com', `${base}/api`).replaceAll('https://github.com', base);
assert.equal(local.split(base).length - 1, 4, 'every GitHub address in get.ps1 goes to the local server');
// Functions win over cmdlets of the same name: no installer runs, and no running Jarvis is closed.
const stubs = [
  "function Get-Process { }",
  "function Start-Process { $d = Join-Path $env:LOCALAPPDATA 'Jarvis'; New-Item -ItemType Directory -Force -Path $d | Out-Null; Set-Content (Join-Path $d 'jarvis.exe') 'x'; [Console]::WriteLine('RAN SETUP'); [pscustomobject]@{ ExitCode = 0 } }",
  '',
].join('\n');

const run = (env = {}) => new Promise((ok, fail) => {
  asked = [];
  const { JARVIS_URL, JARVIS_VERSION, JARVIS_REPO, JARVIS_ALLOW_UNVERIFIED, ...clean } = process.env;
  const home = mkdtempSync(path.join(os.tmpdir(), 'jarvis-ps1-'));
  const p = spawn(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', '-'], {
    env: { ...clean, LOCALAPPDATA: home, ProgramFiles: clean.ProgramFiles || home, JARVIS_NO_OPEN: '1', no_proxy: '127.0.0.1', ...env },
  });
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('error', fail);
  p.on('close', (status) => { rmSync(home, { recursive: true, force: true }); ok({ status, out, installed: out.includes('RAN SETUP'), asked }); });
  p.stdin.end(stubs + local);
});

const LATEST = '/EricTechPro/jarvis/releases/latest/download', API = '/api/repos/EricTechPro/jarvis/releases';
const release = (digest) => JSON.stringify({ name: 'Jarvis v1', body: 'Notes: café, 日本語, “quotes”', assets: [
  { name: 'Jarvis-macos-x64.dmg', digest: `sha256:${bad}` },
  { name: NAME, ...(digest === undefined ? {} : { digest }) },
] });
const sums = (h) => `${bad}  Jarvis-macos-x64.dmg\n${h}  ${NAME}\n${bad}  ${NAME}.sig\n`;
const app = { [`${LATEST}/${NAME}`]: FILE };
const yes = (r, why) => { assert.ok(r.installed, `${why}: ${r.out}`); assert.match(r.out, /Jarvis is installed in/, why); };
const no = (r, text, why) => { assert.ok(!r.installed, `${why}: ${r.out}`); assert.match(r.out, text, why); assert.notEqual(r.status, 0, why); };

try {
  let r;
  routes = { ...app, [`${LATEST}/SHA256SUMS`]: sums(good) };
  yes(r = await run(), 'SHA256SUMS matches');
  assert.match(r.out, /checksum matches/);
  assert.ok(!r.asked.some((u) => u.startsWith('/api')), 'the API is only asked when there is no SHA256SUMS');

  routes = { ...app, [`${LATEST}/SHA256SUMS`]: sums(bad), [`${API}/latest`]: release(`sha256:${good}`) };
  no(await run(), /doesn't match/, 'SHA256SUMS mismatch');
  no(await run({ JARVIS_ALLOW_UNVERIFIED: '1' }), /doesn't match/, 'a mismatch can\'t be waved through');

  // Releases from before SHA256SUMS (v0.2.12): the digest in GitHub's API.
  routes = { ...app, [`${API}/latest`]: release(`sha256:${good}`) };
  yes(await run(), 'API digest matches');
  routes = { ...app, [`${API}/latest`]: release(`sha256:${bad}`) };
  no(await run(), /doesn't match/, 'API digest mismatch');

  for (const [why, extra] of [
    ['nothing published (or the API is over its limit)', {}],
    ['a null digest', { [`${API}/latest`]: release(null) }],
    ['no digest: the other file\'s is not used', { [`${API}/latest`]: release(undefined) }],
    ['an unreadable SHA256SUMS', { [`${LATEST}/SHA256SUMS`]: '<html>oops</html>\n' }],
  ]) {
    routes = { ...app, ...extra };
    no(await run(), /couldn't get the checksum/, why);
  }
  yes(r = await run({ JARVIS_ALLOW_UNVERIFIED: '1' }), 'no checksum, allowed');
  assert.match(r.out, /unchecked/, 'it says so');

  // A pinned version asks that release, not the latest one.
  const TAG = '/EricTechPro/jarvis/releases/download/v0.2.12';
  routes = { [`${TAG}/${NAME}`]: FILE, [`${API}/tags/v0.2.12`]: release(`sha256:${good}`), [`${LATEST}/SHA256SUMS`]: sums(bad) };
  yes(await run({ JARVIS_VERSION: 'v0.2.12' }), 'a pinned version');

  routes = { '/own': FILE };
  yes(r = await run({ JARVIS_URL: `${base}/own` }), 'JARVIS_URL');
  assert.match(r.out, /isn't checked/, 'JARVIS_URL says it is unchecked');
  console.log('get.ps1 checksum: ok');
} finally { server.close(); }
