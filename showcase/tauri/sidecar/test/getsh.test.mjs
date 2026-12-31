// get.sh's download check: a match installs, a mismatch never does, and no checksum stops it unless told otherwise.
// The real script runs with real curl against a local server; the install steps are stubs, so nothing is installed.
// Run: npm test
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

// get.ps1 can't run here: PowerShell 5.1 reads a file with no BOM as the PC's own code page, and GitHub's JSON is UTF-8.
{
  const ps1 = readFileSync(fileURLToPath(new URL('../../../../get.ps1', import.meta.url)), 'utf8');
  const reads = ps1.split('\n').filter((l) => /Get-Content\b.*-Raw/.test(l));
  assert.ok(reads.length, 'it reads the release as one text');
  for (const l of reads) assert.match(l, /-Encoding UTF8\b/, l.trim());
}

if (process.platform === 'win32') { console.log('get.sh: skipped on Windows'); process.exit(0); }

const NAME = 'Jarvis-linux-x64.AppImage';
const FILE = 'pretend app';
const good = createHash('sha256').update(FILE).digest('hex'), bad = 'a'.repeat(64);

let routes = {}, asked = [];
const server = createServer((req, res) => {
  asked.push(req.url);
  const body = routes[req.url];
  res.writeHead(body === undefined ? 404 : 200).end(body ?? 'not here');
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;

const script = readFileSync(fileURLToPath(new URL('../../../../get.sh', import.meta.url)), 'utf8');
assert.match(script, /\nmain "\$@"\n$/, 'main is called on the last line');
// github.com and api.github.com become the local server; the machine is a Linux PC, whatever runs the test.
const stubs = `
curl() { local a args=(); for a in "$@"; do a="\${a/#https:\\/\\/api.github.com/$BASE/api}"; args+=("\${a/#https:\\/\\/github.com/$BASE}"); done; command curl "\${args[@]}"; }
uname() { case "$1" in -s) echo Linux ;; *) echo x86_64 ;; esac; }
id() { echo 501; }
install_linux() { echo "INSTALLED $(cat "$1")"; }
install_macos() { echo "INSTALLED on a Mac?"; }
main "$@"
`;
const code = script.replace(/main "\$@"\n$/, stubs);

const run = (args = [], env = {}) => new Promise((ok) => {
  asked = [];
  const { JARVIS_URL, JARVIS_VERSION, JARVIS_REPO, JARVIS_ALLOW_UNVERIFIED, ...clean } = process.env;
  const p = spawn('bash', ['-c', code, 'get.sh', ...args], { env: { ...clean, BASE: base, no_proxy: '127.0.0.1', ...env } });
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (status) => ok({ status, out, installed: out.includes('INSTALLED'), asked }));
});

const LATEST = '/EricTechPro/jarvis/releases/latest/download', API = '/api/repos/EricTechPro/jarvis/releases';
// In GitHub's order, with a neighbour on each side and release notes that try to pass for an asset.
const release = (digest, space = 2) => JSON.stringify({ name: 'Jarvis v1', assets: [
  { name: 'Jarvis-linux-x64.deb', uploader: { login: 'x' }, digest: `sha256:${bad}` },
  { name: NAME, uploader: { login: 'x' }, ...(digest === undefined ? {} : { digest }) },
  { name: 'Jarvis-linux-x64.rpm', uploader: { login: 'x' }, digest: `sha256:${bad}` },
], body: `{"name": "${NAME}", "digest": "sha256:${bad}"}` }, null, space);
const sums = (h) => `${bad}  Jarvis-linux-x64.deb\n${h}  ${NAME}\n${bad}  ${NAME}.sig\n`;
const app = { [`${LATEST}/${NAME}`]: FILE };
const yes = (r, why) => { assert.equal(r.status, 0, `${why}: ${r.out}`); assert.ok(r.installed, why); };
const no = (r, text, why) => { assert.notEqual(r.status, 0, `${why}: ${r.out}`); assert.ok(!r.installed, why); assert.match(r.out, text, why); };

try {
  let r;
  routes = { ...app, [`${LATEST}/SHA256SUMS`]: sums(good) };
  yes(r = await run(), 'SHA256SUMS matches');
  assert.ok(!r.asked.some((u) => u.startsWith('/api')), 'the API is only asked when there is no SHA256SUMS');

  routes = { ...app, [`${LATEST}/SHA256SUMS`]: sums(bad), [`${API}/latest`]: release(`sha256:${good}`) };
  no(await run(), /doesn't match/, 'SHA256SUMS mismatch');
  no(await run([], { JARVIS_ALLOW_UNVERIFIED: '1' }), /doesn't match/, 'a mismatch can\'t be waved through');

  // Releases from before SHA256SUMS (v0.2.12): the digest in GitHub's API.
  routes = { ...app, [`${API}/latest`]: release(`sha256:${good}`) };
  yes(await run(), 'API digest matches');
  routes = { ...app, [`${API}/latest`]: release(`sha256:${good}`, 0) };
  yes(await run(), 'API digest matches in one-line JSON');
  routes = { ...app, [`${API}/latest`]: release(`sha256:${bad}`) };
  no(await run(), /doesn't match/, 'API digest mismatch');

  for (const [why, extra] of [
    ['nothing published (or the API is over its limit)', {}],
    ['a null digest', { [`${API}/latest`]: release(null) }],
    ['no digest: the next file\'s is not used', { [`${API}/latest`]: release(undefined) }],
    ['an unreadable SHA256SUMS', { [`${LATEST}/SHA256SUMS`]: '<html>oops</html>\n' }],
  ]) {
    routes = { ...app, ...extra };
    no(await run(), /couldn't get the checksum/, why);
    yes(r = await run([], { JARVIS_ALLOW_UNVERIFIED: '1' }), `${why}, allowed`);
    assert.match(r.out, /unchecked/, `${why}: it says so`);
  }

  // A pinned version asks that release, not the latest one.
  const TAG = '/EricTechPro/jarvis/releases/download/v0.2.12';
  routes = { [`${TAG}/${NAME}`]: FILE, [`${API}/tags/v0.2.12`]: release(`sha256:${good}`), [`${LATEST}/SHA256SUMS`]: sums(bad) };
  yes(await run(['--version', 'v0.2.12']), 'a pinned version');

  routes = { '/own': FILE };
  yes(r = await run([], { JARVIS_URL: `${base}/own` }), 'JARVIS_URL');
  assert.match(r.out, /isn't checked/, 'JARVIS_URL says it is unchecked');
  console.log('get.sh checksum: ok');
} finally { server.close(); }
