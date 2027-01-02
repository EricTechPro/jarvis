// Keep the framework in sync and the lockfile usable outside a developer's npm mirror.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file) => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
const { dependencies } = read('package.json');
const { packages } = read('package-lock.json');
const version = dependencies['@kenkaiiii/gg-core'];
assert.match(version, /^\d+\.\d+\.\d+$/);
for (const name of ['gg-agent', 'gg-ai', 'gg-core', 'ggcoder']) {
  const id = '@kenkaiiii/' + name;
  assert.equal(dependencies[id], version, id);
  assert.equal(packages['node_modules/' + id].version, version, id);
}

const resolved = Object.entries(packages).filter(([, entry]) => 'resolved' in entry);
assert.ok(resolved.length, 'expected npm tarballs in the lockfile');
for (const [path, entry] of resolved) {
  assert.equal(new URL(entry.resolved).origin, 'https://registry.npmjs.org', path);
  assert.match(entry.integrity, /^(?:sha256-[A-Za-z0-9+/]{43}=|sha384-[A-Za-z0-9+/]{64}|sha512-[A-Za-z0-9+/]{86}==)$/, path);
}
