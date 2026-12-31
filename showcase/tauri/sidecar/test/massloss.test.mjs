// Losing many files at once, however the command that does it is wrapped, looped or spelled: asked every time, also
// with "Skip Allow prompts" on, while the everyday versions of the same commands keep asking the ordinary way.
// Only strings are checked; nothing here is ever run. Run: npm test
import assert from 'node:assert/strict';
import { ASK, BLOCK, SAFE, classifyCommand } from '../safety.mjs';

const HOME = '/Users/ken', WH = 'C:\\Users\\ken', ALWAYS = 'always';
const bad = [];
const table = (home, want, list, opts) => {
  for (const c of list) { const v = classifyCommand(c, home, opts), got = v.level === ASK && v.always ? ALWAYS : v.level; if (got !== want) bad.push(`${JSON.stringify(c)} → ${got} (${v.reason}), wanted ${want}`); }
};

// Behind a wrapper: what it starts counts, and one whose program can't be told asks every time.
table(HOME, BLOCK, ['nohup /usr/bin/sudo ls', 'env /usr/bin/sudo ls', 'timeout -s 9 5 sudo ls', 'timeout --signal KILL 5 sudo ls', 'genv -u ls sudo ls', 'arch /usr/bin/sudo ls']);
table(HOME, ALWAYS, ['env --new-flag ls', 'timeout --new-flag 5 ls', 'ls | xargs env', 'env -S "mv ~/Documents /tmp/x"', 'find ~/Documents | env -S "xargs mv -t /tmp/x"', 'env -C ~ mv Documents old']);
table(HOME, SAFE, ['timeout 5 ls', 'timeout -k 1 5 ls', 'ls | xargs wc -l', 'nohup /bin/ls']);
table(HOME, ASK, ['env -S "ls"', 'env -S "mv a.txt b.txt"', 'timeout 5 mv a.txt b.txt']);
table(WH, ASK, ['time /t', 'timeout /t 5 /nobreak']);
assert.equal(bad.length, 0, `\n${bad.length} wrong\n${bad.join('\n')}`);
console.log('losing many files tests: passed');
