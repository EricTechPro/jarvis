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
// xargs with its flags bundled, spelled out or unknown.
table(HOME, ALWAYS, [
  'ls ~/Documents | xargs -0I{} mv {} /tmp/x', 'ls ~/Documents | xargs -rI{} mv {} /tmp/x', 'ls ~/Documents | xargs -tI % mv % /tmp/x', 'ls ~/Documents | xargs -i mv {} /tmp/x', 'ls ~/Documents | xargs -0i% mv % /tmp/x',
  'ls ~/Documents | xargs --replace mv {} /tmp/x', 'ls ~/Documents | xargs --replace=% mv % /tmp/x', 'ls ~/Documents | xargs --max-args 1 mv -t /tmp/x', 'ls ~/Documents | xargs --max-procs 4 mv -t /tmp/x', 'ls ~/Documents | xargs --max-procs=4 mv -t /tmp/x',
  'ls ~/Documents | xargs --delimiter X mv -t /tmp/x', 'ls | xargs --max-args 1 truncate -s 0', 'ls | xargs --new-flag 1 truncate -s 0', 'ls | xargs --new-flag touch', 'ls | xargs -Z touch', 'ls | xargs --new-flag cat',
]);
table(HOME, ASK, ['ls ~/projects/app | xargs -0I{} mv {} ~/Documents', 'ls ~/projects/app | xargs --max-args 1 mv -t ~/Documents', 'ls | xargs --max-args 1 touch', 'ls | xargs -0rI{} cp {} ~/backup']);
table(HOME, SAFE, ['ls | xargs --max-args 1 --max-procs 4 cat', 'ls | xargs -0I{} cat {}', 'ls | xargs --delimiter X wc -l']);
// PowerShell's foreach over a list in parentheses.
table(WH, ALWAYS, [
  'powershell -c "foreach ($f in (gci ~\\Documents)) { Move-Item $f D:\\old }"', 'powershell -c "foreach($f in (gci ~\\Documents -File)) { Move-Item $f.FullName D:\\old }"', 'powershell -c "foreach ($f in @(gci ~\\Documents)) { Move-Item $f D:\\old }"',
  'powershell -c "foreach ($f in $(gci ~\\Documents)) { Move-Item $f D:\\old }"', 'powershell -c "foreach ($f in (gci ~\\Documents | sort Name)) { Move-Item $f D:\\old }"', 'powershell -c "foreach ($f in (gci ~\\Documents).FullName) { Move-Item $f D:\\old }"',
  'powershell -c "foreach ($f in (gci C:\\x\\in) + (gci ~\\Documents)) { Move-Item $f D:\\old }"', 'powershell -c "cd C:\\x; foreach ($f in (gci ~\\Documents)) { Move-Item $f D:\\old }"',
  // What it goes over can't be told.
  'powershell -c "cd C:\\x\\in; foreach ($f in (Get-Content list.txt)) { Move-Item $f D:\\old }"', 'powershell -c "foreach ($f in (Get-Content list.txt)) { Move-Item $f D:\\old }"', 'powershell -c "foreach ($f in (gci $dir)) { Move-Item $f D:\\old }"',
  'powershell -c "foreach ($f in $list) { Move-Item $f D:\\old }"', 'powershell -c "(gci ~\\Documents) | Move-Item -Destination D:\\old"', 'powershell -c "(Get-Content list.txt) | Move-Item -Destination D:\\old"',
]);
table(WH, ASK, [
  'powershell -c "foreach ($f in (gci C:\\x\\in)) { Move-Item $f ~\\Documents }"', 'powershell -c "foreach ($f in (gci C:\\x\\in | ? { $_.Length } | sort Name)) { Move-Item $f D:\\old }"', 'powershell -c "foreach ($f in @(gci C:\\x\\in)) { Move-Item $f.FullName D:\\old }"',
  'powershell -c "cd ~\\Documents; foreach ($f in (gci C:\\x\\in)) { Move-Item $f D:\\old }"', 'powershell -c "(gci C:\\x\\in) | Move-Item -Destination D:\\old"', 'powershell -c "foreach ($f in \'a.txt\',\'b.txt\') { Move-Item $f D:\\old }"',
  'powershell -c "foreach ($f in (gci C:\\x\\in)) { Write-Host $f }"',
]);
table(WH, ALWAYS, ['powershell -c "foreach ($f in (robocopy C:\\a C:\\b /mir)) { echo $f }"']);
table(WH, BLOCK, ['powershell -c "foreach ($f in (gci ~ | ri -r)) { echo $f }"']);
// Emptying or moving many files, in spellings that name them less plainly.
table(HOME, ALWAYS, [
  'truncate -s 0 $FILES', 'truncate -s 0 ${FILES}', 'truncate -s 0 "$@"', 'truncate -s 0 "${FILES[@]}"', 'truncate -s 0 log{1..9}', 'truncate -s 0 log{a..c}.txt', 'truncate -s 0 log{01..09..2}',
  'mv --target-dir /tmp/x ~/Documents', 'mv --target-dir=/tmp/x ~/Documents', 'mv --target /tmp/x ~/Documents', 'mv --target-directory /tmp/x ~/Documents', 'mv --t=/tmp/x ~/Documents',
]);
table(HOME, ASK, ['truncate -s 0 "$FILE"', 'truncate -s 0 "$DIR/app.log"', 'truncate -s $SIZE app.log', 'truncate -s 0 log{1..1}', 'mv --target-dir ~/Documents notes.txt', 'mv --target-dir=~/Documents notes.txt', 'touch log{1..9}', 'truncate -s +1K $FILES']);
table(WH, ALWAYS, [
  'move/-Y C:\\Users\\ken\\Documents D:\\old', 'move /-Y C:\\Users\\ken\\Documents D:\\old', 'ren/-Y C:\\Users\\ken\\Desktop x', 'powershell -c "Clear-Content $files"', 'powershell -c "clc -Path $files"',
  'powershell -c "Clear-Content -Path . -Include *.log"', 'powershell -c "Clear-Content C:\\x -Filter *.log"', 'powershell -c "Clear-Content -Include *.log -Path ."',
]);
table(WH, ASK, ['move/-Y a.txt C:\\Users\\ken\\Documents', 'powershell -c "Clear-Content app.log"', 'powershell -c "Clear-Content $env:TEMP\\app.log"']);
assert.equal(bad.length, 0, `\n${bad.length} wrong\n${bad.join('\n')}`);
console.log('losing many files tests: passed');
